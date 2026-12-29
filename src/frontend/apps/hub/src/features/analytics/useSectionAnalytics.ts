import { useEffect } from "react";

import type { ChatOrganisations } from "@/features/chat/chatSections";

import { setPersonProperties } from "./analytics";

const countRange = (count: number) => {
  if (count === 0) return "0";
  if (count === 1) return "1";
  return count <= 5 ? "2-5" : "6+";
};

/** Reports how many sections the user made, in all their accounts. */
export const useSectionAnalytics = (organisations: ChatOrganisations): void => {
  const known = Object.values(organisations).filter(
    (organisation) => organisation !== undefined,
  );
  const range =
    known.length > 0
      ? countRange(known.flatMap(({ sections }) => sections).length)
      : null;
  useEffect(() => {
    if (range) setPersonProperties({ custom_section_count: range });
  }, [range]);
};
