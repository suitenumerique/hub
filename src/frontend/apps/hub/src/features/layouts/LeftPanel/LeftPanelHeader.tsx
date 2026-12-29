import { Button, Tooltip } from "@gouvfr-lasuite/ui-components";
import { Filter, Plus, Zoom } from "@gouvfr-lasuite/ui-components/icons";
import { useRouter } from "next/router";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";

import { TchapLogo } from "./TchapLogo";

type LeftPanelHeaderProps = {
  /** Absent when no account can search. */
  onSearch?: () => void;
  isFilterOn: boolean;
  onToggleFilter: () => void;
};

export const LeftPanelHeader = ({
  onSearch,
  isFilterOn,
  onToggleFilter,
}: LeftPanelHeaderProps) => {
  const { t } = useTranslation();
  const router = useRouter();
  const searchShortcut = /Mac|iPhone|iPad|iPod/i.test(navigator.platform)
    ? "⌘K"
    : "Ctrl K";

  // The kit's button is a plain link, which would load the page again. A click
  // asking for a new tab or window still goes to the browser.
  const openNewChat = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    void router.push("/chat/new");
  };

  return (
    <div className="hub__left-panel__header">
      <TchapLogo />
      <nav className="hub__left-panel__actions" aria-label={t("Quick actions")}>
        {onSearch && (
          <>
            <Tooltip
              content={`${t("Search")} ${searchShortcut}`}
              placement="bottom"
              className="hub__delayed-tooltip"
            >
              <Button
                type="button"
                variant="tertiary"
                color="neutral"
                size="small"
                icon={<Zoom size={16} />}
                aria-label={t("Search")}
                aria-keyshortcuts="Meta+K Control+K"
                onClick={onSearch}
              />
            </Tooltip>
            <span
              className="hub__left-panel__actions__separator"
              aria-hidden="true"
            />
          </>
        )}
        <Tooltip
          content={isFilterOn ? t("Show all chats") : t("Show unread chats")}
          placement="bottom"
          className="hub__delayed-tooltip"
        >
          <Button
            type="button"
            variant={isFilterOn ? "secondary" : "tertiary"}
            color={isFilterOn ? "brand" : "neutral"}
            size="small"
            icon={<Filter size={16} />}
            aria-label={t("Unread chats only")}
            aria-pressed={isFilterOn}
            onClick={onToggleFilter}
          />
        </Tooltip>
        <Tooltip
          content={t("New chat")}
          placement="bottom"
          className="hub__delayed-tooltip"
        >
          <Button
            href="/chat/new"
            color="brand"
            size="small"
            icon={<Plus size={16} />}
            aria-label={t("New chat")}
            onClick={openNewChat}
          />
        </Tooltip>
      </nav>
    </div>
  );
};
