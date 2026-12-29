import {
  ArrowCornerDownRight,
  ChevronRight,
} from "@gouvfr-lasuite/ui-components/icons";
import { useTranslation } from "react-i18next";

import type { AccountId, ChatThread } from "@/features/drivers/types";

import { renderEmojiText } from "../../formattedContent";
import { formatChatThreadTimestamp } from "../../formatTimestamp";
import { isOptimisticThreadId } from "../../hooks/chatCompositionCache";
import { useThreadRepliesLabel } from "../../hooks/useThreadRepliesLabel";
import { ChatUserAvatar } from "../ChatUserAvatar";
import { UnreadIndicator } from "../UnreadIndicator";

type ThreadListItemProps = {
  accountId: AccountId;
  thread: ChatThread;
  onOpen: () => void;
};

/**
 * One row of the threads panel list (Figma "List Thread"). Read and unread are
 * the same markup — the `data-unread` flag drives the bold author and the brand
 * reply count through CSS, `data-mention` turns that count red. The indicator
 * of what waits takes the place of the chevron.
 */
export const ThreadListItem = ({
  accountId,
  thread,
  onOpen,
}: ThreadListItemProps) => {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const isUnread = thread.unreadCount > 0;
  const isPending = isOptimisticThreadId(thread.id);
  const hasMention = Boolean(thread.mentionCount);
  const repliesLabel = useThreadRepliesLabel(thread);

  return (
    <div
      className="hub__chat-thread-item"
      data-unread={isUnread || undefined}
      data-mention={hasMention || undefined}
    >
      <button
        type="button"
        className="hub__chat-thread-item__button"
        onClick={onOpen}
        disabled={isPending}
        aria-busy={isPending || undefined}
      >
        <ChatUserAvatar accountId={accountId} user={thread.author} />
        <span className="hub__chat-thread-item__body">
          <span className="hub__chat-thread-item__head">
            <span className="hub__chat-thread-item__author">
              {thread.author.name}
            </span>
            <span className="hub__chat-thread-item__time">
              {formatChatThreadTimestamp(thread.lastReplyAt, locale)}
            </span>
          </span>
          <span className="hub__chat-thread-item__preview">
            {thread.lastReplyDeleted
              ? t("Message deleted")
              : renderEmojiText(thread.lastReplyPreview)}
          </span>
          <span className="hub__chat-thread-item__replies">
            <span
              className="hub__chat-thread-item__replies-icon"
              aria-hidden="true"
            >
              <ArrowCornerDownRight />
            </span>
            {repliesLabel}
          </span>
        </span>
        {isUnread ? (
          <UnreadIndicator state={hasMention ? "mention" : "unread"} />
        ) : (
          <span className="hub__chat-thread-item__chevron" aria-hidden="true">
            <ChevronRight />
          </span>
        )}
      </button>
    </div>
  );
};
