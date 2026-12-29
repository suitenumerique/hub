import { useMemo } from "react";

import { useDriverEntries } from "@/features/drivers/DriverRegistry";
import type { ChatMember, ChatRef } from "@/features/drivers/types";

/**
 * The member a message mentions, or `null` when the conversation does not know
 * them or does not exist yet. Read from the driver's memory, never fetched: the mention shows
 * complete with its message.
 */
export const useMentionedMember = (
  ref: ChatRef | null,
  userId: string,
): ChatMember | null => {
  const entries = useDriverEntries();
  const driver = entries.find(
    (entry) => entry.accountId === ref?.accountId,
  )?.driver;
  const chatId = ref?.chatId;
  return useMemo(
    () => (chatId && driver?.findChatMember(chatId, userId)) || null,
    [chatId, driver, userId],
  );
};
