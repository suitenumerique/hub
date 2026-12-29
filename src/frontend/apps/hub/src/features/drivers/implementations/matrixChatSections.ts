/**
 * The personal sections of the conversation list, in the format of Element and
 * Tchap, which share them with the Hub:
 *
 * - a conversation is in a section through a room tag, `m.favourite` or the
 *   section's own. The tag's `order` keeps its place, which they do not use;
 * - the names and the order of the sections are in the account data of their
 *   settings. Everything else there is theirs and kept as it is.
 */
import type { MatrixClient, Room } from "matrix-js-sdk/lib/matrix";

import { FAVOURITES_SECTION_ID } from "../chatSections";
import type { ChatOrganisation, ChatSection, LocalChat } from "../types";

export const MATRIX_FAVOURITE_TAG = "m.favourite";
const SECTION_TAG_PREFIX = "element.io.section.";

/** Account data holding the settings of Element Web and Tchap Web. */
export const MATRIX_WEB_SETTINGS = "im.vector.web.settings";
const SECTIONS_SETTING = "RoomList.CustomSectionData";
const SECTIONS_ORDER_SETTING = "RoomList.OrderedCustomSections";
/** Place of the default list among the sections, which Element can move. */
const DEFAULT_LIST_TAG = "chats";

/**
 * Hub-only account data. Element has a setting of its own to list direct chats
 * apart, on by default there: sharing it would change how Tchap looks.
 */
export const MATRIX_HUB_CHAT_LIST = "fr.gouv.lasuite.hub.chat_list";

type WebSettings = Record<string, unknown>;

declare module "matrix-js-sdk/lib/@types/event" {
  interface AccountDataEvents {
    [MATRIX_WEB_SETTINGS]: Record<string, unknown>;
    [MATRIX_HUB_CHAT_LIST]: { split_other_chats: boolean };
  }
}

/** Where a conversation is among the sections. */
export type RoomPlace = Pick<LocalChat, "sectionId" | "sectionOrder">;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const sectionsData = (settings: WebSettings): Record<string, unknown> => {
  const data = settings[SECTIONS_SETTING];
  return isRecord(data) ? data : {};
};

const storedOrder = (settings: WebSettings): string[] => {
  const order = settings[SECTIONS_ORDER_SETTING];
  return Array.isArray(order)
    ? [...new Set(order.filter((tag) => typeof tag === "string"))]
    : [];
};

/** The sections in their order. An entry that is not a section is ignored. */
const sectionsOf = (settings: WebSettings): ChatSection[] => {
  const names = new Map<string, string>();
  for (const [tag, section] of Object.entries(sectionsData(settings))) {
    if (
      tag.startsWith(SECTION_TAG_PREFIX) &&
      isRecord(section) &&
      section.tag === tag &&
      typeof section.name === "string"
    ) {
      names.set(tag, section.name);
    }
  }
  const ordered = storedOrder(settings).filter((tag) => names.has(tag));
  return [...new Set([...ordered, ...names.keys()])].map((id) => ({
    id,
    name: names.get(id)!,
  }));
};

export const readWebSettings = (mx: MatrixClient): WebSettings =>
  mx.getAccountData(MATRIX_WEB_SETTINGS)?.getContent() ?? {};

// Every conversation of the list reads the sections: parsed once per content.
const sectionsByContent = new WeakMap<WebSettings, ChatSection[]>();

const readSections = (mx: MatrixClient): ChatSection[] => {
  const settings = readWebSettings(mx);
  const known = sectionsByContent.get(settings);
  if (known) {
    return known;
  }
  const sections = sectionsOf(settings);
  sectionsByContent.set(settings, sections);
  return sections;
};

export const readChatOrganisation = (mx: MatrixClient): ChatOrganisation => ({
  sections: readSections(mx),
  splitsOtherChats:
    mx.getAccountData(MATRIX_HUB_CHAT_LIST)?.getContent().split_other_chats ===
    true,
});

export const newSectionId = (): string =>
  `${SECTION_TAG_PREFIX}${crypto.randomUUID()}`;

/** A new section goes first, just below Favourites. Element puts it last. */
export const withNewSection = (
  settings: WebSettings,
  { id, name }: ChatSection,
): WebSettings => {
  const order = storedOrder(settings);
  const firstIndex = order.findIndex((tag) =>
    tag.startsWith(SECTION_TAG_PREFIX),
  );
  order.splice(
    firstIndex < 0 ? order.indexOf(MATRIX_FAVOURITE_TAG) + 1 : firstIndex,
    0,
    id,
  );
  return {
    ...settings,
    [SECTIONS_SETTING]: { ...sectionsData(settings), [id]: { tag: id, name } },
    [SECTIONS_ORDER_SETTING]: order,
  };
};

export const withSectionName = (
  settings: WebSettings,
  { id, name }: ChatSection,
): WebSettings => {
  const data = sectionsData(settings);
  const section = data[id];
  return isRecord(section)
    ? {
        ...settings,
        [SECTIONS_SETTING]: { ...data, [id]: { ...section, name } },
      }
    : settings;
};

/**
 * Leaves the tag of the section on its conversations, as Element does: a tag
 * without section counts for nothing.
 */
export const withoutSection = (
  settings: WebSettings,
  id: string,
): WebSettings => {
  const data = { ...sectionsData(settings) };
  delete data[id];
  return {
    ...settings,
    [SECTIONS_SETTING]: data,
    [SECTIONS_ORDER_SETTING]: storedOrder(settings).filter((tag) => tag !== id),
  };
};

/** Reorders the sections among themselves; Element's own entries stay put. */
export const withSectionOrder = (
  settings: WebSettings,
  ids: string[],
): WebSettings => {
  const known = sectionsOf(settings).map((section) => section.id);
  const wanted = ids.filter((id) => known.includes(id));
  // A section added meanwhile by another client goes last.
  const next = [...wanted, ...known.filter((id) => !wanted.includes(id))];
  const order = storedOrder(settings);
  const missing = known.filter((id) => !order.includes(id));
  const defaultListIndex = order.indexOf(DEFAULT_LIST_TAG);
  order.splice(
    defaultListIndex < 0 ? order.length : defaultListIndex,
    0,
    ...missing,
  );
  return {
    ...settings,
    [SECTIONS_ORDER_SETTING]: order.map((tag) =>
      known.includes(tag) ? next.shift()! : tag,
    ),
  };
};

const isSectionTag = (tag: string): boolean =>
  tag === MATRIX_FAVOURITE_TAG || tag.startsWith(SECTION_TAG_PREFIX);

export const sectionTags = (room: Room): string[] =>
  Object.keys(room.tags).filter(isSectionTag);

export const sectionTagOf = (sectionId: string): string =>
  sectionId === FAVOURITES_SECTION_ID ? MATRIX_FAVOURITE_TAG : sectionId;

/** Where the room's tags put it: in one section at most, Favourites first. */
export const roomPlace = (room: Room): RoomPlace => {
  const tags = sectionTags(room);
  if (tags.length === 0) {
    return { sectionId: null };
  }
  const tag = tags.includes(MATRIX_FAVOURITE_TAG)
    ? MATRIX_FAVOURITE_TAG
    : readSections(room.client).find(({ id }) => tags.includes(id))?.id;
  if (!tag) {
    return { sectionId: null };
  }
  const order: unknown = room.tags[tag]?.order;
  return {
    sectionId: tag === MATRIX_FAVOURITE_TAG ? FAVOURITES_SECTION_ID : tag,
    ...(typeof order === "number" ? { sectionOrder: order } : {}),
  };
};

/** Whether the room's tags now say this place, and nothing else. */
export const isRoomPlace = (room: Room, place: RoomPlace): boolean => {
  const tags = sectionTags(room);
  if (place.sectionId === null) {
    return tags.length === 0;
  }
  const tag = sectionTagOf(place.sectionId);
  return (
    tags.length === 1 &&
    tags[0] === tag &&
    room.tags[tag]?.order === place.sectionOrder
  );
};
