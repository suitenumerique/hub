import type { ChatOrganisation } from "./types";

/** The personal section every account has: always first, never edited. */
export const FAVOURITES_SECTION_ID = "favourites";

export const DEFAULT_CHAT_ORGANISATION: ChatOrganisation = {
  sections: [],
  splitsOtherChats: false,
};
