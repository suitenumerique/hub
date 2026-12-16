import { VerificationPhase } from "matrix-js-sdk/lib/crypto-api";

import { EXTERNAL_CLIENT, SYNC_TIMEOUT } from "./utils/env";
import { expect, test } from "./utils/fixtures";
import { createEncryptedRoom, createUnencryptedRoom } from "./utils/flows";

/** Title of the Hub tab while the emojis wait in the other one. */
const TO_CONFIRM_TITLE = "🔐 To confirm · LaSuite Tchap v2";

/**
 * The card that unlocks the messages of a new device, on the home page and in
 * place of the encrypted conversations. The conversation journey is in
 * `encryption.spec.ts`.
 */
test.describe("Unlocking the messages", () => {
  test("unlocks them from the home page, which then welcomes", async ({
    people,
    hub,
    devices,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const carol = await people.create("Carol");
    const alicePhone = await devices.start(alice);
    await createEncryptedRoom(alicePhone, [bob.api]);
    await createUnencryptedRoom(alice, [carol]);
    const chat = await hub.open(alice, { path: "/" });

    await test.step("the home page offers to unlock them", async () => {
      await expect(chat.page).toHaveURL(/\/chat$/);
      await chat.unlock.expectScreen("Unlock your messages");
    });

    await test.step("only the encrypted conversations wait for it", async () => {
      await chat.openConversation(carol.displayName);
      await chat.unlock.expectHidden();
      await chat.composer.expectUsable();
      await chat.openConversation(bob.displayName);
      await chat.unlock.expectScreen("Unlock your messages");
      await chat.composer.expectHidden();
    });

    await test.step("matching emojis unlock them", async () => {
      await chat.goto("/chat");
      await chat.unlock.compareWithPhone();
      const sas = await alicePhone.acceptVerification();
      expect(await chat.unlock.shownEmojis()).toEqual(sas.emojis);
      await chat.unlock.theyMatch();
      await sas.confirm();
      expect(await sas.finished).toBe(VerificationPhase.Done);
      await chat.unlock.expectScreen("Your Tchap account is ready");
    });

    await test.step("the home page then welcomes", async () => {
      await chat.unlock.expectHidden();
      await expect(
        chat.page.getByRole("heading", { name: "Welcome to LaSuite Tchap" }),
      ).toBeVisible({ timeout: SYNC_TIMEOUT });
    });

    await test.step("and the encrypted conversations open", async () => {
      await chat.openConversation(bob.displayName);
      await chat.unlock.expectHidden();
      await chat.composer.expectUsable();
    });
  });

  test("stops the unlocking from either device", async ({
    people,
    hub,
    devices,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const alicePhone = await devices.start(alice);
    await createEncryptedRoom(alicePhone, [bob.api]);
    const chat = await hub.open(alice, { path: "/" });
    await chat.unlock.expectScreen("Unlock your messages");

    await test.step("cancelled here before the phone answers", async () => {
      await chat.unlock.compareWithPhone();
      await chat.unlock.expectScreen("Compare the emojis");
      await chat.unlock.expectText("Waiting for your phone…");
      await alicePhone.expectVerificationRequest();
      await chat.unlock.cancel();
      await chat.unlock.expectScreen("Unlock your messages");
      await alicePhone.expectNoVerificationRequest();
    });

    await test.step("turned down on the phone", async () => {
      await chat.unlock.compareWithPhone();
      await alicePhone.declineVerification();
      await chat.unlock.expectScreen("Your messages are still locked");
      await chat.unlock.expectText("Verification has been cancelled.");
    });

    await test.step("then started again", async () => {
      await chat.unlock.startAgain();
      await chat.unlock.expectScreen("Unlock your messages");
    });
  });

  test("unlocks them with the client opened in another tab", async ({
    people,
    hub,
    devices,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    // Stands in for the client in the other tab: the same request reaches it.
    const aliceClient = await devices.start(alice);
    await createEncryptedRoom(aliceClient, [bob.api]);
    const chat = await hub.open(alice, { path: "/" });
    await chat.unlock.expectScreen("Unlock your messages");

    await test.step("the Hub opens the client, then waits for it", async () => {
      await chat.unlock.compareInAnotherTab();
      await chat.unlock.expectScreen(
        `Open ${EXTERNAL_CLIENT.label} in another tab`,
      );
      await chat.unlock.expectText(
        `Waiting for the emojis in the ${EXTERNAL_CLIENT.label} tab…`,
      );
      await expect(chat.page).toHaveTitle(TO_CONFIRM_TITLE);
    });

    await test.step("the emojis compared there unlock them", async () => {
      const sas = await aliceClient.acceptVerification();
      expect(await chat.unlock.shownEmojis()).toEqual(sas.emojis);
      await chat.unlock.theyMatch();
      await sas.confirm();
      expect(await sas.finished).toBe(VerificationPhase.Done);
      await chat.unlock.expectScreen("Your Tchap account is ready");
      await expect(chat.page).not.toHaveTitle(TO_CONFIRM_TITLE);
    });
  });
});
