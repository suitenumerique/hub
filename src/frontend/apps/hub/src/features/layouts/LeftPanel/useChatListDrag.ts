import {
  type Announcements,
  type CollisionDetection,
  type DndContextProps,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
  MouseSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useRef, useState } from "react";

import { sectionMoveAction, trackEvent } from "@/features/analytics/analytics";
import { chatKey } from "@/features/chat/chatRefs";
import {
  type ChatListSection,
  type ChatOrganisations,
  movesToPlace,
} from "@/features/chat/chatSections";
import { useChatSectionActions } from "@/features/chat/hooks/useChatSectionActions";
import { useMoveChats } from "@/features/chat/hooks/useMoveChats";
import type { Chat } from "@/features/drivers/types";

import {
  type DragItem,
  type DropTarget,
  dropZoneAt,
  indexBeside,
  sameDropTarget,
  sectionIdOf,
} from "./chatListDrag";

// A click moves a little too.
const ACTIVATION = { activationConstraint: { distance: 5 } };

// The mouse is one way among others: the menus do the same from the keyboard,
// and with a screen reader.
const SILENT: Announcements = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};
const ACCESSIBILITY = {
  announcements: SILENT,
  screenReaderInstructions: { draggable: "" },
};

/**
 * Released where it started, a drag ends with a click, on a link or a button
 * the user did not mean to use. dnd-kit keeps it from React only, and not once
 * the drag is cancelled.
 */
const ignoreNextClick = () => {
  const ignore = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", ignore, true);
  window.addEventListener(
    "mouseup",
    // The click comes right after it.
    () => setTimeout(() => window.removeEventListener("click", ignore, true)),
    { capture: true, once: true },
  );
};

type ChatListDragParams = {
  /** The element that scrolls the list. */
  list: HTMLElement | null;
  /** Every conversation, whatever the filter shows. */
  sections: ChatListSection[];
  organisations: ChatOrganisations;
  onNewSection: (chat: Chat) => void;
};

type ChatListDrag = {
  /** The dragged item, if any. */
  item: DragItem | null;
  target: DropTarget | null;
  contextProps: DndContextProps;
};

/** Moves conversations and sections with the mouse. */
export const useChatListDrag = ({
  list,
  sections,
  organisations,
  onNewSection,
}: ChatListDragParams): ChatListDrag => {
  const sensors = useSensors(useSensor(MouseSensor, ACTIVATION));
  const [item, setItem] = useState<DragItem | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const { moveChats } = useMoveChats();
  const { move: moveSection } = useChatSectionActions();
  // Kept here: dnd-kit forgets the data of a row that is no longer rendered,
  // as when the list scrolls away from it.
  const itemRef = useRef<DragItem | null>(null);

  const detectCollisions: CollisionDetection = ({
    droppableContainers,
    pointerCoordinates,
  }) => {
    const dragged = itemRef.current;
    if (!dragged || !list || !pointerCoordinates) {
      return [];
    }
    const accountId =
      dragged.kind === "chat"
        ? dragged.chat.accountId
        : dragged.section.accountId;
    const zone = dropZoneAt(
      dragged,
      list,
      sections,
      organisations[accountId]?.splitsOtherChats ?? false,
      pointerCoordinates,
    );
    // dnd-kit scrolls what is around the hovered section, or around the dragged
    // row, which is no longer rendered once the list scrolls away from it:
    // there is always a section.
    const id = zone.sectionKey ?? droppableContainers[0]?.id;
    return id === undefined ? [] : [{ id, data: { target: zone.target } }];
  };

  const targetOf = ({ collisions }: DragMoveEvent): DropTarget | null =>
    collisions?.[0]?.data?.target ?? null;

  const end = () => {
    itemRef.current = null;
    setItem(null);
    setTarget(null);
  };

  const drop = (dragged: DragItem, dropTarget: DropTarget) => {
    if (dragged.kind === "section") {
      if (dropTarget.kind === "beside-section") {
        moveSection(dragged.section, dropTarget.index, "drag_and_drop");
      }
      return;
    }
    const { chat } = dragged;
    if (dropTarget.kind === "new-section") {
      onNewSection(chat);
      return;
    }
    const section = sections.find(({ key }) => key === dropTarget.sectionKey);
    if (!section || dropTarget.kind !== "in-section") {
      return;
    }
    const { beside } = dropTarget;
    const sectionId = sectionIdOf(section);
    const others = section.chats.filter(
      ({ ref }) => chatKey(ref) !== chatKey(chat.ref),
    );
    const isInSection = others.length < section.chats.length;
    if (!isInSection) {
      trackEvent("chat:action-used", {
        action: sectionMoveAction(chat.sectionId, sectionId),
        trigger: "drag_and_drop",
      });
    }
    moveChats(
      beside && sectionId !== null
        ? movesToPlace(chat.ref, sectionId, others, indexBeside(others, beside))
        : [{ ref: chat.ref, sectionId }],
    );
  };

  return {
    item,
    target,
    contextProps: {
      sensors,
      accessibility: ACCESSIBILITY,
      collisionDetection: detectCollisions,
      // Only the list, up and down.
      autoScroll: {
        // The top of the panel covers a good part of the upper one.
        threshold: { x: 0, y: 0.3 },
        canScroll: (element) => element === list,
      },
      onDragStart: ({ active }: DragStartEvent) => {
        const dragged = (active.data.current as { item: DragItem }).item;
        itemRef.current = dragged;
        setItem(dragged);
        ignoreNextClick();
      },
      onDragMove: (event: DragMoveEvent) => {
        const next = targetOf(event);
        setTarget((current) =>
          sameDropTarget(current, next) ? current : next,
        );
      },
      onDragEnd: (event: DragEndEvent) => {
        const dropTarget = targetOf(event);
        if (itemRef.current && dropTarget) {
          drop(itemRef.current, dropTarget);
        }
        end();
      },
      onDragCancel: end,
    },
  };
};
