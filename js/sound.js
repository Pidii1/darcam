/* Darcam — Sound: sound styles, effects, speed and pitch, a 10-band equalizer, loudness, crossfade and the speaker to use.
   Every change is heard straight away, while the song plays. The effects need Darcam's own audio (the Windows and
   Android apps); in a browser, or when a song has to play through YouTube's player, only the speed works. */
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
        night: ['Late night', [-2, -1, 0, 0, 1, 1, 0, -1, -2, -3]],
        laptop: ['Laptop speaker', [-6, -4, 1, 3, 2, 2, 3, 3, 2, 1]],
        earbuds: ['Earphones', [3, 3, 2, 0, -1, 0, 1, 2, 3, 2]],
        street: ['On the go', [3, 2, 1, 0, 1, 2, 3, 3, 2, 1]],
        talk: ['Talk', [-4, -3, -1, 1, 3, 4, 4, 2, 0, -2]],
        oldsongs: ['Old songs', [2, 2, 1, 0, 0, 1, 2, 1, -1, -2]],
        old: ['Old recording', [0, 1, 2, 2, 1, 2, 3, 2, -1, -3]],
    };
    // each style: a picture (svg path on a 240×60 box), and what it does on top of your own settings
    const STYLES = {
        original: { n: 'Original', d: 'No effects', art: '<path d="M6 30H234"/><circle cx="120" cy="30" r="5" class="f"/>' },
        bass: { n: 'Bass boost', d: 'Stronger bass, vocals stay clear', art: '<path d="M6 34C40 6 80 6 120 34S200 62 234 34"/>', eq: [8, 7, 5, 2, 0, 0, 0, 0, 0, 0] },
        clear: { n: 'Clear vocals', d: 'Easier to hear the words', art: '<path d="M6 46H96L120 14L144 46H234"/><circle cx="120" cy="10" r="4" class="f"/>', eq: [-3, -2, -1, 0, 2, 3, 4, 3, 1, 0] },
        quiet: { n: 'Low volume', d: 'Details stay clear when quiet', art: '<path d="M6 40C30 32 54 48 78 40S126 32 150 40 198 48 222 40"/><path d="M214 10a10 10 0 1 0 12 14a8 8 0 0 1-12-14z"/>', eq: [4, 3, 1, 0, 0, 1, 2, 2, 2, 1], loud: 'normal' },
        concert: { n: 'Concert', d: 'Like a big hall', art: '<path d="M6 54H234"/><path d="M70 54a50 40 0 0 1 100 0M88 54a32 26 0 0 1 64 0M104 54a16 13 0 0 1 32 0"/>', room: 0.75, eq: [2, 1, 0, 0, 0, 0, 1, 1, 1, 0] },
        spin: { n: '8D', d: 'Moves around you · use headphones', art: '<ellipse cx="120" cy="32" rx="78" ry="18"/><circle cx="120" cy="32" r="7" class="f dim"/><circle cx="190" cy="40" r="5" class="f"/>', spin: true, room: 0.25 },
        lofi: { n: 'Lo-fi', d: 'Old tape, softer top', art: '<path d="M6 34h14v-8h14v-8h14v8h14v8h14v8h14v-8h14v-8h14v-8h14v8h14v8h14v8h14v-8h14v-8h14v8"/>', tempo: 0.95, hp: 180, lp: 3600, room: 0.15 },
        slowed: { n: 'Slowed + reverb', d: 'Slower and dreamy', art: '<path d="M6 34C50 6 90 50 130 30S200 14 234 30"/><path d="M6 26C50 0 90 44 130 24S200 8 234 24" class="dim"/><path d="M6 42C50 14 90 58 130 38S200 22 234 38" class="dim"/>', tempo: 0.85, room: 0.55 },
        sped: { n: 'Sped up', d: 'Faster and higher', art: '<path d="M6 30C20 6 34 6 48 30S76 54 90 30 118 6 132 30 160 54 174 30 202 6 216 30 230 42 234 36"/>', tempo: 1.2 },
        nightcore: { n: 'Nightcore', d: 'Fastest and highest', art: '<path d="M6 30C12 24 18 24 24 30S36 36 42 30C50 18 58 18 66 30S82 42 90 30C100 12 110 12 120 30S140 48 150 30C162 6 174 6 186 30S210 54 222 30 232 10 234 20"/>', tempo: 1.3, eq: [2, 1, 0, 0, 0, 0, 1, 2, 2, 2] },
    };
    const LOUD = [
        ['off', 'Each song as it is', ''],
        ['loud', 'Full', '−14 LUFS'],
        ['normal', 'Standard', '−16 LUFS'],
        ['quiet', 'Calm', '−20 LUFS'],
        ['night', 'Night', '−23 LUFS'],
    ];
    const DEF = { style: 'original', eqOn: false, preset: 'flat', gains: FLAT.slice(), speed: 1, tempo: null, pitch: 0, reverb: null, loud: 'off', sink: '' };

    let bypass = false;                                   // "Hear the original" is held down
    const get = () => ({ ...DEF, ...(Store.settings.sound || {}) });
    const native = () => !!((window.Direct && Direct.enabled()) || (window.darcamNative && window.darcamNative.soundFx));
    const st = () => STYLES[get().style] || STYLES.original;
    const clampN = (x, a, b) => Math.max(a, Math.min(b, x));
    // Slowed / sped up: tempo and pitch together. Follows the style until you move the slider.
    const tempo = () => { if (bypass) return 1; const s = get(); return clampN(s.tempo != null ? +s.tempo : (st().tempo || 1), 0.5, 1.5); };
    const reverbPct = () => { const s = get(); return s.reverb != null ? +s.reverb : Math.round((st().room || 0) * 100); };
    // the total speed the player uses (with the per-song speed on top, in player.js)
    const speed = () => { if (bypass) return 1; const s = get(); return clampN((+s.speed || 1) * tempo(), 0.25, 2); };
    const usePitchShifter = () => !!(window.Direct && Direct.enabled() && Direct.canPitch && Direct.canPitch());

    function config() {
        const s = get(), y = st();
        if (bypass) return { on: true, gains: FLAT.slice(), hp: 0, lp: 0, room: 0, spin: false, loud: 'off', keepPitch: true, pitch: 1, rate: 1 };
        const gains = BANDS.map((_, i) => (s.eqOn ? (s.gains[i] || 0) : 0) + ((y.eq && y.eq[i]) || 0));
        const tp = tempo(), semis = +s.pitch || 0;
        // with Darcam's own audio the speed slider never changes the pitch: the pitch comes only from Slowed/sped up and Pitch
        const shifter = usePitchShifter() && (Math.abs(tp - 1) > 1e-3 || semis !== 0);
        return {
            on: true, gains, hp: y.hp || 0, lp: y.lp || 0,
            room: reverbPct() / 100, spin: !!y.spin,
            loud: s.loud !== 'off' ? s.loud : (y.loud || 'off'),
            keepPitch: shifter ? true : Math.abs(tp - 1) < 1e-3,
            pitch: shifter ? tp * Math.pow(2, semis / 12) : 1,
            rate: Player.effRate ? Player.effRate() : speed(),
        };
    }
    function apply() {
        try { if (window.darcamNative && window.darcamNative.soundFx) window.darcamNative.soundFx(config()); } catch (e) {}
        try { if (window.Direct) Direct.applyFx(); } catch (e) {}
        try { Player.applyRate && Player.applyRate(); } catch (e) {}
    }
    function set(patch) { Store.setSetting('sound', { ...get(), ...patch }); apply(); }
    Bus.on('rate', () => { try { if (window.darcamNative && window.darcamNative.soundFx) window.darcamNative.soundFx(config()); } catch (e) {} });
    Bus.on('track', () => setTimeout(apply, 600));
    setTimeout(() => { apply(); const sk = get().sink; if (sk && window.Direct && Direct.setSink) Direct.setSink(sk); }, 1500);

    // ---------- page ----------
    const pct = (v, a, b) => ((v - a) / (b - a)) * 100;
    function slider(id, label, min, max, step, val, txt) {
        return `<div class="snd-sl"><div class="snd-sl-h"><b>${label}</b><em id="${id}V">${txt}</em></div>
            <input type="range" class="snd-range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}" style="--p:${pct(val, min, max)}%" aria-label="${label}"></div>`;
    }
    const tempoTxt = (v) => (Math.abs(v - 1) < 0.005 ? 'Normal' : v < 1 ? 'Slowed ' + Math.round((1 - v) * 100) + '%' : 'Sped up ' + Math.round((v - 1) * 100) + '%');
    const pitchTxt = (v) => (!v ? 'Original' : (v > 0 ? '+' : '−') + Math.abs(v) + ' semitone' + (Math.abs(v) === 1 ? '' : 's'));
    const revTxt = (v) => (!v ? 'Off' : v + '%');

    // the equalizer curve: drag a dot up or down (or focus it and use the arrow keys)
    function eqSvg(g, on) {
        const W = 1000, H = 220, x = (i) => 40 + i * ((W - 80) / 9), y = (db) => 100 - db * 7;
        const pts = g.map((d, i) => [x(i), y(d)]);
        let path = `M0 ${pts[0][1]} L${pts[0][0]} ${pts[0][1]}`;
        for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2; path += ` C${cx} ${y0} ${cx} ${y1} ${x1} ${y1}`; }
        path += ` L${W} ${pts[pts.length - 1][1]}`;
        return `<svg class="snd-eq ${on ? 'on' : ''}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="group" aria-label="Equalizer">
            ${[-12, -6, 0, 6, 12].map((d) => `<line x1="0" x2="${W}" y1="${y(d)}" y2="${y(d)}" class="snd-grid ${d === 0 ? 'z' : ''}"/>`).join('')}
            <path d="${path}" class="snd-curve"/>
            ${pts.map(([cx, cy], i) => `<circle cx="${cx}" cy="${cy}" r="9" class="snd-dot" data-dot="${i}" tabindex="0" role="slider" aria-label="${BANDS[i]} Hz" aria-valuemin="-12" aria-valuemax="12" aria-valuenow="${g[i]}"/>`).join('')}
        </svg><div class="snd-eq-f">${BANDS.map((b, i) => `<span style="left:${(x(i) / W) * 100}%">${b}</span>`).join('')}</div>`;
    }

    function statusLine() {
        if (!native()) return { cls: 'warn', t: 'You\'re using Darcam in a browser', d: 'A browser doesn\'t let Darcam touch the sound from YouTube\'s player, so only the speed works here. Get the Windows or Android app for everything else.' };
        const m = window.Direct && Direct.status ? Direct.status() : 'direct';
        if (m === 'youtube') return { cls: 'warn', t: 'This song is playing through YouTube\'s player', d: 'YouTube didn\'t let Darcam get this song\'s audio, so only the speed works for it. The next song tries Darcam\'s own audio again.' };
        if (m === 'raw') return { cls: 'warn', t: 'Effects are off for this song', d: 'This song is playing straight from YouTube on your phone. The next song tries again.' };
        return { cls: 'ok', t: 'Every change is heard right away', d: 'Darcam plays the sound itself, so styles, effects, the equalizer and pitch all work while the song plays.' };
    }

    function page() {
        const s = get(), nat = native(), y = st(), sl = statusLine();
        const v = $('#view');
        const tp = tempo(), rp = reverbPct();
        v.innerHTML = `<div class="page snd2">
            <header class="snd-head"><button class="icon-btn snd-back" data-back aria-label="Back">${ic('back')}</button><h1>Sound</h1></header>
            <div class="snd-status ${sl.cls}"><span class="snd-dot-s"></span><span><b>${esc(sl.t)}</b><small>${esc(sl.d)}</small></span>
                ${!nat ? `<a class="btn primary sm" href="https://github.com/Pidii1/darcam/releases/latest/download/Darcam-Setup.msi" target="_blank" rel="noopener">${ic('download')}<span>Windows app</span></a>` : ''}</div>
            <div class="snd-bar"><h2>Sound style</h2><span class="snd-bar-btns">
                <button class="btn ghost sm" id="sndHold" title="Hold to hear the song without any of your sound settings">${ic('headphones')}<span>Hear the original</span></button>
                <button class="btn ghost sm" id="sndReset">${ic('sync')}<span>Reset all</span></button></span></div>
            <div class="snd-styles2">${Object.entries(STYLES).map(([k, yy]) => `<button class="snd-st ${s.style === k ? 'on' : ''}" data-style="${k}" ${!nat && k !== 'original' ? 'disabled' : ''}>
                <svg viewBox="0 0 240 60" aria-hidden="true">${yy.art}</svg><b>${yy.n}</b><small>${yy.d}</small>${s.style === k ? `<i class="snd-tick">${ic('check')}</i>` : ''}</button>`).join('')}</div>
            <div class="snd-two">
                <section class="snd-card ${nat ? '' : 'off'}"><h2>Effects</h2>
                    ${slider('sndRev', 'Reverb', 0, 100, 1, rp, revTxt(rp) + (s.reverb == null && rp ? ' · from the style' : ''))}
                    ${slider('sndTempo', 'Slowed / sped up', 0.6, 1.4, 0.01, tp, tempoTxt(tp))}
                    <p class="snd-hint">Changes the tempo and the pitch together.</p>
                </section>
                <section class="snd-card"><h2>Speed and pitch</h2>
                    ${slider('sndSpeed', 'Speed', 0.5, 2, 0.05, s.speed || 1, (+s.speed || 1).toFixed(2).replace(/0$/, '') + '×')}
                    <div class="${nat ? '' : 'off'}">${slider('sndPitch', 'Pitch', -12, 12, 1, s.pitch || 0, pitchTxt(s.pitch || 0))}</div>
                    <div class="snd-oct ${nat ? '' : 'off'}"><b>Octave</b><span class="seg">
                        <button data-oct="-12" class="${(s.pitch || 0) === -12 ? 'on' : ''}">Lower</button><button data-oct="0" class="${!(s.pitch || 0) ? 'on' : ''}">Original</button><button data-oct="12" class="${(s.pitch || 0) === 12 ? 'on' : ''}">Higher</button></span></div>
                </section>
            </div>
            <section class="snd-card ${nat ? '' : 'off'}">
                <div class="snd-row"><h2>Equalizer</h2><input type="checkbox" class="switch" id="sndEqOn" ${s.eqOn ? 'checked' : ''} ${nat ? '' : 'disabled'} aria-label="Equalizer on"></div>
                <div class="chips snd-presets">${Object.entries(PRESETS).map(([k, p]) => `<button class="chip sm ${s.eqOn && s.preset === k ? 'on' : ''}" data-preset="${k}" ${nat ? '' : 'disabled'}>${p[0]}</button>`).join('')}</div>
                <div class="snd-eqwrap">${eqSvg(s.gains, s.eqOn)}</div>
            </section>
            <div class="snd-three">
                <section class="snd-card ${nat ? '' : 'off'}"><h3>${ic('volume')}<span>Same loudness</span></h3>
                    <div class="snd-list">${LOUD.map(([k, n, l]) => `<button class="snd-li ${s.loud === k ? 'on' : ''}" data-loud="${k}" ${nat ? '' : 'disabled'}><span>${n}${l ? ` <em>(${l})</em>` : ''}</span>${s.loud === k ? ic('check') : ''}</button>`).join('')}</div></section>
                <section class="snd-card"><h3>${ic('queue')}<span>Between songs</span></h3>
                    ${slider('sndXf', 'Crossfade', 0, 12, 1, parseFloat(Store.settings.crossfade) || 0, (parseFloat(Store.settings.crossfade) || 0) ? (parseFloat(Store.settings.crossfade)) + ' s' : 'Off')}
                    <label class="snd-row snd-auto"><span><b>Autoplay</b><small>Similar songs when the queue ends</small></span><input type="checkbox" class="switch" id="sndAuto" ${Store.settings.autoplay ? 'checked' : ''}></label></section>
                <section class="snd-card ${nat && window.Direct && Direct.setSink ? '' : 'off'}"><h3>${ic('speaker')}<span>Play on</span></h3>
                    <div class="snd-list" id="sndSinks"><button class="snd-li ${!s.sink ? 'on' : ''}" data-sink=""><span>${/Android/i.test(navigator.userAgent) ? 'This phone' : 'Follow Windows'}</span>${!s.sink ? ic('check') : ''}</button></div></section>
            </div>
        </div>`;
        hydrateIcons(v);
        const rangeFill = (r) => r.style.setProperty('--p', pct(+r.value, +r.min, +r.max) + '%');
        v.querySelectorAll('.snd-range').forEach((r) => r.addEventListener('input', () => rangeFill(r)));
        v.querySelector('[data-back]').onclick = () => history.back();

        // styles: the new style's tempo and reverb take over
        v.querySelectorAll('[data-style]').forEach((b) => (b.onclick = () => {
            const k = b.dataset.style; set({ style: k, tempo: null, reverb: null });
            const sc = $('#view').scrollTop; page(); $('#view').scrollTop = sc;
        }));
        // hold to hear the song without your settings
        const hold = $('#sndHold');
        const hOn = () => { if (bypass) return; bypass = true; hold.classList.add('on'); apply(); };
        const hOff = () => { if (!bypass) return; bypass = false; hold.classList.remove('on'); apply(); };
        hold.addEventListener('pointerdown', hOn); ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((e) => hold.addEventListener(e, hOff));
        hold.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); hOn(); } });
        hold.addEventListener('keyup', hOff);
        $('#sndReset').onclick = () => { Store.setSetting('sound', { ...DEF, gains: FLAT.slice(), sink: get().sink }); apply(); page(); UI.toast('Sound reset'); };

        $('#sndRev').oninput = (e) => { set({ reverb: +e.target.value }); $('#sndRevV').textContent = revTxt(+e.target.value); };
        $('#sndTempo').oninput = (e) => { set({ tempo: +e.target.value }); $('#sndTempoV').textContent = tempoTxt(+e.target.value); };
        $('#sndSpeed').oninput = (e) => { set({ speed: +e.target.value }); $('#sndSpeedV').textContent = (+e.target.value).toFixed(2).replace(/0$/, '') + '×'; };
        const setPitch = (p) => { set({ pitch: p }); $('#sndPitch').value = p; rangeFill($('#sndPitch')); $('#sndPitchV').textContent = pitchTxt(p); v.querySelectorAll('[data-oct]').forEach((x) => x.classList.toggle('on', +x.dataset.oct === p)); };
        $('#sndPitch').oninput = (e) => setPitch(+e.target.value);
        v.querySelectorAll('[data-oct]').forEach((b) => (b.onclick = () => setPitch(+b.dataset.oct)));

        // equalizer
        const redraw = () => { const s2 = get(); v.querySelector('.snd-eqwrap').innerHTML = eqSvg(s2.gains, s2.eqOn); bindDots(); };
        v.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => {
            set({ preset: b.dataset.preset, gains: PRESETS[b.dataset.preset][1].slice(), eqOn: true });
            $('#sndEqOn').checked = true; v.querySelectorAll('[data-preset]').forEach((x) => x.classList.toggle('on', x === b)); redraw();
        }));
        $('#sndEqOn').onchange = (e) => { set({ eqOn: e.target.checked }); v.querySelectorAll('[data-preset]').forEach((x) => x.classList.toggle('on', e.target.checked && x.dataset.preset === get().preset)); redraw(); };
        const setBand = (i, db) => {
            const g = get().gains.slice(); g[i] = clampN(Math.round(db), -12, 12); if (g[i] === get().gains[i] && get().eqOn) return;
            set({ gains: g, preset: 'custom', eqOn: true }); $('#sndEqOn').checked = true;
            v.querySelectorAll('[data-preset]').forEach((x) => x.classList.remove('on'));
        };
        function bindDots() {
            const svg = v.querySelector('.snd-eq'); if (!svg) return;
            // press anywhere on the curve area: the nearest band follows your finger or mouse up and down
            svg.addEventListener('pointerdown', (e) => {
                if (!nat) return; e.preventDefault();
                const r0 = svg.getBoundingClientRect(), fx = ((e.clientX - r0.left) / r0.width) * 1000;
                const i = clampN(Math.round((fx - 40) / (920 / 9)), 0, 9);
                const move = (ev) => {
                    const cur = v.querySelector('.snd-eq'); if (!cur) return; const r = cur.getBoundingClientRect(); if (!r.height) return;
                    setBand(i, (100 - ((ev.clientY - r.top) / r.height) * 220) / 7);
                    // update the curve in place (the page must not move under your finger)
                    const s2 = get(), tmp = document.createElement('div'); tmp.innerHTML = eqSvg(s2.gains, s2.eqOn);
                    cur.innerHTML = tmp.querySelector('svg').innerHTML; cur.classList.toggle('on', s2.eqOn);
                    const nd = cur.querySelector(`[data-dot="${i}"]`); nd && nd.classList.add('drag');
                };
                move(e);
                const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up); const nd = v.querySelector('.snd-dot.drag'); nd && nd.classList.remove('drag'); };
                document.addEventListener('pointermove', move); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
            });
            svg.querySelectorAll('[data-dot]').forEach((d) => {
                const i = +d.dataset.dot;
                d.addEventListener('keydown', (e) => {
                    if (!nat) return; const g = get().gains;
                    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); setBand(i, (g[i] || 0) + 1); redraw(); v.querySelector(`[data-dot="${i}"]`).focus(); }
                    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); setBand(i, (g[i] || 0) - 1); redraw(); v.querySelector(`[data-dot="${i}"]`).focus(); }
                });
            });
        }
        bindDots();

        v.querySelectorAll('[data-loud]').forEach((b) => (b.onclick = () => { set({ loud: b.dataset.loud }); const sc = $('#view').scrollTop; page(); $('#view').scrollTop = sc; }));
        $('#sndXf').oninput = (e) => { const x = +e.target.value; Store.setSetting('crossfade', String(x)); $('#sndXfV').textContent = x ? x + ' s' : 'Off'; };
        $('#sndAuto').onchange = (e) => Store.setSetting('autoplay', e.target.checked);

        // speakers and headphones
        const sinks = $('#sndSinks');
        const pickSink = async (id) => { set({ sink: id }); try { await Direct.setSink(id); } catch (e) {} sinks.querySelectorAll('[data-sink]').forEach((x) => { const on = x.dataset.sink === id; x.classList.toggle('on', on); const c = x.querySelector('.ic, svg'); if (c) c.remove(); if (on) x.insertAdjacentHTML('beforeend', ic('check')); }); };
        sinks.addEventListener('click', (e) => { const b = e.target.closest('[data-sink]'); if (b && nat) pickSink(b.dataset.sink); });
        if (nat && navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
            navigator.mediaDevices.enumerateDevices().then((list) => {
                const outs = list.filter((d) => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
                sinks.insertAdjacentHTML('beforeend', outs.map((d, k) => `<button class="snd-li ${get().sink === d.deviceId ? 'on' : ''}" data-sink="${esc(d.deviceId)}"><span>${esc(d.label || 'Speaker ' + (k + 1))}</span>${get().sink === d.deviceId ? ic('check') : ''}</button>`).join(''));
            }).catch(() => {});
        }
        // the status line follows the song (Darcam's own audio or YouTube's player)
        const tick = () => { if (!document.body.contains(v.querySelector('.snd2'))) return; const n = statusLine(), el = v.querySelector('.snd-status'); if (el && !el.classList.contains(n.cls) || (el && el.querySelector('b').textContent !== n.t)) { el.className = 'snd-status ' + n.cls; el.querySelector('b').textContent = n.t; el.querySelector('small').textContent = n.d; } setTimeout(tick, 1500); };
        setTimeout(tick, 1500);
    }
    if (typeof Pages !== 'undefined' && Pages.addRoute) Pages.addRoute('sound', () => { $('#tbTitle').textContent = 'Sound'; page(); });
    return { speed, apply, get, config, STYLES };
})();
window.Sound = Sound;
