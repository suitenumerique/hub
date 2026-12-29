import { useTranslation } from "react-i18next";

import type { ChatThreadSummary } from "@/features/drivers/types";

/**
 * What the thread button and the thread list say of a thread: its replies, then
 * the unread ones, or the mentions among them, which matter more.
 */
export const useThreadRepliesLabel = ({
  replyCount,
  unreadCount,
  mentionCount = 0,
}: Pick<
  ChatThreadSummary,
  "replyCount" | "unreadCount" | "mentionCount"
>): string => {
  const { t } = useTranslation();
  const replies = t("{{count}} replies", { count: Math.max(replyCount, 1) });
  if (mentionCount > 0) {
    return `${replies} • ${t("{{count}} mentions", { count: mentionCount })}`;
  }
  return unreadCount > 0
    ? `${replies} • ${t("{{count}} unread", { count: unreadCount })}`
    : replies;
};
