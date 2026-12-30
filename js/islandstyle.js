/* Darcam — Dynamic Island style editor (Settings → Dynamic Island → Style).
   Saves Store.settings.island; the bridge sends it to the island with every update,
   so the Windows island and the Android island both follow it. */
'use strict';

const IslandStyle = (() => {
    const DEF = { shape: 'notch', bg: 'black', art: 'square', viz: 'bars', prog: 'off', show: 'lyric', glow: 'off', motion: 'bouncy', op: '100', pos: 'center', open: 'hover', pop: true, hide: '0' };
    const PRESETS = [
        ['Classic', { shape: 'notch', bg: 'black', art: 'square', viz: 'bars', prog: 'off', glow: 'off', show: 'lyric' }],
        ['Glow', { shape: 'pill', bg: 'pink', art: 'round', viz: 'pink', prog: 'line', glow: 'pink', show: 'lyric' }],
        ['Glass', { shape: 'pill', bg: 'glass', art: 'round', viz: 'wave', prog: 'ring', glow: 'off', show: 'title' }],
        ['Vinyl', { shape: 'notch', bg: 'blur', art: 'vinyl', viz: 'dots', prog: 'line', glow: 'cover', show: 'lyric' }],
        ['Cover colour', { shape: 'notch', bg: 'cover', art: 'square', viz: 'wave', prog: 'line', glow: 'off', show: 'lyric' }],
        ['Minimal', { shape: 'compact', bg: 'black', art: 'round', viz: 'bars', prog: 'ring', glow: 'off', show: 'off' }],
    ];
    // [key, label, options, pcOnly]
    const OPTS = [
        ['shape', 'Shape', [['notch', 'Notch'], ['pill', 'Floating pill'], ['compact', 'Compact']], true],
        ['bg', 'Background', [['black', 'Black'], ['cover', 'Cover colour'], ['blur', 'Blurred cover'], ['glass', 'Glass'], ['pink', 'Darcam pink']]],
        ['art', 'Cover', [['square', 'Rounded square'], ['round', 'Circle'], ['vinyl', 'Spinning vinyl']]],
        ['viz', 'Visualizer', [['bars', 'Bars'], ['wave', 'Wave'], ['dots', 'Dots'], ['pink', 'Pink bars'], ['off', 'Off']]],
        ['prog', 'Progress when closed', [['off', 'Off'], ['line', 'Line'], ['ring', 'Ring on cover']]],
        ['show', 'Text when closed', [['lyric', 'Lyric line'], ['title', 'Song and artist'], ['off', 'Nothing']]],
        ['glow', 'Glowing edge', [['off', 'Off'], ['pink', 'Pink'], ['cover', 'Cover colour']]],
        ['motion', 'Animation', [['bouncy', 'Bouncy'], ['calm', 'Calm']]],
        ['op', 'See-through', [['100', 'Solid'], ['90', 'A little'], ['80', 'More']]],
        ['pos', 'Position', [['left', 'Left'], ['center', 'Middle'], ['right', 'Right']], true],
        ['open', 'Opens when you', [['hover', 'Point at it'], ['click', 'Click it']], true],
        ['hide', 'Hide when paused for', [['0', 'Never'], ['1', '1 minute'], ['5', '5 minutes'], ['15', '15 minutes']]],
    ];
    const get = () => ({ ...DEF, ...(Store.settings.island || {}) });
    const android = () => !!(window.DarcamBridge && DarcamBridge.island.isAndroid());

    const demoCover = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb36b"/><stop offset=".55" stop-color="#e5243b"/><stop offset="1" stop-color="#3a0712"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/></svg>');
    function demoState(st) {
        let s = null;
        try { s = window.DarcamBridge && DarcamBridge.snapshot(); } catch (e) {}
        if (!s || !s.has) s = { has: true, id: 'demo', title: 'Song title', artist: 'Artist', cover: demoCover, playing: true, position: 74, duration: 212, lyric: '[The line being sung now]', nextLyric: '[The next line]', lyricProgress: .45, liked: true, tint: '150, 30, 50' };
        return { ...s, playing: true, st };
    }

    function open() {
        let st = get(), view = 'closed', fr = null;
        const pc = !android();
        const row = ([k, label, opts, pcOnly]) => pcOnly && !pc ? '' : `<div class="isd-row"><b>${label}</b><div class="isd-chips">${opts.map(([v, n]) => `<button class="chip sm ${String(st[k]) === v ? 'on' : ''}" data-k="${k}" data-v="${v}">${n}</button>`).join('')}</div></div>`;
        const html = `<h3>Dynamic Island style</h3>
            <div class="isd-prev"><div class="isd-frame"><iframe title="Island preview" src="island.html?preview=1" tabindex="-1"></iframe></div>
                <div class="seg2 isd-view">${[['closed', 'Closed'], ['open', 'Open'], ['lyrics', 'Lyrics page']].map(([k, n]) => `<button class="${k === view ? 'on' : ''}" data-view="${k}">${n}</button>`).join('')}</div></div>
            <div class="isd-row"><b>Ready-made styles</b><div class="isd-chips">${PRESETS.map(([n], i) => `<button class="chip sm" data-preset="${i}">${n}</button>`).join('')}</div></div>
            <div class="isd-opts">${OPTS.map(row).join('')}
                <label class="isd-row isd-tog"><span><b>Pop open when the song changes</b><small>Shows the new song for 3 seconds</small></span><input type="checkbox" class="switch" data-pop ${st.pop ? 'checked' : ''}></label>
                ${pc ? '' : '<p class="muted small">On a phone the island always sits around the front camera, so shape and position are set by your phone.</p>'}
            </div>
            <div class="modal-actions"><button class="btn ghost" data-reset>Reset</button><button class="btn primary" data-close>Done</button></div>`;
        UI.modal(html, (m) => {
            m.classList.add('isd');
            setTimeout(() => { m.scrollTop = 0; if (document.activeElement && m.contains(document.activeElement)) document.activeElement.blur(); }, 90);
            fr = m.querySelector('iframe');
            const send = () => {
                if (!fr || !fr.contentWindow) return;
                fr.contentWindow.postMessage({ darcamState: demoState(st) }, '*');
                fr.contentWindow.postMessage({ darcamSet: { pinned: view !== 'closed', page: view === 'lyrics' ? 2 : 1, hidden: false } }, '*');
            };
            const fit = () => { const box = m.querySelector('.isd-frame'); if (box) box.style.setProperty('--k', Math.min(1, box.clientWidth / 680)); };
            fr.addEventListener('load', () => { send(); setTimeout(send, 300); });
            const tick = setInterval(() => { if (!document.body.contains(m)) { clearInterval(tick); window.removeEventListener('resize', fit); return; } send(); }, 1000);
            window.addEventListener('resize', fit); setTimeout(fit, 0);
            const save = () => { Store.setSetting('island', { ...st }); try { DarcamBridge.push(true); } catch (e) {} send(); };
            const paint = () => {
                m.querySelectorAll('[data-k]').forEach((b) => b.classList.toggle('on', String(st[b.dataset.k]) === b.dataset.v));
                const p = m.querySelector('[data-pop]'); if (p) p.checked = !!st.pop;
            };
            m.addEventListener('click', (e) => {
                const c = e.target.closest('[data-k]');
                if (c) { st[c.dataset.k] = c.dataset.v; paint(); save(); return; }
                const pr = e.target.closest('[data-preset]');
                if (pr) { st = { ...st, ...PRESETS[+pr.dataset.preset][1] }; if (!pc) st.shape = 'notch'; paint(); save(); UI.toast(PRESETS[+pr.dataset.preset][0]); return; }
                const vw = e.target.closest('[data-view]');
                if (vw) { view = vw.dataset.view; m.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b === vw)); send(); return; }
                if (e.target.closest('[data-reset]')) { st = { ...DEF }; paint(); save(); UI.toast('Dynamic Island reset'); }
            });
            m.querySelector('[data-pop]').addEventListener('change', (e) => { st.pop = e.target.checked; save(); });
        });
    }
    return { open, get, DEF };
})();
window.IslandStyle = IslandStyle;
