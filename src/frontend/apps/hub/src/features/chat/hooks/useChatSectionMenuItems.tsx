import type { DropdownMenuItem } from "@gouvfr-lasuite/ui-components";
import { ArrowRight, Minus, Plus } from "@gouvfr-lasuite/ui-components/icons";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { sectionMoveAction, trackEvent } from "@/features/analytics/analytics";
import { FAVOURITES_SECTION_ID } from "@/features/drivers/chatSections";
import type { Chat, ChatSection } from "@/features/drivers/types";

import { useMoveChats } from "./useMoveChats";

/**
 * The entries that put a conversation in a section, for a dropdown menu:
 * `ContextMenu` has no submenus.
 */
export const useChatSectionMenuItems = (
  chat: Chat,
  /** The user's own sections, in the account of the conversation. */
  sections: ChatSection[],
  /** Absent when the account cannot have sections of its own. */
  onNewSection: ((chat: Chat) => void) | undefined,
  iconSize?: number,
): DropdownMenuItem[] => {
  const { t } = useTranslation();
  const { moveChats, isPending } = useMoveChats();

  return useMemo<DropdownMenuItem[]>(() => {
    const move = (sectionId: string | null) => () => {
      trackEvent("chat:action-used", {
        action: sectionMoveAction(chat.sectionId, sectionId),
        trigger: "chat_list_more_button",
      });
      moveChats([{ ref: chat.ref, sectionId }]);
    };
    const sectionOption = (id: string, label: string): DropdownMenuItem => ({
      id,
      label,
      isChecked: chat.sectionId === id,
      callback: chat.sectionId === id ? undefined : move(id),
    });
    return [
      {
        id: "move-to-section",
        label: t("Move to section"),
        icon: <ArrowRight size={iconSize} />,
        isDisabled: isPending,
        children: [
          sectionOption(FAVOURITES_SECTION_ID, t("Favourites")),
          ...sections.map(({ id, name }) => sectionOption(id, name)),
          ...(onNewSection
            ? [
                { type: "separator" } as const,
                {
                  id: "new-section",
                  label: t("New section"),
                  icon: <Plus size={iconSize} />,
                  callback: () => onNewSection(chat),
                },
              ]
            : []),
        ],
      },
      ...(chat.sectionId === null
        ? []
        : [
            {
              id: "remove-from-section",
              label: t("Remove from section"),
              icon: <Minus size={iconSize} />,
              isDisabled: isPending,
              callback: move(null),
            },
          ]),
    ];
  }, [chat, iconSize, isPending, moveChats, onNewSection, sections, t]);
};
