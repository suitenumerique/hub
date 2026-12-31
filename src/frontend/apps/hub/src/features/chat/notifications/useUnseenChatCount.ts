import { useEffect, useState } from "react";

import { useDriverEntries } from "@/features/drivers/DriverRegistry";

import { chatKey } from "../chatRefs";
import { isPageActive, usePageActive } from "../hooks/usePageActive";

const NONE: ReadonlySet<string> = new Set();

/**
 * How many conversations got something to notify since the page was last in
 * front. Coming back to it is enough to clear them, read or not. It does not
 * depend on the browser allowing notifications.
 */
export const useUnseenChatCount = (): number => {
  const entries = useDriverEntries();
  const isActive = usePageActive();
  const [unseenKeys, setUnseenKeys] = useState(NONE);
  if (isActive && unseenKeys.size > 0) {
    setUnseenKeys(NONE);
  }

  useEffect(() => {
    const unsubscribes = entries.map(({ accountId, driver }) =>
      driver.subscribeToEvents((event) => {
        if (
          (event.type !== "message:received" &&
            event.type !== "invitation:received") ||
          isPageActive()
        ) {
          return;
        }
        const key = chatKey({ accountId, chatId: event.chatId });
        setUnseenKeys((current) =>
          current.has(key) ? current : new Set([...current, key]),
        );
      }),
    );
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
  }, [entries]);

  return unseenKeys.size;
};
