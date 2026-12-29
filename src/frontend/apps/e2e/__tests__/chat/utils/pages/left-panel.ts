import { expect, Locator, Page } from "@playwright/test";

import { CHAT_ACCOUNT_ID, SYNC_TIMEOUT } from "../env";

/**
 * A row, by its name, or by its room when the name is not stable (a group is
 * named after its members, in no guaranteed order).
 */
export type RowTarget = string | { roomId: string };

type DropSide = "before" | "after";

/** The side panel: quick actions and the conversation list. */
export class LeftPanel {
  readonly root: Locator;
  readonly newChatLink: Locator;
  readonly searchButton: Locator;
  readonly unreadFilter: Locator;
  readonly allChats: Locator;
  readonly favourites: Locator;
  /** Where a dragged conversation starts a section. */
  readonly newSectionArea: Locator;
  /** The dialog that names a new section, or renames one. */
  readonly sectionDialog: Locator;

  constructor(readonly page: Page) {
    this.root = page.getByRole("complementary", { name: "Side panel" });
    const actions = this.root.getByRole("navigation", {
      name: "Quick actions",
    });
    this.newChatLink = actions.getByRole("link", { name: "New chat" });
    this.searchButton = actions.getByRole("button", { name: "Search" });
    this.unreadFilter = actions.getByRole("button", {
      name: "Unread chats only",
    });
    this.allChats = this.section("Other chats");
    this.favourites = this.section("Favourites");
    this.newSectionArea = this.root.locator("[data-new-section]");
    this.sectionDialog = page.getByRole("dialog", {
      name: /^(New|Rename) section$/,
    });
  }

  /** Waits until the chat is connected and its list is shown. */
  async expectReady(): Promise<void> {
    await expect(this.allChats).toBeVisible({ timeout: SYNC_TIMEOUT });
  }

  /** Row of a conversation; a direct one is named after the other person. */
  conversation(target: RowTarget): Locator {
    if (typeof target === "string") {
      return this.root.getByRole("link", { name: target, exact: true });
    }
    const query = new URLSearchParams({
      account: CHAT_ACCOUNT_ID,
      chat: target.roomId,
    });
    return this.root.locator(`a[href="/chat?${query.toString()}"]`);
  }

  /** Every conversation row of "Other chats", in display order. */
  rows(): Locator {
    return this.allChats.getByRole("listitem");
  }

  async open(target: RowTarget): Promise<void> {
    await this.conversation(target).click();
    await expect(this.conversation(target)).toHaveAttribute(
      "aria-current",
      "page",
    );
  }

  /** The quick access menu of a row, opened with a right click. */
  async openContextMenu(target: RowTarget): Promise<Locator> {
    await this.conversation(target).click({ button: "right" });
    const menu = this.page.getByRole("menu", { name: "Context menu" });
    await expect(menu).toBeVisible();
    return menu;
  }

  /** The "more" button of a row, shown while it is hovered or focused. */
  moreButton(name: string): Locator {
    return this.root.getByRole("button", {
      name: `More options for ${name}`,
      exact: true,
    });
  }

  /** The same quick access menu, from the "more" button of the row. */
  async openMoreMenu(name: string): Promise<Locator> {
    await this.conversation(name).hover();
    await this.moreButton(name).click();
    const menu = this.page.getByRole("menu");
    await expect(menu).toBeVisible();
    return menu;
  }

  // --- Sections --------------------------------------------------------

  /** The conversations of a section, by its name. */
  section(name: string): Locator {
    return this.root.getByRole("region", { name, exact: true });
  }

  /** The title of a section, which collapses it. */
  sectionTitle(name: string): Locator {
    return this.root
      .getByRole("heading", { level: 2 })
      .getByRole("button", { name, exact: true });
  }

  /** The sections shown, from top to bottom. */
  async expectSections(names: string[]): Promise<void> {
    await expect(this.root.getByRole("heading", { level: 2 })).toHaveText(
      names,
      { timeout: SYNC_TIMEOUT },
    );
  }

  /** The conversations of a section, all of them, from top to bottom. */
  async expectChats(section: string, names: string[]): Promise<void> {
    await expect
      .poll(
        () =>
          this.section(section)
            .getByRole("link")
            .evaluateAll((rows) =>
              rows.map((row) => row.getAttribute("aria-label")),
            ),
        { timeout: SYNC_TIMEOUT },
      )
      .toEqual(names);
  }

  /** Opens "Move to section" in the "more" menu of a conversation. */
  async openMoveMenu(chat: string): Promise<Locator> {
    const menu = await this.openMoreMenu(chat);
    await menu.getByRole("menuitem", { name: "Move to section" }).click();
    const sections = this.page.getByRole("menu").filter({
      has: this.page.getByRole("menuitem", { name: "New section" }),
    });
    await expect(sections).toBeVisible();
    return sections;
  }

  async moveToSection(chat: string, section: string): Promise<void> {
    const sections = await this.openMoveMenu(chat);
    await sections
      .getByRole("menuitem", { name: section, exact: true })
      .click();
    await expect(this.page.getByRole("menu")).toHaveCount(0);
  }

  async removeFromSection(chat: string): Promise<void> {
    const menu = await this.openMoreMenu(chat);
    await menu.getByRole("menuitem", { name: "Remove from section" }).click();
    await expect(menu).toBeHidden();
  }

  /** Fills the dialog that names a section and submits it. */
  async nameSection(name: string): Promise<void> {
    await expect(this.sectionDialog).toBeVisible();
    await this.sectionDialog
      .getByRole("textbox", { name: "Section name" })
      .fill(name);
    await this.sectionDialog
      .getByRole("button", { name: /^(Create|Rename)$/ })
      .click();
    await expect(this.sectionDialog).toBeHidden();
  }

  /** Puts a conversation in a new section, from its menu. */
  async createSection(name: string, chat: string): Promise<void> {
    const sections = await this.openMoveMenu(chat);
    await sections.getByRole("menuitem", { name: "New section" }).click();
    await this.nameSection(name);
  }

  /** The menu of a section the user made. */
  async openSectionMenu(name: string): Promise<Locator> {
    await this.sectionTitle(name).hover();
    await this.root
      .getByRole("button", {
        name: `More options for section ${name}`,
        exact: true,
      })
      .click();
    const menu = this.page.getByRole("menu");
    await expect(menu).toBeVisible();
    return menu;
  }

  // --- Drag and drop ---------------------------------------------------

  /** The panel during a drag. Not by role: a dialog may open on drop. */
  private get dragging(): Locator {
    return this.page.locator(".hub__left-panel[data-dragging]");
  }

  /** Takes a conversation or the title of a section with the mouse. */
  async pickUp(item: Locator): Promise<void> {
    await item.hover();
    await this.page.mouse.down();
    const box = (await item.boundingBox())!;
    // Far enough for a drag, not a click.
    await this.page.mouse.move(
      box.x + box.width / 2 + 4,
      box.y + box.height / 2 + 12,
      { steps: 4 },
    );
    await expect(this.dragging).toHaveCount(1);
  }

  /** Brings the dragged item over an edge of `target`, once the list is still. */
  async dragBeside(target: Locator, side: DropSide): Promise<void> {
    const { height } = (await target.boundingBox())!;
    await target.hover({
      position: { x: 60, y: side === "before" ? 4 : height - 4 },
    });
    await expect(
      this.root.locator(".hub__left-panel__drop-line[data-placed]"),
    ).toBeVisible();
  }

  async drop(): Promise<void> {
    await this.page.mouse.up();
    await expect(this.dragging).toHaveCount(0);
  }

  async openNewChat(): Promise<void> {
    await this.newChatLink.click();
    await expect(this.page).toHaveURL(/\/chat\/new$/);
  }

  async expectConversation(target: RowTarget): Promise<void> {
    await expect(this.conversation(target)).toBeVisible({
      timeout: SYNC_TIMEOUT,
    });
  }

  async expectFavourite(name: string): Promise<void> {
    await expect(
      this.favourites.getByRole("link", { name, exact: true }),
    ).toBeVisible({ timeout: SYNC_TIMEOUT });
  }

  async expectNoConversation(target: RowTarget): Promise<void> {
    await expect(this.conversation(target)).toHaveCount(0, {
      timeout: SYNC_TIMEOUT,
    });
  }

  /** What waits in a conversation, shown at the end of its row. */
  private indicator(target: RowTarget, state?: "mention"): Locator {
    const states = state ? [state] : ["unread", "mention"];
    return this.conversation(target).locator(
      states
        .map((name) => `.hub__unread-indicator[data-state="${name}"]`)
        .join(", "),
    );
  }

  async expectUnread(target: RowTarget): Promise<void> {
    await expect(this.indicator(target)).toHaveCount(1, {
      timeout: SYNC_TIMEOUT,
    });
  }

  async expectRead(target: RowTarget): Promise<void> {
    await expect(this.conversation(target)).toHaveCount(1);
    await expect(this.indicator(target)).toHaveCount(0, {
      timeout: SYNC_TIMEOUT,
    });
  }

  /** The indicator of a mention. */
  async expectMention(target: RowTarget): Promise<void> {
    await expect(this.indicator(target, "mention")).toHaveCount(1, {
      timeout: SYNC_TIMEOUT,
    });
  }

  async expectNoMention(target: RowTarget): Promise<void> {
    await expect(this.conversation(target)).toHaveCount(1);
    await expect(this.indicator(target, "mention")).toHaveCount(0, {
      timeout: SYNC_TIMEOUT,
    });
  }

  /**
   * Starts watching the indicator of a row. The result tells whether it showed
   * since then, even for a moment: `expectRead` would miss one already gone.
   */
  async watchDot(target: RowTarget): Promise<() => Promise<boolean>> {
    const seen = await this.conversation(target).evaluateHandle((row) => {
      const state = { shown: false };
      new MutationObserver(() => {
        state.shown ||=
          row.querySelector(
            '.hub__unread-indicator:not([data-state="muted"])',
          ) !== null;
      }).observe(row, {
        attributes: true,
        attributeFilter: ["data-state"],
        childList: true,
        subtree: true,
      });
      return state;
    });
    return () => seen.evaluate((state) => state.shown);
  }

  /** The conversation is the first row: the most recently active one. */
  async expectFirst(name: string): Promise<void> {
    await expect(this.rows().first().getByRole("link")).toHaveAccessibleName(
      name,
      { timeout: SYNC_TIMEOUT },
    );
  }
}
