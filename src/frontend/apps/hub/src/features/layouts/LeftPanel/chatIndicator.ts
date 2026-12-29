import type { UnreadIndicatorState } from "@/features/chat/components/UnreadIndicator";
import type { Chat, ChatUnread } from "@/features/drivers/types";

/**
 * What the row of a conversation shows on its right. Muted, it only says so.
 * A mention can wait in a thread of a conversation read since: it shows until
 * read.
 */
export const chatIndicator = (
  chat: Chat,
  { unread, highlight }: ChatUnread,
): UnreadIndicatorState | null => {
  if (chat.notificationLevel === "mute") {
    return "muted";
  }
  if (highlight) {
    return "mention";
  }
  return unread ? "unread" : null;
};
