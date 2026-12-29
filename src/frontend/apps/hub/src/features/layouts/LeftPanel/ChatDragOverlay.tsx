import { DragOverlay, type Modifier } from "@dnd-kit/core";
import { createPortal } from "react-dom";

import { ChatVisualAvatar } from "@/features/chat/components/ChatVisualAvatar";

import type { DragItem } from "./chatListDrag";

/**
 * Right of the list and below the pointer: over the row it was, the dragged
 * item would hide the line that tells where it goes.
 */
const clearOfDropLine = (): Modifier => {
  // Read once a drag: the row then moves with the list, or is not rendered any
  // more once the list scrolls away from it.
  let drag: Event | null = null;
  let grabbedAt = 0;
  return ({ activatorEvent, activeNodeRect, transform }) => {
    if (activatorEvent !== drag) {
      if (!(activatorEvent instanceof MouseEvent) || !activeNodeRect) {
        return transform;
      }
      drag = activatorEvent;
      grabbedAt = activatorEvent.clientY - activeNodeRect.top;
    }
    return {
      ...transform,
      x: transform.x + 16,
      y: transform.y + grabbedAt + 16,
    };
  };
};
const MODIFIERS = [clearOfDropLine()];

/** What follows the pointer during a drag, over the whole page. */
export const ChatDragOverlay = ({ item }: { item: DragItem | null }) => {
  if (typeof document === "undefined") {
    return null;
  }
  return createPortal(
    // It would go back to where it started before the list moves it.
    <DragOverlay
      dropAnimation={null}
      modifiers={MODIFIERS}
      className="hub__chat-drag-overlay"
      zIndex={20}
    >
      {item?.kind === "chat" && (
        <div className="hub__chat-drag-overlay__chat">
          <ChatVisualAvatar chat={item.chat} />
          <span className="hub__chat-drag-overlay__name">{item.chat.name}</span>
        </div>
      )}
      {item?.kind === "section" && (
        <div className="hub__chat-drag-overlay__section">
          <span className="hub__chat-drag-overlay__name">
            {item.section.name}
          </span>
        </div>
      )}
    </DragOverlay>,
    document.body,
  );
};
