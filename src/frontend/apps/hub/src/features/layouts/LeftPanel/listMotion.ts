/**
 * The moves of the conversation list. CSS cannot do them alone: only the rows
 * near the view are rendered, and one that changes section is another element.
 * None plays when the user prefers reduced motion.
 */

const EASING = "cubic-bezier(0.2, 0, 0, 1)";
const SLIDE_MS = 160;
/** Also the one of `data-leaving` in LeftPanel.scss. */
export const FADE_MS = 80;

const ROW = "[data-chat-key]";
const SECTION = "[data-section-key]";
const SECTION_HEADER = ".hub__left-panel__section__header";
const SECTION_ITEM_PREFIX = "section:";

export const prefersReducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const itemKeyOf = (item: Element): string =>
  item.getAttribute("data-chat-key") ??
  sectionItemKey(item.closest(SECTION)?.getAttribute("data-section-key") ?? "");

/** The key of a section header among the items of the list. */
export const sectionItemKey = (sectionKey: string): string =>
  `${SECTION_ITEM_PREFIX}${sectionKey}`;

export const sectionHeaderOf = (section: Element): Element =>
  section.querySelector(SECTION_HEADER) ?? section;

const itemsOf = (content: Element): HTMLElement[] => [
  ...content.querySelectorAll<HTMLElement>(`${ROW}, ${SECTION_HEADER}`),
];

/** Its place in an ancestor, whatever moves it for now. */
export const offsetIn = (ancestor: Element, element: HTMLElement): number => {
  let top = 0;
  let current: Element | null = element;
  while (current instanceof HTMLElement && current !== ancestor) {
    top += current.offsetTop;
    current = current.offsetParent;
  }
  return top;
};

/** Where an item is on the screen, and where it goes if it slides there. */
type ItemPlace = { shown: number; settled: number };
export type ItemPlaces = Map<string, ItemPlace>;

export const readPlaces = (content: Element): ItemPlaces => {
  const { top } = content.getBoundingClientRect();
  return new Map(
    itemsOf(content).map((item) => [
      itemKeyOf(item),
      {
        shown: item.getBoundingClientRect().top,
        settled: top + offsetIn(content, item),
      },
    ]),
  );
};

/**
 * Scrolls the list as it changes, for most of the conversations in view to stay
 * where they are. Browsers hold one item instead, which can be the one that
 * moves, once the slides have started, and not all of them do.
 */
export const holdPlaces = (
  content: Element,
  view: Element,
  before: ItemPlaces,
): void => {
  // From its start, the list shows what comes there.
  if (view.scrollTop === 0) {
    return;
  }
  const { top, bottom } = view.getBoundingClientRect();
  const counts = new Map<number, number>();
  for (const [key, { settled }] of readPlaces(content)) {
    const from = before.get(key)?.settled;
    // A section title can stay in view while its section moves.
    const isRow = !key.startsWith(SECTION_ITEM_PREFIX);
    if (isRow && from !== undefined && from > top && from < bottom) {
      const shift = Math.round(settled - from);
      counts.set(shift, (counts.get(shift) ?? 0) + 1);
    }
  }
  // Nothing in view moved: no scroll, which would show the scrollbar.
  if (counts.size === 1 && counts.has(0)) {
    return;
  }
  const [shift = 0] = [...counts].sort(([, a], [, b]) => b - a)[0] ?? [];
  // Twice, to scroll in any case: the browser then forgets the item it held.
  const place = view.scrollTop + shift;
  view.scrollTop = place - 1;
  view.scrollTop = place;
};

const running = new WeakMap<Element, Animation[]>();

/**
 * Slides the items from their former places to the ones the list just gave
 * them. Those that were not there fade in, once the others have made room.
 */
export const slideFromPlaces = (
  content: HTMLElement,
  view: Element,
  before: ItemPlaces,
  /** The item that comes from the pointer instead. */
  landingKey: string | null,
): void => {
  if (before.size === 0 || prefersReducedMotion()) {
    return;
  }
  // Read before: a new move starts from where the last one is.
  running.get(content)?.forEach((animation) => animation.cancel());

  const after = readPlaces(content);
  const { top, bottom } = view.getBoundingClientRect();
  const isInView = (place: number) => place > top - 40 && place < bottom;

  const slides: Animation[] = [];
  const arrivals = new Set<Element>();
  for (const item of itemsOf(content)) {
    const key = itemKeyOf(item);
    const from = before.get(key)?.shown;
    const to = after.get(key)!.shown;
    if (key === landingKey) {
      continue;
    }
    if (from === undefined) {
      if (isInView(to)) {
        // A whole section comes at once: it renders its rows a little later.
        const section = item.closest(SECTION);
        const isNewSection =
          section !== null && !before.has(itemKeyOf(sectionHeaderOf(section)));
        arrivals.add(isNewSection ? section : item);
      }
    } else if (Math.abs(from - to) >= 1 && (isInView(from) || isInView(to))) {
      slides.push(
        item.animate(
          { transform: [`translateY(${from - to}px)`, "none"] },
          { duration: SLIDE_MS, easing: EASING },
        ),
      );
    }
  }
  const delay = slides.length > 0 ? SLIDE_MS / 2 : 0;
  const animations = [
    ...slides,
    ...[...arrivals].map((item) =>
      item.animate(
        { opacity: [0, 1] },
        { duration: FADE_MS, delay, fill: "backwards" },
      ),
    ),
  ];
  running.set(content, animations);
  if (animations.length === 0) {
    return;
  }

  // Lets a row out of its section, which hides what leaves it.
  content.setAttribute("data-sliding", "");
  void Promise.allSettled(animations.map(({ finished }) => finished)).then(
    () => {
      if (running.get(content) === animations) {
        content.removeAttribute("data-sliding");
      }
    },
  );
};

/** The item in the list, or the section it is collapsed in, if in view. */
const placeOf = (view: Element, key: string): DOMRect | null => {
  const item = itemsOf(view).find((element) => itemKeyOf(element) === key);
  const section = item?.closest(SECTION);
  const place =
    section?.getAttribute("data-open") === "false"
      ? sectionHeaderOf(section)
      : item;
  const rect = place?.getBoundingClientRect();
  const { top, bottom } = view.getBoundingClientRect();
  return rect && rect.bottom > top && rect.top < bottom ? rect : null;
};

/**
 * Takes the dropped item from the pointer to its place, once the list moved it
 * there. Followed at each frame, as the top of the list closes meanwhile.
 * Without a place in view, it fades out where it is.
 */
export const landItem = async (
  overlay: Element,
  view: Element,
  key: string | null,
  moved: Promise<void>,
): Promise<void> => {
  if (prefersReducedMotion()) {
    return;
  }
  // dnd-kit removes the overlay with the end of the drag. Its own animation
  // would scroll the list back to where the item was.
  const from = overlay.getBoundingClientRect();
  const ghost = overlay.cloneNode(true) as HTMLElement;
  Object.assign(ghost.style, {
    top: `${from.top}px`,
    left: `${from.left}px`,
    transform: "none",
    transition: "none",
  });
  document.body.append(ghost);
  await moved;

  await new Promise<void>((resolve) => {
    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.min(Math.max(now - start, 0) / SLIDE_MS, 1);
      const to = key === null ? null : placeOf(view, key);
      if (!to) {
        resolve();
        return;
      }
      const eased = 1 - (1 - progress) ** 3;
      const x = (to.left - from.left) * eased;
      const y = (to.top - from.top) * eased;
      ghost.style.transform = `translate(${x}px, ${y}px)`;
      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(step);
  });
  void ghost
    .animate({ opacity: [1, 0] }, { duration: FADE_MS, fill: "forwards" })
    .finished.finally(() => ghost.remove());
};

/** What puts a dialog over a place of the page, from its centered position. */
const over = (dialog: Element, place: DOMRect): string => {
  const rect = dialog.getBoundingClientRect();
  const x = place.left + place.width / 2 - (rect.left + rect.width / 2);
  const y = place.top + place.height / 2 - (rect.top + rect.height / 2);
  return [
    getComputedStyle(dialog).transform.replace("none", ""),
    `translate(${x}px, ${y}px)`,
    `scale(${place.width / rect.width}, ${place.height / rect.height})`,
  ].join(" ");
};

/** Opens a dialog out of a place of the page. */
export const growFrom = (dialog: Element, place: DOMRect): void => {
  if (!prefersReducedMotion()) {
    dialog.animate(
      {
        transform: [over(dialog, place), getComputedStyle(dialog).transform],
        opacity: [0, 1],
      },
      { duration: SLIDE_MS, easing: EASING },
    );
  }
};

/** Closes a dialog into a place of the page. It stays hidden. */
export const shrinkInto = async (
  dialog: Element,
  place: DOMRect,
): Promise<void> => {
  if (prefersReducedMotion()) {
    return;
  }
  const options = {
    duration: SLIDE_MS,
    easing: EASING,
    fill: "forwards",
  } as const;
  dialog.parentElement?.animate({ backgroundColor: "transparent" }, options);
  await dialog
    .animate({ transform: over(dialog, place), opacity: 0 }, options)
    .finished.catch(() => {});
};

export const placeOfSection = (sectionKey: string): DOMRect | undefined =>
  document
    .querySelector(
      `[data-section-key="${CSS.escape(sectionKey)}"] ${SECTION_HEADER}`,
    )
    ?.getBoundingClientRect();
