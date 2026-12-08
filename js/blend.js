/* Darcam — Blend (one playlist from your taste and a friend's) and Discover Weekly
   (songs you haven't played yet, picked from what you love, new every Monday). */
'use strict';

const slimTrack = (t) => ({ id: t.id, youtube_id: t.youtube_id || t.id, name: t.name, artists: t.artists, album: t.album, cover: t.cover, cover_lg: t.cover_lg, duration_ms: t.duration_ms || 0, kind: t.kind || 'song', channelId: t.channelId, _n: 1 });
const firstArtist = (t) => (T.artist(t) || '').split(/\s*,\s*/)[0];
const songKey = (t) => (T.title(t) + '|' + firstArtist(t)).toLowerCase().replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/[^a-z0-9|À-￿]+/g, ' ').trim();

// =====================================================================
// Discover Weekly
// =====================================================================
const Discover = (() => {
    const week = () => { const d = new Date(); const day = (d.getDay() + 6) % 7; d.setDate(d.getDate() - day); return 'dc_disc_' + Stats.day(d); };
    let building = null;
    function known() {
        const ids = new Set(), keys = new Set();
        const add = (t) => { if (!t) return; ids.add(t.youtube_id || t.id); keys.add(songKey(t)); };
        History.all().forEach((h) => { ids.add(h.y); keys.add(((h.n || '') + '|' + (h.a || '').split(/\s*,\s*/)[0]).toLowerCase().replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/[^a-z0-9|À-￿]+/g, ' ').trim()); });
        Store.liked().map(Catalog.normalize).forEach(add);
        Object.values(Stats.data.days).forEach((d) => Object.values(d.t).forEach((e) => ids.add(e.y)));
        return { has: (t) => ids.has(t.youtube_id || t.id) || keys.has(songKey(t)) };
    }
    function seeds() {
        const d = new Date(); d.setDate(d.getDate() - 60);
        const r = Stats.range(Stats.day(d), Stats.day());
        const out = [], used = new Set();
        const push = (t) => { const a = firstArtist(t).toLowerCase(); if (out.length >= 7 || t.pending || used.has(a)) return; used.add(a); out.push(t); };
        r.topSongs.slice(0, 40).map(Stats.toTrack).forEach(push);
        Store.liked().map(Catalog.normalize).forEach(push);
        return out;
    }
    async function build() {
        const sd = seeds();
        if (sd.length < 2) return { tracks: [], sub: 'Play and like a few songs first' };
        const k = known(), lists = [];
        for (const s of sd) {
            try { lists.push((await Catalog.radio(s, { exclude: [s.id] })).filter((t) => !t.pending && !k.has(t))); } catch (e) {}
        }
        const out = [], seen = new Set(), perArtist = {};
        for (let i = 0; out.length < 30 && i < 40; i++) {
            lists.forEach((l) => {
                const t = l[i]; if (!t || out.length >= 30) return;
                const key = songKey(t), a = firstArtist(t).toLowerCase();
                if (seen.has(key) || (perArtist[a] || 0) >= 2) return;
                seen.add(key); perArtist[a] = (perArtist[a] || 0) + 1; out.push(slimTrack(t));
            });
        }
        const names = [...new Set(out.map(firstArtist).filter((x) => x && x !== 'Unknown'))];
        const res = { tracks: out, sub: out.length ? 'New to you: ' + names.slice(0, 3).join(', ') + (names.length > 3 ? ' and more' : '') : 'Nothing new this week yet' };
        Object.keys(localStorage).filter((x) => x.startsWith('dc_disc_') && x !== week()).forEach((x) => localStorage.removeItem(x));
        if (out.length) LS.set(week(), res);
        return res;
    }
    function get() {
        const c = LS.get(week(), null);
        if (c) return Promise.resolve(c);
        if (!building) building = build().finally(() => { building = null; });
        return building;
    }
    const cached = () => LS.get(week(), null);
    return { get, cached };
})();

// =====================================================================
// Blend
// =====================================================================
const Blend = (() => {
    const key = (code) => 'dc_blend_' + code + '_' + Stats.day();
    const LIST = 'dc_blends';
    const recent = () => LS.get(LIST, []);
    const toTrack = (x) => ({ id: x.id, youtube_id: x.id, name: x.name, artists: [{ name: x.artist || 'Unknown', id: '' }], album: { name: x.artist, images: [{ url: x.cover || `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg` }] },
        cover: x.cover || `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg`, cover_lg: x.cover ? x.cover.replace(/=w\d+-h\d+/, '=w544-h544') : `https://i.ytimg.com/vi/${x.id}/hqdefault.jpg`, duration_ms: (x.dur || 0) * 1000, kind: 'song', _n: 1 });

    function mix(mine, theirs) {
        const A = mine.songs.map(toTrack), B = (theirs.songs || []).map(toTrack);
        const bKeys = new Map(B.map((t) => [songKey(t), t])), bIds = new Set(B.map((t) => t.id));
        const both = A.filter((t) => bIds.has(t.id) || bKeys.has(songKey(t)));
        const bothKeys = new Set(both.map(songKey));
        const onlyA = A.filter((t) => !bothKeys.has(songKey(t))), onlyB = B.filter((t) => !bothKeys.has(songKey(t)));
        const tracks = both.map((t) => ({ ...t, _by: 'both' }));
        for (let i = 0; tracks.length < 50 && (i < onlyA.length || i < onlyB.length); i++) {
            if (onlyA[i]) tracks.push({ ...onlyA[i], _by: 'me' });
            if (onlyB[i] && tracks.length < 50) tracks.push({ ...onlyB[i], _by: 'them' });
        }
        // how close your tastes are
        const aa = new Set(mine.artists.map((x) => x.toLowerCase())), ba = new Set((theirs.artists || []).map((x) => x.toLowerCase()));
        const sharedArtists = [...aa].filter((x) => ba.has(x));
        const j = sharedArtists.length / Math.max(1, (aa.size + ba.size) / 2);
        const s = both.length / Math.max(1, (A.length + B.length) / 2);
        const pct = Math.max(5, Math.min(99, Math.round(20 + 80 * Math.min(1, j * 1.5 + s * 3))));
        const shared = mine.artists.filter((x) => ba.has(x.toLowerCase())).slice(0, 3);
        return { tracks, pct, both: both.length, shared };
    }

    async function make(code, fresh) {
        const c = !fresh && LS.get(key(code), null);
        if (c) return c;
        const r = await Friends.taste(code);
        const mine = Friends.myTaste();
        if (!mine.songs.length) throw new Error('Play a few songs first, then make a Blend');
        if (!r.taste || !r.taste.songs || !r.taste.songs.length) throw new Error(`${r.name} needs Darcam 3.0 and a few songs played before you can Blend`);
        const m = mix(mine, r.taste);
        const res = { code, name: r.name, pic: r.pic || '', ...m, made: Date.now() };
        Object.keys(localStorage).filter((x) => x.startsWith('dc_blend_' + code + '_') && x !== key(code)).forEach((x) => localStorage.removeItem(x));
        LS.set(key(code), res);
        LS.set(LIST, [{ code, name: r.name, pic: r.pic || '', pct: m.pct }, ...recent().filter((x) => x.code !== code)].slice(0, 8));
        return res;
    }
    const avatar = (pic, name, cls) => pic ? `<img class="${cls}" src="${esc(pic)}" alt="">` : `<span class="${cls} bl-init">${esc((name || '?').trim().charAt(0).toUpperCase())}</span>`;
    function cover(b, big) {
        const me = Friends.profile();
        return `<div class="mix-special blend ${big ? 'big' : ''}"><div class="bl-faces">${avatar(me.pic64, me.name, 'bl-face')}${avatar(b.pic, b.name, 'bl-face')}</div><small>BLEND</small><b>${esc(b.name)}</b></div>`;
    }
    function tile(b) {
        return `<a class="tile mix" href="#/blend/${esc(b.code)}"><div class="tile-art">${cover(b)}<span class="fab" data-blend-play="${esc(b.code)}">${ic('play')}</span></div><div class="tile-title">You + ${esc(b.name)}</div><div class="tile-sub">${b.pct ? b.pct + '% match' : 'Blend'}</div></a>`;
    }

    async function page(r) {
        const v = document.getElementById('view');
        document.getElementById('tbTitle').textContent = 'Blend';
        v.innerHTML = `<div class="page"><div class="hero sk"><div class="hero-inner"><div class="hero-art"></div><div class="hero-text"><div class="sk-line"></div></div></div></div>${UI.skeletonList(8)}</div>`;
        let b;
        try { b = await make(String(r.id || '').toUpperCase()); } catch (e) {
            v.innerHTML = `<div class="page"><h1 class="page-h">Blend</h1><div class="empty big">${ic('heart')}<p>${esc(e.message)}</p><a class="btn primary" href="#/friends">Back to Friends</a></div></div>`; hydrateIcons(v); return;
        }
        if (!location.hash.startsWith('#/blend/')) return;
        const src = { type: 'blend', id: 'blend' + b.code, name: 'You + ' + b.name };
        const counts = { me: b.tracks.filter((t) => t._by === 'me').length, them: b.tracks.filter((t) => t._by === 'them').length };
        document.getElementById('tbTitle').textContent = 'You + ' + b.name;
        v.innerHTML = `<div class="page">
            <header class="hero"><div class="hero-inner"><div class="hero-art">${cover(b, true)}</div>
                <div class="hero-text"><span class="hero-type">Blend</span><h1 class="hero-title">You + ${esc(b.name)}</h1>
                <p class="hero-desc"><b class="bl-pct">${b.pct}% taste match</b>${b.shared.length ? ' · You both play ' + esc(b.shared.join(', ')) : ''}</p>
                <div class="hero-meta">${b.tracks.length} songs · ${b.both} you both love · ${counts.me} from you · ${counts.them} from ${esc(b.name)} · New every day</div></div></div></header>
            <div class="actions">
                <button class="fab xl" data-bact="play">${ic('play')}</button>
                <button class="icon-btn lg" data-bact="shuffle" title="Shuffle">${ic('shuffle')}</button>
                <button class="btn ghost" data-bact="save">${ic('plus')}<span>Save to Library</span></button>
                <button class="icon-btn lg" data-bact="refresh" title="Refresh" aria-label="Refresh">${ic('sync')}</button>
            </div>
            ${UI.trackList(b.tracks, src)}
        </div>`;
        hydrateIcons(v);
        v.querySelector('.actions').addEventListener('click', async (e) => {
            const x = e.target.closest('[data-bact]'); if (!x) return;
            const a = x.dataset.bact;
            if (a === 'play') Player.playList(b.tracks, 0, src);
            if (a === 'shuffle') Player.playList(shuffleArr(b.tracks.slice()), 0, src);
            if (a === 'save') { Store.importPlaylist({ name: 'You + ' + b.name + ' · Blend', description: b.pct + '% taste match', tracks: b.tracks }); UI.toast('Saved to Library', 'success'); }
            if (a === 'refresh') { try { await make(b.code, true); page(r); } catch (err) { UI.toast(err.message, 'error'); } }
        });
    }
    document.addEventListener('click', (e) => {
        const p = e.target.closest('[data-blend-play]'); if (!p) return;
        e.preventDefault(); e.stopPropagation();
        make(p.dataset.blendPlay).then((b) => Player.playList(b.tracks, 0, { type: 'blend', id: 'blend' + b.code, name: 'You + ' + b.name })).catch((err) => UI.toast(err.message, 'error'));
    }, true);
    if (typeof Pages !== 'undefined' && Pages.addRoute) Pages.addRoute('blend', page);
    return { make, recent, tile, cover };
})();

// =====================================================================
// Song mixes by genre: finds the genres you play (Pop Melayu, Indonesia, Indie, K-Pop…)
// and makes a shuffled mix of songs like yours for each one. New songs every day.
// =====================================================================
const GenreMix = (() => {
    const wk = () => { const d = new Date(); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return Stats.day(d); };
    const norm = (s) => String(s || '').toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').trim();
    const genres = () => (typeof Pages !== 'undefined' && Pages.GENRES) || [];
    let poolBuild = null;
    // the singers each genre is made of, from YouTube Music (once a week)
    async function pools() {
        const c = LS.get('dc_gpool', null);
        if (c && c.w === wk()) return c.p;
        if (poolBuild) return poolBuild;
        poolBuild = (async () => {
            const p = {};
            for (const [k, , , songQ] of genres()) {
                const names = new Set();
                try {
                    const songs = await Catalog.searchSongs(songQ);
                    songs.slice(0, 20).forEach((t) => names.add(norm(firstArtist(t))));
                    for (const s of songs.slice(0, 2)) { try { (await Catalog.radio(s)).forEach((t) => names.add(norm(firstArtist(t)))); } catch (e) {} }
                } catch (e) {}
                names.delete(''); names.delete('unknown');
                if (names.size) p[k] = [...names].slice(0, 120);
            }
            if (Object.keys(p).length) LS.set('dc_gpool', { w: wk(), p });
            return p;
        })().finally(() => { poolBuild = null; });
        return poolBuild;
    }
    // what you play, with how much
    function taste() {
        const d = new Date(); d.setDate(d.getDate() - 90);
        const r = Stats.range(Stats.day(d), Stats.day());
        const artists = {}, songs = r.topSongs.slice(0, 80).map((s) => ({ t: Stats.toTrack(s), w: s.n + 1 }));
        r.topArtists.forEach((a) => (artists[norm(a.name)] = (artists[norm(a.name)] || 0) + a.s / 60 + 1));
        Store.liked().map(Catalog.normalize).filter((t) => !t.pending).forEach((t) => { artists[norm(firstArtist(t))] = (artists[norm(firstArtist(t))] || 0) + 3; songs.push({ t, w: 3 }); });
        return { artists, songs };
    }
    const script = (s) => /[가-힯]/.test(s) ? 'kpop' : /[぀-ヿ]/.test(s) ? 'jpop' : '';
    // your genres, best first
    async function mine() {
        const p = await pools(), tst = taste(), score = {};
        Object.entries(p).forEach(([k, names]) => { names.forEach((n) => { if (tst.artists[n]) score[k] = (score[k] || 0) + tst.artists[n]; }); });
        tst.songs.forEach(({ t, w }) => { const g = script(T.title(t) + ' ' + T.artist(t)); if (g) score[g] = (score[g] || 0) + w * 2; });
        return Object.entries(score).filter(([, s]) => s >= 3).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k);
    }
    const dayKey = () => 'dc_gmix_' + Stats.day();
    let building = null;
    async function build() {
        const keys = await mine();
        if (!keys.length) return [];
        const p = await pools(), tst = taste(), out = [], used = [];
        for (const k of keys) {
            const g = genres().find((x) => x[0] === k); if (!g) continue;
            const pool = new Set(p[k] || []);
            const inG = (t) => pool.has(norm(firstArtist(t))) || script(T.title(t) + ' ' + T.artist(t)) === k;
            const own = tst.songs.filter(({ t }) => inG(t)).map(({ t }) => t);
            // skip a genre that is mostly the same songs as one you already got (e.g. Indonesia and Indie)
            const ownKeys = new Set(own.map(songKey));
            if (used.some((u) => [...ownKeys].filter((x) => u.has(x)).length > 0.6 * Math.min(u.size, ownKeys.size))) continue;
            used.push(ownKeys);
            const seen = new Set(), list = [];
            const add = (t, cap) => { const key = songKey(t); if (t.pending || seen.has(key) || list.length >= cap) return; seen.add(key); list.push(slimTrack(t)); };
            shuffleArr(own.slice()).slice(0, 8).forEach((t) => add(t, 40));                      // a few of yours
            for (const s of shuffleArr(own.slice()).slice(0, 3)) { try { (await Catalog.radio(s)).filter(inG).forEach((t) => add(t, 40)); } catch (e) {} }
            if (list.length < 25) { try { (await Catalog.searchSongs(g[3])).forEach((t) => add(t, 40)); } catch (e) {} }
            if (list.length < 10) continue;
            const tracks = shuffleArr(list);
            const names = [...new Set(tracks.map(firstArtist).filter((x) => x && x !== 'Unknown'))];
            out.push({ k, name: g[1] + ' Mix', c1: g[4], c2: g[5], sub: names.slice(0, 3).join(', ') + (names.length > 3 ? ' and more' : ''), tracks });
        }
        if (out.length) {
            Object.keys(localStorage).filter((x) => x.startsWith('dc_gmix_') && x !== dayKey()).forEach((x) => localStorage.removeItem(x));
            LS.set(dayKey(), out);
        }
        return out;
    }
    function get() {
        const c = LS.get(dayKey(), null);
        if (c && c.length) return Promise.resolve(c);
        if (!building) building = build().finally(() => { building = null; });
        return building;
    }
    const cached = () => LS.get(dayKey(), null);
    const cover = (m, big) => `<div class="mix-special gmix ${big ? 'big' : ''}" style="background:linear-gradient(150deg, ${m.c1}, ${m.c2})"><small>SONG MIX</small><b>${esc(m.name.replace(/ Mix$/, ''))}<br>Mix</b></div>`;
    const tile = (m) => `<a class="tile mix" href="#/gmix/${esc(m.k)}"><div class="tile-art">${cover(m)}<span class="fab" data-gmix-play="${esc(m.k)}">${ic('play')}</span></div><div class="tile-title">${esc(m.name)}</div><div class="tile-sub">${esc(m.sub)}</div></a>`;
    const play = (m) => Player.playList(shuffleArr(m.tracks.slice()), 0, { type: 'mix', id: 'gmix-' + m.k, name: m.name });

    async function page(r) {
        const v = document.getElementById('view');
        document.getElementById('tbTitle').textContent = 'Song mix';
        v.innerHTML = `<div class="page"><div class="hero sk"><div class="hero-inner"><div class="hero-art"></div><div class="hero-text"><div class="sk-line"></div></div></div></div>${UI.skeletonList(8)}</div>`;
        const ms = await get().catch(() => []);
        if (!location.hash.startsWith('#/gmix/')) return;
        const m = (ms || []).find((x) => x.k === r.id);
        if (!m) { v.innerHTML = `<div class="page"><div class="empty big">${ic('music')}<p>Play a few more songs, and your song mixes will show up on Home.</p><a class="btn primary" href="#/search">${ic('search')}<span>Search songs</span></a></div></div>`; hydrateIcons(v); return; }
        const src = { type: 'mix', id: 'gmix-' + m.k, name: m.name };
        document.getElementById('tbTitle').textContent = m.name;
        v.innerHTML = `<div class="page">
            <header class="hero"><div class="hero-inner"><div class="hero-art">${cover(m, true)}</div>
                <div class="hero-text"><span class="hero-type">Song mix</span><h1 class="hero-title">${esc(m.name)}</h1>
                <p class="hero-desc">${esc(m.sub)}. Songs like the ones you play, in random order. New every day.</p>
                <div class="hero-meta">${m.tracks.length} songs</div></div></div></header>
            <div class="actions">
                <button class="fab xl" data-gact="play" title="Play in random order">${ic('shuffle')}</button>
                <button class="btn ghost" data-gact="save">${ic('plus')}<span>Save to Library</span></button>
            </div>
            ${UI.trackList(m.tracks, src)}
        </div>`;
        hydrateIcons(v);
        v.querySelector('.actions').addEventListener('click', (e) => {
            const x = e.target.closest('[data-gact]'); if (!x) return;
            if (x.dataset.gact === 'play') play(m);
            if (x.dataset.gact === 'save') { Store.importPlaylist({ name: m.name + ' · ' + new Date().toLocaleDateString(), description: m.sub, tracks: m.tracks }); UI.toast('Saved to Library', 'success'); }
        });
    }
    document.addEventListener('click', (e) => {
        const p = e.target.closest('[data-gmix-play]'); if (!p) return;
        e.preventDefault(); e.stopPropagation();
        get().then((ms) => { const m = (ms || []).find((x) => x.k === p.dataset.gmixPlay); if (m) play(m); });
    }, true);
    if (typeof Pages !== 'undefined' && Pages.addRoute) Pages.addRoute('gmix', page);
    return { get, cached, tile, mine };
})();
