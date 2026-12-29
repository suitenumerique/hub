import type { InfiniteData } from "@tanstack/react-query";
import type { TFunction } from "i18next";

import type {
  ChatAttachment,
  ChatComposedMessage,
  ChatMessage,
  ChatMessageAuthor,
  ChatMessagesPage,
  ChatThread,
  ChatThreadDetail,
  ChatThreadSummary,
} from "@/features/drivers/types";

export type ChatMessagesData = InfiniteData<ChatMessagesPage>;

/**
 * Optimistic author for the current user's own thread replies, shown until the
 * server echoes the real author back. Built from `t` rather than a module-level
 * constant so the labels are translated — call it from a hook where
 * `useTranslation` is available.
 */
export const createCurrentUserThreadAuthor = (
  t: TFunction,
): ChatThread["author"] => ({
  id: "me",
  name: t("You"),
  initials: t("ME"),
  color: "blue-1",
});

let optimisticId = 0;
// A failed message keeps its id across reloads, which restart the counter.
const optimisticSession = Date.now().toString(36);

export const OPTIMISTIC_THREAD_ID_PREFIX = "optimistic-thread-";

const optimisticRootThreadSummaryMarker = Symbol(
  "optimistic-root-thread-summary",
);

type MarkedThreadSummary = ChatThreadSummary & {
  [optimisticRootThreadSummaryMarker]?: string;
};

export const isOptimisticThreadId = (threadId: string): boolean =>
  threadId.startsWith(OPTIMISTIC_THREAD_ID_PREFIX);

export const OPTIMISTIC_THREAD_REPLY_PREFIX = "optimistic-thread-reply";

export const isOptimisticThreadReplyId = (messageId: string): boolean =>
  messageId.startsWith(OPTIMISTIC_THREAD_REPLY_PREFIX);

export const markOptimisticRootThreadSummary = (
  summary: ChatThreadSummary,
  marker: string,
): ChatThreadSummary =>
  ({
    ...summary,
    [optimisticRootThreadSummaryMarker]: marker,
  }) as MarkedThreadSummary;

export const createOptimisticMessage = (
  { content, htmlContent }: ChatComposedMessage,
  prefix: string,
  attachment?: ChatAttachment,
): ChatMessage => {
  optimisticId += 1;
  return {
    id: `${prefix}-${optimisticSession}-${optimisticId}`,
    authorId: "me",
    content,
    ...(htmlContent ? { htmlContent } : {}),
    ...(attachment ? { attachment } : {}),
    timestamp: new Date().toISOString(),
    reactions: [],
  };
};

/** Thread-list preview of a reply: its text, or the name of its file. */
export const replyPreview = ({ content, attachment }: ChatMessage): string =>
  content || attachment?.name || "";

export const appendMessageToNewestPage = (
  data: ChatMessagesData,
  message: ChatMessage,
): ChatMessagesData => {
  const [newest, ...rest] = data.pages;
  if (
    !newest ||
    newest.messages.some((candidate) => candidate.id === message.id)
  ) {
    return data;
  }
  return {
    ...data,
    pages: [{ ...newest, messages: [...newest.messages, message] }, ...rest],
  };
};

export const replaceMessageInPages = (
  data: ChatMessagesData,
  messageId: string,
  replacement: ChatMessage,
): ChatMessagesData => ({
  ...data,
  pages: data.pages.map((page) =>
    page.messages.some((message) => message.id === messageId)
      ? {
          ...page,
          messages: page.messages.map((message) =>
            message.id === messageId ? replacement : message,
          ),
        }
      : page,
  ),
});

// Structural sharing copies string keys and would discard a symbol key. The
// symbol value stays unique across mutations and is omitted by JSON.stringify.
const optimisticMessageMutationMarker = "__optimisticMessageMutation";

export type MessageMutationMarker = symbol;

type OptimisticMessage = ChatMessage & {
  [optimisticMessageMutationMarker]?: MessageMutationMarker;
};

/** Marks one optimistic row without adding serialisable driver state. */
export const markOptimisticMessageMutation = (
  message: ChatMessage,
  marker: MessageMutationMarker,
): ChatMessage =>
  ({
    ...message,
    [optimisticMessageMutationMarker]: marker,
  }) as OptimisticMessage;

/** A remote replacement creates a fresh object and therefore clears the mark. */
export const hasOptimisticMessageMutation = (
  message: ChatMessage,
  marker: MessageMutationMarker,
): boolean =>
  (message as OptimisticMessage)[optimisticMessageMutationMarker] === marker;

export const removeMessageFromPages = (
  data: ChatMessagesData,
  messageId: string,
): ChatMessagesData => ({
  ...data,
  pages: data.pages.map((page) =>
    page.messages.some((message) => message.id === messageId)
      ? {
          ...page,
          messages: page.messages.filter((message) => message.id !== messageId),
        }
      : page,
  ),
});

export const replaceRootMessageInPages = (
  data: ChatMessagesData,
  rootMessage: ChatMessage,
): ChatMessagesData => replaceMessageInPages(data, rootMessage.id, rootMessage);

/** What a thread shows as unread, its mentions included. */
export type ThreadUnread = Pick<
  ChatThreadSummary,
  "unreadCount" | "mentionCount"
>;

export const unreadOf = ({
  unreadCount,
  mentionCount,
}: ThreadUnread): ThreadUnread => ({ unreadCount, mentionCount });

export const patchRootThreadSummary = (
  data: ChatMessagesData,
  rootMessageId: string,
  thread: Pick<ChatThread, "id" | "replyCount" | "unreadCount">,
  optimisticMarker?: string,
): ChatMessagesData => ({
  ...data,
  pages: data.pages.map((page) =>
    page.messages.some((message) => message.id === rootMessageId)
      ? {
          ...page,
          messages: page.messages.map((message) =>
            message.id === rootMessageId
              ? {
                  ...message,
                  thread: optimisticMarker
                    ? markOptimisticRootThreadSummary(
                        {
                          id: thread.id,
                          replyCount: thread.replyCount,
                          unreadCount: thread.unreadCount,
                        },
                        optimisticMarker,
                      )
                    : {
                        id: thread.id,
                        replyCount: thread.replyCount,
                        unreadCount: thread.unreadCount,
                      },
                }
              : message,
          ),
        }
      : page,
  ),
});

export const getRootThreadSummary = (
  data: ChatMessagesData | undefined,
  rootMessageId: string,
): ChatThreadSummary | undefined =>
  data?.pages
    .flatMap((page) => page.messages)
    .find((message) => message.id === rootMessageId)?.thread;

/**
 * Reverts only the summary carrying this mutation's non-serialised marker.
 * Object spreads preserve symbol keys, so unrelated unread/receipt patches can
 * safely clone it; a real driver update creates a fresh unmarked summary and
 * therefore wins over the rollback.
 */
export const rollbackOptimisticRootThreadSummary = (
  data: ChatMessagesData,
  rootMessageId: string,
  optimisticMarker: string,
  previousSummary: ChatThreadSummary | undefined,
): ChatMessagesData => {
  let changed = false;
  const pages = data.pages.map((page) => {
    const messages = page.messages.map((message) => {
      if (
        message.id !== rootMessageId ||
        (message.thread as MarkedThreadSummary | undefined)?.[
          optimisticRootThreadSummaryMarker
        ] !== optimisticMarker
      ) {
        return message;
      }
      changed = true;
      return { ...message, thread: previousSummary };
    });
    return messages.some((message, index) => message !== page.messages[index])
      ? { ...page, messages }
      : page;
  });
  return changed ? { ...data, pages } : data;
};

/**
 * Merge a composition result without rolling back a newer remote reply that
 * may have reached the cache while the send request was in flight.
 */
export const mergeRootThreadSummary = (
  data: ChatMessagesData,
  rootMessageId: string,
  thread: Pick<ChatThread, "id" | "replyCount" | "unreadCount">,
): ChatMessagesData => ({
  ...data,
  pages: data.pages.map((page) =>
    page.messages.some((message) => message.id === rootMessageId)
      ? {
          ...page,
          messages: page.messages.map((message) =>
            message.id === rootMessageId
              ? {
                  ...message,
                  thread: {
                    id: thread.id,
                    replyCount: Math.max(
                      message.thread?.replyCount ?? 0,
                      thread.replyCount,
                    ),
                    unreadCount: Math.max(
                      message.thread?.unreadCount ?? 0,
                      thread.unreadCount,
                    ),
                    mentionCount: message.thread?.mentionCount,
                  },
                }
              : message,
          ),
        }
      : page,
  ),
});

/**
 * A thread with only its root, as a new thread starts: Element creates it in
 * memory when its view opens, before the first reply.
 */
export const rootOnlyThreadDetail = (
  root: ChatMessage,
  rootAuthor?: ChatMessageAuthor,
): ChatThreadDetail => ({
  id: root.id,
  rootMessageId: root.id,
  messages: [{ ...root, thread: undefined }],
  authors: rootAuthor ? [rootAuthor] : [],
  firstUnreadIndex: null,
});

export const appendThreadMessage = (
  detail: ChatThreadDetail,
  message: ChatMessage,
): ChatThreadDetail =>
  detail.messages.some((candidate) => candidate.id === message.id)
    ? detail
    : { ...detail, messages: [...detail.messages, message] };

export const replaceThreadMessage = (
  detail: ChatThreadDetail,
  messageId: string,
  replacement: ChatMessage,
): ChatThreadDetail => ({
  ...detail,
  messages: detail.messages.map((message) =>
    message.id === messageId ? replacement : message,
  ),
});

export const replaceOrAppendThreadMessage = (
  detail: ChatThreadDetail,
  messageId: string,
  replacement: ChatMessage,
): ChatThreadDetail =>
  detail.messages.some((message) => message.id === messageId)
    ? replaceThreadMessage(detail, messageId, replacement)
    : appendThreadMessage(detail, replacement);

export const removeThreadMessage = (
  detail: ChatThreadDetail,
  messageId: string,
): ChatThreadDetail => ({
  ...detail,
  messages: detail.messages.filter((message) => message.id !== messageId),
});

export const upsertThread = (
  threads: ChatThread[],
  thread: ChatThread,
): ChatThread[] => {
  const exists = threads.some((candidate) => candidate.id === thread.id);
  const next = exists
    ? threads.map((candidate) =>
        candidate.id === thread.id ? thread : candidate,
      )
    : [thread, ...threads];
  return next.sort((a, b) => b.lastReplyAt.localeCompare(a.lastReplyAt));
};

export const removeThread = (
  threads: ChatThread[],
  threadId: string,
): ChatThread[] => threads.filter((thread) => thread.id !== threadId);
