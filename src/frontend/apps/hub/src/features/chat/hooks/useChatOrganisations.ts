import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { useCallback } from "react";

import type { ChatOrganisations } from "@/features/chat/chatSections";
import { useDriverEntries } from "@/features/drivers/DriverRegistry";
import type { ChatOrganisation } from "@/features/drivers/types";

import { chatKeys } from "../chatKeys";

/**
 * The user's sections, by account. Live changes invalidate them through
 * `useChatEvents`.
 */
export const useChatOrganisations = (): ChatOrganisations => {
  const entries = useDriverEntries();
  // A plain object, which React Query keeps as long as nothing changed.
  const combine = useCallback(
    (results: UseQueryResult<ChatOrganisation>[]) =>
      Object.fromEntries(
        entries.flatMap(({ accountId }, index) => {
          const organisation = results[index]?.data;
          return organisation ? [[accountId, organisation]] : [];
        }),
      ) as ChatOrganisations,
    [entries],
  );
  return useQueries({
    queries: entries.map(({ accountId, driver }) => ({
      queryKey: chatKeys.organisationOf(accountId),
      queryFn: () => driver.getChatOrganisation(),
      staleTime: Infinity,
      meta: { noGlobalError: true },
    })),
    combine,
  });
};
