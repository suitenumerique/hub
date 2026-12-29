import { DndContext } from "@dnd-kit/core";
import { Button, Tooltip } from "@gouvfr-lasuite/ui-components";
import { BadgeCheck, QuestionMark } from "@gouvfr-lasuite/ui-components/icons";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useInvitationAnalytics } from "@/features/analytics/useInvitationAnalytics";
import { useSectionAnalytics } from "@/features/analytics/useSectionAnalytics";
import {
  buildChatList,
  type ChatListSection,
} from "@/features/chat/chatSections";
import { useChatOrganisations } from "@/features/chat/hooks/useChatOrganisations";
import { useChats } from "@/features/chat/hooks/useChats";
import { useChatUnread } from "@/features/chat/hooks/useChatUnread";
import { APP_VERSION } from "@/features/config/appVersion";
import { FEEDBACK_FORM_URL } from "@/features/config/feedbackForm";
import { useDriverEntries } from "@/features/drivers/DriverRegistry";
import { AccountSelector } from "@/features/layouts/components/AccountSelector/AccountSelector";

import { ChatDragOverlay } from "./ChatDragOverlay";
import { acceptsChat } from "./chatListDrag";
import { type ChatListContext, ChatSection } from "./ChatSection";
import { DropLine, hasDropLine } from "./DropLine";
import { LeftPanelHeader } from "./LeftPanelHeader";
import { LeftPanelScrollbar } from "./LeftPanelScrollbar";
import { SectionMenu } from "./SectionMenu";
import { SlidingItems } from "./SlidingItems";
import { useChatListDrag } from "./useChatListDrag";
import { useSectionDialog } from "./useSectionDialog";
import { useUnreadFilter } from "./useUnreadFilter";

export const LeftPanel = ({ onSearch }: { onSearch: () => void }) => {
  const { t } = useTranslation();
  const chats = useChats();
  useInvitationAnalytics(chats.byAccount);
  const organisations = useChatOrganisations();
  useSectionAnalytics(organisations);
  const unreadLookup = useChatUnread();
  const filter = useUnreadFilter(chats.chats, unreadLookup);
  const entries = useDriverEntries();
  const [closedSections, setClosedSections] = useState<ReadonlySet<string>>(
    new Set(),
  );
  // The rows render inside this element's scroll, only those near the view.
  const [scrollParent, setScrollParent] = useState<HTMLDivElement | null>(null);
  // Draws the separator under the header once the list scrolls under it.
  const [isScrolled, setIsScrolled] = useState(false);
  // The sections, which move together in it.
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);

  const { dialog, openNewSection, openRename } = useSectionDialog();

  const [sections, allSections] = useMemo(() => {
    const accountIds = entries.map((entry) => entry.accountId);
    const listed = buildChatList(filter.chats, organisations, accountIds);
    return [
      listed,
      filter.isOn
        ? buildChatList(chats.chats, organisations, accountIds)
        : listed,
    ];
  }, [filter.chats, filter.isOn, chats.chats, organisations, entries]);
  const drag = useChatListDrag({
    list: scrollParent,
    sections: allSections,
    organisations,
    onNewSection: (chat, area) => openNewSection(chat, "drag_and_drop", area),
  });
  const listContext = useMemo<ChatListContext>(
    () => ({
      accountLabels: new Map(
        entries.map((entry) => [entry.accountId, entry.label]),
      ),
      showAccountLabels: entries.length > 1,
      unreadLookup,
      organisations,
      sectionAccountIds: entries
        .filter(({ driver }) => driver.supportsChatSections)
        .map(({ accountId }) => accountId),
      onNewSection: (chat) => openNewSection(chat, "menu"),
      landingKey: drag.landingKey,
      stayingKeys: filter.stayingKeys,
    }),
    [
      entries,
      unreadLookup,
      organisations,
      openNewSection,
      drag.landingKey,
      filter.stayingKeys,
    ],
  );

  const draggedChat = drag.item?.kind === "chat" ? drag.item.chat : null;

  const hasNoChats = chats.chats.length === 0;
  const listedSections = useMemo(
    () =>
      sections.filter((section) => {
        if (section.chats.length > 0) {
          return true;
        }
        // Every place the dragged conversation can go to shows.
        if (draggedChat) {
          return acceptsChat(
            section,
            draggedChat,
            organisations[draggedChat.accountId]?.splitsOtherChats ?? false,
          );
        }
        // An empty section of the user's stays, to be filled or removed, except
        // among the unread ones.
        return (
          !filter.isApplied &&
          (section.kind === "custom" ||
            (section.kind === "others" && hasNoChats))
        );
      }),
    [sections, draggedChat, organisations, filter.isApplied, hasNoChats],
  );

  const titleOf = (section: ChatListSection): string => {
    switch (section.kind) {
      case "custom":
        return section.section.name;
      case "favourites":
        return t("Favourites");
      case "others":
        return t("Other chats");
      case "direct":
        return t("Direct chats");
      case "groups":
        return t("Groups");
    }
  };

  const menuOf = (listSection: ChatListSection) => {
    if (listSection.kind !== "custom") {
      return undefined;
    }
    const { section } = listSection;
    const siblings = organisations[section.accountId]?.sections ?? [];
    return (
      <SectionMenu
        section={section}
        index={siblings.findIndex(({ id }) => id === section.id)}
        count={siblings.length}
        canMove={!filter.isOn}
        onRename={openRename}
      />
    );
  };

  const toggleSection = useCallback((key: string) => {
    setClosedSections((closed) => {
      const next = new Set(closed);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  }, []);

  // The top floats over the list outside its scroll, as the footer does, so
  // the wheel over it leaves the list still. The list starts below it, at a
  // height that changes with what it shows, and the scrollbar runs between the
  // two.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const top = topRef.current;
    const footer = footerRef.current;
    if (!panel || !top || !footer || !scrollParent) return;
    let topHeight = top.offsetHeight;
    const observer = new ResizeObserver(() => {
      panel.style.setProperty("--hub-lp-top-height", `${top.offsetHeight}px`);
      // Scrolled, the list stays still when the area for a new section shows.
      if (scrollParent.scrollTop > 0) {
        scrollParent.scrollTop += top.offsetHeight - topHeight;
      }
      topHeight = top.offsetHeight;
      panel.style.setProperty(
        "--hub-lp-footer-height",
        `${footer.offsetHeight}px`,
      );
      // Virtuoso reads the lists' offset again only on scroll, and the
      // scrollbar its track.
      scrollParent.dispatchEvent(new Event("scroll"));
    });
    observer.observe(top);
    observer.observe(footer);
    return () => observer.disconnect();
  }, [scrollParent]);

  return (
    <DndContext {...drag.contextProps}>
      <aside
        ref={panelRef}
        className="hub__left-panel"
        aria-label={t("Side panel")}
        data-scrolled={isScrolled}
        data-dragging={drag.item !== null || undefined}
      >
        <div ref={topRef} className="hub__left-panel__top">
          <LeftPanelHeader
            onSearch={
              entries.some(({ driver }) => driver.supportsConversationSearch)
                ? onSearch
                : undefined
            }
            isFilterOn={filter.isOn}
            onToggleFilter={filter.toggle}
          />
          {/* Always there, to open and close. */}
          <div
            className="hub__left-panel__new-section-slot"
            data-open={draggedChat !== null || undefined}
          >
            <div>
              <div
                data-new-section
                className="hub__left-panel__new-section"
                data-over={drag.target?.kind === "new-section" || undefined}
              >
                {t("Drop your chat here to create a new section")}
              </div>
            </div>
          </div>
        </div>

        <div
          className="hub__left-panel__scroll"
          ref={setScrollParent}
          onScroll={(event) => setIsScrolled(event.currentTarget.scrollTop > 0)}
        >
          <div ref={setContent} className="hub__left-panel__content">
            {listedSections.map((section) => (
              <ChatSection
                key={section.key}
                sectionKey={section.key}
                title={titleOf(section)}
                chats={section.chats}
                isOpen={!closedSections.has(section.key)}
                onToggle={toggleSection}
                scrollParent={scrollParent}
                showNewChat={
                  section.kind === "others" &&
                  hasNoChats &&
                  !chats.isLoading &&
                  !chats.isError
                }
                menu={menuOf(section)}
                draggableSection={
                  section.kind === "custom" && !filter.isOn
                    ? section.section
                    : undefined
                }
                isDropTarget={
                  drag.target?.kind === "in-section" &&
                  drag.target.sectionKey === section.key &&
                  !drag.target.beside
                }
                listContext={listContext}
              />
            ))}
            {hasDropLine(drag.target) && <DropLine target={drag.target} />}
          </div>
          <SlidingItems
            order={listedSections}
            view={scrollParent}
            content={content}
            landingKey={drag.landingKey}
          />
          {/* Always there, for its text to be announced when it comes. */}
          <div role="status">
            {filter.isOn && filter.chats.length === 0 && (
              <div className="hub__left-panel__all-read">
                <BadgeCheck size={24} aria-hidden="true" />
                {t("You've read all your messages!")}
              </div>
            )}
          </div>
        </div>
        <LeftPanelScrollbar scrollElement={scrollParent} />
        {dialog}

        <div ref={footerRef} className="hub__left-panel__footer">
          <AccountSelector />
          {/* The app version is shown nowhere else. */}
          <Tooltip
            content={t("App Version {{version}}", { version: APP_VERSION })}
            placement="top"
            className="hub__delayed-tooltip hub__left-panel__version-tooltip"
          >
            {/* A new tab keeps the current chat open. */}
            <Button
              href={FEEDBACK_FORM_URL}
              target="_blank"
              rel="noopener noreferrer"
              variant="secondary"
              color="info"
              size="medium"
              icon={<QuestionMark size={16} />}
            >
              {t("Give feedback")}
              <span className="hub__visually-hidden">
                {" "}
                {t("(new window)", {
                  description: "Read after a link that opens in a new tab",
                })}
              </span>
            </Button>
          </Tooltip>
        </div>
      </aside>
      <ChatDragOverlay item={drag.item} />
    </DndContext>
  );
};
