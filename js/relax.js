/* Darcam — Ambient mode by itself: when music is playing and nobody has touched the device for a while,
   Ambient mode opens (the clock, the covers, up next and the lyrics). Moving the mouse shows its buttons;
   a tap outside the buttons and covers, or a key, brings Darcam back. Settings → Appearance. */
'use strict';

const Relax = (() => {
    let last = Date.now(), byRelax = false, openedAt = 0;
    const mins = () => +(Store.settings.relax ?? 10);
    const busy = () => !!document.querySelector('.modal-wrap.show, .kara, .car, .lc-wrap, .menu.show');
    const onControls = (t) => t && t.closest && t.closest('[data-a], .amb-fc, .amb-flow, .amb-arcwrap, .amb-ui');
    function input(e) {
        last = Date.now();
        if (!byRelax || !Ambient.isOpen() || Date.now() - openedAt < 700) return;
        if (e.type === 'pointerdown' && !onControls(e.target)) { byRelax = false; Ambient.close(); }
        if (e.type === 'keydown' && ![' ', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { byRelax = false; Ambient.close(); }
    }
    ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, input, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) last = Date.now(); });
    Bus.on('ambient-closed', () => { byRelax = false; last = Date.now(); });
    setInterval(() => {
        const m = mins();
        if (!m || document.hidden || !Player.state.playing || !Player.current() || Ambient.isOpen() || busy()) return;
        if (Date.now() - last < m * 60000) return;
        byRelax = true; openedAt = Date.now();
        Ambient.open({ auto: true });
    }, 5000);
    return { input };
})();
window.Relax = Relax;
