/* Darcam — Sound: sound styles, 10-band equalizer, speed, reverb, 8D and loudness.
   The effects need the Windows app (they run inside the player there). On the phone
   and the website the speed still works; the page says what can't be used there. */
'use strict';

const Sound = (() => {
    const BANDS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
    const FLAT = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const PRESETS = {
        flat: ['Flat', FLAT],
        bass: ['Bass', [7, 6, 4, 2, 0, 0, 0, 0, 0, 0]],
        vocals: ['Vocals', [-2, -2, -1, 0, 2, 3, 4, 3, 1, 0]],
        bright: ['Bright', [0, 0, 0, 0, 0, 1, 2, 4, 5, 5]],
        soft: ['Soft', [1, 1, 1, 0, 0, -1, -2, -3, -3, -3]],
        party: ['Party', [6, 5, 2, 0, -1, 0, 2, 3, 4, 4]],
        acoustic: ['Acoustic', [3, 2, 1, 1, 2, 2, 3, 3, 2, 1]],
        laptop: ['Laptop speaker', [-6, -4, 1, 3, 2, 2, 3, 3, 2, 1]],
        earbuds: ['Earphones', [3, 3, 2, 0, -1, 0, 1, 2, 3, 2]],
        night: ['Late night', [-2, -1, 0, 0, 1, 1, 0, -1, -2, -3]],
        old: ['Old recording', [0, 1, 2, 2, 1, 2, 3, 2, -1, -3]],
    };
    // speed/keepPitch/room/spin/hp/lp/eq on top of the user's own equalizer
    const STYLES = {
        original: { n: 'Original', d: 'No effects', w: 'M2 12h20' },
        bass: { n: 'Bass boost', d: 'Strong bass, clear vocals', w: 'M2 14c3-8 6-8 9 0s6 8 9 0', eq: [8, 7, 5, 2, 0, 0, 0, 0, 0, 0] },
        clear: { n: 'Clear vocals', d: 'Easier to hear the words', w: 'M2 14h6l3-8 3 8h8', eq: [-3, -2, -1, 0, 2, 3, 4, 3, 1, 0] },
        quiet: { n: 'Low volume', d: 'Details stay clear when quiet', w: 'M2 13c4-2 6 2 10 0s6-2 10 0', eq: [4, 3, 1, 0, 0, 1, 2, 2, 2, 1], loud: 'loud' },
        concert: { n: 'Concert', d: 'Like a big hall', w: 'M4 18a8 8 0 0 1 16 0M7 18a5 5 0 0 1 10 0', room: 0.75, eq: [2, 1, 0, 0, 0, 0, 1, 1, 1, 0] },
        spin: { n: '8D', d: 'Moves around you · use headphones', w: 'M3 12a9 4 0 1 0 18 0a9 4 0 1 0-18 0', spin: true, room: 0.25 },
        lofi: { n: 'Lo-fi', d: 'Old tape, softer top', w: 'M2 13l3-3 3 3 3-3 3 3 3-3 3 3', speed: 0.95, keepPitch: false, hp: 180, lp: 3600, room: 0.15 },
        slowed: { n: 'Slowed + reverb', d: 'Slower and dreamy', w: 'M2 10c4-3 8 3 12 0s6 2 8 0M2 15c4-3 8 3 12 0s6 2 8 0', speed: 0.85, keepPitch: false, room: 0.55 },
        sped: { n: 'Sped up', d: 'Faster and higher', w: 'M2 12c2-4 4 4 6 0s4 4 6 0 4 4 6 0', speed: 1.2, keepPitch: false },
        nightcore: { n: 'Nightcore', d: 'Fastest and highest', w: 'M2 12l2-3 2 6 2-6 2 6 2-6 2 6 2-6 2 6 2-6 2 3', speed: 1.3, keepPitch: false, eq: [2, 1, 0, 0, 0, 0, 1, 2, 2, 2] },
    };
    const LOUD = [['off', 'Off'], ['loud', 'Loud'], ['normal', 'Normal'], ['quiet', 'Quiet'], ['night', 'Night']];
    const DEF = { style: 'original', eqOn: false, preset: 'flat', gains: FLAT.slice(), speed: 1, keepPitch: true, reverb: 0, loud: 'off' };

    const get = () => ({ ...DEF, ...(Store.settings.sound || {}) });
    const native = () => !!((window.Direct && Direct.enabled()) || (window.darcamNative && window.darcamNative.soundFx));
    const st = () => STYLES[get().style] || STYLES.original;
    // style speed × the user's speed slider
    const speed = () => { const s = get(); return Math.max(0.5, Math.min(2, (st().speed || 1) * (s.speed || 1))); };

    function config() {
        const s = get(), y = st();
        const gains = BANDS.map((_, i) => (s.eqOn ? (s.gains[i] || 0) : 0) + ((y.eq && y.eq[i]) || 0));
        return {
            on: true, gains, hp: y.hp || 0, lp: y.lp || 0,
            room: Math.max(y.room || 0, (+s.reverb || 0) / 100), spin: !!y.spin,
            loud: s.loud !== 'off' ? s.loud : (y.loud || 'off'),
            keepPitch: y.keepPitch === false ? false : s.keepPitch !== false,
            rate: Player.effRate ? Player.effRate() : speed(),
        };
    }
    function apply() {
        try { if (window.darcamNative && window.darcamNative.soundFx) window.darcamNative.soundFx(config()); } catch (e) {}
        try { if (window.Direct) Direct.applyFx(); } catch (e) {}
        try { Player.applyRate && Player.applyRate(); } catch (e) {}
    }
    function set(patch) { Store.setSetting('sound', { ...get(), ...patch }); apply(); }
    // the per-song speed changed: the Windows player needs the new total speed
    Bus.on('rate', () => { try { if (window.darcamNative && window.darcamNative.soundFx) window.darcamNative.soundFx(config()); } catch (e) {} });
    Bus.on('track', () => setTimeout(apply, 600));
    setTimeout(apply, 1500);

    // ---------- page ----------
    function eqSvg(g) {
        const W = 320, H = 130, x = (i) => 16 + i * ((W - 32) / 9), y = (db) => 58 - db * 4;
        const pts = g.map((d, i) => `${x(i)},${y(d)}`).join(' ');
        return `<svg class="snd-eq" viewBox="0 0 ${W} ${H}" role="img" aria-label="Equalizer curve">
            <line x1="0" x2="${W}" y1="58" y2="58" class="snd-mid"/>
            <polyline points="${pts}" class="snd-line"/>
            ${g.map((d, i) => `<circle cx="${x(i)}" cy="${y(d)}" r="6" class="snd-dot"/><text x="${x(i)}" y="${H - 4}" class="snd-f">${BANDS[i]}</text>`).join('')}</svg>`;
    }
    function page() {
        const s = get(), nat = native();
        const v = $('#view');
        v.innerHTML = `<div class="page snd">
            <header class="page-head"><h1 class="page-h">Sound</h1></header>
            ${nat ? '' : `<div class="snd-note">${ic('info')}<span><b>You're using Darcam in a browser.</b> A browser doesn't let Darcam touch the sound from YouTube's player, so sound styles, the equalizer, reverb and loudness only work in the Windows and Android apps. Here you can still change the speed.</span><a class="btn primary sm" href="https://github.com/Pidii1/darcam/releases/latest/download/Darcam-Setup.msi" target="_blank" rel="noopener">${ic('download')}<span>Get the Windows app</span></a></div>`}
            <section class="sec"><div class="sec-head"><h2>Sound style</h2></div>
                <div class="snd-styles">${Object.entries(STYLES).map(([k, y]) => `<button class="snd-style ${s.style === k ? 'on' : ''}" data-style="${k}" ${!nat && k !== 'original' ? 'disabled' : ''}>
                    <svg viewBox="0 0 24 24" preserveAspectRatio="none" aria-hidden="true"><path d="${y.w}"/></svg><b>${y.n}</b><small>${y.d}</small></button>`).join('')}</div></section>
            <section class="sec snd-card ${nat ? '' : 'off'}">
                <div class="snd-row"><h2>Equalizer</h2><input type="checkbox" class="switch" id="sndEqOn" ${s.eqOn ? 'checked' : ''} ${nat ? '' : 'disabled'} aria-label="Equalizer on"></div>
                <div class="chips">${Object.entries(PRESETS).map(([k, p]) => `<button class="chip sm ${s.eqOn && s.preset === k ? 'on' : ''}" data-preset="${k}" ${nat ? '' : 'disabled'}>${p[0]}</button>`).join('')}</div>
                <div class="snd-eqwrap">${eqSvg(s.gains)}</div>
                <div class="snd-bands">${BANDS.map((b, i) => `<label><input type="range" min="-12" max="12" step="1" value="${s.gains[i] || 0}" data-band="${i}" aria-label="${b} Hz" ${nat ? '' : 'disabled'}><span>${b}</span></label>`).join('')}</div>
            </section>
            <section class="sec snd-card">
                <div class="snd-sl"><span><b>Speed</b><em id="sndSpeedV">${(s.speed || 1).toFixed(2)}×</em></span><input type="range" min="0.5" max="1.5" step="0.05" value="${s.speed || 1}" id="sndSpeed" aria-label="Speed"></div>
                <label class="snd-row"><span><b>Keep the original pitch</b><small>${(STYLES[s.style] || {}).keepPitch === false ? 'Off for ' + (STYLES[s.style] || {}).n + ': that style changes the pitch' : 'Off: faster sounds higher, slower sounds deeper'}</small></span><input type="checkbox" class="switch" id="sndPitch" ${s.keepPitch !== false && (STYLES[s.style] || {}).keepPitch !== false ? 'checked' : ''} ${nat && (STYLES[s.style] || {}).keepPitch !== false ? '' : 'disabled'}></label>
                <div class="snd-sl ${nat ? '' : 'off'}"><span><b>Reverb</b><em id="sndRevV">${s.reverb ? s.reverb + '%' : 'Off'}</em></span><input type="range" min="0" max="100" step="5" value="${s.reverb || 0}" id="sndRev" aria-label="Reverb" ${nat ? '' : 'disabled'}></div>
            </section>
            <section class="sec snd-card ${nat ? '' : 'off'}">
                <h2>Same loudness for every song</h2><p class="muted small">So no song is suddenly too loud or too quiet</p>
                <div class="chips">${LOUD.map(([k, n]) => `<button class="chip sm ${s.loud === k ? 'on' : ''}" data-loud="${k}" ${nat ? '' : 'disabled'}>${n}</button>`).join('')}</div>
            </section>
            <div class="set-btns"><button class="btn ghost" id="sndReset">${ic('sync')}<span>Reset sound</span></button></div>
        </div>`;
        hydrateIcons(v);
        const redraw = () => { const s2 = get(); v.querySelector('.snd-eqwrap').innerHTML = eqSvg(s2.gains); };
        v.querySelectorAll('[data-style]').forEach((b) => (b.onclick = () => { const y = v.scrollTop; set({ style: b.dataset.style }); page(); v.scrollTop = y; UI.toast(STYLES[b.dataset.style].n); }));
        v.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => {
            const g = PRESETS[b.dataset.preset][1].slice();
            set({ preset: b.dataset.preset, gains: g, eqOn: true });
            $('#sndEqOn').checked = true;
            v.querySelectorAll('[data-preset]').forEach((x) => x.classList.toggle('on', x === b));
            v.querySelectorAll('[data-band]').forEach((r) => (r.value = g[+r.dataset.band]));
            redraw();
        }));
        $('#sndEqOn').onchange = (e) => { set({ eqOn: e.target.checked }); v.querySelectorAll('[data-preset]').forEach((x) => x.classList.toggle('on', e.target.checked && x.dataset.preset === get().preset)); };
        v.querySelectorAll('[data-band]').forEach((r) => (r.oninput = () => {
            const g = get().gains.slice(); g[+r.dataset.band] = +r.value;
            set({ gains: g, preset: 'custom', eqOn: true }); $('#sndEqOn').checked = true;
            v.querySelectorAll('[data-preset]').forEach((x) => x.classList.remove('on'));
            redraw();
        }));
        $('#sndSpeed').oninput = (e) => { set({ speed: +e.target.value }); $('#sndSpeedV').textContent = (+e.target.value).toFixed(2) + '×'; };
        $('#sndPitch').onchange = (e) => set({ keepPitch: e.target.checked });
        $('#sndRev').oninput = (e) => { set({ reverb: +e.target.value }); $('#sndRevV').textContent = +e.target.value ? e.target.value + '%' : 'Off'; };
        v.querySelectorAll('[data-loud]').forEach((b) => (b.onclick = () => { set({ loud: b.dataset.loud }); v.querySelectorAll('[data-loud]').forEach((x) => x.classList.toggle('on', x === b)); }));
        $('#sndReset').onclick = () => { Store.setSetting('sound', { ...DEF, gains: FLAT.slice() }); apply(); page(); UI.toast('Sound reset'); };
    }
    if (typeof Pages !== 'undefined' && Pages.addRoute) Pages.addRoute('sound', () => { $('#tbTitle').textContent = 'Sound'; page(); });
    return { speed, apply, get, config, STYLES };
})();
window.Sound = Sound;
