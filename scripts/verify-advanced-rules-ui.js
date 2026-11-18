// Rendered-control verifier for the advanced rules (spoon, chopsticks, menu, special order, takeout box).
// Task-owned browser identity only. Seat this page at a table whose other seats are
// scripts/verify-advanced-rules-ui-peers.mjs sockets, evaluate the default export, then await
// window.sushiAdvancedProof.finished. Every action goes through the rendered buttons.
//
// Per choice dialog it records what was rendered and asserts the interaction contract:
//  * focus starts on the title, never on a dish, so Enter/Space cannot commit a choice;
//  * a dialog only exists while this seat has a pending choice;
//  * exact and general spoon asks both render, the pick commits with one tap;
//  * menu cards that are menus are disabled, takeout can be boxed or kept whole.
// Results: { ok, kinds, spoon: [{ask, exact}], violations, rounds, scores }.
export default function verifyAdvancedRulesUi({ askMode = "mixed", closeScores = true, pauseOn = [] } = {}) {
  window.sushiAdvancedProof?.cancel();
  const root = document.getElementById("ui");
  if (!root) throw new Error("Open the running game first.");
  const rounds = new Set();
  const violations = [];
  const kinds = {};
  const spoon = [];
  const seenDialogs = new Set();
  let queued = false;
  let stopped = false;
  let paused = null;
  let current = null;
  let resolveResult;
  const finished = new Promise((resolve) => {
    resolveResult = resolve;
  });
  const end = (result) => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    clearTimeout(deadline);
    resolveResult({ ...result, rounds: [...rounds], kinds, spoon, violations });
  };
  const note = (kind, detail) => {
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    return detail;
  };
  const click = (selector) => {
    const button = root.querySelector(selector);
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    button.click();
    return true;
  };
  const dialogKind = (dialog) => {
    const title = dialog.querySelector("h2")?.textContent?.trim() ?? "";
    if (/second dish/i.test(title)) return "chopsticks";
    if (/ask for a dish/i.test(title)) return "spoon";
    if (/asks for/i.test(title)) return "give";
    if (/order one dish/i.test(title)) return "menu";
    if (/copy a dish/i.test(title)) return "copy";
    if (/box dishes/i.test(title)) return "takeout";
    return title;
  };
  const choose = (dialog) => {
    const kind = dialogKind(dialog);
    const signature = [...dialog.querySelectorAll("[data-key]")].map((el) => `${el.dataset.action}:${el.dataset.key}`).join(",");
    const fresh = current !== `${kind}:${signature}`;
    current = `${kind}:${signature}`;
    if (fresh) {
      note(kind);
      const active = document.activeElement;
      if (active?.tagName !== "H2") {
        violations.push({ kind, error: "focus not on title", active: active?.outerHTML?.slice(0, 80) });
      }
      if (kind === "menu") {
        const bad = [...dialog.querySelectorAll('[data-action="choose"]')].filter((b) => /Menu/.test(b.textContent ?? "") && !b.disabled);
        if (bad.length) violations.push({ kind, error: "a menu card can be ordered" });
      }
    }
    if (kind === "spoon") {
      const buttons = [...dialog.querySelectorAll('[data-action="choose-ask"]')];
      const exact = buttons.filter((b) => !/^Ask for Any /.test(b.getAttribute("aria-label") ?? ""));
      const general = buttons.filter((b) => /^Ask for Any /.test(b.getAttribute("aria-label") ?? ""));
      const useExact = askMode === "exact" || (askMode === "mixed" && spoon.length % 2 === 1);
      const pool = useExact && exact.length ? exact : general;
      const nigiri = general.find((b) => /Any Nigiri/.test(b.getAttribute("aria-label") ?? ""));
      // "any:Maki Roll" always asks for that type in general, so any holder of two variants has to choose.
      const named = askMode.startsWith("any:") && general.find((b) => (b.getAttribute("aria-label") ?? "") === `Ask for Any ${askMode.slice(4)}`);
      const button = named || (askMode === "nigiri" && nigiri ? nigiri : pool[(spoon.length * 3) % pool.length]);
      spoon.push({ ask: button.getAttribute("aria-label"), exact: pool === exact, offered: buttons.length });
      button.click();
      return;
    }
    if (kind === "takeout") {
      const taken = [...dialog.querySelectorAll('[data-action="toggle-takeout"]')];
      const pressed = taken.filter((b) => b.getAttribute("aria-pressed") === "true");
      const keepAll = (kinds.takeout ?? 0) % 2 === 1;
      if (!keepAll && pressed.length === 0 && taken[0]) {
        taken[0].click();
        return;
      }
      const confirm = dialog.querySelector('[data-action="confirm-choice"]');
      const label = confirm?.textContent?.trim();
      const expected = keepAll ? /Keep all/ : /Box 1/;
      if (!expected.test(label ?? "")) violations.push({ kind, error: `confirm label ${label}` });
      confirm?.click();
      return;
    }
    if (kind === "copy" && (kinds.copy ?? 0) % 2 === 0) {
      const toggle = dialog.querySelector('[data-action="toggle-wasabi"]');
      if (toggle && toggle.getAttribute("aria-pressed") === "true" && !dialog.dataset.toggled) {
        dialog.dataset.toggled = "1";
        toggle.click();
        return;
      }
    }
    const options = [...dialog.querySelectorAll('[data-action="choose"]:not([disabled])')];
    const pick = kind === "give" ? options[options.length - 1] : options[0];
    if (!pick) violations.push({ kind, error: "no enabled option" });
    pick?.click();
  };
  const step = () => {
    queued = false;
    if (stopped || root.classList.contains("connecting")) return;
    const status = root.querySelector(".status-pill")?.textContent ?? "";
    const round = status.match(/Round (\d) of/);
    if (round) rounds.add(Number(round[1]));
    if (/\bFinal\b/.test(status)) {
      const scores = [...root.querySelectorAll("[data-tally-row]")].map((el) => ({
        name: el.dataset.name,
        score: Number(el.querySelector(".tally-total").dataset.score),
      }));
      return end({ ok: violations.length === 0, phase: "finished", scores });
    }
    const dialog = root.querySelector('[data-dialog="choice"]');
    if (!dialog) current = null;
    if (dialog && paused === dialogKind(dialog)) return;
    if (dialog && pauseOn.includes(dialogKind(dialog)) && !seenDialogs.has(`paused:${dialogKind(dialog)}`)) {
      seenDialogs.add(`paused:${dialogKind(dialog)}`);
      paused = dialogKind(dialog);
      return;
    }
    if (dialog) return choose(dialog);
    if (click('[data-action="next-round"]:not([disabled])')) return;
    if (closeScores && click('[data-action="close-scores"]')) return;
    if (click('[data-action="start"]:not([disabled])')) return;
    if (click('[data-action="reveal-tray"]')) return;
    if (root.querySelector('[data-action="play"]:not([disabled])')) {
      const bonus = root.querySelector('[data-action="toggle-spoon"], [data-action="toggle-chopsticks"]');
      if (bonus && !root.querySelector('.bonus-toggle[aria-pressed="true"]')) {
        bonus.click();
        return;
      }
      click('[data-action="play"]:not([disabled])');
      return;
    }
    if (root.querySelector('[data-action="unpick"]')) return;
    const hand = [...root.querySelectorAll('.a11y-hand [data-action="select-card"]')];
    const special = hand.find((b) => /Menu|Special Order|Chopsticks|Spoon|Takeout Box/.test(b.getAttribute("aria-label") ?? ""));
    (special ?? hand[0])?.click();
  };
  const schedule = () => {
    if (!queued && !stopped) {
      queued = true;
      queueMicrotask(step);
    }
  };
  const observer = new MutationObserver(schedule);
  observer.observe(root, { subtree: true, childList: true, attributes: true });
  const deadline = setTimeout(() => end({ ok: false, error: "UI did not finish in time", text: root.innerText.slice(-400) }), 240000);
  window.sushiAdvancedProof = {
    finished,
    cancel: () => end({ ok: false, error: "canceled" }),
    paused: () => paused,
    resume: () => {
      paused = null;
      schedule();
    },
  };
  schedule();
  return { started: true };
}

/**
 * Simultaneous picks stay changeable until the last seat commits. Needs one peer started with
 * `--hold=<turn>:<ms>` (that turn and later) so this seat's pick is on the table while that peer is still thinking.
 * Plays plainly until `turn`, then: pick A, Play, "Change", pick B, Play. Resolves with what the
 * table showed after the reveal: it must contain B (and not A) among this seat's plates.
 */
export async function verifyChangePickBeforeReveal({ turn = 2 } = {}) {
  const root = document.getElementById("ui");
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (test, label, ms = 30000) => {
    const start = performance.now();
    for (;;) {
      const value = test();
      if (value) return value;
      if (performance.now() - start > ms) throw new Error(`timeout: ${label}`);
      await sleep(50);
    }
  };
  const status = () => root.querySelector(".status-pill")?.textContent ?? "";
  const hand = () => [...root.querySelectorAll('.a11y-hand [data-action="select-card"]')];
  const idle = () => !root.classList.contains("connecting");
  let choicesAnswered = 0;
  // Pending choices (Menu, chopsticks, ...) are answered with their first legal control so play can go on.
  const answerChoice = () => {
    const dialog = root.querySelector('[data-dialog="choice"]');
    const answer = dialog?.querySelector('[data-action="choose"]:not([disabled]), [data-action="choose-ask"], [data-action="confirm-choice"]');
    if (answer && idle()) {
      choicesAnswered += 1;
      answer.click();
    }
    return dialog !== null;
  };
  const turnNow = () => Number(status().match(/Turn (\d+)/)?.[1] ?? 0);
  // Both picks must be dishes whose effect cannot remove them from the plate on reveal (a second Miso Soup
  // discards both, Uramaki can finish, bonus cards act): the plate is then the observable proof of the pick.
  // A hand without two such dishes cannot prove anything, so the test waits for a later turn instead.
  const stablePair = () => {
    const labels = hand().map((b) => b.getAttribute("aria-label").replace(/, selected$/, ""));
    const stable = labels.filter((label) => !/Miso|Uramaki|Menu|Special Order|Takeout|Chopsticks|Spoon/.test(label));
    const a = stable[0];
    const b = stable.find((label) => label !== a);
    return a && b ? [a, b] : null;
  };
  await until(() => root.querySelector('[data-action="start"]:not([disabled])') ? (root.querySelector('[data-action="start"]').click(), true) : status(), "start");
  for (;;) {
    await until(() => !answerChoice() && idle() && (root.querySelector('[data-action="reveal-tray"]') || hand().length), "hand");
    root.querySelector('[data-action="reveal-tray"]')?.click();
    await until(() => hand().length > 1, "open tray");
    if (turnNow() >= turn && stablePair()) break;
    hand()[0].click();
    await until(() => idle() && root.querySelector('[data-action="play"]:not([disabled])'), "play enabled");
    const before = status();
    root.querySelector('[data-action="play"]').click();
    await until(() => !answerChoice() && status() !== before && hand().length > 1, "next turn");
  }
  const [a, b] = stablePair();
  const actualTurn = turnNow();
  const me = root.querySelector(".seat.me .name")?.textContent ?? "";
  const plateOf = () =>
    ([...root.querySelectorAll(".sr-only li")].find((li) => li.textContent.startsWith(`${me}:`))?.textContent ?? "")
      .slice(me.length + 1)
      .replace(/; desserts \d+$/, "")
      .split(",")
      .map((x) => x.trim().replace(/ on wasabi$/, ""))
      .filter((x) => x && x !== "nothing yet");
  const count = (list, label) => list.filter((x) => x === label).length;
  const platesBefore = plateOf();
  const result = { turn: actualTurn, a, b, platesBefore };
  hand().find((x) => x.getAttribute("aria-label").startsWith(a)).click();
  await until(() => idle() && root.querySelector('[data-action="play"]:not([disabled])'), "play A");
  root.querySelector('[data-action="play"]').click();
  // The server publishes the committed view before it acknowledges the pick: Change is ignored while busy.
  await until(() => idle() && root.querySelector('[data-action="unpick"]'), "pick placed");
  result.waitingText = root.querySelector(".dock-wait")?.textContent;
  result.pickedText = root.querySelector(".dock-pick")?.textContent?.trim();
  result.handHiddenWhilePicked = hand().length === 0;
  root.querySelector('[data-action="unpick"]').click();
  await until(() => idle() && hand().length > 1, "back to tray");
  const pressedAfterChange = hand().filter((x) => x.getAttribute("aria-pressed") === "true");
  result.selectionKeptAfterChange = pressedAfterChange.length === 1 && pressedAfterChange[0].getAttribute("aria-label").startsWith(a);
  hand().find((x) => x.getAttribute("aria-label").startsWith(b)).click();
  await until(() => idle() && root.querySelector('[data-action="play"]:not([disabled])'), "play B");
  root.querySelector('[data-action="play"]').click();
  await until(() => {
    answerChoice();
    return turnNow() !== actualTurn || /Round over|Final/.test(status());
  }, "reveal", 60000);
  result.choicesAnswered = choicesAnswered;
  const after = plateOf();
  result.plates = after;
  result.ok =
    after.length === platesBefore.length + 1 &&
    count(after, b) === count(platesBefore, b) + 1 &&
    (a === b || count(after, a) === count(platesBefore, a)) &&
    result.selectionKeptAfterChange &&
    result.handHiddenWhilePicked;
  return result;
}

/**
 * Lobby menu setup, driven through the host's rendered controls. Extra seats join and leave through
 * their own RoomConnection (a real socket each, in-memory identity). Run it on the host's lobby page.
 * Checks, with the table size changing under the host:
 *  * presets that need more or fewer seats are disabled (a lone host cannot pick Master Menu);
 *  * a custom menu is built in the menu planner, shown dish by dish with each dish's effect, and named "House special";
 *  * a seat leaving makes the spoon menu illegal: the reason shows, Start is disabled, Apply is disabled,
 *    the now-illegal dish can still be deselected, then the menu becomes legal and startable again;
 *  * 7 seats make Menu / Special Order illegal and the preset list reflects 6- and 8-seat limits.
 */
export async function verifyLobbyMenuRules() {
  const { RoomConnection } = await import("/src/client/connection.ts");
  const root = document.getElementById("ui");
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (test, label, ms = 8000) => {
    const start = performance.now();
    for (;;) {
      const value = test();
      if (value) return value;
      if (performance.now() - start > ms) throw new Error(`timeout: ${label}`);
      await sleep(40);
    }
  };
  const q = (selector) => root.querySelector(selector);
  const code = new URLSearchParams(location.search).get("room");
  if (!code || !q(".lobby")) throw new Error("Open the host's lobby first.");
  const memory = () => {
    const map = new Map();
    return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
  };
  const guests = [];
  // leave() frees the seat but keeps the socket open: close it too.
  const retire = async (connection) => {
    await connection.leave().catch(() => undefined);
    connection.dispose();
  };
  const seat = async (n) => {
    while (guests.length < n) {
      const connection = new RoomConnection({ storage: memory() });
      guests.push(connection);
      try {
        await connection.join(code, `Guest${guests.length}`);
      } catch (error) {
        guests.pop();
        connection.dispose();
        throw error;
      }
    }
    while (guests.length > n) await retire(guests.pop());
    await until(() => q(".lobby-players")?.getAttribute("aria-label")?.startsWith(`Players, ${n + 1} of`), `lobby shows ${n + 1} seats`);
  };
  const dlg = () => q('[data-dialog="custom"]');
  const openPlanner = async () => {
    if (!dlg()) q('[data-action="open-custom"]').click();
    return until(dlg, "menu planner");
  };
  const closePlanner = async () => {
    dlg()?.querySelector('[data-action="close-custom"]').click();
    await until(() => !dlg(), "menu planner closed");
  };
  // The planner's set menus, by name: whether each can be picked at this table size.
  const presets = async () => {
    await openPlanner();
    const fits = Object.fromEntries([...dlg().querySelectorAll('[data-action="pick-preset"]')].map((b) => [b.querySelector(".preset-head b").textContent, !b.disabled]));
    await closePlanner();
    return fits;
  };
  // Tonight's menu in the lobby: every dish name, each shown with its effect.
  const strip = () => [...root.querySelectorAll(".menu-dish")].map((li) => li.querySelector("b").textContent);
  const explained = () => [...root.querySelectorAll(".menu-dish")].every((li) => li.querySelector(".menu-dish-rule")?.textContent && li.querySelector(".dish-tag")?.textContent);
  const notes = () => [...root.querySelectorAll(".lobby-note")].map((n) => n.textContent);
  const start = () => q('[data-action="start"]');
  const selected = () => q(".tonights-menu h3").textContent;
  const choosePreset = async (name) => {
    await openPlanner();
    [...dlg().querySelectorAll('[data-action="pick-preset"]')].find((b) => b.querySelector(".preset-head b").textContent === name).click();
    await until(() => dlg().querySelector('.preset-card[aria-pressed="true"] .preset-head b')?.textContent === name, `preset ${name} chosen`);
    dlg().querySelector('[data-action="apply-custom"]').click();
    await until(() => !dlg() && selected() === name && !root.classList.contains("connecting"), `preset ${name} applied`);
  };
  const dish = (action, key) => dlg().querySelector(`[data-action="${action}"][data-key="${key}"]`);
  const result = {};
  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), ...(ok ? {} : { detail }) });

  try {
    await seat(0);
    result.alone = await presets();
    check("lone host cannot pick spoon presets", !result.alone["Master Menu"] && !result.alone["Big Banquet"] && result.alone["My First Meal"], result.alone);

    await seat(2);
    result.three = await presets();
    check("three seats enable spoon presets", result.three["Master Menu"] && result.three["Points Platter"], result.three);
    await choosePreset("Master Menu");
    check("preset menu strip shows spoon and takeout", strip().includes("Spoon") && strip().includes("Takeout Box"), strip());
    check("every dish on tonight's menu says what it does", strip().length === 8 && explained(), strip());
    check("start enabled for a legal menu", !start().disabled, notes());

    await openPlanner();
    check("every planner dish tile shows its effect", [...dlg().querySelectorAll(".dish-tile")].every((t) => t.querySelector(".dish-tile-rule")?.textContent && t.querySelector(".dish-tag")?.textContent));
    check("custom dialog opens on the current menu", dish("dish-roll", "temaki").getAttribute("aria-pressed") === "true");
    dish("dish-roll", "uramaki").click();
    await sleep(40);
    dish("dish-appetizer", "edamame").click();
    await sleep(40);
    dish("dish-special", "menu").click();
    await sleep(40);
    dish("dish-dessert", "pudding").click();
    await sleep(40);
    const applyBox = dlg().querySelector('[data-action="apply-custom"]').getBoundingClientRect();
    check("apply control is on screen without scrolling", applyBox.bottom <= innerHeight && applyBox.top >= 0, applyBox.toJSON());
    {
      // A pick redraws the planner: it must stay where the host scrolled to.
      const body = dlg().querySelector(".planner-body");
      body.scrollTop = body.scrollHeight;
      const scrolled = body.scrollTop;
      const nodes = dlg().querySelector(".planner-body");
      dish("dish-dessert", "green-tea-ice-cream").click();
      await sleep(40);
      const after = dlg().querySelector(".planner-body").scrollTop;
      const redrawn = dlg().querySelector(".planner-body") !== nodes;
      dish("dish-dessert", "pudding").click();
      await sleep(40);
      check("a pick keeps the planner's scroll position", scrolled > 0 && redrawn && Math.abs(after - scrolled) < 2, { scrolled, after, redrawn });
    }
    check("category counts shown", [...dlg().querySelectorAll(".course-count")].map((s) => s.textContent).join("|") === "1/1|3/3|2/2|1/1");
    check("an edited menu is no longer a set menu", !dlg().querySelector('.preset-card[aria-pressed="true"]'));
    dlg().querySelector('[data-action="apply-custom"]').click();
    await until(() => !dlg() && selected() === "House special", "custom applied");
    check("custom menu strip", ["Nigiri", "Uramaki", "Edamame", "Spoon", "Menu", "Pudding"].every((name) => strip().includes(name)), strip());

    await seat(1);
    result.twoSeats = { notes: notes(), startDisabled: start().disabled };
    check("illegal menu after a seat leaves explains why", notes().some((n) => /Spoon|Edamame/.test(n)) && start().disabled, result.twoSeats);
    await openPlanner();
    const spoon = dish("dish-special", "spoon");
    check("illegal selected dish stays deselectable", spoon.getAttribute("aria-pressed") === "true" && !spoon.disabled);
    check("apply disabled with reason while illegal", dlg().querySelector('[data-action="apply-custom"]').disabled && dlg().querySelector(".choice-error"), dlg().innerText);
    spoon.click();
    await sleep(40);
    dish("dish-special", "tea").click();
    await sleep(40);
    dish("dish-appetizer", "edamame").click();
    await sleep(40);
    dish("dish-appetizer", "miso-soup").click();
    await sleep(40);
    check("deselected illegal dishes are blocked again", dish("dish-special", "spoon").disabled && dish("dish-appetizer", "edamame").disabled);
    check("apply enabled once legal", dlg().querySelector('[data-action="apply-custom"]').disabled === false, dlg().innerText);
    dlg().querySelector('[data-action="apply-custom"]').click();
    await until(() => !dlg(), "custom applied for two seats");
    check("legal menu is startable again", !start().disabled && notes().length === 0, notes());

    await seat(6);
    result.seven = await presets();
    check("seven seats block menu and special order presets", !result.seven["Party Sampler"] && !result.seven["Dinner for Two"] && !result.seven["Points Platter"] && result.seven["Big Banquet"], result.seven);
    await choosePreset("Big Banquet");
    check("six-to-eight menu is startable at seven", !start().disabled, notes());
    await seat(1);
    const two = await presets();
    check("back to two seats re-enables the small presets", two["Dinner for Two"] === true && two["Big Banquet"] === false, two);
  } catch (error) {
    check("lobby flow completed", false, String(error?.message ?? error));
  } finally {
    for (const guest of guests.splice(0)) await retire(guest);
    await sleep(200);
  }
  return { ok: checks.every((c) => c.ok), checks, ...result };
}
