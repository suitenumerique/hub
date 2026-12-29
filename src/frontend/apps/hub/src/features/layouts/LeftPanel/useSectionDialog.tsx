import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { chatKey } from "@/features/chat/chatRefs";
import type { CustomChatSection } from "@/features/chat/chatSections";
import {
  type SectionActionTrigger,
  useChatSectionActions,
  useCreateChatSection,
} from "@/features/chat/hooks/useChatSectionActions";
import { useMoveChats } from "@/features/chat/hooks/useMoveChats";
import type { Chat } from "@/features/drivers/types";

import { sectionKeyOf } from "./chatListDrag";
import { placeOfSection } from "./listMotion";
import { SectionNameModal } from "./SectionNameModal";

type SectionDialog =
  | {
      kind: "create";
      chat: Chat;
      trigger: SectionActionTrigger;
      /** Where it opens from, if anywhere. */
      from?: DOMRect;
    }
  | { kind: "rename"; section: CustomChatSection };

/**
 * Gives the focus to the menu button of what the dialog was about: the menu
 * item that had it is gone. The first section gets it when the list no longer
 * renders that button.
 */
const focusMenuButton = (opened: SectionDialog) => {
  if (document.activeElement !== document.body) {
    return;
  }
  const item =
    opened.kind === "create"
      ? `[data-chat-key="${CSS.escape(chatKey(opened.chat.ref))}"]`
      : `[data-section-key="${CSS.escape(sectionKeyOf(opened.section))}"] .hub__left-panel__section__more`;
  const target =
    document.querySelector<HTMLElement>(`${item} [aria-haspopup="menu"]`) ??
    document.querySelector<HTMLElement>(".hub__left-panel__section__toggle");
  target?.focus({ preventScroll: true });
};

/** The dialog naming a section, for the list to open and to render. */
export const useSectionDialog = () => {
  const { t } = useTranslation();
  const [opened, setOpened] = useState<SectionDialog | null>(null);
  const { createSection } = useCreateChatSection();
  const { rename } = useChatSectionActions();
  const { moveChats } = useMoveChats();
  // Closed while its section is being created, a dialog can end after another
  // one opened.
  const close = () =>
    setOpened((current) => (current === opened ? null : current));

  useEffect(() => {
    if (!opened) {
      return;
    }
    return () => {
      requestAnimationFrame(() => focusMenuButton(opened));
    };
  }, [opened]);

  let dialog: ReactNode = null;
  if (opened?.kind === "create") {
    const { trigger, from } = opened;
    const { ref } = opened.chat;
    dialog = (
      <SectionNameModal
        title={t("New section")}
        description={t("Create a custom section to organize your chats.")}
        submitLabel={t("Create", { description: "Button creating a section" })}
        openFrom={from}
        onClose={close}
        onSubmit={async (name, closeInto) => {
          try {
            const section = await createSection({
              accountId: ref.accountId,
              name,
              trigger,
            });
            moveChats([{ ref, sectionId: section.id }]);
            await closeInto(() =>
              placeOfSection(
                sectionKeyOf({ ...section, accountId: ref.accountId }),
              ),
            );
            close();
          } catch {
            // Already told. The name stays there, to try again.
          }
        }}
      />
    );
  } else if (opened?.kind === "rename") {
    const { section } = opened;
    dialog = (
      <SectionNameModal
        title={t("Rename section")}
        submitLabel={t("Rename")}
        initialName={section.name}
        onClose={close}
        onSubmit={(name) => {
          if (name !== section.name) {
            rename(section, name);
          }
          close();
        }}
      />
    );
  }

  return {
    dialog,
    openNewSection: useCallback(
      (chat: Chat, trigger: SectionActionTrigger, from?: DOMRect) =>
        setOpened({ kind: "create", chat, trigger, from }),
      [],
    ),
    openRename: useCallback(
      (section: CustomChatSection) => setOpened({ kind: "rename", section }),
      [],
    ),
  };
};
