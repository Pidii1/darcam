/* Darcam — Relax screen: when music is playing and nobody has touched the device for a while,
   show a calm full-screen clock with the cover colours and the lyric line (Ambient mode).
   Any touch, mouse move or key brings Darcam back. Settings → Appearance → Relax screen. */
'use strict';

const Relax = (() => {
    let last = Date.now(), byRelax = false, openedAt = 0;
    const mins = () => +(Store.settings.relax ?? 10);
    const busy = () => !!document.querySelector('.modal-wrap.show, .kara, .car, .lc-wrap, .menu.show');
    function input() {
        last = Date.now();
        if (byRelax && Ambient.isOpen() && Date.now() - openedAt > 700) { byRelax = false; Ambient.close(); }
    }
    ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, input, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) last = Date.now(); });
    Bus.on('ambient-closed', () => { byRelax = false; last = Date.now(); });
    setInterval(() => {
        const m = mins();
        if (!m || document.hidden || !Player.state.playing || !Player.current() || Ambient.isOpen() || busy()) return;
        if (Date.now() - last < m * 60000) return;
        byRelax = true; openedAt = Date.now();
        Ambient.open({ relax: true });
    }, 5000);
    return { input };
})();
window.Relax = Relax;
