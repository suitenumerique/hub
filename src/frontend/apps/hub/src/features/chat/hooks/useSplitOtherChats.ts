import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { trackEvent } from "@/features/analytics/analytics";
import {
  getRegistry,
  useDriverEntries,
} from "@/features/drivers/DriverRegistry";
import type { AccountId, ChatOrganisation } from "@/features/drivers/types";
import { notify } from "@/features/ui/components/toast";

import { chatKeys } from "../chatKeys";

import { useChatOrganisations } from "./useChatOrganisations";

type SplitOtherChats = {
  isSupported: boolean;
  isSplit: boolean;
  setSplit: (isSplit: boolean) => void;
};

/**
 * Whether direct chats and groups are listed apart: one choice for the whole
 * list, kept on every account that can.
 */
export const useSplitOtherChats = (): SplitOtherChats => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const organisations = useChatOrganisations();
  const accountIds = useDriverEntries()
    .filter(({ driver }) => driver.supportsChatSections)
    .map(({ accountId }) => accountId);

  const writeCache = (accountId: AccountId, splitsOtherChats: boolean) =>
    queryClient.setQueryData<ChatOrganisation>(
      chatKeys.organisationOf(accountId),
      (organisation) => organisation && { ...organisation, splitsOtherChats },
    );

  const { mutate } = useMutation<unknown, Error, boolean>({
    mutationFn: (isSplit) =>
      Promise.all(
        accountIds.map((accountId) =>
          getRegistry().get(accountId).setSplitOtherChats(isSplit),
        ),
      ),
    onMutate: async (isSplit) => {
      trackEvent("settings:changed", {
        setting: "split_direct_chats",
        enabled: isSplit,
      });
      await Promise.all(
        accountIds.map((accountId) =>
          queryClient.cancelQueries({
            queryKey: chatKeys.organisationOf(accountId),
          }),
        ),
      );
      accountIds.forEach((accountId) => writeCache(accountId, isSplit));
    },
    // The driver reports the choice as it is after a failure too.
    onError: () =>
      notify.error(t("Your choice could not be saved. Please try again.")),
    meta: { noGlobalError: true },
  });

  return {
    isSupported: accountIds.length > 0,
    isSplit:
      accountIds.length > 0 &&
      accountIds.every(
        (accountId) => organisations[accountId]?.splitsOtherChats,
      ),
    setSplit: mutate,
  };
};
