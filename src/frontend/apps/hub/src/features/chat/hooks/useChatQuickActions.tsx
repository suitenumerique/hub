import type { MenuItem } from "@gouvfr-lasuite/ui-components";
import {
  Hide,
  Show,
  Star,
  StarSlash,
} from "@gouvfr-lasuite/ui-components/icons";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { type EventProperty, trackEvent } from "@/features/analytics/analytics";
import { FAVOURITES_SECTION_ID } from "@/features/drivers/chatSections";
import type { Chat, ChatUnread } from "@/features/drivers/types";

import { useChatReadState } from "./useChatReadState";
import { useMoveChats } from "./useMoveChats";

type ChatQuickActionsParams = {
  trigger: EventProperty<"chat:action-used", "trigger">;
  /** Size of the menu's icons, the kit's default without one. */
  iconSize?: number;
};

type ChatQuickActions = {
  favourite: MenuItem;
  readState: MenuItem;
};

/**
 * The favourite and read state actions of a conversation, shared by the
 * conversation list (right click and "more" button) and the header menu. Each
 * of those asks for its own items: the action is measured with where it came
 * from.
 */
export const useChatQuickActions = (
  chat: Chat,
  unread: ChatUnread,
): ((params: ChatQuickActionsParams) => ChatQuickActions) => {
  const { t } = useTranslation();
  const { moveChats, isPending: isMoving } = useMoveChats();
  const {
    markAsUnread,
    markAsRead,
    isPending: isReadStatePending,
  } = useChatReadState(chat.ref);
  const { ref } = chat;
  const isFavourite = chat.sectionId === FAVOURITES_SECTION_ID;
  // A mention can remain in a thread of a conversation read since.
  const isUnread = unread.unread || unread.highlight;

  return useCallback(
    ({ trigger, iconSize }) => ({
      favourite: {
        id: "favourite",
        label: isFavourite
          ? t("Remove from favourites")
          : t("Add to favourites"),
        icon: isFavourite ? (
          <StarSlash size={iconSize} />
        ) : (
          <Star size={iconSize} />
        ),
        isDisabled: isMoving,
        callback: () => {
          trackEvent("chat:action-used", {
            action: isFavourite ? "favourite_remove" : "favourite_add",
            trigger,
          });
          moveChats([
            { ref, sectionId: isFavourite ? null : FAVOURITES_SECTION_ID },
          ]);
        },
      },
      readState: {
        id: "read-state",
        label: isUnread ? t("Mark as read") : t("Mark as unread"),
        icon: isUnread ? <Show size={iconSize} /> : <Hide size={iconSize} />,
        isDisabled: isReadStatePending,
        callback: () => {
          trackEvent("chat:action-used", {
            action: isUnread ? "mark_read" : "mark_unread",
            trigger,
          });
          if (isUnread) {
            markAsRead();
          } else {
            markAsUnread();
          }
        },
      },
    }),
    [
      isFavourite,
      isMoving,
      isReadStatePending,
      isUnread,
      markAsRead,
      markAsUnread,
      moveChats,
      ref,
      t,
    ],
  );
};
