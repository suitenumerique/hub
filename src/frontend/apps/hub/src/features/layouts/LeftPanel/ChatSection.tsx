import { useDraggable, useDroppable } from "@dnd-kit/core";
import { ChevronDown, Plus } from "@gouvfr-lasuite/ui-components/icons";
import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/router";
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useTranslation } from "react-i18next";
import {
  type ContextProp,
  type ItemProps,
  type ListProps,
  Virtuoso,
} from "react-virtuoso";

import { chatKey, readChatRef, sameChatRef } from "@/features/chat/chatRefs";
import { isInvitationChat } from "@/features/chat/chatMembership";
import type {
  ChatOrganisations,
  CustomChatSection,
} from "@/features/chat/chatSections";
import { UnreadIndicator } from "@/features/chat/components/UnreadIndicator";
import type { ChatUnreadLookup } from "@/features/chat/hooks/useChatUnread";
import type {
  AccountId,
  Chat,
  ChatRef,
  ChatSection as ChatSectionData,
} from "@/features/drivers/types";

import { chatIndicator } from "./chatIndicator";
import type { DragItem } from "./chatListDrag";
import { ChatRow } from "./ChatRow";
import { sectionItemKey } from "./listMotion";

/** What the rows of every section read. */
export type ChatListContext = {
  accountLabels: Map<string, string>;
  showAccountLabels: boolean;
  unreadLookup: ChatUnreadLookup;
  /** The user's own sections, by account. */
  organisations: ChatOrganisations;
  /** The accounts that can have such sections. */
  sectionAccountIds: AccountId[];
  onNewSection: (chat: Chat) => void;
  /** Off with the unread filter, which hides some of the places to go to. */
  canDrag: boolean;
  /** The item on its way to its place, which shows once it is there. */
  landingKey: string | null;
  /** The conversations that stay while the others fade out, if any does. */
  stayingKeys: ReadonlySet<string> | null;
};

/** What every row reads, passed through Virtuoso's context. */
type ChatRowContext = ChatListContext & {
  count: number;
  activeRef: ChatRef | null;
  onFocusedRowRemoved: () => void;
};

// Like Element's room list (VirtualizedRoomListView), only the rows near the
// view are rendered: each one holds two menus and their mutations, which made
// rendering every conversation slow on large accounts. As in ThreadList,
// Virtuoso types its list refs as divs: list roles keep the semantics of the
// former <ul>, and the position attributes announce the full length.
const ChatList = ({
  ref,
  style,
  children,
  "data-testid": testId,
}: ListProps & ContextProp<ChatRowContext>) => (
  <div
    ref={ref}
    role="list"
    style={style}
    data-testid={testId}
    className="hub__left-panel__list hub__left-panel__list--virtual"
  >
    {children}
  </div>
);

const ChatListItem = ({
  children,
  style,
  "data-index": index,
  "data-item-index": itemIndex,
  "data-known-size": knownSize,
  item: chat,
  context,
}: ItemProps<Chat> & ContextProp<ChatRowContext>) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const key = chatKey(chat.ref);
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: key,
    data: { item: { kind: "chat", chat } satisfies DragItem },
    // An invitation has no place in a section yet.
    disabled:
      !context.canDrag ||
      isInvitationChat(chat) ||
      !context.sectionAccountIds.includes(chat.accountId),
  });
  // The row's link or "more" button while it has the focus.
  const focusedRef = useRef<HTMLElement | null>(null);
  const { landingKey, stayingKeys, onFocusedRowRemoved } = context;

  // When the list reorders (a message moves a conversation up), React moves
  // rows with insertBefore, which drops the focus of a moved one to the page
  // without a blur event: give it back. A blur the user caused forgets it.
  useLayoutEffect(() => {
    const focused = focusedRef.current;
    if (focused?.isConnected && document.activeElement === document.body)
      focused.focus({ preventScroll: true });
  });

  // A row leaving Virtuoso's range is removed. Layout cleanups run while it is
  // still in the document, so its focus can be seen before it is lost.
  useLayoutEffect(() => {
    const row = rowRef.current;
    return () => {
      if (row?.contains(document.activeElement)) onFocusedRowRemoved();
    };
  }, [onFocusedRowRemoved]);

  return (
    <div
      ref={(element) => {
        rowRef.current = element;
        setNodeRef(element);
      }}
      data-chat-key={key}
      data-dragged={isDragging || undefined}
      data-landing={landingKey === key || undefined}
      data-leaving={(stayingKeys && !stayingKeys.has(key)) || undefined}
      role="listitem"
      data-index={index}
      data-item-index={itemIndex}
      data-known-size={knownSize}
      aria-posinset={index + 1}
      aria-setsize={context.count}
      style={style}
      className="hub__left-panel__item"
      onFocus={(event) => {
        focusedRef.current = event.target;
      }}
      onBlur={() => {
        focusedRef.current = null;
      }}
      {...listeners}
    >
      {children}
    </div>
  );
};

// Stable component types: Virtuoso remounts every row when they change.
const CHAT_LIST_COMPONENTS = { List: ChatList, Item: ChatListItem };

// The avatar line and its padding, plus the space between rows (see
// `hub__left-panel__list--virtual`); an account label adds a second line.
// Known in advance, Virtuoso renders the rows at once instead of measuring a
// first one alone.
const ROW_HEIGHT = 40;
const ROW_HEIGHT_WITH_ACCOUNT = 49;

const chatRowKey = (_index: number, chat: Chat) => chatKey(chat.ref);

const NO_SECTIONS: ChatSectionData[] = [];

const renderChatRow = (_index: number, chat: Chat, context: ChatRowContext) => (
  <ChatRow
    chat={chat}
    accountLabel={context.accountLabels.get(chat.accountId)}
    showAccountLabel={context.showAccountLabels}
    unread={context.unreadLookup(chat.ref)}
    isActive={sameChatRef(context.activeRef, chat.ref)}
    sections={context.organisations[chat.accountId]?.sections ?? NO_SECTIONS}
    onNewSection={
      context.sectionAccountIds.includes(chat.accountId)
        ? context.onNewSection
        : undefined
    }
  />
);

// Rendering more than the view keeps keyboard navigation and fast scrolling
// from reaching rows that are not rendered yet.
const OVERSCAN = { top: 400, bottom: 800 };

type ChatSectionProps = {
  /** Given back to `onToggle`. */
  sectionKey: string;
  title: string;
  chats: Chat[];
  isOpen: boolean;
  onToggle: (sectionKey: string) => void;
  scrollParent: HTMLElement | null;
  showNewChat?: boolean;
  /** What the user can do with the section, at the end of its header. */
  menu?: ReactNode;
  /** The section itself when it is one of the user's, which can be dragged. */
  customSection?: CustomChatSection;
  /** Whether the dragged item would find its place there by itself. */
  isDropTarget: boolean;
  listContext: ChatListContext;
};

export const ChatSection = memo(function ChatSection({
  sectionKey,
  title,
  chats,
  isOpen,
  onToggle,
  scrollParent,
  showNewChat = false,
  menu,
  customSection,
  isDropTarget,
  listContext,
}: ChatSectionProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const reactId = useId();
  const titleId = `${reactId}-title`;
  const panelId = `${reactId}-panel`;
  const mentionId = `${reactId}-mention`;
  const sectionRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLButtonElement>(null);
  const { setNodeRef: setDroppableRef } = useDroppable({ id: sectionKey });
  const header = useDraggable({
    id: `section:${sectionKey}`,
    data: customSection && {
      item: { kind: "section", section: customSection } satisfies DragItem,
    },
    disabled: !customSection || !listContext.canDrag,
  });

  // Virtuoso reads a list's offset in the shared scroll parent again only on
  // scroll. When a section above grows or collapses, the lists below move
  // without a scroll and would render the wrong rows until the next one.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || !scrollParent) return;
    const observer = new ResizeObserver(() => {
      scrollParent.dispatchEvent(new Event("scroll"));
    });
    observer.observe(section);
    return () => observer.disconnect();
  }, [scrollParent]);

  // A removed row that had the focus gives it to the section header instead
  // of dropping it to the page, or to the first header left when its section
  // went away with it (its last favourite removed).
  const onFocusedRowRemoved = useCallback(() => {
    queueMicrotask(() => {
      if (document.activeElement && document.activeElement !== document.body)
        return;
      const header =
        headerRef.current ??
        document.querySelector<HTMLElement>(
          ".hub__left-panel__section__toggle",
        );
      header?.focus({ preventScroll: true });
    });
  }, []);

  // The same for a removed section, whose menu had the focus.
  useLayoutEffect(() => {
    const section = sectionRef.current;
    return () => {
      if (section?.contains(document.activeElement)) onFocusedRowRemoved();
    };
  }, [onFocusedRowRemoved]);

  // Primitives, so the rows' context only changes with the selection.
  const activeChatRef = readChatRef(router.query);
  const activeAccountId = activeChatRef?.accountId;
  const activeId = activeChatRef?.chatId;
  const rowContext = useMemo<ChatRowContext>(
    () => ({
      ...listContext,
      count: chats.length,
      activeRef:
        activeAccountId && activeId
          ? { accountId: activeAccountId, chatId: activeId }
          : null,
      onFocusedRowRemoved,
    }),
    [listContext, chats.length, activeAccountId, activeId, onFocusedRowRemoved],
  );

  const toggle = () => {
    const section = sectionRef.current;
    const title = headerRef.current;
    if (isOpen && section && title && scrollParent) {
      // Scrolled into its conversations, the section starts above the view and
      // would collapse there: its title stays where it is instead.
      scrollParent.scrollTop -=
        title.getBoundingClientRect().top - section.getBoundingClientRect().top;
    }
    onToggle(sectionKey);
  };

  const { unreadLookup, landingKey, stayingKeys } = listContext;
  // Collapsed, a section only tells that the user is mentioned in it.
  const hidesMention =
    !isOpen &&
    chats.some(
      (chat) => chatIndicator(chat, unreadLookup(chat.ref)) === "mention",
    );

  return (
    <section
      ref={(element) => {
        sectionRef.current = element;
        setDroppableRef(element);
      }}
      data-section-key={sectionKey}
      className="hub__left-panel__section"
      data-open={isOpen}
      data-dragged={header.isDragging || undefined}
      data-drop-inside={isDropTarget || undefined}
    >
      <div
        ref={header.setNodeRef}
        className="hub__left-panel__section__header"
        data-landing={landingKey === sectionItemKey(sectionKey) || undefined}
        data-leaving={
          (stayingKeys &&
            !chats.some(({ ref }) => stayingKeys.has(chatKey(ref)))) ||
          undefined
        }
        {...header.listeners}
      >
        <h2 className="hub__left-panel__section__heading">
          <button
            ref={headerRef}
            type="button"
            id={titleId}
            className="hub__left-panel__section__toggle"
            aria-expanded={isOpen}
            aria-controls={panelId}
            aria-describedby={hidesMention ? mentionId : undefined}
            onClick={toggle}
          >
            <span className="hub__left-panel__section__title">{title}</span>
            <ChevronDown
              size={16}
              className="hub__left-panel__section__chevron"
              aria-hidden="true"
            />
          </button>
        </h2>
        {hidesMention && (
          <>
            <span className="hub__left-panel__section__state">
              <UnreadIndicator state="mention" />
            </span>
            <span id={mentionId} className="hub__visually-hidden">
              {t("Unread mention")}
            </span>
          </>
        )}
        {menu && (
          <div
            className="hub__left-panel__section__more"
            // Neither the button nor its menu, whose events come here, drags
            // the section.
            onMouseDown={(event) => event.stopPropagation()}
          >
            {menu}
          </div>
        )}
      </div>
      <div
        id={panelId}
        role="region"
        aria-labelledby={titleId}
        className="hub__left-panel__section__panel"
      >
        {showNewChat ? (
          <ul className="hub__left-panel__list" inert={!isOpen}>
            <li>
              <Link
                href="/chat/new"
                aria-current={
                  router.pathname === "/chat/new" ? "page" : undefined
                }
                className={clsx(
                  "hub__left-panel__chat",
                  router.pathname === "/chat/new" &&
                    "hub__left-panel__chat--active",
                )}
              >
                <span
                  className="hub__left-panel__chat__new-avatar"
                  aria-hidden="true"
                >
                  <Plus size={16} />
                </span>
                <span className="hub__left-panel__chat__text">
                  <span className="hub__left-panel__chat__name hub__left-panel__chat__name--strong">
                    {t("New chat")}
                  </span>
                </span>
              </Link>
            </li>
          </ul>
        ) : (
          <div className="hub__left-panel__list-viewport" inert={!isOpen}>
            {scrollParent && (
              <Virtuoso
                customScrollParent={scrollParent}
                data={chats}
                context={rowContext}
                computeItemKey={chatRowKey}
                components={CHAT_LIST_COMPONENTS}
                itemContent={renderChatRow}
                increaseViewportBy={OVERSCAN}
                defaultItemHeight={
                  listContext.showAccountLabels
                    ? ROW_HEIGHT_WITH_ACCOUNT
                    : ROW_HEIGHT
                }
                // Measure rows before paint, as ChatVirtualList does. This may
                // log benign "ResizeObserver loop" errors.
                skipAnimationFrameInResizeObserver
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
});
