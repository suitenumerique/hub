import { EXTERNAL_CLIENT } from "./utils/env";
import { expect, test } from "./utils/fixtures";
import { createEncryptedRoom } from "./utils/flows";
import { uniqueText } from "./utils/ids";
import {
  holdRequests,
  SYNC_REQUESTS,
  type HeldRequests,
} from "./utils/network";
import { ConnectionLoader } from "./utils/pages/connection-loader";

/** Shown while the first `/sync` loads the whole account. */
const LOADING_CHATS = "Retrieving your list of chats…";

/** The first connection of a browser, which can last minutes on a big account. */
test.describe("First connection", () => {
  test("says what the first connection is doing, unlike the next ones", async ({
    people,
    hub,
  }) => {
    const alice = await people.create("Alice");
    let sync!: HeldRequests;
    let connection!: ConnectionLoader;
    const chat = await hub.open(alice, {
      waitForChat: false,
      beforeLoad: async (page) => {
        connection = new ConnectionLoader(page);
        await connection.recordFirstConnectionNote();
        sync = await holdRequests(page, SYNC_REQUESTS);
      },
    });

    await test.step("the loading screen says what it is doing", async () => {
      await connection.expectStep(LOADING_CHATS);
    });

    await test.step("the chats open once the account is loaded", async () => {
      await sync.release();
      await chat.leftPanel.expectReady();
      expect(await connection.wasFirstConnectionNoteShown()).toBe(true);
    });

    await test.step("a later opening keeps the plain loading screen", async () => {
      await chat.reload();
      expect(await connection.wasFirstConnectionNoteShown()).toBe(false);
    });
  });

  test("offers help when it takes long, then opens on its own", async ({
    people,
    hub,
  }) => {
    const alice = await people.create("Alice");
    let sync!: HeldRequests;
    const chat = await hub.open(alice, {
      waitForChat: false,
      beforeLoad: async (page) => {
        await page.clock.install();
        sync = await holdRequests(page, SYNC_REQUESTS);
      },
    });
    const connection = new ConnectionLoader(chat.page);
    await connection.expectStep(LOADING_CHATS);

    await test.step("the loading screen stays for two minutes", async () => {
      await chat.page.clock.fastForward("01:50");
      await connection.expectStep(LOADING_CHATS);
    });

    await test.step("then a page offers help", async () => {
      await chat.page.clock.fastForward("00:10");
      await connection.expectSlow(LOADING_CHATS);
    });

    await test.step("the chats open as soon as the connection succeeds", async () => {
      await sync.release();
      await chat.leftPanel.expectReady();
      await expect(connection.slowPage).toBeHidden();
    });
  });
});

/** `/chat` without a conversation: where the Hub opens. */
test.describe("Home page", () => {
  test("starts someone without any chat on a new one", async ({
    people,
    hub,
  }) => {
    const alice = await people.create("Alice");
    const chat = await hub.open(alice, { path: "/" });

    await expect(chat.page).toHaveURL(/\/chat\/new$/);
  });

  test("asks to set up encryption first, without hiding the chats", async ({
    people,
    hub,
    devices,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const bobPhone = await devices.start(bob);
    const roomId = await createEncryptedRoom(bobPhone, [alice.api]);
    const chat = await hub.open(alice, { path: "/" });

    await test.step("the home page says where to set it up", async () => {
      await expect(chat.page).toHaveURL(/\/chat$/);
      await chat.unlock.expectScreen("Unlock your messages");
      await chat.unlock.expectText(
        `Set up encryption in ${EXTERNAL_CLIENT.label}, then return here to verify this device.`,
      );
      await chat.unlock.openClientToSetUp();
    });

    await test.step("the conversations still show the new messages", async () => {
      await chat.openConversation(bob.displayName);
      await chat.unlock.expectHidden();
      const text = uniqueText("After the Hub opened");
      await bobPhone.sendText(roomId, text);
      await chat.timeline.expectMessageOnce(text);
    });

    await test.step("sending waits for the encryption", async () => {
      await expect(
        chat.page.getByText("Set up encryption to send messages."),
      ).toBeVisible();
      await chat.composer.expectBlocked();
    });
  });
});
