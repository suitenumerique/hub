import {
  hashKey,
  type InfiniteData,
  partialMatchKey,
  type QueryClient,
  type QueryKey,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import { chatKeys } from "@/features/chat/chatKeys";
import { isReactionTogglePending } from "@/features/chat/pendingReactionToggles";
import { isThreadReplySending } from "@/features/chat/pendingThreadReplies";
import { keepReactionOrder } from "@/features/chat/reactions";
import { appendThreadMessage } from "@/features/chat/hooks/chatCompositionCache";
import { useDriverEntries } from "@/features/drivers/DriverRegistry";
import type { ChatEvent } from "@/features/drivers/Driver";
import type {
  AccountId,
  ChatRef,
  ChatMessage,
  ChatMessagesPage,
  ChatQuotedMessage,
  ChatThreadDetail,
  ChatUnread,
} from "@/features/drivers/types";

type ChatMessagesData = InfiniteData<ChatMessagesPage>;

type ScopedChatEvent = {
  accountId: AccountId;
  event: ChatEvent;
};

type MessageNewEvent = Extract<ChatEvent, { type: "message:new" }>;

/**
 * Appends a freshly-received message to the newest page of the infinite-query
 * cache (page 0 holds the latest range; messages within a page are ASC). A
 * no-op when the cache is cold or the message is already present.
 *
 * Messages come in the order sync delivers them, as Element shows them and as
 * a reload reads them: a timestamp from a lagging homeserver may be older than
 * the messages already shown, and must neither drop nor move the message.
 */
const appendMessage = (
  data: ChatMessagesData,
  event: MessageNewEvent,
): ChatMessagesData => {
  const [newest, ...rest] = data.pages;
  // A contextual cache intentionally ends before the live timeline. Appending
  // a live event there would create an artificial gap and corrupt its cursors.
  if (
    !newest ||
    newest.isAtLiveEnd === false ||
    data.pages.some((page) =>
      page.messages.some((m) => m.id === event.message.id),
    )
  ) {
    return data;
  }
  const authors = event.authors
    ? [
        ...newest.authors,
        ...event.authors.filter(
          (a) => !newest.authors.some((existing) => existing.id === a.id),
        ),
      ]
    : newest.authors;
  return {
    ...data,
    pages: [
      { ...newest, authors, messages: [...newest.messages, event.message] },
      ...rest,
    ],
  };
};

/**
 * A fresh copy of a cached message. Its reaction chips keep their order, and
 * stay as they are while this session's toggle on them is in flight.
 */
const withCachedReactions = (
  ref: ChatRef,
  cached: ChatMessage,
  next: ChatMessage,
): ChatMessage => ({
  ...next,
  reactions: isReactionTogglePending(ref, next.id)
    ? cached.reactions
    : keepReactionOrder(cached.reactions, next.reactions),
});

/**
 * A fresh copy of a cached main-timeline message. While this session's reply
 * to its thread is on its way, the driver does not count that reply yet: the
 * count raised for it stands until the send answers.
 */
const withCachedState = (
  ref: ChatRef,
  cached: ChatMessage,
  next: ChatMessage,
): ChatMessage => {
  const fresh = withCachedReactions(ref, cached, next);
  const sent = cached.thread;
  if (!sent || !isThreadReplySending(ref, sent.id)) {
    return fresh;
  }
  return {
    ...fresh,
    thread: next.thread
      ? {
          ...next.thread,
          replyCount: Math.max(sent.replyCount, next.thread.replyCount),
        }
      : sent,
  };
};

/**
 * Applies a patch to a cache now and, when a load of that cache is in flight,
 * once more after it lands: the load read the data before this patch and
 * replaces the cache with it. Element avoids this by re-reading its timeline
 * window for every event. Patches are idempotent, so applying twice is safe.
 */
export const patchAcrossLoads = (
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  patch: () => void,
): void => {
  patch();
  const patchAfterLoad = () => {
    const query = queryClient.getQueryCache().find({ queryKey, exact: true });
    if (query?.state.fetchStatus !== "fetching") {
      return false;
    }
    const again = () => {
      if (!patchAfterLoad()) patch();
    };
    void query.promise?.then(again, again);
    return true;
  };
  patchAfterLoad();
};

/**
 * Cancels the reloads of caches already shown, which would drop an optimistic
 * row. A first load keeps running: cancelled, it would leave its cache with
 * neither data nor a load.
 */
export const cancelReloads = async (
  queryClient: QueryClient,
  queryKey: QueryKey,
): Promise<void> => {
  await Promise.all(
    queryClient
      .getQueryCache()
      .findAll({ queryKey })
      .filter((query) => query.state.data !== undefined)
      .map((query) =>
        queryClient.cancelQueries({ queryKey: query.queryKey, exact: true }),
      ),
  );
};

/**
 * Live messages of the last minute, per conversation. A window loaded outside
 * React Query (around an unread message, see `useChatMessages`) replaces the
 * cache wholesale: it re-applies them so that none read too early is lost.
 */
const RECENT_LIVE_MESSAGES_MS = 60_000;
const recentLiveMessages = new Map<
  string,
  Array<{ event: MessageNewEvent; receivedAt: number }>
>();

const chatKeyOf = (ref: ChatRef): string =>
  `${ref.accountId}\u0000${ref.chatId}`;

const recentLiveMessagesOf = (ref: ChatRef) => {
  const now = Date.now();
  const recent = (recentLiveMessages.get(chatKeyOf(ref)) ?? []).filter(
    ({ receivedAt }) => now - receivedAt < RECENT_LIVE_MESSAGES_MS,
  );
  recentLiveMessages.set(chatKeyOf(ref), recent);
  return recent;
};

const rememberLiveMessage = (ref: ChatRef, event: MessageNewEvent): void => {
  recentLiveMessagesOf(ref).push({ event, receivedAt: Date.now() });
};

const forgetLiveMessage = (ref: ChatRef, messageId: string): void => {
  recentLiveMessages.set(
    chatKeyOf(ref),
    recentLiveMessagesOf(ref).filter(
      ({ event }) => event.message.id !== messageId,
    ),
  );
};

/** Appends again the recent live messages missing from a reloaded window. */
export const replayRecentLiveMessages = (
  queryClient: QueryClient,
  ref: ChatRef,
): void => {
  const recent = recentLiveMessagesOf(ref);
  if (recent.length === 0) {
    return;
  }
  queryClient.setQueryData<ChatMessagesData>(chatKeys.messages(ref), (data) =>
    data
      ? recent.reduce(
          (current, { event }) => appendMessage(current, event),
          data,
        )
      : data,
  );
};

/**
 * Coarse events come in bursts: a catch-up `/sync`, a reconnection, the
 * members of a large room loading one by one. Invalidating each at once would
 * restart the same reads again and again within one task. Like Element's room
 * list, which emits once per batch, they are queued and invalidated together at
 * the end of the current task, in one pass over the query cache. A microtask,
 * not a frame or a timer: no click can run in between, and it still runs in a
 * hidden tab. Every queued key is invalidated, so the `staleTime: Infinity`
 * caches never miss a change.
 */
const pendingInvalidations = new WeakMap<QueryClient, Map<string, QueryKey>>();

const flushInvalidations = (queryClient: QueryClient): void => {
  const pending = pendingInvalidations.get(queryClient);
  pendingInvalidations.delete(queryClient);
  if (!pending) {
    return;
  }
  const keysByRoot = new Map<string, QueryKey[]>();
  pending.forEach((queryKey) => {
    const root = hashKey([queryKey[0]]);
    keysByRoot.set(root, [...(keysByRoot.get(root) ?? []), queryKey]);
  });
  void queryClient.invalidateQueries({
    predicate: (query) =>
      keysByRoot
        .get(hashKey([query.queryKey[0]]))
        ?.some((queryKey) => partialMatchKey(query.queryKey, queryKey)) ??
      false,
  });
};

const scheduleInvalidation = (
  queryClient: QueryClient,
  queryKey: QueryKey,
): void => {
  let pending = pendingInvalidations.get(queryClient);
  if (!pending) {
    pending = new Map();
    pendingInvalidations.set(queryClient, pending);
    queueMicrotask(() => flushInvalidations(queryClient));
  }
  pending.set(hashKey(queryKey), queryKey);
};

/** Replaces a message across every loaded page with a fresh object (so the
 * memoized virtual-list row re-renders). No-op for pages without it. */
const replaceMessage = (
  data: ChatMessagesData,
  messageId: string,
  update: (
    m: ChatMessagesPage["messages"][number],
  ) => ChatMessagesPage["messages"][number],
): ChatMessagesData => ({
  ...data,
  pages: data.pages.map((page) =>
    page.messages.some((m) => m.id === messageId)
      ? {
          ...page,
          messages: page.messages.map((m) =>
            m.id === messageId ? update(m) : m,
          ),
        }
      : page,
  ),
});

/**
 * The quote of a message no loaded page holds, fetched on its own, follows
 * the message's updates: an edit, its deletion, its decryption.
 */
const updateQuotedMessage = (
  queryClient: QueryClient,
  ref: ChatRef,
  message: ChatMessage,
): void => {
  queryClient.setQueryData<ChatQuotedMessage>(
    chatKeys.quotedMessage(ref, message.id),
    (quoted) => (quoted ? { ...quoted, message } : quoted),
  );
};

/**
 * Translates a single backend event into a React Query cache operation. Events
 * that carry a payload are **patched** directly (no refetch); coarse events are
 * **invalidated** so the affected hook refetches through the driver. This is
 * the one place that knows the cache shapes; the driver stays React-free.
 */
const applyChatEvent = (
  queryClient: QueryClient,
  { accountId, event }: ScopedChatEvent,
): void => {
  const ref: ChatRef =
    "chatId" in event
      ? { accountId, chatId: event.chatId }
      : {
          accountId,
          chatId: "",
        };

  switch (event.type) {
    case "message:reconciled": {
      // Decryption updates an existing placeholder, not a new delivery. A null
      // message removes it when the clear event turns out to be a reply or edit.
      if (!event.message) forgetLiveMessage(ref, event.messageId);
      else updateQuotedMessage(queryClient, ref, event.message);
      const messagesKey = chatKeys.messages(ref);
      patchAcrossLoads(queryClient, messagesKey, () =>
        queryClient.setQueryData<ChatMessagesData>(messagesKey, (data) => {
          if (!data) return data;
          const reconciled = event.message;
          return reconciled
            ? replaceMessage(data, event.messageId, (cached) =>
                withCachedState(ref, cached, reconciled),
              )
            : {
                ...data,
                pages: data.pages.map((page) => ({
                  ...page,
                  messages: page.messages.filter(
                    (message) => message.id !== event.messageId,
                  ),
                })),
              };
        }),
      );
      // The driver batches list refreshes separately from these per-event patches.
      return;
    }
    case "message:new": {
      rememberLiveMessage(ref, event);
      const messagesKey = chatKeys.messages(ref);
      // A load in flight (the first page included, which has no data yet to
      // append to) may have read the timeline before this message.
      patchAcrossLoads(queryClient, messagesKey, () =>
        queryClient.setQueryData<ChatMessagesData>(messagesKey, (data) =>
          data ? appendMessage(data, event) : data,
        ),
      );
      // Touches list ordering / last activity. Read state has its own slice.
      scheduleInvalidation(queryClient, chatKeys.chatsOf(accountId));
      return;
    }

    case "unread:changed":
      queryClient.setQueryData<Record<string, ChatUnread>>(
        chatKeys.unreadOf(accountId),
        (current) => {
          const previous = current?.[event.chatId];
          if (
            previous?.unread === event.unread.unread &&
            previous.highlight === event.unread.highlight &&
            previous.markedUnread === event.unread.markedUnread
          ) {
            return current;
          }
          return { ...(current ?? {}), [event.chatId]: event.unread };
        },
      );
      return;

    case "main-timeline-unread:changed":
      scheduleInvalidation(queryClient, chatKeys.mainTimelineUnread(ref));
      return;

    case "message:updated": {
      updateQuotedMessage(queryClient, ref, event.message);
      const messagesKey = chatKeys.messages(ref);
      patchAcrossLoads(queryClient, messagesKey, () =>
        queryClient.setQueryData<ChatMessagesData>(messagesKey, (data) =>
          data && (!event.threadId || event.message.id === event.threadId)
            ? replaceMessage(data, event.message.id, (cached) =>
                withCachedState(ref, cached, event.message),
              )
            : data,
        ),
      );
      if (event.threadId) {
        const threadKey = chatKeys.thread(ref, event.threadId);
        patchAcrossLoads(queryClient, threadKey, () =>
          queryClient.setQueryData<ChatThreadDetail>(threadKey, (detail) =>
            detail
              ? {
                  ...detail,
                  messages: detail.messages.map((message) =>
                    message.id === event.message.id
                      ? withCachedReactions(ref, message, event.message)
                      : message,
                  ),
                }
              : detail,
          ),
        );
      }
      return;
    }

    case "thread:reply": {
      // Like Element's thread view, a reply only touches its own thread, from
      // memory: a new one is added, a decrypted one replaces its placeholder.
      const threadKey = chatKeys.thread(ref, event.threadId);
      patchAcrossLoads(queryClient, threadKey, () =>
        queryClient.setQueryData<ChatThreadDetail>(threadKey, (detail) => {
          if (!detail) return detail;
          if (detail.messages.some((m) => m.id === event.message.id)) {
            return {
              ...detail,
              messages: detail.messages.map((m) =>
                m.id === event.message.id
                  ? withCachedReactions(ref, m, event.message)
                  : m,
              ),
            };
          }
          const newAuthors = (event.authors ?? []).filter(
            (author) =>
              !detail.authors.some((existing) => existing.id === author.id),
          );
          return {
            ...appendThreadMessage(detail, event.message),
            authors: [...detail.authors, ...newAuthors],
          };
        }),
      );
      // Touches list ordering / last activity, like a new message. A reply
      // that only finished decrypting is not new: it would read the whole list
      // for every reply of a thread.
      if (!event.decrypted) {
        scheduleInvalidation(queryClient, chatKeys.chatsOf(accountId));
      }
      return;
    }

    case "reaction:updated": {
      // This session's toggle in flight owns the chips until the driver
      // answers, which publishes the reactions it ends with.
      if (isReactionTogglePending(ref, event.messageId)) {
        return;
      }
      if (event.threadId) {
        const threadKey = chatKeys.thread(ref, event.threadId);
        patchAcrossLoads(queryClient, threadKey, () =>
          queryClient.setQueryData<ChatThreadDetail>(threadKey, (detail) =>
            detail
              ? {
                  ...detail,
                  messages: detail.messages.map((m) =>
                    m.id === event.messageId
                      ? {
                          ...m,
                          reactions: keepReactionOrder(
                            m.reactions,
                            event.reactions,
                          ),
                        }
                      : m,
                  ),
                }
              : detail,
          ),
        );
        return;
      }
      const messagesKey = chatKeys.messages(ref);
      patchAcrossLoads(queryClient, messagesKey, () =>
        queryClient.setQueryData<ChatMessagesData>(messagesKey, (data) =>
          data
            ? replaceMessage(data, event.messageId, (m) => ({
                ...m,
                reactions: keepReactionOrder(m.reactions, event.reactions),
              }))
            : data,
        ),
      );
      return;
    }

    case "chat:changed":
      scheduleInvalidation(queryClient, chatKeys.messages(ref));
      scheduleInvalidation(queryClient, chatKeys.chat(ref));
      // A message the room does not hold changes without an event of its own.
      scheduleInvalidation(queryClient, chatKeys.quotedMessages(ref));
      return;

    case "threads:changed":
      scheduleInvalidation(queryClient, chatKeys.threads(ref));
      if (event.invalidateDetails !== false) {
        scheduleInvalidation(
          queryClient,
          event.threadId
            ? chatKeys.thread(ref, event.threadId)
            : chatKeys.threadDetails(ref),
        );
      }
      return;

    case "members:changed":
      scheduleInvalidation(queryClient, chatKeys.members(ref));
      scheduleInvalidation(queryClient, chatKeys.chat(ref));
      scheduleInvalidation(queryClient, chatKeys.chatsOf(accountId));
      return;

    case "tags:changed":
    case "notification-level:changed":
      scheduleInvalidation(queryClient, chatKeys.chat(ref));
      scheduleInvalidation(queryClient, chatKeys.chatsOf(accountId));
      return;

    case "sections:changed":
      scheduleInvalidation(queryClient, chatKeys.organisationOf(accountId));
      // A conversation is only in a section that exists.
      scheduleInvalidation(queryClient, chatKeys.chatsOf(accountId));
      return;

    case "chats:changed":
      scheduleInvalidation(queryClient, chatKeys.chatsOf(accountId));
      // The room list changed, so a New Chat participant-set resolution may now
      // hit (or stop hitting) an existing conversation. Its cache is a separate
      // staleTime:Infinity slice, so it only re-runs when explicitly invalidated.
      scheduleInvalidation(queryClient, chatKeys.chatForUsersOf(accountId));
      return;
  }
};

/**
 * Global real-time bridge. Subscribes ONCE to the active driver's app-wide
 * event stream (Matrix `/sync`, SSE, WebSocket…) and reflects every event into
 * the React Query cache — patching when the event carries data, invalidating
 * otherwise. Mounted in the messaging shell (`HubLayout`), not per conversation,
 * so activity in chats that are not open (unread badges, the conversation list,
 * invitations) is still reflected. A no-op for drivers without real-time.
 */
export const useChatEvents = (): void => {
  const entries = useDriverEntries();
  const queryClient = useQueryClient();

  useEffect(() => {
    const unsubscribes = entries.map(({ accountId, driver }) =>
      driver.subscribeToEvents((event) =>
        applyChatEvent(queryClient, { accountId, event }),
      ),
    );
    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    };
  }, [entries, queryClient]);
};
