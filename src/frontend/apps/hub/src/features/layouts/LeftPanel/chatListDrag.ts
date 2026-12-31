import {
  type ChatListSection,
  type CustomChatSection,
} from "@/features/chat/chatSections";
import { chatKey } from "@/features/chat/chatRefs";
import { FAVOURITES_SECTION_ID } from "@/features/drivers/chatSections";
import type { Chat } from "@/features/drivers/types";

import { sectionHeaderOf } from "./listMotion";

/** What the user drags in the conversation list. */
export type DragItem =
  | { kind: "chat"; chat: Chat }
  | { kind: "section"; section: CustomChatSection };

export type DropSide = "before" | "after";

/** Where the dragged item goes once dropped, as the list shows it. */
export type DropTarget =
  | { kind: "new-section" }
  /** In a section: beside a conversation, or where it goes by itself. */
  | {
      kind: "in-section";
      sectionKey: string;
      beside?: { chatKey: string; side: DropSide };
    }
  /** Beside a section, at an index among the others of its account. */
  | {
      kind: "beside-section";
      sectionKey: string;
      side: DropSide;
      index: number;
    };

export const sectionKeyOf = ({ accountId, id }: CustomChatSection): string =>
  `${accountId}:${id}`;

/** The section a conversation dropped there gets, `null` for none. */
export const sectionIdOf = (section: ChatListSection): string | null => {
  switch (section.kind) {
    case "favourites":
      return FAVOURITES_SECTION_ID;
    case "custom":
      return section.section.id;
    default:
      return null;
  }
};

const holds = (section: ChatListSection, key: string) =>
  section.chats.some((chat) => chatKey(chat.ref) === key);

/** The list a conversation goes back to without a section. */
const defaultListOf = (
  chat: Chat,
  splitsOtherChats: boolean,
): ChatListSection["kind"] => {
  if (!splitsOtherChats) {
    return "others";
  }
  return chat.isDirectMessage ? "direct" : "groups";
};

/**
 * Whether a conversation can go in a section: its favourites, the sections of
 * its account and the one list it belongs to without any.
 */
export const acceptsChat = (
  section: ChatListSection,
  chat: Chat,
  splitsOtherChats: boolean,
): boolean => {
  switch (section.kind) {
    case "favourites":
      return true;
    case "custom":
      return section.section.accountId === chat.accountId;
    default:
      return section.kind === defaultListOf(chat, splitsOtherChats);
  }
};

/** Its index among the other conversations of the section. */
export const indexBeside = (
  others: Chat[],
  { chatKey: key, side }: { chatKey: string; side: DropSide },
): number => {
  const index = others.findIndex((chat) => chatKey(chat.ref) === key);
  return side === "before" ? index : index + 1;
};

type Point = { x: number; y: number };

const sideOf = (element: Element, { y }: Point): DropSide => {
  const { top, height } = element.getBoundingClientRect();
  return y < top + height / 2 ? "before" : "after";
};

/**
 * The section under the pointer, or the one above it between two of them. Read
 * in the live layout, as all of this: only the rows near the view are rendered,
 * and the list moves when its empty sections show.
 */
const sectionElementAt = (
  list: Element,
  hit: Element | null,
  { y }: Point,
): Element | null => {
  // What floats over the list hides it.
  if (!hit || !list.contains(hit)) {
    return null;
  }
  return (
    hit.closest("[data-section-key]") ??
    [...list.querySelectorAll("[data-section-key]")]
      .filter((section) => section.getBoundingClientRect().top <= y)
      .at(-1) ??
    null
  );
};

/**
 * The place at this height among the conversations of an open section. Its
 * title stands for the one right below it: the top of the section, unless its
 * first conversations are scrolled under the title.
 */
const placeAt = (
  section: Element,
  point: Point,
): { chatKey: string; side: DropSide } | null => {
  const y = Math.max(
    point.y,
    sectionHeaderOf(section).getBoundingClientRect().bottom,
  );
  const rows = [...section.querySelectorAll("[data-chat-key]")];
  const row =
    rows.find((element) => element.getBoundingClientRect().bottom > y) ??
    // Below its last conversation.
    rows.at(-1);
  const key = row?.getAttribute("data-chat-key");
  return row && key
    ? { chatKey: key, side: sideOf(row, { ...point, y }) }
    : null;
};

export type DropZone = {
  /**
   * The hovered section of the list, even when nothing would change there.
   * `null` over ChatDropAreas, which have a target.
   */
  sectionKey: string | null;
  target: DropTarget | null;
};

const NOWHERE: DropZone = { sectionKey: null, target: null };

const chatDropZone = (
  chat: Chat,
  list: Element,
  sections: ChatListSection[],
  splitsOtherChats: boolean,
  point: Point,
): DropZone => {
  const hit = document.elementFromPoint(point.x, point.y);
  if (hit?.closest("[data-new-section]")) {
    return { sectionKey: null, target: { kind: "new-section" } };
  }
  if (hit?.closest("[data-favourites]")) {
    return {
      sectionKey: null,
      target: { kind: "in-section", sectionKey: "favourites" },
    };
  }
  const element = sectionElementAt(list, hit, point);
  const sectionKey = element?.getAttribute("data-section-key") ?? null;
  const section = sections.find(({ key }) => key === sectionKey);
  if (!element || !section || !sectionKey) {
    return NOWHERE;
  }
  if (!acceptsChat(section, chat, splitsOtherChats)) {
    return { sectionKey, target: null };
  }

  const movedKey = chatKey(chat.ref);
  // The default lists follow the last messages: they have no place to give.
  const beside =
    sectionIdOf(section) !== null &&
    element.getAttribute("data-open") === "true"
      ? placeAt(element, point)
      : null;
  if (!beside) {
    return {
      sectionKey,
      target: holds(section, movedKey)
        ? null
        : { kind: "in-section", sectionKey },
    };
  }

  const others = section.chats.filter(({ ref }) => chatKey(ref) !== movedKey);
  const isInPlace =
    beside.chatKey === movedKey ||
    (holds(section, movedKey) &&
      indexBeside(others, beside) ===
        section.chats.findIndex(({ ref }) => chatKey(ref) === movedKey));
  return {
    sectionKey,
    target: isInPlace ? null : { kind: "in-section", sectionKey, beside },
  };
};

const sectionDropZone = (
  dragged: CustomChatSection,
  list: Element,
  sections: ChatListSection[],
  point: Point,
): DropZone => {
  if (!list.contains(document.elementFromPoint(point.x, point.y))) {
    return NOWHERE;
  }
  const siblings = sections.filter(
    (section) =>
      section.kind === "custom" &&
      section.section.accountId === dragged.accountId,
  );
  const draggedKey = sectionKeyOf(dragged);
  const others = siblings.filter(({ key }) => key !== draggedKey);
  const isAbovePointer = ({ key }: ChatListSection) => {
    const element = list.querySelector(
      `[data-section-key="${CSS.escape(key)}"]`,
    );
    return element !== null && sideOf(element, point) === "after";
  };
  const index = others.filter(isAbovePointer).length;
  const next = others[index];
  const neighbour = next ?? others.at(-1);
  const isInPlace =
    index === siblings.findIndex(({ key }) => key === draggedKey);
  return {
    sectionKey: neighbour?.key ?? null,
    target:
      !neighbour || isInPlace
        ? null
        : {
            kind: "beside-section",
            sectionKey: neighbour.key,
            side: next ? "before" : "after",
            index,
          },
  };
};

/** What dropping the dragged item at this point of the screen would do. */
export const dropZoneAt = (
  item: DragItem,
  list: Element,
  sections: ChatListSection[],
  splitsOtherChats: boolean,
  point: Point,
): DropZone =>
  item.kind === "chat"
    ? chatDropZone(item.chat, list, sections, splitsOtherChats, point)
    : sectionDropZone(item.section, list, sections, point);

export const sameDropTarget = (
  a: DropTarget | null,
  b: DropTarget | null,
): boolean => JSON.stringify(a) === JSON.stringify(b);
