import { useMemo } from "react";

import { useDriverEntries } from "@/features/drivers/DriverRegistry";
import type { ChatMember, ChatRef } from "@/features/drivers/types";

/**
 * The member a message mentions, or `null` when the conversation does not know
 * them. Read from the driver's memory, never fetched: the mention shows
 * complete with its message.
 */
export const useMentionedMember = (
  ref: ChatRef,
  userId: string,
): ChatMember | null => {
  const entries = useDriverEntries();
  const driver = entries.find(
    (entry) => entry.accountId === ref.accountId,
  )?.driver;
  return useMemo(
    () => driver?.findChatMember(ref.chatId, userId) ?? null,
    [driver, ref.chatId, userId],
  );
};
