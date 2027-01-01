/* Darcam account: sign in with Google or with an email and password, and your library
   (playlists, likes, history and settings) is the same on every device. Uses account.php on your
   Darcam website (Vercel + Upstash). Each Darcam profile can have its own account. */
'use strict';

const Account = (() => {
    const ID = 'dc_acct', REV = 'dc_acct_rev', DIRTY = 'dc_acct_dirty', LAST = 'dc_acct_last';
    let me = LS.get(ID, null);                // { token, user }
    let cfg = null, busy = false, again = false, linkTimer = null;
    const device = () => (Site.onWeb() ? 'Web' : window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'Android app' : 'Windows app');

    async function call(body) {
        if (!Site.api('account.php')) { const e = new Error('Add your Darcam website in Settings → Sharing & Jam first'); e.status = 0; throw e; }
        const r = await Site.fetchApi('account.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { const e = new Error(j.error || 'Account: HTTP ' + r.status); e.status = r.status; e.body = j; throw e; }
        return j;
    }
    async function config() {
        if (cfg) return cfg;
        try { const r = await Site.fetchApi('account.php', { cache: 'no-store' }); cfg = await r.json(); }
        catch (e) { cfg = { google: '', reset: false, storage: false, offline: true }; }
        return cfg;
    }
    function signedIn(r) {
        me = { token: r.token, user: r.user || {} }; LS.set(ID, me);
        localStorage.removeItem(REV);
        UI.toast('Signed in as ' + (me.user.email || me.user.name || 'you'), 'success');
        sync(true).then(refresh);
    }
    function signOutHere(quiet) {
        me = null; LS.del(ID); localStorage.removeItem(REV); localStorage.removeItem(DIRTY); localStorage.removeItem(LAST);
        if (!quiet) UI.toast('Signed out. Your library stays on this device.');
        refresh();
    }

    // ---------- syncing ----------
    const rev = () => +localStorage.getItem(REV) || 0;
    const setRev = (n) => localStorage.setItem(REV, String(n));
    const dirty = () => localStorage.getItem(DIRTY) === '1';
    const setDirty = (v) => (v ? localStorage.setItem(DIRTY, '1') : localStorage.removeItem(DIRTY));
    const hasStuff = () => Store.playlists().length || Store.liked().length;
    async function sync(first) {
        if (!me) return;
        if (busy) { again = true; return; }
        busy = true;
        try {
            const r = await call({ op: 'pull', token: me.token, rev: rev() });
            if (!r.same) {
                if (r.lib) { Store.mergeIn(r.lib, dirty() || (first && hasStuff())); if (first && hasStuff()) setDirty(true); }
                else if (hasStuff()) setDirty(true);           // a new account: this device's library goes up
                setRev(r.rev || 0);
                if (!dirty()) Store.clearDeletions();
            }
            if (dirty()) await push();
            localStorage.setItem(LAST, String(Date.now()));
        } catch (e) {
            if (e.status === 401) { signOutHere(true); UI.toast('You were signed out. Sign in again to keep syncing.'); }
            else console.warn('sync', e.message);
        } finally {
            busy = false; paintStatus();
            if (again) { again = false; setTimeout(() => sync(), 300); }
        }
    }
    async function push(retry) {
        try {
            const r = await call({ op: 'push', token: me.token, base: rev(), lib: Store.syncSnapshot() });
            setRev(r.rev); setDirty(false); Store.clearDeletions();
        } catch (e) {
            if (e.status === 409 && e.body && !retry) {        // another device saved first: join both, then save
                if (e.body.lib) Store.mergeIn(e.body.lib, true);
                setRev(e.body.rev || 0);
                return push(true);
            }
            throw e;
        }
    }
    const pushSoon = debounce(() => sync(), 6000);
    function start() {
        Bus.on('library', (ev) => { if (!me || (ev && ev.silent)) return; setDirty(true); pushSoon(); });
        setInterval(() => { if (me && !document.hidden) sync(); }, 60000);
        document.addEventListener('visibilitychange', () => { if (me && !document.hidden) sync(); });
        setTimeout(() => sync(), 3000);
    }

    // ---------- Google ----------
    // On the website: Darcam's own button sends you to Google's sign-in page, and Google sends you back
    // with a sign-in token. In the phone and PC apps Google doesn't allow its sign-in, so the app opens
    // your Darcam website in the browser, you sign in there, and the app is signed in too.
    const G_KEY = 'dc_g_wait';
    const backUrl = () => location.origin + location.pathname;
    function googleRedirect(back) {
        config().then((c) => {
            if (!c.google) { UI.toast('Google sign-in isn’t set up on your Darcam website yet', 'error'); return; }
            const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
            const w = { state: rnd(), nonce: rnd(), back: back || location.hash || '#/settings' };
            sessionStorage.setItem(G_KEY, JSON.stringify(w));
            location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
                client_id: c.google, redirect_uri: backUrl(), response_type: 'id_token', scope: 'openid email profile',
                nonce: w.nonce, state: w.state, prompt: 'select_account',
            });
        });
    }
    // back from Google: the token is in the address after #
    (function backFromGoogle() {
        const h = location.hash || '';
        if (!/(^#|&)(id_token|error)=/.test(h)) return;
        const q = new URLSearchParams(h.slice(1));
        let w = null; try { w = JSON.parse(sessionStorage.getItem(G_KEY) || 'null'); } catch (e) {}
        sessionStorage.removeItem(G_KEY);
        history.replaceState(null, '', location.pathname + location.search + ((w && w.back) || '#/settings'));
        if (!w || q.get('state') !== w.state) return;
        if (q.get('error')) { setTimeout(() => UI.toast(q.get('error') === 'access_denied' ? 'Google sign-in was cancelled' : 'Google sign-in didn’t work: ' + q.get('error'), 'error'), 1500); return; }
        const tok = q.get('id_token');
        try { const pl = JSON.parse(atob(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); if (pl.nonce !== w.nonce) return; } catch (e) { return; }
        const go = async () => {
            try { const r = await call({ op: 'google', idToken: tok, device: device() }); signedIn(r); if (location.hash.startsWith('#/applink/') && typeof Pages !== 'undefined') Pages.go(); }
            catch (e) { UI.toast(e.message, 'error'); }
        };
        setTimeout(go, 800);
    })();
    async function googleButton(box) {
        const c = await config();
        if (!c.google) { box.innerHTML = ''; return; }
        box.innerHTML = `<button class="btn acct-g" type="button">${gLogo}<span>Continue with Google</span></button>`;
        box.querySelector('button').onclick = Site.onWeb() ? () => googleRedirect() : appGoogle;
    }
    async function appGoogle() {
        try {
            const l = await call({ op: 'linkstart' });
            openOutside(Site.base() + '#/applink/' + l.code);
            UI.toast('Sign in in your browser, then come back here');
            clearInterval(linkTimer);
            const until = Date.now() + 10 * 60000;
            linkTimer = setInterval(async () => {
                if (Date.now() > until) { clearInterval(linkTimer); return; }
                try {
                    const r = await call({ op: 'linkpoll', code: l.code, secret: l.secret, device: device() });
                    if (r.token) { clearInterval(linkTimer); document.querySelectorAll('.modal-wrap.show [data-close]').forEach((b) => b.click()); signedIn(r); }
                } catch (e) { clearInterval(linkTimer); UI.toast(e.message, 'error'); }
            }, 2500);
        } catch (e) { UI.toast(e.message, 'error'); }
    }
    const gLogo = '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

    // ---------- sign-in window ----------
    async function open(after) {
        const c = await config();
        if (c.offline || !c.storage) { UI.toast(c.offline ? 'Can’t reach your Darcam website right now' : 'Accounts need Upstash connected to your Darcam website (Vercel → Storage)', 'error'); return; }
        let mode = 'login';
        UI.modal(`<div class="acct-m">
            <h3>Sign in to sync</h3>
            <p class="muted small">Your playlists, likes, history and settings will be the same on every device you sign in on.</p>
            <div class="acct-gbox" data-g></div>
            ${c.google ? '<div class="acct-or"><span>or use email</span></div>' : ''}
            <form class="acct-form" data-form>
                <input class="field" type="email" name="email" placeholder="Email" autocomplete="email" required>
                <input class="field" type="password" name="password" placeholder="Password" autocomplete="current-password" minlength="8" required>
                <p class="acct-err" data-err hidden></p>
                <button class="btn primary" type="submit" data-go>Sign in</button>
            </form>
            <div class="acct-links"><button class="linkish" type="button" data-switch>New here? Create an account</button>${c.reset ? '<button class="linkish" type="button" data-forgot>Forgot password?</button>' : ''}</div>
            <div class="modal-actions"><button class="btn ghost" data-close>Not now</button></div></div>`, (m, close) => {
            const f = m.querySelector('[data-form]'), err = m.querySelector('[data-err]'), go = m.querySelector('[data-go]');
            const showErr = (t) => { err.textContent = t; err.hidden = !t; };
            googleButton(m.querySelector('[data-g]'));
            m.querySelector("[data-switch]").onclick = (e) => {
                mode = mode === 'login' ? 'register' : 'login';
                m.querySelector('h3').textContent = mode === 'login' ? 'Sign in to sync' : 'Create your account';
                go.textContent = mode === 'login' ? 'Sign in' : 'Create account';
                e.target.textContent = mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in';
                f.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
                f.password.placeholder = mode === 'login' ? 'Password' : 'Password (at least 8 characters)';
                showErr('');
            };
            const fg = m.querySelector('[data-forgot]'); if (fg) fg.onclick = () => { close(); forgot(f.email.value); };
            f.onsubmit = async (e) => {
                e.preventDefault(); showErr(''); go.disabled = true;
                try {
                    const r = await call({ op: mode, email: f.email.value, password: f.password.value, name: Profiles.current().name, device: device() });
                    close(); signedIn(r); if (after) after();
                } catch (er) { showErr(er.message); }
                finally { go.disabled = false; }
            };
        });
    }
    function forgot(email) {
        let step = 1;
        UI.modal(`<div class="acct-m"><h3>Set a new password</h3>
            <p class="muted small" data-tip>We’ll email you a 6-digit code.</p>
            <form class="acct-form" data-form>
                <input class="field" type="email" name="email" placeholder="Email" value="${esc(email || '')}" required>
                <input class="field" name="code" placeholder="6-digit code" inputmode="numeric" maxlength="6" hidden>
                <input class="field" type="password" name="password" placeholder="New password (at least 8 characters)" minlength="8" autocomplete="new-password" hidden>
                <p class="acct-err" data-err hidden></p>
                <button class="btn primary" type="submit" data-go>Send the code</button>
            </form><div class="modal-actions"><button class="btn ghost" data-close>Cancel</button></div></div>`, (m, close) => {
            const f = m.querySelector('[data-form]'), err = m.querySelector('[data-err]'), go = m.querySelector('[data-go]');
            f.onsubmit = async (e) => {
                e.preventDefault(); err.hidden = true; go.disabled = true;
                try {
                    if (step === 1) {
                        await call({ op: 'forgot', email: f.email.value });
                        step = 2; f.code.hidden = false; f.password.hidden = false; f.code.required = true; f.password.required = true; f.email.readOnly = true;
                        m.querySelector('[data-tip]').textContent = 'If there’s an account with this email, the code is on its way. Check spam too.';
                        go.textContent = 'Save new password'; f.code.focus();
                    } else {
                        const r = await call({ op: 'reset', email: f.email.value, code: f.code.value, password: f.password.value, device: device() });
                        close(); signedIn(r);
                    }
                } catch (er) { err.textContent = er.message; err.hidden = false; }
                finally { go.disabled = false; }
            };
        });
    }
    function changePassword() {
        const has = me.user.password;
        UI.modal(`<div class="acct-m"><h3>${has ? 'Change password' : 'Add a password'}</h3>
            <p class="muted small">${has ? '' : 'Then you can also sign in with your email, not only with Google.'}</p>
            <form class="acct-form" data-form>
                ${has ? '<input class="field" type="password" name="old" placeholder="Current password" autocomplete="current-password" required>' : ''}
                <input class="field" type="password" name="password" placeholder="New password (at least 8 characters)" minlength="8" autocomplete="new-password" required>
                <p class="acct-err" data-err hidden></p><button class="btn primary" type="submit">Save</button>
            </form><div class="modal-actions"><button class="btn ghost" data-close>Cancel</button></div></div>`, (m, close) => {
            const f = m.querySelector('[data-form]'), err = m.querySelector('[data-err]');
            f.onsubmit = async (e) => {
                e.preventDefault();
                try { const r = await call({ op: 'password', token: me.token, old: f.old ? f.old.value : '', password: f.password.value }); me.user = r.user; LS.set(ID, me); close(); UI.toast('Password saved', 'success'); refresh(); }
                catch (er) { err.textContent = er.message; err.hidden = false; }
            };
        });
    }
    function deleteAccount() {
        const has = me.user.password;
        UI.modal(`<div class="acct-m"><h3>Delete your account?</h3>
            <p class="muted small">Your synced library is deleted from your Darcam website and every device is signed out. The library on this device stays.</p>
            <form class="acct-form" data-form>${has ? '<input class="field" type="password" name="password" placeholder="Your password" autocomplete="current-password" required>' : ''}
            <p class="acct-err" data-err hidden></p><button class="btn primary danger" type="submit">Delete account</button></form>
            <div class="modal-actions"><button class="btn ghost" data-close>Cancel</button></div></div>`, (m, close) => {
            const f = m.querySelector('[data-form]'), err = m.querySelector('[data-err]');
            f.onsubmit = async (e) => {
                e.preventDefault();
                try { await call({ op: 'delete', token: me.token, password: f.password ? f.password.value : '' }); close(); signOutHere(true); UI.toast('Your account was deleted'); }
                catch (er) { err.textContent = er.message; err.hidden = false; }
            };
        });
    }

    // ---------- Settings → Your account ----------
    function ago(ts) {
        if (!ts) return 'not yet';
        const s = Math.round((Date.now() - ts) / 1000);
        if (s < 60) return 'just now';
        const m = Math.round(s / 60); if (m < 60) return m + ' min ago';
        const h = Math.round(m / 60); if (h < 24) return h + ' h ago';
        return Math.round(h / 24) + ' d ago';
    }
    function sectionHTML() {
        if (!me) return `<section data-cat="you" class="set-group" id="acctSec"><h3>Your account</h3>
            <div class="acct-card"><span class="acct-ic">${ic('upload')}</span><span><b>Sync your library</b><small>Sign in and your playlists, likes, history and settings are the same on all your devices. No more backups.</small></span>
            <button class="btn primary sm" data-acct="signin">Sign in</button></div></section>`;
        const u = me.user || {};
        return `<section data-cat="you" class="set-group" id="acctSec"><h3>Your account</h3>
            <div class="set-row"><span><b>${esc(u.email || u.name || 'Signed in')}</b><small>${u.google ? 'Google' : 'Email and password'}${u.google && u.password ? ' · password too' : ''}</small></span><button class="btn ghost sm" data-acct="signout">Sign out</button></div>
            <div class="set-row"><span><b>Library sync</b><small id="acctStatus">Synced ${ago(+localStorage.getItem(LAST))}</small></span><button class="btn ghost sm" data-acct="sync">Sync now</button></div>
            <div class="set-btns"><button class="btn ghost" data-acct="password">${ic('settings')}<span>${u.password ? 'Change password' : 'Add a password'}</span></button>
            <button class="btn ghost" data-acct="outall">${ic('x')}<span>Sign out everywhere</span></button>
            <button class="btn ghost danger-t" data-acct="delete">${ic('trash')}<span>Delete account</span></button></div></section>`;
    }
    function paintStatus() { const s = document.getElementById('acctStatus'); if (s) s.textContent = busy ? 'Syncing…' : 'Synced ' + ago(+localStorage.getItem(LAST)); }
    function refresh() { const s = document.getElementById('acctSec'); if (!s) return; s.outerHTML = sectionHTML(); wire(); }
    function wire() {
        const s = document.getElementById('acctSec'); if (!s) return;
        hydrateIcons(s);
        s.onclick = async (e) => {
            const b = e.target.closest('[data-acct]'); if (!b) return;
            const a = b.dataset.acct;
            if (a === 'signin') open();
            if (a === 'sync') { await sync(); UI.toast('Library synced', 'success'); }
            if (a === 'signout') UI.confirmModal('Sign out?', 'Your library stays on this device, but stops syncing.', 'Sign out', async () => { try { await call({ op: 'logout', token: me.token }); } catch (er) {} signOutHere(); });
            if (a === 'outall') UI.confirmModal('Sign out everywhere?', 'Every device, this one too, will have to sign in again.', 'Sign out everywhere', async () => { try { await call({ op: 'logoutall', token: me.token }); } catch (er) {} signOutHere(); });
            if (a === 'password') changePassword();
            if (a === 'delete') deleteAccount();
        };
    }
    setInterval(paintStatus, 30000);

    // ---------- darcam website: #/applink/CODE signs in the phone or PC app ----------
    async function appLink(r) {
        const v = document.getElementById('view'), code = (r.id || '').toUpperCase();
        document.getElementById('tbTitle').textContent = 'Sign in';
        const done = async () => {
            try { await call({ op: 'linkapprove', token: me.token, code }); v.innerHTML = `<div class="page"><div class="empty big">${ic('check')}<p>Your Darcam app is signed in</p><small>You can close this tab and go back to the app.</small></div></div>`; hydrateIcons(v); }
            catch (e) { v.innerHTML = `<div class="page"><div class="empty big">${ic('info')}<p>${esc(e.message)}</p></div></div>`; hydrateIcons(v); }
        };
        if (me) {
            v.innerHTML = `<div class="page"><div class="empty big">${ic('user')}<p>Sign in your Darcam app as ${esc(me.user.email || me.user.name || 'you')}?</p><button class="btn primary" data-ok>Yes, sign it in</button><small>Not you? Sign out in Settings first.</small></div></div>`;
            hydrateIcons(v); v.querySelector('[data-ok]').onclick = done; return;
        }
        v.innerHTML = `<div class="page"><div class="empty big">${ic('user')}<p>Sign in to connect your Darcam app</p><button class="btn primary" data-si>Sign in</button></div></div>`;
        hydrateIcons(v); v.querySelector('[data-si]').onclick = () => open(done);
        open(done);
    }
    if (typeof Pages !== 'undefined' && Pages.addRoute) Pages.addRoute('applink', appLink);

    return { start, open, sync, sectionHTML, wire, get signedIn() { return !!me; } };
})();
