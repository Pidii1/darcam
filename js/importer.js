/* Darcam — import playlists from Spotify, YouTube Music / YouTube, or a pasted song list.
   Songs come in as "title + artist" and are matched to a playable version the first time they play. */
'use strict';

const Importer = (() => {
    const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

    function pendingTrack(title, artist, durMs, cover) {
        title = (title || '').trim(); artist = (artist || '').replace(/ /g, ' ').trim();
        return {
            id: 'imp_' + hash(title.toLowerCase() + '|' + artist.toLowerCase()), pending: true,
            name: title, artists: [{ name: artist || 'Unknown', id: '' }],
            album: { name: artist, images: [{ url: cover || '' }] },
            cover: cover || '', cover_lg: cover || '', duration_ms: durMs || 0, kind: 'song', channelId: '', _n: 1,
        };
    }

    async function fetchText(url) {
        if (window.darcamNative && window.darcamNative.fetchText) return window.darcamNative.fetchText(url);
        const isCap = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
        let r;
        if (isCap) {
            try { r = await fetch(url, { credentials: 'omit' }); } catch (e) { throw new Error('This playlist couldn’t be opened. Check your connection.'); }
        } else {
            // web: same-server relay
            const m = url.match(/embed\/((?:playlist|album)\/[A-Za-z0-9]+)/);
            const short = /^https:\/\/(spotify\.link|spoti\.fi)\//i.test(url);
            try { r = await fetch('yt.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(short ? { spotifyLink: url } : { spotify: m ? m[1] : '' }) }); }
            catch (e) { throw new Error('This playlist couldn’t be opened. Check your connection.'); }
            if (r.status === 404) throw new Error('yt.php is missing on this server');
        }
        if (!r.ok) throw new Error('This playlist couldn’t be opened. Make sure it is public.');
        return r.text();
    }

    function detect(link) {
        let s = (link || '').trim();
        const u = s.match(/https?:\/\/\S+/); if (u) s = u[0];            // a link pasted with some text around it
        if (/^https?:\/\/(spotify\.link|spoti\.fi)\/[\w-]+/i.test(s)) return { kind: 'spotify-short', url: s.replace(/^http:/, 'https:').split(/[?#\s]/)[0] };
        let b = s.match(/music\.youtube\.com\/browse\/VL([\w-]+)/i);    // YouTube Music desktop playlist page
        if (b) return { kind: 'youtube', id: b[1] };
        let m = s.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(?:embed\/)?(playlist|album)\/([A-Za-z0-9]+)/i) || s.match(/^spotify:(playlist|album):([A-Za-z0-9]+)/i);
        if (m) return { kind: 'spotify', type: m[1].toLowerCase(), id: m[2] };
        m = s.match(/[?&]list=([\w-]+)/);
        if (m && /youtu/i.test(s)) {
            if (/^(LM|LL|WL)$/.test(m[1])) return { kind: 'private' };
            return { kind: 'youtube', id: m[1] };
        }
        if (/open\.spotify\.com\/(?:intl-[a-z]+\/)?(track|artist|show|episode)\//i.test(s)) return { kind: 'spotify-other' };
        if (/open\.spotify\.com\/collection\/tracks/i.test(s)) return { kind: 'private' };
        return null;
    }
    // spotify.link/… short links open a page that points to the real playlist
    async function resolveShort(url) {
        const isCap = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
        let html = '';
        if (window.darcamNative && window.darcamNative.fetchText) html = await window.darcamNative.fetchText(url);
        else if (isCap) { const r = await fetch(url, { credentials: 'omit' }); html = (r.url || '') + ' ' + await r.text(); }
        else return null;   // the web relay resolves it on the server
        const m = html.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(playlist|album)\/([A-Za-z0-9]{10,40})/);
        return m ? { type: m[1], id: m[2] } : null;
    }

    async function fromSpotify(type, id, shortUrl) {
        let html;
        try { html = await fetchText(shortUrl || `https://open.spotify.com/embed/${type}/${id}`); }
        catch (e) { throw e; }
        const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
        if (!m) throw new Error('Couldn’t read this Spotify link. Make sure the playlist is public.');
        let ent;
        try { ent = JSON.parse(m[1]).props.pageProps.state.data.entity; } catch (e) { ent = null; }
        if (!ent || !Array.isArray(ent.trackList) || !ent.trackList.length) throw new Error('This Spotify playlist is empty or private.');
        const cover = (ent.coverArt && ent.coverArt.sources && ent.coverArt.sources[0] && ent.coverArt.sources[0].url) || '';
        const albumArtist = type === 'album' ? (ent.subtitle || '') : '';
        const tracks = ent.trackList.map((t) => pendingTrack(t.title, t.subtitle || albumArtist, t.duration, cover));
        return { name: ent.name || ent.title || 'Spotify playlist', description: 'Imported from Spotify', cover, tracks };
    }

    async function fromYouTube(id) {
        const d = await Catalog.playlist(id, { max: 200 });
        if (!d.tracks.length) throw new Error('This playlist is empty or private.');
        return { name: d.info.name || 'Imported playlist', description: 'Imported from YouTube Music', cover: d.info.image_lg || d.info.image || null, tracks: d.tracks };
    }

    // "Artist - Title" per line (also "1. Title — Artist" style lists)
    function fromText(text, name) {
        const tracks = [];
        (text || '').split(/\r?\n/).forEach((line) => {
            let l = line.replace(/^\s*(\d+[.)]\s*|[-•*]\s+)/, '').trim();
            if (!l) return;
            const parts = l.split(/\s+[-–—|]\s+/);
            if (parts.length >= 2) tracks.push(pendingTrack(parts.slice(1).join(' - '), parts[0]));
            else tracks.push(pendingTrack(l, ''));
        });
        if (!tracks.length) throw new Error('Paste at least one song.');
        return { name: name || 'Imported playlist', description: 'Imported song list', cover: null, tracks: tracks.slice(0, 300) };
    }

    // ---- files: CSV (Exportify, TuneMyMusic, Soundiiz…) and M3U / M3U8 ----
    function csvRows(text) {
        const rows = []; let row = [], cell = '', q = false;
        const sep = (() => { const first = text.split(/\r?\n/, 1)[0] || ''; const c = (first.match(/,/g) || []).length, sc = (first.match(/;/g) || []).length, tb = (first.match(/\t/g) || []).length; return tb > c && tb > sc ? '\t' : sc > c ? ';' : ','; })();
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
            if (ch === '"') q = true; else if (ch === sep) { row.push(cell); cell = ''; }
            else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((c) => c.trim())) rows.push(row); row = []; }
            else cell += ch;
        }
        row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
        return rows;
    }
    function fromCSV(text, name) {
        const rows = csvRows(text.replace(/^\uFEFF/, ''));
        if (rows.length < 2) throw new Error('This CSV file has no songs.');
        const head = rows[0].map((h) => h.trim().toLowerCase());
        const col = (...keys) => { for (const k of keys) { const i = head.findIndex((h) => h === k); if (i >= 0) return i; } for (const k of keys) { const i = head.findIndex((h) => h.includes(k)); if (i >= 0) return i; } return -1; };
        const ti = col('track name', 'title', 'song name', 'song', 'name', 'track');
        const ai = col('artist name(s)', 'artist names', 'artist name', 'artists', 'artist');
        const di = col('duration (ms)', 'track duration (ms)', 'duration_ms', 'duration');
        const ci = col('album image url', 'image', 'cover');
        if (ti < 0) throw new Error('Couldn’t find a song title column in this CSV file.');
        const tracks = rows.slice(1).map((r) => {
            const title = (r[ti] || '').trim(); if (!title) return null;
            const artist = ai >= 0 ? (r[ai] || '').split(/\s*[;|]\s*|\\,/).filter(Boolean).join(', ') : '';
            let d = di >= 0 ? (r[di] || '').trim() : ''; let ms = 0;
            if (/^\d+$/.test(d)) ms = +d > 36000 ? +d : +d * 1000; else if (/^\d+:\d{2}(:\d{2})?$/.test(d)) ms = d.split(':').reduce((a, v) => a * 60 + +v, 0) * 1000;
            return pendingTrack(title, artist, ms, ci >= 0 && /^https:/.test(r[ci] || '') ? r[ci] : '');
        }).filter(Boolean);
        if (!tracks.length) throw new Error('This CSV file has no songs.');
        return { name: name || 'Imported playlist', description: 'Imported from a CSV file', cover: null, tracks: tracks.slice(0, 1000) };
    }
    function fromM3U(text, name) {
        const tracks = []; let info = null, plName = '';
        text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw) => {
            const l = raw.trim(); if (!l) return;
            if (/^#PLAYLIST:/i.test(l)) { plName = l.slice(10).trim(); return; }
            const m = l.match(/^#EXTINF:\s*(-?\d+)[^,]*,(.*)$/i);
            if (m) { info = { sec: +m[1], text: m[2].trim() }; return; }
            if (l.startsWith('#')) return;
            // the song line: a path or a link; use the #EXTINF text, else the file name
            let label = info && info.text;
            if (!label) { label = decodeURIComponent(l.split(/[\\/]/).pop() || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/^\d+[\s._-]+/, '').replace(/_/g, ' '); }
            const parts = label.split(/\s+[-–—]\s+/);
            tracks.push(parts.length >= 2 ? pendingTrack(parts.slice(1).join(' - '), parts[0], info && info.sec > 0 ? info.sec * 1000 : 0) : pendingTrack(label, '', info && info.sec > 0 ? info.sec * 1000 : 0));
            info = null;
        });
        if (!tracks.length) throw new Error('This M3U file has no songs.');
        return { name: plName || name || 'Imported playlist', description: 'Imported from an M3U file', cover: null, tracks: tracks.slice(0, 1000) };
    }
    function fromFile(text, fileName) {
        const name = (fileName || '').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim();
        if (/\.m3u8?$/i.test(fileName) || /^#EXTM3U/i.test(text.trim())) return fromM3U(text, name);
        if (/\.(csv|tsv)$/i.test(fileName) || /^[^\n]*(track name|artist|title)[^\n]*[,;\t]/i.test(text)) return fromCSV(text, name);
        return fromText(text, name);
    }

    async function run(input) {
        if (input.file) return fromFile(input.file.text, input.file.name);
        if (input.text) return fromText(input.text, input.name);
        const d = detect(input.link);
        if (!d) throw new Error('Paste a Spotify or YouTube Music playlist link.');
        if (d.kind === 'private') throw new Error('Liked songs can’t be read from outside the app. Copy them into a public playlist first, then share that link.');
        if (d.kind === 'spotify-other') throw new Error('That’s a song or artist link. Share a playlist or an album instead.');
        if (d.kind === 'spotify-short') {
            const real = await resolveShort(d.url).catch(() => null);
            if (real) return fromSpotify(real.type, real.id);
            if (Site.onWeb()) return fromSpotify('', '', d.url);
            throw new Error('Couldn’t open this Spotify link. Open it in Spotify, tap Share → Copy link, and try again.');
        }
        return d.kind === 'spotify' ? fromSpotify(d.type, d.id) : fromYouTube(d.id);
    }

    function openModal() {
        UI.modal(`<h3>Import playlist</h3>
            <div class="imp-tabs" role="tablist"><button class="on" data-imp="link">From a link</button><button data-imp="text">Paste songs</button><button data-imp="file">From a file</button></div>
            <form data-f>
                <div class="imp-pane" data-pane="link">
                    <input class="field" name="link" placeholder="Spotify or YouTube Music playlist link" autocomplete="off">
                    <p class="imp-hint">Works with public playlists and albums from <b>Spotify</b>, <b>YouTube Music</b> and <b>YouTube</b>. Open the playlist, tap <b>Share → Copy link</b>, and paste it here. Spotify links show up to 100 songs; for longer playlists, paste the song list instead.</p>
                </div>
                <div class="imp-pane" data-pane="text" hidden>
                    <input class="field" name="name" placeholder="Playlist name" maxlength="60" autocomplete="off">
                    <textarea class="field" name="text" rows="7" placeholder="One song per line, e.g.&#10;Ungu - Cinta Dalam Hati&#10;Hindia - Evaluasi"></textarea>
                </div>
                <div class="imp-pane" data-pane="file" hidden>
                    <label class="imp-file"><input type="file" name="file" accept=".csv,.tsv,.m3u,.m3u8,.txt,text/csv,audio/x-mpegurl,audio/mpegurl,text/plain"><span class="imp-file-btn">${ic('download')}<b>Choose a file</b></span><span class="imp-file-name">CSV, M3U, M3U8 or TXT</span></label>
                    <p class="imp-hint"><b>CSV</b> files from Exportify, TuneMyMusic or Soundiiz, and <b>M3U / M3U8</b> playlists from apps like VLC, Winamp, Musicolet or Poweramp. Darcam finds each song on YouTube Music the first time it plays.</p>
                </div>
                <div class="imp-status" hidden></div>
                <div class="modal-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Import</button></div>
            </form>`, (m, close) => {
            let mode = 'link';
            m.querySelectorAll('[data-imp]').forEach((b) => b.onclick = () => {
                mode = b.dataset.imp;
                m.querySelectorAll('[data-imp]').forEach((x) => x.classList.toggle('on', x === b));
                m.querySelectorAll('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== mode));
            });
            const fin = m.querySelector('input[name=file]');
            fin.onchange = () => { const f = fin.files[0]; m.querySelector('.imp-file-name').textContent = f ? f.name : 'CSV, M3U, M3U8 or TXT'; };
            const status = m.querySelector('.imp-status');
            const btn = m.querySelector('button[type=submit]');
            m.querySelector('[data-f]').onsubmit = async (e) => {
                e.preventDefault();
                const f = e.target.elements;
                status.hidden = false; status.className = 'imp-status'; status.textContent = 'Reading playlist…';
                btn.disabled = true;
                try {
                    let input;
                    if (mode === 'file') { const file = fin.files[0]; if (!file) throw new Error('Choose a file first.'); if (file.size > 5e6) throw new Error('This file is too big (over 5 MB).'); input = { file: { name: file.name, text: await file.text() } }; }
                    else input = mode === 'link' ? { link: f.link.value } : { text: f.text.value, name: f.name.value.trim() };
                    const d = await run(input);
                    const p = Store.importPlaylist(d);
                    close();
                    UI.toast(`Imported ${d.tracks.length} songs`, 'success');
                    location.hash = '#/playlist/' + p.id;
                } catch (err) {
                    status.className = 'imp-status err'; status.textContent = err.message || 'Import failed';
                    btn.disabled = false;
                }
            };
        });
    }

    return { run, detect, openModal, fromText, fromCSV, fromM3U, fromFile };
})();
