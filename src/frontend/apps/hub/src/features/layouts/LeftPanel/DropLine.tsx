import { useLayoutEffect, useRef } from "react";

import type { DropTarget } from "./chatListDrag";
import { offsetIn } from "./listMotion";

type DropLineProps = { target: DropTarget };

const elementBeside = (list: Element, target: DropTarget) => {
  switch (target.kind) {
    case "in-section":
      return target.beside
        ? {
            element: list.querySelector<HTMLElement>(
              `[data-chat-key="${CSS.escape(target.beside.chatKey)}"]`,
            ),
            side: target.beside.side,
            // In the middle of the space under each row, part of it.
            before: -3,
            after: -3,
          }
        : null;
    case "beside-section":
      return {
        element: list.querySelector<HTMLElement>(
          `[data-section-key="${CSS.escape(target.sectionKey)}"]`,
        ),
        side: target.side,
        before: -9,
        after: 3,
      };
    default:
      return null;
  }
};

/** Whether a line shows there, rather than the whole section. */
export const hasDropLine = (target: DropTarget | null): target is DropTarget =>
  target?.kind === "beside-section" ||
  (target?.kind === "in-section" && target.beside !== undefined);

/** Where the dragged item goes, sliding from one place to the next. */
export const DropLine = ({ target }: DropLineProps) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const line = ref.current;
    const list = line?.parentElement;
    if (!line || !list) return;
    const beside = elementBeside(list, target);
    if (!beside?.element) return;
    const { element, side } = beside;
    const top =
      offsetIn(list, element) +
      (side === "before" ? beside.before : element.offsetHeight + beside.after);
    line.style.setProperty("--hub-lp-drop-line-top", `${top}px`);
    // Not rendered until then: it shows there first, without sliding.
    line.setAttribute("data-placed", "");
  });

  return (
    <div ref={ref} className="hub__left-panel__drop-line" aria-hidden="true" />
  );
};
