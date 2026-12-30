/* Darcam — "unlimited" engine: talks to YouTube / YouTube Music the way their own apps do.
   No key and no daily limit. Windows / Android talk to YouTube directly; the web version goes
   through yt.php on the same server (a web page isn't allowed to reach YouTube itself).
   Unofficial: YouTube can change it at any time. */
'use strict';

const InnerTube = (() => {
    const CLIENTS = {
        music: { host: 'music.youtube.com', name: 'WEB_REMIX', version: '1.20260707.12.00' },
        web: { host: 'www.youtube.com', name: 'WEB', version: '2.20260708.00.00' },
    };
    const isCap = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    const viaElectron = () => !!(window.darcamNative && window.darcamNative.innertube);
    const supported = () => true;
    const enabled = () => true;
    const direct = () => viaElectron() || isCap();

    const RELAY = 'https://darcam-vercel.vercel.app/yt.php';
    async function viaRelay(url, kind, endpoint, payload) {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: kind, endpoint, body: payload }) });
        if (r.status === 404) throw new Error('yt.php is missing on this server');
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
    }
    async function post(kind, endpoint, body) {
        const c = CLIENTS[kind];
        const payload = { context: { client: { clientName: c.name, clientVersion: c.version, hl: 'en', gl: 'MY' } }, ...body };
        const url = `https://${c.host}/youtubei/v1/${endpoint}?prettyPrint=false`;
        let j;
        if (viaElectron()) {
            try { j = await window.darcamNative.innertube(url, payload); }
            catch (e) { j = await viaRelay(RELAY, kind, endpoint, payload); }      // YouTube refused this PC: ask the relay
        } else if (isCap()) {
            try {
                const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
                if (!r.ok) throw new Error('HTTP ' + r.status);
                j = await r.json();
            } catch (e) { j = await viaRelay(RELAY, kind, endpoint, payload); }
        } else {
            j = await viaRelay('yt.php', kind, endpoint, payload);              // web: same-server relay
        }
        if (!j || typeof j !== 'object') throw new Error('Empty answer');
        return j;
    }
    // A short hiccup (bad signal, YouTube busy) shouldn't stop searching: try again a couple of times.
    // (It used to stop for 10 minutes after 4 failures: "Engine resting".)
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    async function call(kind, endpoint, body) {
        let last;
        for (let i = 0; i < 3; i++) {
            try { return await post(kind, endpoint, body); }
            catch (e) { last = e; if (/missing on this server/.test(e.message)) break; if (i < 2) await wait(i ? 1500 : 500); }
        }
        const err = new Error(navigator.onLine === false ? 'You’re offline. Check your internet and try again.' : 'YouTube isn’t answering right now. Try again in a moment.');
        err.cause = last; throw err;
    }

    // ---------- tiny helpers for the nested answers ----------
    function* walk(o, key) {
        if (Array.isArray(o)) { for (const x of o) yield* walk(x, key); return; }
        if (o && typeof o === 'object') for (const k in o) { if (k === key) yield o[k]; yield* walk(o[k], key); }
    }
    const all = (o, key) => [...walk(o, key)];
    const first = (o, key) => { for (const v of walk(o, key)) return v; return undefined; };
    const text = (t) => !t ? '' : t.simpleText != null ? t.simpleText : (t.runs || []).map((r) => r.text).join('');
    const secs = (s) => { const p = String(s || '').trim().split(':').map(Number); if (!p.length || p.some(isNaN)) return 0; return p.reduce((a, b) => a * 60 + b, 0); };
    const num = (s) => { const m = String(s || '').replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i); if (!m) return 0; return Math.round(+m[1] * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1)); };
    const https = (u) => (u || '').replace(/^\/\//, 'https://');
    const bigImg = (u) => https(u).replace(/=s\d+(-[^=]*)?$/, '=s400$1').replace(/=w\d+-h\d+/, '=w400-h400');

    return { supported, enabled, direct, call, all, first, text, secs, num, https, bigImg };
})();
