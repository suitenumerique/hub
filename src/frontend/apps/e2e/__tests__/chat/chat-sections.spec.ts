import { expect, type Person, test } from "./utils/fixtures";
import { createUnencryptedRoom } from "./utils/flows";
import { uniqueId, uniqueText } from "./utils/ids";

/** Account data where Element Web and Tchap Web keep their settings. */
const WEB_SETTINGS = "im.vector.web.settings";
const FAVOURITE_TAG = "m.favourite";
/** Time left to the list to move a row it should not, before saying it did not. */
const SETTLE_MS = 1_500;

type StoredSection = { tag: string; name: string };

/** The sections of a person as Element and Tchap read them, in their order. */
const storedSections = async (person: Person): Promise<StoredSection[]> => {
  const settings = (await person.api.accountData(WEB_SETTINGS)) ?? {};
  const data = (settings["RoomList.CustomSectionData"] ?? {}) as Record<
    string,
    StoredSection
  >;
  const order = (settings["RoomList.OrderedCustomSections"] ?? []) as string[];
  return order.filter((tag) => tag in data).map((tag) => data[tag]);
};

const expectStoredSections = async (
  person: Person,
  names: string[],
): Promise<void> => {
  await expect
    .poll(async () => (await storedSections(person)).map(({ name }) => name))
    .toEqual(names);
};

/** The tags of a room: the only section it is in, for the other clients too. */
const expectTags = async (
  person: Person,
  roomId: string,
  tags: string[],
): Promise<void> => {
  await expect
    .poll(async () => Object.keys(await person.api.roomTags(roomId)))
    .toEqual(tags);
};

type Group = { name: string; roomId: string };

/** Groups of Alice and Bob, the last one active last. */
const createGroups = async (
  alice: Person,
  bob: Person,
  labels: string[],
): Promise<Group[]> => {
  const groups: Group[] = [];
  for (const label of labels) {
    const name = uniqueText(label);
    const roomId = await createUnencryptedRoom(alice, [bob], { name });
    await alice.api.sendText(roomId, uniqueText("Hello"));
    groups.push({ name, roomId });
  }
  return groups;
};

test.describe("Chat sections", () => {
  test("creates, renames, reorders and deletes sections from the menus", async ({
    people,
    hub,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const [alpha, bravo] = await createGroups(alice, bob, ["Alpha", "Bravo"]);
    // A setting of Element, which the Hub has no business with.
    await bob.api.setAccountData(WEB_SETTINGS, {
      showTwelveHourTimestamps: true,
    });
    const chat = await hub.open(bob);
    const { leftPanel } = chat;
    await leftPanel.expectChats("Other chats", [bravo.name, alpha.name]);

    await test.step("cancelled, a new section changes nothing", async () => {
      const sections = await leftPanel.openMoveMenu(alpha.name);
      await sections.getByRole("menuitem", { name: "New section" }).click();
      await leftPanel.sectionDialog
        .getByRole("textbox", { name: "Section name" })
        .fill("Never created");
      await leftPanel.sectionDialog
        .getByRole("button", { name: "Cancel" })
        .click();
      await expect(leftPanel.sectionDialog).toBeHidden();
      await leftPanel.expectSections(["Other chats"]);
      await expectStoredSections(bob, []);
      await expectTags(bob, alpha.roomId, []);
    });

    await test.step("a section needs a name", async () => {
      const sections = await leftPanel.openMoveMenu(alpha.name);
      await sections.getByRole("menuitem", { name: "New section" }).click();
      const create = leftPanel.sectionDialog.getByRole("button", {
        name: "Create",
      });
      await expect(create).toBeDisabled();
      await leftPanel.sectionDialog
        .getByRole("textbox", { name: "Section name" })
        .fill("   ");
      await expect(create).toBeDisabled();
      await leftPanel.nameSection("Projects");
    });

    await test.step("it is created with the chat in it", async () => {
      await leftPanel.expectSections(["Projects", "Other chats"]);
      await leftPanel.expectChats("Projects", [alpha.name]);
      await leftPanel.expectChats("Other chats", [bravo.name]);
    });

    await test.step("a new one goes first, just below Favourites", async () => {
      await leftPanel.createSection("Team", bravo.name);
      await leftPanel.expectSections(["Team", "Projects"]);
      await expectStoredSections(bob, ["Team", "Projects"]);
    });

    await test.step("Element and Tchap find the same sections", async () => {
      const [team, projects] = await storedSections(bob);
      await expectTags(bob, alpha.roomId, [projects.tag]);
      await expectTags(bob, bravo.roomId, [team.tag]);
      expect(await bob.api.accountData(WEB_SETTINGS)).toMatchObject({
        showTwelveHourTimestamps: true,
      });
    });

    await test.step("renamed", async () => {
      const menu = await leftPanel.openSectionMenu("Projects");
      await menu.getByRole("menuitem", { name: "Rename" }).click();
      await expect(
        leftPanel.sectionDialog.getByRole("textbox", { name: "Section name" }),
      ).toHaveValue("Projects");
      await leftPanel.nameSection("Work");
      await leftPanel.expectSections(["Team", "Work"]);
      await leftPanel.expectChats("Work", [alpha.name]);
    });

    await test.step("moved up, as far as it can", async () => {
      const menu = await leftPanel.openSectionMenu("Work");
      await expect(
        menu.getByRole("menuitem", { name: "Move down" }),
      ).toBeDisabled();
      await menu.getByRole("menuitem", { name: "Move up" }).click();
      await leftPanel.expectSections(["Work", "Team"]);
      const moved = await leftPanel.openSectionMenu("Work");
      await expect(
        moved.getByRole("menuitem", { name: "Move up" }),
      ).toBeDisabled();
      await chat.page.keyboard.press("Escape");
      await expectStoredSections(bob, ["Work", "Team"]);
    });

    await test.step("everything is still there after a reload", async () => {
      await chat.page.reload();
      await leftPanel.expectSections(["Work", "Team"]);
      await leftPanel.expectChats("Work", [alpha.name]);
      await leftPanel.expectChats("Team", [bravo.name]);
    });

    await test.step("deleted, its chats go back to their default list", async () => {
      const menu = await leftPanel.openSectionMenu("Work");
      await menu.getByRole("menuitem", { name: "Delete" }).click();
      await leftPanel.expectSections(["Team", "Other chats"]);
      await leftPanel.expectChats("Other chats", [alpha.name]);
      await expectStoredSections(bob, ["Team"]);
    });
  });

  test("moves a chat between sections, where new messages move nothing", async ({
    people,
    hub,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const [alpha, bravo, charlie, delta, echo] = await createGroups(
      alice,
      bob,
      ["Alpha", "Bravo", "Charlie", "Delta", "Echo"],
    );
    const chat = await hub.open(bob);
    const { leftPanel } = chat;

    await test.step("the chats of a section follow from A to Z", async () => {
      await leftPanel.createSection("Projects", charlie.name);
      await leftPanel.moveToSection(alpha.name, "Projects");
      await leftPanel.moveToSection(bravo.name, "Projects");
      await leftPanel.expectChats("Projects", [
        alpha.name,
        bravo.name,
        charlie.name,
      ]);
      await leftPanel.expectChats("Other chats", [echo.name, delta.name]);
    });

    await test.step("a chat is in one section only, Favourites included", async () => {
      await leftPanel.moveToSection(charlie.name, "Favourites");
      await leftPanel.expectSections(["Favourites", "Projects", "Other chats"]);
      await leftPanel.expectChats("Favourites", [charlie.name]);
      await leftPanel.expectChats("Projects", [alpha.name, bravo.name]);
      await expectTags(bob, charlie.roomId, [FAVOURITE_TAG]);
    });

    await test.step("a new message moves up a chat of the default list only", async () => {
      await alice.api.sendText(bravo.roomId, uniqueText("News"));
      await alice.api.sendText(delta.roomId, uniqueText("News"));
      // Sent last, it tells that the Hub received both.
      await leftPanel.expectChats("Other chats", [delta.name, echo.name]);
      await leftPanel.expectUnread(bravo.name);
      await chat.page.waitForTimeout(SETTLE_MS);
      await leftPanel.expectChats("Projects", [alpha.name, bravo.name]);
    });

    await test.step("removed, it goes back to the default list", async () => {
      await leftPanel.removeFromSection(bravo.name);
      await leftPanel.expectChats("Projects", [alpha.name]);
      await leftPanel.expectChats("Other chats", [
        delta.name,
        bravo.name,
        echo.name,
      ]);
      await expectTags(bob, bravo.roomId, []);
      const menu = await leftPanel.openMoreMenu(bravo.name);
      await expect(
        menu.getByRole("menuitem", { name: "Remove from section" }),
      ).toHaveCount(0);
      await chat.page.keyboard.press("Escape");
    });

    await test.step("an emptied section stays", async () => {
      await leftPanel.removeFromSection(alpha.name);
      await leftPanel.expectSections(["Favourites", "Projects", "Other chats"]);
      await leftPanel.expectChats("Projects", []);
    });
  });

  test("drags chats and sections to their place", async ({ people, hub }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const [alpha, bravo, charlie, delta] = await createGroups(alice, bob, [
      "Alpha",
      "Bravo",
      "Charlie",
      "Delta",
    ]);
    const chat = await hub.open(bob);
    const { leftPanel } = chat;
    await leftPanel.createSection("Projects", alpha.name);
    await leftPanel.moveToSection(bravo.name, "Projects");
    await leftPanel.expectChats("Projects", [alpha.name, bravo.name]);

    await test.step("cancelled with Escape, nothing changes", async () => {
      const url = chat.page.url();
      await leftPanel.pickUp(leftPanel.conversation(delta.name));
      await leftPanel.dragBeside(leftPanel.conversation(alpha.name), "before");
      await chat.page.keyboard.press("Escape");
      await leftPanel.drop();
      await leftPanel.expectChats("Projects", [alpha.name, bravo.name]);
      await expectTags(bob, delta.roomId, []);
      // Released over a conversation, it does not open it either.
      expect(chat.page.url()).toBe(url);
    });

    await test.step("dropped in a section, a chat stays where it was dropped", async () => {
      await leftPanel.pickUp(leftPanel.conversation(delta.name));
      await leftPanel.dragBeside(leftPanel.conversation(alpha.name), "before");
      await leftPanel.drop();
      await leftPanel.expectChats("Projects", [
        delta.name,
        alpha.name,
        bravo.name,
      ]);
      await leftPanel.expectChats("Other chats", [charlie.name]);
    });

    await test.step("moved inside its section", async () => {
      await leftPanel.pickUp(leftPanel.conversation(delta.name));
      await leftPanel.dragBeside(leftPanel.conversation(alpha.name), "after");
      await leftPanel.drop();
      await leftPanel.expectChats("Projects", [
        alpha.name,
        delta.name,
        bravo.name,
      ]);
    });

    await test.step("a chat moved from the menu goes after them, from A to Z", async () => {
      await leftPanel.moveToSection(charlie.name, "Projects");
      await leftPanel.expectChats("Projects", [
        alpha.name,
        delta.name,
        bravo.name,
        charlie.name,
      ]);
    });

    await test.step("dropped above the list, it starts a section", async () => {
      await leftPanel.pickUp(leftPanel.conversation(bravo.name));
      await leftPanel.newSectionArea.hover();
      await expect(leftPanel.newSectionArea).toHaveAttribute(
        "data-over",
        "true",
      );
      await leftPanel.drop();
      await leftPanel.nameSection("Team");
      await leftPanel.expectSections(["Team", "Projects"]);
      await leftPanel.expectChats("Team", [bravo.name]);
    });

    await test.step("a section is dragged by its title", async () => {
      await leftPanel.pickUp(leftPanel.sectionTitle("Projects"));
      await leftPanel.dragBeside(leftPanel.sectionTitle("Team"), "before");
      await leftPanel.drop();
      await leftPanel.expectSections(["Projects", "Team"]);
      await expectStoredSections(bob, ["Projects", "Team"]);
    });

    await test.step("every place is still there after a reload", async () => {
      await chat.page.reload();
      await leftPanel.expectSections(["Projects", "Team"]);
      await leftPanel.expectChats("Projects", [
        alpha.name,
        delta.name,
        charlie.name,
      ]);
      await leftPanel.expectChats("Team", [bravo.name]);
    });
  });

  test("follows what Element and Tchap do to the sections", async ({
    people,
    hub,
  }) => {
    const alice = await people.create("Alice");
    const bob = await people.create("Bob");
    const [alpha, bravo] = await createGroups(alice, bob, ["Alpha", "Bravo"]);
    const team = { tag: `element.io.section.${uniqueId()}`, name: "Team" };
    const work = { tag: `element.io.section.${uniqueId()}`, name: "Work" };
    /** Element's own order also places its default lists. */
    const writeSections = (sections: StoredSection[]) =>
      bob.api.setAccountData(WEB_SETTINGS, {
        "RoomList.CustomSectionData": Object.fromEntries(
          sections.map((section) => [section.tag, section]),
        ),
        "RoomList.OrderedCustomSections": [
          FAVOURITE_TAG,
          ...sections.map(({ tag }) => tag),
          "chats",
        ],
      });
    const { leftPanel } = await hub.open(bob);
    await leftPanel.expectChats("Other chats", [bravo.name, alpha.name]);

    await test.step("sections made there show at once, in their order", async () => {
      await writeSections([team, work]);
      await leftPanel.expectSections(["Team", "Work", "Other chats"]);
    });

    await test.step("a chat put in one of them moves there", async () => {
      await bob.api.setRoomTag(alpha.roomId, work.tag);
      await leftPanel.expectChats("Work", [alpha.name]);
      await leftPanel.expectChats("Other chats", [bravo.name]);
    });

    await test.step("renamed and reordered there, they follow", async () => {
      await writeSections([{ ...work, name: "Office" }, team]);
      await leftPanel.expectSections(["Office", "Team", "Other chats"]);
      await leftPanel.expectChats("Office", [alpha.name]);
    });

    await test.step("reordered here, Element's own lists keep their place", async () => {
      const menu = await leftPanel.openSectionMenu("Office");
      await menu.getByRole("menuitem", { name: "Move down" }).click();
      await leftPanel.expectSections(["Team", "Office", "Other chats"]);
      await expect
        .poll(
          async () =>
            (await bob.api.accountData(WEB_SETTINGS))?.[
              "RoomList.OrderedCustomSections"
            ],
        )
        .toEqual([FAVOURITE_TAG, team.tag, work.tag, "chats"]);
    });

    await test.step("deleted there, its chats go back to their default list", async () => {
      await writeSections([team]);
      await leftPanel.expectSections(["Team", "Other chats"]);
      await leftPanel.expectChats("Other chats", [bravo.name, alpha.name]);
    });
  });
});
