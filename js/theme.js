/* Darcam — Appearance: dark / light / follow the device, accent colour (or from the cover),
   display size, bold text and the page Darcam opens on. */
'use strict';

const Theme = (() => {
    // [name, accent, accent-2, second colour of the gradient]
    const ACCENTS = {
        pink: ['Pink', '#ff2d87', '#ff5aa2', '#e5243b'],
        red: ['Red', '#e5243b', '#ff5a6e', '#b3122e'],
        orange: ['Orange', '#ff7a33', '#ff9a5e', '#e5443b'],
        yellow: ['Yellow', '#f5b301', '#ffcf40', '#f07c00'],
        green: ['Green', '#22c55e', '#4ade80', '#0e9f6e'],
        teal: ['Teal', '#14b8a6', '#2dd4bf', '#0e7490'],
        blue: ['Blue', '#3b82f6', '#60a5fa', '#4f46e5'],
        purple: ['Purple', '#8b5cf6', '#a78bfa', '#d946ef'],
        rose: ['Rose', '#f472b6', '#f9a8d4', '#ec4899'],
        grey: ['Grey', '#a1a1aa', '#d4d4d8', '#71717a'],
    };
    const DEF = { mode: 'dark', accent: 'pink', size: 'm', bold: false, start: 'home' };
    const ZOOM = { s: 0.9, m: 1, l: 1.1, xl: 1.2 };
    const get = () => ({ ...DEF, ...(Store.settings.look || {}) });
    const root = document.documentElement;
    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

    const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
    const rgbHex = (r, g, b) => '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
    function setAccent(a, a2, b) {
        const [r, g, bl] = hexRgb(a);
        root.style.setProperty('--accent', a); root.style.setProperty('--accent-2', a2);
        root.style.setProperty('--acc-rgb', `${r}, ${g}, ${bl}`);
        root.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${bl}, .18)`);
        root.style.setProperty('--grad', `linear-gradient(135deg, ${a} 0%, ${b} 100%)`);
        root.style.setProperty('--grad-h', `linear-gradient(90deg, ${a}, ${b})`);
    }
    // your own colour: a lighter one for text and a deeper one for the gradient are worked out from it
    function customAccent(hex) {
        const [r, g, b] = hexRgb(hex);
        setAccent(hex, rgbHex(r + (255 - r) * 0.3, g + (255 - g) * 0.3, b + (255 - b) * 0.3), rgbHex(r * 0.78, g * 0.7, b * 0.75));
    }
    // accent from the cover: brighten the cover colour until it reads well on both themes
    function fromCover() {
        const m = (getComputedStyle(root).getPropertyValue('--tint') || '').match(/(\d+)\D+(\d+)\D+(\d+)/);
        if (!m) return setAccent(...ACCENTS.pink.slice(1));
        let [r, g, b] = [+m[1], +m[2], +m[3]];
        const max = Math.max(r, g, b) || 1, k = 235 / max;
        r *= k; g *= k; b *= k;
        const avg = (r + g + b) / 3; r += (r - avg) * 0.35; g += (g - avg) * 0.35; b += (b - avg) * 0.35;   // a bit more colourful
        setAccent(rgbHex(r, g, b), rgbHex(r + (255 - r) * 0.3, g + (255 - g) * 0.3, b + (255 - b) * 0.3), rgbHex(r * 0.8, g * 0.7, b * 0.75));
    }
    function apply() {
        const s = get();
        const light = s.mode === 'light' || (s.mode === 'auto' && mq && mq.matches);
        root.dataset.theme = light ? 'light' : 'dark';
        const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = light ? '#fff5f8' : '#0d0508';
        const cs = document.querySelector('meta[name="color-scheme"]'); if (cs) cs.content = light ? 'light' : 'dark';
        if (s.accent === 'auto') fromCover();
        else if (s.accent === 'pink') ['--accent', '--accent-2', '--acc-rgb', '--accent-soft', '--grad', '--grad-h'].forEach((v) => root.style.removeProperty(v));
        else if (/^#[0-9a-f]{6}$/i.test(s.accent || '')) customAccent(s.accent);
        else setAccent(...(ACCENTS[s.accent] || ACCENTS.pink).slice(1));
        document.body.style.zoom = ZOOM[s.size] || 1;
        document.body.classList.toggle('bold-text', !!s.bold);
    }
    function set(patch) { Store.setSetting('look', { ...get(), ...patch }); apply(); }
    if (mq && mq.addEventListener) mq.addEventListener('change', () => { if (get().mode === 'auto') apply(); });
    // follow the cover when the song changes (the tint is set a moment after the track)
    let lastTint = '';
    setInterval(() => { if (get().accent !== 'auto') return; const t = getComputedStyle(root).getPropertyValue('--tint'); if (t !== lastTint) { lastTint = t; fromCover(); } }, 1200);
    apply();
    // open on the chosen page when Darcam starts without a link
    if (!location.hash || location.hash === '#' || location.hash === '#/') { const st = get().start; if (st && st !== 'home') location.replace('#/' + st); }

    function settingsHTML() {
        const s = get();
        return `<section class="set-group" data-cat="look" id="lookGroup"><h3>Appearance</h3>
            <div class="set-row"><span><b>Theme</b><small>Dark, light or follow your device</small></span>
                <div class="seg2" data-notr>${[['dark', 'Dark'], ['light', 'Light'], ['auto', 'Auto']].map(([k, n]) => `<button class="${s.mode === k ? 'on' : ''}" data-look-mode="${k}">${I18n.t(n)}</button>`).join('')}</div></div>
            <div class="set-row look-acc"><span><b>Accent colour</b><small>A takes the colour from the song cover · + lets you pick any colour</small></span>
                <div class="acc-sw">
                    <button class="acc auto ${s.accent === 'auto' ? 'on' : ''}" data-look-acc="auto" aria-label="${I18n.t('From the cover')}" title="${I18n.t('From the cover')}">A</button>
                    ${Object.entries(ACCENTS).map(([k, a]) => `<button class="acc ${s.accent === k ? 'on' : ''}" data-look-acc="${k}" style="--c:${a[1]}" aria-label="${I18n.t(a[0])}" title="${I18n.t(a[0])}"></button>`).join('')}
                    <label class="acc custom ${/^#/.test(s.accent || '') ? 'on' : ''}" title="${I18n.t('Your own colour')}" style="${/^#/.test(s.accent || '') ? '--c:' + s.accent : ''}"><input type="color" data-look-custom value="${/^#/.test(s.accent || '') ? s.accent : '#ff2d87'}" aria-label="${I18n.t('Your own colour')}"><i>${ic('plus')}</i></label>
                </div></div>
            <label class="set-row"><span><b>Display size</b><small>Make everything smaller or bigger</small></span>
                <select class="field sm" data-look="size">${[['s', 'Small'], ['m', 'Normal'], ['l', 'Large'], ['xl', 'Larger']].map(([k, n]) => `<option value="${k}" ${s.size === k ? 'selected' : ''}>${I18n.t(n)}</option>`).join('')}</select></label>
            <label class="set-row"><span><b>Bold text</b><small>Easier to read</small></span><input type="checkbox" class="switch" data-look="bold" ${s.bold ? 'checked' : ''}></label>
            <label class="set-row"><span><b>Open on</b><small>The page Darcam shows when it starts</small></span>
                <select class="field sm" data-look="start">${[['home', 'Home'], ['search', 'Search'], ['library', 'Library'], ['friends', 'Friends']].map(([k, n]) => `<option value="${k}" ${s.start === k ? 'selected' : ''}>${I18n.t(n)}</option>`).join('')}</select></label>
            <div class="set-row" data-go="#/sound"><span><b>Sound</b><small>Sound styles, equalizer, speed and loudness</small></span>${ic('chevronRight')}</div>
            <div class="set-row" data-go="#/stats"><span><b>Your stats</b><small>Streak, listening time and most played</small></span>${ic('chevronRight')}</div>
            <label class="set-row"><span><b>Ambient mode by itself</b><small>When music is playing and you leave the device alone, Ambient mode opens (clock, covers, lyrics)</small></span>
                <select class="field sm" data-relax>${[[0, 'Off'], [1, 'After 1 minute'], [2, 'After 2 minutes'], [5, 'After 5 minutes'], [10, 'After 10 minutes'], [15, 'After 15 minutes'], [20, 'After 20 minutes'], [30, 'After 30 minutes']].map(([k, n]) => `<option value="${k}" ${(+(Store.settings.relax ?? 10)) === k ? 'selected' : ''}>${I18n.t(n)}</option>`).join('')}</select></label>
        </section>`;
    }
    function bindSettings(v) {
        v.querySelectorAll('[data-look-mode]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); set({ mode: b.dataset.lookMode }); v.querySelectorAll('[data-look-mode]').forEach((x) => x.classList.toggle('on', x === b)); }));
        const cust = v.querySelector('[data-look-custom]'), custL = cust && cust.closest('.acc');
        v.querySelectorAll('[data-look-acc]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); set({ accent: b.dataset.lookAcc }); v.querySelectorAll('[data-look-acc]').forEach((x) => x.classList.toggle('on', x === b)); custL && custL.classList.remove('on'); }));
        if (cust) {
            const pick = (e) => { e.stopPropagation(); const c = cust.value; set({ accent: c }); custL.style.setProperty('--c', c); custL.classList.add('on'); v.querySelectorAll('[data-look-acc]').forEach((x) => x.classList.remove('on')); };
            cust.addEventListener('input', pick); cust.addEventListener('change', pick); cust.addEventListener('click', (e) => e.stopPropagation());
        }
        v.querySelectorAll('[data-look]').forEach((el) => el.addEventListener('change', (e) => { e.stopPropagation(); set({ [el.dataset.look]: el.type === 'checkbox' ? el.checked : el.value }); UI.toast('Saved'); }));
        v.querySelectorAll('[data-go]').forEach((el) => (el.onclick = () => { location.hash = el.dataset.go; }));
        const rx = v.querySelector('[data-relax]'); if (rx) rx.addEventListener('change', (e) => { e.stopPropagation(); Store.setSetting('relax', +rx.value); UI.toast('Saved'); });
    }
    return { apply, get, set, settingsHTML, bindSettings, ACCENTS };
})();
window.Theme = Theme;
