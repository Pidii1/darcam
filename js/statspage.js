/* Darcam — Your stats: streak, listening time by day/week/month/year and most played.
   Everything is counted on this device (Stats in extras.js). */
'use strict';

const StatsPage = (() => {
    const MIN_SECS = 60;   // a day counts for the streak after one minute of music
    const pad = (n) => String(n).padStart(2, '0');
    const key = (d) => Stats.day(d);
    const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

    function streak() {
        const days = Stats.data.days;
        let d = new Date(), n = 0;
        const today = (days[key(d)] || {}).s || 0;
        if (today < MIN_SECS) d = addDays(d, -1);            // today not done yet: the streak is still alive
        while (((days[key(d)] || {}).s || 0) >= MIN_SECS) { n++; d = addDays(d, -1); }
        let best = 0, run = 0;
        Object.keys(days).sort().forEach((k, i, arr) => {
            const ok = (days[k].s || 0) >= MIN_SECS;
            const prev = i && arr[i - 1] === key(addDays(new Date(k + 'T12:00'), -1));
            run = ok ? (prev && run ? run + 1 : 1) : 0; best = Math.max(best, run);
        });
        return { n, best: Math.max(best, n), today: today >= MIN_SECS };
    }
    const fmt = (s) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h} h ${m} m` : `${m} m`; };

    function period(p, off) {
        const now = new Date();
        if (p === 'day') { const d = addDays(now, -off); return { from: key(d), to: key(d), label: off === 0 ? 'Today' : off === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }), bars: [] }; }
        if (p === 'week') {
            const start = addDays(now, -((now.getDay() + 6) % 7) - off * 7);
            const bars = [...Array(7)].map((_, i) => { const d = addDays(start, i); return { k: [key(d)], l: d.toLocaleDateString(undefined, { weekday: 'narrow' }) }; });
            return { from: key(start), to: key(addDays(start, 6)), label: off === 0 ? 'This week' : off === 1 ? 'Last week' : start.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' – ' + addDays(start, 6).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), bars };
        }
        if (p === 'month') {
            const m = new Date(now.getFullYear(), now.getMonth() - off, 1), last = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
            const bars = [...Array(last)].map((_, i) => ({ k: [`${m.getFullYear()}-${pad(m.getMonth() + 1)}-${pad(i + 1)}`], l: (i + 1) % 5 === 1 ? String(i + 1) : '' }));
            return { from: bars[0].k[0], to: bars[last - 1].k[0], label: m.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), bars };
        }
        if (p === 'year') {
            const y = now.getFullYear() - off;
            const bars = [...Array(12)].map((_, i) => { const ks = []; const last = new Date(y, i + 1, 0).getDate(); for (let d = 1; d <= last; d++) ks.push(`${y}-${pad(i + 1)}-${pad(d)}`); return { k: ks, l: new Date(y, i, 1).toLocaleDateString(undefined, { month: 'narrow' }) }; });
            return { from: `${y}-01-01`, to: `${y}-12-31`, label: String(y), bars };
        }
        return { from: '0000', to: '9999', label: 'All time', bars: [] };
    }

    let P = 'week', OFF = 0, WHAT = 'songs';
    function page() {
        const v = $('#view');
        const s = streak(), per = period(P, OFF), r = Stats.range(per.from, per.to);
        const days = Stats.data.days;
        const bars = per.bars.map((b) => ({ l: b.l, s: b.k.reduce((a, k) => a + ((days[k] || {}).s || 0), 0) }));
        const max = Math.max(60, ...bars.map((b) => b.s));
        const top = bars.reduce((a, b, i) => (b.s > (bars[a] || { s: -1 }).s ? i : a), -1);
        const activeDays = Object.keys(r.byDay).filter((k) => r.byDay[k] >= MIN_SECS).length;
        const wk = period('week', 0); const weekDots = wk.bars.map((b) => ((days[b.k[0]] || {}).s || 0) >= MIN_SECS);
        const list = WHAT === 'songs' ? r.topSongs.slice(0, 10).map(Stats.toTrack) : [];
        const src = { type: 'stats', name: 'Most played · ' + per.label };
        v.innerHTML = `<div class="page stp">
            <header class="page-head"><h1 class="page-h">Your stats</h1></header>
            <div class="chips">${[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['all', 'All time']].map(([k, n]) => `<button class="chip ${k === P ? 'on' : ''}" data-p="${k}">${n}</button>`).join('')}</div>
            <div class="stp-top">
                <div class="stp-streak ${s.n ? '' : 'zero'}">
                    <span class="stp-flame" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2.5c1.1 3.9 5.6 6.1 5.6 11.2a5.6 5.6 0 0 1-11.2 0c0-2.7 1.3-4.4 2.7-5.6.2 1.8 1 2.9 2.1 3.5-.4-3.4 0-6.6.8-9.1z"/></svg></span>
                    <b>${s.n}</b><span>day streak</span>
                    <small>${s.today ? 'Done for today · see you tomorrow' : s.n ? 'Play a song today to keep it' : 'Play a song for a minute to start one'}</small>
                    <small class="muted">Best: ${s.best} days</small>
                </div>
                <div class="stp-week glass-soft">
                    <small class="muted">${esc(per.label)}</small>
                    <b>${fmt(r.secs)}</b>
                    <small class="muted">${r.plays} plays · ${Object.keys(r.songs).length} songs · ${activeDays} active day${activeDays === 1 ? '' : 's'}</small>
                    <div class="stp-dots" aria-label="Days with music this week">${weekDots.map((on) => `<i class="${on ? 'on' : ''}"></i>`).join('')}</div>
                    <small class="muted">${weekDots.filter(Boolean).length} of 7 days this week</small>
                </div>
            </div>
            ${P !== 'day' && P !== 'all' ? `<section class="sec stp-card">
                <div class="sec-head"><h2>Listening time</h2><div class="stp-nav"><button class="icon-btn sm" data-off="1" aria-label="Earlier">${ic('chevronLeft')}</button><button class="icon-btn sm" data-off="-1" aria-label="Later" ${OFF === 0 ? 'disabled' : ''}>${ic('chevronRight')}</button></div></div>
                <div class="stp-bars ${bars.length > 12 ? 'dense' : ''}">${bars.map((b, i) => `<div class="stp-bar" title="${fmt(b.s)}"><div><i style="height:${Math.max(3, Math.round((b.s / max) * 100))}%" class="${i === top && b.s ? 'hi' : ''}"></i></div><span>${esc(b.l)}</span></div>`).join('')}</div>
            </section>` : P === 'day' ? `<div class="stp-nav row"><button class="btn ghost sm" data-off="1">${ic('chevronLeft')}<span>Day before</span></button>${OFF ? `<button class="btn ghost sm" data-off="-1"><span>Next day</span>${ic('chevronRight')}</button>` : ''}</div>` : ''}
            <section class="sec stp-card">
                <div class="sec-head"><h2>Most played</h2><div class="chips" style="margin:0">${[['songs', 'Songs'], ['artists', 'Artists']].map(([k, n]) => `<button class="chip sm ${k === WHAT ? 'on' : ''}" data-what="${k}">${n}</button>`).join('')}</div></div>
                ${WHAT === 'songs' ? (list.length ? UI.trackList(list, src, { rank: true }) : `<div class="empty">${ic('chart')}<p>Nothing yet for ${esc(per.label.toLowerCase())}</p></div>`)
                    : (r.topArtists.length ? `<div class="stp-artists">${r.topArtists.slice(0, 10).map((a, i) => `<a class="stp-artist" ${a.aid ? `href="#/artist/${encodeURIComponent(a.aid)}"` : `href="#/search?q=${encodeURIComponent(a.name)}"`}><span class="stp-rank">${i + 1}</span>${UI.art(a.c, 'stp-art')}<span class="stp-at"><b>${esc(a.name)}</b><small>${fmt(a.s)} · ${a.n} plays</small></span></a>`).join('')}</div>` : `<div class="empty">${ic('users')}<p>No artists yet</p></div>`)}
            </section>
            <p class="muted small">Counted on this device only.</p>
        </div>`;
        hydrateIcons(v);
        v.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => { P = b.dataset.p; OFF = 0; page(); }));
        v.querySelectorAll('[data-off]').forEach((b) => (b.onclick = () => { OFF = Math.max(0, OFF + +b.dataset.off); page(); }));
        v.querySelectorAll('[data-what]').forEach((b) => (b.onclick = () => { WHAT = b.dataset.what; page(); }));
    }
    if (typeof Pages !== 'undefined' && Pages.addRoute) Pages.addRoute('stats', () => { $('#tbTitle').textContent = 'Your stats'; page(); });
    return { streak, page };
})();
window.StatsPage = StatsPage;
