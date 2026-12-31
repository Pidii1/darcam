/* Darcam — Direct audio (like Auvalys).
   On the Windows and Android apps Darcam plays the song's audio stream itself instead of inside the
   YouTube player. The sound then goes through Darcam: equalizer, sound styles, loudness and speed
   work everywhere. If a stream can't be played, that song falls back to the YouTube player.
   HybridEngine looks like a YT.Player to player.js, so nothing else has to change. */
'use strict';

const Direct = (() => {
    const ele = () => window.darcamNative && window.darcamNative.ytStream ? window.darcamNative : null;
    const cap = () => (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp) || null;
    const available = () => !!(ele() || cap());
    const enabled = () => available() && (Store.settings.engine || 'direct') === 'direct';
    if (!window.YT) window.YT = {};
    if (!window.YT.PlayerState) window.YT.PlayerState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

    // ---------- Android: ask YouTube from the phone itself (native request, no browser limits) ----------
    const CLIENTS = [
        { name: 'IOS_PRODUCER', version: '0.147.945', ua: 'com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)', extra: { deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82' } },
        { name: 'ANDROID_VR', version: '1.60.19', ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip', extra: { androidSdkVersion: 32, deviceMake: 'Oculus', deviceModel: 'Quest 3', osName: 'Android', osVersion: '12L' } },
        { name: 'IOS', version: '20.10.4', ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)', extra: { deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82' } },
    ];
    const cache = new Map();
    let good = 0;
    const pick = (f, kind) => {
        const l = f.filter((x) => x.url && (x.mimeType || '').startsWith(kind + '/'));
        if (kind === 'audio') return l.sort((a, b) => ((/opus/.test(b.mimeType) ? 1e7 : 0) + (b.bitrate || 0)) - ((/opus/.test(a.mimeType) ? 1e7 : 0) + (a.bitrate || 0)))[0];
        const ok = l.filter((x) => /avc1/.test(x.mimeType) && (x.height || 0) <= 720);
        return (ok.length ? ok : l).sort((a, b) => (b.height || 0) - (a.height || 0))[0];
    };
    async function capResolve(id) {
        const c0 = cache.get(id); if (c0 && c0.exp > Date.now()) return c0;
        let last;
        for (let k = 0; k < CLIENTS.length; k++) {
            const i = (good + k) % CLIENTS.length, c = CLIENTS[i];
            try {
                const r = await cap().request({ url: 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false', method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': c.ua }, data: { context: { client: { clientName: c.name, clientVersion: c.version, hl: 'en', gl: 'MY', ...c.extra } }, videoId: id, contentCheckOk: true, racyCheckOk: true }, connectTimeout: 12000, readTimeout: 12000 });
                const j = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
                if (!j || (j.playabilityStatus || {}).status !== 'OK') throw new Error(((j || {}).playabilityStatus || {}).reason || 'Not playable');
                const f = (j.streamingData || {}).adaptiveFormats || [];
                const a = pick(f, 'audio'); if (!a) throw new Error('No audio');
                const v = pick(f, 'video');
                const exp = +((a.url.match(/[?&]expire=(\d+)/) || [])[1] || 0) * 1000 || Date.now() + 3 * 3600e3;
                const d = { id, client: c.name, exp: exp - 10 * 60e3, loudness: ((j.playerConfig || {}).audioConfig || {}).loudnessDb || 0, audioUrl: a.url, videoUrl: v ? v.url : '', video: v ? v.height : 0 };
                good = i; cache.set(id, d); if (cache.size > 200) cache.delete(cache.keys().next().value);
                return d;
            } catch (e) { last = e; }
        }
        throw last || new Error('No stream');
    }
    // the phone's own web server passes the stream through, so it counts as Darcam's (needed for the effects)
    const viaPhone = (u) => location.origin + '/_capacitor_http_interceptor_?u=' + encodeURIComponent(u);

    async function resolve(id) {
        if (ele()) {
            const d = await ele().ytStream(id);
            const base = ele().directBase;
            return { ...d, src: `${base}?id=${id}&k=a`, vsrc: d.video ? `${base}?id=${id}&k=v` : '', rawSrc: '', fx: true };
        }
        const d = await capResolve(id);
        return { ...d, src: viaPhone(d.audioUrl), vsrc: d.videoUrl ? viaPhone(d.videoUrl) : '', rawSrc: d.audioUrl, rawV: d.videoUrl, fx: true };
    }

    // ---------- sound effects on Darcam's own audio ----------
    const F = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    let AC = null, psReady = null;
    // a small pitch shifter (two crossfading read heads on a delay line): changes the pitch, not the speed
    const PS_CODE = `class DcPitch extends AudioWorkletProcessor {
        static get parameterDescriptors() { return [{ name: 'ratio', defaultValue: 1, minValue: 0.25, maxValue: 4 }]; }
        constructor() { super(); this.N = 1 << 15; this.buf = [new Float32Array(this.N), new Float32Array(this.N)]; this.w = 0; this.ph = 0; this.W = Math.round(sampleRate * 0.06); }
        read(b, pos) { const N = this.N; pos = (pos % N + N) % N; const i = pos | 0, f = pos - i; return b[i] + (b[(i + 1) % N] - b[i]) * f; }
        process(ins, outs, prm) {
            const inp = ins[0], out = outs[0]; if (!out || !out.length) return true;
            const r = prm.ratio[0], W = this.W, N = this.N, n = out[0].length;
            for (let k = 0; k < n; k++) {
                for (let c = 0; c < out.length; c++) { const x = inp && inp[c] ? inp[c][k] : (inp && inp[0] ? inp[0][k] : 0); this.buf[c % 2][this.w] = x; }
                if (Math.abs(r - 1) < 1e-3) { for (let c = 0; c < out.length; c++) out[c][k] = this.buf[c % 2][this.w]; }
                else {
                    const p1 = this.ph, p2 = (this.ph + 0.5) % 1, g1 = Math.sin(Math.PI * p1), g2 = Math.sin(Math.PI * p2);
                    for (let c = 0; c < out.length; c++) { const b = this.buf[c % 2]; out[c][k] = this.read(b, this.w - p1 * W - 2) * g1 + this.read(b, this.w - p2 * W - 2) * g2; }
                    this.ph += (1 - r) / W; this.ph -= Math.floor(this.ph);
                }
                this.w = (this.w + 1) % N;
            }
            return true;
        }
    }
    registerProcessor('dc-pitch', DcPitch);`;
    function ensurePitch(ctx) {
        if (psReady) return psReady;
        if (!ctx.audioWorklet) return (psReady = Promise.resolve(false));
        const url = URL.createObjectURL(new Blob([PS_CODE], { type: 'application/javascript' }));
        return (psReady = ctx.audioWorklet.addModule(url).then(() => true).catch(() => false));
    }
    function setPitch(g, ratio) {
        ratio = Math.max(0.25, Math.min(4, ratio || 1));
        if (Math.abs(ratio - 1) < 1e-3 && !g.ps) return;
        ensurePitch(g.ctx).then((ok) => {
            if (!ok) return;
            if (!g.ps) { g.ps = new AudioWorkletNode(g.ctx, 'dc-pitch', { outputChannelCount: [2] }); g.src.disconnect(); g.src.connect(g.ps); g.ps.connect(g.hp); }
            try { g.ps.parameters.get('ratio').setTargetAtTime(ratio, g.ctx.currentTime, 0.05); } catch (e) { g.ps.parameters.get('ratio').value = ratio; }
        });
    }
    const canPitch = () => !!(window.AudioWorkletNode && (window.AudioContext || window.webkitAudioContext));
    // the speaker or headphones to play on ('' = whatever Windows / the phone uses)
    async function setSink(id) {
        const tries = [];
        if (AC && AC.setSinkId) tries.push(AC.setSinkId(id || '').catch(() => {}));
        engines.forEach((e) => { if (!e.a.__g && e.a.setSinkId) tries.push(e.a.setSinkId(id || '').catch(() => {})); });
        await Promise.all(tries);
    }
    function graph(el) {
        if (el.__g) return el.__g;
        AC = AC || new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
        const ctx = AC, src = ctx.createMediaElementSource(el);
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 10;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 22000;
        const eq = F.map((f, i) => { const b = ctx.createBiquadFilter(); b.type = i === 0 ? 'lowshelf' : i === F.length - 1 ? 'highshelf' : 'peaking'; b.frequency.value = f; b.Q.value = 1.1; b.gain.value = 0; return b; });
        const pan = ctx.createStereoPanner(), dry = ctx.createGain(), wet = ctx.createGain(), conv = ctx.createConvolver();
        const comp = ctx.createDynamicsCompressor(); comp.threshold.value = 0; comp.ratio.value = 1; comp.knee.value = 6; comp.attack.value = 0.01; comp.release.value = 0.25;
        const out = ctx.createGain(), vol = ctx.createGain();
        wet.gain.value = 0;
        [src, hp, lp, ...eq, pan].reduce((a, b) => (a.connect(b), b));
        pan.connect(dry); pan.connect(conv); conv.connect(wet); dry.connect(comp); wet.connect(comp); comp.connect(out); out.connect(vol); vol.connect(ctx.destination);
        el.__g = { ctx, src, hp, lp, eq, pan, dry, wet, conv, comp, out, vol, room: 0, lfo: null, ps: null };
        try { const sk = (Store.settings.sound || {}).sink; if (sk && ctx.setSinkId && ctx.sinkId !== sk) ctx.setSinkId(sk).catch(() => {}); } catch (e) {}
        const resume = () => { if (ctx.state !== 'running') ctx.resume().catch(() => {}); };
        el.addEventListener('play', resume); resume();
        return el.__g;
    }
    function fxOnElement(el, cfg, loudness) {
        const g = graph(el), t = g.ctx.currentTime, s = (p, v) => { try { p.setTargetAtTime(v, t, 0.08); } catch (e) { p.value = v; } };
        (cfg.gains || []).forEach((db, i) => g.eq[i] && s(g.eq[i].gain, Math.max(-12, Math.min(12, +db || 0))));
        s(g.hp.frequency, cfg.hp || 10); s(g.lp.frequency, cfg.lp || 22000);
        const room = +cfg.room || 0;
        if (room > 0 && Math.abs(room - g.room) > 0.01) {
            const sec = 0.8 + room * 3.2, n = Math.floor(g.ctx.sampleRate * sec), buf = g.ctx.createBuffer(2, n, g.ctx.sampleRate);
            for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let k = 0; k < n; k++) d[k] = (Math.random() * 2 - 1) * Math.pow(1 - k / n, 2.4); }
            g.conv.buffer = buf;
        }
        g.room = room; s(g.wet.gain, room > 0 ? 0.18 + room * 0.45 : 0); s(g.dry.gain, room > 0 ? 1 - room * 0.25 : 1);
        if (cfg.spin && !g.lfo) { g.lfo = g.ctx.createOscillator(); g.lfoAmt = g.ctx.createGain(); g.lfo.frequency.value = 0.09; g.lfoAmt.gain.value = 0.9; g.lfo.connect(g.lfoAmt); g.lfoAmt.connect(g.pan.pan); g.lfo.start(); }
        else if (!cfg.spin && g.lfo) { try { g.lfo.stop(); g.lfo.disconnect(); g.lfoAmt.disconnect(); } catch (e) {} g.lfo = null; g.pan.pan.value = 0; }
        const L = { off: [0, 1, 1], loud: [-22, 4, 1.45], normal: [-24, 4, 1.25], quiet: [-26, 5, 1.0], night: [-30, 8, 0.9] }[cfg.loud || 'off'] || [0, 1, 1];
        // YouTube tells how loud each song is: bring loud songs down to the same level
        const even = cfg.loud && cfg.loud !== 'off' && loudness > 0 ? Math.pow(10, -loudness / 20) : 1;
        s(g.comp.threshold, L[0]); s(g.comp.ratio, L[1]); s(g.out.gain, L[2] * even);
        setPitch(g, cfg.pitch || 1);
        if (g.ctx.state === 'suspended') g.ctx.resume().catch(() => {});
    }

    // ---------- an engine that looks like YT.Player ----------
    const S = YT.PlayerState;
    class HybridEngine {
        constructor(slotId, events) {
            this.ev = events || {}; this.mount = document.getElementById(slotId);
            this.slot = this.mount.parentElement; this.slot.classList.add('hy');
            this.v = document.createElement('video'); this.v.className = 'dv'; this.v.muted = true; this.v.playsInline = true; this.v.preload = 'none';
            this.slot.appendChild(this.v);
            this.a = this.makeAudio();
            this.mode = 'direct'; this.ifr = null; this.ifrReady = false; this.state = S.UNSTARTED; this.id = ''; this.vol = 80; this.muted = false; this.rate = 1;
            this.loud = 0; this.visual = false; this.info = null; this.tok = 0; this.fxOn = false; this.wantPlay = true;
            this._ready = true;
            setTimeout(() => this.ev.onReady && this.ev.onReady({ target: this }), 0);
            setInterval(() => this.syncVideo(), 400);
        }
        makeAudio(raw) {
            const a = new Audio(); a.preload = 'auto'; if (!raw) a.crossOrigin = 'anonymous';   // a straight YouTube link must not ask for CORS
            const on = (n, f) => a.addEventListener(n, (e) => { if (this.a === a && this.mode === 'direct') f(e); });
            on('playing', () => this.set(S.PLAYING));
            on('pause', () => { if (!a.ended) this.set(S.PAUSED); });
            on('waiting', () => this.set(S.BUFFERING));
            on('ended', () => this.set(S.ENDED));
            on('error', () => this.failed('media'));
            on('loadedmetadata', () => { a.preservesPitch = this.keepPitch(); a.playbackRate = this.rate; });
            return a;
        }
        set(st) { if (this.state === st) return; this.state = st; this.ev.onStateChange && this.ev.onStateChange({ data: st, target: this }); }
        keepPitch() { try { return Sound.config().keepPitch !== false; } catch (e) { return true; } }
        // ----- loading -----
        loadVideoById(arg, start) { const o = typeof arg === 'object' ? arg : { videoId: arg, startSeconds: start }; this.load(o.videoId, o.startSeconds || 0, true); }
        cueVideoById(arg, start) { const o = typeof arg === 'object' ? arg : { videoId: arg, startSeconds: start }; this.load(o.videoId, o.startSeconds || 0, false); }
        async load(id, start, play) {
            const tok = ++this.tok;
            this.id = id; this.wantPlay = play; this.info = null; this.tries = 0;
            if (!enabled()) return this.toIframe(id, start, play);
            this.useDirect();
            this.set(S.BUFFERING);
            let d;
            try { d = await resolve(id); } catch (e) { if (tok === this.tok) this.toIframe(id, start, play); return; }
            if (tok !== this.tok) return;
            this.info = d; this.loud = d.loudness || 0;
            this.startDirect(d.src, start, play);
        }
        startDirect(src, start, play) {
            const a = this.a;
            a.src = src; this.applyVol();
            try { if (start) a.currentTime = start; } catch (e) {}
            if (this.visual) this.loadVisual();
            if (play) a.play().catch(() => {}); else this.set(S.CUED);
            applyAll();
        }
        failed() {
            if (this.mode !== 'direct' || !this.id) return;
            const t = this.a.currentTime || 0;
            // Android: the phone's pass-through didn't work → play the stream straight (no effects on this song)
            if (this.info && this.info.rawSrc && this.tries++ === 0) {
                this.a.pause(); this.a.removeAttribute('src'); this.a = this.makeAudio(true);
                this.info.fxBlocked = true; this.startDirect(this.info.rawSrc, t, this.wantPlay); return;
            }
            this.toIframe(this.id, t, this.wantPlay);
        }
        // ----- YouTube player fallback (same slot, only for songs that need it) -----
        useDirect() { if (this.mode === 'iframe') { try { this.ifr.stopVideo(); } catch (e) {} } this.mode = 'direct'; this.slot.classList.remove('ifr'); }
        toIframe(id, start, play) {
            this.mode = 'iframe'; this.slot.classList.add('ifr');
            try { this.a.pause(); } catch (e) {}
            this.v.pause();
            const go = () => { try { this.ifr.setVolume(this.vol); this.muted ? this.ifr.mute() : this.ifr.unMute(); this.ifr[play ? 'loadVideoById' : 'cueVideoById']({ videoId: id, startSeconds: start || 0 }); } catch (e) {} };
            if (this.ifr && this.ifrReady) return go();
            this.pending = go;
            if (this.ifr) return;
            const make = () => {
                if (!(window.YT && window.YT.Player)) return setTimeout(make, 300);
                this.ifr = new YT.Player(this.mount, {
                    width: '100%', height: '100%',
                    playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, rel: 0, playsinline: 1, enablejsapi: 1, ...(/^https?:/.test(location.protocol) ? { origin: location.origin } : {}) },
                    events: {
                        onReady: () => { this.ifrReady = true; const p = this.pending; this.pending = null; p && p(); },
                        onStateChange: (e) => { if (this.mode === 'iframe') this.set(e.data); },
                        onError: (e) => { if (this.mode === 'iframe') this.ev.onError && this.ev.onError({ data: e.data, target: this }); },
                    },
                });
            };
            make();
        }
        // ----- controls -----
        playVideo() { if (this.mode === 'iframe') return this.ifr && this.ifr.playVideo(); this.wantPlay = true; if (AC && AC.state === 'suspended') AC.resume().catch(() => {}); if (!this.a.src && this.id) return this.load(this.id, 0, true); this.a.play().catch(() => {}); }
        pauseVideo() { if (this.mode === 'iframe') return this.ifr && this.ifr.pauseVideo(); this.wantPlay = false; this.a.pause(); }
        stopVideo() { this.tok++; if (this.mode === 'iframe') { try { this.ifr.stopVideo(); } catch (e) {} } this.a.pause(); this.v.pause(); this.set(S.UNSTARTED); }
        seekTo(t) { if (this.mode === 'iframe') return this.ifr && this.ifr.seekTo(t, true); try { this.a.currentTime = t; this.v.currentTime = t; } catch (e) {} }
        getCurrentTime() { return this.mode === 'iframe' ? (this.ifr && this.ifr.getCurrentTime ? this.ifr.getCurrentTime() : 0) : (this.a.currentTime || 0); }
        getDuration() { if (this.mode === 'iframe') return this.ifr && this.ifr.getDuration ? this.ifr.getDuration() : 0; const d = this.a.duration; return isFinite(d) ? d : ((this.info && this.info.duration) || 0); }
        getPlayerState() { return this.mode === 'iframe' && this.ifr && this.ifr.getPlayerState ? this.ifr.getPlayerState() : this.state; }
        setVolume(v) { this.vol = v; if (this.mode === 'iframe') { try { this.ifr.setVolume(v); } catch (e) {} } this.applyVol(); }
        getVolume() { return this.vol; }
        mute() { this.muted = true; if (this.mode === 'iframe') { try { this.ifr.mute(); } catch (e) {} } this.applyVol(); }
        unMute() { this.muted = false; if (this.mode === 'iframe') { try { this.ifr.unMute(); } catch (e) {} } this.applyVol(); }
        isMuted() { return this.muted; }
        applyVol() {
            const v = this.muted ? 0 : Math.max(0, Math.min(1, this.vol / 100));
            // with effects on, the volume is the last step of the sound chain; else the element's own volume
            if (this.a.__g) { this.a.volume = 1; try { this.a.__g.vol.gain.setTargetAtTime(v, this.a.__g.ctx.currentTime, 0.03); } catch (e) { this.a.__g.vol.gain.value = v; } }
            else this.a.volume = v;
        }
        setPlaybackRate(r) { this.rate = r; if (this.mode === 'iframe') { try { this.ifr.setPlaybackRate(r); } catch (e) {} return; } this.a.preservesPitch = this.keepPitch(); this.a.playbackRate = r; this.v.playbackRate = r; }
        getPlaybackRate() { return this.mode === 'iframe' && this.ifr ? this.ifr.getPlaybackRate() : this.rate; }
        unloadModule() {}
        getIframe() { return this.mode === 'iframe' && this.ifr && this.ifr.getIframe ? this.ifr.getIframe() : this.v; }
        // ----- video for the Video tab and behind the lyrics -----
        setVisual(on) {
            if (this.visual === on) return; this.visual = on;
            if (on) this.loadVisual(); else { this.v.pause(); this.v.removeAttribute('src'); this.v.load(); this.vid = ''; }
        }
        loadVisual() {
            if (this.mode !== 'direct' || !this.info) return;
            const src = this.info.fxBlocked ? this.info.rawV : this.info.vsrc;
            if (!src || this.vid === this.id) return;
            this.vid = this.id; this.v.src = src;
            try { this.v.currentTime = this.a.currentTime; } catch (e) {}
            if (!this.a.paused) this.v.play().catch(() => {});
        }
        syncVideo() {
            if (!this.visual || this.mode !== 'direct' || !this.v.src) return;
            if (this.a.paused !== this.v.paused) this.a.paused ? this.v.pause() : this.v.play().catch(() => {});
            if (Math.abs(this.v.currentTime - this.a.currentTime) > 0.3) { try { this.v.currentTime = this.a.currentTime; } catch (e) {} }
            if (this.v.playbackRate !== this.a.playbackRate) this.v.playbackRate = this.a.playbackRate;
        }
        // ----- effects -----
        fx(cfg) {
            if (this.mode !== 'direct' || (this.info && this.info.fxBlocked)) return;
            const flat = !cfg || (cfg.gains.every((x) => !x) && !cfg.room && !cfg.spin && (!cfg.loud || cfg.loud === 'off') && !cfg.hp && !cfg.lp && Math.abs((cfg.pitch || 1) - 1) < 1e-3);
            if (flat && !this.a.__g) return;                        // nothing to do: keep the plain element
            try { fxOnElement(this.a, cfg || { gains: [] }, this.loud); this.applyVol(); } catch (e) {}
        }
    }

    const engines = [];
    function make(slotId, events) { const e = new HybridEngine(slotId, events); engines.push(e); return e; }
    function applyAll() { let cfg = null; try { cfg = Sound.config(); } catch (e) {} engines.forEach((e) => e.fx(cfg)); }
    const active = () => enabled() && engines.some((e) => e.mode === 'direct' && e.id);
    // what plays the current song: Darcam's own audio (all effects) or YouTube's player (speed only)
    const status = () => { const e = engines.find((x) => x.id && (x.state === 1 || x.state === 3 || x.state === 2)) || engines[0]; if (!e) return 'none'; if (e.mode === 'iframe') return 'youtube'; return e.info && e.info.fxBlocked ? 'raw' : 'direct'; };
    return { available, enabled, make, applyFx: applyAll, active, resolve, engines, setSink, canPitch, status };
})();
window.Direct = Direct;
