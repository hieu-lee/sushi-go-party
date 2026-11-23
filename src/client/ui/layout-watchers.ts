/**
 * The paper menu's header stays put while the dishes scroll (data-head-fixed, see .paper-menu in styles/dialogs.css) whenever
 * every dish still fits below it (the last one with what lies under it at the end: its bottom margin and the dialog's
 * bottom padding) and the dialog does not scroll sideways: measured, since a wrapped title, zoomed text or a short or
 * narrow window all change that. Its height also sets the menu's scroll-padding-top, so keyboard paging steps by the
 * view below it.
 */
function fitMenuHeader(paper: HTMLElement): void {
  const header = paper.querySelector<HTMLElement>("header");
  if (!header) return;
  // Exact layout heights (every box is border-box; offsetHeight would round to whole pixels, and a bounding box would
  // carry the opening animation's scale).
  const height = (el: Element): number => parseFloat(getComputedStyle(el).height);
  const style = getComputedStyle(paper);
  const head = height(header);
  const room =
    height(paper) -
    parseFloat(style.borderTopWidth) -
    parseFloat(style.borderBottomWidth) -
    head;
  const rows = [...paper.querySelectorAll<HTMLElement>(".dish-row")];
  const last = rows.length - 1;
  // Under the last dish at the end of the scroll: its bottom margin and the dialog's bottom padding.
  const tail = (row: HTMLElement): number =>
    parseFloat(getComputedStyle(row).marginBottom) +
    parseFloat(style.paddingBottom);
  // A dialog too narrow for its dishes scrolls sideways too: its horizontal scrollbar takes part of that room, and the
  // header scrolls away with the dishes. (Layout rounds sizes to 1/64 px, so a dish that fits can measure a hair over
  // the room: 0.02 px of slack, invisible.)
  const fits =
    paper.scrollWidth <= paper.clientWidth &&
    rows.every(
      (row, i) => height(row) + (i === last ? tail(row) : 0) <= room + 0.02,
    );
  paper.toggleAttribute("data-head-fixed", fits);
  paper.style.setProperty("--menu-head", `${head}px`);
}

export class MenuHeaderWatcher {
  private watchedMenu: HTMLElement | null = null;
  // The paper, its header and its dish rows (a font swap can rewrap one) report together: the menu is measured once.
  private readonly observer = new ResizeObserver(() => {
    if (this.watchedMenu) fitMenuHeader(this.watchedMenu);
  });

  /** After a render: the menu shown (a new one, or none) is the one measured. */
  watch(paper: HTMLElement | null): void {
    if (paper === this.watchedMenu) return;
    this.observer.disconnect();
    this.watchedMenu = paper;
    const header = paper?.querySelector("header");
    if (!paper || !header) return;
    // Border boxes: padding changes too (the compact rule's) change what is measured, even where a content box keeps
    // its size.
    const box: ResizeObserverOptions = { box: "border-box" };
    this.observer.observe(paper, box);
    this.observer.observe(header, box);
    for (const row of paper.querySelectorAll(".dish-row"))
      this.observer.observe(row, box);
  }

  dispose(): void {
    this.observer.disconnect();
    this.watchedMenu = null;
  }
}

interface LandingOverlayMetrics {
  top: number;
  formLeft: number;
  formTop: number;
}

export class LandingOverlayWatcher {
  private watched: {
    toolbar: HTMLElement;
    heading: HTMLElement;
    form: HTMLFormElement;
  } | null = null;
  private readonly observer = new ResizeObserver(() => this.refresh());

  constructor(
    private readonly uiEl: HTMLElement,
    private readonly onOverlay: (overlay: LandingOverlayMetrics | null) => void,
  ) {}

  measure(): LandingOverlayMetrics | null {
    if (!this.watched) return null;
    const { toolbar, heading, form } = this.watched;
    const formRect = form.getBoundingClientRect();
    const headingRect = heading.getBoundingClientRect();
    const headingRight =
      headingRect.left + Math.max(headingRect.width, heading.scrollWidth);
    const covered =
      headingRight > formRect.left &&
      headingRect.left < formRect.right &&
      headingRect.bottom > formRect.top &&
      headingRect.top < formRect.bottom;
    heading.style.opacity = covered ? "0" : "";
    const toolbarBottom = toolbar.getBoundingClientRect().bottom;
    return {
      top: covered ? toolbarBottom : Math.max(toolbarBottom, headingRect.bottom),
      formLeft: formRect.left,
      formTop: formRect.top,
    };
  }

  refresh(): void {
    this.onOverlay(this.measure());
  }

  watch(active: boolean): void {
    const toolbar = active
      ? this.uiEl.querySelector<HTMLElement>(".topbar")
      : null;
    const heading = active
      ? this.uiEl.querySelector<HTMLElement>(".hero-copy h1")
      : null;
    const form = active
      ? this.uiEl.querySelector<HTMLFormElement>("#entry-form")
      : null;
    if (
      (this.watched?.toolbar ?? null) === toolbar &&
      (this.watched?.heading ?? null) === heading &&
      (this.watched?.form ?? null) === form
    )
      return;
    this.observer.disconnect();
    this.watched = toolbar && heading && form ? { toolbar, heading, form } : null;
    if (this.watched) {
      for (const element of Object.values(this.watched))
        this.observer.observe(element, { box: "border-box" });
    }
    this.refresh();
  }

  dispose(): void {
    this.observer.disconnect();
    this.watched = null;
  }
}
