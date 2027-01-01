/* Darcam — extras: sleep timer, keyboard shortcuts, listening stats (Wrapped), Daily Mix, lyric cards. */
'use strict';

// platform classes for CSS (Windows app / Android app)
try {
    if (window.darcamNative && window.darcamNative.toggleMini) document.documentElement.classList.add('is-electron');
    if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) document.documentElement.classList.add('is-cap');
} catch (e) {}

// =====================================================================
// Sleep timer: stop after N minutes or at the end of the song, fading out
// =====================================================================
const Sleep = (() => {
    let mode = null, endAt = 0, timer = null, fading = false;
    const FADE = 20;                       // seconds of fade before stopping
    const engineVol = (v) => { try { const e = Player.engine; if (e && !Player.state.muted) e.setVolume(Math.round(v)); } catch (e) {} };

    function set(min) {
        cancel(true);
        mode = 'time'; endAt = Date.now() + min * 60e3;
        start();
        Bus.emit('toast', { msg: `Sleep timer: music stops in ${min} min`, type: 'success' });
    }
    function endOfSong() {
        cancel(true);
        if (!Player.current()) { Bus.emit('toast', { msg: 'Play a song first' }); return; }
        mode = 'song';
        start();
        Bus.emit('toast', { msg: 'Sleep timer: music stops after this song', type: 'success' });
    }
    function start() { clearInterval(timer); timer = setInterval(tick, 500); Bus.emit('sleep', status()); }
    function cancel(quiet) {
        clearInterval(timer); timer = null;
        if (fading) Player.setVolume(Player.state.volume);
        fading = false; mode = null; endAt = 0;
        Bus.emit('sleep', status());
        if (!quiet) Bus.emit('toast', { msg: 'Sleep timer off' });
    }
    function left() {
        if (mode === 'time') return Math.max(0, (endAt - Date.now()) / 1000);
        if (mode === 'song') {
            // stop before a crossfade would start the next song
            const cf = parseFloat(Store.settings.crossfade) || 0;
            return Math.max(0, (Player.state.duration || 0) - Player.time() - cf - 0.6);
        }
        return 0;
    }
    function tick() {
        if (!mode) return;
        const l = left();
        const P = Player.state;
        if (mode === 'song' && !P.duration) return;
        if (l <= FADE && P.playing) {
            fading = true;
            engineVol(P.volume * Math.max(0, l / FADE));
        }
        if (l <= 0.05) {
            Player.pause();
            const v = P.volume; setTimeout(() => Player.setVolume(v), 400);
            fading = false;
            clearInterval(timer); timer = null; mode = null;
            Bus.emit('sleep', status());
            Bus.emit('toast', { msg: 'Sleep timer: music stopped. Good night 🌙' });
            return;
        }
        Bus.emit('sleep', status());
    }
    function status() { return { on: !!mode, mode, left: left() }; }
    function label() {
        if (!mode) return '';
        if (mode === 'song') return 'End of song';
        const m = Math.ceil(left() / 60); return m + ' min';
    }
    function menu(anchor) {
        UI.openMenu(anchor, [
            ...[15, 30, 45, 60, 90].map((m) => ({ icon: 'moon', label: m + ' minutes', run: () => set(m) })),
            { icon: 'music', label: 'End of this song', run: () => endOfSong() },
            mode ? '-' : null,
            mode ? { icon: 'x', label: `Turn off (${label()} left)`, run: () => cancel() } : null,
        ]);
    }
    return { set, endOfSong, cancel, status, label, menu };
})();

// =====================================================================
// Keyboard shortcuts (Windows / desktop web)
// =====================================================================
const Shortcuts = (() => {
    const LIST = [
        ['Space', 'Play / pause'], ['Ctrl + →', 'Next song'], ['Ctrl + ←', 'Previous song'],
        ['→ / ←', 'Forward / back 5 s'], ['↑ / ↓', 'Volume up / down'], ['M', 'Mute'],
        ['L', 'Lyrics'], ['H', 'Like song'], ['S', 'Shuffle'], ['R', 'Repeat'], ['Q', 'Queue'],
        ['Ctrl + K  or  /', 'Search'], ['Esc', 'Close player'],
    ];
    function typing(e) {
        const t = e.target;
        return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    }
    document.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.altKey) return;
        const ctrl = e.ctrlKey || e.metaKey;
        if (ctrl && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); location.hash = '#/search'; setTimeout(() => { const i = document.querySelector('.page.search input'); if (i) i.focus(); }, 80); return; }
        if (typing(e)) return;
        const P = Player.state;
        const k = e.key;
        let done = true;
        if (k === ' ' || k === 'Spacebar') Player.toggle();
        else if (ctrl && k === 'ArrowRight') Player.next();
        else if (ctrl && k === 'ArrowLeft') Player.prev();
        else if (k === 'ArrowRight') Player.seek(Player.time() + 5);
        else if (k === 'ArrowLeft') Player.seek(Player.time() - 5);
        else if (k === 'ArrowUp') Player.setVolume(Math.min(100, (P.muted ? 0 : P.volume) + 5));
        else if (k === 'ArrowDown') Player.setVolume(Math.max(0, (P.muted ? 0 : P.volume) - 5));
        else if (ctrl) done = false;
        else if (k === 'm' || k === 'M') Player.toggleMute();
        else if (k === 'l' || k === 'L') UI.toggleLyrics();
        else if (k === 'h' || k === 'H') { if (Player.current()) UI.toggleLike(Player.current()); }
        else if (k === 's' || k === 'S') Player.toggleShuffle();
        else if (k === 'r' || k === 'R') Player.cycleRepeat();
        else if (k === 'q' || k === 'Q') UI.toggleQueue();
        else if (k === '/') { location.hash = '#/search'; setTimeout(() => { const i = document.querySelector('.page.search input'); if (i) i.focus(); }, 80); }
        else done = false;
        if (done) e.preventDefault();
    });
    return { LIST };
})();

// =====================================================================
// Full listening history (every song played for 30 s or more)
// =====================================================================
const History = (() => {
    const KEY = 'dc_history';
    let list = LS.get(KEY, []);
    const save = debounce(() => { if (!LS.set(KEY, list)) { list = list.slice(0, 1500); LS.set(KEY, list); } }, 3000);
    function add(t) {
        list.unshift({ y: t.youtube_id || t.id, n: t.name, a: T.artist(t), aid: T.artistId(t), c: T.cover(t), d: t.duration_ms || 0, at: Date.now() });
        if (list.length > 3000) list.length = 3000;
        save();
    }
    const all = () => list;
    function clear() { list = []; LS.set(KEY, list); }
    return { add, all, clear };
})();

// =====================================================================
// Listening stats (for Wrapped and Daily Mix)
// =====================================================================
const Stats = (() => {
    const KEY = 'dc_stats';
    let data = LS.get(KEY, { days: {} });
    if (!data.days) data = { days: {} };
    const day = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const save = debounce(() => {
        // keep about a year and a bit
        const keys = Object.keys(data.days).sort();
        while (keys.length > 400) delete data.days[keys.shift()];
        if (!LS.set(KEY, data)) { const k2 = Object.keys(data.days).sort(); k2.slice(0, 60).forEach((k) => delete data.days[k]); LS.set(KEY, data); }
    }, 4000);
    let curId = null, counted = false, heard = 0;
    Bus.on('track', (t) => { curId = t && t.id; counted = false; heard = 0; });
    setInterval(() => {
        const t = Player.current(), P = Player.state;
        if (!t || !P.playing || P.buffering || t.pending) return;
        if (t.id !== curId) { curId = t.id; counted = false; heard = 0; }
        const d = (data.days[day()] = data.days[day()] || { s: 0, t: {} });
        d.s += 1; heard += 1;
        const e = (d.t[t.id] = d.t[t.id] || { s: 0, n: 0, name: t.name, a: T.artist(t), aid: T.artistId(t), c: T.cover(t), y: t.youtube_id || t.id, d: t.duration_ms || 0 });
        e.s += 1;
        if (!counted && heard >= 30) { counted = true; e.n += 1; History.add(t); }
        save();
    }, 1000);

    // totals between two dates (inclusive)
    function range(from, to) {
        const out = { secs: 0, plays: 0, songs: {}, artists: {}, byDay: {} };
        Object.entries(data.days).forEach(([k, d]) => {
            if (k < from || k > to) return;
            out.secs += d.s; out.byDay[k] = d.s;
            Object.entries(d.t).forEach(([id, e]) => {
                out.plays += e.n;
                const s = (out.songs[id] = out.songs[id] || { id, name: e.name, a: e.a, aid: e.aid, c: e.c, y: e.y, d: e.d, s: 0, n: 0 });
                s.s += e.s; s.n += e.n;
                const an = (e.a || '').split(/\s*,\s*/)[0];
                if (!an || an === 'Unknown') return;
                const a = (out.artists[an] = out.artists[an] || { name: an, aid: e.aid, c: e.c, s: 0, n: 0 });
                a.s += e.s; a.n += e.n;
            });
        });
        out.topSongs = Object.values(out.songs).sort((a, b) => (b.n - a.n) || (b.s - a.s));
        out.topArtists = Object.values(out.artists).sort((a, b) => (b.s - a.s));
        return out;
    }
    const toTrack = (s) => ({ id: s.y || s.id, youtube_id: s.y || s.id, name: s.name, artists: [{ name: s.a, id: s.aid || '' }], album: { name: s.a, images: [{ url: s.c }] }, cover: s.c, cover_lg: (s.c || '').replace('mqdefault', 'hqdefault') || s.c, duration_ms: s.d || 0, kind: 'song', _n: 1 });
    return { day, range, toTrack, get data() { return data; } };
})();

// =====================================================================
// Daily Mix: a few playlists made each day from the singers you play most
// =====================================================================
const DailyMix = (() => {
    const key = () => 'dc_mix_' + Stats.day();
    let building = null;
    function seeds() {
        const to = Stats.day(), d = new Date(); d.setDate(d.getDate() - 45);
        const r = Stats.range(Stats.day(d), to);
        const out = [], seen = new Set();
        r.topArtists.forEach((a) => {
            if (out.length >= 4 || seen.has(a.name.toLowerCase())) return;
            const own = r.topSongs.filter((s) => (s.a || '').split(/\s*,\s*/)[0] === a.name).slice(0, 3);
            if (!own.length) return;
            seen.add(a.name.toLowerCase());
            out.push({ artist: a.name, songs: own.map(Stats.toTrack) });
        });
        // not much history yet: use liked songs and recently played
        if (out.length < 3) {
            Store.liked().concat(Store.recent()).map(Catalog.normalize).forEach((t) => {
                if (out.length >= 4 || t.pending) return;
                const an = (T.artist(t) || '').split(/\s*,\s*/)[0];
                if (!an || an === 'Unknown' || seen.has(an.toLowerCase())) return;
                seen.add(an.toLowerCase());
                out.push({ artist: an, songs: [t] });
            });
        }
        return out;
    }
    async function build() {
        const sd = seeds();
        if (!sd.length) return [];
        const mixes = [];
        for (const s of sd) {
            try {
                const radio = await Catalog.radio(s.songs[0], { exclude: s.songs.map((t) => t.id) });
                // a few of the singer's own songs, then the radio, mixed a little
                const tracks = s.songs.slice(0, 2).concat(radio.slice(0, 28));
                if (tracks.length < 8) continue;
                const names = [...new Set(tracks.map((t) => (T.artist(t) || '').split(/\s*,\s*/)[0]).filter((x) => x && x !== 'Unknown'))];
                mixes.push({
                    n: mixes.length + 1, artist: s.artist,
                    sub: names.slice(0, 3).join(', ') + (names.length > 3 ? ' and more' : ''),
                    covers: tracks.slice(0, 4).map((t) => T.cover(t)),
                    tracks: tracks.map((t) => ({ id: t.id, youtube_id: t.youtube_id || t.id, name: t.name, artists: t.artists, album: t.album, cover: t.cover, cover_lg: t.cover_lg, duration_ms: t.duration_ms || 0, kind: t.kind, channelId: t.channelId, _n: 1 })),
                });
            } catch (e) { console.warn('mix', e.message); }
        }
        if (mixes.length) {
            Object.keys(localStorage).filter((k) => k.startsWith('dc_mix_') && k !== key()).forEach((k) => localStorage.removeItem(k));
            LS.set(key(), mixes);
        }
        return mixes;
    }
    function get() {
        const c = LS.get(key(), null);
        if (c && c.length) return Promise.resolve(c);
        if (!building) building = build().finally(() => { building = null; });
        return building;
    }
    const cached = () => LS.get(key(), null);
    const HUES = ['#e5243b', '#ff4f93', '#8b5cf6', '#f59e0b'];
    function cover(m) {
        return `<div class="mix-cover" style="--mc:${HUES[(m.n - 1) % HUES.length]}">
            <div class="mosaic">${m.covers.slice(0, 4).map((u) => `<img src="${esc(u)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`).join('')}</div>
            <span class="mix-band"><b>Daily Mix</b> ${m.n}</span></div>`;
    }
    return { get, cached, cover };
})();

// =====================================================================
// Lyric cards: a picture of a few lyric lines to share
// =====================================================================
const LyricCard = (() => {
    function loadImg(src) {
        return new Promise((res) => {
            if (!src) return res(null);
            const i = new Image(); i.crossOrigin = 'anonymous';
            i.onload = () => res(i); i.onerror = () => res(null);
            i.src = src;
        });
    }
    function wrap(ctx, text, maxW) {
        const words = text.split(/\s+/); const lines = []; let cur = '';
        words.forEach((w) => { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; });
        if (cur) lines.push(cur);
        return lines;
    }
    const RATIOS = { '1:1': [1080, 1080], '4:5': [1080, 1350], '9:16': [1080, 1920], '16:9': [1920, 1080] };
    const BGS = { blur: 'Blur', glass: 'Glass', plain: 'Plain', gradient: 'Gradient', pink: 'Pink', light: 'Light' };
    const FONTS = {
        sans: { name: 'Sans', f: 'Inter, "Segoe UI", system-ui, sans-serif', w: 800 },
        serif: { name: 'Serif', f: 'Georgia, "Times New Roman", serif', w: 700 },
        round: { name: 'Round', f: '"Trebuchet MS", "Nunito", system-ui, sans-serif', w: 700 },
        mono: { name: 'Mono', f: '"Courier New", ui-monospace, monospace', w: 700 },
        hand: { name: 'Hand', f: '"Comic Sans MS", "Segoe Print", cursive', w: 700 },
    };
    const STYLES = { focus: 'Focus', lyrics: 'Lyrics', card: 'Player card' };
    // colours taken from the cover
    function colours(img) {
        if (!img) return ['#ff2d87', '#e5243b', '#1a0a10'];
        const c = document.createElement('canvas'); c.width = c.height = 24; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 24, 24);
        const d = x.getImageData(0, 0, 24, 24).data, px = [];
        for (let i = 0; i < d.length; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b); px.push({ r, g, b, s: mx ? (mx - mn) / mx : 0, v: mx }); }
        px.sort((p, q) => q.s * q.v - p.s * p.v);
        const hex = (p, k = 1) => '#' + [p.r, p.g, p.b].map((v) => Math.round(Math.min(255, v * k)).toString(16).padStart(2, '0')).join('');
        const a = px[0], b = px.find((p) => Math.abs(p.r - a.r) + Math.abs(p.g - a.g) + Math.abs(p.b - a.b) > 120) || px[Math.floor(px.length / 3)];
        return [hex(a), hex(b), hex(a, 0.18)];
    }
    // draw one frame. k = 0..1 how far the video is (1 = the still picture)
    function draw(x, W, H, o, k) {
        const { t, img, lines, bg, font, style, col } = o;
        const F = FONTS[font] || FONTS.sans, ff = (wt, px) => `${wt} ${px}px ${F.f}`;
        const light = bg === 'light', ink = light ? '#1b1b1b' : '#fff';
        const zoom = 1.25 + 0.08 * Math.sin(k * Math.PI);
        // ---- background ----
        x.save();
        if ((bg === 'blur' || bg === 'glass') && img) {
            x.filter = 'blur(60px) saturate(1.3)';
            const sc = Math.max(W / img.width, H / img.height) * zoom;
            x.drawImage(img, (W - img.width * sc) / 2, (H - img.height * sc) / 2, img.width * sc, img.height * sc);
            x.filter = 'none';
            const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(0,0,0,.2)'); g.addColorStop(1, 'rgba(0,0,0,.6)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
        } else if (bg === 'gradient') {
            const ang = k * 0.6, g = x.createLinearGradient(W * (0.5 - Math.cos(ang) * 0.7), 0, W * (0.5 + Math.cos(ang) * 0.7), H);
            g.addColorStop(0, col[0]); g.addColorStop(0.55, col[1]); g.addColorStop(1, col[2]); x.fillStyle = g; x.fillRect(0, 0, W, H);
            x.fillStyle = 'rgba(0,0,0,.22)'; x.fillRect(0, 0, W, H);
        } else {
            const c = bg === 'pink' ? ['#ff4f93', '#e5243b'] : bg === 'light' ? ['#f6efe6', '#e9ddcf'] : [col[2], '#050505'];
            const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, c[0]); g.addColorStop(1, c[1]); x.fillStyle = g; x.fillRect(0, 0, W, H);
        }
        x.restore();
        const U = Math.min(W, H) / 1080, pad = 96 * U, wide = W > H;
        // a frosted panel for Glass
        let box = { x: pad, y: pad, w: W - pad * 2, h: H - pad * 2 };
        if (bg === 'glass') {
            const m = 60 * U; box = { x: m, y: m, w: W - m * 2, h: H - m * 2 };
            x.save(); x.fillStyle = 'rgba(255,255,255,.14)'; x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 2 * U;
            x.beginPath(); x.roundRect(box.x, box.y, box.w, box.h, 48 * U); x.fill(); x.stroke(); x.restore();
            box = { x: box.x + 50 * U, y: box.y + 50 * U, w: box.w - 100 * U, h: box.h - 100 * U };
        }
        const cover = (X, Y, sz, r) => { if (!img) { x.fillStyle = col[0]; x.beginPath(); x.roundRect(X, Y, sz, sz, r); x.fill(); return; } x.save(); x.beginPath(); x.roundRect(X, Y, sz, sz, r); x.clip(); const sc = Math.max(sz / img.width, sz / img.height); x.drawImage(img, X + (sz - img.width * sc) / 2, Y + (sz - img.height * sc) / 2, img.width * sc, img.height * sc); x.restore(); };
        x.fillStyle = ink; x.textBaseline = 'top';
        // lyric lines appear one by one in the video
        const n = lines.length, shown = (i) => (k >= 1 ? 1 : Math.max(0, Math.min(1, (k * (n + 0.6) - i) * 1.6)));
        const lyricBlock = (X, Y, w, h, maxSize, align) => {
            const text = lines.join('\n'); let size = maxSize, all = [], idx = [];
            for (; size >= 34 * U; size -= 4 * U) { x.font = ff(F.w, size); all = []; idx = []; text.split('\n').forEach((l, i) => wrap(x, l, w).forEach((p) => { all.push(p); idx.push(i); })); if (all.length * size * 1.24 < h) break; }
            const lh = size * 1.24, top = Y + Math.max(0, (h - all.length * lh) / 2);
            x.textAlign = align;
            all.forEach((l, j) => { const a = shown(idx[j]); if (!a) return; x.save(); x.globalAlpha = a; x.translate(0, (1 - a) * 30 * U); x.fillText(l, align === 'center' ? X + w / 2 : X, top + j * lh); x.restore(); });
            x.textAlign = 'left';
        };
        const brand = (X, Y, sz) => { x.save(); x.globalAlpha = 0.85; x.font = ff(800, sz); x.fillStyle = ink; x.fillText('darcam', X, Y); const w = x.measureText('darcam').width; x.fillStyle = bg === 'pink' ? '#fff' : '#e5243b'; x.fillText('.', X + w + 2, Y); x.restore(); };
        if (style === 'focus') {
            lyricBlock(box.x, box.y, box.w, box.h - 110 * U, (wide ? 92 : H > W * 1.4 ? 124 : 104) * U, 'center');
            x.globalAlpha = 0.75; x.font = ff(600, 34 * U); x.textAlign = 'center';
            x.fillText(`${T.title(t)} · ${T.artist(t)}`.slice(0, 70), box.x + box.w / 2, box.y + box.h - 70 * U); x.textAlign = 'left'; x.globalAlpha = 1;
            return;
        }
        if (style === 'card') {
            // a music player card with the lyrics on it
            const cw = Math.min(box.w, wide ? 1500 * U : 900 * U), ch = wide ? Math.min(box.h, 760 * U) : Math.min(box.h, 1200 * U), cx = (W - cw) / 2, cy = (H - ch) / 2;
            x.save(); x.shadowColor = 'rgba(0,0,0,.4)'; x.shadowBlur = 60 * U; x.fillStyle = light ? 'rgba(255,255,255,.85)' : 'rgba(18,10,14,.72)'; x.beginPath(); x.roundRect(cx, cy, cw, ch, 44 * U); x.fill(); x.restore();
            const ip = 50 * U;
            if (wide) {
                const sz = ch - ip * 2; cover(cx + ip, cy + ip, sz, 28 * U);
                const tx = cx + ip * 2 + sz, tw = cw - sz - ip * 3;
                x.fillStyle = ink; x.font = ff(800, 44 * U); x.fillText(wrap(x, T.title(t), tw)[0] || '', tx, cy + ip);
                x.globalAlpha = 0.7; x.font = ff(600, 32 * U); x.fillText(wrap(x, T.artist(t), tw)[0] || '', tx, cy + ip + 58 * U); x.globalAlpha = 1;
                lyricBlock(tx, cy + ip + 120 * U, tw, ch - ip * 2 - 240 * U, 60 * U, 'left');
                bar(tx, cy + ch - ip - 70 * U, tw);
            } else {
                const sz = cw - ip * 2, csz = Math.min(sz, ch * 0.42); cover(cx + (cw - csz) / 2, cy + ip, csz, 28 * U);
                let y = cy + ip + csz + 36 * U;
                x.fillStyle = ink; x.font = ff(800, 46 * U); x.fillText(wrap(x, T.title(t), sz)[0] || '', cx + ip, y);
                x.globalAlpha = 0.7; x.font = ff(600, 32 * U); x.fillText(wrap(x, T.artist(t), sz)[0] || '', cx + ip, y + 60 * U); x.globalAlpha = 1;
                y += 130 * U; lyricBlock(cx + ip, y, sz, cy + ch - y - 190 * U, 56 * U, 'left');
                bar(cx + ip, cy + ch - ip - 100 * U, sz);
            }
            function bar(X, Y, w) {
                const p = 0.25 + 0.5 * k; x.fillStyle = light ? 'rgba(0,0,0,.15)' : 'rgba(255,255,255,.22)'; x.beginPath(); x.roundRect(X, Y, w, 8 * U, 4 * U); x.fill();
                x.fillStyle = ink; x.beginPath(); x.roundRect(X, Y, w * p, 8 * U, 4 * U); x.fill(); x.beginPath(); x.arc(X + w * p, Y + 4 * U, 11 * U, 0, Math.PI * 2); x.fill();
                const cy2 = Y + 64 * U, mid = X + w / 2, r = 30 * U;
                x.beginPath(); x.arc(mid, cy2, r, 0, Math.PI * 2); x.fill();
                x.fillStyle = light ? '#fff' : '#111'; x.fillRect(mid - 9 * U, cy2 - 12 * U, 6 * U, 24 * U); x.fillRect(mid + 3 * U, cy2 - 12 * U, 6 * U, 24 * U);
                x.fillStyle = ink; [-1, 1].forEach((sd) => { const bx = mid + sd * 110 * U; x.beginPath(); x.moveTo(bx + sd * 14 * U, cy2); x.lineTo(bx - sd * 10 * U, cy2 - 14 * U); x.lineTo(bx - sd * 10 * U, cy2 + 14 * U); x.closePath(); x.fill(); x.fillRect(bx + sd * 14 * U - (sd > 0 ? 0 : 5 * U), cy2 - 14 * U, 5 * U, 28 * U); });
            }
            if (cy + ch + 80 * U < H) brand(cx + 20 * U, cy + ch + 30 * U, 34 * U);
            return;
        }
        // Lyrics: song header on top, lines below
        const hs = 150 * U; cover(box.x, box.y, hs, 22 * U);
        const tx = box.x + hs + 36 * U, tw = box.x + box.w - tx;
        x.fillStyle = ink; x.font = ff(800, 50 * U); x.fillText(wrap(x, T.title(t), tw)[0] || '', tx, box.y + 28 * U);
        x.globalAlpha = 0.7; x.font = ff(600, 38 * U); x.fillText(wrap(x, T.artist(t), tw)[0] || '', tx, box.y + 92 * U); x.globalAlpha = 1;
        lyricBlock(box.x, box.y + hs + 70 * U, box.w, box.h - hs - 180 * U, 84 * U, 'left');
        brand(box.x, box.y + box.h - 40 * U, 40 * U);
    }
    async function prep(t, lines, opt) {
        const img = await loadImg(T.coverLg(t)) || await loadImg(T.cover(t));
        return { t, img, lines, col: colours(img), ...opt };
    }
    async function render(t, lines, opt = {}) {
        const o = await prep(t, lines, { ratio: '4:5', bg: 'blur', font: 'sans', style: 'lyrics', ...opt });
        const [W, H] = RATIOS[o.ratio] || RATIOS['4:5'];
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H; draw(cv.getContext('2d'), W, H, o, 1); return cv;
    }
    // a short video: the lines come in one by one over a slowly moving background
    async function video(t, lines, opt, secs, onProgress) {
        if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) throw new Error('This device can’t make videos');
        const o = await prep(t, lines, opt);
        const [W0, H0] = RATIOS[o.ratio] || RATIOS['4:5'], sc = 720 / Math.min(W0, H0), W = Math.round(W0 * sc / 2) * 2, H = Math.round(H0 * sc / 2) * 2;
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d');
        const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
        const mime = types.find((m) => MediaRecorder.isTypeSupported(m)) || '';
        const rec = new MediaRecorder(cv.captureStream(30), mime ? { mimeType: mime, videoBitsPerSecond: 6e6 } : undefined);
        const chunks = []; rec.ondataavailable = (e) => e.data && e.data.size && chunks.push(e.data);
        const done = new Promise((r) => (rec.onstop = r));
        const ms = secs * 1000; let t0 = 0;
        x.save(); x.scale(sc, sc); draw(x, W0, H0, o, 0); x.restore();
        rec.start(250);
        await new Promise((res) => { const step = (now) => { if (!t0) t0 = now; const p = Math.min(1, (now - t0) / ms); x.save(); x.scale(sc, sc); draw(x, W0, H0, o, Math.min(1, p / 0.75)); x.restore(); onProgress && onProgress(p); if (p < 1) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); });
        rec.stop(); await done;
        return new Blob(chunks, { type: (rec.mimeType || mime || 'video/webm').split(';')[0] });
    }
    const fname = (t, ext) => ('darcam-' + T.title(t)).replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').slice(0, 60) + '.' + ext;
    async function blobB64(blob) { return new Promise((r) => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(blob); }); }
    async function shareBlob(blob, t) {
        const ext = blob.type === 'image/png' ? 'png' : /mp4/.test(blob.type) ? 'mp4' : 'webm', name = fname(t, ext);
        const cap = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.DarcamIsland;
        if (cap && cap.shareImage) { try { await cap.shareImage({ data: await blobB64(blob), name, type: blob.type, title: 'Share lyrics' }); return; } catch (e) {} }
        try {
            const file = new File([blob], name, { type: blob.type });
            if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: T.title(t) }); return; }
        } catch (e) { if (e && e.name === 'AbortError') return; }
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
        Bus.emit('toast', { msg: ext === 'png' ? 'Picture saved' : 'Video saved', type: 'success' });
    }
    async function share(cv, t) { const blob = await new Promise((r) => cv.toBlob(r, 'image/png')); return shareBlob(blob, t); }
    async function open(t, lines) {
        const st = Object.assign({ ratio: '4:5', bg: 'blur', font: 'sans', style: 'lyrics', secs: 10 }, Store.settings.lyricCard || {});
        let cv = null, busy = false;
        const row = (key, map) => `<div class="lc-row"><span>${{ ratio: 'Size', bg: 'Background', font: 'Font', style: 'Style', secs: 'Video' }[key]}</span><div class="lc-chips">${Object.entries(map).map(([k, v]) => `<button class="chip ${String(st[key]) === String(k) ? 'on' : ''}" data-k="${key}" data-v="${k}">${v}</button>`).join('')}</div></div>`;
        UI.modal(`<h3>Share lyrics</h3>
            <div class="lc-wrap"><div class="card-prev lc-prev"><div class="card-sk">Making the picture…</div></div>
            <div class="lc-opts">${row('style', STYLES)}${row('ratio', Object.fromEntries(Object.keys(RATIOS).map((r) => [r, r])))}${row('bg', BGS)}${row('font', Object.fromEntries(Object.entries(FONTS).map(([k, v]) => [k, v.name])))}${row('secs', { 8: '8 s', 10: '10 s', 15: '15 s' })}
            <p class="muted small lc-note">Video works for WhatsApp Status, Instagram Story and TikTok.</p></div></div>
            <div class="modal-actions"><button class="btn ghost" data-close>Close</button><button class="btn ghost" data-vid>${ic('play')}<span>Share video</span></button><button class="btn primary" data-share>${ic('share')}<span>Share picture</span></button></div>`, (m) => {
            const prev = m.querySelector('.lc-prev');
            const drawIt = async () => {
                const [W, H] = RATIOS[st.ratio]; prev.style.aspectRatio = `${W} / ${H}`; prev.classList.toggle('tall', H > W * 1.4);
                cv = await render(t, lines, st); cv.className = 'card-canvas'; prev.innerHTML = ''; prev.appendChild(cv);
            };
            m.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => {
                const k = b.dataset.k; st[k] = k === 'secs' ? +b.dataset.v : b.dataset.v;
                m.querySelectorAll(`[data-k="${k}"]`).forEach((x) => x.classList.toggle('on', x === b));
                try { Store.setSetting('lyricCard', { ...st }); } catch (e) {}
                if (k !== 'secs') drawIt();
            });
            m.querySelector('[data-share]').onclick = () => { if (cv) share(cv, t); };
            m.querySelector('[data-vid]').onclick = async (e) => {
                if (busy) return; busy = true; const b = e.currentTarget, lab = b.querySelector('span');
                try { const blob = await video(t, lines, st, st.secs, (p) => (lab.textContent = `Making video ${Math.round(p * 100)}%`)); lab.textContent = 'Share video'; await shareBlob(blob, t); }
                catch (err) { Bus.emit('toast', { msg: err.message || 'Couldn’t make the video' }); lab.textContent = 'Share video'; }
                busy = false;
            };
            drawIt();
        });
        document.querySelector('#modal .modal').classList.add('wide');
    }
    return { open, render, share, video };
})();

// =====================================================================
// Playback speed: Slowed / Normal / Sped up, or anything from 0.5× to 2×
// =====================================================================
const Speed = (() => {
    const PRESETS = [['Slowed', 0.85], ['Normal', 1], ['Sped up', 1.25]];
    const fmt = (r) => (Math.round(r * 100) / 100).toString().replace(/\.?0+$/, (m) => (m.startsWith('.') ? '' : m)) + '×';
    function label() { return fmt(Player.state.rate || 1); }
    function open() {
        if (!Player.current()) { Bus.emit('toast', { msg: 'Play a song first' }); return; }
        UI.modal(`<div class="sp-head"><h3>Playback speed</h3><b class="sp-now">${label()}</b></div>
            <div class="sp-presets">${PRESETS.map(([n, r]) => `<button class="sp-pre" data-r="${r}"><b>${n}</b><span>${fmt(r)}</span></button>`).join('')}</div>
            <input type="range" class="sp-range" min="0.5" max="2" step="0.05" value="${Player.state.rate || 1}" aria-label="Speed">
            <div class="sp-ticks"><span>0.5×</span><span>1×</span><span>1.5×</span><span>2×</span></div>
            <p class="muted small">Lyrics follow the new speed. The speed is kept for this song only.</p>
            <div class="modal-actions"><button class="btn ghost" data-close>Done</button></div>`, (m) => {
            const paint = () => {
                const r = Player.state.rate || 1;
                m.querySelector('.sp-now').textContent = label();
                m.querySelector('.sp-range').value = r;
                m.querySelectorAll('.sp-pre').forEach((b) => b.classList.toggle('on', Math.abs(+b.dataset.r - r) < 0.01));
            };
            m.querySelectorAll('.sp-pre').forEach((b) => b.onclick = () => { Player.setRate(+b.dataset.r); paint(); });
            m.querySelector('.sp-range').oninput = (e) => { Player.setRate(+e.target.value); paint(); };
            paint();
        });
    }
    Bus.on('rate', () => document.querySelectorAll('[data-action="speed"]').forEach((b) => { b.querySelector('span').textContent = label(); b.classList.toggle('on', (Player.state.rate || 1) !== 1); }));
    Bus.on('track', () => setTimeout(() => Bus.emit('rate', Player.state), 0));
    return { open, label };
})();

// =====================================================================
// Karaoke: big lyrics on the whole screen (for a TV, a party, singing along)
// =====================================================================
const Karaoke = (() => {
    let el = null, timer = 0, lastKey = '';
    function open() {
        const t = Player.current();
        if (!t) { Bus.emit('toast', { msg: 'Play a song first' }); return; }
        if (el) return;
        el = document.createElement('div');
        el.className = 'kara';
        el.innerHTML = `<div class="kara-bg"></div><div class="kara-shade"></div>
            <header class="kara-top"><img class="kara-art" alt=""><div class="kara-meta"><b></b><span></span></div>
                <button class="kara-btn" data-k="close" aria-label="Exit full screen">${ic('x')}</button></header>
            <div class="kara-lines"></div>
            <footer class="kara-foot"><span class="kara-cur">0:00</span><div class="kara-track"><i></i></div><span class="kara-dur">0:00</span>
                <button class="kara-play" data-k="toggle" aria-label="Play or pause"></button></footer>`;
        document.body.appendChild(el);
        el.addEventListener('click', (e) => {
            const b = e.target.closest('[data-k]'); if (!b) return;
            if (b.dataset.k === 'close') close();
            if (b.dataset.k === 'toggle') Player.toggle();
        });
        try { el.requestFullscreen && el.requestFullscreen().catch(() => {}); } catch (e) {}
        document.addEventListener('fullscreenchange', onFs);
        document.addEventListener('keydown', onKey, true);
        lastKey = '';
        timer = setInterval(paint, 120);
        paint();
    }
    function onFs() { if (!document.fullscreenElement && el) close(); }
    function onKey(e) { if (e.key === 'Escape' && el) { e.stopPropagation(); close(); } }
    function close() {
        clearInterval(timer);
        document.removeEventListener('fullscreenchange', onFs);
        document.removeEventListener('keydown', onKey, true);
        try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
        if (el) el.remove();
        el = null;
    }
    function paint() {
        if (!el) return;
        const t = Player.current(); if (!t) return close();
        const P = Player.state, now = Player.time();
        const key = t.id;
        if (key !== lastKey) {
            lastKey = key;
            el.querySelector('.kara-bg').style.backgroundImage = `url("${T.coverLg(t)}")`;
            el.querySelector('.kara-art').src = T.cover(t);
            el.querySelector('.kara-meta b').textContent = T.title(t);
            el.querySelector('.kara-meta span').textContent = T.artist(t);
        }
        const pb = el.querySelector('.kara-play'), k = P.playing ? 'pause' : 'play';
        if (pb.dataset.icon !== k) { pb.dataset.icon = k; pb.innerHTML = ic(k); }
        el.querySelector('.kara-cur').textContent = fmtTime(now);
        el.querySelector('.kara-dur').textContent = fmtTime(P.duration || 0);
        el.querySelector('.kara-track i').style.width = (P.duration ? Math.min(100, (now / P.duration) * 100) : 0) + '%';
        const L = Lyrics.lineAt(now);
        const box = el.querySelector('.kara-lines');
        if (!L.synced || !L.items || !L.items.length) {
            const plain = Lyrics.state && Lyrics.state.result && !Lyrics.state.result.synced;
            if (box.dataset.mode !== 'none') { box.dataset.mode = 'none'; box.innerHTML = `<div class="kara-line cur">${plain ? 'These lyrics aren’t timed, so they can’t follow the song.' : '♪'}</div>`; }
            return;
        }
        const items = L.items, i = L.index;
        const rows = [];
        for (let d = -2; d <= 3; d++) { const it = items[i + d]; rows.push(it ? (it.dots ? '♪ ♪ ♪' : it.text) : ''); }
        const sig = i + '|' + rows.join('|');
        if (box.dataset.sig !== sig) {
            box.dataset.sig = sig; box.dataset.mode = 'lines';
            box.innerHTML = rows.map((r, n) => `<div class="kara-line ${n === 2 ? 'cur' : n < 2 ? 'past' : 'next' + (n - 2)}">${n === 2 ? `<span class="kara-fill">${esc(r)}</span>` : esc(r)}</div>`).join('');
        }
        const f = box.querySelector('.kara-fill');
        if (f) f.style.setProperty('--p', Math.round((L.progress || 0) * 100) + '%');
    }
    return { open, close, isOpen: () => !!el };
})();

// =====================================================================
// Ambient: a calm full screen for a TV, a desk or a party. Moving colours from the cover,
// the big cover, a clock and the current lyric line. Controls hide when you stop moving.
// =====================================================================
const Ambient = (() => {
    // A big "stage" screen for a TV, a desk or a party: the cover in a 3D row with the songs before and after it,
    // a huge glassy clock, what's next on the left, the lyrics on the right and a curved progress line.
    let swiped = false, el = null, raf = 0, lastKey = '', lastQ = '', idle = 0, cols = ['#ff2d87', '#e5243b', '#3a0d1d'], blobs = [], lastLy = '', arcLen = 0;
    const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    const yt = (src) => /i\.ytimg\.com\/vi\/[^/]+\/(hq|sd)default/.test(src || '');
    function colours(src) {
        const i = new Image(); i.crossOrigin = 'anonymous';
        i.onload = () => { try { const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d'); x.drawImage(i, 0, 0, 16, 16); const d = x.getImageData(0, 0, 16, 16).data, px = []; for (let k = 0; k < d.length; k += 4) { const r = d[k], g = d[k + 1], b = d[k + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b); px.push([r, g, b, mx ? (mx - mn) / mx * mx : 0]); } px.sort((a, b) => b[3] - a[3]); const h = (p, f = 1) => `rgb(${Math.round(p[0] * f)},${Math.round(p[1] * f)},${Math.round(p[2] * f)})`; cols = [h(px[0]), h(px[Math.floor(px.length * 0.15)]), h(px[0], 0.25)]; if (el) { el.style.setProperty('--c1', cols[0]); el.style.setProperty('--c2', cols[1]); } } catch (e) {} };
        i.src = src;
    }
    // the covers in a 3D row ("cover flow"): each cover is placed by its distance from the middle,
    // so when the song changes the old cover slides to the side and the next one into the middle
    const SLOT = [[0, 0, 0, 1, 1], [.74, -120, 48, .86, .78], [1.0, -220, 52, .8, .62], [1.2, -300, 55, .76, .5], [1.4, -380, 58, .7, .4]];
    function slotAt(p) {
        const a = Math.min(4, Math.abs(p)), i = Math.floor(a), f = a - i, A = SLOT[i], B = SLOT[Math.min(4, i + 1)], m = (j) => A[j] + (B[j] - A[j]) * f, sg = p < 0 ? -1 : 1;
        return { x: sg * m(0), z: m(1), r: -sg * m(2), sc: m(3), br: m(4) };
    }
    const maxSide = () => (innerWidth <= 820 ? 1 : innerWidth < 1800 ? 2 : 3);
    function place(c, p) {
        const s = c.offsetWidth || 200, q = slotAt(p), a = Math.abs(p);
        c.style.transform = `translateX(${(q.x * s).toFixed(1)}px) translateZ(${q.z.toFixed(0)}px) rotateY(${q.r.toFixed(1)}deg) scale(${q.sc.toFixed(3)})`;
        c.style.zIndex = String(10 - Math.round(a));
        c.style.filter = a < 0.05 ? '' : `brightness(${q.br.toFixed(2)})`;
        c.style.opacity = a <= maxSide() + 0.3 ? '1' : '0';
    }
    const card = (t, k, key) => { const src = T.coverLg(t) || T.cover(t); const d = document.createElement('div'); d.className = `amb-fc${yt(src) ? ' yt' : ''}`; d.dataset.k = k; d.dataset.key = key; d.style.backgroundImage = `url('${src.replace(/'/g, '%27')}')`; return d; };
    function open(opts = {}) {
        const t = Player.current();
        if (!t) { Bus.emit('toast', { msg: 'Play a song first' }); return; }
        if (el) return;
        el = document.createElement('div'); el.className = 'amb stage' + (opts.relax ? ' relax' : '');
        el.innerHTML = `<canvas class="amb-cv"></canvas><div class="amb-photo"></div><div class="amb-vid"></div><div class="amb-edge"></div><div class="amb-grain"></div>
            <div class="amb-date"></div><div class="amb-clock"></div>
            <aside class="amb-left"><div class="amb-now"><span class="amb-now-art"></span><span class="amb-now-t"><b></b><small></small></span><span class="amb-eq"><i></i><i></i><i></i></span></div>
                <h4>${esc(I18n.t ? I18n.t('Up next') : 'Up next')}</h4><small class="amb-left-sub"></small><div class="amb-upn"></div></aside>
            <aside class="amb-lyr"></aside>
            <div class="amb-mid"><div class="amb-flow"></div><div class="amb-meta"><b></b><span></span></div><div class="amb-line"></div></div>
            <div class="amb-arcwrap"><span class="amb-cur">0:00</span><svg class="amb-arc" viewBox="0 0 1000 70" preserveAspectRatio="none"><path class="bg" d="M4 35 L996 35"/><path class="fg" d="M4 35 L996 35"/></svg><i class="amb-knob"></i><span class="amb-dur">0:00</span></div>
            <div class="amb-ui"><div class="amb-ctl"><button class="amb-btn sm" data-a="shuffle" aria-label="Shuffle">${ic('shuffle')}</button><button class="amb-btn" data-a="prev" aria-label="Previous">${ic('prev')}</button><button class="amb-btn big" data-a="toggle" aria-label="Play or pause"></button><button class="amb-btn" data-a="next" aria-label="Next">${ic('next')}</button><button class="amb-btn sm" data-a="like" aria-label="Like"></button></div>
                <button class="amb-btn amb-x" data-a="close" aria-label="Exit ambient mode">${ic('x')}</button></div>`;
        document.body.appendChild(el);
        el.addEventListener('click', (e) => {
            const b = e.target.closest('[data-a]'); wake();
            if (swiped) { swiped = false; return; }
            const c = e.target.closest('.amb-fc[data-k]'); if (c && !b) { const k = +c.dataset.k; if (k) step(k); return; }
            if (!b) return; const a = b.dataset.a;
            if (a === 'close') close(); else if (a === 'toggle') Player.toggle(); else if (a === 'next') Player.next(); else if (a === 'prev') Player.prev();
            else if (a === 'shuffle') { try { Player.toggleShuffle ? Player.toggleShuffle() : document.querySelector('[data-action="shuffle"]').click(); } catch (er) {} }
            else if (a === 'like') { const cur = Player.current(); if (cur) { Store.toggleLike(cur); paintLike(); } }
        });
        el.addEventListener('pointermove', wake);
        el._rs = () => el && el.querySelectorAll('.amb-fc:not([data-out])').forEach((c) => place(c, +c.dataset.k)); addEventListener('resize', el._rs);
        // drag the covers sideways: they follow your finger, and when you let go the next (or previous)
        // cover slides into the middle. Left for the next song, right for the one before.
        const flow = el.querySelector('.amb-flow');
        let x0 = null, dx = 0, pid = null;
        flow.addEventListener('pointerdown', (e) => { if (!e.target.closest('.amb-fc') || e.button > 0) return; x0 = e.clientX; dx = 0; pid = e.pointerId; });
        el.addEventListener('pointermove', (e) => {
            if (x0 == null || e.pointerId !== pid) return;
            dx = e.clientX - x0;
            if (!flow.classList.contains('drag') && Math.abs(dx) > 8) { flow.classList.add('drag'); try { flow.setPointerCapture(pid); } catch (er) {} }
            if (!flow.classList.contains('drag')) return;
            const cur = flow.querySelector('.amb-fc.cur'), unit = (cur ? cur.offsetWidth : 200) * 0.74;
            const P = Player.state, i = P.index || 0, n = (P.queue || []).length;
            let f = dx / unit;
            if ((f < 0 && i >= n - 1) || (f > 0 && i <= 0)) f *= 0.25;          // nothing there: it only gives a little
            f = Math.max(-1.3, Math.min(1.3, f));
            flow.querySelectorAll('.amb-fc').forEach((c) => place(c, +c.dataset.k + f));
        });
        const endSwipe = (e) => {
            if (x0 == null || (e && e.pointerId !== pid)) return;
            const was = flow.classList.contains('drag'); x0 = null; flow.classList.remove('drag');
            if (!was) return;
            swiped = true; setTimeout(() => (swiped = false), 60);
            const cur = flow.querySelector('.amb-fc.cur'), unit = (cur ? cur.offsetWidth : 200) * 0.74, f = dx / unit;
            const P = Player.state, i = P.index || 0, n = (P.queue || []).length;
            if (f < -0.3 && i < n - 1) step(1);
            else if (f > 0.3 && i > 0) step(-1);
            else flow.querySelectorAll('.amb-fc').forEach((c) => place(c, +c.dataset.k));   // back where it was
        };
        el.addEventListener('pointerup', endSwipe); el.addEventListener('pointercancel', endSwipe);
        if (!opts.auto) { try { el.requestFullscreen && el.requestFullscreen().catch(() => {}); } catch (e) {} }
        el.classList.toggle('auto', !!opts.auto);
        document.addEventListener('fullscreenchange', onFs); document.addEventListener('keydown', onKey, true);
        blobs = Array.from({ length: 5 }, (_, i) => ({ a: Math.random() * 6.3, s: 0.05 + Math.random() * 0.08, r: 0.35 + Math.random() * 0.3, c: i % 3, o: Math.random() * 6.3 }));
        lastKey = ''; lastQ = ''; lastLy = ''; arcLen = 0; wake(); paintLike(); raf = requestAnimationFrame(frame);
    }
    // move by k songs: the covers slide now, the song follows
    function step(k) {
        if (!el) return;
        const flow = el.querySelector('.amb-flow');
        flow.querySelectorAll('.amb-fc').forEach((c) => { const nk = +c.dataset.k - k; c.dataset.k = nk; c.classList.toggle('cur', nk === 0); c.classList.toggle('amb-art', nk === 0); place(c, nk); });
        const guest = typeof Jam !== 'undefined' && Jam.active && !Jam.host;
        if (k > 0) { if (k === 1 || guest) Player.next(); else Player.jump(Player.state.index + k); }
        else if (guest) Player.prev();
        else Player.jump(Player.state.index + k);
    }
    function paintLike() { if (!el) return; const t = Player.current(), b = el.querySelector('[data-a="like"]'); if (!b || !t) return; const on = Store.isLiked(t.id); b.innerHTML = ic(on ? 'heartFill' : 'heart'); b.classList.toggle('on', on); }
    function wake() { idle = performance.now(); if (el) el.classList.remove('calm'); }
    function onFs() { if (!document.fullscreenElement && el && !el.classList.contains('auto')) close(); }
    function onKey(e) { if (!el) return; if (e.key === 'Escape') { e.stopPropagation(); close(); } else if (e.key === ' ') { e.preventDefault(); Player.toggle(); wake(); } else if (e.key === 'ArrowRight') { Player.next(); wake(); } else if (e.key === 'ArrowLeft') { Player.prev(); wake(); } }
    function close() {
        cancelAnimationFrame(raf);
        if (el && el._rs) removeEventListener('resize', el._rs);
        document.removeEventListener('fullscreenchange', onFs); document.removeEventListener('keydown', onKey, true);
        try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
        vTok++; try { const yb = el && el.querySelector('.amb-vid'); if (yb && yb._yp) yb._yp.destroy(); } catch (e) {}
        try { el && el.querySelectorAll('.amb-vid video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); }); } catch (e) {}
        if (el) el.remove(); el = null;
        Bus.emit('ambient-closed');
    }
    // the music video moving softly behind everything (the picture stays when there's no video)
    let vTok = 0, vSame = false;
    function bgVideo(t) {
        const box = el.querySelector('.amb-vid'), tok = ++vTok; try { if (box._yp) box._yp.destroy(); } catch (e) {} box._yp = null; box.innerHTML = ''; el.classList.remove('has-vid');
        if (typeof VideoBg !== 'undefined' && VideoBg.on && !VideoBg.on()) return;     // the user turned videos off (or mobile data)
        const vid = t.audioOf || t.youtube_id || t.id; vSame = vid === (t.youtube_id || t.id);
        const show = () => { if (el && tok === vTok) el.classList.add('has-vid'); };
        if (typeof Direct !== 'undefined' && Direct.enabled && Direct.enabled()) {
            Direct.resolve(vid).then((info) => {
                if (!el || tok !== vTok || !info) return;
                const src = info.vsrc || info.rawV; if (!src) return;
                const v = document.createElement('video'); v.muted = true; v.loop = !vSame; v.playsInline = true; v.preload = 'auto'; v.src = src;
                v.addEventListener('playing', show, { once: true });
                box.appendChild(v); try { if (vSame) v.currentTime = Player.time(); } catch (e) {} v.play().catch(() => {});
            }).catch(() => {});
        } else if (window.YT && window.YT.Player) {
            // in a browser: a second, muted YouTube player, only for looks. Shown once it really plays
            // (some music videos can't be played outside YouTube; then the picture stays).
            const host = document.createElement('div'); box.appendChild(host);
            try {
                const yp = new YT.Player(host, { videoId: vid, width: '100%', height: '100%', playerVars: { autoplay: 1, mute: 1, controls: 0, loop: 1, playlist: vid, modestbranding: 1, playsinline: 1, rel: 0, iv_load_policy: 3, disablekb: 1, fs: 0, start: vSame ? Math.floor(Player.time()) : 0, origin: location.origin },
                    events: { onReady: (e) => { try { e.target.mute(); e.target.playVideo(); } catch (er) {} }, onStateChange: (e) => { if (e.data === 1) show(); }, onError: () => { if (tok === vTok) { box.innerHTML = ''; el && el.classList.remove('has-vid'); } } } });
                box._yp = yp;
            } catch (e) {}
        }
    }
    function syncVid() {
        const v = el.querySelector('.amb-vid video'); if (!v) return;
        const P = Player.state;
        if (P.playing && v.paused) v.play().catch(() => {}); else if (!P.playing && !v.paused) v.pause();
        if (vSame && Math.abs(v.currentTime - Player.time()) > 1.2) { try { v.currentTime = Player.time(); } catch (e) {} }
    }
    function paintQueue(t) {
        const P = Player.state, q = P.queue || [], i = P.index || 0;
        const key = t.id + '|' + i + '|' + q.length + '|' + (q[i + 1] && q[i + 1].id);
        if (key === lastQ) return; lastQ = key;
        // the row of covers: the covers already there slide to their new places, new ones come in from the side
        const flow = el.querySelector('.amb-flow');
        const want = new Map();
        for (let k = -3; k <= 3; k++) { const s = k === 0 ? t : q[i + k]; if (s) want.set((i + k) + '|' + s.id, { k, s }); }
        flow.querySelectorAll('.amb-fc').forEach((c) => {
            const w = want.get(c.dataset.key);
            if (w) { want.delete(c.dataset.key); c.dataset.k = w.k; }
            else if (!c.dataset.out) { c.dataset.out = '1'; const ok = +c.dataset.k; place(c, ok < 0 ? -4 : 4); c.style.opacity = '0'; setTimeout(() => c.remove(), 750); }
        });
        want.forEach(({ k, s }, key) => {
            const c = card(s, k, key); flow.appendChild(c);
            c.style.transition = 'none'; place(c, k < 0 ? k - 1.5 : k + 1.5); c.style.opacity = '0';
            void c.offsetWidth; c.style.transition = '';
        });
        requestAnimationFrame(() => flow.querySelectorAll('.amb-fc:not([data-out])').forEach((c) => { const k = +c.dataset.k; c.classList.toggle('cur', k === 0); c.classList.toggle('amb-art', k === 0); place(c, k); }));
        // up next
        const nx = q.slice(i + 1, i + 5), rest = q.slice(i + 1);
        const mins = Math.round(rest.reduce((a, s) => a + (s.duration_ms || 0), 0) / 60000);
        el.querySelector('.amb-left-sub').textContent = rest.length ? `${rest.length} ${rest.length === 1 ? 'song' : 'songs'} left${mins ? ' · ' + mins + ' min' : ''}` : 'Last song in the queue';
        el.querySelector('.amb-upn').innerHTML = nx.map((s) => `<div class="amb-up"><span class="amb-up-art" style="background-image:url('${esc(T.cover(s))}')"></span><span class="amb-up-t"><b>${esc(T.title(s))}</b><small>${esc(T.artist(s))}</small></span><span class="amb-up-d">${s.duration_ms ? fmtTime(s.duration_ms / 1000) : ''}</span></div>`).join('');
    }
    function frame(now) {
        if (!el) return; raf = requestAnimationFrame(frame);
        const t = Player.current(); if (!t) return close();
        if (t.id !== lastKey) {
            lastKey = t.id; const src = T.coverLg(t) || T.cover(t); colours(src);
            el.querySelector('.amb-photo').style.backgroundImage = `url("${src}")`;
            el.querySelector('.amb-now-art').style.backgroundImage = `url("${T.cover(t)}")`;
            el.querySelector('.amb-now-t b').textContent = T.title(t); el.querySelector('.amb-now-t small').textContent = T.artist(t);
            el.querySelector('.amb-meta b').textContent = T.title(t); el.querySelector('.amb-meta span').textContent = T.artist(t);
            lastLy = ''; paintLike(); bgVideo(t);
        }
        paintQueue(t);
        syncVid();
        if (now - idle > 3500) el.classList.add('calm');
        // slow colour clouds behind everything
        const cv = el.querySelector('.amb-cv'), W = cv.clientWidth, H = cv.clientHeight, q = 0.2;
        if (cv.width !== Math.round(W * q)) { cv.width = Math.round(W * q); cv.height = Math.round(H * q); }
        const x = cv.getContext('2d'), w = cv.width, h = cv.height, s = now / 1000;
        x.fillStyle = cols[2]; x.fillRect(0, 0, w, h);
        blobs.forEach((b) => { const cx = w * (0.5 + 0.38 * Math.cos(b.a + s * b.s)), cy = h * (0.5 + 0.38 * Math.sin(b.o + s * b.s * 1.3)), r = Math.max(w, h) * b.r; const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, cols[b.c]); g.addColorStop(1, 'rgba(0,0,0,0)'); x.globalAlpha = 0.6; x.fillStyle = g; x.fillRect(0, 0, w, h); });
        x.globalAlpha = 1;
        const P = Player.state, tm = Player.time();
        const ck = el.querySelector('.amb-clock'), c = clock(); if (ck.textContent !== c) { ck.textContent = c; el.querySelector('.amb-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }); }
        // curved progress line
        const p = P.duration ? Math.min(1, tm / P.duration) : 0, fg = el.querySelector('.amb-arc .fg');
        const bgp = el.querySelector('.amb-arc .bg');
        if (!arcLen) { try { arcLen = bgp.getTotalLength(); } catch (e) { arcLen = 992; } }
        const fx = (4 + 992 * p).toFixed(1); if (fg.dataset.x !== fx) { fg.dataset.x = fx; fg.setAttribute('d', `M4 35 L${fx} 35`); fg.style.opacity = p > 0.002 ? 1 : 0; }
        try { const pt = bgp.getPointAtLength(arcLen * p), svg = el.querySelector('.amb-arc'), r = svg.getBoundingClientRect(), wr = svg.parentElement.getBoundingClientRect(); const kn = el.querySelector('.amb-knob'); kn.style.transform = `translate(${(r.left - wr.left + pt.x / 1000 * r.width).toFixed(1)}px, ${(r.top - wr.top + pt.y / 70 * r.height).toFixed(1)}px)`; } catch (e) {}
        const cu = fmtTime(tm); const ce = el.querySelector('.amb-cur'); if (ce.textContent !== cu) { ce.textContent = cu; el.querySelector('.amb-dur').textContent = fmtTime(P.duration || 0); }
        const pb = el.querySelector('[data-a="toggle"]'), k = P.playing ? 'pause' : 'play'; if (pb.dataset.icon !== k) { pb.dataset.icon = k; pb.innerHTML = ic(k); }
        el.classList.toggle('paused', !P.playing);
        // lyrics: a column on the right (and one line for the relax screen)
        let line = '', col = '';
        try {
            const L = Lyrics.lineAt(tm);
            if (L && L.synced && L.items && L.items.length) {
                const it = L.items[L.index]; if (it && !it.dots) line = it.text;
                const rows = []; for (let d = -1; d <= 3; d++) { const r = L.items[L.index + d]; if (r) rows.push(`<p class="${d === 0 ? 'on' : d < 0 ? 'past' : 'n' + d}">${r.dots ? '♪' : esc(r.text)}</p>`); }
                col = L.index + '|' + rows.join('');
                if (col !== lastLy) { lastLy = col; el.querySelector('.amb-lyr').innerHTML = rows.join(''); }
            } else if (lastLy !== 'none') { lastLy = 'none'; el.querySelector('.amb-lyr').innerHTML = ''; }
        } catch (e) {}
        el.classList.toggle('has-lyr', lastLy !== 'none' && lastLy !== '');
        const le = el.querySelector('.amb-line'); if (le.dataset.t !== line) { le.dataset.t = line; le.classList.remove('in'); setTimeout(() => { if (!el) return; le.textContent = line; le.classList.toggle('in', !!line); }, 180); }
    }
    return { open, close, isOpen: () => !!el };
})();

// =====================================================================
// Release Radar (new songs from your artists, weekly) and On Repeat (your most played, 30 days)
// =====================================================================
const Radar = (() => {
    const week = () => { const d = new Date(); const onejan = new Date(d.getFullYear(), 0, 1); return d.getFullYear() + '-w' + Math.ceil((((d - onejan) / 86400000) + onejan.getDay() + 1) / 7); };
    const key = () => 'dc_radar_' + week();
    let building = null;
    function topArtists(n) {
        const d = new Date(); d.setDate(d.getDate() - 60);
        const names = (typeof Follow !== 'undefined' ? Follow.list().map((a) => a.name) : []);
        Stats.range(Stats.day(d), Stats.day()).topArtists.forEach((a) => { if (!names.includes(a.name)) names.push(a.name); });
        Store.liked().map(Catalog.normalize).forEach((t) => { const a = (T.artist(t) || '').split(/\s*,\s*/)[0]; if (a && a !== 'Unknown' && !names.includes(a)) names.push(a); });
        return names.slice(0, n);
    }
    async function build() {
        const artists = topArtists(Math.max(8, typeof Follow !== 'undefined' ? Math.min(20, Follow.list().length) : 0));
        if (!artists.length) return null;
        const all = [];
        for (const a of artists) { try { (await Catalog.newFrom(a)).slice(0, 3).forEach((t) => all.push(t)); } catch (e) {} }
        all.sort((x, y) => (x.ago || 9e9) - (y.ago || 9e9));
        const tracks = all.slice(0, 30).map((t) => ({ id: t.id, youtube_id: t.youtube_id || t.id, name: t.name, artists: t.artists, album: t.album, cover: t.cover, cover_lg: t.cover_lg, duration_ms: t.duration_ms || 0, kind: t.kind, channelId: t.channelId, ago: t.ago, _n: 1 }));
        const names = [...new Set(tracks.map((t) => T.artist(t).split(/\s*,\s*/)[0]))];
        const res = { tracks, sub: names.length ? 'New from ' + names.slice(0, 3).join(', ') + (names.length > 3 ? ' and more' : '') : 'No new songs from your artists this week' };
        Object.keys(localStorage).filter((k) => k.startsWith('dc_radar_') && k !== key()).forEach((k) => localStorage.removeItem(k));
        LS.set(key(), res);
        return res;
    }
    function get() {
        const c = LS.get(key(), null);
        if (c) return Promise.resolve(c);
        if (!building) building = build().finally(() => { building = null; });
        return building;
    }
    const cached = () => LS.get(key(), null);
    function onRepeat() {
        const d = new Date(); d.setDate(d.getDate() - 30);
        const r = Stats.range(Stats.day(d), Stats.day());
        const tracks = r.topSongs.filter((s) => s.n >= 2).slice(0, 30).map(Stats.toTrack);
        return { tracks, plays: r.topSongs.slice(0, 30).reduce((a, s) => a + s.n, 0) };
    }
    const ago = (s) => !s ? '' : s < 86400 ? 'today' : s < 172800 ? 'yesterday' : s < 604800 ? Math.round(s / 86400) + ' days ago' : Math.round(s / 604800) + ' week' + (s >= 1209600 ? 's' : '') + ' ago';
    return { get, cached, onRepeat, ago };
})();

// =====================================================================
// Your Darcam website (for share links and Jam). The web version knows its own address.
// =====================================================================
const Site = (() => {
    const onWeb = () => /^https?:/.test(location.protocol) && !/^(127\.0\.0\.1|localhost)$/.test(location.hostname) && !(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    function base() {
        if (onWeb()) return location.origin + location.pathname.replace(/[^/]*$/, '');
        let s = (localStorage.getItem('dc_site') || '').trim();
        if (!s) return '';
        if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
        return s.replace(/[#?].*$/, '').replace(/\/?$/, '/').replace(/index\.html\/$/, '');
    }
    // the website moved from darcam-vercel.vercel.app to darcam.vercel.app
    try { const s0 = localStorage.getItem('dc_site') || ''; if (/darcam-vercel\.vercel\.app/i.test(s0)) localStorage.setItem('dc_site', s0.replace(/darcam-vercel\.vercel\.app/ig, 'darcam.vercel.app')); } catch (e) {}
    const api = (file) => (onWeb() ? file : (base() ? base() + file : ''));
    // fetch that follows a moved website (the phone app doesn't follow a 307/308 on its own) and remembers the new address
    async function fetchApi(file, opts) {
        let url = api(file); if (!url) return null;
        let r = await fetch(url, opts);
        for (let k = 0; k < 2 && [301, 302, 303, 307, 308].includes(r.status); k++) {
            const loc = r.headers.get('location') || r.headers.get('Location'); if (!loc) break;
            const nu = new URL(loc, url).href;
            if (!onWeb()) { try { localStorage.setItem('dc_site', nu.replace(/[^/]*$/, '')); } catch (e) {} }
            url = nu; r = await fetch(url, opts);
        }
        return r;
    }
    return { base, api, fetchApi, onWeb, set: (v) => localStorage.setItem('dc_site', (v || '').trim()) };
})();

// =====================================================================
// Share a song or a playlist with a link
// =====================================================================
const ShareLink = (() => {
    const b64u = (bytes) => { let s = ''; bytes.forEach((b) => (s += String.fromCharCode(b))); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
    const unb64u = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
    async function pipe(bytes, st) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(st)).arrayBuffer()); }
    const link = (path) => (Site.base() ? Site.base() + '#/' + path : 'darcam://' + path);
    function song(t) {
        t = Catalog.normalize(t);
        if (t.pending) { Bus.emit('toast', { msg: 'Play this song once first, then share it' }); return; }
        sheet({ title: T.title(t), sub: T.artist(t), cover: T.cover(t), url: link('s/' + (t.youtube_id || t.id)), text: `${T.title(t)} – ${T.artist(t)}` });
    }
    async function playlist(p) {
        if (!p) return;
        const data = { n: p.name, t: p.tracks.slice(0, 120).map((t) => [t.pending ? '' : (t.youtube_id || t.id), t.name, T.artist(t), Math.round((t.duration_ms || 0) / 1000)]) };
        let code;
        try { code = b64u(await pipe(new TextEncoder().encode(JSON.stringify(data)), new CompressionStream('deflate-raw'))); }
        catch (e) { Bus.emit('toast', { msg: 'This device can’t make playlist links', type: 'error' }); return; }
        sheet({ title: p.name, sub: `Playlist · ${p.tracks.length} songs`, cover: p.coverImage || (p.tracks[0] && T.cover(Catalog.normalize(p.tracks[0]))) || '', url: link('p/' + code), text: `${p.name} (playlist)` });
    }
    async function decode(code) { return JSON.parse(new TextDecoder().decode(await pipe(unb64u(code), new DecompressionStream('deflate-raw')))); }
    function sheet({ title, sub, cover, url, text }) {
        const full = `${text}\n${url}`;
        UI.modal(`<div class="sh-head">${cover ? `<img src="${esc(cover)}" alt="">` : ''}<div><b>${esc(title)}</b><small>${esc(sub)}</small></div></div>
            <div class="sh-link"><input class="field" readonly value="${esc(url)}" aria-label="Link"></div>
            <div class="sh-grid">
                <button class="sh-btn" data-sh="copy">${ic('link')}<span>Copy link</span></button>
                <a class="sh-btn" href="https://wa.me/?text=${encodeURIComponent(full)}" target="_blank" rel="noopener">${ic('share')}<span>WhatsApp</span></a>
                <button class="sh-btn" data-sh="more">${ic('upload')}<span>More</span></button>
            </div>
            ${Site.base() ? '<p class="muted small">Friends with Darcam open it in the app; without it the link plays on your Darcam website.</p>' : '<p class="muted small">Only friends with the Darcam app can open this link. Add your Darcam website in Settings so everyone can open it.</p>'}
            <div class="modal-actions"><button class="btn ghost" data-close>Close</button></div>`, (m) => {
            m.querySelector('[data-sh="copy"]').onclick = async () => { try { await navigator.clipboard.writeText(url); } catch (e) { const i = m.querySelector('input'); i.select(); document.execCommand('copy'); } Bus.emit('toast', { msg: 'Link copied', type: 'success' }); };
            m.querySelector('[data-sh="more"]').onclick = async () => {
                const cap = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.DarcamIsland;
                if (cap && cap.shareText) { try { await cap.shareText({ text: full }); return; } catch (e) {} }
                if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
                try { await navigator.clipboard.writeText(full); Bus.emit('toast', { msg: 'Copied: paste it anywhere', type: 'success' }); } catch (e) {}
            };
        });
    }
    return { song, playlist, decode, link };
})();

// =====================================================================
// Jam: listen together. The host plays; friends follow and can add songs.
// =====================================================================
const Jam = (() => {
    // a Jam queue item → a normal song (so it can be liked, added to a playlist…)
    function jamTrack(q) {
        const cv = q.cover || `https://i.ytimg.com/vi/${q.id}/mqdefault.jpg`;
        return { id: q.id, youtube_id: q.id, name: q.name, artists: [{ name: q.artist || 'Unknown', id: '' }], album: { name: q.artist || '', images: [{ url: cv }] }, cover: cv, cover_lg: cv.replace('mqdefault', 'hqdefault'), duration_ms: q.dur ? q.dur * 1000 : 0, kind: 'song', _n: 1 };
    }
    // A Jam works like Spotify's: the host's Darcam is in charge of the music. Friends hear the same
    // song on their own device, see one shared queue, add songs with their name on them, and can
    // play / pause / skip for everyone when the host allows it. The host can reorder the queue by
    // dragging, remove songs and remove people. A Jam carries on if Darcam is closed and reopened.
    let J = null;      // { room, token?, host, members, queue, track, control, autoplay, intent, name }
    const me = (() => { let id = localStorage.getItem('dc_me'); if (!id) { id = Math.random().toString(36).slice(2, 12); localStorage.setItem('dc_me', id); } return id; })();
    const myName = () => localStorage.getItem('dc_name') || 'Friend';
    const P0 = {};     // the player's own functions (friends' buttons are routed through the Jam)
    ['toggle', 'play', 'pause', 'next', 'prev', 'playList', 'playNext', 'addToQueue', 'jump'].forEach((k) => (P0[k] = Player[k]));
    const SAVE = 'dc_jam_session';

    async function call(body) {
        const url = Site.api('jam.php');
        if (!url) throw new Error('Add your Darcam website in Settings first (Jam needs it)');
        const r = await Site.fetchApi('jam.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, me, name: myName(), pic: (typeof Profiles !== 'undefined' && Profiles.current().pic64) || '' }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { const e = new Error(j.error || (r.status === 404 ? 'The Jam has ended' : 'Jam: HTTP ' + r.status)); e.status = r.status; throw e; }
        return j;
    }
    const vid = (t) => t && (t.youtube_id || t.id);
    // the same song even when one side swapped a music video for the song's own audio
    const same = (t, id) => !!t && (t.youtube_id === id || t.audioOf === id || t.id === id);
    const isSuggested = (t) => !t._by && !t._from && (t._auto || t.smart);
    const slim = (t) => t && ({ id: vid(t), name: T.title(t), artist: T.artist(t), dur: Math.round((t.duration_ms || 0) / 1000), cover: T.cover(t), by: t._by || '', auto: isSuggested(t) ? 1 : 0, from: (!t._by && t._from) || '' });
    const toTrack = (x) => ({ id: x.id, youtube_id: x.id, name: x.name, artists: [{ name: x.artist || 'Unknown', id: '' }], album: { name: x.artist, images: [{ url: x.cover || `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg` }] },
        cover: x.cover || `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg`, cover_lg: x.cover ? x.cover.replace(/=w\d+-h\d+/, '=w544-h544') : `https://i.ytimg.com/vi/${x.id}/hqdefault.jpg`, duration_ms: (x.dur || 0) * 1000, kind: 'song', _n: 1, _by: x.by || '' });
    const COLORS = ['#f59e0b', '#22c55e', '#38bdf8', '#a78bfa', '#f472b6', '#fb7185', '#facc15', '#2dd4bf'];
    const colorOf = (s) => {
        const i = J ? J.members.findIndex((m) => m.name === s) : -1;   // people get colours in the order they joined
        if (i >= 0) return COLORS[i % COLORS.length];
        let h = 0; for (const c of String(s)) h = (h * 131 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length];
    };
    const avatar = (name, cls = '') => {
        const m = J && J.members.find((x) => x.name === name);
        const pic = m && m.pic ? m.pic : (name === myName() && typeof Profiles !== 'undefined' ? Profiles.current().pic64 : '');
        if (pic) return `<i class="jam-av pic ${cls}"><img src="${esc(pic)}" alt=""></i>`;
        return `<i class="jam-av ${cls}" style="background:${colorOf(name)}">${esc((name || '?').trim()[0] || '?').toUpperCase()}</i>`;
    };
    const toast = (msg, type) => Bus.emit('toast', { msg, type });
    const save = () => { if (J) LS.set(SAVE, { room: J.room, token: J.token || '', host: J.host, at: Date.now() }); };
    // host: keep a copy of what's playing and what's next, so the Jam comes back as it was if Darcam restarts
    const keep = (t) => t && ({ ...slim(t), by: t._by || '', from: t._from || '', auto: t._auto ? 1 : 0 });
    let lastKeep = 0;
    function saveQueue() {
        if (!J || !J.host || Date.now() - lastKeep < 4000) return;
        lastKeep = Date.now();
        const P = Player.state, t = Player.current();
        if (!t) return;
        LS.set(SAVE + '_q', { at: Date.now(), playing: !!J.intent, pos: Player.time(), track: keep(t), queue: P.queue.slice(P.index + 1, P.index + 101).map(keep) });
    }
    const fromKept = (x) => { const t = toTrack(x); t._by = x.by || ''; if (x.from) t._from = x.from; if (x.auto) t._auto = true; return t; };
    const forget = () => localStorage.removeItem(SAVE);

    function askName(then) {
        if (localStorage.getItem('dc_name')) return then();
        UI.promptModal('Your name in the Jam', '', (v) => { localStorage.setItem('dc_name', v.slice(0, 24)); then(); }, 'Continue');
    }

    // ---------------- host ----------------
    function start() {
        askName(async () => {
            try {
                const r = await call({ op: 'create', title: myName() + '’s Jam' });
                J = hostState(r.room, r.token);
                const srcName = (Player.state.source && Player.state.source.name) || '';
                Player.state.queue.forEach((t, i) => { if (t && !t._by && !t._auto && !t.smart && i >= Player.state.index && srcName) t._from = srcName; });
                save();
                await hostLoop();
                J.timer = setInterval(hostLoop, 1500);
                paint(); openPanel(); showInvite();
            } catch (e) { toast(e.message, 'error'); }
        });
    }
    const hostState = (room, token) => ({ room, token, host: true, members: [{ id: me, name: myName(), host: true }], control: LS.get('dc_jam_control', true),
        autoplay: LS.get('dc_jam_autoplay', true), queue: [], miss: 0, intent: !!Player.state.playing, stuck: 0 });
    const setIntent = (v) => { if (J && J.host) J.intent = !!v; };
    let sending = false, again = false;
    async function hostLoop() {
        if (!J || !J.host) return;
        if (sending) { again = true; return; }
        sending = true;
        const P = Player.state, t = Player.current();
        // if the phone or PC paused the music by itself (app in the background), start it again:
        // friends follow what the host wants, not hiccups
        let st = -1; try { st = Player.engine ? Player.engine.getPlayerState() : -1; } catch (e) {}
        if (st === 0 && P.index >= P.queue.length - 1) J.intent = false;          // the last song ended
        if (J.intent && t && !P.playing && !P.buffering) { if (++J.stuck >= 2) { J.stuck = 0; P0.play(true); } } else J.stuck = 0;
        const upcoming = P.queue.slice(P.index + 1, P.index + 51);
        try {
            const r = await call({ op: 'state', room: J.room, token: J.token, track: slim(t), queue: upcoming.map(slim), pos: Player.time(),
                playing: !!(t && J.intent), rate: Player.effRate ? Player.effRate() : (P.rate || 1), control: J.control, autoplay: J.autoplay });
            const before = J.members.map((m) => m.id);
            J.members = r.members || J.members;
            if (before.length) J.members.forEach((m) => { if (!m.host && !before.includes(m.id)) toast(`${m.name} joined the Jam`); });
            (r.adds || []).forEach(addFromFriend);
            (r.cmds || []).forEach(runCmd);
            gotReacts(r.reacts);
            J.track = slim(Player.current()); J.queue = Player.state.queue.slice(Player.state.index + 1, Player.state.index + 51).map(slim);
            J.hostState = { playing: J.intent, pos: Player.time(), at: Date.now(), rate: Player.effRate ? Player.effRate() : (P.rate || 1), dur: P.duration };
            saveQueue();
            paint(); renderPanel();
            J.miss = 0;
        } catch (e) {
            if ((e.status === 404 || e.status === 410) && ++J.miss >= 4) { toast('The Jam has ended'); stop(); }
            else console.warn('jam', e.message);
        } finally {
            sending = false;
            if (again) { again = false; setTimeout(hostLoop, 50); }
        }
    }
    function addFromFriend(x) {
        const t = toTrack(x), P = Player.state;
        if (!Player.current()) { P0.playList([t], 0, { type: 'jam', name: 'Jam' }); setIntent(true); }
        else {
            // friends' songs go after the songs people added, before suggestions (like Spotify)
            let at = P.index + 1;
            if (!x.next) while (at < P.queue.length && P.queue[at]._by) at++;
            P.queue.splice(at, 0, t);
            if (P.original) P.original.push(t);
            Bus.emit('queue', P);
        }
        toast(`${x.by} added “${x.name}”`);
        seenActive(x.by, `${x.by} added a song`);
    }
    function findUpcoming(id, i) {
        const P = Player.state;
        let k = P.index + 1 + (i || 0);
        if (!same(P.queue[k], id)) k = P.queue.findIndex((q, n) => n > P.index && same(q, id));
        return k > P.index ? k : -1;
    }
    function runCmd(c) {
        if (c.cmd === 'play') { setIntent(true); P0.play(true); }
        if (c.cmd === 'pause') { setIntent(false); P0.pause(); }
        if (c.cmd === 'next') { setIntent(true); P0.next(); }
        if (c.cmd === 'prev') { setIntent(true); P0.prev(); }
        if (c.cmd === 'jump') { const k = findUpcoming(c.id, c.i); if (k > 0) { setIntent(true); P0.jump(k); } }
        if (c.cmd === 'remove') {
            // friends can only take out songs they added themselves
            const k = findUpcoming(c.id, c.i);
            if (k > 0 && Player.state.queue[k]._by === c.by) { Player.removeAt(k); toast(`${c.by} removed “${c.name || 'a song'}”`); }
            return;
        }
        const what = { play: 'pressed play', pause: 'paused', next: 'skipped', prev: 'went back', jump: 'picked a song' }[c.cmd];
        if (what) toast(`${c.by} ${what}`);
    }
    const pushSoon = debounce(() => { if (J && J.host) hostLoop(); }, 150);
    Bus.on('track', pushSoon);
    Bus.on('state', pushSoon);
    Bus.on('queue', pushSoon);

    // ---------------- friend ----------------
    function join(code, quiet) {
        code = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!code) return;
        askName(async () => {
            try {
                if (J && J.room !== code) leave(true);
                J = { room: code, host: false, members: [], queue: [], track: null, control: false, lastVer: -1, miss: 0 };
                await memberLoop(true);
                if (!J) return;
                save();
                J.timer = setInterval(memberLoop, 1500);
                if (!quiet) { toast('You joined ' + (J.name || 'the Jam'), 'success'); openPanel(); }
                paint();
            } catch (e) { J = null; if (quiet) forget(); else toast(e.message, 'error'); paint(); }
        });
    }
    let reading = false;
    async function memberLoop(first) {
        if (!J || J.host || reading) return;
        reading = true;
        let g;
        try { g = await call({ op: 'get', room: J.room }); }
        catch (e) {
            reading = false;
            if (first) throw e;
            if (J && e.status === 403) { toast(e.message); stop(); return; }
            if (J && (e.status === 410 || (e.status === 404 && ++J.miss >= 4))) { toast('The Jam has ended'); stop(); }
            return;
        }
        reading = false;
        if (!J) return;
        J.miss = 0;
        if (J.lastVer >= 0 && g.ver !== J.lastVer) {
            const old = new Set(J.queue.map((q) => q.id + '|' + (q.by || '')));
            (g.queue || []).forEach((q) => { if (q.by && q.by !== myName() && !old.has(q.id + '|' + q.by)) { toast(`${q.by} added “${q.name}”`); seenActive(q.by, `${q.by} added a song`); } });
        }
        J.lastVer = g.ver; J.members = g.members || []; J.name = g.name; J.queue = g.queue || []; J.control = !!g.control; J.hostName = (g.host || {}).name;
        gotReacts(g.reacts);
        J.track = (g.host || {}).track; J.hostState = { ...(g.host || {}), at: (g.host || {}).at + (Date.now() - g.now) };   // host time → this device's clock
        paint(); renderPanel();
        follow(g);
    }
    function follow(g) {
        const h = g.host || {};
        if (!h.track) return;
        const target = h.pos + (h.playing ? ((g.now - h.at) / 1000) * (h.rate || 1) : 0) + 0.25;   // + time for the answer to arrive
        const cur = Player.current();
        if (!same(cur, h.track.id)) {
            // play exactly what the host plays: no swapping to another version here
            const t = toTrack(h.track); t._sv = 1;
            P0.playList([t], 0, { type: 'jam', name: 'Jam' });
            J.seekTo = target + 1.2;
            if (!h.playing) J.pauseAfterLoad = true;
            return;
        }
        if (J.seekTo != null && Player.state.playing) { Player.seek(J.seekTo); J.seekTo = null; }
        if (J.pauseAfterLoad && Player.state.playing) { P0.pause(); J.pauseAfterLoad = false; }
        if (Player.setJamRate) Player.setJamRate(h.rate || 1);
        if (J.hold && Date.now() < J.hold) return;       // just pressed a button: give the host a moment
        // every pause button goes through the Jam, so a pause here came from the phone itself
        // (app in the background, call, etc.): keep following the host
        if (h.playing && !Player.state.playing && !Player.state.buffering) P0.play(true);
        if (!h.playing && Player.state.playing) P0.pause();
        const drift = Math.abs(Player.time() - target);
        if (h.playing && drift > (document.hidden ? 8 : 2.5)) Player.seek(target);
    }
    async function cmd(c, extra) {
        if (!J || J.host) return;
        if (c !== 'remove' && !J.control) { toast(`Only ${J.hostName || 'the host'} can control the music in this Jam`); return; }
        if (c === 'play' || c === 'pause') { J.hold = Date.now() + 2500; c === 'play' ? P0.play(true) : P0.pause(); }
        try { await call({ op: 'cmd', room: J.room, cmd: c, ...(extra || {}) }); setTimeout(memberLoop, 600); }
        catch (e) { toast(e.message, 'error'); }
    }
    async function add(t, next) {
        if (!J) return false;
        t = Catalog.normalize(t);
        if (t.pending) { try { await Player.resolvePending(t); } catch (e) {} }
        if (J.host) { t._by = myName(); next ? P0.playNext(t) : P0.addToQueue(t); return true; }
        try { await call({ op: 'add', room: J.room, track: slim(t), next: !!next }); toast(next ? 'Plays next in the Jam' : 'Added to the Jam', 'success'); setTimeout(memberLoop, 600); }
        catch (e) { toast(e.message, 'error'); }
        return true;
    }

    // buttons everywhere (player bar, island, notification, keyboard) go through here
    const guest = () => J && !J.host;
    Player.toggle = () => (guest() ? cmd(Player.state.playing ? 'pause' : 'play') : (setIntent(!Player.state.playing), P0.toggle()));
    Player.play = (...a) => (guest() ? cmd('play') : (setIntent(true), P0.play(...a)));
    Player.pause = () => (guest() ? cmd('pause') : (setIntent(false), P0.pause()));
    Player.next = (...a) => (guest() ? cmd('next') : (a[0] !== true && setIntent(true), P0.next(...a)));
    Player.prev = () => (guest() ? cmd('prev') : (setIntent(true), P0.prev()));
    Player.playNext = (t) => (guest() ? add(t, true) : (J && J.host && t && !t._by && (t._by = myName()), P0.playNext(t)));
    Player.addToQueue = (t) => (guest() ? add(t, false) : (J && J.host && t && !t._by && (t._by = myName()), P0.addToQueue(t)));
    Player.playList = (tracks, i = 0, src) => {
        if (!guest()) {
            if (!(J && J.host)) return P0.playList(tracks, i, src);
            // in a Jam, starting a playlist or album doesn't throw away the songs people added:
            // they stay right after the song you picked (like Spotify). Playlist songs show where they came from.
            const P = Player.state;
            const kept = P.queue.slice(P.index + 1).filter((t) => t && t._by);
            const name = (src && src.name) || 'a playlist';
            (tracks || []).forEach((t) => { if (t && !t._by) { t._from = name; t._auto = false; } });
            setIntent(true);
            const r = P0.playList(tracks, i, src);
            if (kept.length) {
                const ids = new Set(kept.map(vid));
                const Q = Player.state;
                Q.queue = Q.queue.filter((t, k) => k <= Q.index || !ids.has(vid(t)) || t._by);
                Q.queue.splice(Q.index + 1, 0, ...kept);
                Bus.emit('queue', Q);
            }
            return r;
        }
        const t = (tracks || [])[i];
        if (t) add(t, false);
    };
    Player.jump = (i) => (guest() ? null : (setIntent(true), P0.jump(i)));
    if ('mediaSession' in navigator) {
        const set = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) {} };
        set('play', () => Player.play()); set('pause', () => Player.pause());
        set('previoustrack', () => Player.prev()); set('nexttrack', () => Player.next());
    }

    // ---------------- leaving / coming back ----------------
    function stop() {
        if (!J) return;
        clearInterval(J.timer);
        if (!J.host && Player.setJamRate) Player.setJamRate(null);   // back to this device's own speed
        J = null; forget(); paint(); closePanel();
    }
    function leave(quiet) {
        if (!J) return;
        if (J.host) call({ op: 'end', room: J.room, token: J.token }).catch(() => {});
        else call({ op: 'leave', room: J.room }).catch(() => {});
        const wasHost = J.host;
        stop();
        if (!quiet) toast(wasHost ? 'You ended the Jam' : 'You left the Jam');
    }
    // Darcam was closed (or Android stopped it in the background): carry on with the same Jam
    setTimeout(() => {
        const s = LS.get(SAVE, null);
        if (!s || J || Date.now() - s.at > 8 * 3600e3) return;
        if (s.host) {
            J = hostState(s.room, s.token);
            J.intent = false;
            const q = LS.get(SAVE + '_q', null);
            if (q && q.track && !Player.current()) {
                // put back the song and the queue the Jam had; carry on playing if it was playing a moment ago
                const list = [fromKept(q.track), ...(q.queue || []).map(fromKept)];
                const resume = q.playing && Date.now() - q.at < 10 * 60e3;
                P0.playList(list, 0, { type: 'jam', name: 'Jam' });
                setTimeout(() => { try { Player.seek(q.pos || 0); } catch (e) {} if (!resume) P0.pause(); }, 2500);
                J.intent = resume;
            }
            hostLoop().then(() => { if (!J) return; J.timer = setInterval(hostLoop, 1500); paint(); toast('Back in your Jam'); });
        } else join(s.room, true);
    }, 2500);

    // ---------------- reactions and who's active ----------------
    const EMOJI = ['❤️', '🔥', '😂', '👏', '🎉', '😭'];
    const seenRx = new Set();
    function seenActive(name, text) { if (!J) return; J.activeAt = J.activeAt || {}; J.activeAt[name] = Date.now(); J.activity = { text, at: Date.now() }; if (panelEl) renderPanel(); }
    function gotReacts(list) {
        if (!J || !Array.isArray(list)) return;
        list.forEach((r) => {
            if (!r || seenRx.has(r.id)) return; seenRx.add(r.id);
            if (r.byId === me) return;                     // mine already flew up when I pressed it
            floatReact(r.e); seenActive(r.by, `${r.by} reacted ${r.e}`);
        });
    }
    function floatReact(e) {
        const host = (panelEl && panelEl.querySelector('.jam-panel')) || document.body;
        const f = document.createElement('span'); f.className = 'jam-float'; f.textContent = e;
        f.style.left = (55 + Math.random() * 35) + '%';
        host.appendChild(f); setTimeout(() => f.remove(), 2300);
    }
    async function react(e) {
        if (!J) return;
        floatReact(e); seenActive(myName(), `You reacted ${e}`);
        try { const r = await call({ op: 'react', room: J.room, emoji: e }); if (r.react) seenRx.add(r.react.id); }
        catch (er) { toast(er.message, 'error'); }
    }
    const small = () => matchMedia('(max-width: 820px)').matches;

    // ---------------- screen ----------------
    const invite = () => (J ? (Site.base() ? Site.base() + '#/jam/' + J.room : '') : '');
    function paint() {
        let chip = document.getElementById('jamChip');
        if (!J) { if (chip) chip.remove(); document.body.classList.remove('in-jam'); return; }
        document.body.classList.add('in-jam');
        if (!chip) { chip = document.createElement('button'); chip.id = 'jamChip'; chip.className = 'jam-chip'; chip.onclick = openPanel; document.body.appendChild(chip); }
        const avs = J.members.slice(0, 4).map((m) => avatar(m.name, 'xs')).join('');
        const more = J.members.length > 4 ? `<span>+${J.members.length - 4}</span>` : '';
        chip.classList.toggle('peek', small());
        if (small()) {
            // phone: the Jam sits as a bar above the player; tap it or pull it up to open
            const bar = document.getElementById('bar'), r = bar && bar.getBoundingClientRect();
            chip.style.bottom = r && r.height && bar.dataset.empty !== '1' ? Math.max(8, innerHeight - r.top + 6) + 'px' : 'calc(var(--tabs, 64px) + var(--sab, 0px) + 12px)';
            chip.innerHTML = `<i class="jam-grab-l"></i><span class="jam-pk-t"><b>${esc(J.host ? myName() + '’s Jam' : (J.name || 'Jam'))}</b><small><i class="jam-live"></i>${J.members.length} ${J.members.length === 1 ? 'person' : 'people'} · tap to open</small></span><span class="jam-avs">${avs}</span>${more}`;
        } else { chip.style.bottom = ''; chip.innerHTML = `<i class="jam-live"></i><span>Jam</span><span class="jam-avs">${avs}</span>${more}`; }
    }
    addEventListener('resize', debounce(() => { paint(); if (panelEl) renderPanel(true); }, 200));
    document.addEventListener('pointerdown', (e) => {
        const c = e.target.closest('#jamChip.peek'); if (!c) return;
        const y0 = e.clientY;
        const up = (ev) => { removeEventListener('pointerup', up); if (y0 - ev.clientY > 30) openPanel(); };
        addEventListener('pointerup', up);
    });
    let panelEl = null, progTimer = null;
    function openPanel() {
        if (!J) return;
        if (!panelEl) {
            panelEl = document.createElement('div');
            panelEl.className = 'jam-sheet';
            panelEl.innerHTML = `<div class="jam-back" data-jam="close"></div><aside class="jam-panel" role="dialog" aria-label="Jam"><div class="jam-body"></div></aside>`;
            document.body.appendChild(panelEl);
            panelEl.addEventListener('click', onPanelClick);
            panelEl.addEventListener('pointerdown', onGrip);
            panelEl.addEventListener('pointerdown', (e) => {
                if (!small() || !e.target.closest('.jam-grab')) return;
                const pn = panelEl.querySelector('.jam-panel'), y0 = e.clientY; let dy = 0;
                pn.style.transition = 'none';
                const mv = (ev) => { dy = Math.max(0, ev.clientY - y0); pn.style.transform = `translateY(${dy}px)`; };
                const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); pn.style.transition = ''; pn.style.transform = ''; if (dy > 110) closePanel(); };
                addEventListener('pointermove', mv); addEventListener('pointerup', up);
            });
            panelEl.addEventListener('change', (e) => {
                if (!J || !J.host) return;
                if (e.target.id === 'jamControl') { J.control = e.target.checked; LS.set('dc_jam_control', J.control); toast(J.control ? 'Friends can play, pause and skip' : 'Only you can control the music'); }
                if (e.target.id === 'jamAuto') { J.autoplay = e.target.checked; LS.set('dc_jam_autoplay', J.autoplay); toast(J.autoplay ? 'Darcam adds suggested songs when the queue runs out' : 'No suggested songs: the music stops when the queue ends'); }
                hostLoop();
            });
            progTimer = setInterval(paintProgress, 500);
        }
        renderPanel(true);
        requestAnimationFrame(() => panelEl && panelEl.classList.add('show'));
    }
    function closePanel() { if (!panelEl) return; const x = panelEl; panelEl = null; clearInterval(progTimer); x.classList.remove('show'); setTimeout(() => x.remove(), 250); }
    function paintProgress() {
        if (!panelEl || !J) return;
        const act = J.activeAt || {};
        panelEl.querySelectorAll('.jam-person.live').forEach((p) => { if (!act[p.dataset.name] || Date.now() - act[p.dataset.name] > 8000) p.classList.remove('live'); });
        const bar = panelEl.querySelector('.jam-prog i'); if (!bar) return;
        const h = J.hostState || {};
        const dur = J.host ? Player.state.duration : ((J.track && J.track.dur) || 0);
        const pos = J.host ? Player.time() : (h.pos || 0) + (h.playing ? ((Date.now() - (h.at || Date.now())) / 1000) * (h.rate || 1) : 0);
        bar.style.width = (dur ? Math.min(100, (pos / dur) * 100) : 0) + '%';
        const tt = panelEl.querySelector('.jam-time'); if (tt) tt.textContent = `${fmtTime(pos)} / ${fmtTime(dur)}`;
    }
    function renderPanel(force) {
        if (!panelEl || !J || drag) return;
        const body = panelEl.querySelector('.jam-body');
        const canControl = J.host || J.control;
        const nowT = J.track;
        const playing = J.host ? J.intent : !!(J.hostState || {}).playing;
        const mine = (q) => q.by && q.by === myName();
        const byChip = (q) => q.by ? `<span class="jam-by" title="Added by ${esc(q.by)}">${avatar(q.by, 'xs')}<em>${esc(mine(q) ? 'You' : q.by)}</em></span>`
            : q.auto ? `<span class="jam-by jam-sug" title="Suggested by Darcam">${ic('sparkle')}<em>Suggested</em></span>`
            : q.from ? `<span class="jam-by jam-from" title="From ${esc(q.from)}">${ic('music')}<em>${esc(q.from)}</em></span>` : '';
        const row = (q, i) => `<div class="jam-row ${canControl ? 'tap' : ''}" data-jam="jump" data-i="${i}" data-id="${esc(q.id)}">
            ${J.host ? `<span class="jam-grip" data-grip="${i}" title="Drag to reorder">${ic('grip')}</span>` : ''}
            <img class="jam-cv" src="${esc(q.cover || `https://i.ytimg.com/vi/${q.id}/mqdefault.jpg`)}" alt="" loading="lazy">
            <span class="jam-tx"><b>${esc(q.name)}</b><small>${esc(q.artist || '')}</small></span>
            ${byChip(q)}
            <button class="icon-btn sm" data-jam="more" data-i="${i}" aria-label="More">${ic('more')}</button>
            ${J.host || mine(q) ? `<button class="icon-btn sm" data-jam="remove" data-i="${i}" aria-label="Remove from queue">${ic('x')}</button>` : ''}</div>`;
        const phone = small(), tab = J.tab || 'queue';
        const act = J.activeAt || {}, live = (n) => act[n] && Date.now() - act[n] < 8000;
        const title = esc(J.host ? myName() + '’s Jam' : (J.name || 'Jam'));
        const people = `<div class="jam-people">
                ${J.members.map((m) => `<button class="jam-person ${J.host && !m.host ? 'can' : ''} ${live(m.name) ? 'live' : ''}" data-jam="person" data-id="${esc(m.id)}" data-name="${esc(m.name)}" title="${esc(m.name)}${m.host ? ' (host)' : ''}">${avatar(m.name, m.host ? 'host' : '')}<small>${esc(m.id === me ? 'You' : m.name)}</small>${m.host ? '<em class="jam-hostlbl">Host</em>' : ''}</button>`).join('')}
                ${phone ? '' : `<button class="jam-person add" data-jam="invite"><i class="jam-av plus">${ic('plus')}</i><small>Invite</small></button>`}
            </div>`;
        const switches = J.host ? `<div class="jam-switches">
                <label class="jam-switch"><span><b>Let friends control the music</b><small>Play, pause, skip and pick from the queue</small></span><input type="checkbox" class="switch" id="jamControl" ${J.control ? 'checked' : ''}></label>
                <label class="jam-switch"><span><b>Suggested songs</b><small>When the queue runs out, Darcam adds similar songs (marked Suggested)</small></span><input type="checkbox" class="switch" id="jamAuto" ${J.autoplay ? 'checked' : ''}></label></div>`
            : `<p class="jam-note">${J.control ? `${esc(J.hostName || 'The host')} lets everyone play, pause and skip. Songs you add show your name.` : `Only ${esc(J.hostName || 'the host')} can control the music. You can still add songs.`}</p>`;
        const nowCard = nowT ? `<div class="jam-now" data-id="${esc(nowT.id)}">
                <img class="jam-cv lg" src="${esc(nowT.cover || `https://i.ytimg.com/vi/${nowT.id}/mqdefault.jpg`)}" alt="">
                <span class="jam-tx"><b>${esc(nowT.name)}</b><small>${esc(nowT.artist || '')}</small>${byChip(nowT)}</span>
                <button class="icon-btn sm jam-now-more" data-jam="more" data-i="-1" aria-label="More">${ic('more')}</button>
                <div class="jam-prog"><i></i></div><span class="jam-time"></span>
                ${canControl ? `<span class="jam-ctl"><button class="icon-btn" data-jam="prev" aria-label="Previous">${ic('prev')}</button><button class="icon-btn jam-pp" data-jam="toggle" aria-label="${playing ? 'Pause' : 'Play'}">${ic(playing ? 'pause' : 'play')}</button><button class="icon-btn" data-jam="next" aria-label="Next">${ic('next')}</button></span>` : ''}
            </div>` : `<p class="jam-note">Nothing playing yet${J.host ? '. Play a song to start.' : '.'}</p>`;
        const recent = J.activity && Date.now() - J.activity.at < 60000 ? esc(J.activity.text) : 'React to the song';
        const reacts = `<div class="jam-react"><span>${recent}</span>${EMOJI.map((e) => `<button data-jam="react" data-e="${e}" aria-label="React ${e}">${e}</button>`).join('')}</div>`;
        const queue = `<div class="jam-sec">Up next <span>${J.queue.length ? J.queue.length + (J.queue.length === 1 ? ' song' : ' songs') : ''}${J.host && J.queue.length > 1 ? ' · drag ⠿ to reorder' : ''}</span></div>
            <div class="jam-q">${J.queue.length ? J.queue.map(row).join('') : '<p class="jam-note">The queue is empty. Add a song!</p>'}</div>`;
        // friends who aren't in this Jam yet: one tap to invite
        const frs = typeof Friends !== 'undefined' && Friends.ready ? (Friends.list || []).filter((f) => !(f.jam && f.jam.room === J.room)).sort((a, b) => b.online - a.online) : [];
        const inviteBox = frs.length ? `<div class="jam-invbox"><b>Invite friends</b>${frs.slice(0, 3).map((f) => `<div class="jam-fr-row">${Friends.avatar(f, 'sm')}<span><b>${esc(f.name)}</b><small>${f.online ? 'Online' : 'Offline'}</small></span><button class="btn primary sm" data-jam="invf" data-code="${esc(f.code)}">${J.invited && J.invited[f.code] ? 'Invited' : 'Invite'}</button></div>`).join('')}${frs.length > 3 ? `<button class="btn ghost sm" data-jam="invite">More friends and the code</button>` : ''}</div>` : '';
        const count = (n) => J.queue.filter((q) => q.by === n).length + (nowT && nowT.by === n ? 1 : 0);
        const peopleList = `<div class="jam-plist">${J.members.map((m) => `<button class="jam-prow ${J.host && !m.host ? 'can' : ''}" data-jam="person" data-id="${esc(m.id)}" data-name="${esc(m.name)}">${avatar(m.name, m.host ? 'host' : '')}<span class="jam-tx"><b>${esc(m.name)}${m.id === me ? ' (you)' : ''}</b><small>${m.host ? 'Host' : count(m.name) ? `Added ${count(m.name)} ${count(m.name) === 1 ? 'song' : 'songs'}` : 'Listening'}</small></span>${J.host && !m.host ? ic('more') : ''}</button>`).join('')}</div>`;
        const foot = `<div class="jam-foot">
                <button class="btn primary" data-jam="add">${ic('plus')}<span>Add songs</span></button>
                <button class="btn ghost danger-t" data-jam="leave">${J.host ? 'End Jam' : 'Leave Jam'}</button>
            </div>`;
        const html = phone ? `
            <div class="jam-grab" aria-hidden="true"><i></i></div>
            <header class="jam-head">
                <div><span class="jam-tag"><i class="jam-live"></i>JAM</span><h3>${title}</h3></div>
                <button class="btn primary sm" data-jam="invite">${ic('plus')}<span>Invite</span></button>
            </header>
            ${people}
            <div class="jam-tabs">${[['queue', 'Queue'], ['people', 'People'], ['settings', 'Settings']].map(([k, l]) => `<button class="chip ${tab === k ? 'on' : ''}" data-jam="tab" data-tab="${k}">${l}</button>`).join('')}</div>
            ${tab === 'queue' ? nowCard + reacts + queue : tab === 'people' ? peopleList + inviteBox : switches}
            ${foot}` : `
            <header class="jam-head">
                <div><span class="jam-tag"><i class="jam-live"></i>JAM</span><h3>${title}</h3></div>
                <button class="icon-btn" data-jam="close" aria-label="Close">${ic('x')}</button>
            </header>
            ${people}
            ${nowCard}
            ${reacts}
            ${switches}
            ${inviteBox}
            ${queue}
            ${foot}`;
        panelEl.classList.toggle('phone', phone);
        if (force || body.dataset.h !== html) {
            const sc = body.scrollTop;
            body.innerHTML = html; body.dataset.h = html; hydrateIcons(body); body.scrollTop = sc;
        }
        paintProgress();
    }
    // host: drag a song by its ⠿ handle to change the order (mouse or finger)
    let drag = null;
    function onGrip(e) {
        const g = e.target.closest('[data-grip]');
        if (!g || !J || !J.host) return;
        e.preventDefault();
        const row = g.closest('.jam-row'), list = row.parentElement;
        const rows = [...list.querySelectorAll('.jam-row')];
        const from = +g.dataset.grip, h = row.getBoundingClientRect().height;
        drag = { from, to: from, y0: e.clientY, row, rows, h };
        row.classList.add('dragging');
        const move = (ev) => {
            if (!drag) return;
            const dy = ev.clientY - drag.y0;
            row.style.transform = `translateY(${dy}px)`;
            const to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / h)));
            if (to !== drag.to) {
                drag.to = to;
                rows.forEach((r, k) => { if (r === row) return; const shift = (from < to && k > from && k <= to) ? -h : (from > to && k < from && k >= to) ? h : 0; r.style.transform = shift ? `translateY(${shift}px)` : ''; });
            }
            const pr = panelEl.querySelector('.jam-body'), br = pr.getBoundingClientRect();   // scroll near the edges
            if (ev.clientY < br.top + 40) pr.scrollTop -= 8; else if (ev.clientY > br.bottom - 60) pr.scrollTop += 8;
        };
        const up = () => {
            window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
            const d = drag; drag = null;
            rows.forEach((r) => { r.style.transform = ''; r.classList.remove('dragging'); });
            if (d && d.to !== d.from) {
                const base = Player.state.index + 1;
                Player.move(base + d.from, base + d.to);
                J.queue = Player.state.queue.slice(base, base + 50).map(slim);
                J.justDragged = Date.now();
                hostLoop();
            }
            renderPanel(true);
        };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    }
    function onPanelClick(e) {
        const b = e.target.closest('[data-jam]'); if (!b || !J) return;
        if (J.justDragged && Date.now() - J.justDragged < 400) return;
        if (e.target.closest('[data-grip]')) return;
        const a = b.dataset.jam;
        if (a === 'close') closePanel();
        if (a === 'tab') { J.tab = b.dataset.tab; renderPanel(true); return; }
        if (a === 'react') { react(b.dataset.e); return; }
        if (a === 'invf') {
            const f = (Friends.list || []).find((x) => x.code === b.dataset.code); if (!f) return;
            b.disabled = true; b.textContent = 'Sending…';
            Friends.inviteToJam(f).then(() => { J.invited = { ...(J.invited || {}), [f.code]: 1 }; renderPanel(true); });
            return;
        }
        if (a === 'invite') showInvite();
        if (a === 'leave') { if (J.host) UI.confirmModal('End the Jam?', 'The music stops following you on everyone’s device.', 'End Jam', () => leave()); else leave(); }
        if (a === 'add') { closePanel(); if (UI.leaveNP) UI.leaveNP('#/search'); else location.hash = '#/search'; toast('Songs you pick now go into the Jam'); }
        if (a === 'toggle') Player.toggle();
        if (a === 'next') Player.next();
        if (a === 'prev') Player.prev();
        if (a === 'person' && J.host && b.classList.contains('can')) {
            UI.openMenu(b, [{ icon: 'x', label: 'Remove ' + b.dataset.name + ' from the Jam', danger: true, run: () => kick(b.dataset.id, b.dataset.name) }]);
            return;
        }
        if (a === 'more') {
            e.stopPropagation();
            const i = +b.dataset.i, q = i < 0 ? J.track : J.queue[i]; if (!q) return;
            UI.trackMenu(b, jamTrack(q));
            return;
        }
        if (a === 'remove') {
            e.stopPropagation();
            const i = +b.dataset.i, q = J.queue[i];
            if (J.host) { Player.removeAt(Player.state.index + 1 + i); }
            else if (q) { cmd('remove', { id: q.id, i, name: q.name }); J.queue.splice(i, 1); renderPanel(true); }
            return;
        }
        if (a === 'jump' && !e.target.closest('[data-jam="remove"]')) {
            const i = +b.dataset.i;
            if (J.host) Player.jump(Player.state.index + 1 + i);
            else if (J.control) cmd('jump', { id: b.dataset.id, i });
            else toast(`Only ${J.hostName || 'the host'} can pick songs in this Jam`);
        }
    }
    async function kick(id, name) {
        try { const r = await call({ op: 'kick', room: J.room, token: J.token, who: id }); J.members = r.members || J.members.filter((m) => m.id !== id); renderPanel(true); paint(); toast(name + ' was removed from the Jam'); }
        catch (e) { toast(e.message, 'error'); }
    }
    function showInvite() {
        if (!J) return;
        const link = invite();
        // friends get a pop-up with a Join button, so they don't need the code or QR
        const frs = typeof Friends !== 'undefined' && Friends.ready ? (Friends.list || []).slice().sort((a, b) => b.online - a.online) : [];
        const qr = (() => { try { const q = qrcode(0, 'M'); q.addData(link || J.room); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch (e) { return ''; } })();
        UI.modal(`<h3>Invite friends</h3>
            <p class="muted small">Invite a friend below and they get a pop-up to join. Or they can scan this, open the link, or type the code in Library → Listen together.</p>
            <div class="jam-box"><div class="jam-qr">${qr}</div>
                <div class="jam-info"><small>Code</small><b class="jam-code">${esc(J.room)}</b>
                ${link ? `<button class="btn primary sm" data-inv="copy">${ic('link')}<span>Copy link</span></button>${navigator.share ? `<button class="btn ghost sm" data-inv="share">${ic('share')}<span>Share</span></button>` : ''}` : ''}</div></div>
            ${frs.length ? `<h4 class="jam-fr-h">Your friends</h4><div class="jam-fr">${frs.map((f) => `<div class="jam-fr-row">${Friends.avatar(f, 'sm')}<span><b>${esc(f.name)}</b><small>${f.jam && f.jam.room === J.room ? 'In this Jam' : f.online ? 'Online' : 'Offline'}</small></span>${f.jam && f.jam.room === J.room ? '' : `<button class="btn primary sm" data-invf="${esc(f.code)}">Invite</button>`}</div>`).join('')}</div>` : ''}
            <div class="modal-actions"><button class="btn ghost" data-close>Done</button></div>`, (m) => {
            m.querySelectorAll('[data-invf]').forEach((b) => (b.onclick = async () => {
                const f = frs.find((x) => x.code === b.dataset.invf); if (!f) return;
                b.disabled = true; b.textContent = 'Sending…';
                await Friends.inviteToJam(f); b.textContent = 'Invited';
            }));
            const c = m.querySelector('[data-inv="copy"]'); if (c) c.onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied', 'success'); } catch (e) {} };
            const s = m.querySelector('[data-inv="share"]'); if (s) s.onclick = () => navigator.share({ title: 'Join my Jam on Darcam', text: 'Listen with me on Darcam. Code: ' + J.room, url: link }).catch(() => {});
        });
    }
    async function checkSetup() {
        const url = Site.api('jam.php');
        if (!url) return 'Add your Darcam website in Settings → Sharing & Jam first.';
        try {
            const r = await Site.fetchApi('jam.php', { cache: 'no-store' });
            const j = await r.json();
            if (j.storage === 'memory' && j.vercel) return 'Jam isn’t set up on your Darcam website yet. In Vercel, open your project → Storage → connect Upstash (Redis), then Redeploy.';
            if (j.storage === 'redis-error') return 'Your website can’t reach Upstash right now. Check Storage in your Vercel project.';
        } catch (e) { /* older websites have no health check */ }
        return '';
    }
    function menu() {
        if (J) return openPanel();
        checkSetup().then((warn) => { const w = document.querySelector('#modal [data-jamwarn]'); if (w && warn) { w.textContent = warn; w.hidden = false; } });
        UI.modal(`<h3>Listen together</h3>
            <p class="muted small">Start a Jam: friends hear what you play, in sync, on their own phone or PC. Everyone can add songs to one shared queue.</p>
            <p class="jam-warn" data-jamwarn hidden></p>
            <button class="btn primary" data-jam="start" style="width:100%;margin:10px 0">${ic('users')}<span>Start a Jam</span></button>
            <form data-f class="jam-join"><input class="field" name="code" placeholder="Code from a friend" maxlength="8" autocomplete="off" style="text-transform:uppercase"><button class="btn" type="submit">Join</button></form>
            <div class="modal-actions"><button class="btn ghost" data-close>Close</button></div>`, (m, close) => {
            m.querySelector('[data-jam="start"]').onclick = () => { close(); start(); };
            m.querySelector('[data-f]').onsubmit = (e) => { e.preventDefault(); const v = e.target.elements.code.value; close(); join(v); };
        });
    }
    return { start, join, leave, add, menu, panel: openPanel, jamTrack, item: (i) => (J ? (i < 0 ? J.track : J.queue[i]) : null), get active() { return !!J; }, get room() { return J ? J.room : ''; }, get host() { return !!(J && J.host); }, get autoplay() { return !J || !J.host || J.autoplay; } };
})();
