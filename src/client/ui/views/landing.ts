import { AVATARS, type Avatar } from "../../../shared/avatars";
import { AVATAR_LOOKS } from "../../avatars";
import type { ConnectionState } from "../../net/connection";
import { escape, icon } from "../primitives";
import type { UiState } from "../state";

/** The divider above the join row; a table-code error takes its place (see landingPanel and main.ts's input listener). */
export const JOIN_DIVIDER = '<div class="divider">or join</div>';

/** Seat buddy picker on the landing form: a radio group of the eight buddies (each with an id, so a render keeps its focus). */
function avatarPicker(selected: Avatar): string {
  const options = AVATARS.map((id) => {
    const look = AVATAR_LOOKS[id];
    const checked = id === selected;
    return `<label class="buddy-option" title="${escape(look.label)}"><input type="radio" id="buddy-${id}" name="avatar" value="${id}"${checked ? " checked" : ""}><span class="buddy-face"><img src="./avatars/${id}.png" width="256" height="256" alt="" decoding="async"></span><span class="sr-only">${escape(look.label)}</span></label>`;
  }).join("");
  return `<fieldset class="buddy-picker"><legend>Sit as <b>${escape(AVATAR_LOOKS[selected].label)}</b><span class="buddy-swipe">Swipe for more</span></legend><div class="buddy-grid" data-scroll-key="landing-avatars">${options}</div></fieldset>`;
}

/** `typed`: a table code typed into the join row but not sent yet, kept across renders. */
function landingPanel(
  name: string,
  code: string,
  buddy: Avatar,
  typed: string,
  error: { field: "name" | "code"; message: string } | null,
  recent: string | null,
): string {
  const resume = recent
    ? `<button class="small-button" type="button" data-action="resume" data-key="${escape(recent)}">Back to table ${escape(recent)}</button>`
    : "";
  const alert = error
    ? `<p class="choice-error" id="entry-error" role="alert">${escape(error.message)}</p>`
    : "";
  const nameError = error?.field === "name";
  const codeError = error?.field === "code";
  const invalid = ' aria-invalid="true" aria-describedby="entry-error"';
  const join = `<div class="entry-join-actions">${codeError ? alert : JOIN_DIVIDER}${resume}</div><div class="join-row"><input id="room-code" aria-label="Table code" maxlength="8" placeholder="TABLE CODE" autocomplete="off" value="${escape(typed)}"${codeError ? invalid : ""}><button type="button" data-action="join" aria-label="Join table">${icon("arrow")}</button></div>`;
  const invite = `<input type="hidden" id="room-code" value="${escape(code)}"><button class="small-button" type="button" data-action="home">Start your own table</button>${resume}`;
  return `<section class="hero-copy"><h1>Good food.<br><em>Great company.</em></h1></section>
  <form class="host-panel" id="entry-form" data-scroll-key="entry-form"><h2 class="entry-title">${icon("plate")}Take a seat</h2><small class="scene-notice">3D unavailable. You can still play.</small>${nameError ? alert : ""}<label class="sr-only" for="player-name">Your name</label><input id="player-name" name="name" maxlength="20" autocomplete="nickname" placeholder="Your name" required value="${escape(name)}"${nameError ? invalid : ""}>${avatarPicker(buddy)}<button class="primary" type="submit" data-action="${code ? "join" : "create"}">${icon(code ? "people" : "plus")}${code ? `Join table ${escape(code)}` : "Set a table"}</button>${code ? invite : join}</form>`;
}

export function landing(
  ui: Readonly<UiState>,
  connectionState: Readonly<ConnectionState>,
  lastRoomCode: string | null,
): string {
  const last = connectionState.view ? null : lastRoomCode;
  return landingPanel(
    ui.name,
    ui.joinCode,
    ui.avatar,
    ui.codeDraft,
    ui.entryError,
    last && last !== ui.joinCode ? last : null,
  );
}
