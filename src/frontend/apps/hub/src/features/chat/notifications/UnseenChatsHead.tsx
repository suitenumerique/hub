import Head from "next/head";
import { useTranslation } from "react-i18next";

import { useMessageUnlock } from "../MessageUnlockContext";

import { useUnseenChatCount } from "./useUnseenChatCount";

/**
 * Tells from the browser tab that messages arrived while it was not in front.
 * The count comes first, as a narrow tab cuts the end of its title, and a
 * pinned one only shows the icon. The keys replace the icons of `_app.tsx`.
 */
export const UnseenChatsHead = () => {
  const { t } = useTranslation();
  const count = useUnseenChatCount();
  const { isTabToConfirm } = useMessageUnlock();

  if (count === 0) {
    return null;
  }

  return (
    <Head>
      {!isTabToConfirm && (
        <title>{`(${count}) ${t("LaSuite Tchap v2")}`}</title>
      )}
      <link
        key="favicon-light"
        rel="icon"
        href="/assets/favicon-unread.png"
        type="image/png"
        media="(prefers-color-scheme: light)"
      />
      <link
        key="favicon-dark"
        rel="icon"
        href="/assets/favicon-unread-dark.png"
        type="image/png"
        media="(prefers-color-scheme: dark)"
      />
    </Head>
  );
};
