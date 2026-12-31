import {
  Direction,
  type EventTimeline,
  EventTimelineSet,
  EventType,
  MatrixEvent,
  type Room,
  type Thread,
} from "matrix-js-sdk/lib/matrix";
import { describe, expect, it } from "vitest";

import {
  hasOlderThreadReplies,
  isFollowedThread,
  linkedTimelines,
  markThreadRootLost,
  reachesThreadRoot,
  receiptThreadIds,
  roomUnread,
  threadTimelineEvents,
  timelineEventToChatEvent,
} from "../matrixEventMapping";

const ROOM_ID = "!room:localhost";
const SELF_ID = "@me:localhost";
const OTHER_ID = "@alice:localhost";

type SeedReaction = {
  key: string;
  sender: string;
  id?: string;
  /** Send time; reactions are listed by first appearance. */
  ts?: number;
};

const makeReactionEvent = (
  targetId: string,
  reaction: SeedReaction,
): MatrixEvent =>
  ({
    getType: () => "m.reaction",
    isEncrypted: () => false,
    isRedacted: () => false,
    getId: () => reaction.id ?? `$reaction-${reaction.sender}`,
    getSender: () => reaction.sender,
    getTs: () => reaction.ts ?? 1_700_000_000_000,
    getRelation: () => ({
      rel_type: "m.annotation",
      event_id: targetId,
      key: reaction.key,
    }),
  }) as unknown as MatrixEvent;

/** A timeline event shaped just enough for the mapper under test. */
const makeMessageEvent = (opts: {
  sender: string;
  body?: string;
  id?: string;
  type?: string;
  threadRootId?: string;
  isThreadRoot?: boolean;
  relation?: { rel_type: string; event_id: string; key?: string };
  newBody?: string;
  status?: string | null;
  transactionId?: string;
  txnId?: string;
}): MatrixEvent =>
  ({
    getType: () => opts.type ?? "m.room.message",
    isEncrypted: () => false,
    isRedacted: () => false,
    getId: () => opts.id ?? "$ev:localhost",
    getSender: () => opts.sender,
    getTs: () => 1_700_000_000_000,
    threadRootId: opts.threadRootId,
    isThreadRoot: opts.isThreadRoot ?? false,
    status: opts.status ?? null,
    getContent: () => ({
      body: opts.body ?? "",
      ...(opts.newBody ? { "m.new_content": { body: opts.newBody } } : {}),
    }),
    getRelation: () => opts.relation ?? null,
    replacingEvent: () => null,
    replacingEventId: () => undefined,
    getUnsigned: () =>
      opts.transactionId ? { transaction_id: opts.transactionId } : {},
    getTxnId: () => opts.txnId,
  }) as unknown as MatrixEvent;

const makeRoom = (
  reactionsByEvent: Record<string, SeedReaction[]> = {},
  eventsById: Record<string, MatrixEvent> = {},
  threadsById: Record<string, Thread> = {},
  localEchoes: Record<string, MatrixEvent> = {},
): Room =>
  ({
    roomId: ROOM_ID,
    hasEncryptionStateEvent: () => false,
    getMember: (id: string) => ({
      name: id === SELF_ID ? "Me" : id,
      getMxcAvatarUrl: () => null,
    }),
    currentState: {
      getStateEvents: () => null,
      maySendRedactionForEvent: () => false,
    },
    getThread: (threadId: string) => threadsById[threadId] ?? null,
    findEventById: (eventId: string) => eventsById[eventId],
    getEventForTxnId: (txnId: string) => localEchoes[txnId],
    relations: {
      getChildEventsForEvent: (eventId: string) => {
        const reactions = reactionsByEvent[eventId];
        return reactions
          ? {
              getRelations: () =>
                reactions.map((reaction) =>
                  makeReactionEvent(eventId, reaction),
                ),
            }
          : undefined;
      },
    },
  }) as unknown as Room;

describe("timelineEventToChatEvent (real-time sync mapping)", () => {
  it("keeps a thread root on the main timeline", () => {
    const event = makeMessageEvent({
      sender: OTHER_ID,
      body: "hi",
      id: "$x:localhost",
      threadRootId: "$x:localhost",
      isThreadRoot: true,
    });

    expect(timelineEventToChatEvent(event, makeRoom(), SELF_ID)).toEqual([
      {
        type: "message:new",
        chatId: ROOM_ID,
        message: expect.objectContaining({
          id: "$x:localhost",
          authorId: OTHER_ID,
          content: "hi",
        }),
        authors: [expect.objectContaining({ id: OTHER_ID })],
      },
    ]);
  });

  it("delivers the same user's message from another device live", () => {
    const event = makeMessageEvent({
      sender: SELF_ID,
      body: "from Element",
      id: "$elem:localhost",
    });

    expect(
      timelineEventToChatEvent(event, makeRoom(), SELF_ID)[0],
    ).toMatchObject({
      type: "message:new",
      message: { id: "$elem:localhost", authorId: "me" },
    });
  });

  it("delivers a message this device sent before a reload", () => {
    const event = makeMessageEvent({
      sender: SELF_ID,
      body: "mine",
      id: "$sent:localhost",
      transactionId: "m1729-1",
    });

    expect(
      timelineEventToChatEvent(event, makeRoom(), SELF_ID)[0],
    ).toMatchObject({
      type: "message:new",
      message: { id: "$sent:localhost", authorId: "me" },
    });
  });

  it.each([EventType.RoomMessage, EventType.RoomMessageEncrypted])(
    "suppresses this page's %s echoes before the coarse fallback",
    (type) => {
      const txnTagged = makeMessageEvent({
        sender: SELF_ID,
        body: "mine",
        type,
        transactionId: "m1729-1",
      });
      const inFlight = makeMessageEvent({
        sender: SELF_ID,
        body: "mine",
        type,
        status: "sending",
      });

      const room = makeRoom({}, {}, {}, { "m1729-1": inFlight });
      expect(timelineEventToChatEvent(txnTagged, room, SELF_ID)).toEqual([]);
      expect(timelineEventToChatEvent(inFlight, makeRoom(), SELF_ID)).toEqual(
        [],
      );
    },
  );

  it("maps an edit (m.replace) to message:updated on the target", () => {
    const targetId = "$target:localhost";
    const original = makeMessageEvent({
      sender: OTHER_ID,
      body: "before",
      id: targetId,
    });
    const event = makeMessageEvent({
      sender: OTHER_ID,
      body: "* edited",
      newBody: "edited",
      relation: { rel_type: "m.replace", event_id: targetId },
    });

    expect(
      timelineEventToChatEvent(
        event,
        makeRoom({}, { [targetId]: original }),
        SELF_ID,
      )[0],
    ).toMatchObject({
      type: "message:updated",
      chatId: ROOM_ID,
      message: { id: targetId, content: "edited" },
    });
  });

  it("ignores an m.replace event sent by somebody other than the author", () => {
    const targetId = "$target:localhost";
    const original = makeMessageEvent({
      sender: OTHER_ID,
      body: "untouched",
      id: targetId,
    });
    const forgedEdit = makeMessageEvent({
      sender: SELF_ID,
      body: "* forged",
      newBody: "forged",
      relation: { rel_type: "m.replace", event_id: targetId },
    });

    expect(
      timelineEventToChatEvent(
        forgedEdit,
        makeRoom({}, { [targetId]: original }),
        SELF_ID,
      ),
    ).toEqual([]);
  });

  it("maps message annotations and live reactions to the generic shape", () => {
    const targetId = "$target:localhost";
    const reactions = {
      [targetId]: [
        { key: "👍", sender: SELF_ID },
        { key: "👍", sender: OTHER_ID },
        { key: "👍", sender: OTHER_ID, id: "$duplicate:localhost" },
      ],
    };
    const room = makeRoom(reactions);
    const message = makeMessageEvent({
      sender: OTHER_ID,
      id: targetId,
      body: "hello",
    });
    const reaction = makeMessageEvent({
      sender: OTHER_ID,
      type: "m.reaction",
      relation: {
        rel_type: "m.annotation",
        event_id: targetId,
        key: "👍",
      },
    });

    expect(timelineEventToChatEvent(message, room, SELF_ID)[0]).toMatchObject({
      type: "message:new",
      message: {
        id: targetId,
        reactions: [{ emoji: "👍", count: 2, reactedByMe: true }],
      },
    });
    expect(timelineEventToChatEvent(reaction, room, SELF_ID)).toEqual([
      {
        type: "reaction:updated",
        chatId: ROOM_ID,
        messageId: targetId,
        reactions: [
          {
            emoji: "👍",
            count: 2,
            reactedByMe: true,
            senders: [
              { id: "me", name: "Me" },
              { id: OTHER_ID, name: OTHER_ID },
            ],
          },
        ],
      },
    ]);
  });

  it("adds a reply to its own thread, never to the main timeline", () => {
    const threadReply = makeMessageEvent({
      sender: OTHER_ID,
      body: "reply",
      id: "$reply:localhost",
      threadRootId: "$root:localhost",
      relation: { rel_type: "m.thread", event_id: "$root:localhost" },
    });
    const member = makeMessageEvent({
      sender: OTHER_ID,
      type: "m.room.member",
    });

    expect(timelineEventToChatEvent(threadReply, makeRoom(), SELF_ID)).toEqual([
      expect.objectContaining({
        type: "thread:reply",
        chatId: ROOM_ID,
        threadId: "$root:localhost",
        message: expect.objectContaining({
          id: "$reply:localhost",
          content: "reply",
        }),
      }),
      // Other open threads keep their messages: only the lists refresh.
      { type: "threads:changed", chatId: ROOM_ID, invalidateDetails: false },
    ]);
    expect(timelineEventToChatEvent(member, makeRoom(), SELF_ID)).toEqual([
      { type: "chat:changed", chatId: ROOM_ID },
    ]);
  });
});

describe("reaction aggregation", () => {
  it("lists reactions by first appearance, whatever the arrival order", () => {
    const targetId = "$target:localhost";
    const room = makeRoom({
      [targetId]: [
        { key: "✅", sender: OTHER_ID, ts: 2_000 },
        { key: "👍", sender: SELF_ID, ts: 1_000 },
        { key: "✅", sender: SELF_ID, ts: 3_000 },
      ],
    });
    const reaction = makeMessageEvent({
      sender: OTHER_ID,
      type: "m.reaction",
      relation: { rel_type: "m.annotation", event_id: targetId, key: "✅" },
    });

    expect(timelineEventToChatEvent(reaction, room, SELF_ID)).toEqual([
      {
        type: "reaction:updated",
        chatId: ROOM_ID,
        messageId: targetId,
        reactions: [
          {
            emoji: "👍",
            count: 1,
            reactedByMe: true,
            senders: [{ id: "me", name: "Me" }],
          },
          {
            emoji: "✅",
            count: 2,
            reactedByMe: true,
            senders: [
              { id: OTHER_ID, name: OTHER_ID },
              { id: "me", name: "Me" },
            ],
          },
        ],
      },
    ]);
  });
});

describe("receiptThreadIds", () => {
  const receipt = (receipts: Record<string, Record<string, unknown>>) =>
    new MatrixEvent({
      type: EventType.Receipt,
      room_id: ROOM_ID,
      content: Object.fromEntries(
        Object.entries(receipts).map(([eventId, byUser]) => [
          eventId,
          { "m.read": byUser },
        ]),
      ),
    });

  it("names the threads this user's threaded receipts read", () => {
    expect(
      receiptThreadIds(
        receipt({
          $a: { [SELF_ID]: { ts: 1, thread_id: "$thread:localhost" } },
          $b: { [OTHER_ID]: { ts: 1, thread_id: "$other:localhost" } },
        }),
        SELF_ID,
      ),
    ).toEqual(["$thread:localhost"]);
  });

  it("changes no thread for a receipt of the main timeline", () => {
    expect(
      receiptThreadIds(
        receipt({ $a: { [SELF_ID]: { ts: 1, thread_id: "main" } } }),
        SELF_ID,
      ),
    ).toEqual([]);
  });

  it("may change every thread for an unthreaded receipt", () => {
    expect(
      receiptThreadIds(receipt({ $a: { [SELF_ID]: { ts: 1 } } }), SELF_ID),
    ).toBe("all");
  });
});

/** A thread's timelines, as the SDK keeps them: real SDK objects. */
const timelineSet = () =>
  new EventTimelineSet(undefined, {
    timelineSupport: true,
  });

/**
 * Pages `events`, newest first, back into `timeline`, as the SDK's thread
 * pagination adds a page of replies.
 */
const pageBack = (
  timeline: EventTimeline,
  events: MatrixEvent[],
  token: string | null,
) =>
  timeline
    .getTimelineSet()
    .addEventsToTimeline(events, true, false, timeline, token);

/** A live timeline holding `events`, oldest first. */
const timelineOf = (events: MatrixEvent[]): EventTimeline => {
  const live = timelineSet().getLiveTimeline();
  pageBack(live, [...events].reverse(), null);
  return live;
};

describe("following a thread", () => {
  const THREAD_ID = "$root";
  const threadEvent = (sender: string, relType: string): MatrixEvent =>
    new MatrixEvent({
      event_id: `$${sender}-${relType}`,
      room_id: ROOM_ID,
      sender,
      type:
        relType === "m.annotation" ? EventType.Reaction : EventType.RoomMessage,
      origin_server_ts: 1,
      content: { "m.relates_to": { rel_type: relType, event_id: THREAD_ID } },
    });
  const thread = (
    overrides: Partial<Thread> = {},
    events: MatrixEvent[] = [],
  ) =>
    ({
      id: THREAD_ID,
      hasCurrentUserParticipated: false,
      rootEvent: { getSender: () => OTHER_ID },
      liveTimeline: timelineOf(events),
      ...overrides,
    }) as unknown as Thread;
  const room = (joined: number) =>
    ({ getJoinedMemberCount: () => joined }) as unknown as Room;

  it("does not follow someone else's thread in a group", () => {
    expect(isFollowedThread(room(3), thread(), SELF_ID)).toBe(false);
  });

  it("follows every thread of a two-person chat", () => {
    expect(isFollowedThread(room(2), thread(), SELF_ID)).toBe(true);
  });

  it("follows a thread the user started", () => {
    const rootEvent = { getSender: () => SELF_ID } as unknown as MatrixEvent;
    expect(isFollowedThread(room(3), thread({ rootEvent }), SELF_ID)).toBe(
      true,
    );
  });

  it("follows a thread the server says the user took part in", () => {
    expect(
      isFollowedThread(
        room(3),
        thread({ hasCurrentUserParticipated: true }),
        SELF_ID,
      ),
    ).toBe(true);
  });

  it("follows a thread with a reply of the user loaded since", () => {
    expect(
      isFollowedThread(
        room(3),
        thread({}, [threadEvent(SELF_ID, "m.thread")]),
        SELF_ID,
      ),
    ).toBe(true);
  });

  it("does not follow a thread for a reaction", () => {
    expect(
      isFollowedThread(
        room(3),
        thread({}, [threadEvent(SELF_ID, "m.annotation")]),
        SELF_ID,
      ),
    ).toBe(false);
  });
});

describe("roomUnread of a muted room", () => {
  const room = (markedUnread: boolean) =>
    ({
      roomId: ROOM_ID,
      client: {
        pushRules: {
          global: {
            override: [
              {
                rule_id: ROOM_ID,
                enabled: true,
                actions: ["dont_notify"],
                conditions: [
                  { kind: "event_match", key: "room_id", pattern: ROOM_ID },
                ],
              },
            ],
          },
        },
      },
      getAccountData: (type: string) =>
        type === EventType.MarkedUnread
          ? { getContent: () => ({ unread: markedUnread }) }
          : undefined,
      getRoomUnreadNotificationCount: () => 3,
      getUnreadNotificationCount: () => 3,
      getThreads: () => [],
    }) as unknown as Room;

  it("shows nothing, whatever the counts", () => {
    expect(roomUnread(room(false), SELF_ID, null)).toEqual({
      unread: false,
      highlight: false,
      markedUnread: false,
    });
  });

  it("keeps the mark set by hand", () => {
    expect(roomUnread(room(true), SELF_ID, null)).toEqual({
      unread: true,
      highlight: false,
      markedUnread: true,
    });
  });
});

describe("a long thread's timelines (#198)", () => {
  const ROOT_ID = "$root";
  const root = new MatrixEvent({
    event_id: ROOT_ID,
    room_id: ROOM_ID,
    sender: OTHER_ID,
    type: EventType.RoomMessage,
    origin_server_ts: 0,
    content: { msgtype: "m.text", body: "root" },
  });
  const reply = (index: number) =>
    new MatrixEvent({
      event_id: `$reply-${index}`,
      room_id: ROOM_ID,
      sender: OTHER_ID,
      type: EventType.RoomMessage,
      origin_server_ts: index,
      content: {
        msgtype: "m.text",
        body: `reply ${index}`,
        "m.relates_to": { rel_type: "m.thread", event_id: ROOT_ID },
      },
    });
  const replies = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => reply(to - index));
  const threadOn = (live: EventTimeline) =>
    ({ id: ROOT_ID, liveTimeline: live }) as unknown as Thread;
  const ids = (events: MatrixEvent[]) => events.map((event) => event.getId());

  /** A thread loaded up to its root, then a sync with a gap. */
  const afterSyncGap = () => {
    const set = timelineSet();
    pageBack(set.getLiveTimeline(), [...replies(1, 30), root], null);
    set.resetLiveTimeline("before-gap", "after-gap");
    return set.getLiveTimeline();
  };

  it("reads on across the timeline a sync gap left behind", () => {
    const live = afterSyncGap();
    // Paging the new live timeline back reaches the replies loaded before.
    pageBack(live, replies(28, 45), "older");

    expect(live.getPaginationToken(Direction.Backward)).toBeNull();
    expect(linkedTimelines(live)).toHaveLength(2);
    expect(ids(threadTimelineEvents(threadOn(live)))).toEqual(
      ids([root, ...replies(1, 45).reverse()]),
    );
    expect(reachesThreadRoot(live, ROOT_ID)).toBe(true);
    expect(hasOlderThreadReplies(threadOn(live))).toBe(false);
  });

  it("pages the new live timeline back before it is linked", () => {
    const live = afterSyncGap();
    pageBack(live, replies(40, 45), "older");

    expect(linkedTimelines(live)).toEqual([live]);
    expect(hasOlderThreadReplies(threadOn(live))).toBe(true);
  });

  it("does not take a timeline without token for a whole thread", () => {
    // Before the SDK's first load of the thread, or after it failed.
    const live = timelineOf(replies(38, 40).reverse());

    expect(live.getPaginationToken(Direction.Backward)).toBeNull();
    expect(reachesThreadRoot(live, ROOT_ID)).toBe(false);
    expect(hasOlderThreadReplies(threadOn(live))).toBe(true);
  });

  it("pages without token from the latest reply, before the loaded ones", () => {
    const live = timelineOf(replies(38, 40).reverse());
    pageBack(live, replies(11, 40), "older");

    expect(ids(threadTimelineEvents(threadOn(live)))).toEqual(
      ids(replies(11, 40).reverse()),
    );
    expect(hasOlderThreadReplies(threadOn(live))).toBe(true);
  });

  it("stops at the loaded replies once the homeserver lost the root", () => {
    const thread = threadOn(timelineOf(replies(38, 40).reverse()));
    markThreadRootLost(thread);

    expect(hasOlderThreadReplies(thread)).toBe(false);
  });

  it("stops at an older timeline without token, as Element", () => {
    const set = timelineSet();
    pageBack(set.getLiveTimeline(), replies(38, 40), null);
    set.resetLiveTimeline("before-gap", "after-gap");
    const live = set.getLiveTimeline();
    pageBack(live, replies(39, 45), "older");

    expect(linkedTimelines(live)).toHaveLength(2);
    expect(reachesThreadRoot(live, ROOT_ID)).toBe(false);
    expect(hasOlderThreadReplies(threadOn(live))).toBe(false);
  });
});
