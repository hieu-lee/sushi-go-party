import { music } from "../../audio/music";
import { sfx } from "../../audio/sfx";
import type { VoiceState } from "../../net/voice";
import { button, icon } from "../primitives";

/** Full screen is offered on computers only: phones and tablets keep their own browser chrome. */
export const canFullscreen =
  typeof document !== "undefined" &&
  typeof window !== "undefined" &&
  document.fullscreenEnabled === true &&
  !window.matchMedia("(pointer: coarse)").matches;

function micButton(state: Readonly<VoiceState>): string {
  const on = state.status === "on";
  return button({
    action: "mic",
    label: on
      ? state.micEnabled
        ? "Mute microphone"
        : "Unmute microphone"
      : state.status === "requesting"
        ? "Waiting for microphone permission"
        : "Join voice chat",
    cls: `round-button tip${on && state.micEnabled ? " active" : ""}`,
    body: icon(on && !state.micEnabled ? "muted" : "mic"),
    pressed: on ? state.micEnabled : undefined,
    disabled: state.status === "requesting",
  });
}

function soundToggle(cls: string, label = false): string {
  const off = sfx.muted;
  return button({
    action: "toggle-sound",
    label: "Sound effects",
    cls,
    body: `${icon(off ? "speaker-off" : "sound")}${label ? `<span>${off ? "Sound on" : "Sound off"}</span>` : ""}`,
    pressed: !off,
  });
}

/** `label`: the Table options row, named by what it does ("Turn music off"); the round button is the "Music" switch. */
export function musicToggle(
  cls: string,
  label = false,
  off = music.muted,
): string {
  const action = off ? "Turn music on" : "Turn music off";
  return button({
    action: "toggle-music",
    label: label ? action : "Music",
    cls,
    body: `${icon(off ? "music-off" : "music")}${label ? `<span>${action}</span>` : ""}`,
    pressed: label ? undefined : !off,
  });
}

/** Landing only: look around the restaurant on foot before sitting down. */
function photoButton(): string {
  return button({ action: "photo-mode", label: "Photo mode", cls: "round-button tip", body: icon("camera") });
}

function fullscreenToggle(): string {
  if (!canFullscreen) return "";
  const on = document.fullscreenElement !== null;
  return button({
    action: "fullscreen",
    label: on ? "Exit full screen" : "Full screen",
    cls: "round-button tip",
    body: icon(on ? "shrink" : "expand"),
    pressed: on,
    shortcut: "F",
  });
}

interface MoreMenuOptions {
  moreOpen: boolean;
  canEnd: boolean;
  isSeated: boolean;
}

/** `canEnd`: the host sees End game while a game is in progress. */
function moreMenu(
  voiceState: Readonly<VoiceState>,
  { moreOpen, canEnd, isSeated }: MoreMenuOptions,
): string {
  const toggle = `<button type="button" class="round-button tip" data-action="toggle-more" aria-label="Table options" aria-expanded="${moreOpen}" aria-controls="more-panel">${icon("more")}</button>`;
  const panel = moreOpen
    ? `<div class="more-panel" id="more-panel" role="group" aria-label="Table options" data-scroll-key="more-panel">${soundToggle("", true)}${musicToggle("", true)}${voiceState.status === "on" ? button({ action: "voice-leave", label: "Leave voice chat", body: `${icon("sound")}<span>Leave voice</span>` }) : ""}${canEnd ? button({ action: "end-game", label: "End game for everyone", body: `${icon("stop")}<span>End game</span>`, disabled: !isSeated }) : ""}${button({ action: "leave", label: "Leave table", body: `${icon("exit")}<span>Leave table</span>` })}</div>`
    : "";
  return `<div class="more">${toggle}${panel}</div>`;
}

function emoteButton(isSeated: boolean): string {
  return button({
    action: "open-emotes",
    label: "Emotes (E)",
    cls: "round-button tip",
    body: icon("emote"),
    shortcut: "E",
    disabled: !isSeated,
  });
}

/** Landing and lobby: brand on the left. In a match the left corner shows the round instead. */
export function topbar(
  left: string,
  inTable: boolean,
  voiceState: Readonly<VoiceState>,
  /** `photo` (landing only): the 3D restaurant is there to walk around in (no WebGL, no photo mode). */
  opts: Partial<MoreMenuOptions> & { photo?: boolean } = {},
): string {
  const menu = inTable
    ? button({
        action: "open-menu",
        label: "Show the menu",
        cls: "round-button tip",
        body: icon("menu"),
      })
    : button({
        action: "open-menu",
        label: "Show the menu",
        cls: "round-button menu-button",
        body: `${icon("menu")}<span>MENU</span>`,
      });
  const photo = !inTable && (opts.photo ?? false);
  // A fourth button (photo mode, or full screen) and a fifth (both) crowd the wordmark at the narrowest widths.
  const extra = !inTable && (photo || canFullscreen);
  const five = photo && canFullscreen;
  return `<header class="topbar${extra ? " with-extra" : ""}${five ? " with-five" : ""}">${left}<div class="top-actions">${inTable ? "" : `${soundToggle("round-button tip")}${musicToggle("round-button tip")}${photo ? photoButton() : ""}`}${fullscreenToggle()}${menu}${inTable ? `${emoteButton(opts.isSeated ?? false)}${micButton(voiceState)}${moreMenu(voiceState, { moreOpen: opts.moreOpen ?? false, canEnd: opts.canEnd ?? false, isSeated: opts.isSeated ?? false })}` : ""}</div></header>`;
}
