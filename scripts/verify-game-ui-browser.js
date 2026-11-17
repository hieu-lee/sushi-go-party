// Task-owned browser identities only. Start in each seated page, then await
// window.sushiUiProof.finished. All actions go through the rendered controls.
// `scoreHoldMs` keeps each round's tally on screen before the host continues (0: continue at once,
// which also exercises advancing mid-animation). `closeScores: false` leaves a guest's tally open.
export default function verifyGameUi({ bonuses = true, preferSpecials = true, scoreHoldMs = 0, closeScores = true } = {}) {
  window.sushiUiProof?.cancel();
  const root = document.getElementById("ui");
  if (!root) throw new Error("Open the running game first.");
  const rounds = new Set();
  const actions = {};
  const choicesSeen = new Set();
  let queued = false;
  let stopped = false;
  let holdUntil = 0;
  let holdKey = "";
  let holdTimer;
  let resolveResult;
  const finished = new Promise((resolve) => {
    resolveResult = resolve;
  });
  const end = (result) => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    clearTimeout(deadline);
    clearTimeout(holdTimer);
    resolveResult({ ...result, rounds: [...rounds], choices: [...choicesSeen], actions });
  };
  const click = (selector) => {
    const button = root.querySelector(selector);
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    const action = button.dataset.action;
    actions[action] = (actions[action] ?? 0) + 1;
    button.click();
    return true;
  };
  const step = () => {
    queued = false;
    if (stopped || root.classList.contains("connecting")) return;
    const status = root.querySelector(".status-pill")?.textContent ?? "";
    const round = status.match(/Round (\d) of/);
    if (round) rounds.add(Number(round[1]));
    if (/\bFinal\b/.test(status)) {
      const scores = [...root.querySelectorAll("[data-tally-row]")].map(
        (el) => ({ name: el.dataset.name, score: Number(el.querySelector('.tally-total').dataset.score) }),
      );
      return end({ ok: true, phase: "finished", scores });
    }
    if (root.querySelector('[data-dialog="choice"]')) {
      choicesSeen.add(root.querySelector('[data-dialog="choice"] h2')?.textContent ?? 'choice');
      // Single-dish choices commit on tap; box one dish before confirming takeout.
      if (!root.querySelector('[data-action="toggle-takeout"][aria-pressed="true"]') && click('[data-action="toggle-takeout"]:not([disabled])')) return;
      if (click('[data-action="choose"]:not([disabled])')) return;
      if (click('[data-action="choose-ask"]:not([disabled])')) return;
      click('[data-action="confirm-choice"]:not([disabled])');
      return;
    }
    if (scoreHoldMs > 0 && root.querySelector('[data-action="next-round"]:not([disabled])')) {
      const key = status;
      if (key !== holdKey) {
        holdKey = key;
        holdUntil = performance.now() + scoreHoldMs;
      }
      const wait = holdUntil - performance.now();
      if (wait > 0) {
        clearTimeout(holdTimer);
        holdTimer = setTimeout(schedule, wait + 10);
        return;
      }
    }
    if (click('[data-action="next-round"]:not([disabled])')) return;
    if (closeScores && click('[data-action="close-scores"]')) return;
    if (click('[data-action="start"]:not([disabled])')) return;
    if (click('[data-action="reveal-tray"]')) return;
    if (bonuses && root.querySelector('[data-action="play"]:not([disabled])') && !root.querySelector('[data-action="toggle-chopsticks"][aria-pressed="true"], [data-action="toggle-spoon"][aria-pressed="true"]')) {
      if (click('[data-action="toggle-chopsticks"]') || click('[data-action="toggle-spoon"]')) return;
    }
    if (click('[data-action="play"]:not([disabled])')) return;
    if (root.querySelector('[data-action="unpick"]')) return;
    if (preferSpecials) {
      const special = [...root.querySelectorAll('.a11y-hand [data-action="select-card"]')].find(button => /Menu|Special Order|Chopsticks|Spoon|Takeout Box/.test(button.getAttribute('aria-label') ?? ''));
      if (special) { actions['select-special'] = (actions['select-special'] ?? 0) + 1; special.click(); return; }
    }
    click('.a11y-hand [data-action="select-card"]');
  };
  const schedule = () => {
    if (!queued && !stopped) {
      queued = true;
      queueMicrotask(step);
    }
  };
  const observer = new MutationObserver(schedule);
  observer.observe(root, { subtree: true, childList: true, attributes: true });
  const deadline = setTimeout(
    () =>
      end({
        ok: false,
        error: "UI did not finish in time",
        text: root.innerText.slice(-500),
      }),
    90000 + scoreHoldMs * 3,
  );
  window.sushiUiProof = {
    finished,
    cancel: () => end({ ok: false, error: "canceled" }),
  };
  schedule();
  return { started: true };
}
