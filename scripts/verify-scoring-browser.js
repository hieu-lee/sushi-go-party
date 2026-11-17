// Task-owned browser identities only. Import in a seated page (Vite dev serves /scripts/), call
// watchScoring() before or during a match, then read window.sushiScoringProof.report().
// It only observes the rendered UI: every tally, round banner, seat badge and confetti piece,
// and checks each tally against the seat bar (the authoritative scores) and its own tokens.
export default function watchScoring() {
  window.sushiScoringProof?.stop();
  const root = document.getElementById("ui");
  const layer = document.querySelector(".fx-layer");
  if (!root || !layer) throw new Error("Open the running game first.");
  const started = performance.now();
  const tallies = [];
  const banners = [];
  const problems = [];
  let badges = 0;
  let confetti = 0;
  let maxLayer = 0;
  let current = null;

  const seatScores = () =>
    new Map(
      [...root.querySelectorAll(".seatbar [data-key]")].map((seat) => [
        seat.querySelector(".name")?.textContent ?? "",
        Number(seat.querySelector(".score")?.textContent),
      ]),
    );

  // A settled card must show exactly the authoritative score in every row.
  const checkSettledTotals = (card, key) => {
    for (const row of card.querySelectorAll("[data-tally-row]")) {
      const total = row.querySelector(".tally-total");
      if (total?.textContent?.replace("−", "-") !== total?.dataset.score)
        problems.push(`${key}: ${row.dataset.name} settled total ${total?.textContent} != ${total?.dataset.score}`);
    }
  };

  const inspectTally = () => {
    const card = root.querySelector(".tally-card");
    if (!card) {
      if (current && !current.settledSeen) current.leftLive = performance.now() - current.at;
      current = null;
      return;
    }
    const title = card.querySelector("h2")?.textContent ?? "";
    const status = root.querySelector(".status-pill")?.textContent ?? "";
    const key = `${status.match(/Round \d/)?.[0] ?? ""}|${/Final/.test(status) ? "final" : "round"}`;
    if (!current || current.key !== key) {
      const seats = seatScores();
      const rows = [...card.querySelectorAll("[data-tally-row]")].map((row) => {
        const tokens = [...row.querySelectorAll(".tally-token")].map((t) => Number(t.dataset.points));
        return {
          name: row.dataset.name,
          score: Number(row.querySelector(".tally-total")?.dataset.score),
          gain: Number(row.dataset.gain),
          tokens: tokens.length,
          tokenSum: tokens.reduce((a, b) => a + b, 0),
          seatScore: seats.get(row.dataset.name ?? "") ?? null,
        };
      });
      for (const row of rows) {
        if (row.tokenSum !== row.gain) problems.push(`${key}: ${row.name} tokens ${row.tokenSum} != gain ${row.gain}`);
        if (row.seatScore !== row.score) problems.push(`${key}: ${row.name} tally ${row.score} != seat ${row.seatScore}`);
      }
      for (let i = 1; i < rows.length; i += 1)
        if (rows[i - 1].score < rows[i].score) problems.push(`${key}: rows not in standing order`);
      current = {
        key,
        title,
        at: performance.now(),
        live: !card.classList.contains("settled"),
        settledSeen: card.classList.contains("settled"),
        settleMs: null,
        leftLive: null,
        rows,
      };
      tallies.push(current);
      if (current.settledSeen) checkSettledTotals(card, key);
    }
    if (!current.settledSeen && card.classList.contains("settled")) {
      current.settledSeen = true;
      current.settleMs = Math.round(performance.now() - current.at);
      current.title = title;
      checkSettledTotals(card, current.key);
    }
  };

  const uiObserver = new MutationObserver(inspectTally);
  uiObserver.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  const fxObserver = new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.classList.contains("fx-banner"))
          banners.push({ text: node.textContent, at: Math.round(performance.now() - started) });
        else if (node.classList.contains("fx-badge")) badges += 1;
        else if (node.classList.contains("fx-confetti")) confetti += 1;
      }
    maxLayer = Math.max(maxLayer, layer.childElementCount);
  });
  fxObserver.observe(layer, { childList: true });
  inspectTally();

  window.sushiScoringProof = {
    report: () => ({
      tallies,
      banners,
      badges,
      confetti,
      maxLayer,
      layerNow: layer.childElementCount,
      problems,
    }),
    stop: () => {
      uiObserver.disconnect();
      fxObserver.disconnect();
    },
  };
  return { watching: true };
}

// Layout stress for the current viewport: renders settled tallies for crowded synthetic tables
// (up to 8 seats, 12 tokens, a long name) with the real module and stylesheet, then checks that
// tokens stay in their track, badges stay inside their row, and nothing overlaps the totals.
export async function checkTallyLayout(cases = [[2, false], [3, true], [5, true], [6, false], [8, true]]) {
  const { planTally, tallyMarkup } = await import("/src/client/score-animation.ts");
  const menu = { roll: "uramaki", appetizers: ["onigiri", "tofu", "miso-soup"], specials: ["special-order", "menu"], dessert: "fruit" };
  const round = [["nigiri", "Nigiri x2", 6], ["uramaki", "Uramaki place 1", 8], ["uramaki", "Most uramaki icons (12)", 5], ["onigiri", "Onigiri x5", 16], ["tofu", "Tofu x2", 6], ["miso-soup", "Miso soup x3", 9], ["soy-sauce", "Soy sauce x1 (4 colors)", 0], ["tea", "Tea x1 (biggest set 3)", 3], ["flipped", "Face-down cards x2", 4]];
  const fruit = [["fruit", "watermelon x0", -2], ["fruit", "orange x3", 3], ["fruit", "pineapple x5", 10]];
  const names = ["Bartholomew Longname", "Wasa", "Maki", "Nori", "Ebi", "Tamago", "Ikura", "Unagi"];
  const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const results = [];
  for (const [count, final] of cases) {
    const players = names.slice(0, count).map((name, i) => ({ id: `p${i}`, name, items: round.slice(0, 9 - (i % 4)).map(([dish, label, points]) => ({ dish, label, points: points - i })) }));
    const game = {
      phase: final ? "finished" : "round-end", round: 3, turn: 7, totalRounds: 3, menu, hand: [], choice: null, waitingFor: null, myPick: null,
      bonuses: { chopsticks: [], spoon: [] }, deckCount: 0, lastReveal: null,
      players: players.map((p, i) => ({ id: p.id, name: p.name, played: [], desserts: [], score: 90 - i * 4, handCount: 0, ready: true })),
      roundScores: [{ round: 3, players: players.map((p) => ({ playerId: p.id, total: p.items.reduce((a, b) => a + b.points, 0), items: p.items })) }],
      dessertScores: final ? players.map((p) => ({ playerId: p.id, total: 11, items: fruit.map(([dish, label, points]) => ({ dish, label, points })) })) : null,
      winners: final ? ["p0"] : [],
    };
    const markup = tallyMarkup(planTally(game), { elapsed: Infinity, selfId: "p2" });
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;inset:0;z-index:90;pointer-events:none";
    host.innerHTML = `<div class="modal-shade steady"><section class="score-card tally-card settled">${markup.head}${markup.board}<div class="tally-actions"><button class="primary coral" type="button">Next round</button></div><div class="tally-links"><button class="small-button" type="button">Look at the table</button></div></section></div>`;
    document.body.append(host);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const card = host.querySelector(".tally-card");
    const problems = [];
    for (const row of host.querySelectorAll("[data-tally-row]")) {
      const box = row.getBoundingClientRect();
      const strip = row.querySelector(".tally-tokens").getBoundingClientRect();
      const score = row.querySelector(".tally-score").getBoundingClientRect();
      const name = row.querySelector(".tally-name").getBoundingClientRect();
      const last = [...row.querySelectorAll(".tally-token")].pop().getBoundingClientRect();
      if (overlap(strip, score)) problems.push(`${row.dataset.name}: tokens overlap the total`);
      if (overlap(name, score)) problems.push(`${row.dataset.name}: name overlaps the total`);
      if (last.right > strip.right + 0.5) problems.push(`${row.dataset.name}: tokens overflow their track`);
      if (name.top < box.top - 0.5) problems.push(`${row.dataset.name}: name above its row`);
      for (const badge of row.querySelectorAll(".tally-token b"))
        if (badge.getBoundingClientRect().bottom > box.bottom + 0.5) problems.push(`${row.dataset.name}: badge below its row`);
    }
    results.push({ seats: count, final, height: Math.round(card.getBoundingClientRect().height), scrolls: card.scrollHeight > card.clientHeight, horizontalOverflow: card.scrollWidth > card.clientWidth, problems: [...new Set(problems)] });
    host.remove();
  }
  return { viewport: [innerWidth, innerHeight], results };
}
