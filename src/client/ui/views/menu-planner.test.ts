import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DISHES, PRESET_MENUS, type Menu } from '../../../game/catalog';
import { menuPlanner, tonightsMenu } from './menu-planner';

const MASTER = PRESET_MENUS.find((p) => p.id === 'master-menu')!.menu;
const tiles = (html: string, action: string): Record<string, string> =>
  Object.fromEntries([...html.matchAll(/<button type="button" class="dish-tile([^"]*)" data-action="([^"]+)" data-key="([^"]+)" aria-pressed="(true|false)"([^>]*)>/g)].filter((m) => m[2] === action).map((m) => [m[3]!, `${m[4]}${m[5]!.includes('disabled') ? ' disabled' : ''}`]));

describe('tonightsMenu', () => {
  it('names the set menu and explains every dish on it, course by course', () => {
    const html = tonightsMenu(MASTER, '');
    assert.match(html, /<h3>Master Menu<\/h3>/);
    const dishes = [...html.matchAll(/<li class="menu-dish">.*?<b>([^<]+)<\/b><span class="dish-tag">([^<]+)<\/span><\/p><p class="menu-dish-rule">([^<]+)<\/p>/g)];
    assert.deepEqual(dishes.map((d) => d[1]), ['Nigiri', 'Temaki', 'Onigiri', 'Tofu', 'Sashimi', 'Takeout Box', 'Spoon', 'Fruit']);
    assert.equal(dishes[6]![2], 'Swap for a dish later');
    assert.equal(dishes[6]![3], DISHES.spoon.scoring);
    assert.deepEqual([...html.matchAll(/<h4>([^<]+)<\/h4>/g)].map((m) => m[1]), ['Nigiri', 'Rolls', 'Appetizers', 'Specials', 'Dessert']);
  });

  it('explains every dish without physical board-game jargon', () => {
    const html = menuPlanner(MASTER, 4);
    const jargon = /\b(cards?|decks?|face-down|reshuffles?|draws?|icons?)\b/i;
    for (const [key, dish] of Object.entries(DISHES)) {
      assert.doesNotMatch(dish.scoring, jargon, `${key} scoring should not mention board-game terms`);
    }
    for (const [, tag] of html.matchAll(/<span class="dish-tag">([^<]+)<\/span>/g)) {
      assert.doesNotMatch(tag!, jargon, `dish tag "${tag}" should not mention board-game terms`);
    }
  });

  it('calls a menu that matches no set menu the house special', () => {
    const custom: Menu = { ...MASTER, dessert: 'pudding' };
    assert.match(tonightsMenu(custom, ''), /<h3>House special<\/h3>/);
  });
});

describe('menuPlanner', () => {
  it('marks the set menu the draft matches and blocks set menus the table size cannot play', () => {
    const html = menuPlanner(MASTER, 2);
    assert.match(html, /data-key="master-menu" aria-pressed="true" disabled/, 'a 2-seat table cannot serve the spoon menu');
    assert.match(html, /data-key="dinner-for-two" aria-pressed="false">/);
    assert.match(html, /<span class="seat-limit blocked">3\+ players<\/span>/);
  });

  it('keeps an unplayable chosen dish deselectable, disables the others, and explains the problem', () => {
    const html = menuPlanner(MASTER, 2);
    assert.equal(tiles(html, 'dish-special').spoon, 'true', 'chosen spoon stays clickable to swap it out');
    assert.equal(tiles(html, 'dish-appetizer').edamame, 'false disabled');
    assert.match(html, /<p class="choice-error" role="status">Spoon cannot be used in a 2 player game/);
    assert.match(html, /data-action="apply-custom" disabled/);
  });

  it('gives every control its own focus identity, so a re-render puts focus back on the same one', () => {
    const html = menuPlanner(MASTER, 4);
    const ids = [...html.matchAll(/<button [^>]*data-action="([^"]+)"(?: data-key="([^"]+)")?/g)].map((m) => `${m[1]}:${m[2] ?? ''}`);
    assert.equal(new Set(ids).size, ids.length, ids.filter((id, i) => ids.indexOf(id) !== i).join(', '));
  });

  it('serves a legal draft, shows every dish with its effect, and counts each course', () => {
    const html = menuPlanner(MASTER, 4);
    assert.doesNotMatch(html, /choice-error/);
    assert.match(html, /data-action="apply-custom">/);
    assert.equal([...html.matchAll(/class="dish-tile-rule"/g)].length, 22, 'every dish but nigiri has a tile with its rule');
    assert.deepEqual([...html.matchAll(/class="course-count full">([^<]+)</g)].map((m) => m[1]), ['1/1', '3/3', '2/2', '1/1']);
    assert.deepEqual(Object.entries(tiles(html, 'dish-roll')).filter(([, v]) => v === 'true').map(([k]) => k), ['temaki']);
  });
});
