// Live observer for public bonus calls (p6 utensils called out at the reveal, p13 the spoon ask announced).
// Task-owned browser identity only. Seat this page at a table whose other seats are
// scripts/verify-advanced-rules-ui-peers.mjs sockets, evaluate the default export (it only watches the DOM; the
// advanced rules verifier plays this seat through the rendered controls), then read window.sushiCallsProof.result().
// It records what the rendered seat bar and dock showed for every call and flags:
//  * a call badge while this seat is still choosing or has committed its draft pick;
//  * an announced spoon whose request is missing or different in the waiting dock of a seat that is not choosing.
// result() = { sightings: ["Name kind#order", ...], requests: [displayed request labels], asks, askDock, violations };
// compare `sightings` with every peer's `calls` and `requests` with the asks the peers actually made (the peers print
// what the views carried and what they asked), so a wrong label cannot match itself.
export default function observePublicCalls() {
  window.sushiCallsProof?.stop();
  const root = document.getElementById("ui");
  if (!root) throw new Error("Open the running game first.");
  const kinds = { Chopsticks: "chopsticks", Spoon: "spoon", Menu: "menu", "Takeout Box": "takeout" };
  const sightings = new Set();
  const violations = [];
  let asks = 0;
  let askDock = 0;
  const requests = new Set();
  const scan = () => {
    const badges = [...root.querySelectorAll(".seat-call")];
    const drafting = root.querySelector('.game-dock[aria-label="Your turn"], .game-dock[aria-label="Pick placed"], .tray-access');
    if (drafting && badges.length > 0) violations.push({ error: "call badge while drafting", titles: badges.map((b) => b.title) });
    for (const badge of badges) {
      const match = /^(.*?) (?:calls|asks for .+? with) (Chopsticks|Spoon|Menu|Takeout Box) (\d+)$/.exec(badge.title);
      if (!match) {
        violations.push({ error: "unreadable badge title", title: badge.title });
        continue;
      }
      sightings.add(`${match[1]} ${kinds[match[2]]}#${match[3]}`);
      if (/ asks for /.test(badge.title)) asks += 1;
    }
    const dock = root.querySelector(".game-dock.quiet")?.textContent ?? "";
    const asked = badges.map((b) => /^(.*?) asks for (.+?) with /.exec(b.title)).find(Boolean);
    if (asked) {
      const [, asker, request] = asked;
      // The chooser (the holder, or the asker with a follow-up) sees a dialog; every other seat must see who asked for what.
      const chooser = root.querySelector('[data-dialog="choice"]') !== null;
      requests.add(request);
      const named = dock.includes(`${asker} asks for ${request}.`);
      if (named) askDock += 1;
      if (!chooser && !named && !dock.trim().startsWith(`${asker} is choosing`)) {
        violations.push({ error: "an announced spoon is not named in the waiting dock", badge: asked[0], dock });
      }
    }
  };
  const observer = new MutationObserver(scan);
  observer.observe(root, { subtree: true, childList: true, attributes: true });
  scan();
  window.sushiCallsProof = {
    stop: () => observer.disconnect(),
    result: () => ({ sightings: [...sightings].sort(), requests: [...requests].sort(), asks, askDock, violations }),
  };
  return { watching: true };
}
