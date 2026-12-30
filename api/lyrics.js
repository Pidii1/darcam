// Lyrics proxy (Vercel version of lyrics_proxy.php): passes requests to lrclib.net
const { cors, sendJson, fetchTimeout } = require('./_util');

module.exports = async (req, res) => {
    cors(res, 'GET');
    if (req.method === 'OPTIONS') return sendJson(res, 200, {});
    const u = new URL(req.url, 'http://x');
    // other lyric sites that don't allow browsers to ask them directly
    const via = u.searchParams.get('via');
    if (via) {
        const HOSTS = { kugou: 'https://lyrics.kugou.com/', betterlyrics: 'https://api.betterlyrics.org/' };
        const path = u.searchParams.get('path') || '';
        if (!HOSTS[via] || !/^(search|download|getLyrics)$/.test(path)) return sendJson(res, 400, { error: 'Invalid source' });
        u.searchParams.delete('via'); u.searchParams.delete('path');
        try {
            const r = await fetchTimeout(HOSTS[via] + path + '?' + u.searchParams.toString(), { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 Darcam' } }, 15000);
            const text = await r.text();
            res.setHeader('Cache-Control', 'public, s-maxage=86400');
            return sendJson(res, r.ok ? 200 : r.status === 404 || r.status === 401 ? 404 : 502, r.ok ? text : { error: 'HTTP ' + r.status });
        } catch (e) { return sendJson(res, 502, { error: String(e && e.message || e) }); }
    }
    const endpoint = u.searchParams.get('endpoint');
    if (!['search', 'get'].includes(endpoint)) return sendJson(res, 400, { error: 'Invalid endpoint' });
    u.searchParams.delete('endpoint');
    const qs = u.searchParams.toString();
    try {
        const r = await fetchTimeout('https://lrclib.net/api/' + endpoint + (qs ? '?' + qs : ''), { headers: { Accept: 'application/json', 'User-Agent': 'Darcam/1.0 (lyrics proxy)' } }, 15000);
        const text = await r.text();
        if (r.status < 200 || r.status >= 300) return sendJson(res, 502, { error: 'Proxy failed', details: 'HTTP ' + r.status });
        res.setHeader('Cache-Control', 'public, s-maxage=86400');
        return sendJson(res, 200, text);
    } catch (e) {
        return sendJson(res, 502, { error: 'Proxy failed', details: String(e && e.message || e) });
    }
};
