import {
  queryOptions,
  useQueries,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { decorateChat } from "@/features/chat/chatRefs";
import { queryReadOptions } from "@/features/drivers/Driver";
import {
  useDriverEntries,
  type DriverEntry,
} from "@/features/drivers/DriverRegistry";
import type {
  AccountId,
  Chat,
  MergedChatsResult,
} from "@/features/drivers/types";

import { chatKeys } from "../chatKeys";

const mergeChats = (
  entries: DriverEntry[],
  results: UseQueryResult<Chat[], Error>[],
): MergedChatsResult => {
  const byAccount = new Map<AccountId, Chat[]>();
  const accountErrors = new Map<AccountId, unknown>();

  entries.forEach((entry, index) => {
    const result = results[index];
    if (result?.data) {
      byAccount.set(entry.accountId, result.data);
    }
    if (result?.error) {
      accountErrors.set(entry.accountId, result.error);
    }
  });

  return {
    chats: [...byAccount.values()].flat(),
    byAccount,
    accountErrors,
    isLoadingRequiredAccounts: entries.some((entry, index) => {
      const result = results[index];
      return entry.criticality === "required" && result?.isPending;
    }),
    isLoading: results.some((result) => result.isPending),
    isError: results.some((result) => result.isError),
  };
};

const chatsQuery = (entry: DriverEntry) =>
  queryOptions({
    queryKey: chatKeys.chatsOf(entry.accountId),
    queryFn: async (context) => {
      const chats = await entry.driver.getChats(queryReadOptions(context));
      return chats.map((chat) => decorateChat(entry.accountId, chat));
    },
    staleTime: Infinity,
    meta: { noGlobalError: true },
  });

const sameEntries = <K, V>(a: Map<K, V>, b: Map<K, V>): boolean =>
  a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

/**
 * The previous result while nothing it shows changed. A refetch returning the
 * same conversations keeps each account's data object (structural sharing),
 * and a fetch status flip changes nothing shown: returning the same object
 * then spares the conversation list a render.
 */
const keepUnchanged = (
  previous: MergedChatsResult | null,
  next: MergedChatsResult,
): MergedChatsResult =>
  previous &&
  previous.isLoading === next.isLoading &&
  previous.isError === next.isError &&
  previous.isLoadingRequiredAccounts === next.isLoadingRequiredAccounts &&
  sameEntries(previous.byAccount, next.byAccount) &&
  sameEntries(previous.accountErrors, next.accountErrors)
    ? previous
    : next;

export const useChats = (): MergedChatsResult => {
  const entries = useDriverEntries();
  const combine = useCallback(
    (results: UseQueryResult<Chat[], Error>[]) => mergeChats(entries, results),
    [entries],
  );
  const next = useQueries({ queries: entries.map(chatsQuery), combine });
  // The result shown last lives in state, the way React keeps information
  // from previous renders: replacing it during render re-renders at once.
  const [shown, setShown] = useState(next);
  const result = keepUnchanged(shown, next);
  if (result !== shown) {
    setShown(result);
  }
  return result;
};

const hasNoChats = (results: UseQueryResult<Chat[], Error>[]) =>
  results.every(
    (result) =>
      !result.isPending && !result.isError && result.data.length === 0,
  );

/**
 * Whether every account loaded and none has a conversation. A boolean, so a
 * view that only needs this does not re-render with every list change.
 */
export const useHasNoChats = (): boolean => {
  const entries = useDriverEntries();
  return useQueries({ queries: entries.map(chatsQuery), combine: hasNoChats });
};
