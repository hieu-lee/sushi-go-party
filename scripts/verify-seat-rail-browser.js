// Run on a task-owned host lobby at 390px. Uses seven in-memory socket seats and the shipped UI.
export default async function verifySeatRailUpdates() {
  const { RoomConnection } = await import('/src/client/connection.ts');
  const root = document.getElementById('ui');
  const code = new URLSearchParams(location.search).get('room');
  if (!code || !root?.querySelector('.lobby') || innerWidth > 400) throw new Error('Open a fresh host lobby at phone width.');
  const until = async (test, label) => {
    const deadline = performance.now() + 15000;
    while (!test()) {
      if (performance.now() > deadline) throw new Error('Timeout: ' + label);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  };
  const memory = () => {
    const values = new Map();
    return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value), removeItem: (key) => void values.delete(key) };
  };
  const peers = [];
  const rail = () => root.querySelector('.seatbar');
  const frame = () => new Promise(requestAnimationFrame);
  const lastSeat = () => [...rail().querySelectorAll('.seat')].at(-1);
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const visible = () => {
    const b = lastSeat().getBoundingClientRect(), r = rail().getBoundingClientRect();
    return b.left >= Math.max(0, r.left) - 0.5 && b.right <= Math.min(innerWidth, r.right) + 0.5;
  };
  const results = {};
  try {
    for (let i = 1; i <= 7; i++) {
      const peer = new RoomConnection({ storage: memory() });
      peers.push(peer);
      await peer.join(code, 'RailPeer' + i);
    }
    await until(() => root.querySelector('[data-action="start"]:not([disabled])'), 'eight-seat Start');
    root.querySelector('[data-action="start"]').click();
    await until(() => rail()?.querySelectorAll('.seat').length === 8 && peers[0].state.view?.game && !root.classList.contains('connecting'), 'eight-seat game');
    lastSeat().focus();
    await frame();
    check(visible() && rail().scrollLeft > 0, 'the eighth seat must be reachable by focus');
    const peer = peers[0], view = peer.state.view;
    const picked = view.game.hand[0];
    const focusedKey = lastSeat().dataset.key;
    await peer.act({ type: 'pick', cardIds: [picked.id] });
    await until(() => rail().querySelector('.seat[data-key="' + view.selfId + '"]').classList.contains('ready'), 'peer pick render');
    results.focusedSeatAfterPick = document.activeElement?.dataset.key === focusedKey && visible() && rail().scrollLeft > 0;
    check(results.focusedSeatAfterPick, 'a peer pick must retain the focused eighth seat');

    // Also preserve a touch/pan position when focus belongs to a control outside the rail.
    root.querySelector('[data-action="open-menu"]').focus();
    const offset = rail().scrollLeft;
    await peer.act({ type: 'unpick' });
    await until(() => !rail().querySelector('.seat[data-key="' + view.selfId + '"]').classList.contains('ready'), 'peer unpick render');
    results.offsetAfterUnpick = Math.abs(rail().scrollLeft - offset) < 1 && visible();
    results.pageDidNotPan = scrollX === 0 && scrollY === 0;
    check(results.offsetAfterUnpick, 'a peer update must retain the panned rail when focus is outside it');
    check(results.pageDidNotPan, 'focus must pan only the rail');

    lastSeat().focus();
    rail().scrollLeft = 0;
    await peer.act({ type: 'pick', cardIds: [picked.id] });
    await until(() => rail().querySelector('.seat[data-key="' + view.selfId + '"]').classList.contains('ready'), 'peer repick render');
    results.manualPanWithSeatFocused = rail().scrollLeft === 0 && document.activeElement?.dataset.key === focusedKey;
    check(results.manualPanWithSeatFocused, 'routine focus restoration must not undo a manual pan away from the focused seat');
    const seats = [...rail().querySelectorAll('.seat')];
    seats.at(-2).focus();
    lastSeat().focus();
    await frame();
    results.focusCanReturnToLastSeat = visible() && rail().scrollLeft > 0;
    check(results.focusCanReturnToLastSeat, 'new focus navigation must still reveal the eighth seat');

    // A focused seat whose own markup changes is parsed again, and focus given back to it pans the rail to it
    // (revealControlFocus): the pan the player chose must come back.
    const own = () => rail().querySelector('.seat[data-key="' + view.selfId + '"]');
    own().focus();
    await frame();
    rail().scrollLeft = rail().scrollWidth;
    await frame();
    const away = rail().scrollLeft, ownBefore = own();
    await peer.act({ type: 'unpick' });
    await until(() => !own().classList.contains('ready'), 'focused seat update');
    await frame();
    results.panWithFocusedSeatReparsed = away > 0 && own() !== ownBefore && document.activeElement === own() && Math.abs(rail().scrollLeft - away) < 1;
    check(results.panWithFocusedSeatReparsed, 'a focused seat parsed again must not undo the pan away from it');
    await peer.act({ type: 'pick', cardIds: [picked.id] });
    await until(() => own().classList.contains('ready'), 'peer pick again');

    // Routine updates keep the rail node and swap seats. A full rebuild replaces it, and the pan must survive that
    // too: a node render() did not put in #ui makes it fall back to rebuilding everything.
    root.querySelector('[data-action="open-menu"]').focus();
    const panned = rail().scrollLeft, beforeRebuild = rail();
    root.append(document.createComment('untracked'));
    await peer.act({ type: 'unpick' });
    await until(() => rail() !== beforeRebuild && !rail().querySelector('.seat[data-key="' + view.selfId + '"]').classList.contains('ready'), 'rebuilt rail render');
    results.offsetAfterRailRebuild = panned > 0 && Math.abs(rail().scrollLeft - panned) < 1 && visible();
    results.focusAfterRailRebuild = document.activeElement?.dataset.action === 'open-menu';
    check(results.offsetAfterRailRebuild, 'a rebuilt rail must keep the pan offset');
    check(results.focusAfterRailRebuild, 'a full rebuild must keep focus on its control');
    return { ok: true, viewport: innerWidth, seats: 8, ...results };
  } finally {
    for (const peer of peers) {
      try { await peer.leave(); } catch { /* dispose also closes a failed transport */ }
      peer.dispose();
    }
  }
}
