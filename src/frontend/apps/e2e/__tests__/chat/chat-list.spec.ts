import { ALL_MESSAGES_ACTIONS } from "./utils/matrix-api";
import { expect, test } from "./utils/fixtures";
import { createUnencryptedRoom, markRoomRead } from "./utils/flows";
import { uniqueText } from "./utils/ids";

const ALL_READ = "You've read all your messages!";

test.describe("Chat list", () => {
  test("the unread filter lists what waits, until it is turned off", async ({
    people,
    hub,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const createGroup = async (label: string) => {
      const name = uniqueText(label);
      const roomId = await createUnencryptedRoom(alice, [bob], { name });
      await alice.api.sendText(roomId, uniqueText("Already read"));
      await markRoomRead(bob, roomId);
      return { name, roomId };
    };
    const favourite = await createGroup("Favourite");
    const unread = await createGroup("Unread");
    const read = await createGroup("Read");
    const muted = await createGroup("Muted");
    await bob.api.setRoomTag(favourite.roomId, "m.favourite");
    await bob.api.setMuteRule(muted.roomId);
    for (const { roomId } of [favourite, unread]) {
      await bob.api.setRoomRule(roomId, ALL_MESSAGES_ACTIONS);
    }

    const chat = await hub.open(bob);
    const { leftPanel } = chat;
    await leftPanel.expectChats("Favourites", [favourite.name]);
    await leftPanel.expectChats("Other chats", [
      read.name,
      unread.name,
      muted.name,
    ]);
    await leftPanel.createSection("Empty", read.name);
    await leftPanel.removeFromSection(read.name);
    await leftPanel.expectSections(["Favourites", "Empty", "Other chats"]);

    await test.step("with nothing unread, it says so", async () => {
      await leftPanel.unreadFilter.click();
      await expect(leftPanel.unreadFilter).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(leftPanel.root.getByRole("status")).toHaveText(ALL_READ);
      await leftPanel.expectSections([]);
    });

    await test.step("what becomes unread shows, in its own section", async () => {
      await alice.api.sendText(muted.roomId, uniqueText("Not for the list"));
      await alice.api.sendText(favourite.roomId, uniqueText("News"));
      await alice.api.sendText(unread.roomId, uniqueText("News"));
      await leftPanel.expectSections(["Favourites", "Other chats"]);
      await leftPanel.expectChats("Favourites", [favourite.name]);
      // Neither the read one, nor the muted one, active first.
      await leftPanel.expectChats("Other chats", [unread.name]);
      await expect(leftPanel.root.getByText(ALL_READ)).toHaveCount(0);
    });

    await test.step("read meanwhile, a chat stays listed", async () => {
      await chat.openConversation(unread.name);
      await chat.readOpenConversation(unread.name);
      await leftPanel.expectChats("Other chats", [unread.name]);
    });

    await test.step("off, every chat is back", async () => {
      await leftPanel.unreadFilter.click();
      await expect(leftPanel.unreadFilter).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      await leftPanel.expectSections(["Favourites", "Empty", "Other chats"]);
      await leftPanel.expectChats("Other chats", [
        unread.name,
        read.name,
        muted.name,
      ]);
    });

    await test.step("on again, only the one still unread is listed", async () => {
      await leftPanel.unreadFilter.click();
      await leftPanel.expectSections(["Favourites"]);
      await leftPanel.expectChats("Favourites", [favourite.name]);
    });
  });

  test("a collapsed section tells only about a mention", async ({
    people,
    hub,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const roomId = await createUnencryptedRoom(alice, [bob]);
    await alice.api.sendText(roomId, uniqueText("Already read"));
    await markRoomRead(bob, roomId);
    const { leftPanel } = await hub.open(bob);
    await leftPanel.expectRead(alice.displayName);
    const title = leftPanel.sectionTitle("Other chats");

    await title.click();
    await expect(title).toHaveAttribute("aria-expanded", "false");
    await alice.api.sendText(roomId, uniqueText("News"));
    await leftPanel.expectUnread(alice.displayName);
    await expect(title).toHaveAccessibleDescription("");

    await alice.api.sendText(roomId, uniqueText("For you"), {
      mentions: [bob.userId],
    });
    await expect(title).toHaveAccessibleDescription("Unread mention", {
      timeout: 20_000,
    });

    await title.click();
    await expect(title).toHaveAttribute("aria-expanded", "true");
    await expect(title).toHaveAccessibleDescription("");
    await leftPanel.expectMention(alice.displayName);
  });

  test("lists direct chats and groups apart, as the settings say", async ({
    people,
    hub,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const carol = await people.create("Carol");
    const groupName = uniqueText("Group");
    const favouriteName = uniqueText("Favourite");
    const favouriteId = await createUnencryptedRoom(alice, [bob], {
      name: favouriteName,
    });
    await bob.api.setRoomTag(favouriteId, "m.favourite");
    const groupId = await createUnencryptedRoom(alice, [bob], {
      name: groupName,
    });
    const directId = await createUnencryptedRoom(alice, [bob]);
    const severalId = await createUnencryptedRoom(alice, [bob, carol]);
    // One after the other: the last one active is listed first.
    for (const roomId of [groupId, directId, severalId]) {
      await alice.api.sendText(roomId, uniqueText("Hello"));
    }
    const chat = await hub.open(bob);
    const { leftPanel, accountMenu } = chat;
    const several = leftPanel.conversation({ roomId: severalId });

    await test.step("together by default", async () => {
      await leftPanel.expectSections(["Favourites", "Other chats"]);
      await expect(leftPanel.rows()).toHaveCount(3);
    });

    await test.step("apart, a chat of several people without a name is direct", async () => {
      await accountMenu.setDirectChatsApart(true);
      await leftPanel.expectSections(["Favourites", "Direct chats", "Groups"]);
      const direct = leftPanel.section("Direct chats");
      await expect(direct.getByRole("listitem")).toHaveCount(2);
      await expect(direct.getByRole("link").first()).toHaveAccessibleName(
        (await several.getAttribute("aria-label"))!,
      );
      await expect(direct.getByRole("link").last()).toHaveAccessibleName(
        alice.displayName,
      );
      await leftPanel.expectChats("Groups", [groupName]);
      await leftPanel.expectChats("Favourites", [favouriteName]);
    });

    await test.step("the account keeps the choice", async () => {
      await chat.page.reload();
      await leftPanel.expectSections(["Favourites", "Direct chats", "Groups"]);
    });

    await test.step("and back together", async () => {
      await accountMenu.setDirectChatsApart(false);
      await leftPanel.expectSections(["Favourites", "Other chats"]);
      await expect(leftPanel.rows()).toHaveCount(3);
    });
  });
});
