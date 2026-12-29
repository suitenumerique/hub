import { ArrowCornerDownRight } from "@gouvfr-lasuite/ui-components/icons";
import clsx from "clsx";

import type { ChatThreadSummary } from "@/features/drivers/types";

import { isOptimisticThreadId } from "../hooks/chatCompositionCache";
import { useThreadRepliesLabel } from "../hooks/useThreadRepliesLabel";

type ThreadButtonProps = {
  summary: ChatThreadSummary;
  /** Opens the thread's detail view in the tools panel. */
  onOpen: () => void;
};

/**
 * The thread affordance shown under a message bubble that opened a thread
 * (Figma "Thread Button"). The unread variant is brand-tinted and appends the
 * unread count, the red one the mentions; clicking it opens the thread in the
 * tools panel.
 */
export const ThreadButton = ({ summary, onOpen }: ThreadButtonProps) => {
  const label = useThreadRepliesLabel(summary);
  const hasMention = Boolean(summary.mentionCount);
  const isPending = isOptimisticThreadId(summary.id);

  return (
    <button
      type="button"
      className={clsx("hub__chat-thread-button", {
        "hub__chat-thread-button--unread":
          summary.unreadCount > 0 && !hasMention,
        "hub__chat-thread-button--mention": hasMention,
      })}
      onClick={onOpen}
      disabled={isPending}
      aria-busy={isPending || undefined}
    >
      <span className="hub__chat-thread-button__icon" aria-hidden="true">
        <ArrowCornerDownRight />
      </span>
      <span className="hub__chat-thread-button__label">{label}</span>
    </button>
  );
};
