import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { type EventProperty, trackEvent } from "@/features/analytics/analytics";
import type { CustomChatSection } from "@/features/chat/chatSections";
import { getRegistry } from "@/features/drivers/DriverRegistry";
import type {
  AccountId,
  ChatOrganisation,
  ChatSection,
} from "@/features/drivers/types";
import { notify } from "@/features/ui/components/toast";

import { chatKeys } from "../chatKeys";

export type SectionActionTrigger = EventProperty<
  "section:action-used",
  "trigger"
>;

type SectionEdit = {
  accountId: AccountId;
  action: EventProperty<"section:action-used", "action">;
  /** The menu without one. */
  trigger?: SectionActionTrigger;
  /** The sections as they will be. */
  update: (sections: ChatSection[]) => ChatSection[];
  /** Asks the driver for it, given these. */
  write: (sections: ChatSection[]) => Promise<void>;
};

const updateOrganisation = (
  queryClient: QueryClient,
  accountId: AccountId,
  update: (organisation: ChatOrganisation) => ChatOrganisation,
) =>
  queryClient.setQueryData<ChatOrganisation>(
    chatKeys.organisationOf(accountId),
    (organisation) => organisation && update(organisation),
  );

const moved = (
  sections: ChatSection[],
  sectionId: string,
  index: number,
): ChatSection[] => {
  const section = sections.find(({ id }) => id === sectionId);
  if (!section) {
    return sections;
  }
  const others = sections.filter(({ id }) => id !== sectionId);
  return [...others.slice(0, index), section, ...others.slice(index)];
};

export type UseChatSectionActionsResult = {
  rename: (section: CustomChatSection, name: string) => void;
  /** Moves a section to this index among those of its account. */
  move: (
    section: CustomChatSection,
    index: number,
    trigger: SectionActionTrigger,
  ) => void;
  /** Its conversations go back to the default lists. */
  remove: (section: CustomChatSection) => void;
};

/** Edits the user's sections, shown at once. */
export const useChatSectionActions = (): UseChatSectionActionsResult => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { mutate } = useMutation<void, Error, SectionEdit>({
    mutationFn: ({ accountId, write }) =>
      write(
        queryClient.getQueryData<ChatOrganisation>(
          chatKeys.organisationOf(accountId),
        )?.sections ?? [],
      ),
    onMutate: async ({ accountId, action, trigger = "menu", update }) => {
      trackEvent("section:action-used", { action, trigger });
      await queryClient.cancelQueries({
        queryKey: chatKeys.organisationOf(accountId),
      });
      updateOrganisation(queryClient, accountId, (organisation) => ({
        ...organisation,
        sections: update(organisation.sections),
      }));
    },
    // The driver reports the sections as they are after a failure too.
    onError: () => notify.error(t("The section could not be updated.")),
    meta: { noGlobalError: true },
  });

  return {
    rename: ({ accountId, id }, name) =>
      mutate({
        accountId,
        action: "rename",
        update: (sections) =>
          sections.map((section) =>
            section.id === id ? { ...section, name } : section,
          ),
        write: () =>
          getRegistry().get(accountId).renameChatSection({ id, name }),
      }),
    move: ({ accountId, id }, index, trigger) =>
      mutate({
        accountId,
        action: "reorder",
        trigger,
        update: (sections) => moved(sections, id, index),
        write: (sections) =>
          getRegistry()
            .get(accountId)
            .reorderChatSections(sections.map((section) => section.id)),
      }),
    remove: ({ accountId, id }) =>
      mutate({
        accountId,
        action: "delete",
        update: (sections) => sections.filter((section) => section.id !== id),
        write: () => getRegistry().get(accountId).deleteChatSection(id),
      }),
  };
};

/** Creates a section, which the list shows once the server has it. */
export const useCreateChatSection = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { mutateAsync } = useMutation({
    // Offline, it fails and says so, rather than wait unseen.
    networkMode: "always",
    mutationFn: ({
      accountId,
      name,
    }: {
      accountId: AccountId;
      name: string;
      trigger: SectionActionTrigger;
    }): Promise<ChatSection> =>
      getRegistry().get(accountId).createChatSection(name),
    onSuccess: (section, { accountId, trigger }) => {
      trackEvent("section:action-used", { action: "create", trigger });
      updateOrganisation(queryClient, accountId, (organisation) =>
        organisation.sections.some(({ id }) => id === section.id)
          ? organisation
          : {
              ...organisation,
              sections: [section, ...organisation.sections],
            },
      );
    },
    onError: () =>
      notify.error(t("The section could not be created. Please try again.")),
    meta: { noGlobalError: true },
  });
  return { createSection: mutateAsync };
};
