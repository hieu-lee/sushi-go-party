import { AVATAR_LOOKS } from "./avatars";
import { AVATARS, type Avatar } from "../shared/avatars";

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
    speaker: '<path d="m11 4-6 5H2v6h3l6 5zm4 4q4 4 0 8m3-11q7 7 0 14"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    'music-off': '<path d="M9 18V5l11-2v8M3 3l18 18"/><circle cx="6" cy="18" r="3"/>',
    'speaker-off': '<path d="m11 4-6 5H2v6h3l6 5zm5 5 6 6m0-6-6 6"/>',
    exit: '<path d="M9 4H3v16h6m0-8h12m-5-5 5 5-5 5"/>',
    stop: '<rect x="5" y="5" width="14" height="14" rx="3"/>',
    more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
    expand: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
    shrink: '<path d="M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5"/>',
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
/** The home link (with an id, so a render that parses the header again keeps its focus). */
export const brand = `<a class="brand" id="home-link" href="/" aria-label="Sushi Go Party home"><span class="brand-mark">${icon("sushi")}</span><span class="wordmark">Sushi Go!<small>PARTY AT THE TABLE</small></span></a>`;
/** The divider above the join row; a table-code error takes its place (see landingPanel and main.ts's input listener). */
export const JOIN_DIVIDER = '<div class="divider">or join</div>';
/** `typed`: a table code typed into the join row but not sent yet, kept across renders. */
export function landingPanel(name: string, code: string, buddy: Avatar, typed: string, error: { field: "name" | "code"; message: string } | null, recent: string | null): string {
  const resume = recent
    ? `<button class="small-button" type="button" data-action="resume" data-key="${escape(recent)}">Back to table ${escape(recent)}</button>`
    : "";
  const alert = error ? `<p class="choice-error" id="entry-error" role="alert">${escape(error.message)}</p>` : "";
  const nameError = error?.field === "name";
  const codeError = error?.field === "code";
  const invalid = ' aria-invalid="true" aria-describedby="entry-error"';
  const join = `<div class="entry-join-actions">${codeError ? alert : JOIN_DIVIDER}${resume}</div><div class="join-row"><input id="room-code" aria-label="Table code" maxlength="8" placeholder="TABLE CODE" autocomplete="off" value="${escape(typed)}"${codeError ? invalid : ""}><button type="button" data-action="join" aria-label="Join table">${icon("arrow")}</button></div>`;
  const invite = `<input type="hidden" id="room-code" value="${escape(code)}"><button class="small-button" type="button" data-action="home">Start your own table</button>${resume}`;
  return `<section class="hero-copy"><h1>Good food.<br><em>Great company.</em></h1></section>
  <form class="host-panel" id="entry-form">${nameError ? alert : ""}<label class="sr-only" for="player-name">Your name</label><input id="player-name" name="name" maxlength="20" autocomplete="nickname" placeholder="Your name" required value="${escape(name)}"${nameError ? invalid : ""}>${avatarPicker(buddy)}<button class="primary" type="submit" data-action="${code ? "join" : "create"}">${icon(code ? "people" : "plus")}${code ? `Join table ${escape(code)}` : "Set a table"}</button>${code ? invite : join}</form>`;
}

export interface MenuDish {
  type: string;
  name: string;
  description: string;
  color: string;
}
export function paperMenu(dishes: MenuDish[]): string {
  return `<div class="modal-shade" data-action="close-menu"><section class="paper-menu" role="dialog" aria-modal="true" aria-label="Tonight's menu" data-panel><header><button type="button" class="close-button" data-action="close-menu" aria-label="Close menu" aria-keyshortcuts="M">${icon("close")}</button><span class="eyebrow">お 品 書 き</span><h2>Tonight’s menu</h2></header>${dishes.map((d) => `<article class="dish-row"><div class="dish-thumb" style="--dish-color:${escape(d.color)}">${dishImage(d.type)}</div><div><h3>${escape(d.name)}</h3><p>${escape(d.description)}</p></div></article>`).join("")}</section></div>`;
}

/** A seat's chip: its buddy's picture on the seat colour (initials when the buddy is unknown). */
export function avatar(name: string, index: number, extra = "", buddy?: Avatar): string {
  const face = buddy
    ? `<img src="/avatars/${buddy}.png" width="256" height="256" alt="" decoding="async">`
    : escape(name.slice(0, 2).toUpperCase());
  return `<span class="avatar${buddy ? " buddy" : ""} ${extra}" style="--seat-color:${seatColors[index % seatColors.length]}">${face}</span>`;
}

/** Seat buddy picker on the landing form: a radio group of the eight buddies (each with an id, so a render keeps its focus). */
export function avatarPicker(selected: Avatar): string {
  const options = AVATARS.map((id) => {
    const look = AVATAR_LOOKS[id];
    const checked = id === selected;
    return `<label class="buddy-option" title="${escape(look.label)}"><input type="radio" id="buddy-${id}" name="avatar" value="${id}"${checked ? " checked" : ""}><span class="buddy-face"><img src="/avatars/${id}.png" width="256" height="256" alt="" decoding="async"></span><span class="sr-only">${escape(look.label)}</span></label>`;
  }).join("");
  return `<fieldset class="buddy-picker"><legend>Sit as <b>${escape(AVATAR_LOOKS[selected].label)}</b><span class="buddy-swipe">Swipe for more</span></legend><div class="buddy-grid" data-scroll-key="landing-avatars">${options}</div></fieldset>`;
}
