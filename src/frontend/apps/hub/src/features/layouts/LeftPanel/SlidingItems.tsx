import { Component } from "react";

import {
  holdPlaces,
  type ItemPlaces,
  readPlaces,
  slideFromPlaces,
} from "./listMotion";

type SlidingItemsProps = {
  /** What the list shows: its items slide when it changes. */
  order: unknown;
  /** The element that scrolls the list, and the content that moves in it. */
  view: HTMLElement | null;
  content: HTMLElement | null;
  /** The item that comes from the pointer instead, if any. */
  landingKey: string | null;
};

/**
 * Slides the conversations and the sections to their new places. A class, as
 * only `getSnapshotBeforeUpdate` reads where they are before React moves them.
 */
export class SlidingItems extends Component<SlidingItemsProps> {
  override getSnapshotBeforeUpdate(
    previous: SlidingItemsProps,
  ): ItemPlaces | null {
    const { order, content } = this.props;
    return content && previous.order !== order ? readPlaces(content) : null;
  }

  override componentDidUpdate(
    _previous: SlidingItemsProps,
    _state: unknown,
    before: ItemPlaces | null,
  ) {
    if (!before) {
      return;
    }
    // Virtuoso renders its rows right after this update, still before a paint.
    queueMicrotask(() => {
      const { view, content, landingKey } = this.props;
      if (view && content) {
        holdPlaces(content, view, before);
        slideFromPlaces(content, view, before, landingKey);
      }
    });
  }

  override render() {
    return null;
  }
}
