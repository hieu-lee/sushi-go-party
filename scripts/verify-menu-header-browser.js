// Run at a table (lobby or match), at any window size: import('/scripts/verify-menu-header-browser.js') and call the
// default export. Opens the paper menu ("Tonight's menu") if it is closed and closes it again afterwards.
// The header (title and Close) stays put while the dishes scroll exactly when every dish still fits below it, the last
// with its bottom margin and the dialog's bottom padding, and the dialog does not scroll sideways (main.ts
// fitMenuHeader). Checked as the window has it (dialogInWindow: the whole dialog inside the window), and again with
// the dialog made short enough to scroll (so the check scrolls at any window size): headerFixedWhereRoom (pinned
// exactly when there is room), unclipped, rowsHoldText, headerTextShown, ruleShown, firstRowShown, pagingOffset
// (scroll-padding-top is the header's height while pinned, else 0), closeInHeader, closeClickable, closeRingShown,
// closeClearOfTitle (focus ring included; at the top, and pinned also at the end), and while pinned, scrolled to the
// end: headerStays, headerAtTop, headerOpaque, headerSpansView, lastRowShown, tabKeepsScroll (Tab brought to Close by
// the focus trap); then a dish growing on its own (as after a late font load) unpins it and shrinking back pins it
// again; exactly the room needed pins (tightFitShowsLast: the last dish then shows whole), half a pixel less does not;
// too short, the header scrolls away (tooShortScrolls, tooShortCloseOk); made narrower than the title, nothing scrolls
// sideways (narrowNoSideScroll); too narrow for a dish, it scrolls sideways unpinned (tooNarrowScrollsSideways);
// closing, a pinned header keeps its offset (leavingKeepsOffset). Keyboard paging itself (Page Down from the focused
// Close) needs a real key press: check it by hand. Another dialog open (the menu planner) is refused. Run it in a
// window at least 170 px wide and 300 px tall (in a narrower one the dialog, at most 92% of it, scrolls sideways at
// every size, so nothing pins).
export default async function verifyMenuHeader() {
  const root = document.getElementById('ui');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const until = async (test, ms) => {
    for (const end = performance.now() + ms; !test() && performance.now() < end; ) await wait(30);
    return test();
  };
  // A menu still closing (from an earlier run, say) is not measured: wait for it to go.
  if (!(await until(() => !root?.querySelector('.paper-menu.leaving'), 1500)))
    throw new Error('The menu is stuck closing.');
  // Another dialog open over the table would hold the menu behind it.
  if ([...(root?.querySelectorAll('.modal-shade') ?? [])].some((shade) => !shade.querySelector('.paper-menu')))
    throw new Error('Close the open dialog first.');
  let opened = false;
  if (!root?.querySelector('.paper-menu')) {
    const open = root?.querySelector('[data-action="open-menu"]');
    if (!open) throw new Error('Open a table (lobby or match).');
    open.click();
    opened = true;
  }
  const paper = root.querySelector('.paper-menu');
  if (!paper) throw new Error('The menu did not open.');
  // Its entrance animation scales it, whoever opened it: measure once it has settled, and with its fonts loaded (one
  // arriving midway would resize the header between a measure and the check that relies on it).
  await Promise.all(paper.getAnimations().map((animation) => animation.finished.catch(() => {})));
  await document.fonts.ready;
  const results = {};
  // A computed scroll padding in px ('auto' counts as 0); anything else (a percentage, a calc()) is not a length in px
  // and reads as NaN, so it fails the comparisons it is used in.
  const pad = (value) => (value === 'auto' ? 0 : /^-?[\d.]+px$/.test(value) ? parseFloat(value) : NaN);
  // Whether a focus ring can be asked for from here: focus({ focusVisible }) (Chrome 145, Firefox 104, Safari 18.4).
  // The browser reads the option only if it knows it.
  let ringFromHere = false;
  document.createElement('button').focus({
    get focusVisible() {
      ringFromHere = true;
      return false;
    },
  });
  if (!ringFromHere)
    results.focusRingByHand = 'This browser cannot show a focus ring from a script: Tab to Close and check its ring.';
  const height = paper.style.height;
  const shift = paper.style.top;
  // The dialog's height in the forced short check (pinned there): a menu the verifier opened is closed from it, so the
  // closing check runs even where the window leaves the header unpinned.
  let pinnedHeight = '';
  const width = paper.style.width;
  // The reader's place, put back afterwards.
  const scrolledTo = paper.scrollTop;
  const scrolledLeft = paper.scrollLeft;
  // Taller than the view below the header, added to a dish to grow it (see below).
  const grow = document.createElement('div');
  try {
    const header = paper.querySelector('header');
    const close = header?.querySelector('[data-action="close-menu"]');
    const rows = [...paper.querySelectorAll('.dish-row')];
    if (!header || !close || rows.length === 0) throw new Error('The menu has no header, Close button or dishes.');
    // Exact layout heights, as main.ts measures them (every box is border-box).
    const exact = (el) => parseFloat(getComputedStyle(el).height);
    const borders = () => {
      const style = getComputedStyle(paper);
      return parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    };
    const tallest = Math.max(...rows.map(exact));
    const bottomPad = () => parseFloat(getComputedStyle(paper).paddingBottom);
    const room = () => exact(paper) - borders() - exact(header);
    // What the dishes need below the header: each row, the last with its bottom margin and the bottom padding under it.
    const tail = (row) => parseFloat(getComputedStyle(row).marginBottom) + bottomPad();
    const need = () => Math.max(...rows.map((row, i) => exact(row) + (i === rows.length - 1 ? tail(row) : 0)));
    const sideways = () => paper.scrollWidth > paper.clientWidth;
    // (0.02 px of slack, as main.ts allows: layout rounds sizes to 1/64 px.)
    const fitsBelow = () => need() <= room() + 0.02;
    const fits = () => !sideways() && fitsBelow();
    const pinned = () => getComputedStyle(header).position === 'sticky';
    // The reader can scroll the dialog that way too (scrollTop and scrollLeft set from here also move hidden overflow).
    const scrolls = (axis) => {
      const style = getComputedStyle(paper);
      return ['auto', 'scroll'].includes(axis === 'x' ? style.overflowX : style.overflowY);
    };
    // An element's laid-out text lies inside its box vertically (not only its boxes: a capped height lets it spill).
    const holdsText = (el) => {
      const box = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].every(
        (r) => r.width === 0 || (r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5),
      );
    };
    // Each dish's text stays inside its row, so the rows' heights the fit is measured by hold all of it.
    const rowsHoldText = () => rows.every((row) => holdsText(row));
    // Nothing in the header or a dish clips what it holds (a box with hidden or clipped overflow narrower or shorter
    // than its contents): what does not fit wraps or spills, to be scrolled to, not cut off.
    const unclipped = () =>
      [header, ...rows].every((part) =>
        [part, ...part.querySelectorAll('*')].every((el) => {
          const style = getComputedStyle(el);
          const clips = (overflow) => overflow !== 'visible';
          return (
            (!clips(style.overflowX) || el.scrollWidth <= el.clientWidth) &&
            (!clips(style.overflowY) || el.scrollHeight <= el.clientHeight)
          );
        }),
      );
    // The header's text (the eyebrow and the title) is drawn, each inside its own box (so neither runs into the other,
    // as a fixed height would let a wrapped eyebrow do).
    const headerTextShown = () =>
      header.querySelector('h2') !== null &&
      [...header.children]
        .filter((el) => el !== close)
        .every((el) => shown(el) && el.getBoundingClientRect().width > 0 && holdsText(el));
    // A computed colour's opacity, whatever its notation (rgb(), rgba(), color(), ... / alpha, transparent).
    const alpha = (colour) => {
      if (colour === 'transparent') return 0;
      const found = colour.match(/\/\s*([\d.]+%?)\s*\)$/) ?? colour.match(/^rgba\((?:[^,]+,){3}\s*([\d.]+%?)\s*\)$/);
      if (!found) return 1;
      return found[1].endsWith('%') ? parseFloat(found[1]) / 100 : parseFloat(found[1]);
    };
    // The header's rule (the line under it) is drawn, along the header's foot, across the text column (the header's
    // width less the dialog's side padding on each side), pinned or not. Its laid-out box, as resolved.
    const ruleShown = () => {
      const rule = getComputedStyle(header, '::after');
      const side = parseFloat(getComputedStyle(paper).paddingLeft);
      const [top, left, width, height] = [rule.top, rule.left, rule.width, rule.height].map(parseFloat);
      return (
        rule.content !== 'none' &&
        rule.visibility === 'visible' &&
        parseFloat(rule.opacity) === 1 &&
        alpha(rule.backgroundColor) > 0 &&
        // Set apart from the header's own background (as with forced colours, CanvasText on Canvas).
        rule.backgroundColor !== getComputedStyle(header).backgroundColor &&
        // About a pixel (at fractional zoom 1 px resolves to a little less).
        height > 0.5 &&
        Math.abs(top + height - header.clientHeight) < 1 &&
        Math.abs(left - side) < 0.5 &&
        Math.abs(width - (header.clientWidth - 2 * side)) < 1
      );
    };
    // Drawn for the reader: not hidden (display, visibility, opacity 0, content-visibility).
    // (Where checkVisibility is missing, before Safari 17.4, the same read from computed styles up the tree.)
    const shown = (el) => {
      if (el.checkVisibility) return el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      if (getComputedStyle(el).visibility !== 'visible') return false;
      for (let node = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || parseFloat(style.opacity) === 0) return false;
      }
      return true;
    };
    // Nothing between the dialog and the element fades it (so what is under it cannot show through).
    const unfaded = (el) => {
      for (let node = el; node && node !== paper; node = node.parentElement)
        if (parseFloat(getComputedStyle(node).opacity) < 1) return false;
      return true;
    };

    // Close, measured where the dialog is scrolled now: in the header's corner, drawn, clickable, its focus ring drawn
    // whole inside the dialog's view, it and the ring clear of the header's text.
    const closeChecks = () => {
      const box = paper.getBoundingClientRect();
      const viewTop = box.top + paper.clientTop;
      const viewLeft = box.left + paper.clientLeft;
      const head = header.getBoundingClientRect();
      const shut = close.getBoundingClientRect();
      const out = {};
      const closeInside = shut.left >= box.left && shut.right <= box.right;
      // Clicks there reach Close itself (nothing in the header, such as its rule, lies over it).
      out.closeClickable = close.contains(
        document.elementFromPoint(shut.left + shut.width / 2, shut.top + shut.height / 2),
      );
      out.closeInHeader = shown(close) && shut.top >= head.top - 1 && shut.bottom <= head.bottom + 1 && closeInside;
      // Its keyboard focus ring (outline and offset around it) is drawn whole, inside the dialog's view. (Where the
      // ring cannot be shown from here, Close's box alone is measured below; the ring is left to a check by hand.)
      let reach = 0;
      if (ringFromHere) {
        const focused = document.activeElement;
        // (Its ring is put back as it was too: shown after a keyboard user's Tab, not after a click.)
        const ringBefore = focused instanceof HTMLElement && focused.matches(':focus-visible');
        // (Blurred first: focusing it again where it already has focus, say from a click, shows no ring.)
        close.blur();
        close.focus({ preventScroll: true, focusVisible: true });
        const ring = getComputedStyle(close);
        // Painted (not outline: none, zero width or see-through) while it has focus as by keyboard.
        const painted =
          ring.outlineStyle !== 'none' && parseFloat(ring.outlineWidth) > 0 && alpha(ring.outlineColor) === 1;
        reach =
          close.matches(':focus-visible') && painted
            ? parseFloat(ring.outlineWidth) + parseFloat(ring.outlineOffset)
            : NaN;
        out.closeRingShown =
          shut.top - reach >= viewTop - 0.5 &&
          shut.left - reach >= viewLeft - 0.5 &&
          shut.right + reach <= viewLeft + paper.clientWidth + 0.5 &&
          shut.bottom + reach <= viewTop + paper.clientHeight + 0.5;
        close.blur();
        if (focused instanceof HTMLElement) focused.focus({ preventScroll: true, focusVisible: ringBefore });
      }
      // In its corner, it and its focus ring clear of the header's text (the eyebrow and title, measured as painted).
      const apart = (r) =>
        r.right <= shut.left - reach ||
        r.left >= shut.right + reach ||
        r.bottom <= shut.top - reach ||
        r.top >= shut.bottom + reach;
      const pen = document.createElement('canvas').getContext('2d');
      out.closeClearOfTitle = [...header.children]
        .filter((el) => el !== close)
        .every((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          // Each line's letters as inked (its text range also holds the font's room above and below them): from the
          // line's top, the font's ascent down to the baseline, less the text's tallest letter, to its lowest.
          const style = getComputedStyle(el);
          pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const m = pen.measureText(el.textContent);
          const size = parseFloat(style.fontSize);
          return [...range.getClientRects()].every((r) => {
            // Without the font's ascent (before Firefox 116), the line's em box instead.
            const inset = Math.max(0, (r.height - size) / 2);
            const baseline = r.top + m.fontBoundingBoxAscent;
            const line = Number.isFinite(baseline)
              ? {
                  left: r.left,
                  right: r.right,
                  top: baseline - m.actualBoundingBoxAscent,
                  bottom: baseline + m.actualBoundingBoxDescent,
                }
              : { left: r.left, right: r.right, top: r.top + inset, bottom: r.bottom - inset };
            return r.width === 0 || apart(line);
          });
        });
      return out;
    };
    // A dialog the verifier sized taller than the window (centred, so its top is above it) is moved down so its header
    // can be looked at and clicked; back in place otherwise. (It is position: relative; top only moves it.) Called
    // after each such resize.
    const place = async () => {
      paper.style.top = shift;
      await frame();
      const top = paper.getBoundingClientRect().top;
      if (top < 0) {
        paper.style.top = -top + 'px';
        await frame();
      }
    };
    const check = async (label) => {
      await frame();
      // As the window has it, the whole dialog lies inside the window (the page does not scroll, so a dialog taller
      // than it would leave dishes out of reach).
      const placed = paper.getBoundingClientRect();
      const inWindow =
        placed.top >= -0.5 &&
        placed.bottom <= innerHeight + 0.5 &&
        placed.left >= -0.5 &&
        placed.right <= innerWidth + 0.5;
      if (label !== 'window') await place();
      const fixed = pinned();
      const out = {
        ...(label === 'window' ? { dialogInWindow: inWindow } : {}),
        headerFixedWhereRoom: fixed === fits(),
        // Nothing in the header or a dish cut off at this size (see unclipped).
        unclipped: unclipped(),
        rowsHoldText: rowsHoldText(),
        headerTextShown: headerTextShown(),
        ruleShown: ruleShown(),
        // From the top (as the menu opens), the first dish starts below the header, not under it, and the header's
        // text (laid out, not only its boxes: a capped height lets it spill) stays inside the header.
        firstRowShown: (() => {
          paper.scrollTop = 0;
          const below = rows[0].getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 0.5;
          return holdsText(header) && below;
        })(),
        // (Only at the top: padding at the bottom would shorten each page too.)
        pagingOffset:
          Math.abs(pad(getComputedStyle(paper).scrollPaddingTop) - (fixed ? exact(header) : 0)) < 0.01 &&
          pad(getComputedStyle(paper).scrollPaddingBottom) === 0,
      };
      // Close at the top, pinned or not.
      paper.scrollTop = 0;
      Object.assign(out, closeChecks());
      if (fixed && paper.scrollHeight > paper.clientHeight) {
        const top = header.getBoundingClientRect().top;
        paper.scrollTop = paper.scrollHeight;
        await frame();
        const box = paper.getBoundingClientRect();
        // The dialog's view (its padding box), where the reader sees anything.
        const viewLeft = box.left + paper.clientLeft;
        const head = header.getBoundingClientRect();
        const last = rows.at(-1).getBoundingClientRect();
        out.headerStays = scrolls('y') && paper.scrollTop > 0 && Math.abs(head.top - top) < 1;
        // Flush with the dialog's top edge, and opaque over the dishes scrolling under it.
        out.headerAtTop = Math.abs(head.top - box.top - paper.clientTop) < 1;
        // (Its background reaches its padding too, where the dishes pass under it.)
        const headerStyle = getComputedStyle(header);
        out.headerOpaque =
          alpha(headerStyle.backgroundColor) === 1 &&
          ['border-box', 'padding-box'].includes(headerStyle.backgroundClip) &&
          unfaded(header);
        // Across the whole view, side padding included, so it covers whatever a dish paints there (a letter too wide
        // to wrap); anything wider would scroll the dialog sideways, which unpins it.
        out.headerSpansView = head.left <= viewLeft + 0.5 && head.right >= viewLeft + paper.clientWidth - 0.5;
        // Painted above the dishes scrolled under it: across the header (a 12 x 6 grid of points, those inside the
        // window) what shows is the header itself. No point in view (a window too small to show it) fails too.
        const grid = Array.from({ length: 72 }, (_, i) => [
          head.left + (((i % 12) + 0.5) / 12) * head.width,
          head.top + ((Math.floor(i / 12) + 0.5) / 6) * head.height,
        ]).filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
        out.headerOnTop = grid.length > 0 && grid.every(([x, y]) => header.contains(document.elementFromPoint(x, y)));
        // And again scrolled to the end, under the pinned header.
        for (const [key, value] of Object.entries(closeChecks())) out[key] = out[key] && value;
        // Tab with focus outside the controls (after a click on a dish's text) leaves the dishes where they are: the
        // menu's focus trap brings focus to Close, and focusing the pinned header's Close must not scroll back to the
        // top. (A script's Tab reaches the game's key handler; it does not move focus by itself, the trap does.)
        {
          const focused = document.activeElement;
          const ringBefore = focused instanceof HTMLElement && focused.matches(':focus-visible');
          if (focused instanceof HTMLElement) focused.blur();
          const at = paper.scrollTop;
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
          await frame();
          out.tabKeepsScroll = document.activeElement === close && Math.abs(paper.scrollTop - at) < 1;
          close.blur();
          if (focused instanceof HTMLElement) focused.focus({ preventScroll: true, focusVisible: ringBefore });
        }
        // No dish paints sideways past the header's edges (where it would show beside the pinned header): its laid-out
        // text and pictures, measured as painted, not only its boxes (a word can overflow its box).
        out.rowsWithinHeader = rows.every((row) => {
          const range = document.createRange();
          range.selectNodeContents(row);
          return [...range.getClientRects()].every(
            (r) => r.width === 0 || (r.left >= head.left - 1 && r.right <= head.right + 1),
          );
        });
        out.lastRowShown = last.top >= head.bottom - 1 && last.bottom <= box.bottom + 1;
        paper.scrollTop = 0;
      }
      const named = (key) => label + key[0].toUpperCase() + key.slice(1);
      return Object.fromEntries(Object.entries(out).map(([key, value]) => [named(key), value]));
    };

    Object.assign(results, await check('window'));
    // Short enough that the dishes scroll, with room for the tallest one below the header: pinned and scrolled.
    paper.style.height = exact(header) + borders() + need() + 40 + 'px';
    pinnedHeight = paper.style.height;
    const scrolled = await check('short');
    results.shortPinned = pinned() && 'shortHeaderStays' in scrolled;
    Object.assign(results, scrolled);
    // A dish growing on its own while the dialog and header keep their sizes (a late font load): no longer pinned;
    // back to its size: pinned again. (Grown by a block added to its text column, so any markup inside it will do.)
    grow.style.height = room() + 10 + 'px';
    (rows[0].lastElementChild ?? rows[0]).append(grow);
    await frame();
    results.rowGrewUnpins = exact(rows[0]) > room() && !fits() && !pinned();
    grow.remove();
    await frame();
    results.rowShrankPins = fits() && pinned();
    // The boundary: exactly the room the dishes need (each row, the last with the bottom padding) pins; half a pixel
    // less does not (so the measure is exact, not rounded). Charging the padding to every row would unpin at the first.
    // Sizes the dialog so the view below its header is `px` (its border-box height is what style.height sets).
    const roomOf = async (px) => {
      paper.style.height = exact(header) + borders() + px + 'px';
      await frame();
    };
    // The header growing on its own (a longer title, zoomed text): the paging offset in use follows it while it stays
    // pinned (the dialog sized to leave room for the dishes below the grown header), and it unpins once the dishes no
    // longer fit below it (the dialog keeping its size).
    const title = header.querySelector('h2');
    if (title) {
      const size = title.style.fontSize;
      const offsetFollows = () =>
        Math.abs(parseFloat(paper.style.getPropertyValue('--menu-head')) - exact(header)) < 0.01 &&
        Math.abs(pad(getComputedStyle(paper).scrollPaddingTop) - (pinned() ? exact(header) : 0)) < 0.01;
      const before = exact(header);
      // Twice its size (whatever the text size); how much that grows the header is measured first.
      const grown = parseFloat(getComputedStyle(title).fontSize) * 2 + 'px';
      title.style.fontSize = grown;
      await frame();
      const spare = (exact(header) - before) / 2;
      title.style.fontSize = size;
      await frame();
      // Room for the dishes and half that growth more below the header as it is, the dialog's height then kept.
      await roomOf(need() + spare);
      title.style.fontSize = grown;
      await frame();
      results.headerGrewUnpins = spare > 0 && exact(header) > before + spare && !pinned() && !fits() && offsetFollows();
      await roomOf(need() + spare);
      // Pinned again with that room (unless the grown title now makes the dialog scroll sideways, which unpins it).
      results.headerGrewPinnedOffset = (sideways() ? !pinned() : pinned()) && offsetFollows();
      title.style.fontSize = size;
      await frame();
    }
    await roomOf(need());
    results.tightFitPins = Math.abs(room() - need()) < 0.02 && pinned();
    // And at that fit, scrolled to the end, the last dish shows whole below the header.
    paper.scrollTop = paper.scrollHeight;
    await frame();
    {
      const head = header.getBoundingClientRect();
      const last = rows.at(-1).getBoundingClientRect();
      const box = paper.getBoundingClientRect();
      // (Within a pixel: the browser snaps the scroll's end to whole pixels; the row's padding keeps its text clear.)
      results.tightFitShowsLast =
        last.top >= head.bottom - 1 && last.bottom <= box.top + paper.clientTop + paper.clientHeight + 1;
    }
    paper.scrollTop = 0;
    await roomOf(need() - 0.5);
    results.justShortUnpins = !pinned();
    // Too short for the tallest dish below the header: it scrolls with the dishes.
    paper.style.height = exact(header) + borders() + tallest / 2 + 'px';
    await frame();
    paper.scrollTop = 0;
    await frame();
    const unpinnedTop = header.getBoundingClientRect().top;
    paper.scrollTop = paper.scrollHeight;
    await frame();
    // Not pinned: the dialog still scrolls to its dishes, and the header scrolls away with them.
    results.tooShortScrolls =
      getComputedStyle(header).position !== 'sticky' &&
      scrolls('y') &&
      paper.scrollTop > 0 &&
      header.getBoundingClientRect().top < unpinnedTop - 1 &&
      ruleShown();
    paper.scrollTop = 0;
    // Close there too, in the unpinned header (the window may have shown only a pinned one).
    await place();
    results.tooShortCloseOk = Object.values(closeChecks()).every(Boolean) && headerTextShown();
    // Narrower than the title's longest word (a narrow window, large text): the header and dishes wrap, so nothing is
    // wider than the view and no horizontal scrollbar takes room from the view below the header.
    paper.style.height = height;
    paper.style.width = '150px';
    await frame();
    results.narrowNoSideScroll =
      !sideways() && paper.offsetHeight - paper.clientHeight - borders() < 1 && unclipped();
    results.narrowHeaderFixedWhereRoom = pinned() === fits();
    // Too narrow for a dish's picture and widest letter: the dialog scrolls sideways (nothing is cut off), and the
    // header is not pinned, even with room for every dish below it (its horizontal scrollbar would take part of it).
    paper.style.width = '40px';
    await frame();
    await roomOf(need() + 40);
    // The reader can scroll there too: hidden (or clipped) overflow still counts in scrollWidth.
    paper.scrollLeft = paper.scrollWidth;
    results.tooNarrowScrollsSideways =
      sideways() &&
      scrolls('x') &&
      paper.scrollLeft > 0 &&
      unclipped() &&
      fitsBelow() &&
      !pinned();
    paper.scrollLeft = 0;
  } finally {
    grow.remove();
    paper.style.height = height;
    paper.style.width = width;
    paper.style.top = shift;
    await frame();
    paper.scrollTop = scrolledTo;
    paper.scrollLeft = scrolledLeft;
    if (opened) {
      if (pinnedHeight) {
        paper.style.height = pinnedHeight;
        await frame();
      }
      // Close, or the backdrop around the dialog if Close is missing.
      const shut =
        root.querySelector('.paper-menu [data-action="close-menu"]') ??
        root.querySelector('.modal-shade[data-action="close-menu"]');
      const headNow = paper.querySelector('header');
      const pinnedBefore = headNow !== null && getComputedStyle(headNow).position === 'sticky';
      shut?.click();
      // While it leaves (its closing animation), a header pinned before stays pinned, with its paging offset.
      await frame();
      const leaving = root.querySelector('.paper-menu.leaving');
      const leavingHeader = leaving?.querySelector('header');
      if (leaving && leavingHeader && pinnedBefore) {
        const offset = pad(getComputedStyle(leaving).scrollPaddingTop);
        results.leavingKeepsOffset =
          getComputedStyle(leavingHeader).position === 'sticky' &&
          Math.abs(offset - parseFloat(getComputedStyle(leavingHeader).height)) < 0.01;
      }
      // Gone before returning, so a run straight after starts from a closed menu.
      results.closedAgain = await until(() => !root.querySelector('.paper-menu'), 1500);
    }
  }
  return { ok: Object.values(results).every(Boolean), size: innerWidth + 'x' + innerHeight, ...results };
}
