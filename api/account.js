// Darcam accounts and library sync (Vercel + Upstash).
// Sign in with Google or with an email and password. Your playlists, likes, history and settings
// are kept with your account, so every device you sign in on has the same library. No backups needed.
//
// Optional settings in Vercel → Settings → Environment Variables:
//   GOOGLE_CLIENT_ID   the "Web client" ID from Google Cloud (turns on "Continue with Google")
//   RESEND_API_KEY     a Resend key (turns on "Forgot password" emails)
//   RESEND_FROM        who the email is from, for example "Darcam <noreply@yourdomain.com>"
const crypto = require('crypto');
const zlib = require('zlib');
const { cors, sendJson, readBody, fetchTimeout } = require('./_util');

function envEnding(ends) {
    for (const e of ends) { if (process.env[e]) return process.env[e]; }
    const k = Object.keys(process.env).find((n) => ends.some((e) => n.endsWith('_' + e)) && process.env[n]);
    return k ? process.env[k] : '';
}
const R_URL = envEnding(['KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'REDIS_REST_URL']);
const R_TOKEN = envEnding(['KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN', 'REDIS_REST_TOKEN']);
const GOOGLE_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const RESEND = (process.env.RESEND_API_KEY || '').trim();
const RESEND_FROM = (process.env.RESEND_FROM || 'Darcam <onboarding@resend.dev>').trim();
const SESSION_DAYS = 180;
const KEEP = 400 * 86400;              // an account nobody used for more than a year is forgotten
const MAX_LIB = 3 * 1024 * 1024;       // a library bigger than this (before packing) is refused

class Fail extends Error { constructor(code, msg) { super(msg); this.code = code; } }
async function redis(cmds) {
    if (!R_URL || !R_TOKEN) throw new Fail(503, 'Accounts need Upstash connected to your Darcam website (Vercel → Storage).');
    const r = await fetchTimeout(R_URL.replace(/\/$/, '') + '/pipeline', {
        method: 'POST', headers: { Authorization: 'Bearer ' + R_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds),
    }, 9000);
    if (!r.ok) throw new Error('Storage error ' + r.status);
    const out = await r.json();
    return out.map((x) => { if (x.error) throw new Error(x.error); return x.result; });
}
const K = {
    user: (u) => 'acct:u:' + u, email: (e) => 'acct:e:' + e, google: (s) => 'acct:g:' + s,
    sess: (h) => 'acct:s:' + h, sessions: (u) => 'acct:ss:' + u, lib: (u) => 'acct:lib:' + u,
    reset: (e) => 'acct:r:' + e, tries: (k) => 'acct:t:' + k, link: (c) => 'acct:l:' + c,
};
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const parse = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };
const cleanEmail = (e) => String(e || '').trim().toLowerCase().slice(0, 120);
const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
function hashPw(pw, salt) { return crypto.scryptSync(String(pw), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex'); }
function samePw(pw, u) {
    if (!u.pw || !u.salt) return false;
    const a = Buffer.from(hashPw(pw, u.salt), 'hex'), b = Buffer.from(u.pw, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const pack = (obj) => zlib.gzipSync(Buffer.from(JSON.stringify(obj))).toString('base64');
const unpack = (s) => { try { return JSON.parse(zlib.gunzipSync(Buffer.from(s, 'base64')).toString('utf8')); } catch (e) { return null; } };

// too many wrong passwords or codes: wait a while
async function limit(key, max, secs) {
    const [n] = await redis([['INCR', K.tries(key)]]);
    if (n === 1) await redis([['EXPIRE', K.tries(key), secs]]);
    if (n > max) throw new Fail(429, 'Too many tries. Wait a few minutes and try again.');
}
async function newSession(uid, device) {
    const token = crypto.randomBytes(32).toString('hex'), h = sha(token);
    await redis([
        ['SET', K.sess(h), JSON.stringify({ uid, device: String(device || '').slice(0, 60), at: Date.now() }), 'EX', SESSION_DAYS * 86400],
        ['SADD', K.sessions(uid), h], ['EXPIRE', K.sessions(uid), KEEP],
    ]);
    return token;
}
async function whoAmI(token) {
    if (!token || !/^[a-f0-9]{64}$/.test(String(token))) throw new Fail(401, 'Please sign in again');
    const [s] = await redis([['GET', K.sess(sha(token))]]);
    const sess = parse(s);
    if (!sess) throw new Fail(401, 'Please sign in again');
    const [raw] = await redis([['GET', K.user(sess.uid)]]);
    const u = parse(raw);
    if (!u) throw new Fail(401, 'Please sign in again');
    return { uid: sess.uid, u };
}
async function endAllSessions(uid) {
    const [list] = await redis([['SMEMBERS', K.sessions(uid)]]);
    const cmds = (Array.isArray(list) ? list : []).map((h) => ['DEL', K.sess(h)]);
    cmds.push(['DEL', K.sessions(uid)]);
    await redis(cmds);
}
const pub = (u) => ({ email: u.email, name: u.name || '', google: !!u.g, password: !!u.pw, created: u.created });
async function saveUser(uid, u) { await redis([['SET', K.user(uid), JSON.stringify(u), 'EX', KEEP]]); }

async function checkGoogle(idToken) {
    if (!GOOGLE_ID) throw new Fail(400, 'Google sign-in isn’t set up on this Darcam website yet');
    const r = await fetchTimeout('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(String(idToken || '')), {}, 8000);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.aud !== GOOGLE_ID || !j.sub) throw new Fail(401, 'Google sign-in didn’t work. Try again.');
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(j.iss)) throw new Fail(401, 'Google sign-in didn’t work. Try again.');
    return { sub: String(j.sub), email: cleanEmail(j.email), verified: j.email_verified === true || j.email_verified === 'true', name: String(j.name || '').slice(0, 40) };
}
async function sendMail(to, subject, text) {
    if (!RESEND) throw new Fail(400, 'Password reset emails aren’t set up on this Darcam website');
    const r = await fetchTimeout('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: RESEND_FROM, to: [to], subject, text }),
    }, 9000);
    if (!r.ok) throw new Fail(502, 'Couldn’t send the email. Try again later.');
}

module.exports = async (req, res) => {
    cors(res, 'GET, POST');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return sendJson(res, 200, {});
    const now = Date.now();
    const out = (code, obj) => sendJson(res, code, { ...obj, now });
    // what this website can do, so Darcam shows the right buttons
    if (req.method === 'GET') return out(200, { google: GOOGLE_ID, reset: !!RESEND, storage: !!(R_URL && R_TOKEN) });
    if (req.method !== 'POST') return out(405, { error: 'POST only' });
    let input;
    try { input = await readBody(req, MAX_LIB + 65536); } catch (e) { return out(413, { error: 'Your library is too big to sync' }); }
    if (!input || typeof input !== 'object') return out(400, { error: 'Bad request' });
    const op = String(input.op || '');

    try {
        // ---------- signing in ----------
        if (op === 'register') {
            const email = cleanEmail(input.email), pw = String(input.password || '');
            if (!okEmail(email)) throw new Fail(400, 'Type a real email address');
            if (pw.length < 8) throw new Fail(400, 'Use at least 8 characters for your password');
            await limit('reg:' + sha(String(req.headers['x-forwarded-for'] || '').split(',')[0]), 10, 3600);
            const uid = crypto.randomBytes(12).toString('hex'), salt = crypto.randomBytes(16).toString('hex');
            const [ok] = await redis([['SET', K.email(email), uid, 'NX', 'EX', KEEP]]);
            if (!ok) throw new Fail(409, 'There’s already an account with this email. Sign in instead.');
            const u = { email, name: String(input.name || '').slice(0, 40), pw: hashPw(pw, salt), salt, created: now };
            await saveUser(uid, u);
            return out(200, { token: await newSession(uid, input.device), user: pub(u) });
        }
        if (op === 'login') {
            const email = cleanEmail(input.email);
            await limit('login:' + sha(email), 8, 900);
            const [uid] = await redis([['GET', K.email(email)]]);
            const [raw] = uid ? await redis([['GET', K.user(uid)]]) : [null];
            const u = parse(raw);
            if (!u || !samePw(input.password, u)) {
                if (u && u.g && !u.pw) throw new Fail(401, 'This account signs in with Google. Press Continue with Google.');
                throw new Fail(401, 'Wrong email or password');
            }
            return out(200, { token: await newSession(uid, input.device), user: pub(u) });
        }
        if (op === 'google') {
            const g = await checkGoogle(input.idToken);
            let [uid] = await redis([['GET', K.google(g.sub)]]);
            let u = uid ? parse((await redis([['GET', K.user(uid)]]))[0]) : null;
            if (!u && g.verified && g.email) {
                // an email account with the same address: Google has proved this person owns the email,
                // so the account becomes theirs (its password is removed and other devices are signed out)
                const [eu] = await redis([['GET', K.email(g.email)]]);
                const ex = eu ? parse((await redis([['GET', K.user(eu)]]))[0]) : null;
                if (ex) { uid = eu; u = ex; if (u.pw) { delete u.pw; delete u.salt; await endAllSessions(uid); } }
            }
            if (!u) {
                uid = crypto.randomBytes(12).toString('hex');
                u = { email: g.email, name: g.name, created: now };
                if (g.email && g.verified) await redis([['SET', K.email(g.email), uid, 'EX', KEEP]]);
            }
            u.g = g.sub; if (!u.name) u.name = g.name;
            await saveUser(uid, u);
            await redis([['SET', K.google(g.sub), uid, 'EX', KEEP]]);
            return out(200, { token: await newSession(uid, input.device), user: pub(u) });
        }
        if (op === 'forgot') {                  // email a 6-digit code to set a new password
            const email = cleanEmail(input.email);
            if (!okEmail(email)) throw new Fail(400, 'Type your email address');
            await limit('forgot:' + sha(email), 3, 3600);
            const [uid] = await redis([['GET', K.email(email)]]);
            if (uid) {
                const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
                await redis([['SET', K.reset(email), JSON.stringify({ h: sha(code + email), tries: 0 }), 'EX', 900]]);
                await sendMail(email, 'Your Darcam code: ' + code, `Your code to set a new Darcam password is ${code}\n\nIt works for 15 minutes. If you didn’t ask for it, you can ignore this email.`);
            } else if (!RESEND) throw new Fail(400, 'Password reset emails aren’t set up on this Darcam website');
            return out(200, { ok: true });      // same answer either way, so nobody can test which emails have accounts
        }
        if (op === 'reset') {
            const email = cleanEmail(input.email), pw = String(input.password || '');
            if (pw.length < 8) throw new Fail(400, 'Use at least 8 characters for your password');
            const [raw] = await redis([['GET', K.reset(email)]]);
            const r = parse(raw);
            if (!r) throw new Fail(400, 'That code has run out. Ask for a new one.');
            if (r.h !== sha(String(input.code || '').trim() + email)) {
                r.tries = (r.tries || 0) + 1;
                await redis(r.tries >= 5 ? [['DEL', K.reset(email)]] : [['SET', K.reset(email), JSON.stringify(r), 'KEEPTTL']]);
                throw new Fail(400, 'That code isn’t right');
            }
            const [uid] = await redis([['GET', K.email(email)]]);
            const u = uid ? parse((await redis([['GET', K.user(uid)]]))[0]) : null;
            if (!u) throw new Fail(404, 'No account with this email');
            u.salt = crypto.randomBytes(16).toString('hex'); u.pw = hashPw(pw, u.salt);
            await saveUser(uid, u);
            await endAllSessions(uid);
            await redis([['DEL', K.reset(email)]]);
            return out(200, { token: await newSession(uid, input.device), user: pub(u) });
        }

        // ---------- the app signs in through the website (Google in the phone or PC app) ----------
        if (op === 'linkstart') {               // the app asks for a code, then opens the website
            const code = crypto.randomBytes(5).toString('hex').toUpperCase(), secret = crypto.randomBytes(24).toString('hex');
            await redis([['SET', K.link(code), JSON.stringify({ s: sha(secret), at: now }), 'EX', 600]]);
            return out(200, { code, secret });
        }
        if (op === 'linkapprove') {             // the website, signed in, says yes
            const { uid } = await whoAmI(input.token);
            const code = String(input.code || '').toUpperCase().replace(/[^A-F0-9]/g, '');
            const [raw] = await redis([['GET', K.link(code)]]);
            const l = parse(raw);
            if (!l) throw new Fail(404, 'This sign-in link has run out. Start again in the app.');
            l.uid = uid;
            await redis([['SET', K.link(code), JSON.stringify(l), 'KEEPTTL']]);
            return out(200, { ok: true });
        }
        if (op === 'linkpoll') {                // the app waits for the yes
            const code = String(input.code || '').toUpperCase().replace(/[^A-F0-9]/g, '');
            const [raw] = await redis([['GET', K.link(code)]]);
            const l = parse(raw);
            if (!l || l.s !== sha(input.secret || '')) throw new Fail(404, 'This sign-in has run out. Try again.');
            if (!l.uid) return out(200, { waiting: true });
            await redis([['DEL', K.link(code)]]);
            const [u] = await redis([['GET', K.user(l.uid)]]);
            return out(200, { token: await newSession(l.uid, input.device), user: pub(parse(u) || {}) });
        }

        // ---------- signed in ----------
        const { uid, u } = await whoAmI(input.token);
        if (op === 'me') return out(200, { user: pub(u) });
        if (op === 'logout') { const h = sha(input.token); await redis([['DEL', K.sess(h)], ['SREM', K.sessions(uid), h]]); return out(200, { ok: true }); }
        if (op === 'logoutall') { await endAllSessions(uid); return out(200, { ok: true }); }
        if (op === 'password') {                // set or change the password
            const pw = String(input.password || '');
            if (pw.length < 8) throw new Fail(400, 'Use at least 8 characters for your password');
            if (u.pw && !samePw(input.old, u)) throw new Fail(401, 'Your current password isn’t right');
            u.salt = crypto.randomBytes(16).toString('hex'); u.pw = hashPw(pw, u.salt);
            await saveUser(uid, u);
            return out(200, { ok: true, user: pub(u) });
        }
        if (op === 'pull') {                    // the library, if it changed since `rev`
            const [raw] = await redis([['GET', K.lib(uid)]]);
            const lib = parse(raw);
            if (!lib) return out(200, { rev: 0, lib: null });
            if (+input.rev === lib.rev) return out(200, { rev: lib.rev, same: true });
            return out(200, { rev: lib.rev, at: lib.at, lib: unpack(lib.z) });
        }
        if (op === 'push') {                    // save the library; refused if another device saved first
            const data = input.lib;
            if (!data || typeof data !== 'object' || !Array.isArray(data.playlists)) throw new Fail(400, 'Bad library');
            const [raw] = await redis([['GET', K.lib(uid)]]);
            const cur = parse(raw) || { rev: 0 };
            if ((+input.base || 0) !== (cur.rev || 0)) return out(409, { error: 'changed', rev: cur.rev, at: cur.at, lib: cur.z ? unpack(cur.z) : null });
            const z = pack(data);
            if (z.length > 900 * 1024) throw new Fail(413, 'Your library is too big to sync. Remove some very long playlists and try again.');
            const rev = (cur.rev || 0) + 1;
            await redis([['SET', K.lib(uid), JSON.stringify({ rev, at: now, z }), 'EX', KEEP], ['EXPIRE', K.user(uid), KEEP]]);
            return out(200, { rev, at: now });
        }
        if (op === 'delete') {                  // delete the account and everything in it
            if (u.pw && !samePw(input.password, u)) throw new Fail(401, 'Type your password to delete your account');
            await endAllSessions(uid);
            const cmds = [['DEL', K.user(uid)], ['DEL', K.lib(uid)]];
            if (u.email) cmds.push(['DEL', K.email(u.email)]);
            if (u.g) cmds.push(['DEL', K.google(u.g)]);
            await redis(cmds);
            return out(200, { ok: true });
        }
        throw new Fail(400, 'Unknown request');
    } catch (e) {
        if (e instanceof Fail) return out(e.code, { error: e.message });
        console.error(e);
        return out(500, { error: 'Storage error' });
    }
};
