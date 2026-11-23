/**
 * Room set-up: "Tonight's menu" in the lobby (every seat sees what each dish does) and the host's menu planner (set
 * menus, or a menu built course by course, with every dish's effect on its tile).
 */
import {
  DISHES,
  DISH_KEYS,
  PRESET_MENUS,
  menuDishKeys,
  validateMenu,
  type DishCategory,
  type DishKey,
  type Menu,
  type PresetMenu,
} from "../../../game/catalog";
import { dishImage, escape, icon } from "../primitives";

/** How a dish scores, in a few words: the gist before its rule text. */
const DISH_TAGS: Readonly<Record<DishKey, string>> = {
  nigiri: "Points per piece",
  "maki-roll": "Most rolls wins",
  temaki: "Most vs. fewest",
  uramaki: "Race to 10 rolls",
  tempura: "Collect pairs",
  sashimi: "Collect sets of 3",
  dumpling: "More = bigger bonus",
  eel: "Two or none",
  tofu: "Stop at two",
  onigiri: "Mix different shapes",
  edamame: "Better with company",
  "miso-soup": "Only one per turn",
  chopsticks: "Take 2 dishes later",
  "soy-sauce": "Most dish colors",
  tea: "Biggest color group",
  menu: "Pick 1 of 4 from kitchen",
  spoon: "Swap for a dish later",
  "special-order": "Copy a dish",
  "takeout-box": "Box dishes for 2 pts each",
  wasabi: "Triples your next nigiri",
  pudding: "Game end: most vs. fewest",
  "green-tea-ice-cream": "Game end: sets of 4",
  fruit: "Game end: collect each fruit",
};

interface Course {
  category: DishCategory;
  title: string;
  /** How many of the course a menu has, and the planner's action for its tiles (none: always served). */
  pick: number;
  action: string | null;
  note: string;
}

const COURSES: readonly Course[] = [
  { category: "nigiri", title: "Nigiri", pick: 1, action: null, note: "Always on the belt." },
  { category: "roll", title: "Rolls", pick: 1, action: "dish-roll", note: "A race against the whole table: maki and temaki pay out at round end, uramaki as soon as someone reaches 10 rolls." },
  { category: "appetizer", title: "Appetizers", pick: 3, action: "dish-appetizer", note: "Scored at the end of each round." },
  { category: "special", title: "Specials", pick: 2, action: "dish-special", note: "Change how you play or what you score." },
  { category: "dessert", title: "Dessert", pick: 1, action: "dish-dessert", note: "Kept all game, scored once at the very end." },
];

const coursePicks = (menu: Menu, category: DishCategory): string[] =>
  category === "nigiri" ? ["nigiri"] : category === "roll" ? [menu.roll] : category === "appetizer" ? menu.appetizers : category === "special" ? menu.specials : [menu.dessert];

const fits = (count: number, min: number, max: number): boolean => count >= min && count <= max;

/** "3+ players", "2-6 players": shown on dishes and set menus that not every table size can use. */
function seatLimit(min: number, max: number): string {
  if (min <= 2 && max >= 8) return "";
  if (max >= 8) return `${min}+ players`;
  if (min <= 2) return `Up to ${max} players`;
  return `${min}–${max} players`;
}

const thumb = (key: DishKey): string => `<span class="dish-thumb" style="--dish-color:${escape(DISHES[key].color)}">${dishImage(key)}</span>`;

function presetFor(menu: Menu): PresetMenu | undefined {
  const key = menuKey(menu);
  return PRESET_MENUS.find((preset) => menuKey(preset.menu) === key);
}

function menuKey(menu: Menu): string {
  return JSON.stringify([menu.roll, [...menu.appetizers].sort(), [...menu.specials].sort(), menu.dessert]);
}

/** The lobby's menu: its name, then every dish course by course with what it does. `change`: the host's button. */
export function tonightsMenu(menu: Menu, change: string): string {
  const preset = presetFor(menu);
  const courses = COURSES.map((course) => {
    const dishes = coursePicks(menu, course.category)
      .filter((key): key is DishKey => DISH_KEYS.includes(key as DishKey))
      .map(
        (key) =>
          `<li class="menu-dish">${thumb(key)}<div><p class="menu-dish-name"><b>${escape(DISHES[key].name)}</b><span class="dish-tag">${escape(DISH_TAGS[key])}</span></p><p class="menu-dish-rule">${escape(DISHES[key].scoring)}</p></div></li>`,
      )
      .join("");
    return `<li class="menu-course"><h4>${escape(course.title)}</h4><ul>${dishes}</ul></li>`;
  }).join("");
  return `<div class="tonights-menu"><header><span class="eyebrow">Tonight's menu</span><h3>${escape(preset?.name ?? "House special")}</h3><p>${escape(preset?.tagline ?? "A menu built by the host.")}</p>${change}</header><ul class="menu-courses" data-scroll-key="menu-courses" aria-label="Tonight's dishes">${courses}</ul></div>`;
}

/** The host's planner: set menus, every course's dishes with their effects, and the menu taking shape. */
export function menuPlanner(draft: Menu, count: number): string {
  const chosen = presetFor(draft);
  const presets = PRESET_MENUS.map((p) => {
    const ok = fits(count, p.players.min, p.players.max);
    const on = chosen?.id === p.id;
    const limit = seatLimit(p.players.min, p.players.max);
    const dishes = menuDishKeys(p.menu)
      .map((key) => `<span class="preset-dish" title="${escape(DISHES[key].name)}" style="--dish-color:${escape(DISHES[key].color)}">${dishImage(key)}</span>`)
      .join("");
    return `<button type="button" class="preset-card${on ? " selected" : ""}" data-action="pick-preset" data-key="${escape(p.id)}" aria-pressed="${on}"${ok ? "" : " disabled"}><span class="preset-head"><b>${escape(p.name)}</b>${limit ? `<span class="seat-limit${ok ? "" : " blocked"}">${escape(limit)}</span>` : ""}</span><span class="preset-tagline">${escape(p.tagline)}</span><span class="preset-dishes" aria-hidden="true">${dishes}</span><span class="sr-only">${escape(menuDishKeys(p.menu).map((k) => DISHES[k].name).join(", "))}${ok ? "" : `. ${limit} only`}</span></button>`;
  }).join("");

  const courses = COURSES.filter((c) => c.action !== null)
    .map((course) => {
      const picked = coursePicks(draft, course.category);
      const tiles = DISH_KEYS.filter((key) => DISHES[key].category === course.category)
        .map((key) => {
          const info = DISHES[key];
          const on = picked.includes(key);
          const legal = fits(count, info.minPlayers, info.maxPlayers);
          const limit = seatLimit(info.minPlayers, info.maxPlayers);
          return `<button type="button" class="dish-tile${on ? " selected" : ""}${legal ? "" : " illegal"}" data-action="${course.action}" data-key="${key}" aria-pressed="${on}"${!legal && !on ? " disabled" : ""}>${thumb(key)}<span class="dish-tile-text"><span class="dish-tile-name"><b>${escape(info.name)}</b>${limit ? `<span class="seat-limit${legal ? "" : " blocked"}">${escape(limit)}</span>` : ""}</span><span class="dish-tag">${escape(DISH_TAGS[key])}</span><span class="dish-tile-rule">${escape(info.scoring)}</span></span><span class="dish-check" aria-hidden="true">${icon("check")}</span></button>`;
        })
        .join("");
      const done = picked.filter((k) => DISH_KEYS.includes(k as DishKey)).length;
      return `<section class="planner-course" aria-label="${escape(course.title)}, pick ${course.pick}"><header><h4>${escape(course.title)}</h4><span class="course-count${done === course.pick ? " full" : ""}">${done}/${course.pick}</span><p>${escape(course.note)}${course.pick > 1 ? ` Pick ${course.pick}; a new pick replaces the oldest.` : ""}</p></header><div class="dish-tiles">${tiles}</div></section>`;
    })
    .join("");

  const problem = validateMenu(draft, count);
  const summary = menuDishKeys(draft)
    .map((key) => `<li title="${escape(DISHES[key].name)}">${thumb(key)}<span class="sr-only">${escape(DISHES[key].name)}</span></li>`)
    .join("");
  const nigiri = `<p class="planner-nigiri">${thumb("nigiri")}<span><b>Nigiri</b> is always on the belt: ${escape(DISHES.nigiri.scoring)}</span></p>`;
  return `<div class="modal-shade"><section class="menu-planner" role="dialog" aria-modal="true" aria-labelledby="dlg-title" data-dialog="custom" data-panel>
<header class="planner-head"><div><span class="eyebrow">For ${count} at the table</span><h2 id="dlg-title" tabindex="-1">Plan tonight's menu</h2></div><button type="button" class="close-button" data-action="close-custom" data-key="corner" aria-label="Close">${icon("close")}</button></header>
<div class="planner-body" data-scroll-key="planner-body"><section class="planner-presets" aria-label="Set menus"><h3>Set menus <small>a balanced menu in one tap</small></h3><div class="preset-cards" data-scroll-key="preset-cards">${presets}</div></section>
<section class="planner-build" aria-label="Build your own"><h3>Build your own <small>tap dishes to swap them in</small></h3>${nigiri}${courses}</section></div>
<footer class="planner-foot"><div class="planner-summary"><span>${escape(chosen?.name ?? "Your menu")}</span><ul aria-label="Dishes on this menu">${summary}</ul></div>${problem ? `<p class="choice-error" role="status">${escape(problem)}</p>` : ""}<div class="actions"><button class="secondary" type="button" data-action="close-custom">Cancel</button><button class="primary coral" type="button" data-action="apply-custom"${problem ? " disabled" : ""}>${icon("check")} Serve this menu</button></div></footer>
</section></div>`;
}
