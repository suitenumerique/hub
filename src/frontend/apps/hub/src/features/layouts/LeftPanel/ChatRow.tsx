import {
  Button,
  ContextMenu,
  DropdownMenu,
  type DropdownMenuItem,
  useDropdownMenu,
} from "@gouvfr-lasuite/ui-components";
import { More } from "@gouvfr-lasuite/ui-components/icons";
import clsx from "clsx";
import Link from "next/link";
import { memo, MouseEventHandler, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { chatTypeOf, trackEvent } from "@/features/analytics/analytics";
import { isInvitationChat } from "@/features/chat/chatMembership";
import { chatHref } from "@/features/chat/chatRefs";
import { ChatVisualAvatar } from "@/features/chat/components/ChatVisualAvatar";
import {
  UnreadIndicator,
  type UnreadIndicatorState,
} from "@/features/chat/components/UnreadIndicator";
import { useChatNotificationMenuItem } from "@/features/chat/hooks/useChatNotificationMenuItem";
import { useChatQuickActions } from "@/features/chat/hooks/useChatQuickActions";
import { useChatSectionMenuItems } from "@/features/chat/hooks/useChatSectionMenuItems";
import type { Chat, ChatSection, ChatUnread } from "@/features/drivers/types";

import { chatIndicator } from "./chatIndicator";

type ChatRowProps = {
  chat: Chat;
  accountLabel?: string;
  showAccountLabel: boolean;
  unread: ChatUnread;
  isActive: boolean;
  /** The user's own sections, in the account of the conversation. */
  sections: ChatSection[];
  /** Absent when that account cannot have any. */
  onNewSection?: (chat: Chat) => void;
};

/**
 * A pending invitation has no quick access menu, as in the header. Memoized:
 * a list update re-renders only the rows whose conversation, read state or
 * selection changed.
 */
export const ChatRow = memo(function ChatRow(props: ChatRowProps) {
  return isInvitationChat(props.chat) ? (
    <ChatRowLink {...props} />
  ) : (
    <ChatRowWithMenus {...props} />
  );
});

// The rows' menus are tiny, as the design draws them: so are their icons.
const TINY_MENU_ICON_SIZE = 16;

/**
 * Opens the quick access menu on right click or from the "more" button shown
 * while the row is hovered or focused.
 */
const ChatRowWithMenus = (props: ChatRowProps) => {
  const { chat, unread, sections, onNewSection } = props;
  const { t } = useTranslation();
  const quickActionsFor = useChatQuickActions(chat, unread);
  const notifications = useChatNotificationMenuItem(chat, TINY_MENU_ICON_SIZE);
  const sectionItems = useChatSectionMenuItems(
    chat,
    sections,
    onNewSection,
    TINY_MENU_ICON_SIZE,
  );
  const options = useMemo(() => {
    const { favourite, readState } = quickActionsFor({
      trigger: "chat_list_right_click",
      iconSize: TINY_MENU_ICON_SIZE,
    });
    return [favourite, readState];
  }, [quickActionsFor]);
  const moreOptions = useMemo<DropdownMenuItem[]>(
    () => [
      quickActionsFor({
        trigger: "chat_list_more_button",
        iconSize: TINY_MENU_ICON_SIZE,
      }).readState,
      { type: "separator" },
      notifications,
      { type: "separator" },
      ...sectionItems,
    ],
    [quickActionsFor, notifications, sectionItems],
  );
  const menu = useDropdownMenu();
  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false);

  return (
    <>
      <ContextMenu
        options={options}
        asChild
        onFocus={() => setIsContextMenuOpen(true)}
        onBlur={() => setIsContextMenuOpen(false)}
      >
        <ChatRowLink {...props} isMenuOpen={isContextMenuOpen || menu.isOpen} />
      </ContextMenu>
      <div
        className="hub__left-panel__chat__more"
        // Neither the button nor its menu, whose events come here, drags the
        // row.
        onMouseDown={(event) => event.stopPropagation()}
      >
        <DropdownMenu
          options={moreOptions}
          {...menu}
          onOpenChange={menu.setIsOpen}
          variant="tiny"
        >
          <Button
            type="button"
            variant="tertiary"
            color="neutral"
            size="small"
            aria-label={t("More options for {{name}}", { name: chat.name })}
            aria-haspopup="menu"
            aria-expanded={menu.isOpen}
            icon={<More size={16} />}
            onClick={() => menu.setIsOpen((open) => !open)}
          />
        </DropdownMenu>
      </div>
    </>
  );
};

/** Pops in when there is something to tell, and shrinks when it goes away. */
const ChatRowState = ({ state }: { state: UnreadIndicatorState | null }) => {
  // What shows, still there while it shrinks.
  const [shown, setShown] = useState(state);
  if (state && state !== shown) {
    setShown(state);
  }
  return (
    <span
      className="hub__left-panel__chat__state"
      data-empty={state === null || undefined}
      onTransitionEnd={() => {
        if (!state) {
          setShown(null);
        }
      }}
    >
      {shown && <UnreadIndicator state={shown} />}
    </span>
  );
};

const ChatRowLink = ({
  chat,
  accountLabel,
  showAccountLabel,
  unread,
  isActive,
  isMenuOpen = false,
  onContextMenu,
}: ChatRowProps & {
  isMenuOpen?: boolean;
  /** Set by the `ContextMenu` it is the child of. */
  onContextMenu?: MouseEventHandler<HTMLAnchorElement>;
}) => {
  const { t } = useTranslation();
  const stateId = useId();
  const indicator = chatIndicator(chat, unread);
  const stateLabels = {
    muted: t("Notifications muted"),
    mention: t("Unread mention"),
    unread: t("Unread message"),
  };

  return (
    <Link
      href={chatHref(chat.ref)}
      shallow
      aria-label={
        showAccountLabel && accountLabel
          ? `${chat.name} ${accountLabel}`
          : chat.name
      }
      aria-describedby={indicator ? stateId : undefined}
      aria-current={isActive ? "page" : undefined}
      className={clsx(
        "hub__left-panel__chat",
        isActive && "hub__left-panel__chat--active",
        isMenuOpen && "hub__left-panel__chat--menu-open",
      )}
      onContextMenu={onContextMenu}
      onClick={() => {
        if (!isActive) {
          trackEvent("chat:opened", {
            source: "chat_list",
            chat_type: chatTypeOf(chat),
          });
        }
      }}
    >
      <ChatVisualAvatar chat={chat} />
      <span className="hub__left-panel__chat__text">
        <span
          className={clsx(
            "hub__left-panel__chat__name",
            (isActive || indicator === "mention" || indicator === "unread") &&
              "hub__left-panel__chat__name--strong",
          )}
        >
          {chat.name}
        </span>
        {showAccountLabel && accountLabel && (
          <span className="hub__left-panel__chat__account">{accountLabel}</span>
        )}
      </span>
      <ChatRowState state={indicator} />
      {indicator && (
        <span id={stateId} className="hub__visually-hidden">
          {stateLabels[indicator]}
        </span>
      )}
    </Link>
  );
};
