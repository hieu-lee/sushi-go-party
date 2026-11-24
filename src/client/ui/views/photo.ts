import { button, icon } from "../primitives";

/**
 * Photo mode's screen: nothing over the restaurant but a way out, the shutter and, on touch screens, a walking pad.
 */
export function photoHud(): string {
  return `<div class="photo-hud">${button({
    action: "photo-exit",
    label: "Exit photo mode",
    cls: "photo-exit",
    body: `${icon("close")}<span>Exit</span>`,
    shortcut: "Escape",
  })}<div class="photo-pad" data-photo-pad aria-hidden="true"><span class="photo-knob"></span></div>${button({
    action: "photo-shutter",
    label: "Take photo",
    cls: "photo-shutter",
    body: `<span class="photo-shutter-ring">${icon("camera")}</span>`,
  })}<div class="photo-flash" aria-hidden="true"></div></div>`;
}
