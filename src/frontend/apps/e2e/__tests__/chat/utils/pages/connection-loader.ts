import { expect, Locator, Page } from "@playwright/test";

import { SYNC_TIMEOUT } from "../env";

/** Said under the step, on a first connection only. */
const FIRST_CONNECTION_NOTE = "The first connection can take a few minutes.";

/** The feedback form stands for the support for now. */
const SUPPORT_FORM_URL = /^https:\/\/grist\.numerique\.gouv\.fr\/.+\/forms\//;

declare global {
  interface Window {
    __firstConnectionNoteShown?: boolean;
  }
}

/**
 * What the Hub shows while the chat connects: the loading screen, which says
 * what a first connection is doing, then a page that offers help when it
 * lasts too long.
 */
export class ConnectionLoader {
  readonly loader: Locator;
  readonly slowPage: Locator;

  constructor(readonly page: Page) {
    this.loader = page.locator(".hub__app-loader");
    this.slowPage = page.locator("main.hub__connection-error");
  }

  /**
   * Records, on every later load of the page, whether the loading screen says
   * that the connection is a first one: it can show too briefly to wait for.
   */
  async recordFirstConnectionNote(): Promise<void> {
    await this.page.addInitScript((note) => {
      const observer = new MutationObserver(() => {
        const loader = document.querySelector(".hub__app-loader");
        if (loader?.textContent?.includes(note)) {
          window.__firstConnectionNoteShown = true;
          observer.disconnect();
        }
      });
      observer.observe(document, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }, FIRST_CONNECTION_NOTE);
  }

  /** Whether the last load said that the connection was a first one. */
  async wasFirstConnectionNoteShown(): Promise<boolean> {
    return this.page.evaluate(() => window.__firstConnectionNoteShown ?? false);
  }

  /** The loading screen says what the first connection is doing. */
  async expectStep(label: string): Promise<void> {
    await expect(this.loader.getByRole("status")).toContainText(label, {
      timeout: SYNC_TIMEOUT,
    });
    await expect(this.loader).toContainText(FIRST_CONNECTION_NOTE);
    await expectSupportLink(this.loader);
    await expect(this.slowPage).toBeHidden();
  }

  /** The page that replaces the loading screen when it lasts too long. */
  async expectSlow(step: string): Promise<void> {
    await expect(
      this.slowPage.getByRole("heading", {
        name: "Connecting to Tchap is taking longer than expected",
      }),
    ).toBeVisible();
    await expect(this.slowPage.getByRole("alert")).toHaveText(
      "The connection goes on. Keep this page open: your chats will open on their own when it is done.",
    );
    await expect(this.slowPage.getByRole("status")).toContainText(step);
    await expect(
      this.slowPage.getByRole("button", { name: "Try again" }),
    ).toBeVisible();
    await expectSupportLink(this.slowPage);
  }
}

const expectSupportLink = async (container: Locator): Promise<void> => {
  await expect(
    container.getByRole("link", { name: /Contact support/ }),
  ).toHaveAttribute("href", SUPPORT_FORM_URL);
};
