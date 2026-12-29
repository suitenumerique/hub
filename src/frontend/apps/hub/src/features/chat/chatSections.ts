import {
  DEFAULT_CHAT_ORGANISATION,
  FAVOURITES_SECTION_ID,
} from "@/features/drivers/chatSections";
import type {
  AccountId,
  Chat,
  ChatOrganisation,
  ChatRef,
  ChatSection,
} from "@/features/drivers/types";

import { compareChats } from "./chatSorting";

/** A section made by the user, in the account it belongs to. */
export type CustomChatSection = ChatSection & { accountId: AccountId };

/**
 * One section of the conversation list. Only the first two are personal: the
 * user puts conversations in them and keeps their order.
 */
export type ChatListSection = { key: string; chats: Chat[] } & (
  | { kind: "favourites" | "others" | "direct" | "groups" }
  | { kind: "custom"; section: CustomChatSection }
);

export type ChatOrganisations = Partial<Record<AccountId, ChatOrganisation>>;

/**
 * Order of a personal section: the conversations the user moved keep their
 * place, the others follow by name. New messages change nothing to it.
 */
const compareInSection = (a: Chat, b: Chat): number => {
  if (a.sectionOrder !== b.sectionOrder) {
    if (a.sectionOrder === undefined) {
      return 1;
    }
    return b.sectionOrder === undefined ? -1 : a.sectionOrder - b.sectionOrder;
  }
  return (
    a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: "base",
    }) ||
    a.accountId.localeCompare(b.accountId) ||
    a.id.localeCompare(b.id)
  );
};

/**
 * Splits the conversations between the sections of the list, each in one of
 * them: Favourites, the user's sections, then the other conversations. Without
 * a section any more, as when another client deleted it, a conversation is
 * among the others.
 */
export const buildChatList = (
  chats: Chat[],
  organisations: ChatOrganisations,
  accountIds: AccountId[],
): ChatListSection[] => {
  const favourites: Chat[] = [];
  const others: Chat[] = [];
  const direct: Chat[] = [];
  const groups: Chat[] = [];
  const organisationOf = (accountId: AccountId) =>
    organisations[accountId] ?? DEFAULT_CHAT_ORGANISATION;

  const customSections = accountIds.flatMap((accountId) =>
    organisationOf(accountId).sections.map((section) => ({
      kind: "custom" as const,
      key: `${accountId}:${section.id}`,
      section: { ...section, accountId },
      chats: [] as Chat[],
    })),
  );
  const customByKey = new Map(
    customSections.map((section) => [section.key, section]),
  );

  for (const chat of chats) {
    const custom = customByKey.get(`${chat.accountId}:${chat.sectionId}`);
    if (chat.sectionId === FAVOURITES_SECTION_ID) {
      favourites.push(chat);
    } else if (custom) {
      custom.chats.push(chat);
    } else if (!organisationOf(chat.accountId).splitsOtherChats) {
      others.push(chat);
    } else if (chat.isDirectMessage) {
      direct.push(chat);
    } else {
      groups.push(chat);
    }
  }

  favourites.sort(compareInSection);
  customSections.forEach((section) => section.chats.sort(compareInSection));
  [others, direct, groups].forEach((list) => list.sort(compareChats));

  return [
    { kind: "favourites", key: "favourites", chats: favourites },
    ...customSections,
    { kind: "others", key: "others", chats: others },
    { kind: "direct", key: "direct", chats: direct },
    { kind: "groups", key: "groups", chats: groups },
  ];
};

/** Where a conversation goes: a personal section, or `null` for none. */
export type ChatMove = {
  ref: ChatRef;
  sectionId: string | null;
  sectionOrder?: number;
};

// Below it, places are too close for numbers to tell them apart for long.
const SMALLEST_ORDER_STEP = 1e-6;

const placesBetween = (lower: number, upper: number, count: number) => {
  const step = (upper - lower) / (count + 1);
  return step >= SMALLEST_ORDER_STEP
    ? Array.from({ length: count }, (_, index) => lower + step * (index + 1))
    : null;
};

/**
 * The moves that put a conversation at an index of a personal section, given
 * the other conversations it shows. The ones above it that only had their
 * alphabetical place get one of their own, for the moved one to stay below
 * them; the ones below keep theirs.
 */
export const movesToPlace = (
  moved: ChatRef,
  sectionId: string,
  others: Chat[],
  index: number,
): ChatMove[] => {
  const above = others.slice(0, index);
  const firstUnplaced = above.findIndex(
    (chat) => chat.sectionOrder === undefined,
  );
  const placed = firstUnplaced < 0 ? above : above.slice(0, firstUnplaced);
  const refs = [...above.slice(placed.length).map((chat) => chat.ref), moved];
  const toMoves = (chatRefs: ChatRef[], orders: number[]): ChatMove[] =>
    chatRefs.map((ref, position) => ({
      ref,
      sectionId,
      sectionOrder: orders[position],
    }));

  const orders = placesBetween(
    placed.at(-1)?.sectionOrder ?? 0,
    others[index]?.sectionOrder ?? 1,
    refs.length,
  );
  if (orders) {
    return toMoves(refs, orders);
  }
  // No room left between the two neighbours: spread every place again.
  const all = [
    ...above.map((chat) => chat.ref),
    moved,
    ...others
      .slice(index)
      .filter((chat) => chat.sectionOrder !== undefined)
      .map((chat) => chat.ref),
  ];
  return toMoves(all, placesBetween(0, 1, all.length)!);
};
