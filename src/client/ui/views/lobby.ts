import { TOTAL_ROUNDS, handSizeFor, validateMenu } from "../../../game/catalog";
import { MAX_PLAYERS, MIN_PLAYERS } from "../../../shared/limits";
import type { RoomView } from "../../../shared/protocol";
import { nameOf, playerCountForMenu } from "../game-view";
import { avatar, button, escape, icon } from "../primitives";
import { tonightsMenu } from "./menu-planner";

export function lobby(room: RoomView): string {
  const isHost = room.hostId === room.selfId;
  const count = room.players.length;
  const seatCount = playerCountForMenu(room);
  const problem = validateMenu(room.menu, seatCount);
  // The server refuses to deal while a seat is offline (one kept for a player who dropped, e.g. after End game).
  const offline = room.players.find((p) => !p.connected);
  const startProblem =
    count < MIN_PLAYERS
      ? "Waiting for at least one more friend."
      : offline
        ? `Waiting for ${offline.name} to come back.`
        : validateMenu(room.menu, count);
  const seats = room.players
    .map((p, i) => {
      const host = p.id === room.hostId;
      const label = `${p.name}${p.id === room.selfId ? " (you)" : ""}${host ? ", host" : ""}${p.connected ? "" : ", offline"}`;
      return `<li aria-label="${escape(label)}" class="lobby-seat${p.connected ? "" : " offline"}">${avatar(p.name, i, host ? "host" : "", p.avatar)}<span class="lobby-name">${escape(p.name)}</span>${p.id === room.selfId ? `<small>you</small>` : ""}${p.connected ? "" : `<small class="offline-tag">offline</small>`}${host ? `<span class="lobby-host" title="Host">${icon("crown")}</span>` : ""}</li>`;
    })
    .join("");
  const open = MAX_PLAYERS - count;
  const vacant =
    open > 0
      ? `<p class="lobby-open">${open} ${open === 1 ? "seat" : "seats"} open · share the invite link</p>`
      : "";
  const change = isHost
    ? button({
        action: "open-custom",
        label: "Change the menu",
        cls: "secondary change-menu",
        body: `${icon("menu")} Change menu`,
      })
    : `<p class="menu-host-note">${icon("crown")} ${escape(nameOf(room, room.hostId))} chooses the menu</p>`;
  const notes = [problem, startProblem !== problem ? startProblem : ""].filter(
    Boolean,
  );
  const startButton = isHost
    ? `<button class="primary coral" type="button" data-action="start"${startProblem ? " disabled" : ""}>${icon("arrow")} Start dinner</button>`
    : `<p class="room-meta" role="status">${icon("crown")} Waiting for ${escape(nameOf(room, room.hostId))} to start</p>`;
  return `<section class="host-panel lobby" data-scroll-key="lobby" aria-label="Table ${escape(room.code)}"><div class="lobby-side" data-scroll-key="lobby-side"><div class="room-code" aria-label="Table code ${escape(room.code.split("").join(" "))}"><small>Table</small>${escape(room.code)}</div><ul class="lobby-players" aria-label="Players, ${count} of ${MAX_PLAYERS}">${seats}</ul>${vacant}
  <div class="copy-row">${button({ action: "copy-link", label: "Copy invite link", cls: "secondary", body: `${icon("link")} Invite link` })}</div>
  ${notes.map((n) => `<p class="lobby-note" role="status">${escape(n)}</p>`).join("")}<div class="lobby-start"><p class="lobby-facts">${TOTAL_ROUNDS} rounds · ${handSizeFor(seatCount)} dishes per tray each round · desserts count at the end</p>${startButton}</div></div>${tonightsMenu(room.menu, change)}</section>`;
}
