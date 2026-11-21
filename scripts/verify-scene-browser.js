// Run in a task-owned /healthz page on the dev server. No production test hooks: it drives the public SushiScene API
// and reads the scene's own state. `(await import('/scripts/verify-scene-browser.js')).default()`.
import * as THREE from 'three';

/** Lowest world-space vertex of `root` (every mesh; instanced meshes per instance). */
function lowestWorld(root) {
  root.updateWorldMatrix(true, true);
  const m = new THREE.Matrix4(), inst = new THREE.Matrix4(), v = new THREE.Vector3();
  let min = Infinity;
  root.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    const p = o.geometry.getAttribute('position');
    const n = o.isInstancedMesh ? o.count : 1;
    for (let k = 0; k < n; k++) {
      m.copy(o.matrixWorld);
      if (o.isInstancedMesh) { o.getMatrixAt(k, inst); m.multiply(inst); }
      for (let i = 0; i < p.count; i++) min = Math.min(min, v.fromBufferAttribute(p, i).applyMatrix4(m).y);
    }
  });
  return min;
}

// The scene's reduced-motion media query, as the browser would report it; `change` listeners are kept so a check can
// switch the preference while the scene runs.
const reduced = (on) => {
  const originalMedia = window.matchMedia;
  const motion = { matches: on, listeners: [], addEventListener(type, fn) { this.listeners.push(fn); }, removeEventListener() {} };
  window.matchMedia = (query) => query === '(prefers-reduced-motion: reduce)' ? motion : originalMedia.call(window, query);
  return { motion, restore: () => { window.matchMedia = originalMedia; } };
};

/** Whether the renderer draws `o` as part of `root`: attached to it, shown all the way up, and its material shown. */
function rendered(o, root) {
  let p = o;
  for (; p && p !== root; p = p.parent) if (!p.visible) return false;
  return p === root && root.visible && (!o.material || [].concat(o.material).some((m) => m.visible));
}

/** A one-finger swipe across the table, as a touch screen sends it. */
function swipe(canvas, dx, dy) {
  const at = (type, f) => canvas.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 41, isPrimary: true, button: 0, clientX: 200 + dx * f, clientY: 300 + dy * f, bubbles: true }));
  at('pointerdown', 0);
  // Past the slop first, so the whole swipe turns the view.
  for (const f of [0.0001, 1]) at('pointermove', f);
  at('pointerup', 1);
}

export default async function verifyScene(modulePath = '/src/client/scene.ts', appPath = '/src/client/main.ts') {
  const { SushiScene } = await import(/* @vite-ignore */ modulePath);
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0';
  document.body.replaceChildren(container);
  let motion = null;
  const make = (reducedMotion) => {
    const media = reduced(reducedMotion);
    motion = media.motion;
    let made;
    try { made = new SushiScene(container, () => {}); } finally { media.restore(); }
    // The table's own time, as frame() steps it (each frame's interval, clamped): the ambient clock (scene.time) rests
    // without focus, and the wall clock runs on through stalls the table's motion skips.
    const frame = made.frame, getDelta = made.clock.getDelta;
    let inFrame = false;
    made.tableTime = 0;
    // Frames drawn so far: a loop starting or a refresh the frame gate skips draws none.
    made.framesDrawn = 0;
    made.frame = function (...args) {
      inFrame = true;
      try { return frame.apply(this, args); } finally { inFrame = false; made.framesDrawn++; }
    };
    made.clock.getDelta = function () { const d = getDelta.call(this); if (inFrame) made.tableTime += Math.min(d, 0.25); return d; };
    return made;
  };
  const setReduced = (on) => {
    motion.matches = on;
    for (const fn of motion.listeners) fn();
  };
  let scene = make(true);
  // The idle hero as built, before any table: how it must look again whenever the table empties.
  const heroAsBuilt = [];
  scene.heroGroup.traverse((o) => { if (o.isMesh) heroAsBuilt.push({ o, material: o.material, castShadow: o.castShadow, visible: o.visible }); });
  {
    const visible = new Set();
    scene.heroGroup.traverseVisible((o) => visible.add(o));
    for (const l of heroAsBuilt) l.inGraph = visible.has(l.o);
  }
  const results = [];
  window.sceneProofProgress = results;
  const wait = async (predicate, label, ms = 20000) => {
    const deadline = performance.now() + ms;
    while (!predicate()) {
      if (performance.now() > deadline) throw new Error(`Timed out: ${label}`);
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  };
  // A new scene runs no frame until its first shader compile is done (`compiling`): it has not come to rest yet then.
  const settled = () => wait(() => !scene.running && !scene.compiling, 'scene idle');
  // The next frame drawn: frames are capped at 30 fps, so refreshes can pass without one; a stopped loop owes none.
  // Checked on each refresh, after the scene's own callback for it, so consecutive calls see consecutive frames.
  const nextFrame = async () => {
    const since = scene.framesDrawn, deadline = performance.now() + 20000;
    do {
      if (performance.now() > deadline) throw new Error('Timed out: a frame');
      await new Promise((r) => requestAnimationFrame(r));
    } while (scene.running && scene.framesDrawn === since);
  };
  // Calls fn once the next frame has drawn, or on the next refresh while the loop is stopped (it owes none): watchers
  // sample per drawn frame, not per refresh, as at the 30 fps cap most refreshes draw nothing. A loop that runs but draws
  // nothing for a second (a stuck scene) hands over all the same, so the watcher's own deadline can fail its check.
  const afterFrame = (fn) => {
    const since = scene.framesDrawn, t0 = performance.now();
    const check = () => (!scene.running || scene.framesDrawn !== since || performance.now() - t0 > 1000 ? fn() : requestAnimationFrame(check));
    requestAnimationFrame(check);
  };
  // Normal motion may keep ambient frames running on a fast GPU: wait for the choreography itself to come to rest.
  // Let at least one frame run first: a state change made outside setPlates/setHand (setCovered, setSelected) is only
  // reflected in `moving` once a frame has seen it.
  const quiet = async () => {
    await nextFrame();
    await wait(() => scene.steps.length === 0 && !scene.moving && !scene.pendingPlates && !scene.pendingHand, 'choreography at rest').catch((e) => {
      throw new Error(`${e.message} (beats ${scene.steps.length}, moving ${scene.moving}, pending ${!!scene.pendingPlates}/${!!scene.pendingHand}, running ${scene.running})`);
    });
  };
  const calm = async (played, hand, count = 2, desserts = [], others = [], othersKept = []) => {
    scene.setPlates(players(played, count, desserts, others, othersKept), 'p0');
    scene.setHand(hand);
    await quiet();
  };
  const players = (played = [], count = 2, desserts = [], others = [], othersKept = []) => Array.from({ length: count }, (_, i) => ({
    id: `p${i}`, name: `Seat ${i}`, played: i === 0 ? played : (others[i - 1] ?? []), desserts: i === 0 ? desserts : (othersKept[i - 1] ?? []),
  }));
  const update = async (played, hand, count = 2, desserts = [], others = []) => {
    scene.setPlates(players(played, count, desserts, others), 'p0');
    scene.setHand(hand);
    await settled();
  };
  const tips = () => {
    const p = scene.stickPose;
    return [p.tip.clone().addScaledVector(p.axis, p.gap), p.tip.clone().addScaledVector(p.axis, -p.gap)];
  };
  // How far the chopstick rig as drawn is from the rig posed on its rest (its parts put back as they were afterwards).
  const restPose = { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 };
  // How far apart two stick poses are: tips, aim, turn and opening at both ends.
  const poseApart = (a, b) => a.tip.distanceTo(b.tip) + a.axis.angleTo(b.axis) + a.back.angleTo(b.back) + Math.abs(a.gap - b.gap) + Math.abs(a.handGap - b.handGap);
  const rigOffRest = () => {
    const parts = [];
    scene.sticks.root.traverse((o) => parts.push(o));
    const drawn = parts.map((o) => [o.position.clone(), o.quaternion.clone()]);
    scene.sticks.apply(scene.restPose(restPose));
    const off = Math.max(...parts.map((o, i) => o.position.distanceTo(drawn[i][0]) + o.quaternion.angleTo(drawn[i][1])));
    parts.forEach((o, i) => { o.position.copy(drawn[i][0]); o.quaternion.copy(drawn[i][1]); });
    return off;
  };
  try {
    // Nigiri lands on its wasabi (the wasabi squashes under it) and keeps the onWasabi link through the transfer.
    await update([{ id: 'w', type: 'wasabi' }], [{ id: 'n', type: 'nigiri', variant: 2 }]);
    scene.setCovered(false);
    await settled();
    await update([{ id: 'w', type: 'wasabi' }, { id: 'n', type: 'nigiri', variant: 2, onWasabi: 'w' }], []);
    const nigiri = scene.ownItems.get('n');
    const wasabi = scene.ownItems.get('w');
    results.push({ name: 'nigiri lands on wasabi', ok: nigiri?.restsOn === 'w' && Math.abs(nigiri.slot.x - wasabi.slot.x) < 0.03 && nigiri.slot.y > wasabi.slot.y && wasabi.squash < 0.9 && !nigiri.awaiting });

    // The wasabi's face stays in view under its nigiri: seen from the seat, its face decal is mostly not behind the
    // nigiri.
    {
      const w = scene.ownItems.get('w'), n = scene.ownItems.get('n');
      scene.scene.updateMatrixWorld(true);
      const face = [];
      w.food.traverse((m) => { if (m.isMesh && [].concat(m.material).some((x) => x.name === 'wasabi-face')) face.push(m); });
      const cam = scene.camera.getWorldPosition(new THREE.Vector3()), v = new THREE.Vector3();
      let seen = 0, hidden = 0;
      for (const m of face) {
        const pos = m.geometry.getAttribute('position');
        const step = Math.max(1, Math.floor(pos.count / 200));
        for (let i = 0; i < pos.count; i += step) {
          v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
          const dir = v.clone().sub(cam), dist = dir.length();
          const hit = new THREE.Raycaster(cam, dir.normalize(), 0, dist + 0.01).intersectObjects([n.food, w.food], true)[0];
          if (!hit) continue;
          let o = hit.object, onNigiri = false;
          for (; o; o = o.parent) if (o === n.food) onNigiri = true;
          if (onNigiri) hidden++;
          else seen++;
        }
      }
      results.push({ name: "the wasabi's face shows under its nigiri", ok: face.length > 0 && seen / Math.max(1, seen + hidden) > 0.8, faceMeshes: face.length, seen, hidden });
    }

    scene.setCovered(true);
    await settled();
    const t0 = performance.now();
    scene.setCovered(false);
    await settled();
    results.push({ name: 'reduced-motion dome opens and the scene idles promptly', ok: scene.ownTray().domeOpen > 0.99 && performance.now() - t0 < 4000, open: scene.ownTray().domeOpen, ms: Math.round(performance.now() - t0) });

    // Chopsticks grip the selected dish: both tips at its grip height on either side, the dish lifted off its plate.
    await update([], [{ id: 'a', type: 'nigiri', variant: 1 }, { id: 'b', type: 'miso-soup' }]);
    for (const id of ['a', 'b']) {
      scene.setSelected(id);
      await settled();
      const d = scene.trayDishes.get(id);
      d.food.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(d.food, true);
      const [t1, t2] = tips();
      const grip = box.min.y + (box.max.y - box.min.y) * d.traits.grip.at;
      // Tips touch the food or its rim from outside: within a stick radius plus a few millimetres of its bounds.
      const inside = (t) => t.x > box.min.x - 0.05 && t.x < box.max.x + 0.05 && t.z > box.min.z - 0.05 && t.z < box.max.z + 0.05;
      const well = d.plate.localToWorld(new THREE.Vector3(0, 0.03, 0)).y;
      // Neither stick passes through the dish it holds: along each stick's centre line, nothing of the dish is hit
      // beyond the first 8 mm (where the tip touches it).
      const p = scene.stickPose;
      const through = [];
      for (const side of [1, -1]) {
        const from = p.tip.clone().addScaledVector(p.axis, p.gap * side);
        const to = p.tip.clone().addScaledVector(p.back, 2.2).addScaledVector(p.axis, p.handGap * side);
        const ray = new THREE.Raycaster(from, to.clone().sub(from).normalize(), 0.008, from.distanceTo(to));
        const hit = ray.intersectObject(d.food, true)[0];
        if (hit) through.push(+hit.distance.toFixed(3));
      }
      results.push({
        name: `chopsticks hold the selected ${d.traits.grip.mode} dish`, ok: scene.heldId === id && Math.abs(t1.y - grip) < 0.02 && Math.abs(t2.y - grip) < 0.02 && inside(t1) && inside(t2) && box.min.y - well > 0.15 && through.length === 0,
        lifted: +(box.min.y - well).toFixed(3), throughAt: through,
      });
    }
    // Held sticks never pass through another dish: sample both sticks (tip to hand end) against every other dish's
    // world bounds, shrunk by 15% because bounds are boxier than the food. Covers full trays, a full own plate and its
    // kept desserts.
    const full = ['nigiri', 'miso-soup', 'temaki', 'green-tea-ice-cream', 'tempura', 'uramaki', 'maki-roll', 'tea', 'pudding', 'onigiri'];
    const plate = ['temaki', 'miso-soup', 'uramaki', 'tea', 'onigiri', 'green-tea-ice-cream', 'eel', 'tofu', 'dumpling', 'sashimi'].map((type, i) => ({ id: `q${i}`, type, variant: type === 'uramaki' ? 4 : undefined }));
    // Kept desserts on the own dessert tray beside the plate's dishes: obstacles like any other dish.
    const keptDesserts = [{ id: 'k1', type: 'green-tea-ice-cream' }, { id: 'k2', type: 'pudding' }];
    await update(plate, full.map((type, i) => ({ id: `f${i}`, type, variant: type === 'uramaki' ? 4 : type === 'nigiri' ? 2 : undefined })), 2, keptDesserts);
    const boxes = (map, except, keep = 0.85) => [...map.values()].filter((o) => o !== except).map((o) => {
      o.food.updateWorldMatrix(true, true);
      const b = new THREE.Box3().setFromObject(o.food, true);
      const c = b.getCenter(new THREE.Vector3()), h = b.getSize(new THREE.Vector3()).multiplyScalar(keep / 2);
      return { id: o.id, box: new THREE.Box3(c.clone().sub(h), c.clone().add(h)) };
    });
    const pierced = (pose, others) => {
      const hits = [];
      for (const side of [1, -1]) {
        const tip = pose.tip.clone().addScaledVector(pose.axis, pose.gap * side);
        const end = pose.tip.clone().addScaledVector(pose.back, 2.2).addScaledVector(pose.axis, pose.handGap * side);
        for (let k = 0; k <= 44; k++) {
          const p = tip.clone().lerp(end, k / 44);
          for (const o of others) if (o.box.containsPoint(p)) hits.push(o.id);
        }
      }
      return [...new Set(hits)];
    };
    // A bowl at the end of the tray is taken at an angle: the tips still straddle its rim (inner inside the radius).
    {
      scene.setSelected('f1');
      await settled();
      const d = scene.trayDishes.get('f1');
      d.food.updateWorldMatrix(true, false);
      const inv = d.food.matrixWorld.clone().invert();
      const cx = (d.bounds.min.x + d.bounds.max.x) / 2, cz = (d.bounds.min.z + d.bounds.max.z) / 2;
      const rimR = (d.bounds.max.x - d.bounds.min.x) / 2;
      const radii = tips().map((t) => { const l = t.clone().applyMatrix4(inv); return Math.hypot(l.x - cx, l.z - cz); }).sort((a, b) => a - b);
      results.push({ name: 'rim grip straddles a round rim taken at an angle', ok: radii[0] < rimR && radii[1] > rimR * 0.85 && radii[1] < rimR * 1.25, radii: radii.map((r) => +r.toFixed(3)), rim: +rimR.toFixed(3) });
    }
    const clashes = [];
    // Each stick's core (its centre line, and lines 12 mm off it towards the other stick, downwards and upwards; the
    // stick is 14-30 mm thick) never enters the dish it holds.
    const selfHits = (pose, d) => {
      const out = [];
      for (const side of [1, -1]) {
        const tip = pose.tip.clone().addScaledVector(pose.axis, pose.gap * side);
        const end = pose.tip.clone().addScaledVector(pose.back, 2.2).addScaledVector(pose.axis, pose.handGap * side);
        for (const offset of [new THREE.Vector3(), pose.axis.clone().multiplyScalar(-side * 0.012), new THREE.Vector3(0, -0.012, 0), new THREE.Vector3(0, 0.012, 0)]) {
          const from = tip.clone().add(offset), to = end.clone().add(offset);
          const hit = new THREE.Raycaster(from, to.clone().sub(from).normalize(), 0.008, from.distanceTo(to)).intersectObject(d.food, true)[0];
          if (hit) out.push(+hit.distance.toFixed(3));
        }
      }
      return out;
    };
    // Whether any part of either stick's body (eight lines around its axis at 90% of its radius, which grows from
    // 14 mm at the tip to 30 mm at the hand end) passes through dish `d`'s meshes.
    const { stickRadius } = await import('/src/client/scene-motion.ts');
    const bodyHits = (pose, d) => {
      const out = [];
      for (const side of [1, -1]) {
        const tip = pose.tip.clone().addScaledVector(pose.axis, pose.gap * side);
        const end = pose.tip.clone().addScaledVector(pose.back, 2.2).addScaledVector(pose.axis, pose.handGap * side);
        const along = end.clone().sub(tip).normalize();
        const u = new THREE.Vector3().crossVectors(along, new THREE.Vector3(0, 1, 0)).normalize(), v = new THREE.Vector3().crossVectors(u, along);
        for (let seg = 0; seg < 4; seg++) {
          const a = tip.clone().lerp(end, seg / 4), b = tip.clone().lerp(end, (seg + 1) / 4);
          const r = 0.9 * stickRadius((seg * 2.2) / 4);
          for (let k = 0; k < 8; k++) {
            const off = u.clone().multiplyScalar(Math.cos((k * Math.PI) / 4) * r).addScaledVector(v, Math.sin((k * Math.PI) / 4) * r);
            const from = a.clone().add(off), to = b.clone().add(off);
            const hit = new THREE.Raycaster(from, to.clone().sub(from).normalize(), 0, from.distanceTo(to)).intersectObject(d.food, true)[0];
            if (hit) out.push(+(seg * 0.55 + hit.distance).toFixed(3));
          }
        }
      }
      return out;
    };
    // For each stick: the smallest gap between its centre line (first 12 cm from the tip) and the dish, in any
    // direction on the side facing the other stick (it may rest against the rice from the side or under a fish).
    const touch = (pose, d) => [1, -1].map((side) => {
      const tip = pose.tip.clone().addScaledVector(pose.axis, pose.gap * side);
      const end = pose.tip.clone().addScaledVector(pose.back, 2.2).addScaledVector(pose.axis, pose.handGap * side);
      const along = end.sub(tip).normalize();
      const n = pose.axis.clone().multiplyScalar(-side);
      n.addScaledVector(along, -n.dot(along)).normalize();
      const up = new THREE.Vector3().crossVectors(along, n).normalize();
      // Straight across towards the other stick (a rim wall), and fanned around the stick on that side.
      const dirs = [pose.axis.clone().multiplyScalar(-side)];
      for (let a = -90; a <= 90; a += 15) dirs.push(n.clone().multiplyScalar(Math.cos((a * Math.PI) / 180)).addScaledVector(up, Math.sin((a * Math.PI) / 180)));
      let best = Infinity;
      for (let k = 0; k <= 24; k++) {
        const at = tip.clone().addScaledVector(along, (k / 24) * 0.12);
        for (const dir of dirs) {
          const hit = new THREE.Raycaster(at, dir, 0, 0.3).intersectObject(d.food, true)[0];
          if (hit) best = Math.min(best, hit.distance);
        }
      }
      return best;
    });
    // Hold each dish of a tray in turn: no stick through its neighbours or itself, and each closed stick touches it
    // somewhere along its first 12 cm: the dish's surface lies one stick radius away (12 mm, inside the 14-16 mm stick
    // there, to 28 mm) on the side towards the other stick.
    // How steeply each held pair climbs from its tips towards the hand (degrees above the table).
    const climbs = [];
    const holdEach = async (set, dishes) => {
      for (let i = 0; i < dishes.length; i++) {
        scene.setSelected(`${set}${i}`);
        await settled();
        const held = scene.trayDishes.get(`${set}${i}`);
        const name = `${dishes[i].type}${dishes[i].variant === undefined ? '' : `:${dishes[i].variant}`}`;
        climbs.push({ held: name, tray: set, deg: +((Math.asin(scene.stickPose.back.y) * 180) / Math.PI).toFixed(1) });
        const hit = pierced(scene.stickPose, boxes(new Map([...scene.trayDishes, ...scene.ownItems, ...scene.ownKept]), held));
        if (hit.length) clashes.push({ held: name, through: hit });
        const own = selfHits(scene.stickPose, held);
        if (own.length) clashes.push({ held: name, throughItselfAt: own });
        // The kept desserts beside the plate, by the sticks' whole bodies against their meshes (bounds are too coarse).
        for (const k of scene.ownKept.values()) {
          const kept = bodyHits(scene.stickPose, k);
          if (kept.length) clashes.push({ held: name, throughKept: k.key, at: kept.slice(0, 4) });
        }
        for (const t of touch(scene.stickPose, held)) if (!(t > 0.012 && t < 0.028)) clashes.push({ held: name, tipToSurface: Number.isFinite(t) ? +t.toFixed(3) : 'miss' });
      }
    };
    await holdEach('f', full.map((type) => ({ type, variant: type === 'uramaki' ? 4 : type === 'nigiri' ? 2 : undefined })));
    // An empty plate but for one kept ice cream at its front left: the sticks holding the front-left tray dishes pass
    // over the dessert tray.
    const nigiriTray = Array.from({ length: 10 }, (_, i) => ({ type: 'nigiri', variant: 1 + (i % 3) }));
    await update([], nigiriTray.map((dish, i) => ({ id: `n${i}`, ...dish })), 2, [{ id: 'k3', type: 'green-tea-ice-cream' }]);
    await holdEach('n', nigiriTray);
    // Low dishes in the tray's front row: the closed and open sticks around them (before the lift, after the set-down)
    // pass over the tray's front rim, not through it. An empty plate, so no dish on it steepens the sticks anyway.
    {
      const low = ['sashimi', 'edamame', 'tempura', 'spoon', 'menu'];
      await update([], Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, type: i >= 5 ? low[i - 5] : 'onigiri' })), 2);
      const trayParts = scene.ownTray().root.children.filter((c) => c.isMesh);
      for (let i = 5; i < 10; i++) {
        const d = scene.trayDishes.get(`r${i}`);
        for (const open of [false, true]) {
          const pose = scene.gripPose(d, open, 0, { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 });
          const hits = trayParts.flatMap((m) => bodyHits(pose, { food: m }));
          if (hits.length) clashes.push({ held: d.key, open, throughTrayRim: hits.slice(0, 3) });
        }
      }
    }
    // The other families, every variant, and a crowded tray whose neighbours steepen the sticks over a squid nigiri
    // (a steeper pair must still pass beside its draped fish), from further trays.
    const kinds = (type, variants) => variants.map((variant) => ({ type, variant }));
    for (const [set, dishes] of [
      ['c', kinds('nigiri', [3]).concat(kinds('tea', [undefined]), kinds('temaki', [undefined]), kinds('miso-soup', [undefined]), kinds('green-tea-ice-cream', [undefined]), kinds('chopsticks', [undefined]), kinds('temaki', [undefined]), kinds('tea', [undefined]), kinds('miso-soup', [undefined]), kinds('green-tea-ice-cream', [undefined]))],
      ['g', kinds('maki-roll', [1, 2, 3]).concat(kinds('sashimi', [undefined]), kinds('dumpling', [undefined]), kinds('tofu', [undefined]), kinds('edamame', [undefined]), kinds('wasabi', [undefined]), kinds('special-order', [undefined]), kinds('spoon', [undefined]))],
      ['h', kinds('chopsticks', [undefined]).concat(kinds('soy-sauce', [undefined]), kinds('takeout-box', [undefined]), kinds('flipped', [undefined]), kinds('eel', [undefined]), kinds('menu', [undefined]), kinds('nigiri', [1, 3]), kinds('uramaki', [3]))],
      ['v', kinds('uramaki', [5]).concat(kinds('onigiri', [0, 1, 2, 3]), kinds('fruit', [0, 1, 2, 3, 4]))],
      ['w', kinds('fruit', [5])],
    ]) {
      await update(plate, dishes.map((dish, i) => ({ id: `${set}${i}`, ...dish })), 2, keptDesserts);
      await holdEach(set, dishes);
    }
    // Setting each plate dish down (open and closed around it): clear of the other plate dishes and the kept desserts.
    const placeEach = () => {
      for (const d of scene.ownItems.values()) {
        for (const open of [true, false]) {
          const pose = scene.gripPose(d, open, 0, { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 });
          const hit = pierced(pose, boxes(new Map([...scene.ownItems, ...scene.ownKept]), d));
          if (hit.length) clashes.push({ placing: d.key, open, through: hit });
          for (const k of scene.ownKept.values()) {
            const kept = bodyHits(pose, k);
            if (kept.length) clashes.push({ placing: d.key, open, throughKept: k.key, at: kept.slice(0, 4) });
          }
        }
      }
    };
    placeEach();
    // A plate of nigiri with one kept ice cream beside its front-left dish.
    await update(Array.from({ length: 10 }, (_, i) => ({ id: `pn${i}`, type: 'nigiri', variant: 1 + (i % 3) })), [], 2, [{ id: 'k3', type: 'green-tea-ice-cream' }]);
    placeEach();
    results.push({ name: 'sticks close on the dish they hold, not through it or its neighbours (tray and plate)', ok: clashes.length === 0, clashes });
    // From the seat a pair climbing much past 30 degrees looks like it comes down from the ceiling: every family is held
    // from low down, also in the crowded tray whose neighbours steepen the sticks.
    const steep = climbs.filter((c) => c.deg > 30);
    const steepest = climbs.reduce((a, c) => (c.deg > a.deg ? c : a), climbs[0]);
    results.push({ name: 'held sticks reach in low, not from above (every family)', ok: climbs.length > 0 && steep.length === 0, steepest, steep });

    // A recipe is measured once: a dish of it on the tray and one on the plate (at another scale) share every slice.
    {
      await update([{ id: 'sa', type: 'nigiri', variant: 2 }], [{ id: 'sb', type: 'nigiri', variant: 2 }, { id: 'sc', type: 'tofu' }], 2);
      const pose = { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 };
      const tray = scene.trayDishes.get('sb'), plated = scene.ownItems.get('sa');
      tray.profile = plated.profile = null;
      scene.gripPose(tray, false, 0, pose);
      scene.gripPose(plated, false, 0, pose);
      const shared = tray.profile.length === plated.profile.length && tray.profile.every((o, i) => o === plated.profile[i]);
      results.push({ name: 'a recipe is measured once whatever its dish scale', ok: shared, slices: tray.profile.length });
    }

    // Portrait, three rows and kept desserts: the whole platter stays on screen (its right end too).
    {
      container.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:844px';
      scene.resize();
      await update(Array.from({ length: 11 }, (_, i) => ({ id: `fr${i}`, type: ['nigiri', 'tempura', 'maki-roll', 'tofu'][i % 4], variant: 2 })), [{ id: 'fh', type: 'tofu' }], 2, [{ id: 'fk1', type: 'pudding' }, { id: 'fk2', type: 'green-tea-ice-cream' }]);
      await wait(() => !scene.cameraMoving && !scene.running, 'camera settled');
      scene.ownPlate.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(scene.ownPlate);
      let right = -Infinity;
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) right = Math.max(right, new THREE.Vector3(x, y, z).project(scene.camera).x);
      const rightPx = ((right + 1) / 2) * 390;
      container.style.cssText = 'position:fixed;inset:0';
      scene.resize();
      await settled();
      results.push({ name: 'portrait keeps the platter\'s right end on screen', ok: rightPx <= 392, rightPx: +rightPx.toFixed(1) });
    }

    // Resting sticks lie clear of the plate's dishes on desktop and portrait, with one row or a full plate and desserts.
    const restClashes = [];
    for (const [view, w, h] of [['desktop', 1440, 900], ['portrait', 390, 844]]) {
      container.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px`;
      scene.resize();
      for (const n of [1, 11]) {
        // Long nigiri and eel reach furthest towards the rest; temaki, miso and tea are the tallest.
        const dishes = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, type: ['nigiri', 'temaki', 'miso-soup', 'eel', 'tea'][i % 5], variant: i % 5 === 0 ? 2 : undefined }));
        await update(dishes, [], 2, n > 1 ? [{ id: 'rk1', type: 'pudding' }, { id: 'rk2', type: 'fruit', variant: 2 }, { id: 'rk3', type: 'green-tea-ice-cream' }] : []);
        const hit = pierced(scene.stickPose, [...boxes(scene.ownItems, null, 1), ...boxes(scene.ownKept, null, 1)]);
        if (hit.length) restClashes.push({ view, dishes: n, through: hit });
      }
    }
    container.style.cssText = 'position:fixed;inset:0';
    scene.resize();
    results.push({ name: 'resting sticks clear the plate (desktop and portrait, 1 and 11 dishes)', ok: restClashes.length === 0, restClashes });
    await update([], [{ id: 'a', type: 'nigiri', variant: 1 }, { id: 'b', type: 'miso-soup' }]);

    scene.setSelected(null);
    await settled();
    results.push({ name: 'deselect sets the dish back down and rests the sticks', ok: scene.heldId === null && [...scene.trayDishes.values()].every((d) => d.lift === 0) && tips()[0].distanceTo(scene.restPose({ tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 }).tip) < 0.1 });

    // The idle hero leaves for the first deal by lifting off the counter and fading out for real (its programs drop
    // OPAQUE, which forces alpha to 1), never sinking through the counter; it comes back solid, wearing its own
    // materials and casting its shadow, once the table empties.
    {
      const hero = scene.heroGroup;
      const gl = scene.renderer.getContext();
      const back = () => wait(() => scene.heroAmount > 0.999, 'hero back');
      const meshes = heroAsBuilt.map((l) => l.o);
      // Ids of the hero meshes visible in the scene graph (a hidden group hides every mesh under it), per frame and as
      // built.
      const visibleMeshIds = () => {
        const ids = [];
        hero.traverseVisible((o) => { if (o.isMesh) ids.push(o.id); });
        return ids.join();
      };
      const builtVisible = heroAsBuilt.filter((l) => l.inGraph).map((l) => l.o.id).join();
      // Each part's opacity (a material that is not transparent counts as fully there, one three skips as gone).
      const opacity = (m) => (!m.visible ? 0 : m.transparent ? m.opacity : 1);
      const opacities = () => meshes.flatMap((o) => [].concat(o.material).map(opacity));
      // The least and most faded parts, as a fraction of their opacity as built.
      const restOpacities = heroAsBuilt.flatMap((l) => [].concat(l.material).map(opacity));
      const alphas = () => {
        const a = opacities().map((v, i) => v / restOpacities[i]);
        return { lo: Math.min(...a), hi: Math.max(...a) };
      };
      // Hero materials whose cached fragment program (from their last compile) still forces alpha to 1.
      const opaque = () => {
        let n = 0;
        hero.traverse((o) => {
          if (!o.isMesh) return;
          for (const m of [].concat(o.material)) {
            const shader = scene.renderer.properties.get(m).currentProgram?.fragmentShader;
            if (shader && gl.getShaderSource(shader).includes('#define OPAQUE')) n++;
          }
        });
        return n;
      };
      scene.setPlates([], ''); scene.setHand([]);
      setReduced(false);
      try {
        await back();
        const rest = lowestWorld(hero);
        // Frames of the way out, then of the way back.
        const seen = [], returning = [];
        let frames = seen;
        let laidAfter = false;
        // The seat's setting: the platter and what lies around it at a game. It lies where the hero stands: none of it is
        // drawn on a seated frame while any of the hero still shows, so the two never show through each other.
        const setting = [scene.ownPlate, ...['own-mat', 'own-fittings', 'chopstick-rest', 'own-chopsticks', 'own-tea', 'own-soy'].map((n) => scene.scene.getObjectByName(n))];
        const early = () => (scene.idle() ? [] : setting.filter((o) => o?.visible).map((o) => o.name || 'own-plate'));
        // On the way back the chopsticks are drawn on their rest (they go with it to the lobby's place, not sliding
        // across the counter through the returning hero).
        const render = scene.renderer.render;
        scene.renderer.render = function (...args) {
          const out = render.apply(this, args);
          if (hero.visible) frames.push({ offRest: frames === returning ? rigOffRest() : 0, low: lowestWorld(hero), ...alphas(), opaque: opaque(), casting: meshes.filter((o) => o.castShadow).length, shown: visibleMeshIds() === builtVisible,
            depthWriting: meshes.flatMap((o) => [].concat(o.material)).filter((m) => m.depthWrite).length,
            settingEarly: early() });
          return out;
        };
        try {
          scene.setPlates(players([], 2), 'p0');
          await wait(() => !hero.visible, 'hero gone');
          // And it is laid once the hero has gone.
          laidAfter = setting.every((o) => o?.visible);
          frames = returning;
          scene.setPlates([], '');
          await back();
        } finally { scene.renderer.render = render; }
        // The lobby keeps the rest, chopsticks, teacup and soy dish on its counter; the platter, mat and fittings go.
        const lobbyShown = setting.filter((o) => o?.visible).map((o) => o.name || 'own-plate').join();
        const sticksSlid = returning.filter((f) => f.offRest > 1e-3).length;
        const solid = heroAsBuilt.every((l) => l.o.material === l.material && l.o.castShadow === l.castShadow && l.o.visible === l.visible);
        // Every part stays visible in the scene graph throughout (fading, not hidden), with finite geometry.
        const whole = [...seen, ...returning].every((f) => f.shown && Number.isFinite(f.low));
        const sank = Math.min(...seen.map((f) => f.low)) - rest;
        const lifted = Math.max(...seen.map((f) => f.low)) - rest;
        // Every part of the hero see-through at once; faint, it casts no shadow (a shadow cannot fade). The loop steps
        // at most MAX_DT, which cannot jump the faint band, so at least one frame lands in it.
        const fading = seen.filter((f) => f.lo > 0.05 && f.hi < 0.95);
        const faint = fading.filter((f) => f.hi < 0.45);
        // It fades back in too (the same steps cannot jump the see-through band on the way up), no part popping in.
        const fadingIn = returning.filter((f) => f.lo > 0.05 && f.hi < 0.95);
        const forcedOpaque = [...fading, ...fadingIn].reduce((n, f) => n + f.opaque, 0);
        // No frame either way casts a shadow from a faint hero, however faint (going up that band can be stepped over,
        // so it is not required there).
        const faintShadows = [...seen, ...returning].filter((f) => f.hi < 0.45).reduce((n, f) => n + f.casting, 0);
        // Faint, it writes no depth either, so it shows its own far side rather than holes.
        const faintDepth = [...seen, ...returning].filter((f) => f.hi < 0.45).reduce((n, f) => n + f.depthWriting, 0);
        // It is all but gone before it hides: heroAmount snaps to 0 below 0.01, and a frame keeps at least e^-1 of it,
        // so the last frame drawn has it under 0.01 * e (about 0.027; eased, under 0.003).
        const vanished = seen.length > 0 && seen[seen.length - 1].hi < 0.05;
        // No part ever shows more than it does at rest (a part that rests see-through fades from there).
        const overshoot = [...seen, ...returning].filter((f) => f.hi > 1.001).length;
        const settingEarly = [...new Set(seen.flatMap((f) => f.settingEarly))];
        results.push({
          name: 'the idle hero lifts and fades out for the first deal, never sinking, and fades back in solid',
          ok: sank > -1e-3 && lifted > 0.03 && faint.length > 0 && forcedOpaque === 0 && faintShadows === 0 && faintDepth === 0 && vanished && overshoot === 0 && fadingIn.length > 0 && whole && solid,
          frames: seen.length, sank: +sank.toFixed(4), lifted: +lifted.toFixed(4), fadingFrames: fading.length, faintFrames: faint.length, forcedOpaque, faintShadows, faintDepth, vanished, overshoot, fadingIn: fadingIn.length, whole, solid,
        });
        results.push({
          name: 'the seat\'s setting waits until the fading hero is gone (it lies where the hero stands) and then is laid; back at the lobby the chopsticks stay on their rest',
          ok: setting.every(Boolean) && settingEarly.length === 0 && laidAfter === true && returning.length > 0 && sticksSlid === 0 && lobbyShown === 'chopstick-rest,own-chopsticks,own-tea,own-soy', settingEarly, laidAfter, returningFrames: returning.length, sticksSlid, lobbyShown,
        });
      } finally { setReduced(true); }
    }

    // A dish picked the moment the table allows it at the first deal (tray open): the reach starts at once, the hero (all
    // but gone by then) leaving with it, and no gesture runs with the sticks hidden or with the hero still there. Once in
    // a still window (the reach itself clears the hero), once with the window turned to a phone's portrait between the
    // pick and the reach (the resize clears it, and the rest moves): the reach sets off from the moved rest.
    {
      // A third time in a settled match (the setting laid, the hero gone): picked and turned before the same frame.
      const picks = {};
      for (const [label, turn, laidFirst] of [['still', false, false], ['turned', true, false], ['settled', true, true]]) {
        scene.setPlates([], ''); scene.setHand([]);
        // From a landscape window, whatever the browser's; a couple of frames for the container's own resize to land.
        container.style.cssText = 'position:fixed;left:0;top:0;width:1440px;height:900px';
        scene.resize();
        await nextFrame();
        await wait(() => scene.heroAmount > 0.999, 'hero back before the early pick');
        const sticks = scene.scene.getObjectByName('own-chopsticks');
        let picked = null, reachAt = null, gestureFrames = 0, hiddenGesture = 0, heroGesture = 0, reachFrom = null, resizedBeforeReach = null;
        const wasCovered = scene.covered;
        const pointer = scene.pointer.clone();
        scene.setEnabled(true);
        setReduced(false);
        const render = scene.renderer.render;
        scene.renderer.render = function (...args) {
          if (scene.stepStarted && scene.steps[0]?.sticks) {
            gestureFrames++;
            if (reachAt === null) {
              reachAt = scene.tableTime;
              // Where (and how aimed) the reach set off from.
              reachFrom = +poseApart(scene.stickFrom, scene.restPose(restPose)).toFixed(4);
            }
            if (!sticks.visible) hiddenGesture++;
            if (scene.heroGroup.visible) heroGesture++;
          }
          // Aimed at as a player would: the pointer on the dish, taken once the table's pick allows it (landed, dome open).
          const dish = !picked && !scene.idle() && (!laidFirst || scene.ownPlate.visible) ? scene.trayDishes.get('e1') : undefined;
          if (dish?.proxy) {
            const at = new THREE.Box3().setFromObject(dish.proxy).getCenter(new THREE.Vector3()).project(scene.camera);
            scene.pointer.set(at.x, at.y);
            if (scene.pick() === 'e1') {
              picked = { at: scene.tableTime, heroAmount: scene.heroAmount, ahead: scene.steps.length };
              scene.setSelected('e1');
              // Turned once the pick's frame has been drawn, before the next frame can start the reach.
              if (turn) {
                queueMicrotask(() => {
                  resizedBeforeReach = reachAt === null;
                  container.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:844px';
                  scene.resize();
                });
              }
            }
          }
          return render.apply(this, args);
        };
        try {
          scene.setCovered(false);
          scene.setPlates(players([], 2), 'p0');
          scene.setHand([{ id: 'e1', type: 'nigiri', variant: 1 }, { id: 'e2', type: 'miso-soup' }, { id: 'e3', type: 'tempura' }]);
          await wait(() => scene.heldId === 'e1', 'early pick held');
        } finally {
          scene.renderer.render = render;
          setReduced(true);
          container.style.cssText = 'position:fixed;inset:0';
          scene.resize();
        }
        scene.setSelected(null);
        scene.setEnabled(false);
        scene.pointer.copy(pointer);
        scene.setCovered(wasCovered);
        scene.setPlates([], ''); scene.setHand([]);
        await settled();
        // Nothing queued ahead of the reach at the pick: it starts after the grasp's own short lead-in, well before the
        // hero would have finished fading (it damps at 4/s and hides under 0.01: about 0.7 s more from 0.16). Both in the
        // table's own time (a stalled frame advances it by at most MAX_DT). Picked while the hero still shows (at about
        // 0.1-0.2 here, lower on a slow renderer).
        const reachDelay = picked && reachAt !== null ? +(reachAt - picked.at).toFixed(3) : null;
        const fadeLeft = picked ? +(Math.log(picked.heroAmount / 0.01) / 4).toFixed(3) : null;
        picks[label] = {
          ok: picked !== null && (laidFirst || (picked.heroAmount > 0 && reachDelay !== null && reachDelay < fadeLeft - 0.1)) && picked.ahead === 0 && gestureFrames > 0 && hiddenGesture === 0 && heroGesture === 0 && (!turn || resizedBeforeReach === true) && reachFrom !== null && reachFrom < 1e-3,
          pickedAtHero: picked && +picked.heroAmount.toFixed(3), ahead: picked?.ahead, reachDelay, fadeLeft, gestureFrames, hiddenGesture, heroGesture, resizedBeforeReach, reachFrom,
        };
      }
      results.push({
        name: 'a dish picked as soon as it can be at the first deal is reached for at once, with the sticks shown and the hero gone',
        ok: picks.still.ok && picks.turned.ok && picks.settled.ok, ...picks,
      });
    }

    // While the seat's setting waits for the fading hero: a soup landing on the hidden platter (a resumed match
    // fast-forwarding its beats) starts no steam, ripple or landing sound; and the sticks, hidden since the lobby and
    // moved with their rest to the seat, are drawn on it the moment the setting is laid.
    {
      scene.setPlates([], ''); scene.setHand([]);
      await wait(() => scene.heroAmount > 0.999, 'hero back before the hidden soup');
      const calls = [];
      const { steam, ripple } = scene.fx;
      const { sfx } = await import('/src/client/sfx.ts');
      const play = sfx.play, ownPlay = Object.prototype.hasOwnProperty.call(sfx, 'play');
      scene.fx.steam = function (...args) { calls.push('steam'); return steam.apply(this, args); };
      scene.fx.ripple = function (...args) { calls.push('ripple'); return ripple.apply(this, args); };
      sfx.play = function (name, ...args) { calls.push(`sound ${name}`); return play.call(this, name, ...args); };
      const sticks = scene.scene.getObjectByName('own-chopsticks');
      let hiddenAtLanding = null, firstShown = null;
      const render = scene.renderer.render;
      scene.renderer.render = function (...args) {
        if (firstShown === null && sticks.visible && !scene.idle()) {
          firstShown = +rigOffRest().toFixed(4);
        }
        return render.apply(this, args);
      };
      // A phone's window, whatever the browser's; a couple of frames for the container's own resize to land.
      container.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:844px';
      scene.resize();
      await nextFrame();
      setReduced(false);
      try {
        scene.setPlates(players([{ id: 's1', type: 'miso-soup' }], 2), 'p0');
        await wait(() => scene.ownItems.has('s1') && !scene.idle(), 'soup on the plate');
        hiddenAtLanding = !scene.ownPlate.visible;
        scene.land(scene.ownItems.get('s1'));

        await wait(() => scene.ownPlate.visible && firstShown !== null, 'platter laid');
      } finally {
        scene.fx.steam = steam;
        scene.fx.ripple = ripple;
        if (ownPlay) sfx.play = play;
        else delete sfx.play;
        scene.renderer.render = render;
        setReduced(true);
        container.style.cssText = 'position:fixed;inset:0';
        scene.resize();
      }
      scene.setPlates([], ''); scene.setHand([]);
      await settled();
      results.push({
        name: 'while the setting waits for the hero a landing soup starts no steam or sound, and the sticks then show on their rest',
        ok: hiddenAtLanding === true && calls.length === 0 && firstShown !== null && firstShown < 1e-3,
        hiddenAtLanding, calls: calls.join(), firstShown,
      });
    }

    // The window changes while the hero still fades out at the first deal: a phone turned before the table's first
    // seated frame (the platter then grows with the resumed match's dishes), or a desktop window nudged by a pixel
    // mid-glide. The hero belonged to the view before and goes at once, the seat's setting is laid, and from the first
    // frame after the change the camera and lens are where they come to rest (nothing eases in from the old view, with
    // the platter or its dishes off screen), and the chopsticks lie on their rest (moved with the grown platter).
    {
      const changed = {};
      // The nudge comes from a landing framed beside a form (an offset, zoomed view), which the seat's framing replaces.
      for (const [label, from, to, frames, form] of [
        ['turn', 'width:844px;height:390px', 'width:390px;height:844px', 0, false],
        ['nudge', 'width:1440px;height:900px', 'width:1439px;height:900px', 3, true],
      ]) {
        scene.setPlates([], ''); scene.setHand([]);
        container.style.cssText = `position:fixed;left:0;top:0;${from}`;
        scene.resize();
        await nextFrame();
        const box = scene.renderer.domElement.getBoundingClientRect();
        scene.setLandingOverlay(form ? { top: box.top + box.height * 0.12, formLeft: box.left + box.width * 0.55, formTop: box.top + box.height * 0.12 } : null);
        await wait(() => scene.heroAmount > 0.999, 'hero back before the change');
        await wait(() => !form || !scene.landingView.equals(new THREE.Vector3(0, 0, 1)), 'landing framed beside the form');
        setReduced(false);
        let first = null;
        const render = scene.renderer.render;
        try {
          const plate = Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, type: ['nigiri', 'tempura', 'maki-roll', 'dumpling', 'eel', 'tofu', 'sashimi', 'onigiri', 'temaki'][i], variant: i === 0 ? 1 : i === 2 ? 2 : i === 7 ? 1 : undefined }));
          scene.setPlates(players(plate, 2, [{ id: 'tk1', type: 'pudding' }, { id: 'tk2', type: 'green-tea-ice-cream' }]), 'p0');
          for (let i = 0; i < frames; i++) await nextFrame();
          const heroBefore = scene.heroGroup.visible;
          container.style.cssText = `position:fixed;left:0;top:0;${to}`;
          scene.renderer.render = function (...args) {
            if (first === null) {
              const offScreen = [...scene.ownItems.values()].filter((d) => {
                const at = d.root.getWorldPosition(new THREE.Vector3()).project(scene.camera);
                return at.x < -1 || at.x > 1 || at.y < -1 || at.y > 1;
              }).map((d) => d.id);
              // The platter's rim too: its world box's corners left and right of the screen's edges.
              const rim = new THREE.Box3().setFromObject(scene.ownPlateMesh);
              let rimX = 0;
              for (const x of [rim.min.x, rim.max.x]) for (const y of [rim.min.y, rim.max.y]) for (const z of [rim.min.z, rim.max.z]) {
                rimX = Math.max(rimX, Math.abs(new THREE.Vector3(x, y, z).project(scene.camera).x));
              }
              if (rimX > 1) offScreen.push(`rim ${rimX.toFixed(3)}`);
              first = { heroBefore, hero: scene.heroGroup.visible, laid: scene.ownPlate.visible, dishes: scene.ownItems.size, camPos: scene.camPos.clone(), fov: scene.camera.fov, offScreen, view: scene.landingView.clone(), sticksOff: +rigOffRest().toFixed(4) };
            }
            return render.apply(this, args);
          };
          scene.resize();
          await wait(() => first !== null, 'first frame after the change');
          scene.renderer.render = render;
          await new Promise((r) => setTimeout(r, 1500));
        } finally {
          scene.renderer.render = render;
          setReduced(true);
        }
        changed[label] = {
          heroBefore: first.heroBefore, hero: first.hero, laid: first.laid, dishes: first.dishes, offScreen: first.offScreen,
          drift: +first.camPos.distanceTo(scene.camPos).toFixed(4), lensLeft: +Math.abs(first.fov - scene.camera.fov).toFixed(3),
          framingLeft: +first.view.distanceTo(scene.landingView).toFixed(4), sticksOff: first.sticksOff,
        };
        scene.setLandingOverlay(null);
      }
      // The other way round: resized on the landing, then dealt before the next frame. The deal glides as ever (the
      // resize reframed the landing it left): on its first seated frame the hero still shows and the camera is on its way.
      {
        scene.setPlates([], ''); scene.setHand([]);
        container.style.cssText = 'position:fixed;left:0;top:0;width:1440px;height:900px';
        scene.resize();
        await nextFrame();
        await wait(() => scene.heroAmount > 0.999, 'hero back before the resize and deal');
        setReduced(false);
        // The stage's own observer reports the same change again a frame later: the glide goes on through it (the hero
        // still shows and the camera still moves a third of a second in, three frames at least).
        let first = null, tenth = null, seatedFrames = 0, frameAt = null, startedAt = null;
        const render = scene.renderer.render;
        scene.renderer.render = function (...args) {
          if (!scene.idle() && scene.tableTime !== frameAt) {
            frameAt = scene.tableTime;
            seatedFrames++;
            if (first === null) {
              first = { hero: scene.heroGroup.visible, camPos: scene.camPos.clone() };
              startedAt = scene.tableTime;
            }
            if (tenth === null && seatedFrames >= 3 && scene.tableTime - startedAt >= 0.33) tenth = { hero: scene.heroGroup.visible, camPos: scene.camPos.clone() };
          }
          return render.apply(this, args);
        };
        try {
          container.style.cssText = 'position:fixed;left:0;top:0;width:1439px;height:900px';
          scene.resize();
          scene.setPlates(players([], 2), 'p0');
          // (A glide cut short stops the frames early: no such frame then.)
          await wait(() => tenth !== null, 'a third of a second into the glide', 5000).catch(() => {});
          scene.renderer.render = render;
          await new Promise((r) => setTimeout(r, 1500));
        } finally {
          scene.renderer.render = render;
          setReduced(true);
        }
        changed.resizedThenDealt = { hero: first.hero, onItsWay: +first.camPos.distanceTo(scene.camPos).toFixed(4), heroAtTenth: tenth?.hero ?? false, onItsWayAtTenth: tenth ? +tenth.camPos.distanceTo(scene.camPos).toFixed(4) : 0 };
      }
      // Only the pixel ratio changes mid-glide (the window moved to a display of another scale): the view is the same, so
      // the glide goes on, the hero still showing a third of a second in.
      {
        scene.setPlates([], ''); scene.setHand([]);
        container.style.cssText = 'position:fixed;left:0;top:0;width:1440px;height:900px';
        scene.resize();
        await nextFrame();
        await wait(() => scene.heroAmount > 0.999, 'hero back before the ratio change');
        setReduced(false);
        let later = null, startedAt = null, frameAt = null, seatedFrames = 0;
        const ratio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
        const ratioWas = scene.renderer.getPixelRatio();
        const render = scene.renderer.render;
        scene.renderer.render = function (...args) {
          if (!scene.idle() && scene.tableTime !== frameAt) {
            frameAt = scene.tableTime;
            seatedFrames++;
            startedAt ??= scene.tableTime;
            if (seatedFrames === 3) {
              queueMicrotask(() => {
                Object.defineProperty(window, 'devicePixelRatio', { value: ratioWas > 1 ? 1 : 2, configurable: true });
                scene.resize();
              });
            }
            if (later === null && seatedFrames > 3 && scene.tableTime - startedAt >= 0.33) later = { hero: scene.heroGroup.visible, camPos: scene.camPos.clone(), ratio: scene.renderer.getPixelRatio() };
          }
          return render.apply(this, args);
        };
        try {
          scene.setPlates(players([], 2), 'p0');
          await wait(() => later !== null, 'a third of a second into the glide', 5000).catch(() => {});
          scene.renderer.render = render;
          await new Promise((r) => setTimeout(r, 1500));
        } finally {
          scene.renderer.render = render;
          if (ratio) Object.defineProperty(window, 'devicePixelRatio', ratio);
          else delete window.devicePixelRatio;
          setReduced(true);
        }
        changed.ratioOnly = { ratioWas, ratio: later?.ratio ?? null, hero: later?.hero ?? false, onItsWay: later ? +later.camPos.distanceTo(scene.camPos).toFixed(4) : 0 };
      }
      scene.setPlates([], ''); scene.setHand([]);
      container.style.cssText = 'position:fixed;inset:0';
      scene.resize();
      await settled();
      const good = (c) => c.heroBefore && !c.hero && c.laid && c.dishes === 9 && c.offScreen.length === 0 && c.drift < 0.01 && c.lensLeft < 0.01 && c.framingLeft < 1e-4 && c.sticksOff < 1e-3;
      results.push({
        name: 'the window changing while the hero still fades at the first deal: the hero goes, the setting is laid and the view is the new one at once',
        ok: good(changed.turn) && good(changed.nudge) && changed.resizedThenDealt.hero && changed.resizedThenDealt.onItsWay > 0.05 && changed.resizedThenDealt.heroAtTenth && changed.resizedThenDealt.onItsWayAtTenth > 0.05 &&
          changed.ratioOnly.ratio !== changed.ratioOnly.ratioWas && changed.ratioOnly.hero && changed.ratioOnly.onItsWay > 0.05, ...changed,
      });
    }

    // Only the pixel ratio changes with the table at rest (the window moved to a display of another scale, nothing
    // moving): resizing the buffers cleared the canvas, so a frame is drawn at once, and the loop rests again.
    {
      await settled();
      const ratio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
      const was = scene.renderer.getPixelRatio(), drawnAt = scene.framesDrawn;
      let now = was, drawn = false;
      try {
        Object.defineProperty(window, 'devicePixelRatio', { value: was > 1 ? 1 : 2, configurable: true });
        scene.resize();
        now = scene.renderer.getPixelRatio();
        drawn = await wait(() => scene.framesDrawn > drawnAt, 'a frame after the ratio change', 3000).then(() => true, () => false);
        await settled();
      } finally {
        if (ratio) Object.defineProperty(window, 'devicePixelRatio', ratio);
        else delete window.devicePixelRatio;
        scene.resize();
        await settled();
      }
      results.push({ name: 'a pixel-ratio change with the table at rest draws a frame, then rests', ok: now !== was && drawn && !scene.running, was, now, drawn });
    }

    // Dragging the window's edge: every refresh resizes the canvas (which clears it), and each is drawn on the very next
    // refresh rather than at the next 30 Hz slot, so the room never shows blank between them.
    {
      await settled();
      const css = container.style.cssText;
      let drags = 0, drawnEach = 0;
      try {
        for (let i = 1; i <= 12; i++) {
          container.style.cssText = `position:fixed;left:0;top:0;width:${1200 - i * 3}px;height:800px`;
          scene.resize();
          const before = scene.framesDrawn;
          // The scene's own callback for this refresh was asked for first, so it has run by the time this one does.
          await new Promise((r) => requestAnimationFrame(r));
          drags++;
          if (scene.framesDrawn > before) drawnEach++;
        }
      } finally {
        container.style.cssText = css;
        scene.resize();
        await settled();
      }
      results.push({ name: 'a canvas cleared by a resize is drawn on the next refresh, cap or not', ok: drags === 12 && drawnEach === 12, drags, drawnEach });
    }

    // A pair easing back to its rest after setting a dish down when the window is nudged by a pixel: it eases on (the
    // rest barely moved), never jumping onto the rest in one frame.
    {
      container.style.cssText = 'position:fixed;left:0;top:0;width:1440px;height:900px';
      scene.resize();
      await nextFrame();
      await calm([], [{ id: 'r1', type: 'nigiri', variant: 1 }, { id: 'r2', type: 'tempura' }], 2);
      scene.setCovered(false);
      await quiet();
      scene.setSelected('r1');
      await quiet();
      setReduced(false);
      let nudged = null, step = null, tip = null, maxStep = 0, frameAt = null, frameWas = null, leftAfter = null, took = null, allowed = null;
      const render = scene.renderer.render;
      scene.renderer.render = function (...args) {
        // Once a frame (the post chain draws several passes).
        if (scene.tableTime === frameAt) return render.apply(this, args);
        frameWas = frameAt;
        frameAt = scene.tableTime;
        const now = scene.stickPose.tip.clone();
        if (tip) {
          const moved = now.distanceTo(tip);
          if (nudged !== null && step === null) {
            step = +moved.toFixed(4);
            // Easing, the frame after takes no more of the way home than the ease does in that frame's time (7/s, over
            // however long the frame was); a jump takes all of it, or most.
            leftAfter = +poseApart(scene.stickPose, scene.restPose(restPose)).toFixed(4);
            took = +(1 - leftAfter / nudged).toFixed(4);
            allowed = +(1 - Math.exp(-7 * (scene.tableTime - frameWas)) + 0.1).toFixed(4);
          }
          else if (nudged === null) maxStep = Math.max(maxStep, moved);
        }
        tip = now;
        if (nudged === null && scene.heldId === null && !(scene.stepStarted && scene.steps[0]?.sticks) && poseApart(scene.stickPose, scene.restPose(restPose)) > 0.3) {
          nudged = +poseApart(scene.stickPose, scene.restPose(restPose)).toFixed(3);
          queueMicrotask(() => {
            container.style.width = '1439px';
            scene.resize();
          });
        }
        return render.apply(this, args);
      };
      try {
        scene.setPlates(players([{ id: 'r1', type: 'nigiri', variant: 1 }], 2), 'p0');
        scene.setHand([{ id: 'r2', type: 'tempura' }]);
        await wait(() => step !== null, 'the pair eased back with a nudge', 20000).catch(() => {});
      } finally {
        scene.renderer.render = render;
        setReduced(true);
        container.style.cssText = 'position:fixed;inset:0';
        scene.resize();
      }
      scene.setPlates([], ''); scene.setHand([]);
      await settled();
      results.push({
        name: 'a pair easing back to its rest goes on easing through a nudged window, not jumping onto the rest',
        ok: nudged !== null && took !== null && took <= allowed, easingWhenNudged: nudged, leftAfter, took, allowed, step, maxPlaybackStep: +maxStep.toFixed(4),
      });
    }

    // The lanterns' shadows keep the food's contact shadows attached (a larger depth or normal offset left bright gaps
    // under the hero's egg and salmon nigiri): every shadow-casting light keeps a small offset.
    {
      const casters = [];
      scene.scene.traverse((o) => { if (o.isLight && o.castShadow) casters.push({ bias: o.shadow.bias, normalBias: o.shadow.normalBias }); });
      // And the landing hero's platter (its widest part) takes the shadows its sushi casts.
      const parts = [];
      scene.heroDisplay.traverse((o) => { if (o.isMesh) parts.push(o); });
      const wide = (o) => { const b = new THREE.Box3().setFromObject(o); return (b.max.x - b.min.x) * (b.max.z - b.min.z); };
      const platter = parts.reduce((a, o) => (wide(o) > wide(a) ? o : a), parts[0]);
      const foodCasts = parts.filter((o) => o !== platter && o.castShadow).length;
      results.push({
        name: "the lanterns' shadows keep the food's contact shadows attached (small offsets; the hero's platter takes them)",
        ok: casters.length > 0 && casters.every((c) => Math.abs(c.bias) <= 1e-4 && c.normalBias <= 0.005) && !!platter?.receiveShadow && foodCasts > 0,
        casters, platterReceives: !!platter?.receiveShadow, foodCasts,
      });
    }

    // The idle hero shows only while the landing panels leave it room on screen (setLandingOverlay): covered by them, it
    // fades out on the idle table; given room again, it comes back.
    {
      const hero = scene.heroGroup;
      scene.setPlates([], ''); scene.setHand([]);
      await wait(() => scene.heroAmount > 0.999, 'hero back before the landing check');
      // Panels covering the whole screen: no room above or beside them.
      scene.setLandingOverlay({ top: window.innerHeight, formLeft: 0, formTop: 0 });
      await wait(() => !hero.visible, 'hero gone behind the landing panels');
      const hidden = !hero.visible && scene.heroAmount === 0;
      scene.setLandingOverlay(null);
      await wait(() => scene.heroAmount > 0.999, 'hero back with room');
      results.push({ name: 'the idle hero hides while the landing panels leave it no room, and comes back with room', ok: hidden && hero.visible, hidden });
      // The view moves the platter into the room the panels leave: left of a form over the right part of a wide screen,
      // below the header band; above a form across the bottom of a phone. Its on-screen box, from the display's world
      // bounds, clears both.
      // The hero display's on-screen box, from its world bounds.
      const heroScreen = (box) => {
        const world = new THREE.Box3().setFromObject(scene.heroDisplay);
        const screen = new THREE.Box2(), corner = new THREE.Vector3();
        for (const x of [world.min.x, world.max.x]) for (const y of [world.min.y, world.max.y]) for (const z of [world.min.z, world.max.z]) {
          corner.set(x, y, z).project(scene.camera);
          screen.expandByPoint(new THREE.Vector2(box.left + (1 + corner.x) * box.width / 2, box.top + (1 - corner.y) * box.height / 2));
        }
        return screen;
      };
      // Wholly inside the room the panels leave: on screen, below the band, and left of the form or above it.
      const inRoom = (screen, box, overlay) => {
        const right = overlay.formTop > overlay.top + 1 ? box.right : overlay.formLeft;
        const bottom = overlay.formTop > overlay.top + 1 ? overlay.formTop : box.bottom;
        return { inside: screen.min.x >= box.left - 1 && screen.max.x <= right + 1 && screen.min.y >= overlay.top - 1 && screen.max.y <= bottom + 1, right, bottom };
      };
      const fitIn = async (size, place) => {
        container.style.cssText = size;
        scene.resize();
        await settled();
        const box = scene.renderer.domElement.getBoundingClientRect();
        const overlay = place(box);
        scene.setLandingOverlay(overlay);
        await settled();
        // Shown there (fully, not hidden or faded because a form is present)...
        const fitted = hero.visible && scene.heroAmount > 0.999;
        const screen = heroScreen(box);
        scene.setLandingOverlay(null);
        await settled();
        // ...and wholly inside the room.
        const { inside, right, bottom } = inRoom(screen, box, overlay);
        return {
          ok: fitted && inside,
          fitted, left: +screen.min.x.toFixed(1), right: +screen.max.x.toFixed(1), roomRight: +right.toFixed(1),
          topEdge: +screen.min.y.toFixed(1), band: +overlay.top.toFixed(1), bottom: +screen.max.y.toFixed(1), roomBottom: +bottom.toFixed(1),
        };
      };
      try {
        const beside = await fitIn('position:fixed;inset:0', (box) => ({ top: box.top + box.height * 0.12, formLeft: box.left + box.width * 0.55, formTop: box.top + box.height * 0.12 }));
        const above = await fitIn('position:fixed;left:0;top:0;width:390px;height:844px', (box) => ({ top: box.top + box.height * 0.1, formLeft: box.left, formTop: box.top + box.height * 0.55 }));
        results.push({
          name: 'beside a landing form, or above one on a phone, the idle hero sits wholly in the room below the header band',
          ok: beside.ok && above.ok, beside, above,
        });
        // A phone turned from landscape to portrait on the landing, the panels re-flowing with it: the first frame drawn
        // after the turn already shows the hero in the room above the form, not easing in from the landscape view.
        // In normal motion: reduced motion's fast easing would all but hide a camera left easing. The landing camera
        // sways for ever then, so the scene never idles: the landscape view gets a while to come to its place instead.
        setReduced(false);
        container.style.cssText = 'position:fixed;left:0;top:0;width:844px;height:390px';
        scene.resize({ top: 39, formLeft: 464, formTop: 39 });
        await wait(() => scene.heroAmount > 0.999, 'hero shown in landscape');
        await new Promise((r) => setTimeout(r, 1500));
        container.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:844px';
        const portrait = { top: 84.4, formLeft: 0, formTop: 464.2 };
        let first = null;
        const render = scene.renderer.render;
        scene.renderer.render = function (...args) {
          if (!first) first = { shown: hero.visible, screen: heroScreen(scene.renderer.domElement.getBoundingClientRect()) };
          return render.apply(this, args);
        };
        try {
          scene.resize(portrait);
          await wait(() => first !== null, 'first frame after the turn');
        } finally { scene.renderer.render = render; }
        // Then shrunk to where the panels leave it no room (a short window with an error under the form): gone from the
        // first frame after, not drawn over the form while fading out.
        await wait(() => scene.heroAmount > 0.999, 'hero shown before the squeeze');
        let squeezed = null;
        scene.renderer.render = function (...args) {
          if (squeezed === null) squeezed = hero.visible;
          return render.apply(this, args);
        };
        try {
          container.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:285px';
          scene.resize({ top: 40, formLeft: 0, formTop: 72 });
          await wait(() => squeezed !== null, 'first frame after the squeeze');
        } finally {
          scene.renderer.render = render;
          setReduced(true);
        }
        scene.setLandingOverlay(null);
        container.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:844px';
        scene.resize();
        await settled();
        const turned = inRoom(first.screen, { left: 0, top: 0, right: 390, bottom: 844 }, portrait);
        results.push({
          name: 'turned to portrait on the landing, the very first frame shows the hero in the room above the form; squeezed out of room, it is gone at once',
          ok: first.shown && turned.inside && squeezed === false,
          squeezedShown: squeezed, shown: first.shown, left: +first.screen.min.x.toFixed(1), right: +first.screen.max.x.toFixed(1), topEdge: +first.screen.min.y.toFixed(1), bottom: +first.screen.max.y.toFixed(1), roomBottom: turned.bottom,
        });
      } finally {
        container.style.cssText = 'position:fixed;inset:0';
        scene.resize();
        await settled();
      }
    }

    // The app itself tells the table where its landing panels are: the real landing page (in a frame of its own) hands
    // the table its form's bounds, and again when the form moves.
    {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:800px;border:0;visibility:hidden';
      frame.srcdoc = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="app"></div>
        <script type="module">
          // The table's module exactly as the app imports it (the dev server may stamp its URL after an edit).
          const served = await (await fetch(${JSON.stringify(appPath)})).text();
          const { SushiScene } = await import(served.match(/from\\s*["']([^"']*\\/scene\\.ts[^"']*)["']/)[1]);
          const set = SushiScene.prototype.setLandingOverlay;
          const resize = SushiScene.prototype.resize;
          window.overlays = [];
          window.resized = [];
          SushiScene.prototype.setLandingOverlay = function (overlay) { window.overlays.push(overlay); return set.call(this, overlay); };
          // Each resize's bounds with the form's as they are at that moment (a transition may still be moving it).
          SushiScene.prototype.resize = function (...args) {
            window.resized.push({ overlay: args.length ? args[0] : 'kept', form: document.querySelector('#entry-form')?.getBoundingClientRect().toJSON() });
            return resize.apply(this, args);
          };
          await import(${JSON.stringify(appPath)});
        </script></body></html>`;
      let told = null;
      try {
        document.body.append(frame);
        const app = () => frame.contentWindow;
        const formBox = () => app()?.document.querySelector('#entry-form')?.getBoundingClientRect();
        const barBottom = () => app()?.document.querySelector('.topbar')?.getBoundingClientRect().bottom;
        // The form's corner, and a header band from below the toolbar, and below the headline while it shows, ending above
        // the form's foot (beside a wide form the heading may reach below the form's top).
        const fits = (overlay) => {
          const box = formBox(), bar = barBottom();
          // The headline shows unless the form covers it (judged from the boxes, not from what the app chose).
          const heading = app()?.document.querySelector('.hero-copy h1');
          const h = heading?.getBoundingClientRect();
          const covered = !!h && h.left + Math.max(h.width, heading.scrollWidth) > box.left && h.left < box.right && h.bottom > box.top && h.top < box.bottom;
          if (heading && covered !== (app().getComputedStyle(heading).opacity === '0')) return false;
          const headline = heading && !covered ? h.bottom : -Infinity;
          return !!overlay && typeof overlay === 'object' && !!box && bar !== undefined && Math.abs(overlay.formLeft - box.left) < 1 &&
            Math.abs(overlay.formTop - box.top) < 1 && overlay.top >= Math.max(bar, headline) - 1 && overlay.top < box.bottom - 1;
        };
        const matches = () => fits(app()?.overlays?.at(-1));
        await wait(() => matches(), 'the landing page tells the table its form', 30000).catch(() => {});
        const first = matches();
        // The frame narrows to a phone: the form moves under the heading, and the table is told again, the resize itself
        // already carrying the new bounds (its first frame lays the view out for them).
        const resizes = app()?.resized?.length ?? 0;
        frame.style.width = '390px'; frame.style.height = '844px';
        await wait(() => matches() && app().overlays.at(-1).formLeft < 50 && app().resized.length > resizes, 'told again after the form moved', 10000).catch(() => {});
        const resizedWith = app()?.resized?.[resizes];
        const again = matches();
        const freshOnResize = !!resizedWith && typeof resizedWith.overlay === 'object' && !!resizedWith.overlay && !!resizedWith.form &&
          Math.abs(resizedWith.overlay.formLeft - resizedWith.form.left) < 1 && Math.abs(resizedWith.overlay.formTop - resizedWith.form.top) < 1 && resizedWith.overlay.formLeft < 50;
        // The heading grows at the same window size (as a longer line would): the header band reaches lower, and the table
        // is told by the panels' own resize, not the window's.
        const heading = app()?.document.querySelector('.hero-copy h1');
        const before = app()?.overlays?.at(-1);
        if (heading) heading.style.paddingBottom = '80px';
        const reflow = () => matches() && app().overlays.at(-1) !== before && app().overlays.at(-1).top > (before?.top ?? 0) + 40;
        await wait(reflow, 'told after the panels changed', 10000).catch(() => {});
        const reflowed = reflow();
        // The form itself grows at the same size (an error line under it): the table is told of its new bounds.
        const form = app()?.document.querySelector('#entry-form');
        const formWas = formBox();
        const formOverlays = app()?.overlays?.length ?? 0;
        if (form) form.style.paddingBottom = '60px';
        const formTold = () => matches() && app().overlays.length > formOverlays && formBox()?.height > (formWas?.height ?? 0) + 40;
        await wait(formTold, 'told after the form grew', 10000).catch(() => {});
        const grown = formTold();
        // A short phone window with the grown form: the form covers the headline, which hides (the band starts below
        // the toolbar).
        frame.style.width = '320px'; frame.style.height = '390px';
        const headingCovered = () => {
          const h = app()?.document.querySelector('.hero-copy h1')?.getBoundingClientRect(), f = formBox();
          return !!h && !!f && h.bottom > f.top && h.top < f.bottom && h.right > f.left && h.left < f.right;
        };
        await wait(() => matches() && headingCovered(), 'told at the short window', 10000).catch(() => {});
        const short = { covered: headingCovered(), told: matches() };
        told = { first, again, reflowed, formTold: grown, short, freshOnResize, calls: app()?.overlays?.length ?? 0, last: app()?.overlays?.at(-1) ?? null, resizedWith: resizedWith ?? null };
      } finally {
        frame.remove();
      }
      results.push({ name: "the landing page tells the table where its form is, and again when it moves", ok: told.first && told.again && told.reflowed && told.formTold && told.short.covered && told.short.told && told.freshOnResize, ...told });
    }

    // Sitting down from the landing eases the framing a form gave it and the lens with the camera's glide: on the first
    // seated frame neither has jumped to the seat's yet (the hero is still fading then). The framing at full size with a
    // form over the right part (it moves and zooms the view there); the lens in a short landscape window, where the
    // seat's differs from the landing's.
    {
      // How far the landing view is from the plain one.
      const off = () => Math.abs(scene.landingView.x) + Math.abs(scene.landingView.y) + Math.abs(1 - scene.landingView.z);
      const sitDown = async (size, form) => {
        container.style.cssText = size;
        scene.resize();
        scene.setPlates([], ''); scene.setHand([]);
        const box = scene.renderer.domElement.getBoundingClientRect();
        scene.setLandingOverlay(form ? { top: box.top + box.height * 0.12, formLeft: box.left + box.width * 0.55, formTop: box.top + box.height * 0.12 } : null);
        // A frame or two first: the camera only starts moving once a frame has seen the new framing.
        await nextFrame();
        await wait(() => scene.heroAmount > 0.999 && !scene.cameraMoving, 'landing framed');
        const framed = { off: off(), fov: scene.camera.fov };
        let first = null;
        // Every frame whose projection (framing or lens) changed reports the look again, its last step too: the
        // private-tray redaction follows the drawn centre ray.
        let reported = false, unreported = 0;
        const view = () => [scene.landingView.x, scene.landingView.y, scene.landingView.z, scene.camera.fov].join();
        let projection = view();
        // The drawn projection is the one the lens and the landing framing give on every frame (no stale projection
        // matrix, no offset left behind), rebuilt here from them as applyLandingView sets it.
        const expected = new THREE.PerspectiveCamera();
        const rebuild = () => {
          expected.copy(scene.camera);
          const v = scene.landingView, aspect = scene.camera.aspect;
          if (v.x === 0 && v.y === 0 && v.z === 1) expected.clearViewOffset();
          else expected.setViewOffset(aspect, 1, v.x * aspect, v.y, aspect / v.z, 1 / v.z);
          expected.updateProjectionMatrix();
          return expected;
        };
        // Each look report aims along the ray through the drawn centre dot, also while the framing is off centre (where
        // the camera's forward axis points elsewhere), and tells the table what the view along that ray is on: a report
        // judged along the forward axis could call the private tray something else and share the pitch. The expected
        // answer is the table's own judgement for a camera looking straight along the drawn ray. The seat looks down by
        // 0.2 from the first seated frame, so that during the glide the two rays disagree about the tray (about 15 reports
        // at 1440x900 at 60 Hz).
        let staleLens = 0, offCentre = 0, misaimed = 0, trayApart = 0, leaked = 0, lastOnTray = null;
        const caster = new THREE.Raycaster(), forward = new THREE.Vector3(), eye = new THREE.Vector3();
        const centre = new THREE.Vector2(0, 0);
        const onLook = scene.options.onLook;
        scene.options.onLook = (look, at, onTray) => { lastOnTray = onTray; };
        const render = scene.renderer.render;
        const report = scene.reportLook;
        const along = new THREE.PerspectiveCamera();
        const judged = (origin, direction) => {
          along.copy(scene.camera);
          along.clearViewOffset();
          along.position.copy(origin);
          along.lookAt(origin.clone().add(direction));
          along.updateMatrixWorld();
          const camera = scene.camera;
          scene.camera = along;
          try { report.call(scene); } finally { scene.camera = camera; }
          return lastOnTray;
        };
        scene.reportLook = function (...args) {
          reported = true;
          const out = report.apply(this, args);
          const told = lastOnTray;
          caster.setFromCamera(centre, rebuild());
          scene.camera.getWorldDirection(forward);
          scene.camera.getWorldPosition(eye);
          if (caster.ray.direction.angleTo(forward) > 1e-3) offCentre++;
          if (scene.lookRay.direction.angleTo(caster.ray.direction) > 1e-4 || scene.lookRay.origin.distanceTo(caster.ray.origin) > 1e-4) misaimed++;
          const drawn = judged(caster.ray.origin.clone(), caster.ray.direction.clone());
          if (told !== drawn) leaked++;
          if (drawn !== judged(eye.clone(), forward.clone())) trayApart++;
          lastOnTray = told;
          return out;
        };
        // Seated, each frame takes off at most a share of what is left of the framing and of the lens (an eased step
        // removes at most about half at the longest frame step), never the rest in one jump; the last hundredth may snap.
        let left = null, jumps = 0;
        // The camera's place and aim point too, per seated frame from the landing's (judged once it has come to rest).
        const path = [{ pos: scene.camPos.clone(), look: scene.camLook.clone() }];
        scene.renderer.render = function (...args) {
          if (!scene.idle()) {
            const now = { off: off(), fov: Math.abs(scene.camera.fov - scene.layout.fov) };
            // The first seated frame steps from the landing's framing and lens.
            const was = left ?? { off: framed.off, fov: Math.abs(framed.fov - scene.layout.fov) };
            if ((was.off > 0.01 && now.off < 0.4 * was.off) || (was.fov > 0.05 && now.fov < 0.4 * was.fov)) jumps++;
            left = now;
            path.push({ pos: scene.camPos.clone(), look: scene.camLook.clone() });
          }
          if (!first && !scene.idle()) {
            first = { off: off(), fov: scene.camera.fov, seatFov: scene.layout.fov };
            scene.turn({ yaw: 0, pitch: -0.2 });
          }
          const now = view();
          if (now !== projection && !reported) unreported++;
          projection = now;
          reported = false;
          if (!rebuild().projectionMatrix.equals(scene.camera.projectionMatrix)) staleLens++;
          return render.apply(this, args);
        };
        try {
          scene.setPlates(players([], 2), 'p0');
          await wait(() => first !== null, 'first seated frame');
          await nextFrame();
          await wait(() => !scene.cameraMoving, 'seated camera at rest');
        } finally {
          scene.renderer.render = render;
          scene.reportLook = report;
          scene.options.onLook = onLook;
        }
        // No frame takes more than 60% of what is left of the camera's way or of its aim point's either.
        const end = path.at(-1);
        for (let i = 1; i < path.length; i++) {
          for (const key of ['pos', 'look']) {
            const was = path[i - 1][key].distanceTo(end[key]), now = path[i][key].distanceTo(end[key]);
            if (was > 0.01 && now < 0.4 * was) jumps++;
          }
        }
        const rested = off() === 0 && scene.camera.fov === scene.layout.fov && unreported === 0 && staleLens === 0 && misaimed === 0 && leaked === 0 && jumps === 0;
        scene.setLandingOverlay(null);
        scene.setPlates([], '');
        return { framed, first, rested, unreported, staleLens, offCentre, misaimed, trayApart, leaked, jumps };
      };
      setReduced(false);
      try {
        // A fixed desktop size, whatever the browser's window: the look-down below makes the two rays disagree there.
        const framing = await sitDown('position:fixed;left:0;top:0;width:1440px;height:900px', true);
        const lens = await sitDown('position:fixed;left:0;top:0;width:640px;height:320px', false);
        const framingEases = framing.framed.off > 0.05 && framing.first.off > 0.01 && framing.offCentre > 0 && framing.trayApart > 0 && framing.rested;
        const lensDiffers = Math.abs(lens.framed.fov - lens.first.seatFov) > 0.5;
        const lensEases = lensDiffers && Math.abs(lens.first.fov - lens.first.seatFov) > 0.05 && lens.rested;
        results.push({
          name: 'sitting down from the landing eases its framing and the lens with the glide',
          ok: framingEases && lensEases,
          framing: { unreported: framing.unreported, staleLens: framing.staleLens, offCentre: framing.offCentre, misaimed: framing.misaimed, trayApart: framing.trayApart, leaked: framing.leaked, jumps: framing.jumps },
          lens: { unreported: lens.unreported, staleLens: lens.staleLens, misaimed: lens.misaimed, leaked: lens.leaked, jumps: lens.jumps },
          framedOff: +framing.framed.off.toFixed(3), firstOff: +framing.first.off.toFixed(3), landingFov: +lens.framed.fov.toFixed(2), firstFov: +lens.first.fov.toFixed(2), seatFov: +lens.first.seatFov.toFixed(2),
        });
      } finally {
        setReduced(true);
        container.style.cssText = 'position:fixed;inset:0';
        scene.resize();
        await settled();
      }
    }

    // renderer.info counts a geometry from its first draw: each pass also records what it first drew (three.js listens
    // for a geometry's disposal when it uploads it), so a difference between passes names its source.
    const counts = [], uploads = [];
    const proto = THREE.BufferGeometry.prototype, own = Object.prototype.hasOwnProperty.call(proto, 'addEventListener');
    const addEvent = proto.addEventListener;
    let drawn = [];
    proto.addEventListener = function (type, fn) {
      if (type === 'dispose') drawn.push(this.type);
      return addEvent.call(this, type, fn);
    };
    try {
      for (let i = 0; i < 3; i++) {
        drawn = [];
        scene.setPlates([], ''); scene.setHand([]); await settled();
        await update([{ id: 'k', type: 'pudding' }], [], 2, [{ id: 'kd', type: 'pudding' }]);
        counts.push(scene.renderer.info.memory.geometries);
        uploads.push(drawn.join(','));
      }
    } finally {
      if (own) proto.addEventListener = addEvent;
      else delete proto.addEventListener;
    }
    results.push({ name: 'seat resources stay bounded across matches', ok: counts.every(n => n === counts[0]), geometries: counts, firstDrawnPerPass: uploads });

    // Metadata survives face changes: a takeout box drops over a flipped dish; a special order shows its copy.
    await update([{ id: 't', type: 'tempura' }, { id: 's', type: 'special-order', as: { type: 'eel' } }], [], 2);
    await update([{ id: 't', type: 'tempura', flipped: true }, { id: 's', type: 'special-order', as: { type: 'eel' } }], [], 2);
    results.push({ name: 'flipped and special-order faces', ok: scene.ownItems.get('t')?.key.startsWith('flipped') && scene.ownItems.get('s')?.key === 'eel::so' });

    // Callers that only show plates (the recipe harnesses) leave `desserts` out: no kept desserts, nothing thrown.
    {
      let error = null;
      try {
        scene.setPlates([{ id: 'p0', name: 'Me', played: [{ id: 'nd', type: 'tofu' }] }, { id: 'p1', name: 'Guest', played: [{ id: 'nd1', type: 'eel' }] }], 'p0');
        await settled();
      } catch (e) { error = String(e); }
      results.push({ name: 'players without desserts show their plates', ok: error === null && scene.ownItems.has('nd') && scene.ownKept.size === 0, error });
    }

    scene.dispose();

    // Normal motion: views arriving faster than the choreography never leave the table trailing the game.
    scene = make(false);
    // A table that arrives before the first frame (a page opened mid-game) shows no lobby hero, not even fading out:
    // without the guard, one frame in normal motion (at most MAX_DT) leaves heroAmount at e^-1 or more: still drawn.
    let heroOnFirstFrame = null;
    const firstRender = scene.renderer.render;
    scene.renderer.render = function (...args) {
      if (heroOnFirstFrame === null) heroOnFirstFrame = scene.heroGroup.visible;
      return firstRender.apply(this, args);
    };
    const hands = Array.from({ length: 9 }, (_, t) => Array.from({ length: 9 - t }, (_, k) => ({ id: `t${t}k${k}`, type: k % 2 ? 'nigiri' : 'miso-soup', variant: 2 })));
    scene.setPlates(players([], 4), 'p0');
    scene.setHand(hands[0]);
    scene.setCovered(false);
    try {
      await wait(() => heroOnFirstFrame !== null, 'first frame');
    } finally { scene.renderer.render = firstRender; }
    results.push({ name: 'a table set before the first frame shows no lobby hero', ok: heroOnFirstFrame === false, heroOnFirstFrame });
    await wait(() => scene.steps.length === 0 && scene.trayDishes.size === 9, 'first hand');
    const played = [];
    let last = 0;
    // Tray dishes are only swapped under a closed dome, also when the queue is sped up or fast-forwarded. Several beats
    // can run inside one frame, so record the dome at the moment each full-size tray dish is dropped (passing hands).
    const swapsWhileOpen = [];
    const drop = scene.dropDish;
    scene.dropDish = function (d) {
      const open = this.ownTray()?.domeOpen ?? 0;
      if (d.plate && d.scale > 0.5 && open > 0.02) swapsWhileOpen.push({ id: d.id, open: +open.toFixed(2) });
      return drop.call(this, d);
    };
    for (let t = 1; t < hands.length; t++) {
      played.push(hands[t - 1][0]);
      scene.setPlates(players(played.map((c) => ({ ...c })), 4), 'p0');
      scene.setHand(hands[t]);
      last = performance.now();
      await new Promise((r) => setTimeout(r, 120));
    }
    await wait(() => scene.steps.length === 0, 'backlog drains');
    delete scene.dropDish;
    // Eight turns of choreography (about 30 s) queued within a second: the table catches up a few seconds after the last view.
    const drained = performance.now() - last;
    const trayIds = [...scene.trayDishes.keys()].sort().join();
    results.push({
      name: 'rapid views coalesce: the queue drains quickly and shows the latest hand', ok: drained < 8000 && swapsWhileOpen.length === 0 && trayIds === hands.at(-1).map((c) => c.id).sort().join() && played.every((c) => scene.ownItems.get(c.id) && !scene.ownItems.get(c.id).awaiting) && scene.carried.size === 0,
      drainedAfterLastViewMs: Math.round(drained), swapsWhileOpen: swapsWhileOpen.slice(0, 3),
    });
    // Leaving mid-carry (normal motion, so the carry spans many frames) clears everything; a reused card id works.
    for (const count of [2, 6]) {
      await calm([], [{ id: 'n', type: 'nigiri', variant: 2 }], count);
      scene.setCovered(false);
      await quiet();
      scene.setPlates(players([{ id: 'n', type: 'nigiri', variant: 2 }], count), 'p0');
      scene.setHand([]);
      // Leave while the dish is in the air between the tray and the plate.
      await wait(() => scene.carried.size > 0, 'carry in flight');
      // The idle restaurant (no seats) keeps its belt turning, so wait for the queue rather than for stillness.
      scene.setPlates([], ''); scene.setHand([]);
      await wait(() => scene.steps.length === 0 && !scene.pendingPlates && !scene.pendingHand, 'left the table');
      const cleared = scene.transferring.size === 0 && scene.carried.size === 0 && scene.heldId === null && scene.steps.length === 0;
      await calm([], [{ id: 'n', type: 'nigiri', variant: 2 }], count);
      await calm([{ id: 'n', type: 'nigiri', variant: 2 }], [], count);
      results.push({ name: `leave ${count}-seat transfer then reuse card id`, ok: cleared && scene.ownItems.get('n')?.root.parent === scene.ownPlate && !scene.ownItems.get('n').awaiting });
    }

    // Desserts (normal motion, so the hop spans several frames): picked onto the plate, carried to the board at round end, kept through later rounds, gone on rematch.
    scene.setPlates([], ''); scene.setHand([]);
    await wait(() => scene.steps.length === 0 && !scene.pendingPlates && !scene.pendingHand, 'left the table');
    await calm([], [{ id: 'd1', type: 'pudding' }, { id: 'x', type: 'tempura' }], 3);
    scene.setCovered(false);
    await quiet();
    await calm([{ id: 'd1', type: 'pudding' }], [{ id: 'x', type: 'tempura' }], 3, [], [[{ id: 'o1', type: 'pudding' }]]);
    const onPlate = scene.ownItems.get('d1');
    scene.setPlates(players([], 3, [{ id: 'd1', type: 'pudding' }], []).map((p, i) => i === 1 ? { ...p, desserts: [{ id: 'o1', type: 'pudding' }] } : p), 'p0');
    scene.setHand([]);
    await wait(() => !scene.pendingPlates, 'round end applied');
    const flying = scene.ownKept.get('d1');
    const hop = flying?.flight !== null && flying?.flight !== undefined;
    await quiet();
    const opp = [...scene.seats.values()].find((s) => s.playerId === 'p1');
    const kept = scene.ownKept.get('d1');
    results.push({ name: 'round end carries desserts from the plate to the kept board', ok: hop && !!onPlate && !scene.ownItems.has('d1') && kept?.root.parent === scene.ownBoard && kept.scale > 0.99 && opp?.kept.get('o1')?.root.parent === opp.board && !scene.leavingDishes.has(kept) });
    const sameKept = scene.ownKept.get('d1');
    // (Desserts only ever grow within a match: the opponent keeps its pudding too.)
    const oppKept = [[{ id: 'o1', type: 'pudding' }]];
    await calm([], [{ id: 'd1x', type: 'tofu' }], 3, [{ id: 'd1', type: 'pudding' }], [], oppKept);
    await calm([{ id: 'r2', type: 'green-tea-ice-cream' }], [], 3, [{ id: 'd1', type: 'pudding' }], [], oppKept);
    await calm([], [], 3, [{ id: 'd1', type: 'pudding' }, { id: 'r2', type: 'green-tea-ice-cream' }], [], oppKept);
    results.push({ name: 'kept desserts persist across rounds and new ones join', ok: scene.ownKept.get('d1') === sameKept && scene.ownKept.size === 2 && scene.ownKept.get('r2')?.root.parent === scene.ownBoard });
    scene.setPlates([], ''); scene.setHand([]);
    await wait(() => scene.steps.length === 0 && !scene.pendingPlates && !scene.pendingHand, 'left the table');
    await calm([], [], 3);
    results.push({ name: 'rematch or leave clears kept desserts', ok: scene.ownKept.size === 0 && [...scene.seats.values()].every((s) => s.kept.size === 0) });

    // A dessert played on the round's last turn goes straight to the kept desserts (no view shows it on the plate): the
    // held dish is carried to the dessert tray; it is not dissolved and no second model shows meanwhile.
    {
      await calm([], [{ id: 'e1', type: 'pudding' }, { id: 'e2', type: 'tempura' }], 3);
      scene.setCovered(false);
      await quiet();
      scene.setSelected('e1');
      await quiet();
      const d = scene.trayDishes.get('e1');
      let dissolved = false, carried = false, twins = 0, on = true;
      const watch = () => {
        const original = scene.trayDishes.get('e1') === d || scene.carried.has(d.food);
        if (scene.trayDishes.get('e1') === d && d.scaleTarget === 0) dissolved = true;
        if (scene.carried.has(d.food)) carried = true;
        const k = scene.ownKept.get('e1');
        if (original && k && !k.awaiting && k.holder.visible) twins++;
        if (on) afterFrame(watch);
      };
      afterFrame(watch);
      // main.ts order: hand, plates, then the selection.
      scene.setHand([]);
      scene.setPlates(players([], 3, [{ id: 'e1', type: 'pudding' }]), 'p0');
      scene.setSelected(null);
      await quiet();
      on = false;
      const k = scene.ownKept.get('e1');
      results.push({ name: 'a dessert played on the last turn is carried to the kept desserts', ok: carried && !dissolved && twins === 0 && k?.root.parent === scene.ownBoard && !k.awaiting && k.scale > 0.99 && !scene.trayDishes.has('e1') && scene.carried.size === 0, carried, dissolved, twins });
      scene.setPlates([], ''); scene.setHand([]);
      await wait(() => scene.steps.length === 0 && !scene.pendingPlates && !scene.pendingHand, 'left the table');
    }

    // A new seat order (someone leaves, seats reshuffle) resets the draft, but the hand is unchanged, so main.ts does
    // not resend it: the tray refills from the hand it was showing.
    {
      await calm([], [{ id: 'q1', type: 'tempura' }, { id: 'q2', type: 'tofu' }], 3);
      const seats = players([], 3);
      scene.setPlates([seats[1], seats[0], seats[2]], 'p0');
      await quiet();
      const tray = [...scene.trayDishes.keys()].sort().join();
      results.push({ name: 'a new seat order keeps the hand on the tray', ok: tray === 'q1,q2', tray });
    }

    // A soup carried to the plate lands with its ripple (the plate dish is shown before its landing response).
    {
      await calm([], [{ id: 'v1', type: 'miso-soup' }, { id: 'v2', type: 'tempura' }], 2);
      scene.setCovered(false);
      await quiet();
      let ripples = 0, on = true;
      const watch = () => {
        const t = scene.ownItems.get('v1');
        if (t) ripples = Math.max(ripples, scene.fx.ripples.filter((r) => r.mesh.parent === t.food).length);
        if (on) afterFrame(watch);
      };
      afterFrame(watch);
      scene.setPlates(players([{ id: 'v1', type: 'miso-soup' }], 2), 'p0');
      scene.setHand([{ id: 'v2', type: 'tempura' }]);
      await quiet();
      on = false;
      results.push({ name: 'a soup carried to the plate lands with a ripple', ok: ripples > 0, ripples });
    }

    // Reveal while holding the pick (the UI clears its selection in the same view): the sticks keep the dish up and
    // carry it, instead of setting it down, going back to the rest and picking it up again.
    await calm([], [{ id: 'g1', type: 'green-tea-ice-cream' }, { id: 'g2', type: 'miso-soup' }], 2);
    scene.setCovered(false);
    await quiet();
    scene.setSelected('g1');
    await quiet();
    // Sample the held dish's lift every frame from before the reveal until it leaves its plate.
    const lifts = [];
    const probe = () => {
      const d = scene.trayDishes.get('g1');
      if (d && scene.carried.size === 0) {
        lifts.push(d.lift * d.base);
        afterFrame(probe);
      }
    };
    probe();
    await nextFrame();
    scene.setSelected(null);
    scene.setPlates(players([{ id: 'g1', type: 'green-tea-ice-cream' }], 2), 'p0');
    scene.setHand([{ id: 'g3', type: 'tempura' }, { id: 'g4', type: 'tofu' }]);
    await quiet();
    results.push({ name: 'a held pick is carried straight to the plate at the reveal', ok: lifts.length > 0 && Math.min(...lifts) > 0.15 && scene.ownItems.has('g1') && !scene.ownItems.get('g1').awaiting, lowestLift: lifts.length ? +Math.min(...lifts).toFixed(3) : null });

    // Lifting and setting down a selected dish: while the sticks hold it, their tips are on its grip every frame.
    {
      await calm([], [{ id: 'l1', type: 'nigiri', variant: 2 }, { id: 'l2', type: 'green-tea-ice-cream' }], 2);
      scene.setCovered(false);
      await quiet();
      for (const id of ['l1', 'l2']) {
        const d = scene.trayDishes.get(id);
        let worst = 0, samples = 0, on = true;
        const pose = { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 };
        const follow = () => {
          // Only while the dish is up in the sticks (lifting, holding, lowering): once it is down it wobbles on its
          // plate as the sticks open.
          if (scene.heldId === id && scene.steps.length > 0 && d.lift > 1e-4) {
            scene.gripPose(d, false, 0, pose);
            worst = Math.max(worst, pose.tip.distanceTo(scene.stickPose.tip));
            samples++;
          }
          if (on) afterFrame(follow);
        };
        afterFrame(follow);
        scene.setSelected(id);
        await quiet();
        scene.setSelected(null);
        await quiet();
        on = false;
        results.push({ name: `the sticks stay on the grip while lifting and lowering (${d.traits.grip.mode})`, ok: samples > 2 && worst < 0.01, samples, worstTipOffset: +worst.toFixed(4) });
      }
    }

    // Picked again while it is being set down: the dish goes back up in the sticks instead of staying on its plate.
    {
      await calm([], [{ id: 'r1', type: 'nigiri', variant: 2 }, { id: 'r2', type: 'tofu' }], 2);
      scene.setCovered(false);
      await quiet();
      const d = scene.trayDishes.get('r1');
      scene.setSelected('r1');
      await quiet();
      const up = d.lift * d.base;
      scene.setSelected(null);
      // Reselect on the first frame of the set-down (before the sticks open).
      await new Promise((resolve, reject) => {
        const t0 = performance.now();
        const tick = () => {
          if (scene.heldId === 'r1' && d.lift > 0 && d.lift * d.base < up - 1e-4) resolve();
          else if (performance.now() - t0 > 5000) reject(new Error('Timed out: setting down'));
          else afterFrame(tick);
        };
        afterFrame(tick);
      });
      scene.setSelected('r1');
      await quiet();
      const lift = d.lift * d.base;
      results.push({ name: 'a dish picked again while it is set down goes back up', ok: up > 0.1 && scene.heldId === 'r1' && Math.abs(lift - up) < 1e-3, up: +up.toFixed(3), lift: +lift.toFixed(3) });
      scene.setSelected(null);
      await quiet();
    }

    // Carrying: the tips stay on the dish's grip all the way from the tray to the plate.
    {
      await calm([], [{ id: 'k1', type: 'nigiri', variant: 2 }, { id: 'k2', type: 'miso-soup' }], 2);
      scene.setCovered(false);
      await quiet();
      const source = scene.trayDishes.get('k1');
      let worst = 0, samples = 0, on = true;
      const pose = { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 };
      const follow = () => {
        if (scene.carried.has(source.food) && scene.steps[0]?.sticks) {
          scene.gripPose(source, false, 0, pose);
          worst = Math.max(worst, pose.tip.distanceTo(scene.stickPose.tip));
          samples++;
        }
        if (on) afterFrame(follow);
      };
      afterFrame(follow);
      scene.setPlates(players([{ id: 'k1', type: 'nigiri', variant: 2 }], 2), 'p0');
      scene.setHand([{ id: 'k2', type: 'miso-soup' }]);
      await quiet();
      on = false;
      results.push({ name: 'the sticks hold the dish throughout the carry', ok: samples > 2 && worst < 0.01 && scene.ownItems.has('k1'), samples, worstTipOffset: +worst.toFixed(4) });
    }

    // A card that leaves the plate before its dish is lifted (miso discarded after the bonus choices): the dish
    // dissolves in the sticks; nothing is carried to a slot that no longer exists.
    {
      await calm([], [{ id: 'm1', type: 'miso-soup' }, { id: 'm2', type: 'tempura' }], 2);
      scene.setCovered(false);
      await quiet();
      let carriedEver = 0, on = true;
      const spy = () => { carriedEver = Math.max(carriedEver, scene.carried.size); if (on) afterFrame(spy); };
      afterFrame(spy);
      scene.setPlates(players([{ id: 'm1', type: 'miso-soup' }], 2), 'p0');
      scene.setHand([{ id: 'm2', type: 'tempura' }]);
      await nextFrame();
      scene.setPlates(players([], 2), 'p0');
      await quiet();
      on = false;
      results.push({ name: 'a transfer whose card vanished is abandoned in place', ok: carriedEver === 0 && !scene.trayDishes.has('m1') && !scene.ownItems.has('m1') && scene.transferring.size === 0 && scene.heldId === null, carriedEver });
    }

    // Two players pick miso: the reveal never shows the soup on the plate, and the UI clears its selection in the same
    // view as the new hand (or the empty hand at the round end). The held soup dissolves in the sticks; it is never set
    // back on the tray first.
    for (const next of [[{ id: 'c3', type: 'tempura' }, { id: 'c4', type: 'tofu' }], []]) {
      await calm([], [{ id: 'c1', type: 'miso-soup' }, { id: 'c2', type: 'tempura' }], 2);
      scene.setCovered(false);
      await quiet();
      scene.setSelected('c1');
      await quiet();
      const d = scene.trayDishes.get('c1');
      let lowest = Infinity, dissolved = false, on = true;
      const watch = () => {
        if (scene.trayDishes.get('c1') === d) {
          lowest = Math.min(lowest, d.lift * d.base);
          if (d.scaleTarget === 0) dissolved = true;
        }
        if (on) afterFrame(watch);
      };
      afterFrame(watch);
      // main.ts order: hand, plates, then the selection.
      scene.setHand(next);
      scene.setPlates(players([], 2), 'p0');
      scene.setSelected(null);
      await quiet();
      on = false;
      results.push({ name: `a clashing miso dissolves in the sticks (${next.length ? 'hands pass' : 'round end'})`, ok: lowest > 0.15 && dissolved && !scene.trayDishes.has('c1') && scene.heldId === null && !scene.ownItems.has('c1'), lowestLift: Number.isFinite(lowest) ? +lowest.toFixed(3) : null, dissolved });
    }

    // After a clashing pick dissolves in the sticks at a pass, the sticks rise out of the tray and go home: their bodies
    // never touch the tray (its rim, its floor) or the cloche closing for the pass. Picks at both ends and the middle.
    {
      const types = ['miso-soup', 'sashimi', 'edamame', 'tempura', 'miso-soup', 'tofu', 'onigiri', 'eel', 'tea', 'miso-soup'];
      const touches = [];
      for (const pick of [0, 4, 9]) {
        const hand = types.map((type, i) => ({ id: `dh${pick}-${i}`, type }));
        await calm([], hand, 2);
        scene.setCovered(false);
        await quiet();
        scene.setSelected(hand[pick].id);
        await quiet();
        const own = scene.ownTray();
        const parts = [...own.root.children.filter((c) => c.isMesh), own.dome.children.find((c) => c.isMesh && c.geometry.type === 'LatheGeometry')];
        const shell = parts[parts.length - 1], side = shell.material.side;
        shell.material.side = THREE.DoubleSide;
        let frames = 0, touching = 0, on = true;
        const sample = () => {
          if (!on) return;
          if (scene.ownTray() === own && scene.heldId === null) {
            frames++;
            own.root.updateWorldMatrix(true, true);
            if (parts.some((m) => bodyHits(scene.stickPose, { food: m }).length)) touching++;
          }
          afterFrame(sample);
        };
        afterFrame(sample);
        scene.setHand([{ id: `dn${pick}`, type: 'eel' }]);
        scene.setPlates(players([], 2, [], [[{ id: `do${pick}`, type: 'miso-soup' }]]), 'p0');
        scene.setSelected(null);
        await quiet();
        on = false;
        shell.material.side = side;
        touches.push({ pick, frames, touching });
      }
      results.push({ name: 'sticks leave the tray cleanly after a clashing pick dissolves at a pass', ok: touches.every((t) => t.frames > 3 && t.touching === 0), touches });
    }

    // Steam never shows under a closed cloche: dishes arriving under it, or a soup set down just before it closes.
    {
      const wisps = () => scene.fx.wisps.filter((w) => w.anchor).length + scene.fx.ripples.filter((r) => r.mesh.parent).length;
      scene.setCovered(true);
      await calm([], [{ id: 's1', type: 'miso-soup' }, { id: 's2', type: 'tea' }], 3);
      const underClosed = wisps();
      // Lifting the cloche releases steam that stays visible while it rises.
      let opened = 0, on = true;
      const watchSteam = () => { opened = Math.max(opened, scene.fx.wisps.filter((w) => w.anchor && w.age > 0.3).length); if (on) afterFrame(watchSteam); };
      afterFrame(watchSteam);
      scene.setCovered(false);
      await wait(() => scene.ownTray().domeOpen > 0.99, 'cloche lifted');
      await wait(() => opened > 0, 'cloche steam', 4000).catch(() => undefined);
      on = false;
      await quiet();
      scene.setSelected('s1');
      await quiet();
      scene.setSelected(null);
      scene.setCovered(true);
      await quiet();
      results.push({ name: 'steam rises when the cloche lifts, never through a closed dome', ok: underClosed === 0 && opened > 0 && wisps() === 0, underClosed, openingWisps: opened, afterClosing: wisps() });
    }

    // Hover tips the kaiten plate up while its foot ring keeps touching the tray.
    {
      scene.setCovered(false);
      scene.setEnabled(true);
      await quiet();
      const d = scene.trayDishes.get('s2');
      const canvas = scene.renderer.domElement;
      d.root.updateWorldMatrix(true, true);
      const p = d.root.getWorldPosition(new THREE.Vector3()).project(scene.camera);
      const r = canvas.getBoundingClientRect();
      const x = r.left + ((p.x + 1) / 2) * r.width, y = r.top + ((1 - p.y) / 2) * r.height - 15;
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
      await wait(() => d.tilt > 0.95, 'hover tilt');
      await quiet();
      const surface = scene.ownTray().content.getWorldPosition(new THREE.Vector3()).y;
      const gap = lowestWorld(d.plate) - surface;
      // Leaving the canvas lowers the plate again, with no other event to wake the renderer.
      canvas.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
      await wait(() => d.tilt < 0.05 || !scene.running, 'hover released');
      const leftTilt = d.tilt;
      results.push({ name: 'hovered plate pivots on its foot ring and settles back on leave', ok: Math.abs(gap) < 0.002 && leftTilt < 0.05, gap: +gap.toFixed(4), tiltAfterLeave: +leftTilt.toFixed(2) });

      // Picking the hovered dish: its plate lies flat again for the sticks, which stay exactly on the grip once they
      // hold it (they are posed after the dishes move each frame).
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
      await wait(() => d.tilt > 0.95, 'hover tilt before picking');
      await quiet();
      const pose = { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 };
      let worst = 0, samples = 0, tiltAtGrip = null, on = true;
      const follow = () => {
        if (scene.heldId === d.id && scene.steps.length > 0) {
          tiltAtGrip ??= d.tilt;
          scene.gripPose(d, false, 0, pose);
          worst = Math.max(worst, pose.tip.distanceTo(scene.stickPose.tip));
          samples++;
        }
        if (on) afterFrame(follow);
      };
      afterFrame(follow);
      scene.setSelected(d.id);
      await quiet();
      on = false;
      results.push({ name: 'a hovered dish lies flat when picked and the sticks stay on its grip', ok: samples > 0 && worst < 1e-3 && tiltAtGrip < 0.05 && d.tilt < 0.01, samples, worstTipOffset: +worst.toFixed(5), tiltAtGrip: tiltAtGrip === null ? null : +tiltAtGrip.toFixed(3) });
      scene.setSelected(null);
      canvas.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
      await quiet();
      scene.setEnabled(false);
    }

    // The open paper menu blocks the table: a click on a dish under it picks nothing and nothing is hovered; once the
    // menu closes the same click picks a dish.
    {
      scene.setCovered(false);
      scene.setEnabled(true);
      await quiet();
      const d = [...scene.trayDishes.values()][0];
      const canvas = scene.renderer.domElement;
      d.root.updateWorldMatrix(true, true);
      const p = d.root.getWorldPosition(new THREE.Vector3()).project(scene.camera);
      const r = canvas.getBoundingClientRect();
      const at = { clientX: r.left + ((p.x + 1) / 2) * r.width, clientY: r.top + ((1 - p.y) / 2) * r.height - 15, bubbles: true };
      scene.setMenuOpen(true);
      canvas.dispatchEvent(new PointerEvent('pointermove', at));
      await quiet();
      const hoveredWhileOpen = scene.hovered;
      canvas.dispatchEvent(new MouseEvent('click', at));
      await quiet();
      const pickedWhileOpen = scene.selected;
      scene.setMenuOpen(false);
      canvas.dispatchEvent(new PointerEvent('pointermove', at));
      await quiet();
      canvas.dispatchEvent(new MouseEvent('click', at));
      await quiet();
      const pickedAfter = scene.selected;
      results.push({ name: 'the open menu blocks picks and hover on the table', ok: hoveredWhileOpen === null && pickedWhileOpen === null && pickedAfter !== null, hoveredWhileOpen, pickedWhileOpen, pickedAfter });
      scene.setSelected(null);
      canvas.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
      scene.setEnabled(false);
      await quiet();
    }

    // A utensil going back into the hand flies from the plate into the open tray instead of vanishing.
    scene.setPlates(players([{ id: 'c', type: 'chopsticks' }], 2), 'p0');
    scene.setHand([{ id: 'h1', type: 'tempura' }, { id: 'h2', type: 'sashimi' }]);
    scene.setCovered(false);
    await quiet();
    scene.setPlates(players([{ id: 'h1', type: 'tempura' }], 2), 'p0');
    scene.setHand([{ id: 'h2', type: 'sashimi' }, { id: 'c', type: 'chopsticks' }]);
    await wait(() => scene.trayDishes.has('c'), 'utensil back in the tray');
    const back = scene.trayDishes.get('c');
    // The flight must start at the chopsticks' place on the plate (towards the guest, +z in tray space), not above
    // the tray as a generic arrival would.
    const flew = back.flight !== null && back.flight.from.z > 1;
    await quiet();
    results.push({ name: 'utensil returns from the plate into the tray', ok: flew && !scene.ownItems.has('c') && back.root.parent === scene.ownTray().content && [...scene.leavingDishes].every((d) => d.id !== 'c') });

    // A utensil answered while an earlier pick is still being carried: two tray fills are queued, and the older one
    // must not drop the utensil on its way back, which still flies in from the plate.
    {
      await calm([{ id: 'u0', type: 'chopsticks' }], [{ id: 'u1', type: 'nigiri', variant: 1 }, { id: 'u2', type: 'tempura' }, { id: 'u3', type: 'tofu' }], 2);
      scene.setCovered(false);
      await quiet();
      scene.setHand([{ id: 'u2', type: 'tempura' }, { id: 'u3', type: 'tofu' }]);
      scene.setPlates(players([{ id: 'u0', type: 'chopsticks' }, { id: 'u1', type: 'nigiri', variant: 1 }], 2), 'p0');
      await wait(() => scene.carried.size > 0, 'pick carried');
      scene.setHand([{ id: 'u2', type: 'tempura' }, { id: 'u3', type: 'tofu' }, { id: 'u0', type: 'chopsticks' }]);
      scene.setPlates(players([{ id: 'u1', type: 'nigiri', variant: 1 }], 2), 'p0');
      let flew = false, on = true;
      const watch = () => {
        const t = scene.trayDishes.get('u0');
        if (t?.flight && t.flight.from.z > 1) flew = true;
        if (on) afterFrame(watch);
      };
      afterFrame(watch);
      await quiet();
      on = false;
      results.push({ name: 'a utensil answered mid-transfer still flies back from the plate', ok: flew && scene.trayDishes.has('u0') && !scene.ownItems.has('u0') && scene.returning.size === 0, flew });
    }

    // A used utensil comes back in the hand passed to its owner: the tray shows it at once under the closed dome, and
    // the plate's copy goes instead of staying beside it.
    {
      await calm([{ id: 'sp', type: 'spoon' }], [{ id: 'y1', type: 'tempura' }, { id: 'y2', type: 'tofu' }], 2);
      scene.setCovered(false);
      await quiet();
      scene.setHand([{ id: 'sp', type: 'spoon' }, { id: 'y3', type: 'eel' }]);
      scene.setPlates(players([{ id: 'y1', type: 'tempura' }], 2), 'p0');
      await quiet();
      results.push({ name: 'a utensil passed back in the next hand leaves the plate', ok: scene.trayDishes.has('sp') && !scene.ownItems.has('sp') && scene.returning.size === 0, returning: scene.returning.size });
    }

    // From the rest to a dish at the back left and back (an empty plate, a full tray): the sticks hop over the tea cup
    // and soy dish beside the rest instead of sweeping through them.
    {
      await calm([], Array.from({ length: 10 }, (_, i) => ({ id: `o${i}`, type: 'onigiri', variant: i % 4 })), 2);
      scene.setCovered(false);
      await quiet();
      const props = ['own-tea', 'own-soy'].map((n) => scene.scene.getObjectByName(n)).filter(Boolean);
      let through = 0, samples = 0, on = true;
      const watch = () => {
        if (scene.steps.length > 0) {
          samples++;
          for (const prop of props) if (bodyHits(scene.stickPose, { food: prop }).length) through++;
        }
        if (on) afterFrame(watch);
      };
      afterFrame(watch);
      scene.setSelected('o0');
      await quiet();
      scene.setSelected(null);
      await quiet();
      on = false;
      results.push({ name: 'the sticks hop over the tea cup and soy dish on the way to the tray and back', ok: props.length === 2 && samples > 3 && through === 0, samples, through });
    }

    // Moving the pointer over a still table only eases the camera: frames run, the shadow map is not redrawn.
    {
      await quiet();
      const canvas = scene.renderer.domElement;
      let frames = 0, shadowFrames = 0;
      const render = scene.renderer.render;
      scene.renderer.render = function (...args) {
        frames++;
        if (this.shadowMap.needsUpdate) shadowFrames++;
        return render.apply(this, args);
      };
      const dir0 = scene.camera.getWorldDirection(new THREE.Vector3());
      swipe(canvas, 240, -80);
      await new Promise((r) => setTimeout(r, 600));
      const viewTurned = scene.camera.getWorldDirection(new THREE.Vector3()).angleTo(dir0);
      // WebGLRenderer.render is an own property, so put the original back (deleting it would remove it).
      scene.renderer.render = render;
      const yaw = scene.look.yaw;
      swipe(canvas, -240, 80);
      await quiet();
      results.push({ name: 'looking around alone does not redraw shadows', ok: frames > 0 && shadowFrames === 0 && viewTurned > 0.3 && scene.look.yaw === 0, frames, shadowFrames, viewTurnedDeg: +((viewTurned * 180) / Math.PI).toFixed(1) });
    }

    // Ambient sway (lanterns, noren) runs on over a settled table while the renderer keeps up (refreshes at the cap) and
    // the window has focus; it rests without focus, a move from the server still draws then without stirring it, it
    // resumes when the focus comes back, and it stops once refreshes slow down.
    {
      await quiet();
      const raf = window.requestAnimationFrame;
      let interval = 1 / 30;
      let focused = true;
      // Refreshes `interval` apart, however fast the page really runs.
      // A callback asked for while faking but run after (the check over) gets the real timestamp.
      let fakeNow = performance.now(), refreshes = 0, faking = true;
      // Defined rather than assigned (an override already there may be read-only), and before rAF is patched: should
      // this throw, nothing is left faked.
      const focus = Object.getOwnPropertyDescriptor(document, 'hasFocus');
      Object.defineProperty(document, 'hasFocus', { configurable: true, writable: true, value: () => focused });
      window.requestAnimationFrame = (cb) => raf.call(window, (t) => {
        if (!faking) return cb(t);
        fakeNow += interval * 1000;
        refreshes++;
        cb(fakeNow);
      });
      const stopped = async () => {
        const deadline = performance.now() + 3000;
        while (scene.running && performance.now() < deadline) await new Promise((r) => setTimeout(r, 50));
        return !scene.running;
      };
      try {
        scene.slowRefreshes = 0;
        scene.requestFrame();
        await new Promise((r) => setTimeout(r, 1000));
        const keptUp = scene.running;
        // At 120 Hz the scene draws every 4th refresh: the 30 fps cap.
        interval = 1 / 120;
        const refreshesAt = refreshes, drawnAt = scene.framesDrawn;
        // A fixed count of (faked) refreshes, however slowly the page really runs.
        await wait(() => refreshes - refreshesAt >= 120, '120 refreshes at a faked 120 Hz');
        const drawnShare = (scene.framesDrawn - drawnAt) / Math.max(1, refreshes - refreshesAt);
        const capped = scene.running && Math.abs(drawnShare - 0.25) < 0.03;
        interval = 1 / 30;
        focused = false;
        const rested = await stopped();
        // An opponent plays a dish: drawn into the room (in the scene graph, shown, in a scene draw), the sway still.
        const swayAt = scene.time, render = scene.renderer.render;
        let shown = false;
        scene.renderer.render = function (drawn, ...rest) {
          const dish = scene.seats.get('p1')?.items.get('unfocused-play');
          let o = dish?.root, visible = !!o, top = null;
          for (; o && visible; o = o.parent) { visible = o.visible; top = o; }
          shown ||= drawn === scene.scene && visible && top === scene.scene;
          return render.call(this, drawn, ...rest);
        };
        scene.setPlates(players([], 2, [], [[{ id: 'unfocused-play', type: 'tempura' }]]), 'p0');
        const served = (await stopped()) && shown && scene.time === swayAt;
        scene.renderer.render = render;
        focused = true;
        window.dispatchEvent(new FocusEvent('focus'));
        await new Promise((r) => setTimeout(r, 500));
        const resumed = scene.running;
        interval = 0.1;
        const slowed = await stopped();
        results.push({ name: 'ambient sway runs at the 30 fps cap while frames keep up and stops when they slow down', ok: keptUp && capped && rested && served && resumed && slowed, keptUp, capped, drawnShare: +drawnShare.toFixed(3), rested, served, resumed, slowed, slowRefreshes: scene.slowRefreshes });
      } finally {
        faking = false;
        window.requestAnimationFrame = raf;
        if (focus) Object.defineProperty(document, 'hasFocus', focus);
        else delete document.hasFocus;
        // Back on the real clock: the gate's slots and the last refresh were on the faster fake one (a scene from before
        // the frame gate, as a baseline, has none).
        if (scene.gate) scene.gate = new scene.gate.constructor();
        scene.loopStarted = true;
      }
    }

    // The beckoning cat by the entrance waves while motion is on and holds its paw still once reduced motion is on.
    try {
      await quiet();
      // A missing paw fails the check below (no geometry) rather than throwing.
      const paw = scene.beckoning?.[0] ?? new THREE.Group();
      let shape = 0;
      // Paw geometry the player can see: rendered, and from the seat some of it is the first thing a ray meets.
      const pawMeshes = [];
      paw.traverse((o) => { if (o.isMesh && rendered(o, scene.scene)) { pawMeshes.push(o); shape += o.geometry.getAttribute('position').count; } });
      let seenFromSeat = 0;
      {
        scene.scene.updateMatrixWorld(true);
        const eye = scene.camera.getWorldPosition(new THREE.Vector3()), v = new THREE.Vector3(), cast = new THREE.Raycaster();
        cast.camera = scene.camera;
        for (const m of pawMeshes) {
          const pos = m.geometry.getAttribute('position');
          for (let i = 0; i < pos.count; i += Math.max(1, Math.floor(pos.count / 24))) {
            v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
            cast.set(eye, v.clone().sub(eye).normalize());
            const first = cast.intersectObject(scene.scene, true).find((h) => rendered(h.object, scene.scene));
            if (first && pawMeshes.includes(first.object)) seenFromSeat++;
          }
        }
      }
      const getDelta = scene.clock.getDelta;
      let frames = 0;
      scene.clock.getDelta = function () { getDelta.call(this); frames++; return 1 / 60; };
      // Ambient motion runs only in a focused window (see ambientRuns): DevTools or another window holding the focus
      // must not fail this.
      const focus = Object.getOwnPropertyDescriptor(document, 'hasFocus');
      Object.defineProperty(document, 'hasFocus', { configurable: true, writable: true, value: () => true });
      try {
        const angles = [];
        // Thirty frames of 1/60 s (half a second of scene time, however slowly they render) cover half a wave from
        // any phase.
        const deadline = performance.now() + 20000;
        while (frames < 30 && performance.now() < deadline) {
          scene.slowRefreshes = 0;
          scene.requestFrame();
          await new Promise((r) => requestAnimationFrame(r));
          angles.push(paw.rotation.x);
        }
        setReduced(true);
        scene.requestFrame();
        // Without ambient motion the loop stops once a frame has taken the request (frames are capped at 30 fps, so a
        // few refreshes may pass first).
        await wait(() => !scene.running, 'loop at rest under reduced motion');
        const still = paw.rotation.x;
        setReduced(false);
        const swing = Math.max(...angles) - Math.min(...angles);
        results.push({ name: 'the beckoning cat waves, and holds still under reduced motion', ok: shape > 0 && seenFromSeat > 0 && frames >= 30 && swing > 0.1 && still === 0, pawVertices: shape, seenFromSeat, frames, swing: +swing.toFixed(3), still });
      } finally {
        scene.clock.getDelta = getDelta;
        if (focus) Object.defineProperty(document, 'hasFocus', focus);
        else delete document.hasFocus;
      }
      await quiet();
    } catch (e) {
      // A scene without the front of house (or with it broken) fails this check; the later checks still run.
      results.push({ name: 'the beckoning cat waves, and holds still under reduced motion', ok: false, error: String(e?.message ?? e) });
    }

    // Looking around from the seat (desktop, portrait, and a very narrow tall window that backs the camera far out),
    // every direction the view can turn meets the room: nothing behind or beside the guests opens onto the void, and
    // the entrance and the front windows show the lane outside. On the narrow window the camera also stays inside the
    // room at home and all the way through the glide to the seat.
    try {
      // The room module next to the scene module under test (modulePath may carry a query or name a copy), resolved
      // against this module as import() resolves modulePath itself.
      const { FRONT_Z, CEILING_Y } = await import(/* @vite-ignore */ new URL('restaurant.ts', new URL(modulePath, import.meta.url)).pathname);
      const ray = new THREE.Raycaster(), dir = new THREE.Vector3(), origin = new THREE.Vector3(), at = new THREE.Vector3();
      // Geometry inside the near plane is clipped away, so it does not count.
      ray.near = scene.camera.near;
      ray.far = 40;
      ray.camera = scene.camera; // sprites (seat badges) need it
      const hits = () => ray.intersectObject(scene.scene, true).filter((h) => rendered(h.object, scene.scene));
      const meets = () => hits().length > 0;
      // The lane outside: its picture or, seen from high up through the doorway, its paving.
      const lane = [scene.kit.mat('street'), scene.kit.mat('tataki')];
      const seesLane = () => lane.includes(hits()[0]?.object.material);
      // Points in the front wall's plane across each opening, spread off the lattice's pitch. The doorway's are just
      // under the noren, so a ray through them runs on over the lane rather than down onto the floor outside. Lattice
      // bars and the half-open door cover part of each opening; at least a third of an opening's rays must see the lane
      // first. (Not from the narrow window's camera: a metre from the wall under the ceiling, it sees the openings
      // almost edge-on behind their own lintel and frames.)
      const noren = [];
      scene.scene.traverse((o) => { if (o.isMesh && o.material === scene.kit.mat('norenFront')) noren.push(o); });
      const hem = noren.reduce((low, o) => Math.min(low, new THREE.Box3().setFromObject(o).min.y), Infinity);
      const across = (cx, half, n) => Array.from({ length: n }, (_, k) => cx - half + (2 * half * (k + 0.5)) / n + 0.013);
      const openings = {
        doorway: across(0, 1.8, 12).map((x) => [x, hem - 0.17]),
        leftWindow: across(4.83, 2, 11).flatMap((x) => [1.6, 3, 4.4].map((y) => [x, y])),
        rightWindow: across(-4.83, 2, 11).flatMap((x) => [1.6, 3, 4.4].map((y) => [x, y])),
      };
      const laneSeen = {};
      const misses = {}, cameras = {};
      let inside = null;
      for (const [label, css] of [['desktop', 'position:fixed;left:0;top:0;width:1280px;height:800px'], ['portrait', 'position:fixed;left:0;top:0;width:390px;height:844px'], ['narrow', 'position:fixed;left:0;top:0;width:320px;height:1600px']]) {
        container.style.cssText = css;
        scene.resize();
        await quiet();
        if (label === 'narrow') {
          // Home, then sit down again, following the camera every frame of both glides. The home view sways gently
          // sideways for ever, so the glide home ends once height and depth stop changing.
          let top = -Infinity, back = -Infinity;
          const follow = () => { scene.camera.getWorldPosition(at); top = Math.max(top, at.y); back = Math.max(back, at.z); return at; };
          scene.setPlates([], ''); scene.setHand([]);
          let deadline = performance.now() + 20000, still = 0;
          for (let y = follow().y, z = at.z; still < 5 && performance.now() < deadline; ) {
            // A drawn frame each time: at the 30 fps cap most refreshes draw none and would count as still.
            await nextFrame();
            follow();
            still = Math.abs(at.y - y) < 1e-4 && Math.abs(at.z - z) < 1e-4 ? still + 1 : 0;
            y = at.y; z = at.z;
          }
          scene.setPlates(players([], 2), 'p0'); scene.setHand([]);
          deadline = performance.now() + 20000;
          do {
            await nextFrame();
            follow();
          } while ((scene.cameraMoving || scene.steps.length > 0) && performance.now() < deadline);
          // Under the ceiling beams (they hang 0.43 below the boards), and in front of the wall.
          inside = { ok: top < CEILING_Y - 0.45 && back < FRONT_Z, highest: +top.toFixed(2), furthestBack: +back.toFixed(2) };
        }
        // The camera glides to its new framing: measure from where it comes to rest.
        await quiet();
        await wait(() => !scene.cameraMoving, 'camera at rest');
        scene.camera.getWorldPosition(origin);
        cameras[label] = +origin.z.toFixed(2);
        const out = [];
        for (let yawDeg = 0; yawDeg < 360; yawDeg += 20) {
          for (const pitchDeg of [-50, -20, 0, 25, 50]) {
            const yaw = (yawDeg * Math.PI) / 180, pitch = (pitchDeg * Math.PI) / 180;
            dir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
            ray.set(origin, dir);
            if (!meets()) out.push([yawDeg, pitchDeg]);
          }
        }
        // And a finer net over the whole wall behind the guests, floor to ceiling, side wall to side wall.
        for (let x = -12; x <= 12; x += 1.5) {
          for (let y = -1.2; y < CEILING_Y; y += 1.2) {
            ray.set(origin, dir.set(x, y, FRONT_Z).sub(origin).normalize());
            if (!meets()) out.push(['frontWall', x, +y.toFixed(1)]);
          }
        }
        if (label !== 'narrow') laneSeen[label] = {};
        for (const [name, points] of label === 'narrow' ? [] : Object.entries(openings)) {
          let seen = 0;
          for (const [x, y] of points) {
            ray.set(origin, dir.set(x, y, FRONT_Z).sub(origin).normalize());
            if (seesLane()) seen++;
          }
          laneSeen[label][name] = `${seen}/${points.length}`;
          if (seen * 3 < points.length) out.push([name, laneSeen[label][name]]);
        }
        misses[label] = out;
      }
      container.style.cssText = 'position:fixed;inset:0';
      scene.resize();
      await quiet();
      // Hand the next checks a camera at rest, as they found it before the trip home.
      await wait(() => !scene.cameraMoving, 'camera at rest');
      results.push({ name: 'every look direction from the seat meets the room, and the camera stays inside it', ok: Object.values(misses).every((m) => m.length === 0) && inside?.ok === true, misses, laneSeen, cameraZ: cameras, narrowGlide: inside });
    } catch (e) {
      // A scene without the front of house (or with it broken) fails this check; the later checks still run.
      results.push({ name: 'every look direction from the seat meets the room, and the camera stays inside it', ok: false, error: String(e?.message ?? e) });
      container.style.cssText = 'position:fixed;inset:0';
      scene.resize();
    }

    // Holding a dish while looking around: the hand stays at the seat, so the held pair keeps its aim (it does not swing
    // with the view). Portrait, where the held pair is steeper than the lowest elevation and follows the hand's height.
    {
      container.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:844px';
      scene.resize();
      await calm([], [{ id: 'w1', type: 'wasabi' }, { id: 'w2', type: 'tofu' }], 2);
      scene.setCovered(false);
      await quiet();
      scene.setSelected('w1');
      await quiet();
      const back0 = scene.stickPose.back.clone();
      const dir0 = scene.camera.getWorldDirection(new THREE.Vector3());
      swipe(scene.renderer.domElement, 200, 120);
      await new Promise((r) => setTimeout(r, 1000));
      const turned = scene.stickPose.back.angleTo(back0);
      const viewTurned = scene.camera.getWorldDirection(new THREE.Vector3()).angleTo(dir0);
      swipe(scene.renderer.domElement, -200, -120);
      results.push({ name: 'held sticks keep their aim while the view turns', ok: turned < 1e-4 && viewTurned > 0.3, turnedDeg: +((turned * 180) / Math.PI).toFixed(4), viewTurnedDeg: +((viewTurned * 180) / Math.PI).toFixed(1) });
      scene.setSelected(null);
      container.style.cssText = 'position:fixed;inset:0';
      scene.resize();
      await quiet();
    }

    // A held grip is reused while nothing it depends on moves (heldGrip): once the table is at rest again after a new
    // framing and a turned view, the reused grip is the one a fresh computation gives.
    {
      await calm([], [{ id: 'g1', type: 'tofu' }, { id: 'g2', type: 'eel' }, { id: 'g3', type: 'miso-soup' }], 2);
      scene.setCovered(false);
      await quiet();
      scene.setSelected('g2');
      await quiet();
      container.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:700px';
      scene.resize();
      await quiet();
      swipe(scene.renderer.domElement, 160, 60);
      await quiet();
      const grip = scene.gripPose;
      let calls = 0, windows = 0;
      scene.gripPose = function (...a) { calls++; return grip.apply(this, a); };
      try {
        // The seated camera eases in by ever smaller steps: the grip is computed again until they are too small to see.
        do {
          calls = 0;
          windows++;
          for (let i = 0; i < 20; i++) { scene.requestFrame(); await nextFrame(); }
        } while (calls > 0 && windows < 60);
      } finally {
        scene.gripPose = grip;
      }
      const fresh = grip.call(scene, scene.trayDishes.get('g2'), false, 0, { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 });
      const g = scene.stickGoal;
      const off = Math.max(fresh.tip.distanceTo(g.tip), fresh.axis.distanceTo(g.axis), fresh.back.distanceTo(g.back), Math.abs(fresh.gap - g.gap), Math.abs(fresh.handGap - g.handGap));
      results.push({ name: 'a held grip reused at rest is the grip computed afresh (after a resize and a turned view)', ok: calls === 0 && off < 1e-6, reusedAfterFrames: windows * 20, offset: off });
      swipe(scene.renderer.domElement, -160, -60);
      scene.setSelected(null);
      container.style.cssText = 'position:fixed;inset:0';
      scene.resize();
      await quiet();
    }

    // Holding one dish, the player picks another and plays it before the first is set down, and that miso clashes:
    // the first dish was not played, so it is set down (and leaves with the tray), never dissolved in the sticks.
    {
      await calm([], [{ id: 'x1', type: 'tempura' }, { id: 'x2', type: 'miso-soup' }], 2);
      scene.setCovered(false);
      await quiet();
      scene.setSelected('x1');
      await quiet();
      const first = scene.trayDishes.get('x1');
      let dissolved = false, on = true;
      const watch = () => {
        if (scene.trayDishes.get('x1') === first && first.scaleTarget === 0) dissolved = true;
        if (on) afterFrame(watch);
      };
      afterFrame(watch);
      scene.setSelected('x2');
      await nextFrame();
      scene.setHand([{ id: 'x3', type: 'eel' }, { id: 'x4', type: 'tofu' }]);
      scene.setPlates(players([], 2), 'p0');
      scene.setSelected(null);
      await quiet();
      on = false;
      results.push({ name: 'a dish still in the sticks that was not the pick is not dissolved', ok: !dissolved && scene.trayDishes.has('x3') && scene.heldId === null, dissolved });
    }

    // Slow frames: a set-down that ends inside a long frame leaves the sticks on the landed dish, so the opening that
    // follows starts from its grip (not from where the dish was the frame before).
    {
      await calm([], [{ id: 'sl1', type: 'wasabi' }, { id: 'sl2', type: 'tofu' }], 2);
      scene.setCovered(false);
      await quiet();
      scene.setSelected('sl1');
      await quiet();
      const d = scene.trayDishes.get('sl1');
      const getDelta = scene.clock.getDelta;
      scene.clock.getDelta = function () { getDelta.call(this); return 0.25; };
      const pose = { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 };
      let worst = 0, samples = 0, on = true;
      const watch = () => {
        const step = scene.steps[0];
        // The opening after the set-down: the held dish is down and the sticks open around it.
        if (step && scene.stepStarted && step.sticks && !step.sticks.hold && scene.heldId === 'sl1' && d.lift === 0) {
          scene.gripPose(d, false, 0, pose);
          worst = Math.max(worst, pose.tip.distanceTo(scene.stickFrom.tip));
          samples++;
        }
        if (on) afterFrame(watch);
      };
      afterFrame(watch);
      scene.setSelected(null);
      await quiet();
      on = false;
      scene.clock.getDelta = getDelta;
      results.push({ name: 'after a set-down inside a long frame the sticks open from the landed dish', ok: samples > 0 && worst < 0.01, samples, worstOffset: +worst.toFixed(4) });
    }

    // A beat that ends exactly with a frame's time: the sticks keep the pose it ended in until the next beat starts the
    // frame after, instead of easing towards the rest for a frame.
    {
      await calm([], [{ id: 'bb1', type: 'nigiri', variant: 2 }, { id: 'bb2', type: 'tofu' }], 2);
      scene.setCovered(false);
      await quiet();
      const d = scene.trayDishes.get('bb1');
      // The 0.34 s reach: 0.25 s, then exactly its remaining 0.09 s. The loop is woken first: starting it reads the clock
      // once, which must not use up a scripted frame time.
      scene.requestFrame();
      const times = [0.25, 0.34 - 0.25];
      const getDelta = scene.clock.getDelta;
      scene.clock.getDelta = function () { const raw = getDelta.call(this); return times.length ? times.shift() : raw; };
      const poses = [];
      // Per scene frame, not per renderer.render call: the post-processed tier makes several calls in one frame.
      const frame = scene.frame;
      scene.frame = function (...args) {
        const out = frame.apply(this, args);
        if (poses.length < 2) poses.push(scene.stickPose.tip.clone());
        return out;
      };
      scene.setSelected('bb1');
      await wait(() => poses.length >= 2, 'two frames');
      scene.frame = frame;
      scene.clock.getDelta = getDelta;
      // Where the reach ends: open, REACH_CLEAR (0.26, scene.ts) above the grip.
      const reach = scene.gripPose(d, true, 0.26, { tip: new THREE.Vector3(), axis: new THREE.Vector3(), back: new THREE.Vector3(), gap: 0, handGap: 0 });
      const off = poses[1].distanceTo(reach.tip);
      await quiet();
      scene.setSelected(null);
      await quiet();
      results.push({ name: 'a beat ending with the frame leaves the sticks where it ended', ok: off < 0.02, offset: +off.toFixed(3) });
    }

    // A rematch with the same seats while the tab is hidden: the final reveal, the lobby (no players) and the rematch's
    // first view all arrive before a frame. The previous game's choreography goes at once, whether its last pick was a
    // dessert carried to the kept desserts or, in a game where nobody kept one, a dish carried to the plate. The
    // opponent's plate and kept desserts are those of the new match, also where a card id comes back as another dish
    // (the rematch view may already be rounds in, when many views were coalesced).
    {
      const rematch = {};
      for (const [label, pick, kept] of [['dessert', 'pudding', true], ['no desserts', 'tempura', false]]) {
        const id = `rm-${pick}`, op = `${id}-op`, ok = `${id}-ok`;
        const opponent = [[{ id: op, type: 'tempura' }]], opponentKept = [[{ id: ok, type: 'fruit', variant: 0 }]];
        scene.setPlates(players([], 2, [], opponent, opponentKept), 'p0');
        scene.setHand([{ id, type: pick }, { id: `${id}-2`, type: 'tofu' }]);
        await quiet();
        scene.setCovered(false);
        await quiet();
        scene.setSelected(id);
        await quiet();
        scene.setHand([]);
        scene.setPlates(kept ? players([], 2, [{ id, type: pick }], opponent, opponentKept) : players([{ id, type: pick }], 2, [], opponent, opponentKept), 'p0');
        scene.setSelected(null);
        await wait(() => scene.carried.size > 0, `${label}: last pick carried`);
        scene.setPlates([], 'p0');
        scene.setPlates(players([], 2, [], [[{ id: op, type: 'eel' }]], [[{ id: ok, type: 'fruit', variant: 5 }]]), 'p0');
        scene.setHand([{ id: `${id}-3`, type: 'eel' }, { id: `${id}-4`, type: 'tofu' }]);
        await nextFrame();
        const seat = scene.seats.get('p1');
        rematch[label] = { carried: scene.carried.size, kept: scene.ownKept.size, plate: scene.ownItems.size, opponentDish: seat?.items.get(op)?.key ?? null, opponentKept: seat?.kept.get(ok)?.key ?? null };
        await quiet();
        rematch[label].tray = scene.trayDishes.has(`${id}-3`);
      }
      results.push({
        name: 'a rematch with the same seats drops the previous game at once',
        ok: Object.values(rematch).every((r) => r.carried === 0 && r.kept === 0 && r.plate === 0 && r.tray && r.opponentDish?.startsWith('eel') && r.opponentKept === 'fruit:5'),
        ...rematch,
      });
    }

    // After the reveal, while the tray still shows the passed hand: a click on one of its dishes picks nothing (it is no
    // longer the player's), so a dish left in the sticks is not taken for the played pick and dissolved.
    {
      await calm([], [{ id: 'st1', type: 'tempura' }, { id: 'st2', type: 'miso-soup' }], 2);
      scene.setCovered(false);
      scene.setEnabled(true);
      await quiet();
      scene.setSelected('st1');
      await quiet();
      const first = scene.trayDishes.get('st1');
      let dissolved = false, on = true;
      const watch = () => {
        if (scene.trayDishes.get('st1') === first && first.scaleTarget === 0) dissolved = true;
        if (on) afterFrame(watch);
      };
      afterFrame(watch);
      scene.setSelected('st2');
      await nextFrame();
      scene.setHand([{ id: 'st3', type: 'eel' }, { id: 'st4', type: 'tofu' }]);
      scene.setPlates(players([], 2), 'p0');
      scene.setSelected(null);
      await nextFrame();
      const canvas = scene.renderer.domElement;
      first.root.updateWorldMatrix(true, true);
      const p = first.root.getWorldPosition(new THREE.Vector3()).project(scene.camera);
      const r = canvas.getBoundingClientRect();
      const at = { clientX: r.left + ((p.x + 1) / 2) * r.width, clientY: r.top + ((1 - p.y) / 2) * r.height - 15, bubbles: true };
      canvas.dispatchEvent(new PointerEvent('pointermove', at));
      canvas.dispatchEvent(new MouseEvent('click', at));
      const pickedStale = scene.selected;
      await quiet();
      on = false;
      scene.setEnabled(false);
      results.push({ name: 'a click on the passed tray picks nothing', ok: pickedStale === null && !dissolved, pickedStale, dissolved });
    }

    // A closed cloche over a full tray with tall props (the chopsticks cup, temaki, soy bottle) at its ends: nothing
    // reaches through it (rays straight up from the dishes' vertices all meet the shell from inside), neither once the
    // tray is full nor while a new hand is dealt under it (the first frames of the deal, when dishes arrive).
    {
      // Chopsticks cups at both ends of both rows (their sticks lean one way, so either end can be the tight one).
      const tall = ['chopsticks', 'temaki', 'soy-sauce', 'tea', 'chopsticks', 'chopsticks', 'green-tea-ice-cream', 'soy-sauce', 'temaki', 'chopsticks'];
      await calm([], tall.map((type, i) => ({ id: `dm${i}`, type })), 2);
      scene.setCovered(true);
      await wait(() => scene.ownTray().domeOpen < 1e-3 && scene.steps.length === 0, 'cloche closed');
      const own = scene.ownTray();
      const shell = own.dome.children.find((c) => c.isMesh && c.geometry.type === 'LatheGeometry');
      // Slightly off vertical: a ray running exactly along the dome's lathe seam (the plane x = 0) can slip between its
      // edges.
      const up = new THREE.Vector3(0.0031, 1, 0.0017).normalize(), v = new THREE.Vector3(), ray = new THREE.Raycaster();
      const throughShell = () => {
        const side = shell.material.side;
        shell.material.side = THREE.DoubleSide;
        own.root.updateWorldMatrix(true, true);
        const through = [];
        for (const d of scene.trayDishes.values()) {
          d.root.updateWorldMatrix(true, true);
          let out = 0;
          d.food.traverse((m) => {
            if (!m.isMesh || m.isInstancedMesh) return;
            const pos = m.geometry.getAttribute('position');
            const step = Math.max(1, Math.floor(pos.count / 300));
            for (let i = 0; i < pos.count; i += step) {
              v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
              ray.set(v, up);
              ray.far = 3;
              if (!ray.intersectObject(shell, false).length) out++;
            }
          });
          if (out) through.push({ key: d.key, slot: [+d.slot.x.toFixed(2), +d.slot.z.toFixed(2)], vertices: out });
        }
        shell.material.side = side;
        return through;
      };
      const full = throughShell();
      // The next hand dealt under the closed cloche (as at a round start): sample the frames right after it arrives.
      scene.setHand([]);
      await quiet();
      const dealt = [];
      let frames = 0, sampled = scene.framesDrawn;
      const dealAt = performance.now();
      await new Promise((resolve) => {
        // Once per drawn frame: at the 30 fps cap most refreshes draw none.
        const sample = () => {
          if (scene.trayDishes.size > 0 && scene.framesDrawn !== sampled) {
            sampled = scene.framesDrawn;
            frames++;
            for (const t of throughShell()) dealt.push({ frame: frames, ...t });
          }
          // Three frames, or the check fails (frames !== 3) rather than waits on a scene that stopped drawing.
          if (frames >= 3 || performance.now() - dealAt > 10000) resolve();
          else {
            // The deal may settle in fewer frames than sampled (at rest, unfocused): ask for the rest.
            scene.requestFrame();
            afterFrame(sample);
          }
        };
        scene.setHand(tall.map((type, i) => ({ id: `dn${i}`, type })));
        afterFrame(sample);
      });
      await quiet();
      scene.setCovered(false);
      await quiet();
      results.push({ name: 'nothing in a full tray reaches through the closed cloche', ok: !!shell && full.length === 0 && frames === 3 && dealt.length === 0, through: full, dealtThrough: dealt.slice(0, 6) });

      // A chopsticks card going back into the hand (bonus used) while a pending choice covers the tray: the cloche waits
      // for the utensil's flight back from the plate to land before it closes, and nothing then shows through it.
      // Part of the same hand (no pass, so this is still the tray and cloche measured above), the chopsticks on the plate.
      const rest = tall.slice(0, 4).map((type, i) => ({ id: `dn${i}`, type }));
      await calm([{ id: 'ur', type: 'chopsticks' }], rest, 2);
      if (scene.ownTray() !== own) throw new Error('the tray changed: the utensil check must stay on the measured tray');
      const flight = { frames: 0, cloche: 1, target: 1 };
      let watching = true;
      const watch = () => {
        if (!watching) return;
        if (scene.trayDishes.get('ur')?.flight) {
          flight.frames++;
          flight.cloche = Math.min(flight.cloche, own.domeOpen);
          flight.target = Math.min(flight.target, own.domeTarget);
        }
        afterFrame(watch);
      };
      afterFrame(watch);
      scene.setPlates(players([], 2), 'p0');
      scene.setHand([...rest, { id: 'ur', type: 'chopsticks' }]);
      scene.setCovered(true);
      await wait(() => own.domeOpen < 1e-3 && scene.steps.length === 0 && !scene.trayDishes.get('ur')?.flight, 'cloche closed after the return');
      watching = false;
      const afterReturn = throughShell();
      scene.setCovered(false);
      await quiet();
      results.push({ name: 'a utensil flying back into a tray that is about to close lands before the cloche comes down', ok: flight.frames > 2 && flight.cloche >= 0.999 && flight.target === 1 && afterReturn.length === 0 && scene.trayDishes.has('ur'), ...flight, afterReturn });

      // A bonus chopsticks card going back into the hand at a pass while a choice had closed the cloche: the cloche lifts
      // for the utensil's flight from the plate into the leaving tray, then closes for the pass. Landed (without a kaiten
      // plate) it stands on the tray floor.
      await calm([{ id: 'oc', type: 'chopsticks' }], rest, 2);
      if (scene.ownTray() !== own) throw new Error('the tray changed: the outgoing check must start on the measured tray');
      scene.setCovered(true);
      await wait(() => own.domeOpen < 1e-3 && scene.steps.length === 0, 'cloche closed for a choice');
      const outgoing = { frames: 0, cloche: 1, target: 1, landedGap: Infinity };
      watching = true;
      const watchOut = () => {
        if (!watching) return;
        const d = scene.trayDishes.get('oc');
        if (d?.flight && d.root.parent === own.content) {
          outgoing.frames++;
          outgoing.cloche = Math.min(outgoing.cloche, own.domeOpen);
          outgoing.target = Math.min(outgoing.target, own.domeTarget);
        } else if (d && !d.flight && d.root.parent === own.content) {
          const floor = own.content.getWorldPosition(new THREE.Vector3()).y;
          outgoing.landedGap = Math.min(outgoing.landedGap, lowestWorld(d.food) - floor);
        }
        afterFrame(watchOut);
      };
      afterFrame(watchOut);
      scene.setPlates(players([], 2), 'p0');
      scene.setHand([{ id: 'oz1', type: 'tofu' }, { id: 'oz2', type: 'eel' }]);
      await quiet();
      watching = false;
      scene.setCovered(false);
      await quiet();
      results.push({ name: 'a utensil going back into the leaving tray at a pass flies under a lifted cloche and lands on the floor', ok: outgoing.frames > 2 && outgoing.cloche >= 0.999 && outgoing.target === 1 && Math.abs(outgoing.landedGap) < 0.0025, ...outgoing, landedGap: Number.isFinite(outgoing.landedGap) ? +outgoing.landedGap.toFixed(4) : null });
    }

    // Revealing the tray and picking a dish in the same moment (the DOM hand, before the next frame): the cloche lifts
    // before the sticks reach in and raise the dish. A dish picked while the tray is still covered waits at the rest
    // and is taken once the tray is uncovered.
    {
      await calm([], [{ id: 'rv1', type: 'chopsticks' }, { id: 'rv2', type: 'tofu' }], 2);
      scene.setCovered(true);
      await wait(() => scene.ownTray().domeOpen < 1e-3 && scene.steps.length === 0, 'cloche closed');
      const own = scene.ownTray();
      let lifted = 0, lowest = 1, on = true;
      const watch = () => {
        if (!on) return;
        const d = scene.trayDishes.get('rv1');
        if (d && d.lift * d.base > 0.01) {
          lifted++;
          lowest = Math.min(lowest, own.domeOpen);
        }
        afterFrame(watch);
      };
      afterFrame(watch);
      scene.setCovered(false);
      scene.setSelected('rv1');
      await quiet();
      const heldAtReveal = scene.heldId === 'rv1';
      scene.setSelected(null);
      scene.setCovered(true);
      await wait(() => own.domeOpen < 1e-3 && scene.steps.length === 0, 'cloche closed again');
      scene.setSelected('rv1');
      await quiet();
      const waitedCovered = scene.heldId === null && scene.selected === 'rv1';
      scene.setCovered(false);
      await quiet();
      on = false;
      const heldAfterUncover = scene.heldId === 'rv1';
      scene.setSelected(null);
      await quiet();
      results.push({ name: 'a dish picked as the tray is revealed is raised only under a lifted cloche', ok: heldAtReveal && waitedCovered && heldAfterUncover && lifted > 2 && lowest >= 0.9, heldAtReveal, waitedCovered, heldAfterUncover, lifted, cloche: +lowest.toFixed(3) });
    }

    // A second transfer (a chopsticks bonus) answered just as the cloche started closing after the first: the cloche goes
    // back up before the sticks reach in, so their bodies never meet the shell. The clock is slowed while the cloche
    // starts down, so the transfer is planned while it is still almost fully open.
    {
      await calm([], [{ id: 'cb1', type: 'tempura' }, { id: 'cb2', type: 'tofu' }, { id: 'cb3', type: 'eel' }], 2);
      scene.setCovered(false);
      await quiet();
      await calm([{ id: 'cb1', type: 'tempura' }], [{ id: 'cb2', type: 'tofu' }, { id: 'cb3', type: 'eel' }], 2);
      const own = scene.ownTray();
      const shell = own.dome.children.find((c) => c.isMesh && c.geometry.type === 'LatheGeometry');
      const getDelta = scene.clock.getDelta;
      scene.clock.getDelta = function () { getDelta.call(this); return 0.004; };
      let planned = null, hits = 0, samples = 0;
      try {
        scene.setCovered(true);
        await wait(() => own.domeTarget === 0 && own.domeOpen < 0.999, 'cloche starting down');
        scene.setPlates(players([{ id: 'cb1', type: 'tempura' }, { id: 'cb2', type: 'tofu' }], 2), 'p0');
        await wait(() => scene.steps.length > 0 && !scene.pendingPlates, 'transfer planned');
        planned = +own.domeOpen.toFixed(3);
      } finally {
        scene.clock.getDelta = getDelta;
      }
      const side = shell.material.side;
      shell.material.side = THREE.DoubleSide;
      let on = true;
      const sample = () => {
        if (!on) return;
        if (scene.transferring.has('cb2')) {
          samples++;
          own.root.updateWorldMatrix(true, true);
          if (bodyHits(scene.stickPose, { food: shell }).length) hits++;
        }
        afterFrame(sample);
      };
      afterFrame(sample);
      await quiet();
      on = false;
      shell.material.side = side;
      results.push({ name: 'a transfer answered as the cloche starts closing lifts it first', ok: planned !== null && planned > 0.9 && samples > 3 && hits === 0 && scene.ownItems.has('cb2'), planned, samples, hits });
      scene.setCovered(false);
      await quiet();
    }

    // Turning reduced motion on mid-game stops the effects in progress at once.
    {
      await calm([], [{ id: 'm8', type: 'miso-soup' }, { id: 'm9', type: 'tea' }], 2);
      scene.setCovered(true);
      await quiet();
      scene.setCovered(false);
      await wait(() => scene.fx.wisps.some((w) => w.anchor), 'cloche steam', 6000);
      setReduced(true);
      await nextFrame();
      const left = scene.fx.wisps.filter((w) => w.anchor).length + scene.fx.ripples.filter((r) => r.mesh.parent).length;
      setReduced(false);
      await quiet();
      results.push({ name: 'turning reduced motion on stops effects in progress', ok: left === 0, effectsLeft: left });
    }

    // Seat buddies: every opponent sits on its stool as the avatar it chose (the default without one), none for the own
    // seat; it turns to where its seat looks (also a look that arrived before the seat was built), shows a speaker
    // while its player talks, and casts no shadow (it moves every frame).
    {
      scene.setSeatLook('p3', { yaw: -0.8, pitch: 0 });
      scene.setPlates([
        { id: 'p0', name: 'Me', avatar: 'tofu', played: [] }, { id: 'p1', name: 'Mochi', avatar: 'miso', played: [] },
        { id: 'p2', name: 'Kai', played: [] }, { id: 'p3', name: 'Rin', avatar: 'tea', played: [] },
      ], 'p0');
      scene.setSeatLook('p1', { yaw: 1.1, pitch: 0.3 });
      scene.setSpeaking(['p2']);
      await quiet();
      await nextFrame();
      await wait(() => !scene.buddiesMoving, 'buddies turned');
      const buddy = (id) => scene.seats.get(id)?.buddy;
      const [mochi, kai, rin] = ['p1', 'p2', 'p3'].map(buddy);
      let casts = 0;
      for (const seat of scene.seats.values()) seat.buddy.root.traverse((o) => { if (o.isMesh && o.castShadow) casts++; });
      const turned = (b, yaw) => Math.abs(b.turn.rotation.y - (Math.PI + yaw)) < 0.01;
      results.push({
        name: 'opponents sit as their chosen buddies, turn where they look and show a speaker while talking',
        ok: !scene.seats.has('p0') && mochi?.avatar === 'miso' && kai?.avatar === 'nigiri' && rin?.avatar === 'tea' && turned(mochi, 1.1) && mochi.body.rotation.x < kai.body.rotation.x - 0.1 && turned(rin, -0.8) && turned(kai, 0) && kai.speaker.visible && !mochi.speaker.visible && casts === 0,
        avatars: [mochi?.avatar, kai?.avatar, rin?.avatar], mochiTurn: mochi && +mochi.turn.rotation.y.toFixed(3), speaker: [kai?.speaker.visible, mochi?.speaker.visible], casts,
      });
      scene.setSpeaking([]);
      for (const id of ['p1', 'p3']) scene.setSeatLook(id, { yaw: 0, pitch: 0 });
      // The changes reach the buddies on the next frame.
      await nextFrame();
      await wait(() => !scene.buddiesMoving, 'buddies back');
      results.push({ name: 'a buddy stops talking and turns back with its seat', ok: !kai.speaker.visible && turned(mochi, 0) && turned(rin, 0), speaker: kai.speaker.visible, turns: [mochi, rin].map((b) => +b.turn.rotation.y.toFixed(3)) });
      // A seat looking at a player faces that player on this screen whatever its raw turn (every client lays the oval
      // out from its own seat): Mochi looks at me (this camera), Rin at Kai's buddy.
      const facing = (b, point) => {
        const face = new THREE.Vector3(0, 0, 1).applyQuaternion(b.turn.getWorldQuaternion(new THREE.Quaternion()));
        const to = point.clone().sub(b.head(new THREE.Vector3()));
        return new THREE.Vector2(face.x, face.z).angle() - new THREE.Vector2(to.x, to.z).angle();
      };
      const off = (a) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      scene.setSeatLook('p1', { yaw: 2, pitch: 0, at: 'p0' });
      scene.setSeatLook('p3', { yaw: -2, pitch: 0, at: 'p2' });
      await nextFrame();
      await wait(() => !scene.buddiesMoving, 'buddies facing players');
      const atMe = off(facing(mochi, scene.camera.position)), atKai = off(facing(rin, kai.head(new THREE.Vector3())));
      // My view centred on Kai's buddy tells the table I look at Kai; centred on my own tray, only that it is the tray.
      const reports = [];
      const onLook = scene.options.onLook;
      scene.options.onLook = (look, at, onTray) => reports.push({ at, onTray });
      const kaiHead = kai.head(new THREE.Vector3());
      const toKai = kaiHead.clone().sub(scene.camera.position).normalize();
      const seatDir = new THREE.Vector3(0, 0, -1).applyMatrix4(new THREE.Matrix4().extractRotation(scene.seatCamera));
      scene.turn({ yaw: Math.atan2(-toKai.x, -toKai.z) - Math.atan2(-seatDir.x, -seatDir.z), pitch: Math.asin(toKai.y) - Math.asin(seatDir.y) });
      await nextFrame();
      const aimedReport = reports.at(-1);
      // Reframing moves the camera without a turn (a narrow window pulls it back): the table is told again who the
      // view centre rests on now.
      const aimed = reports.length;
      // Narrower than it is now (a resize to the same width changes nothing).
      container.style.width = container.clientWidth === 320 ? '300px' : '320px';
      scene.resize();
      await quiet();
      await wait(() => !scene.cameraMoving, 'camera reframed');
      await nextFrame();
      const centre = new THREE.Ray(scene.camera.position.clone(), scene.camera.getWorldDirection(new THREE.Vector3()));
      const near = [...scene.seats.values()].map((seat) => ({ id: seat.playerId, angle: centre.direction.angleTo(seat.buddy.head(new THREE.Vector3()).sub(centre.origin)) })).sort((x, y) => x.angle - y.angle)[0];
      const reframed = reports.slice(aimed);
      const expectedAt = near && near.angle < 0.2 ? near.id : null;
      const resized = { reports: reframed.length, at: reframed.at(-1)?.at, expectedAt };
      container.style.width = '';
      scene.resize();
      await quiet();
      scene.turn({ yaw: 0, pitch: 0 });
      await nextFrame();
      const trayReport = reports.at(-1);
      scene.options.onLook = onLook;
      results.push({ name: 'reframing the camera tells the table again who the view centre rests on', ok: resized.reports > 0 && resized.at === resized.expectedAt, ...resized });
      for (const id of ['p1', 'p3']) scene.setSeatLook(id, { yaw: 0, pitch: 0 });
      results.push({
        name: 'a seat looking at a player faces that player here, and my view on a buddy tells the table who I look at',
        ok: atMe < 0.05 && atKai < 0.05 && aimedReport?.at === 'p2' && !aimedReport.onTray && trayReport?.at === null && trayReport.onTray,
        atMeDeg: +((atMe * 180) / Math.PI).toFixed(1), atKaiDeg: +((atKai * 180) / Math.PI).toFixed(1), aimedReport, trayReport,
      });
    }

    // Without multisampling (a slow GPU sheds it first) the post chain smooths edges with FXAA, but leaves lettering as
    // it is: the buddies' name tags and the menu card's printing would smear. The canvas stays opaque either way. High
    // tier only, in a fresh scene that never sheds effects, so every pass before FXAA runs. Which renderer a device gets
    // (tier, chain, canvas multisampling) is fixed, so the scene at hand answers the first two checks.
    // A high-tier renderer that can draw half floats must have the chain: without it, it would draw with neither.
    const chained = scene.quality !== 'high' || !scene.renderer.extensions.has('EXT_color_buffer_float') || scene.post !== null;
    if (!chained) results.push({ name: 'a high-tier renderer with half floats post-processes (and smooths edges)', ok: false });
    // Drawn straight to the canvas (low tier, no half floats), the scene relies on the canvas being multisampled.
    if (!scene.post) {
      const attributes = scene.renderer.getContext().getContextAttributes();
      results.push({ name: 'a scene drawn straight to the canvas gets a multisampled canvas', ok: attributes?.antialias === true, antialias: attributes?.antialias });
    }
    if (scene.post) {
      scene.dispose();
      scene = make(true);
      scene.slowFrames = -1;
      // The tier is read from the window when a scene is built: one narrowed meanwhile gives a low-tier scene here.
      if (!scene.post) results.push({ name: 'the FXAA check got a high-tier scene (keep the window wide while it runs)', ok: false, quality: scene.quality });
      else {
        await settled();
        scene.setPlates([
          { id: 'p0', name: 'Me', avatar: 'tofu', played: [] }, { id: 'p1', name: 'Mochi', avatar: 'miso', played: [] },
          { id: 'p2', name: 'Kai', played: [] }, { id: 'p3', name: 'Rin', avatar: 'tea', played: [] },
        ], 'p0');
        scene.setHand([{ id: 'mn', type: 'menu' }]);
        scene.setCovered(false);
        await quiet();
        await wait(() => scene.trayDishes.has('mn') && scene.ownTray().domeOpen > 0.99, 'menu on the open tray');
        await quiet();
        // Awaited before any state is read: from here to the result nothing awaits, so a resize cannot slip in between.
        const { MSAA_MAX_PIXELS, MSAA_SAMPLES } = await import(/* @vite-ignore */ new URL('post.ts', new URL(modulePath, import.meta.url)).href);
        const post = scene.post, r = scene.renderer, gl = r.getContext();
        // The ratio rule at both sides of the cutoff, whatever this display's own ratio: the chain sized small (well under
        // the size cap) at 1 multisamples, at 1.5 and 2 smooths with FXAA instead. Sized back after.
        const listedSamples = (format) => [...(gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) ?? [])];
        const gpuSamples = listedSamples(gl.RGBA16F).find((n) => n >= 2 && n <= MSAA_SAMPLES && listedSamples(gl.DEPTH_COMPONENT24).includes(n));
        if (gpuSamples && !post.msaaDropped) {
          const size = [...post.size];
          const at = (ratio) => { post.setSize(320, 240, ratio); return { ratio, samples: post.target.samples, fxaa: post.smooth.enabled }; };
          const ratios = [at(1), at(1.5), at(2)];
          post.setSize(...size);
          const ok = ratios[0].samples === gpuSamples && !ratios[0].fxaa && ratios.slice(1).every((x) => x.samples === 0 && x.fxaa);
          results.push({ name: 'the scene is multisampled below pixel ratio 1.5 and smoothed with FXAA from it', ok, gpuSamples, ratios });
        }
        const before = { samples: post.target.samples, smoothing: post.smooth.enabled, effects: post.ao.enabled && post.bloom.enabled };
        // Asked of the GPU here, not taken from the chain's own probe: a sample count from 2 up to the chain's cap that the
        // scene target's colour (RGBA16F) and depth formats both list.
        const listed = (format) => [...(gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) ?? [])];
        // The largest (counts are listed largest first): the one the chain should pick.
        const common = listed(gl.RGBA16F).find((n) => n >= 2 && n <= MSAA_SAMPLES && listed(gl.DEPTH_COMPONENT24).includes(n));
        // And whether the driver takes such a target at this size (the chain falls back to FXAA when it does not): the
        // chain's own target when it is multisampled, else a probe like it. Never above the size cap, where the chain
        // rightly does without, and a probe would allocate hundreds of MB.
        let msaaExpected = false;
        // The policy, spelled out rather than read from post.ts: hi-DPI (pixel ratio 1.5 and up) draws without MSAA.
        if (common && post.target.width * post.target.height <= MSAA_MAX_PIXELS && r.getPixelRatio() < 1.5) {
          const probe = before.samples > 0 ? null : new THREE.WebGLRenderTarget(post.target.width, post.target.height, { type: THREE.HalfFloatType, samples: common, depthTexture: new THREE.DepthTexture(post.target.width, post.target.height) });
          r.setRenderTarget(probe ?? post.target);
          msaaExpected = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
          r.setRenderTarget(null);
          probe?.depthTexture?.dispose();
          probe?.dispose();
        }
        // Shed multisampling as a slow GPU would, unless the size cap or the driver kept it off already (degrading then
        // would drop the AO, whose handling of the mark this check covers too).
        if (before.samples > 0) post.degrade();
        const smoothing = post.smooth.enabled;
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const canvas = (smooth) => {
          post.smooth.enabled = smooth;
          post.render(0);
          const px = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
          return px;
        };
        const sharp = canvas(false), smoothed = canvas(true);
        post.smooth.enabled = smoothing;
        // How the image FXAA just read marks each pixel: its alpha, 2 under fully covering lettering, after every pass
        // before it had its say. RGBA/FLOAT is the readback EXT_color_buffer_float guarantees for a float target.
        // The chain's buffers can be smaller than the canvas (GPU size limits): look marks up on their own grid.
        const input = [post.target, post.spare].find((t) => t.texture === post.smooth.material.uniforms.tDiffuse.value);
        const iw = input.width, ih = input.height;
        const hdr = new Float32Array(iw * ih * 4);
        r.setRenderTarget(input);
        gl.readPixels(0, 0, iw, ih, gl.RGBA, gl.FLOAT, hdr);
        r.setRenderTarget(null);
        // FXAA samples the mark bilinearly at each canvas pixel: the lowest and highest of the texels it blends.
        const footprint = (p, n, size) => {
          const u = ((p + 0.5) * size) / n - 0.5, lo = Math.max(0, Math.floor(u));
          return u > lo ? [lo, Math.min(size - 1, lo + 1)] : [lo];
        };
        const markAt = (i) => {
          let lo = Infinity, hi = -Infinity;
          for (const y of footprint(Math.floor(i / w), h, ih)) for (const x of footprint(i % w, w, iw)) {
            const a = hdr[(y * iw + x) * 4 + 3];
            lo = Math.min(lo, a);
            hi = Math.max(hi, a);
          }
          return [lo, hi];
        };
        // Scaled buffers tone map before FXAA upsamples them, but after the FXAA-off output samples them: lettering edges
        // then differ by that order alone (measured up to 12 levels; FXAA's smear changes hundreds of pixels by more).
        const sameGrid = iw === w && ih === h;
        const tolerance = sameGrid ? 8 : 24;
        // Where the lettering is on screen: each visible sprite's projected corners (a sprite hangs off its position by
        // its `center`, a tag sits on top of it), and the menu card's projected bounds.
        const toScreen = (p, box) => { p.project(scene.camera); box.expandByPoint(new THREE.Vector2(((p.x + 1) / 2) * w, ((p.y + 1) / 2) * h)); };
        const right = new THREE.Vector3().setFromMatrixColumn(scene.camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(scene.camera.matrixWorld, 1);
        const tags = [];
        scene.scene.traverseVisible((o) => {
          if (!o.isSprite) return;
          const c = o.getWorldPosition(new THREE.Vector3()), s = o.getWorldScale(new THREE.Vector3());
          const box = new THREE.Box2();
          for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) toScreen(c.clone().addScaledVector(right, (x - o.center.x) * s.x).addScaledVector(up, (y - o.center.y) * s.y), box);
          tags.push(box.expandByScalar(2));
        });
        const menu = new THREE.Box2();
        const bounds = new THREE.Box3().setFromObject(scene.trayDishes.get('mn').root);
        for (let k = 0; k < 8; k++) toScreen(new THREE.Vector3(k & 1 ? bounds.max.x : bounds.min.x, k & 2 ? bounds.max.y : bounds.min.y, k & 4 ? bounds.max.z : bounds.min.z), menu);
        menu.expandByScalar(2);
        // FXAA only blends a pixel with its neighbours across an edge: a change outside the range of the sharp 3x3 block
        // around it (a brightness shift, a broken shader) is not smoothing. Only on the same grid: scaled buffers are
        // resampled differently with FXAA on and off (see `tolerance`), so the canvas block is no reference there.
        const inBlock = (i) => {
          const x = i % w, y = Math.floor(i / w);
          for (let c = 0; c < 3; c++) {
            let lo = 255, hi = 0;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const v = sharp[((Math.min(h - 1, Math.max(0, y + dy)) * w) + Math.min(w - 1, Math.max(0, x + dx))) * 4 + c];
              lo = Math.min(lo, v);
              hi = Math.max(hi, v);
            }
            const v = smoothed[i * 4 + c];
            if (v < lo - 2 || v > hi + 2) return false;
          }
          return true;
        };
        let marked = 0, strayMarks = 0, tagLettering = 0, menuLettering = 0, letteringChanged = 0, smoothedPixels = 0, notSmoothing = 0, opaque = true;
        const at = new THREE.Vector2();
        for (let i = 0; i < w * h; i++) {
          const [a, most] = markAt(i);
          at.set(i % w, Math.floor(i / w));
          const onTag = tags.some((b) => b.containsPoint(at)), onMenu = menu.containsPoint(at);
          if (most > 1.01) {
            marked++;
            if (!onTag && !onMenu) strayMarks++;
          }
          let d = 0;
          for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(sharp[i * 4 + c] - smoothed[i * 4 + c]));
          if (a >= 1.95) {
            if (onTag) tagLettering++;
            else if (onMenu) menuLettering++;
            if (d > tolerance) letteringChanged++;
          } else if (d > 8) {
            smoothedPixels++;
            if (sameGrid && !inBlock(i)) notSmoothing++;
          }
          if (sharp[i * 4 + 3] !== 255 || smoothed[i * 4 + 3] !== 255) opaque = false;
        }
        // One or the other from the start: multisampled with the expected count (the largest the GPU lists up to the cap)
        // without FXAA wherever the GPU, the size cap and the driver allow it, else FXAA over a single-sampled draw.
        const multisampled = before.samples >= 2;
        const startedRight = before.samples === (msaaExpected ? common : 0) && before.smoothing === !multisampled;
        // The chain does the smoothing: a multisampled canvas would only cost memory and a resolve every frame.
        const canvasAntialias = gl.getContextAttributes()?.antialias;
        results.push({
          name: 'without multisampling FXAA smooths the room but not the name tags or the menu card, and the canvas stays opaque',
          ok: canvasAntialias === false && startedRight && before.effects && post.ao.enabled && post.bloom.enabled && post.target.samples === 0 && smoothing && tags.length > 0 && tagLettering > 20 && menuLettering > 200 && strayMarks === 0 && letteringChanged === 0 && smoothedPixels > 1000 && notSmoothing <= smoothedPixels / 1000 && opaque,
          canvasAntialias, before, msaaExpected, expectedSamples: msaaExpected ? common : 0, samples: post.target.samples, smoothing, tags: tags.length, marked, strayMarks, tagLettering, menuLettering, letteringChanged, smoothedPixels, notSmoothing, opaque,
        });

        // Shedding AO, then bloom, as a slow GPU does (see degrade()): the output pass reads the chain's fallback for each,
        // and the room still draws as before but for that effect (a broken fallback would turn it black or garbled).
        const mean = (px) => {
          let sum = 0;
          for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
          return sum / (px.length / 4) / 3;
        };
        const full = mean(smoothing ? smoothed : sharp);
        const uniforms = post.output.material.uniforms;
        const shed = [];
        while ((post.ao.enabled || post.bloom.enabled) && post.degrade()) {
          for (let k = 0; k < 10 && gl.getError() !== gl.NO_ERROR; k++);
          const px = canvas(post.smooth.enabled);
          let opaqueAfter = true;
          for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) { opaqueAfter = false; break; }
          shed.push({
            ao: post.ao.enabled, bloom: post.bloom.enabled, glError: gl.getError(), opaque: opaqueAfter, mean: +mean(px).toFixed(1),
            // (A pre-change baseline chain has no such uniforms: the check then fails rather than throws.)
            fallback: !!post.nothing && (post.ao.enabled || uniforms.tAO?.value === post.nothing) && (post.bloom.enabled || uniforms.tBloom?.value === post.nothing),
          });
        }
        results.push({
          name: 'with AO and then bloom shed, the room still draws through the output pass',
          ok: shed.length === 2 && !shed[0].ao && shed[0].bloom && !shed[1].bloom && shed.every((x) => x.glError === gl.NO_ERROR && x.opaque && x.fallback && Math.abs(x.mean - full) < full * 0.2),
          full: +full.toFixed(1), shed,
        });
      }
    }
    return { ok: results.every(r => r.ok), results };
  } finally { scene.dispose(); container.remove(); }
}
