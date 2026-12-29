import { useCallback, useEffect, useMemo, useState } from "react";

import { trackEvent } from "@/features/analytics/analytics";
import { chatKey } from "@/features/chat/chatRefs";
import type { ChatUnreadLookup } from "@/features/chat/hooks/useChatUnread";
import type { Chat } from "@/features/drivers/types";

import { chatIndicator } from "./chatIndicator";
import { FADE_MS, prefersReducedMotion } from "./listMotion";

type UnreadFilter = {
  isOn: boolean;
  /** Whether the others are gone: they fade out first. */
  isApplied: boolean;
  toggle: () => void;
  /** The conversations to list: every one while the filter is off. */
  chats: Chat[];
  /**
   * The ones that stay, while the others fade out. They are listed until then.
   */
  stayingKeys: ReadonlySet<string> | null;
};

/**
 * Keeps the conversations with something unread. One read meanwhile stays until
 * the filter is off: it would leave the list as soon as it is opened.
 */
export const useUnreadFilter = (
  chats: Chat[],
  unreadLookup: ChatUnreadLookup,
): UnreadFilter => {
  // What was unread at some point since the filter is on, `null` when off.
  const [seenKeys, setSeenKeys] = useState<ReadonlySet<string> | null>(null);

  const unreadKeys = useMemo(
    () =>
      chats.flatMap((chat) => {
        const state = chatIndicator(chat, unreadLookup(chat.ref));
        return state === "unread" || state === "mention"
          ? [chatKey(chat.ref)]
          : [];
      }),
    [chats, unreadLookup],
  );
  if (seenKeys && unreadKeys.some((key) => !seenKeys.has(key))) {
    setSeenKeys(new Set([...seenKeys, ...unreadKeys]));
  }

  // Turned on, it only applies once the conversations it hides faded out.
  const [isApplied, setIsApplied] = useState(false);
  const isOn = seenKeys !== null;
  useEffect(() => {
    if (!isOn) {
      return;
    }
    const timer = setTimeout(
      () => setIsApplied(true),
      prefersReducedMotion() ? 0 : FADE_MS,
    );
    return () => {
      clearTimeout(timer);
      setIsApplied(false);
    };
  }, [isOn]);

  const kept = useMemo(
    () =>
      seenKeys
        ? chats.filter(
            (chat) =>
              chat.notificationLevel !== "mute" &&
              seenKeys.has(chatKey(chat.ref)),
          )
        : chats,
    [chats, seenKeys],
  );

  const isLeaving = isOn && !isApplied;
  const stayingKeys = useMemo(
    () => (isLeaving ? new Set(kept.map(({ ref }) => chatKey(ref))) : null),
    [isLeaving, kept],
  );

  const toggle = useCallback(() => {
    if (!isOn) {
      trackEvent("chat-list:filter-used", { filter: "unread" });
    }
    setSeenKeys(isOn ? null : new Set());
  }, [isOn]);

  return {
    isOn,
    isApplied: isOn && isApplied,
    toggle,
    chats: isLeaving ? chats : kept,
    stayingKeys,
  };
};
