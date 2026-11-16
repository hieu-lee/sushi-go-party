export function escape(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ] ?? char,
  );
}

export function icon(name: string): string {
  const paths: Record<string, string> = {
    sushi:
      '<rect x="3" y="11" width="18" height="9" rx="4"/><path d="M3 12c0-5 4-8 9-8s9 3 9 8M8 6l3 5m2-6 3 6M8 16h.01M16 16h.01m-6 1.5q2 2 4 0"/>',
    menu: '<path d="M4 3h13a3 3 0 0 1 3 3v15H7a3 3 0 0 1-3-3zm3 0v18m4-13h5m-5 4h5m-5 4h3"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>',
    muted:
      '<path d="m3 3 18 18M9 5V4a3 3 0 0 1 6 0v8m-6-3v3a3 3 0 0 0 5 2M5 10v2a7 7 0 0 0 12 5m2-5v-2M12 19v3m-4 0h8"/>',
    arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    link: '<path d="m10 13 4-4m-6 6-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 2 2-2a4 4 0 0 0-6-6L6 5" transform="translate(4 3) scale(.85)"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    plate:
      '<ellipse cx="12" cy="13" rx="10" ry="6"/><ellipse cx="12" cy="13" rx="6" ry="3"/><path d="m7 3 4 6m2-7 3 6"/>',
    chopsticks: '<path d="m4 21 9-18m-5 19 9-19"/>',
    people:
      '<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3m1-17a3 3 0 0 1 0 6m2 4a6 6 0 0 1 3 5v2"/>',
    crown: '<path d="m3 6 4 4 5-7 5 7 4-4-2 13H5zm3 10h12"/>',
    bowl: '<path d="M2 10h20a10 10 0 0 1-20 0zm6 10h8M8 6q-2-2 0-4m4 4q-2-2 0-4m4 4q-2-2 0-4"/>',
    leaf: '<path d="M20 3C8 1 2 7 5 15c8 5 17-1 15-12ZM3 21 16 8m-5 5v-5m0 5h5"/>',
    star: '<path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z"/>',
    sound: '<path d="m11 4-6 5H2v6h3l6 5zm4 4q4 4 0 8m3-11q7 7 0 14"/>',
    exit: '<path d="M9 4H3v16h6m0-8h12m-5-5 5 5-5 5"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] ?? paths.sushi}</svg>`;
}

export function dishImage(type: string, variant?: number): string {
  const file = `${encodeURIComponent(type)}${variant === undefined ? "" : `-${variant}`}`;
  return `<img src="/icons/${file}.png" width="200" height="180" alt="" loading="lazy" decoding="async">`;
}

export const seatColors = [
  "#d66c50",
  "#839966",
  "#d0a445",
  "#7e9e9d",
  "#b48caa",
  "#8993ba",
  "#c99171",
  "#8d8776",
];
export const brand = `<a class="brand" href="/" aria-label="Sushi Go Party home"><span class="brand-mark">${icon("sushi")}</span><span class="wordmark">Sushi Go!<small>PARTY AT THE TABLE</small></span></a>`;
export const footer = `<footer class="footer"><span>2–8 FRIENDS <i>·</i> 3 ROUNDS <i>·</i> ENDLESS GOOD COMPANY</span><span class="footer-right"><span>A LITTLE SUSHI. A LOT OF HEART.</span><span class="seal">MADE TO<br>SHARE</span></span></footer>`;

export function landingPanel(name: string, code: string): string {
  return `<section class="hero-copy"><div class="eyebrow"><span class="live-dot"></span> THE TABLE IS SET</div><h1>Good food.<br><em>Great company.</em></h1><p>Pull up a seat. Pick your favorites.<br>Pass a little happiness around.</p><div class="tiny-rule"></div><div class="hero-note">YOUR FAVORITE SUSHI NIGHT, TOGETHER.</div></section>
  <form class="host-panel" id="entry-form"><div class="panel-label">A SEAT AT THE TABLE</div><h2>${code ? "Your friends are waiting." : "Dinner is better together."}</h2><label class="field-label" for="player-name">WHAT SHOULD WE CALL YOU?</label><input id="player-name" name="name" maxlength="20" autocomplete="nickname" placeholder="Your name" required value="${escape(name)}"><button class="primary" type="submit" data-action="${code ? "join" : "create"}">${icon(code ? "people" : "plus")}${code ? "Join the table" : "Set a table"} ${icon("arrow")}</button>${code ? `<input type="hidden" id="room-code" value="${escape(code)}"><p class="panel-foot">TABLE ${escape(code)} · UP TO 8 FRIENDS</p><button class="small-button" type="button" data-action="home">Or start your own table</button>` : `<div class="divider">Already invited?</div><div class="join-row"><input id="room-code" aria-label="Table code" maxlength="8" placeholder="TABLE CODE" autocomplete="off"><button type="button" data-action="join" aria-label="Join table">${icon("arrow")}</button></div><p class="panel-foot">PRIVATE TABLES · NO ACCOUNT NEEDED</p>`}</form>`;
}

export interface MenuDish {
  type: string;
  name: string;
  description: string;
  color: string;
}
export function paperMenu(dishes: MenuDish[]): string {
  return `<div class="modal-shade" data-action="close-menu"><section class="paper-menu" role="dialog" aria-modal="true" aria-label="Tonight's menu" data-panel><header><button class="close-button" data-action="close-menu" aria-label="Close menu">${icon("close")}</button><span class="eyebrow">お 品 書 き</span><h2>Tonight’s menu</h2></header>${dishes.map((d) => `<article class="dish-row"><div class="dish-thumb" style="--dish-color:${escape(d.color)}">${dishImage(d.type)}</div><div><h3>${escape(d.name)}</h3><p>${escape(d.description)}</p></div></article>`).join("")}</section></div>`;
}

export function avatar(name: string, index: number, extra = ""): string {
  return `<span class="avatar ${extra}" style="--seat-color:${seatColors[index % seatColors.length]}">${escape(name.slice(0, 2).toUpperCase())}</span>`;
}
