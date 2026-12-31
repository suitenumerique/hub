/**
 * Translates Matrix timeline events into the driver-neutral chat shapes: message
 * bubbles, thread summaries and details, aggregated reactions, unread state, and
 * the fine-grained `ChatEvent`s the `/sync` bridge broadcasts.
 *
 * Deliberately ONE module. Messages, threads and reactions form a single cycle —
 * a message carries its thread summary and its reactions, a thread detail is a
 * list of messages — and the monotonic thread-reply counters below are keyed on
 * a module-private `WeakMap`. Splitting on those seams would cycle.
 *
 * Everything here is pure: no `MatrixClient` state, no driver instance. Only
 * `fetchReactionSnapshot` touches the network, and it takes the client as an
 * argument.
 */
import {
  Direction,
  type EventTimeline,
  EventType,
  MAIN_ROOM_TIMELINE,
  type MatrixClient,
  type MatrixEvent,
  NotificationCountType,
  RelationType,
  type Room,
  type RoomMember,
  type Thread,
} from "matrix-js-sdk/lib/matrix";

import { emojiToCodepoints } from "@/features/chat/fluentEmoji";
import { hashAvatarColor } from "@/features/ui/components/avatar/palette";

import { ChatEvent } from "../Driver";
import {
  ChatAttachment,
  ChatComposedMessage,
  ChatMessage,
  ChatMessageAuthor,
  ChatReaction,
  ChatReactionSender,
  ChatThread,
  ChatThreadSummary,
  ChatThreadDetail,
  ChatUnread,
} from "../types";
import { initialsFor, mxcUrl, withoutOrganization } from "./matrixIdentity";
import { parseMatrixAttachment } from "./matrixMedia";
import {
  isMarkedUnreadRoom,
  isMutedRoom,
  roomEffectiveNotificationLevel,
  type RoomVisit,
} from "./matrixRoomMapping";
import i18n from "@/i18n/initI18n";
import { DecryptionFailureCode } from "matrix-js-sdk/lib/crypto-api";

type ReactionRelations = NonNullable<
  ReturnType<Room["relations"]["getChildEventsForEvent"]>
>;

/**
 * The chat UI marks a message as "sent by me" when its `authorId` is the
 * literal `"me"` (see `ChatVirtualList`). Matrix has no notion of the Hub user,
 * and the two identities are not linked yet, so the driver simply folds the
 * connected Matrix user onto that sentinel: whoever is logged into Matrix *is*
 * "me" for display purposes. Everyone else keeps their raw `mxId`.
 */
export const SELF_AUTHOR_ID = "me";

const toAuthorId = (
  sender: string | undefined,
  selfUserId: string | undefined,
): string =>
  sender && sender === selfUserId ? SELF_AUTHOR_ID : (sender ?? "");

/** Timeline entries the chat UI renders as message bubbles. */
export const isMessageEvent = (event: MatrixEvent): boolean =>
  // Hub owns optimistic rows. SDK local echoes include failed sends, which must
  // never reappear as delivered messages when a reconnect refetches the timeline.
  event.status === null &&
  (event.getType() === EventType.RoomMessage ||
    event.getType() === EventType.RoomMessageEncrypted) &&
  // An encrypted edit or reaction keeps its relation in clear: it is never a
  // bubble, not even while it decrypts.
  event.getRelation()?.rel_type !== RelationType.Replace &&
  event.getRelation()?.rel_type !== RelationType.Annotation;

/**
 * The root of the thread an event is a reply in, or `undefined` when it lives
 * on the room's main timeline. The SDK also gives `threadRootId` to an event
 * that only quotes a thread root, as it treats a reply as part of its parent,
 * yet keeps it in the room: Element shows it there. Follow the SDK placement,
 * not `threadRootId` alone.
 */
export const threadReplyRootId = (
  event: MatrixEvent,
  room: Room,
): string | undefined => {
  const threadId = event.threadRootId;
  if (!threadId || event.isThreadRoot) {
    return undefined;
  }
  if (event.getRelation()?.rel_type === RelationType.Thread) {
    return threadId;
  }
  return room.eventShouldLiveIn(event).shouldLiveInRoom ? undefined : threadId;
};

/** The thread whose detail shows this event: its own as a root, or its reply's. */
export const messageThreadId = (
  event: MatrixEvent,
  room: Room,
): string | undefined =>
  event.isThreadRoot ? event.getId() : threadReplyRootId(event, room);

/** A user-visible message on the room's main timeline (not a reply or edit). */
export const isMainTimelineMessage = (
  event: MatrixEvent,
  room: Room,
): boolean =>
  isMessageEvent(event) &&
  !threadReplyRootId(event, room) &&
  event.getRelation()?.rel_type !== RelationType.Replace;

/**
 * Receipt-backed unread state for the main timeline. Notification counts cover
 * messages outside the limited sync window; loaded events make muted/default
 * push-rule cases deterministic.
 */
export const computeRoomUnread = (
  room: Room,
  selfUserId: string | undefined,
): boolean => {
  if (!selfUserId) {
    return false;
  }
  if (room.getRoomUnreadNotificationCount(NotificationCountType.Total) > 0) {
    return true;
  }
  // Like Element (Unread.ts), read from the newest message back: each
  // hasUserReadEvent walks the timeline, so checking every message would be
  // quadratic. A receipt, or a message we sent, covers every older message
  // too, so the first read message ends the walk. A thread root can instead be
  // read because we replied in its thread, which says nothing about the
  // messages before it: those are still checked.
  const events = room.getLiveTimeline().getEvents();
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    const eventId = event.getId();
    if (
      !isMainTimelineMessage(event, room) ||
      event.isRedacted() ||
      !eventId ||
      event.getSender() === selfUserId
    ) {
      continue;
    }
    if (!room.hasUserReadEvent(selfUserId, eventId)) {
      return true;
    }
    if (!event.isThreadRoot) {
      return false;
    }
  }
  return false;
};

/** Whether an ephemeral receipt event advances this connected user's marker. */
export const receiptMentionsUser = (
  event: MatrixEvent,
  userId: string | undefined,
): boolean => {
  if (!userId) {
    return false;
  }
  const content = event.getContent() as Record<
    string,
    Record<string, Record<string, unknown>>
  >;
  return Object.values(content).some(
    (byType) =>
      byType?.["m.read"]?.[userId] !== undefined ||
      byType?.["m.read.private"]?.[userId] !== undefined,
  );
};

/**
 * Threads whose read state this user's receipts in `event` change: the ones a
 * threaded receipt names, every thread for an unthreaded receipt, none for a
 * receipt of the main timeline.
 */
export const receiptThreadIds = (
  event: MatrixEvent,
  userId: string | undefined,
): string[] | "all" => {
  if (!userId) {
    return [];
  }
  const content = event.getContent() as Record<
    string,
    Record<string, Record<string, { thread_id?: unknown }>>
  >;
  const threadIds = new Set<string>();
  for (const byType of Object.values(content)) {
    for (const type of ["m.read", "m.read.private"]) {
      const receipt = byType?.[type]?.[userId];
      if (receipt === undefined) {
        continue;
      }
      const threadId = receipt?.thread_id;
      if (typeof threadId !== "string") {
        return "all";
      }
      if (threadId !== MAIN_ROOM_TIMELINE) {
        threadIds.add(threadId);
      }
    }
  }
  return [...threadIds];
};

const isDirectThreadReply = (event: MatrixEvent, threadId: string): boolean =>
  isMessageEvent(event) &&
  event.getId() !== threadId &&
  event.getRelation()?.rel_type === RelationType.Thread;

/** A thread reply shown as a bubble of its thread (no root, edit or reaction). */
export const isThreadReplyMessage = (event: MatrixEvent): boolean =>
  Boolean(event.threadRootId) &&
  !event.isThreadRoot &&
  isDirectThreadReply(event, event.threadRootId!);

/**
 * A thread's timelines, oldest first, up to `live`. After a sync with a gap the
 * SDK starts a new live timeline; paging it back links it to the timeline that
 * holds the replies loaded before, and drops its token. Element's
 * `TimelineWindow` reads on across that link, and so does the Hub.
 */
export const linkedTimelines = (live: EventTimeline): EventTimeline[] => {
  const timelines = [live];
  for (
    let older = live.getNeighbouringTimeline(Direction.Backward);
    older && !timelines.includes(older);
    older = older.getNeighbouringTimeline(Direction.Backward)
  ) {
    timelines.unshift(older);
  }
  return timelines;
};

/**
 * Whether the timelines linked to `live` reach back to the thread's root. The
 * SDK puts the root at the start once paging back finds no older reply. A
 * missing token tells less: it is also missing before the SDK's first load of
 * the thread, after that load failed (never retried), and once a timeline is
 * linked to an older one.
 */
export const reachesThreadRoot = (
  live: EventTimeline,
  rootId: string,
): boolean =>
  linkedTimelines(live)[0]
    .getEvents()
    .some((event) => event.getId() === rootId);

/** Every event the thread has loaded, across its linked timelines. */
export const threadTimelineEvents = (thread: Thread): MatrixEvent[] =>
  linkedTimelines(thread.liveTimeline).flatMap((timeline) =>
    timeline.getEvents(),
  );

/** The oldest timeline the thread has loaded: older replies page into it. */
export const oldestThreadTimeline = (thread: Thread): EventTimeline =>
  linkedTimelines(thread.liveTimeline)[0];

const threadsWithLostRoot = new WeakSet<Thread>();

/**
 * Records that the homeserver no longer holds the thread's root, such as after
 * a purge of old messages. It then answers 404 for the replies too: those
 * already received are all there is to show.
 */
export const markThreadRootLost = (thread: Thread): void => {
  threadsWithLostRoot.add(thread);
};

/**
 * Older replies can still load: the thread's timelines do not reach back to
 * its root, and the oldest one can page. Without a token only the live one
 * can: the server then starts from the latest reply, which the SDK holds
 * there, and puts the older ones before it. An older timeline would try to
 * link to the newer ones it already follows. Element stops there too.
 */
export const hasOlderThreadReplies = (thread: Thread): boolean => {
  if (
    threadsWithLostRoot.has(thread) ||
    reachesThreadRoot(thread.liveTimeline, thread.id)
  ) {
    return false;
  }
  const oldest = oldestThreadTimeline(thread);
  return (
    oldest === thread.liveTimeline ||
    oldest.getPaginationToken(Direction.Backward) !== null
  );
};

/** Direct `m.thread` text replies, excluding roots, edits and annotations. */
const threadReplyEvents = (thread: Thread): MatrixEvent[] =>
  threadTimelineEvents(thread).filter((event) =>
    isDirectThreadReply(event, thread.id),
  );

type ThreadReplyCounter = {
  count: number;
  observedEventKeys: Set<string>;
  redactedEventIds: Set<string>;
};

/**
 * The root's server aggregation can lag: during sync the SDK can briefly
 * re-process an older root summary after already delivering a new reply. Keep
 * the confirmed count monotonic for the lifetime of that SDK Thread object,
 * and remember live event keys so `Thread.newReply` followed by `Thread.new`
 * cannot count or emit the same reply twice.
 */
const threadReplyCounters = new WeakMap<Thread, ThreadReplyCounter>();

export const threadReplyEventKey = (event: MatrixEvent): string | undefined => {
  const transactionId = event.getTxnId() ?? event.getUnsigned()?.transaction_id;
  if (transactionId) {
    return `txn:${transactionId}`;
  }
  const eventId = event.getId();
  return eventId ? `event:${eventId}` : undefined;
};

/**
 * The smaller of `Thread.length` and the root's server aggregation, which each
 * err one way. The SDK adds one for every reply it appends forward, including
 * one the aggregation already counts when it replays the events it buffered
 * while the thread loaded. The aggregation still counts a reply deleted since
 * it loaded, which the SDK subtracts. The monotonic counter would keep either
 * overcount. Live replies are counted by `observeThreadReply`, own ones by the
 * send result.
 */
const sdkReplyCount = (thread: Thread): number => {
  const aggregated = thread.rootEvent?.getServerAggregatedRelation<{
    count?: number;
  }>(RelationType.Thread)?.count;
  return aggregated === undefined
    ? thread.length
    : Math.min(thread.length, aggregated);
};

const threadReplySnapshot = (thread: Thread): number =>
  Math.max(sdkReplyCount(thread), threadReplyEvents(thread).length);

/**
 * A loaded thread whose timelines reach back to its root holds every reply, so
 * they are counted exactly, deleted ones excluded. That count can go down: a
 * root restored from the sync cache after a reload may still count a reply
 * deleted since.
 */
const exactThreadReplyCount = (thread: Thread): number | undefined =>
  thread.initialEventsFetched &&
  reachesThreadRoot(thread.liveTimeline, thread.id)
    ? threadReplyEvents(thread).length
    : undefined;

export const getThreadReplyCounter = (thread: Thread): ThreadReplyCounter => {
  const snapshot = threadReplySnapshot(thread);
  const exact = exactThreadReplyCount(thread);
  const existing = threadReplyCounters.get(thread);
  if (existing) {
    existing.count = exact ?? Math.max(existing.count, snapshot);
    return existing;
  }
  const counter: ThreadReplyCounter = {
    count: exact ?? snapshot,
    redactedEventIds: new Set(),
    observedEventKeys: new Set(
      [
        ...threadReplyEvents(thread),
        ...(thread.replyToEvent ? [thread.replyToEvent] : []),
      ]
        .map(threadReplyEventKey)
        .filter((key): key is string => Boolean(key)),
    ),
  };
  threadReplyCounters.set(thread, counter);
  return counter;
};

/**
 * The SDK aggregate can lag behind during `ThreadEvent.NewReply`. Loaded events
 * cover the current window; the monotonic counter also protects older replies
 * which are outside that window from a stale aggregate rollback.
 */
export const threadReplyCount = (thread: Thread): number =>
  getThreadReplyCounter(thread).count;

/** Records one newly-delivered direct reply and returns false for duplicates. */
export const observeThreadReply = (
  thread: Thread,
  event: MatrixEvent,
  liveEvent: boolean,
): boolean => {
  if (!isDirectThreadReply(event, thread.id)) {
    return false;
  }
  const eventKey = threadReplyEventKey(event);
  if (!eventKey) {
    return false;
  }
  const existing = threadReplyCounters.get(thread);
  if (!existing) {
    // A brand-new Thread already contains its first reply. Seed from that
    // snapshot; existing threads are seeded when listeners are attached.
    getThreadReplyCounter(thread).observedEventKeys.add(eventKey);
    return true;
  }
  if (existing.observedEventKeys.has(eventKey)) {
    return false;
  }
  const previousCount = existing.count;
  const snapshot = threadReplySnapshot(thread);
  existing.observedEventKeys.add(eventKey);
  existing.count = Math.max(
    previousCount,
    snapshot,
    liveEvent && snapshot <= previousCount ? previousCount + 1 : snapshot,
  );
  return true;
};

/**
 * Drops one confirmed reply before the SDK strips its `m.thread` relation.
 * The custom counter is normally monotonic to survive stale root aggregates,
 * so redaction is the one explicit operation allowed to decrement it.
 */
export const forgetThreadReply = (
  thread: Thread,
  event: MatrixEvent,
): boolean => {
  if (!isDirectThreadReply(event, thread.id)) {
    return false;
  }
  const eventKey = threadReplyEventKey(event);
  const eventId = event.getId();
  const counter = getThreadReplyCounter(thread);
  if (!eventId || counter.redactedEventIds.has(eventId)) {
    return false;
  }
  // Own replies are counted by the send result while their echoes are skipped,
  // so they need not be in observedEventKeys. Deduplicate redactions separately.
  counter.redactedEventIds.add(eventId);
  if (eventKey) {
    counter.observedEventKeys.delete(eventKey);
  }
  counter.count = Math.max(0, counter.count - 1);
  return true;
};

export const rememberThreadReplyCount = (
  thread: Thread,
  count: number,
): void => {
  const counter = getThreadReplyCounter(thread);
  counter.count = Math.max(counter.count, count);
};

export const sortedThreadReplyEvents = (thread: Thread): MatrixEvent[] =>
  [...threadReplyEvents(thread)].sort(
    (left, right) => left.getTs() - right.getTs(),
  );

/** The user wrote the thread's root or a reply, or the chat has two members. */
const isThreadOfUser = (
  room: Room,
  thread: Thread,
  selfUserId: string,
): boolean =>
  room.getJoinedMemberCount() === 2 ||
  thread.hasCurrentUserParticipated ||
  thread.rootEvent?.getSender() === selfUserId;

/**
 * Whether the user follows a thread. The server's `hasCurrentUserParticipated`
 * is only as recent as the root the client read, hence the replies loaded since.
 * A reaction is not a reply: it never makes the user follow a thread.
 */
export const isFollowedThread = (
  room: Room,
  thread: Thread,
  selfUserId: string | undefined,
): boolean =>
  Boolean(selfUserId) &&
  (isThreadOfUser(room, thread, selfUserId!) ||
    threadTimelineEvents(thread).some(
      (event) =>
        event.getSender() === selfUserId &&
        isDirectThreadReply(event, thread.id),
    ));

/**
 * Loaded unread replies of a thread, followed or not: following a thread only
 * decides what notifies. Matrix notification counts remain the authority when
 * the list has not loaded every reply yet.
 *
 * Asks the room, not the thread, as Element's `doesTimelineHaveUnreadMessages`:
 * `Thread.hasUserReadEvent` takes every reply as read until the user's first
 * threaded receipt in the room. Reads from the newest reply back: a receipt, or
 * a reply we sent, covers every older reply too.
 */
const threadUnreadReplyEvents = (
  room: Room,
  thread: Thread,
  selfUserId: string | undefined,
): MatrixEvent[] => {
  if (!selfUserId) {
    return [];
  }
  const replies = sortedThreadReplyEvents(thread);
  const unread: MatrixEvent[] = [];
  for (let index = replies.length - 1; index >= 0; index--) {
    const event = replies[index];
    const eventId = event.getId();
    if (
      event.getSender() === selfUserId ||
      (eventId && room.hasUserReadEvent(selfUserId, eventId))
    ) {
      break;
    }
    if (eventId) {
      unread.unshift(event);
    }
  }
  return unread;
};

const computeThreadUnread = (
  room: Room,
  thread: Thread,
  selfUserId: string | undefined,
): Pick<ChatThreadSummary, "unreadCount" | "mentionCount"> => {
  if (isMutedRoom(room)) {
    return { unreadCount: 0 };
  }
  const mentionCount = room.getThreadUnreadNotificationCount(
    thread.id,
    NotificationCountType.Highlight,
  );
  return {
    unreadCount: Math.max(
      room.getThreadUnreadNotificationCount(
        thread.id,
        NotificationCountType.Total,
      ),
      threadUnreadReplyEvents(room, thread, selfUserId).length,
      mentionCount,
    ),
    ...(mentionCount > 0 ? { mentionCount } : {}),
  };
};

/**
 * Whether the latest reply from someone else came after the visit and is unread,
 * followed thread or not. Asks the room, not the thread: `Thread.hasUserReadEvent`
 * takes every reply as read until the user's first threaded receipt in the room,
 * and without a notification count nothing else would tell of a new reply.
 */
const hasUnseenThreadReply = (
  room: Room,
  thread: Thread,
  selfUserId: string | undefined,
  seenUntil: number | null,
): boolean => {
  const reply = threadTimelineEvents(thread).findLast(
    (event) =>
      event.getSender() !== selfUserId && isDirectThreadReply(event, thread.id),
  );
  const replyId = reply?.getId();
  return (
    Boolean(selfUserId && replyId) &&
    (seenUntil === null || reply!.getTs() > seenUntil) &&
    !room.hasUserReadEvent(selfUserId!, replyId!)
  );
};

/**
 * Whether nothing in a thread can still notify: it has loaded its latest
 * replies and the latest one from someone else is known and read.
 */
export const isThreadFullyRead = (
  thread: Thread,
  selfUserId: string,
): boolean => {
  if (!thread.initialEventsFetched) {
    return false;
  }
  const latestId = sortedThreadReplyEvents(thread)
    .findLast((event) => event.getSender() !== selfUserId)
    ?.getId();
  return (
    latestId !== undefined && thread.hasUserReadEvent(selfUserId, latestId)
  );
};

/** Zeroes the SDK's thread notification counts; returns the threads cleared. */
export const clearThreadNotificationCounts = (
  room: Room,
  threads: Thread[],
): Thread[] => {
  const notified = threads.filter(
    (thread) =>
      room.getThreadUnreadNotificationCount(
        thread.id,
        NotificationCountType.Total,
      ) > 0 ||
      room.getThreadUnreadNotificationCount(
        thread.id,
        NotificationCountType.Highlight,
      ) > 0,
  );
  for (const thread of notified) {
    room.setThreadUnreadNotificationCount(
      thread.id,
      NotificationCountType.Highlight,
      0,
    );
    room.setThreadUnreadNotificationCount(
      thread.id,
      NotificationCountType.Total,
      0,
    );
  }
  return notified;
};

/** Notifications of the room's threads, whether the SDK loaded them or not. */
const threadNotificationCount = (
  room: Room,
  type: NotificationCountType,
): number =>
  room.getUnreadNotificationCount(type) -
  room.getRoomUnreadNotificationCount(type);

/** The room's threads as they are now, to record a visit. */
export const currentRoomVisit = (
  room: Room,
  previous: RoomVisit | null,
): RoomVisit => ({
  threadTs: room.getThreads().reduce<number | null>((latest, thread) => {
    const ts = thread.replyToEvent?.getTs();
    return ts !== undefined && (latest === null || ts > latest) ? ts : latest;
  }, previous?.threadTs ?? null),
  threadNotifications: threadNotificationCount(
    room,
    NotificationCountType.Total,
  ),
});

/**
 * Specific to the Hub, as Element keeps threads out of a room's unread state
 * and shows them in its threads activity centre: threads count here too, but
 * only the replies that notify, and only for what came after the person's last
 * visit. At All messages that is every reply; at Mentions & following, the
 * mentions (through the notification counts) and the replies in followed
 * threads. Their unread replies stay unread in the threads themselves, followed
 * or not. A mention stands until it is read where it was written, a visit does
 * not clear it. A muted room is only ever unread when the person marked it so.
 */
export const roomUnread = (
  room: Room,
  selfUserId: string | undefined,
  visit: RoomVisit | null,
): ChatUnread => {
  const markedUnread = isMarkedUnreadRoom(room);
  if (isMutedRoom(room)) {
    return { unread: markedUnread, highlight: false, markedUnread };
  }
  const seenUntil = visit?.threadTs ?? null;
  const everyReplyNotifies =
    roomEffectiveNotificationLevel(room) !== "mentions_and_following";
  return {
    unread:
      markedUnread ||
      computeRoomUnread(room, selfUserId) ||
      threadNotificationCount(room, NotificationCountType.Total) >
        (visit?.threadNotifications ?? 0) ||
      room
        .getThreads()
        .some(
          (thread) =>
            (everyReplyNotifies ||
              isFollowedThread(room, thread, selfUserId)) &&
            hasUnseenThreadReply(room, thread, selfUserId, seenUntil),
        ),
    highlight:
      room.getUnreadNotificationCount(NotificationCountType.Highlight) > 0,
    markedUnread,
  };
};

export const authorForSender = (
  room: Room,
  userId: string,
  selfUserId: string | undefined,
  /** Profile an event carries, for a member the room has not loaded. */
  eventSender?: RoomMember | null,
): ChatMessageAuthor => {
  const member = room.getMember(userId) ?? eventSender;
  const name = withoutOrganization(member?.name ?? userId);
  return {
    id: toAuthorId(userId, selfUserId),
    name,
    initials: initialsFor(name),
    color: hashAvatarColor(userId),
    avatarUrl: mxcUrl(member?.getMxcAvatarUrl()),
  };
};

const addReactionRelations = (
  containers: ReactionRelations[],
  seen: Set<ReactionRelations>,
  relations: ReactionRelations | undefined,
): void => {
  if (relations && !seen.has(relations)) {
    seen.add(relations);
    containers.push(relations);
  }
};

/** Known `m.annotation` relation containers for a message or thread reply. */
const reactionRelationContainersFor = (
  room: Room,
  eventId: string,
  threadId?: string,
): ReactionRelations[] => {
  const containers: ReactionRelations[] = [];
  const seen = new Set<ReactionRelations>();
  addReactionRelations(
    containers,
    seen,
    room.relations.getChildEventsForEvent(
      eventId,
      RelationType.Annotation,
      EventType.Reaction,
    ),
  );

  const target = room.findEventById(eventId);
  const threadIds = new Set(
    [threadId, target?.threadRootId, room.getThread(eventId)?.id].filter(
      (id): id is string => Boolean(id),
    ),
  );
  for (const id of threadIds) {
    addReactionRelations(
      containers,
      seen,
      room
        .getThread(id)
        ?.timelineSet.relations.getChildEventsForEvent(
          eventId,
          RelationType.Annotation,
          EventType.Reaction,
        ),
    );
  }
  return containers;
};

/**
 * Maps Matrix annotations to the driver-neutral reaction shape. A sender is
 * counted at most once for a given emoji and variation-selector spellings are
 * collapsed onto the same chip, matching the UI's emoji identity rules.
 */
const aggregateReactions = (
  room: Room,
  eventId: string,
  selfUserId: string | undefined,
  threadId?: string,
): ChatReaction[] =>
  aggregateReactionEvents(
    reactionRelationContainersFor(room, eventId, threadId).flatMap(
      (relations) => relations.getRelations(),
    ),
    room,
    selfUserId,
  );

/**
 * A user who reacted, named as Element names them: by their member name in the
 * room, which tells apart members sharing a display name, else by their id.
 * Like a message author, a reaction carries its sender's profile even before
 * the room's members are loaded.
 */
export const reactionSenderFor = (
  room: Room | null,
  userId: string,
  selfUserId: string | undefined,
  reaction?: MatrixEvent,
): ChatReactionSender => ({
  id: toAuthorId(userId, selfUserId),
  name: withoutOrganization(
    (room?.getMember(userId) ?? reaction?.sender)?.name ?? userId,
  ),
});

/**
 * Aggregates a concrete set of annotation events by emoji and sender. Emojis
 * come in order of first appearance, whatever the order of `events` (the SDK
 * keeps arrival order, the homeserver answers newest first), so a count
 * change never moves a chip. Senders likewise come in the order they reacted.
 */
const aggregateReactionEvents = (
  events: MatrixEvent[],
  room: Room | null,
  selfUserId: string | undefined,
): ChatReaction[] => {
  const grouped = new Map<
    string,
    {
      emoji: string;
      /** Each sender's first reaction with this emoji. */
      senders: Map<string, MatrixEvent>;
      reactedByMe: boolean;
      firstAt: number;
    }
  >();
  for (const event of events) {
    if (event.isRedacted()) {
      continue;
    }
    const emoji = event.getRelation()?.key;
    const sender = event.getSender();
    if (!emoji || !sender) {
      continue;
    }
    const key = emojiToCodepoints(emoji);
    const sentAt = event.getTs();
    const group = grouped.get(key) ?? {
      emoji,
      senders: new Map<string, MatrixEvent>(),
      reactedByMe: false,
      firstAt: sentAt,
    };
    if (sentAt < group.firstAt) {
      group.emoji = emoji;
      group.firstAt = sentAt;
    }
    const first = group.senders.get(sender);
    if (!first || sentAt < first.getTs()) {
      group.senders.set(sender, event);
    }
    group.reactedByMe ||= sender === selfUserId;
    grouped.set(key, group);
  }

  return [...grouped.values()]
    .sort((a, b) => a.firstAt - b.firstAt)
    .map(({ emoji, senders, reactedByMe }) => ({
      emoji,
      count: senders.size,
      reactedByMe,
      senders: [...senders]
        .sort(([, a], [, b]) => a.getTs() - b.getTs())
        .map(([sender, reaction]) =>
          reactionSenderFor(room, sender, selfUserId, reaction),
        ),
    }));
};

export type ReactionSnapshot = {
  events: MatrixEvent[];
  reactions: ChatReaction[];
};

/**
 * Reads the homeserver's active annotations instead of trusting the SDK's
 * relation container, which can temporarily retain a sent-then-redacted local
 * echo across IndexedDB reloads. Pages are followed so counts stay exact.
 *
 * Some clients encrypt their reactions: the request is not filtered on
 * `m.reaction`, which would leave them out, and encrypted annotations count
 * once decrypted, as in the SDK's relation container.
 */
export const fetchReactionSnapshot = async (
  mx: MatrixClient,
  roomId: string,
  eventId: string,
  selfUserId: string | undefined,
): Promise<ReactionSnapshot> => {
  const events: MatrixEvent[] = [];
  let from: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const result = await mx.relations(
      roomId,
      eventId,
      RelationType.Annotation,
      null,
      {
        dir: Direction.Backward,
        limit: 100,
        ...(from ? { from } : {}),
      },
    );
    await Promise.all(
      result.events
        .filter((event) => event.isEncrypted())
        .map((event) => mx.decryptEventIfNeeded(event).catch(() => {})),
    );
    events.push(
      ...result.events.filter(
        (event) => event.getType() === EventType.Reaction,
      ),
    );
    if (!result.nextBatch) {
      return {
        events,
        reactions: aggregateReactionEvents(
          events,
          mx.getRoom(roomId),
          selfUserId,
        ),
      };
    }
    from = result.nextBatch;
  }
  throw new Error(
    `MatrixDriver: reactions for event "${eventId}" exceed the pagination safety limit.`,
  );
};

/** Whether Matrix reports or caches reactions to check with the homeserver. */
export const needsReactionSnapshot = (
  event: MatrixEvent,
  message: ChatMessage,
): boolean =>
  message.reactions.length > 0 ||
  Boolean(event.getServerAggregatedRelation(RelationType.Annotation));

/** Current user's active annotations for one emoji. */
export const ownReactionEvents = (
  events: MatrixEvent[],
  emoji: string,
  selfUserId: string,
): MatrixEvent[] => {
  const key = emojiToCodepoints(emoji);
  return events.filter(
    (event) =>
      !event.isRedacted() &&
      event.getSender() === selfUserId &&
      emojiToCodepoints(event.getRelation()?.key ?? "") === key,
  );
};

/** Cache patches for a reaction target on the main timeline and/or a thread. */
export const reactionUpdateEventsForTarget = (
  room: Room,
  targetId: string,
  reactions: ChatReaction[],
  threadIdHint?: string,
): ChatEvent[] => {
  const target = room.findEventById(targetId);
  const rootedThreadId =
    room.getThread(targetId)?.id ??
    (target?.isThreadRoot ? targetId : undefined);
  // The hint only stands in for a target that is not loaded.
  const targetThreadId = target
    ? threadReplyRootId(target, room)
    : threadIdHint;
  const containingThreadId = rootedThreadId ? undefined : targetThreadId;
  const threadId = rootedThreadId ?? containingThreadId;
  const events: ChatEvent[] = [];

  // A thread root also lives on the main timeline; replies live only in detail.
  if (!containingThreadId) {
    events.push({
      type: "reaction:updated",
      chatId: room.roomId,
      messageId: targetId,
      reactions,
    });
  }
  if (threadId) {
    events.push({
      type: "reaction:updated",
      chatId: room.roomId,
      messageId: targetId,
      reactions,
      threadId,
    });
  }
  return events;
};

/** Fine-grained cache patches for a live `m.reaction` annotation. */
const reactionEventToChatEvent = (
  event: MatrixEvent,
  room: Room,
  selfUserId: string | undefined,
): ChatEvent[] => {
  const relation = event.getRelation();
  if (relation?.rel_type !== RelationType.Annotation || !relation.event_id) {
    return [];
  }
  return reactionUpdateEventsForTarget(
    room,
    relation.event_id,
    aggregateReactions(room, relation.event_id, selfUserId, event.threadRootId),
    threadReplyRootId(event, room),
  );
};

type FormattedContent = { format?: unknown; formatted_body?: unknown };

/** The HTML body of a message content, when it declares the Matrix format. */
const formattedBodyOf = (
  content: FormattedContent | undefined,
): string | undefined =>
  content?.format === "org.matrix.custom.html" &&
  typeof content.formatted_body === "string" &&
  content.formatted_body
    ? content.formatted_body
    : undefined;

/**
 * The message an event replies to, as Element's `shouldDisplayReply`: none
 * once deleted, nor for the reply a thread message carries for clients
 * without threads (`is_falling_back`).
 */
const replyToIdOf = (event: MatrixEvent): string | undefined => {
  if (event.isRedacted() || event.getRelation()?.is_falling_back) {
    return undefined;
  }
  return event.replyEventId;
};

/**
 * Drops the quote older clients put at the start of a reply's plain body
 * (`> <@user> …` lines then a blank line), as Element's `stripPlainReply`.
 */
const stripPlainReply = (body: string): string => {
  const lines = body.split("\n");
  while (lines.length && lines[0].startsWith("> ")) {
    lines.shift();
  }
  if (lines[0] === "") {
    lines.shift();
  }
  return lines.join("\n");
};

/** Whether an encrypted event is still unreadable (pending or key missing). */
export const isUndecryptedEvent = (event: MatrixEvent): boolean =>
  event.isEncrypted() &&
  (event.isDecryptionFailure() ||
    event.isBeingDecrypted() ||
    event.getType() === EventType.RoomMessageEncrypted);

export const matrixEventToChatMessage = (
  event: MatrixEvent,
  room: Room,
  selfUserId: string | undefined,
): ChatMessage => {
  const isDeleted = event.isRedacted();
  const content = event.getContent<
    { body?: string; msgtype?: string } & FormattedContent
  >();
  const replyToId = replyToIdOf(event);
  // Only the original body carries the quote: an edit's new content has none.
  const body =
    replyToId && typeof content.body === "string" && !event.replacingEvent()
      ? stripPlainReply(content.body)
      : content.body;
  // Keep the encrypted event's id and position while its key is missing. A
  // later decryption event can replace this placeholder without adding a row.
  // The SDK also attaches edits before decrypting them (server-bundled edit,
  // missing key) and `getContent()` stays `{}` meanwhile: the edit's state
  // then decides, instead of a blank edited bubble.
  const undecrypted =
    [event, event.replacingEvent()].find(
      (candidate) => candidate && isUndecryptedEvent(candidate),
    ) ?? null;
  const unavailable = undecrypted !== null;
  const media =
    isDeleted || unavailable ? null : parseMatrixAttachment(content);
  const unsupportedMedia =
    !unavailable &&
    !media &&
    content.msgtype !== undefined &&
    !["m.text", "m.notice", "m.emote"].includes(content.msgtype);
  let availability: ChatMessage["availability"] = "clear";
  let visibleContent = typeof body === "string" ? body : "";
  if (media) {
    visibleContent = media.caption;
  } else if (undecrypted) {
    // A failed event keeps its failure while the SDK retries it with a key
    // that just arrived: it is being decrypted again.
    if (undecrypted.isDecryptionFailure() && !undecrypted.isBeingDecrypted()) {
      availability = failureAvailability(undecrypted.decryptionFailureReason);
      visibleContent = encryptedFailureText(undecrypted);
    } else {
      availability = "encrypted-pending";
      visibleContent = i18n.t("Encrypted message awaiting decryption…");
    }
  } else if (unsupportedMedia) {
    availability = "unsupported-media";
    visibleContent = i18n.t("Unsupported attachment: {{name}}", {
      name: typeof body === "string" ? body : content.msgtype,
    });
  }
  // On a file, the formatted body is the formatted caption.
  const htmlContent =
    !isDeleted && availability === "clear" && (!media || media.caption)
      ? formattedBodyOf(content)
      : undefined;
  const eventId = event.getId() ?? "";
  const canEdit = Boolean(
    !isDeleted &&
    selfUserId &&
    event.getSender() === selfUserId &&
    content.msgtype === "m.text",
  );
  // Only one's own messages, even with the power level to remove the others'
  // (in a direct conversation, both members have it): the Hub offers no
  // moderation.
  const canDelete = Boolean(
    !isDeleted &&
    selfUserId &&
    event.getSender() === selfUserId &&
    room.currentState.maySendRedactionForEvent(event, selfUserId),
  );
  const transactionId = event.getUnsigned().transaction_id;
  const message: ChatMessage = {
    id: eventId,
    availability,
    authorId: toAuthorId(event.getSender(), selfUserId),
    content: !isDeleted ? visibleContent : "",
    ...(htmlContent ? { htmlContent } : {}),
    ...(media ? { attachment: media.attachment } : {}),
    timestamp: new Date(event.getTs()).toISOString(),
    reactions: isDeleted
      ? []
      : aggregateReactions(room, eventId, selfUserId, event.threadRootId),
    isDeleted,
    isEdited: !isDeleted && Boolean(event.replacingEventId()),
    canEdit,
    canDelete,
    ...(replyToId ? { replyToId } : {}),
    ...(transactionId ? { transactionId } : {}),
  };
  const thread = room.getThread(eventId);
  if (thread) {
    message.thread = {
      id: thread.id,
      replyCount: threadReplyCount(thread),
      ...computeThreadUnread(room, thread, selfUserId),
    };
  }
  return message;
};

/** Failures that a key received later, from the key backup, can still fix. */
const MISSING_KEY_FAILURES: ReadonlySet<DecryptionFailureCode> = new Set([
  DecryptionFailureCode.MEGOLM_UNKNOWN_INBOUND_SESSION_ID,
  DecryptionFailureCode.OLM_UNKNOWN_MESSAGE_INDEX,
  DecryptionFailureCode.MEGOLM_KEY_WITHHELD,
  DecryptionFailureCode.MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE,
  DecryptionFailureCode.HISTORICAL_MESSAGE_BACKUP_UNCONFIGURED,
  DecryptionFailureCode.HISTORICAL_MESSAGE_WORKING_BACKUP,
]);

const failureAvailability = (
  reason: DecryptionFailureCode | null,
): ChatMessage["availability"] => {
  if (reason === DecryptionFailureCode.UNKNOWN_ERROR) return "encrypted-error";
  if (reason && MISSING_KEY_FAILURES.has(reason)) {
    return "encrypted-missing-key";
  }
  return "encrypted-unavailable";
};

const encryptedFailureText = (event: MatrixEvent): string => {
  switch (event.decryptionFailureReason) {
    case DecryptionFailureCode.MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE:
      return i18n.t(
        "Encrypted message unavailable: the sender is waiting for this device to be verified.",
      );
    case DecryptionFailureCode.MEGOLM_KEY_WITHHELD:
      return i18n.t(
        "Encrypted message unavailable: the sender has not shared its key.",
      );
    case DecryptionFailureCode.SENDER_IDENTITY_PREVIOUSLY_VERIFIED:
      return i18n.t(
        "Message not decrypted: the sender’s encryption identity has changed.",
      );
    case DecryptionFailureCode.UNSIGNED_SENDER_DEVICE:
    case DecryptionFailureCode.UNKNOWN_SENDER_DEVICE:
      return i18n.t(
        "Message not decrypted: the sender’s device is not recognized.",
      );
    case DecryptionFailureCode.UNKNOWN_ERROR:
      return i18n.t(
        "This message could not be decrypted. Stored keys have not been deleted.",
      );
    default:
      return i18n.t(
        "Encrypted message unavailable. Its key has not been recovered yet.",
      );
  }
};

export const threadToChatThread = (
  room: Room,
  thread: Thread,
  selfUserId: string | undefined,
): ChatThread => {
  const lastReply = thread.replyToEvent ?? thread.rootEvent;
  const sender = lastReply?.getSender() ?? "";
  const lastReplyMessage = lastReply
    ? matrixEventToChatMessage(lastReply, room, selfUserId)
    : undefined;
  const body =
    lastReplyMessage?.content || lastReplyMessage?.attachment?.name || "";
  const lastReplyDeleted = lastReply?.isRedacted() ?? false;
  return {
    id: thread.id,
    rootMessageId: thread.id,
    author: authorForSender(room, sender, selfUserId),
    lastReplyAt: new Date(lastReply?.getTs() ?? 0).toISOString(),
    lastReplyPreview: !lastReplyDeleted && typeof body === "string" ? body : "",
    lastReplyDeleted,
    replyCount: threadReplyCount(thread),
    ...computeThreadUnread(room, thread, selfUserId),
  };
};

export const threadToChatThreadDetail = (
  room: Room,
  thread: Thread,
  selfUserId: string | undefined,
): ChatThreadDetail => {
  const replies = sortedThreadReplyEvents(thread);
  const events = thread.rootEvent ? [thread.rootEvent, ...replies] : replies;
  const unreadReplyIds = new Set(
    threadUnreadReplyEvents(room, thread, selfUserId)
      .map((event) => event.getId())
      .filter((eventId): eventId is string => Boolean(eventId)),
  );
  const firstUnreadReply = replies.findIndex((event) =>
    unreadReplyIds.has(event.getId() ?? ""),
  );
  return {
    id: thread.id,
    rootMessageId: thread.id,
    messages: events.map((event) =>
      matrixEventToChatMessage(event, room, selfUserId),
    ),
    authors: buildAuthors(room, events, selfUserId),
    firstUnreadIndex:
      firstUnreadReply < 0
        ? null
        : firstUnreadReply + (thread.rootEvent ? 1 : 0),
    hasOlderReplies: hasOlderThreadReplies(thread),
  };
};

/**
 * One `ChatMessageAuthor` per distinct *other* sender across the given events.
 * The current user is omitted: their messages render as "sent" bubbles, which
 * never look an author up (see `ChatVirtualList`).
 */
export const buildAuthors = (
  room: Room,
  events: MatrixEvent[],
  selfUserId: string | undefined,
): ChatMessageAuthor[] => {
  const senderIds = [
    ...new Set(
      events
        .map((event) => event.getSender())
        .filter((id): id is string => Boolean(id) && id !== selfUserId),
    ),
  ];
  return senderIds.map((id) => {
    // Like Element's `mxEvent.sender`, an event carries its sender's profile
    // even before the room's members are loaded.
    const member =
      room.getMember(id) ??
      events.findLast((event) => event.getSender() === id)?.sender;
    const name = withoutOrganization(member?.name ?? id);
    return {
      id,
      name,
      initials: initialsFor(name),
      color: hashAvatarColor(id),
      avatarUrl: mxcUrl(member?.getMxcAvatarUrl()),
    };
  });
};

/**
 * A stable `ChatMessage` for a just-sent event, folded onto the `"me"` sentinel
 * with the REAL server event id so the composer hook can swap its optimistic
 * bubble for a `/sync`-consistent message. Kept a pure function so the send
 * mapping is unit-testable without a live server.
 */
export const sendResponseToChatMessage = (
  eventId: string,
  { content, htmlContent }: ChatComposedMessage,
  attachment?: ChatAttachment,
): ChatMessage => ({
  id: eventId,
  authorId: SELF_AUTHOR_ID,
  content,
  ...(htmlContent ? { htmlContent } : {}),
  ...(attachment ? { attachment } : {}),
  timestamp: new Date().toISOString(),
  reactions: [],
  isDeleted: false,
  isEdited: false,
  // Only text bodies can be replaced in place.
  canEdit: !attachment,
  canDelete: true,
});

/**
 * True when `event` is the echo of something THIS page sent — its local echo,
 * which keeps its `txnId` once sent, or the copy the homeserver returned while
 * the SDK still knows that local echo. Those are reconciled by the composer
 * hook's optimistic→replace flow, so the sync bridge must not re-broadcast them
 * (that would duplicate the bubble).
 *
 * Deliberately NARROWER than "sent by the current user", or even by this device:
 * a message from Element, or one sent before a reload, is delivered live like
 * any other incoming one. The latter still has its `transaction_id`, but no row
 * shows it when the page opened from a cache older than the message.
 */
export const isOwnEcho = (event: MatrixEvent, room: Room): boolean => {
  const transactionId = event.getUnsigned()?.transaction_id;
  return (
    event.status !== null ||
    Boolean(event.getTxnId()) ||
    (transactionId !== undefined &&
      room.getEventForTxnId(transactionId) !== undefined)
  );
};

/**
 * Translates a single LIVE timeline event into the fine-grained `ChatEvent`s the
 * sync bridge should broadcast — an array, since "broadcast nothing" is a valid
 * outcome. Pure (no client, no driver state) so the mapping is unit-testable.
 *
 * A plain message becomes `message:new`, an edit becomes `message:updated`, and
 * a thread reply refreshes only the thread slices and its root summary.
 * Reactions become targeted cache patches; other non-text activity stays coarse
 * (`chat:changed`). This page's own message or redaction echo returns `[]`
 * because the optimistic flow already rendered it.
 */
export const timelineEventToChatEvent = (
  event: MatrixEvent,
  room: Room,
  selfUserId: string | undefined,
): ChatEvent[] => {
  // Pending/failed local messages do not satisfy isMessageEvent. Suppress their
  // echoes before the coarse fallback, which would otherwise refetch the chat.
  // A redaction's local echo enters the timeline before the SDK redacts its
  // target, so that refetch would briefly bring a removed reaction back.
  if (
    (event.getType() === EventType.RoomMessage ||
      event.getType() === EventType.RoomMessageEncrypted ||
      event.getType() === EventType.RoomRedaction) &&
    isOwnEcho(event, room)
  ) {
    return [];
  }
  if (event.getType() === EventType.Reaction) {
    return reactionEventToChatEvent(event, room, selfUserId);
  }

  const relation = event.getRelation();

  // An edit (`m.replace`) updates the original bubble in place. Handle it
  // before the generic message predicate because replacement events are not
  // standalone timeline bubbles.
  if (
    event.getType() === EventType.RoomMessage &&
    relation?.rel_type === RelationType.Replace &&
    relation.event_id
  ) {
    // Keep the ORIGINAL send time. `matrixEventToChatMessage` (history reads)
    // dates an edited message from its original event, so using the edit event's
    // ts here would make the bubble's time jump live, then revert on refetch.
    const original = room.findEventById(relation.event_id);
    const newContent = event.getContent<{
      "m.new_content"?: { body?: string; msgtype?: string } & FormattedContent;
    }>()["m.new_content"];
    const newBody = newContent?.body;
    // Matrix servers accept relation events from any joined member. The SDK's
    // Relations collection filters replacements to the original sender before
    // applying them; this direct live bridge must enforce the same rule instead
    // of briefly rendering somebody else's forged edit from the raw timeline.
    if (
      !original ||
      !isMessageEvent(original) ||
      original.isRedacted() ||
      original.getSender() !== event.getSender() ||
      typeof newBody !== "string"
    ) {
      return [];
    }
    // The SDK applies another edit: either a copy still encrypted, whose
    // decryption republishes the message (MatrixDriver.onReplaced), or a newer
    // one, such as when history or a key backup decrypts older edits last.
    // Mapping this one would show stale or placeholder text. Compare ids: the
    // copy bundled with the original is another object for the same event.
    const appliedEdit = original.replacingEvent();
    if (
      appliedEdit &&
      appliedEdit.getId() !== event.getId() &&
      (isUndecryptedEvent(appliedEdit) || appliedEdit.getTs() > event.getTs())
    ) {
      return [];
    }
    const originalMessage = matrixEventToChatMessage(
      original,
      room,
      selfUserId,
    );
    const threadId = messageThreadId(original, room);
    // A file edit only changes its caption; the attachment stays.
    const editedContent = originalMessage.attachment
      ? (parseMatrixAttachment(newContent ?? {})?.caption ?? "")
      : newBody;
    return [
      {
        type: "message:updated",
        chatId: room.roomId,
        ...(threadId ? { threadId } : {}),
        message: {
          ...originalMessage,
          id: relation.event_id,
          authorId: toAuthorId(original.getSender(), selfUserId),
          content: editedContent,
          // Set even when absent: the original's formatting must not survive.
          htmlContent: editedContent ? formattedBodyOf(newContent) : undefined,
          timestamp: new Date(original.getTs()).toISOString(),
          reactions: aggregateReactions(room, relation.event_id, selfUserId),
          isDeleted: false,
          isEdited: true,
          canEdit: originalMessage.canEdit,
          canDelete: originalMessage.canDelete,
        },
      },
      // The open thread is already patched: only its list entry changes.
      ...(threadId
        ? [
            {
              type: "threads:changed" as const,
              chatId: room.roomId,
              invalidateDetails: false,
            },
          ]
        : []),
    ];
  }

  // Non-text activity (redactions, membership, other state) stays coarse.
  if (!isMessageEvent(event)) {
    return [{ type: "chat:changed", chatId: room.roomId }];
  }

  // A thread reply never becomes a top-level bubble. It updates its own
  // thread, refreshes the thread list and replaces the root message so its
  // summary count/unread badge moves live.
  const threadId = threadReplyRootId(event, room);
  if (threadId) {
    const root =
      room.getThread(threadId)?.rootEvent ?? room.findEventById(threadId);
    return [
      {
        type: "thread:reply",
        chatId: room.roomId,
        threadId,
        message: matrixEventToChatMessage(event, room, selfUserId),
        authors: buildAuthors(room, [event], selfUserId),
      },
      {
        type: "threads:changed",
        chatId: room.roomId,
        invalidateDetails: false,
      },
      ...(root
        ? [
            {
              type: "message:updated" as const,
              chatId: room.roomId,
              message: matrixEventToChatMessage(root, room, selfUserId),
            },
          ]
        : []),
    ];
  }

  // A plain new message from anyone else (including the same user on another
  // device) appears live.
  return [
    {
      type: "message:new",
      chatId: room.roomId,
      message: matrixEventToChatMessage(event, room, selfUserId),
      authors: buildAuthors(room, [event], selfUserId),
    },
  ];
};
