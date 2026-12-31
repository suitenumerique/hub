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
import { useLayoutEffect, useRef, useState } from "react";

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
  sectionKeyOf,
} from "./chatListDrag";
import { landItem, sectionItemKey } from "./listMotion";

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

/**
 * The list scrolls when the pointer is this close to its ends, in pixels. The
 * top and the footer of the panel cover about half of it.
 */
const SCROLL_EDGE = 93;

/** Longer than the list takes to show a move. */
const MOVE_TIMEOUT_MS = 500;

type ChatListDragParams = {
  /** The element that scrolls the list. */
  list: HTMLElement | null;
  /** Every conversation: nothing is dragged while a filter hides some. */
  sections: ChatListSection[];
  organisations: ChatOrganisations;
  /** Also gets the area the conversation was dropped on. */
  onNewSection: (chat: Chat, area?: DOMRect) => void;
};

type ChatListDrag = {
  /** The dragged item, if any. */
  item: DragItem | null;
  /** The item on its way from the pointer to its place, if any. */
  landingKey: string | null;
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
  const [landingKey, setLandingKey] = useState<string | null>(null);
  const { moveChats } = useMoveChats();
  const { move: moveSection } = useChatSectionActions();
  // Kept here: dnd-kit forgets the data of a row that is no longer rendered,
  // as when the list scrolls away from it.
  const itemRef = useRef<DragItem | null>(null);
  const isOverDropAreaRef = useRef(false);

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
    isOverDropAreaRef.current = !zone.sectionKey && zone.target !== null;
    // dnd-kit scrolls what is around the hovered section, or around the dragged
    // row, which is no longer rendered once the list scrolls away from it:
    // there is always a section.
    const id = zone.sectionKey ?? droppableContainers[0]?.id;
    return id === undefined ? [] : [{ id, data: { target: zone.target } }];
  };

  const targetOf = ({ collisions }: DragMoveEvent): DropTarget | null =>
    collisions?.[0]?.data?.target ?? null;

  // The list shows a move a little after the drop.
  const onMovedRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    onMovedRef.current?.();
    onMovedRef.current = null;
  }, [sections]);
  const listMoved = () =>
    new Promise<void>((resolve) => {
      onMovedRef.current = resolve;
      setTimeout(resolve, MOVE_TIMEOUT_MS);
    });

  /** Dropped or not, the item goes from the pointer to where it is then. */
  const land = (dragged: DragItem, dropTarget: DropTarget | null) => {
    const overlay = document.querySelector(".hub__chat-drag-overlay");
    if (!overlay || !list) {
      return;
    }
    // The dialog that opens tells where the conversation goes.
    if (dropTarget?.kind === "new-section") {
      void landItem(overlay, list, null, Promise.resolve());
      return;
    }
    const key =
      dragged.kind === "chat"
        ? chatKey(dragged.chat.ref)
        : sectionItemKey(sectionKeyOf(dragged.section));
    setLandingKey(key);
    void landItem(
      overlay,
      list,
      key,
      dropTarget ? listMoved() : Promise.resolve(),
    ).then(() =>
      setLandingKey((current) => (current === key ? null : current)),
    );
  };

  const end = (dropTarget: DropTarget | null) => {
    if (itemRef.current) {
      land(itemRef.current, dropTarget);
    }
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
      onNewSection(
        chat,
        document.querySelector("[data-new-section]")?.getBoundingClientRect(),
      );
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
    landingKey,
    target,
    contextProps: {
      sensors,
      accessibility: ACCESSIBILITY,
      collisionDetection: detectCollisions,
      // Only the list, up and down. It stays still while the user aims at an
      // area of the header.
      autoScroll: {
        threshold: {
          x: 0,
          // A share of its height.
          y:
            item && list ? Math.min(0.3, SCROLL_EDGE / list.clientHeight) : 0.3,
        },
        canScroll: (element) => element === list && !isOverDropAreaRef.current,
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
        end(dropTarget);
      },
      onDragCancel: () => end(null),
    },
  };
};
