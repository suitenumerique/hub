import { expect, Locator, Page } from "@playwright/test";

/** "Chat connection interrupted": the screen shown when the chat cannot start. */
export class ConnectionError {
  readonly root: Locator;
  readonly message: Locator;
  readonly tryAgainButton: Locator;
  readonly reconnectButton: Locator;
  readonly logOutButton: Locator;

  constructor(readonly page: Page) {
    this.root = page.locator("main.hub__connection-error");
    this.message = this.root.getByRole("alert");
    this.tryAgainButton = this.root.getByRole("button", { name: "Try again" });
    this.reconnectButton = this.root.getByRole("button", {
      name: "Reconnect LaSuite Tchap v2 with a new device",
    });
    this.logOutButton = this.root.getByRole("button", { name: "Log out" });
  }

  async expectShown(message: string): Promise<void> {
    await expect(
      this.root.getByRole("heading", { name: "Chat connection interrupted" }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(this.message).toHaveText(message);
  }
}

export const ANOTHER_TAB_MESSAGE =
  "Another LaSuite Tchap v2 tab is using this session. Close that tab, then try again here. You can keep Tchap open.";

export const STORAGE_FAILED_MESSAGE =
  "The browser can no longer store the chat’s data, for example because disk space is running out. Try again to reload the chat. If this happens again, free up space on your computer.";

export const DELETED_KEYS_MESSAGE =
  "Your browser deleted the encryption keys of this device, for example to free up disk space. Reconnect LaSuite Tchap v2 with a new device, then verify it to recover your message history.";
