import { type ReactNode, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import type { CustomChatSection } from "@/features/chat/chatSections";
import {
  type SectionActionTrigger,
  useChatSectionActions,
  useCreateChatSection,
} from "@/features/chat/hooks/useChatSectionActions";
import { useMoveChats } from "@/features/chat/hooks/useMoveChats";
import type { Chat } from "@/features/drivers/types";

import { SectionNameModal } from "./SectionNameModal";

type SectionDialog =
  | { kind: "create"; chat: Chat; trigger: SectionActionTrigger }
  | { kind: "rename"; section: CustomChatSection };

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

  let dialog: ReactNode = null;
  if (opened?.kind === "create") {
    const { trigger } = opened;
    const { ref } = opened.chat;
    dialog = (
      <SectionNameModal
        title={t("New section")}
        description={t("Create a custom section to organize your chats.")}
        submitLabel={t("Create", { description: "Button creating a section" })}
        onClose={close}
        onSubmit={async (name) => {
          try {
            const section = await createSection({
              accountId: ref.accountId,
              name,
              trigger,
            });
            moveChats([{ ref, sectionId: section.id }]);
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
      (chat: Chat, trigger: SectionActionTrigger) =>
        setOpened({ kind: "create", chat, trigger }),
      [],
    ),
    openRename: useCallback(
      (section: CustomChatSection) => setOpened({ kind: "rename", section }),
      [],
    ),
  };
};
