import { DISHES, dishName, menuDishKeys, type DishKey, type Menu } from "../../game/catalog";
import type { Avatar } from "../../shared/avatars";

export function escape(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ] ?? char,
  );
}

export const ICON_PATHS = {
  sushi:
    '<rect x="3" y="11" width="18" height="9" rx="4"/><path d="M3 12c0-5 4-8 9-8s9 3 9 8M8 6l3 5m2-6 3 6M8 16h.01M16 16h.01m-6 1.5q2 2 4 0"/>',
  menu: '<path d="M4 3h13a3 3 0 0 1 3 3v15H7a3 3 0 0 1-3-3zm3 0v18m4-13h5m-5 4h5m-5 4h3"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>',
  muted:
    '<path d="m3 3 18 18M9 5V4a3 3 0 0 1 6 0v8m-6-3v3a3 3 0 0 0 5 2M5 10v2a7 7 0 0 0 12 5m2-5v-2M12 19v3m-4 0h8"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  link: '<path d="m10 13 4-4m-6 6-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 2 2-2a4 4 0 0 0-6-6L6 5" transform="translate(4 3) scale(.85)"/>',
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
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  "music-off": '<path d="M9 18V5l11-2v8M3 3l18 18"/><circle cx="6" cy="18" r="3"/>',
  "speaker-off": '<path d="m11 4-6 5H2v6h3l6 5zm5 5 6 6m0-6-6 6"/>',
  exit: '<path d="M9 4H3v16h6m0-8h12m-5-5 5 5-5 5"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="3"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
  expand: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  shrink: '<path d="M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5"/>',
  camera:
    '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.6"/>',
  emote: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.2q3.5 3.2 7 0"/><circle cx="9" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="10" r="1" fill="currentColor" stroke="none"/>',
} as const;

export type IconName = keyof typeof ICON_PATHS;

export function icon(name: IconName): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name]}</svg>`;
}

export type ActionName =
  | "create"
  | "join"
  | "resume"
  | "home"
  | "open-menu"
  | "close-menu"
  | "open-emotes"
  | "inspect-plate"
  | "close-plate"
  | "open-custom"
  | "close-custom"
  | "pick-preset"
  | "dish-roll"
  | "dish-appetizer"
  | "dish-special"
  | "dish-dessert"
  | "apply-custom"
  | "copy-link"
  | "start"
  | "fullscreen"
  | "photo-mode"
  | "photo-exit"
  | "photo-shutter"
  | "toggle-sound"
  | "toggle-music"
  | "toggle-more"
  | "leave"
  | "end-game"
  | "cancel-end"
  | "confirm-end"
  | "cancel-leave"
  | "confirm-leave"
  | "mic"
  | "voice-allow"
  | "voice-cancel"
  | "voice-leave"
  | "reveal-tray"
  | "select-card"
  | "toggle-chopsticks"
  | "toggle-spoon"
  | "toggle-wasabi"
  | "play"
  | "unpick"
  | "choose"
  | "toggle-takeout"
  | "choose-ask"
  | "confirm-choice"
  | "open-scores"
  | "close-scores"
  | "skip-tally"
  | "next-round"
  | "back-lobby";

export type DialogId =
  | "choice"
  | "leave"
  | "end"
  | "voice"
  | "custom"
  | "menu"
  | "scores"
  | "plate";

export function dishImage(type: string, variant?: number): string {
  const file = `${encodeURIComponent(type)}${variant === undefined ? "" : `-${variant}`}`;
  return `<img src="./icons/${file}.png" width="200" height="180" alt="" loading="lazy" decoding="async">`;
}

export function dishChip(type: DishKey | "flipped", variant?: number): string {
  const color = type === "flipped" ? "#d9b48a" : DISHES[type].color;
  return `<span class="dish-thumb" style="--dish-color:${escape(color)}">${dishImage(type, variant)}</span>`;
}

export interface MenuDish {
  type: string;
  name: string;
  description: string;
  color: string;
}

export function menuDishes(menu: Menu): MenuDish[] {
  return menuDishKeys(menu).map((type) => ({
    type,
    name: DISHES[type].name,
    description: DISHES[type].scoring,
    color: DISHES[type].color,
  }));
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
export const brand = `<a class="brand" id="home-link" href="./" aria-label="Sushi Go Party home"><span class="brand-mark">${icon("sushi")}</span><span class="wordmark">Sushi Go!<small>PARTY AT THE TABLE</small></span></a>`;

/** A seat's chip: its buddy's picture on the seat colour (initials when the buddy is unknown). */
export function avatar(name: string, index: number, extra = "", buddy?: Avatar): string {
  const face = buddy
    ? `<img src="./avatars/${buddy}.png" width="256" height="256" alt="" decoding="async">`
    : escape(name.slice(0, 2).toUpperCase());
  return `<span class="avatar${buddy ? " buddy" : ""} ${extra}" style="--seat-color:${seatColors[index % seatColors.length]}">${face}</span>`;
}

export function button(attrs: {
  action: ActionName;
  key?: string;
  label: string;
  cls?: string;
  body?: string;
  disabled?: boolean;
  pressed?: boolean;
  autofocus?: boolean;
  /** The key that presses it from anywhere at the table (announced as aria-keyshortcuts). */
  shortcut?: string;
}): string {
  return `<button type="button" class="${attrs.cls ?? ""}" data-action="${attrs.action}"${attrs.key === undefined ? "" : ` data-key="${escape(attrs.key)}"`} aria-label="${escape(attrs.label)}"${attrs.shortcut ? ` aria-keyshortcuts="${attrs.shortcut}"` : ""}${attrs.disabled ? " disabled" : ""}${attrs.pressed === undefined ? "" : ` aria-pressed="${attrs.pressed}"`}${attrs.autofocus ? " data-autofocus" : ""}>${attrs.body ?? ""}</button>`;
}

/** `title` is trusted HTML (callers escape names). `close` makes the shade and an X dismiss it. */
export function dialogShell(
  id: DialogId,
  title: string,
  body: string,
  close?: ActionName,
  describedBy?: string,
  scrollKey = `dialog-${id}`,
): string {
  const x = close
    ? `<button type="button" class="close-button dialog-close" data-action="${close}" aria-label="Close">${icon("close")}</button>`
    : "";
  return `<div class="modal-shade"${close ? ` data-action="${close}"` : ""}><section class="choice-card" role="dialog" aria-modal="true" aria-labelledby="dlg-title"${describedBy ? ` aria-describedby="${describedBy}"` : ""} data-dialog="${id}" data-scroll-key="${escape(scrollKey)}" data-panel>${x}<h2 id="dlg-title" tabindex="-1"${id === "choice" ? " data-autofocus" : ""}>${title}</h2>${body}</section></div>`;
}

export function cardButton(
  card: { id: string; type: DishKey; variant?: number },
  opts: {
    action: ActionName;
    selected?: boolean;
    disabled?: boolean;
    label?: string;
    text?: string;
  },
): string {
  const name = dishName(card.type, card.variant);
  return `<button type="button" data-action="${opts.action}" data-key="${escape(card.id)}"${opts.selected === undefined ? "" : ` aria-pressed="${opts.selected}"`}${opts.disabled ? " disabled" : ""} aria-label="${escape(opts.label ?? name)}" class="${opts.selected ? "selected" : ""}">${dishChip(card.type, card.variant)}<span>${escape(opts.text ?? name)}</span></button>`;
}
