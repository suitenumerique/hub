import {
  type AccessTokens,
  ClientEvent,
  ConditionKind,
  EventStatus,
  EventTimeline,
  type EventTimelineSet,
  EventType,
  type IRoomTimelineData,
  KnownMembership,
  MAIN_ROOM_TIMELINE,
  MatrixError,
  type MatrixClient,
  type MatrixEvent,
  MatrixEventEvent,
  MsgType,
  Preset,
  PushRuleActionName,
  PushRuleKind,
  ReceiptType,
  RelationType,
  type Room,
  RoomEvent,
  type RoomMember,
  RoomMemberEvent,
  RoomStateEvent,
  SyncState,
  type SyncStateData,
  type Thread,
  ThreadEvent,
  threadIdForReceipt,
  ThreepidMedium,
  TimelineWindow,
  TweakName,
} from "matrix-js-sdk/lib/matrix";
import { HttpApiEvent } from "matrix-js-sdk/lib/http-api";
import {
  type ReactionEventContent,
  type RoomMessageEventContent,
} from "matrix-js-sdk/lib/types";

import { isAnalyticsEnabled } from "@/features/analytics/analytics";
import { emojiToCodepoints } from "@/features/chat/fluentEmoji";
import { toggleReaction } from "@/features/chat/reactions";
import {
  searchDatabaseName,
  SearchStorage,
} from "@/features/chat/search/storage";
import type { ConversationSearchRequest } from "@/features/chat/search/types";
import {
  MATRIX_LOCAL_SETTINGS,
  type MatrixDriverSettings,
  parseMatrixDriverSettings,
  tchapHomeserverUrl,
} from "@/features/matrix/config";
import {
  closeMatrixClient,
  initClient,
  MatrixStorageContinuityError,
  type StorageFailure,
  startClient,
  waitForNetworkSync,
} from "@/features/matrix/initMatrix";
import {
  MatrixOwnershipError,
  MatrixSessionOwnership,
} from "@/features/matrix/sessionOwnership";
import { MatrixSecurity } from "@/features/matrix/MatrixSecurity";
import { securitySendError } from "@/features/matrix/securityErrors";
import {
  prepareRoomSecurity,
  roomSecurity,
} from "@/features/matrix/roomSecurity";
import {
  EMPTY_SECURITY,
  ChatSecuritySendError,
  type ChatSecurityCommand,
  type ChatSecuritySnapshot,
} from "../security";
import { MatrixUserInterface } from "@/features/matrix/types";
import {
  completeOidcLogin,
  getOIDCAuthUrl,
  getUserIdFromAccessToken,
  type OidcClient,
} from "@/features/matrix/utils/auth";
import {
  type DiscoveredHomeserver,
  discoverTchapHomeserver,
  normalizeTchapEmail,
  serverNameOfUserId,
  TchapDiscoveryError,
} from "@/features/matrix/utils/tchapDiscovery";
import {
  ChatAttachmentTooLargeError,
  ChatConnectionState,
  ChatEvent,
  ChatEventListener,
  ChatSignInError,
  ChatSignInOptions,
  ChatSignInResult,
  ChatTypingListener,
  ChatUserFilters,
  DeleteChatMessageParams,
  DownloadChatAttachmentParams,
  Driver,
  DriverReadOptions,
  GetChatAvatarParams,
  EditChatMessageParams,
  GetChatThreadParams,
  GetChatMessagesParams,
  GetQuotedChatMessageParams,
  MarkChatThreadReadParams,
  RemoveChatFromHistoryResult,
  SendChatMessageParams,
  SendChatTypingParams,
  SendChatThreadReplyParams,
  SetChatSectionParams,
  StartChatThreadParams,
  ToggleChatReactionParams,
  ToggleChatThreadReactionParams,
  UploadChatAttachmentParams,
} from "../Driver";
import { DEFAULT_CHAT_ORGANISATION } from "../chatSections";
import {
  AccountId,
  ChatAttachment,
  ChatComposedMessage,
  ChatEffectiveNotificationLevel,
  ChatLocalUser,
  ChatMainTimelineUnread,
  ChatMessage,
  ChatMember,
  ChatMembers,
  ChatMessagesPage,
  ChatOrganisation,
  ChatQuotedMessage,
  ChatSection,
  ChatThread,
  ChatThreadDetail,
  ChatThreadMutationResult,
  ChatTypingUser,
  ChatUnread,
  ChatUser,
  LocalChat,
  User,
} from "../types";
import {
  matrixCaptionContent,
  matrixEditContent,
  matrixTextContent,
} from "./matrixComposedContent";
import {
  authorForSender,
  buildAuthors,
  clearThreadNotificationCounts,
  computeRoomUnread,
  currentRoomVisit,
  fetchReactionSnapshot,
  forgetThreadReply,
  getThreadReplyCounter,
  hasOlderThreadReplies,
  isMainTimelineMessage,
  isMessageEvent,
  isOwnEcho,
  isThreadFullyRead,
  isThreadReplyMessage,
  markThreadRootLost,
  isUndecryptedEvent,
  matrixEventToChatMessage,
  messageThreadId,
  needsReactionSnapshot,
  observeThreadReply,
  oldestThreadTimeline,
  ownReactionEvents,
  reactionSenderFor,
  reactionUpdateEventsForTarget,
  receiptMentionsUser,
  receiptThreadIds,
  rememberThreadReplyCount,
  roomUnread,
  sendResponseToChatMessage,
  sortedThreadReplyEvents,
  threadReplyCount,
  threadReplyEventKey,
  threadReplyRootId,
  threadToChatThread,
  threadTimelineEvents,
  threadToChatThreadDetail,
  timelineEventToChatEvent,
} from "./matrixEventMapping";
import { MatrixDecryptionTracker } from "./matrixDecryptionTracker";
import {
  matrixDirectoryUserToChatUser,
  mxcUrl,
  splitDisplayName,
  withoutOrganization,
} from "./matrixIdentity";
import { subscribeToIncomingMatrixEvents } from "./matrixIncomingEvents";
import { isListActivity } from "./matrixLastActivity";
import {
  createEncryptedThumbnail,
  encryptAttachment,
  fetchAvatarThumbnail,
  fetchMedia,
  fetchServerThumbnail,
  isInlineImage,
  type MatrixAttachmentSource,
  matrixAttachmentContent,
  needsThumbnail,
  readImageDimensions,
  uploadThumbnail,
} from "./matrixMedia";
import { MatrixConversationSearch } from "./MatrixConversationSearch";
import {
  clearStoredConversationSearch,
  MATRIX_USER_STORAGE_KEY,
  matrixStorageKey,
  matrixStorageOwner,
} from "./matrixStorage";
import {
  isRoomPlace,
  MATRIX_HUB_CHAT_LIST,
  MATRIX_WEB_SETTINGS,
  newSectionId,
  readChatOrganisation,
  readWebSettings,
  type RoomPlace,
  sectionTagOf,
  sectionTags,
  withNewSection,
  withoutSection,
  withSectionName,
  withSectionOrder,
} from "./matrixChatSections";
import { withDirectMessage } from "./matrixDirectMessages";
import {
  isMarkedUnreadRoom,
  lastRoomVisit,
  MATRIX_HUB_VISIT,
  MATRIX_MARKED_UNREAD_UNSTABLE,
  chatRooms,
  matchesNewConversation,
  matrixJoinedRoomToLocalChat,
  matrixRoomToLocalChat,
  participantSetKey,
  type RoomVisit,
} from "./matrixRoomMapping";
import {
  findRoomMuteRule,
  hasInheritedLevelChanged,
  notificationRulesSnapshot,
  type NotificationRulesSnapshot,
  readNotificationLevel,
  roomsWithChangedLevel,
} from "./matrixNotificationLevels";
/** The requests that give a room this level, as Tchap sends them. */
const pushRuleWrites = (
  mx: MatrixClient,
  roomId: string,
  level: ChatEffectiveNotificationLevel,
): Promise<unknown>[] => {
  if (level === "mute") {
    return [
      ...(mx.getRoomPushRule("global", roomId)
        ? [mx.deletePushRule("global", PushRuleKind.RoomSpecific, roomId)]
        : []),
      mx.addPushRule("global", PushRuleKind.Override, roomId, {
        conditions: [
          { kind: ConditionKind.EventMatch, key: "room_id", pattern: roomId },
        ],
        actions: [PushRuleActionName.DontNotify],
      }),
    ];
  }
  const muteRule = mx.pushRules && findRoomMuteRule(mx.pushRules, roomId);
  return [
    ...(muteRule
      ? [mx.deletePushRule("global", PushRuleKind.Override, muteRule.rule_id)]
      : []),
    mx.addPushRule("global", PushRuleKind.RoomSpecific, roomId, {
      actions:
        level === "all_messages"
          ? [
              PushRuleActionName.Notify,
              { set_tweak: TweakName.Sound, value: "default" },
            ]
          : [PushRuleActionName.DontNotify],
    }),
  ];
};

/** A room's place among the sections until its tags say the same. */
type PendingRoomPlace = {
  place: RoomPlace;
  work: Promise<void>;
};

/** More than the homeserver takes to echo a place once it is written. */
const PLACE_ECHO_TIMEOUT_MS = 10_000;

type OrganisationWrites = { count: number; last: Promise<unknown> };

const noOrganisationWrites = (): OrganisationWrites => ({
  count: 0,
  last: Promise.resolve(),
});

const isSameRoomVisit = (left: RoomVisit, right: RoomVisit | null): boolean =>
  left.threadTs === right?.threadTs &&
  left.threadNotifications === right.threadNotifications;

/** Matches `getChatMessages`'s default; the homeserver may clamp it lower. */
const DEFAULT_CHAT_PAGE_SIZE = 50;
/**
 * Replies a thread opens with, as the main timeline opens on its latest
 * messages: older ones load while scrolling up.
 */
const INITIAL_THREAD_REPLIES = 30;
/**
 * The SDK emits an update when its first load of a thread ends, loaded or
 * not. Past this delay without one, the thread loads its replies itself.
 */
const THREAD_INIT_TIMEOUT_MS = 10_000;
/**
 * A thread replied to here is held once every reply sent to it has its echo.
 * Past this delay, such as after a failed send, it is left to the next reply.
 */
const REPLIED_THREAD_HOLD_TIMEOUT_MS = 60_000;
/**
 * Events asked per backfill round trip, Element's `PAGINATE_SIZE`: an older
 * page shows as soon as one request brings a message, and the list asks for
 * the next one while its viewport is not full. Contextual and newer pages ask
 * at least their message limit.
 */
const MIN_PAGINATION_EVENTS = 50;
/**
 * Events decrypt one task at a time: their unread, thread and list refreshes
 * are grouped over this delay instead of following each message.
 */
const DECRYPTION_REFRESH_DELAY_MS = 50;
const MAX_TIMELINE_PAGINATION_STEPS = 200;
const TIMELINE_WINDOW_LIMIT = Number.MAX_SAFE_INTEGER;
const MATRIX_TYPING_TIMEOUT_MS = 30_000;
// Like Element, share a room's key at most once a minute while the user types.
const PREPARE_TO_ENCRYPT_INTERVAL_MS = 60_000;
/** Reaction checks of loaded pages asked to the homeserver at once, at most. */
const REACTION_CHECK_CONCURRENCY = 4;

/** Runs at most `limit` tasks at once, the others in arrival order. */
const createTaskLimiter = (limit: number) => {
  const waiting: (() => void)[] = [];
  let running = 0;
  const startNext = () => {
    if (running >= limit) return;
    const start = waiting.shift();
    if (!start) return;
    running += 1;
    start();
  };
  return <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      waiting.push(() => {
        void task()
          .then(resolve, reject)
          .finally(() => {
            running -= 1;
            startNext();
          });
      });
      startNext();
    });
};

// A generous fetch limit is requested from the user directory and the filtered
// list sliced to a small display count, so removing self/excluded never starves
// the New Chat dropdown.
const PEOPLE_SEARCH_FETCH_LIMIT = 20;
const PEOPLE_SEARCH_DISPLAY_LIMIT = 8;

// localStorage keys owned by this driver. Token persistence lives in the
// driver itself — there is no separate store module; everything else flows
// through React Query.
const STORAGE = {
  user: MATRIX_USER_STORAGE_KEY,
  // Everything needed to refresh the OIDC access token on a later page load.
  oidc: "matrixOidc",
  oidcState: "oidc_state",
} as const;

/**
 * OIDC session data persisted so tokens can be refreshed after a reload.
 * Sessions saved before matrix-js-sdk 42 also hold an ID token, and before
 * matrix-js-sdk 45 a redirect URI, both now unused.
 */
type StoredOidc = {
  clientId: string;
  issuer: string;
};
const SYNC_STORE_DB_NAME = "matrix-web-sync-store";
const CRYPTO_STORE_DB_NAME = "crypto-store";

const isMatrixSessionInvalidError = (error: unknown): boolean => {
  if (!(error instanceof MatrixError)) {
    return false;
  }
  return error.errcode === "M_UNKNOWN_TOKEN" || error.httpStatus === 401;
};

/** Tchap answers every request of an expired account with this errcode. */
const isExpiredAccountError = (error: unknown): boolean =>
  error instanceof MatrixError &&
  error.errcode === "ORG_MATRIX_EXPIRED_ACCOUNT";

/**
 * A sign-in that cannot succeed without a user action. It blocks the
 * connection instead of redirecting to the authorization server again.
 */
class MatrixSignInError extends Error {
  constructor(
    readonly reason: "sign-in-failed" | "unknown-server",
    readonly detail?: string,
  ) {
    super(detail ?? reason);
  }
}

/** What the sign-in page says when the Tchap email lookup fails. */
const SIGN_IN_FAILURES = {
  rejected: "invalid-email",
  "unknown-homeserver": "unknown-server",
  unavailable: "unavailable",
} as const satisfies Record<
  TchapDiscoveryError["reason"],
  ChatSignInError["reason"]
>;

const toChatUser = (user: MatrixUserInterface): ChatLocalUser => ({
  userId: user.mxId,
});

const toChatMember = (
  member: RoomMember,
  currentUserId: string | undefined,
): ChatMember => {
  const avatarUrl = mxcUrl(member.getMxcAvatarUrl());
  const { name, organization } = splitDisplayName(member.name || member.userId);
  return {
    id: member.userId,
    name,
    secondaryText: organization ?? member.userId,
    rawName: withoutOrganization(
      member.rawDisplayName || member.name || member.userId,
    ),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(member.userId === currentUserId ? { isCurrentUser: true } : {}),
  };
};

const sortChatMembers = (
  members: ChatMember[],
  currentUserId: string | undefined,
): ChatMember[] =>
  members.toSorted((left, right) => {
    const leftIsCurrent = left.id === currentUserId;
    const rightIsCurrent = right.id === currentUserId;
    if (leftIsCurrent !== rightIsCurrent) {
      return leftIsCurrent ? -1 : 1;
    }
    return left.name.localeCompare(right.name);
  });

type RoomTimelineListener = (
  event: MatrixEvent,
  room: Room | undefined,
  toStartOfTimeline: boolean | undefined,
  removed: boolean,
  data: IRoomTimelineData,
) => void;

/**
 * Matrix-backed chat driver. All Matrix specifics — the OIDC handshake, client
 * bootstrap and `/sync` long-polling — live here, behind the generic `Driver`
 * contract, so the UI never imports anything Matrix.
 *
 * Rooms, messages, unread state, threads, and reactions are Matrix-backed,
 * while `/sync` is bridged onto the generic real-time event stream.
 */
export class MatrixDriver extends Driver {
  override readonly supportsConversationSearch = true;
  private conversationSearch: MatrixConversationSearch | null = null;
  private conversationSearchStart: Promise<void> | null = null;
  private conversationSearchDatabase: string | null = null;
  private clientGeneration = 0;
  private security: MatrixSecurity | null = null;
  private decryptionTracker: MatrixDecryptionTracker | null = null;
  private securitySnapshot: ChatSecuritySnapshot = {
    ...EMPTY_SECURITY,
    supported: true,
  };
  private readonly securityListeners = new Set<() => void>();
  override getSecuritySnapshot = (): ChatSecuritySnapshot =>
    this.securitySnapshot;
  override subscribeToSecurity = (listener: () => void): (() => void) => {
    this.securityListeners.add(listener);
    return () => {
      this.securityListeners.delete(listener);
    };
  };
  override async securityCommand(command: ChatSecurityCommand): Promise<void> {
    this.assertOwner();
    await this.security?.command(command);
  }
  private readonly ownership = new MatrixSessionOwnership();
  private connectionWork: Promise<ChatConnectionState> | null = null;
  private shutdownWork: Promise<void> | null = null;
  private readonly pendingWork = new Set<Promise<unknown>>();
  private disposed = false;
  private lostDeviceSession = false;
  /** The store that failed under the client: only a reload recovers. */
  private storageFailure: StorageFailure | null = null;
  private clearProjectionOnClose = false;
  private clientAbort = new AbortController();
  /** Reaction checks of loaded pages: a few at once, one per event. */
  private readonly limitReactionCheck = createTaskLimiter(
    REACTION_CHECK_CONCURRENCY,
  );
  private readonly reactionChecksInFlight = new Set<string>();
  /** Thread messages whose reactions a detail load already checked. */
  private readonly checkedThreadReactions = new WeakSet<MatrixEvent>();
  /** First page of each room's server-side thread list, loaded once. */
  private readonly roomThreadLoads = new WeakMap<Room, Promise<void>>();
  /** Threads whose first load by the SDK ended, loaded or not. */
  private readonly settledThreadInits = new WeakSet<Thread>();
  /**
   * When this session last toggled a reaction on each event: a homeserver
   * answer asked before then must not overwrite the optimistic state.
   */
  private readonly reactionToggledAt = new Map<string, number>();
  /** Events whose decryption a displayed row already listens to. */
  private readonly decryptionWatches = new WeakSet<MatrixEvent>();

  private assertOwner = (): void => {
    if (this.disposed || !this.ownership.held) {
      throw new DOMException("Matrix owner stopped", "AbortError");
    }
  };

  private track<T>(work: Promise<T>): Promise<T> {
    this.pendingWork.add(work);
    void work.finally(() => this.pendingWork.delete(work)).catch(() => {});
    return work;
  }

  private onPageHide = (): void => {
    void this.shutdown();
  };
  private onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) window.location.reload();
  };

  override initialize(): void {
    window.addEventListener("pagehide", this.onPageHide);
    window.addEventListener("pageshow", this.onPageShow);
  }

  override searchConversations(request: ConversationSearchRequest) {
    return (
      this.conversationSearch?.search(request) ??
      super.searchConversations(request)
    );
  }

  override getConversationSearchStatus() {
    return (
      this.conversationSearch?.getStatus() ??
      super.getConversationSearchStatus()
    );
  }

  override retryConversationSearch(): void {
    const mx = this.mx;
    if (!mx) return;
    void this.startConversationSearch(mx).then(() => {
      if (this.mx === mx) this.conversationSearch?.retry();
    });
  }

  override async clearConversationSearch(): Promise<void> {
    const search = this.conversationSearch;
    this.conversationSearch = null;
    this.conversationSearchDatabase = null;
    if (search) await search.remove();
    else await clearStoredConversationSearch(this.accountId, this.storageOwner);
  }
  override readonly supportsComposition: boolean = true;
  override readonly supportsThreadComposition: boolean = true;
  // A Matrix thread is its root event: its id is the root's.
  override readonly threadsKeyedByRoot: boolean = true;
  override readonly supportsConversationHistoryRemoval: boolean = true;
  override readonly supportsConversationCreation: boolean = true;
  override readonly supportsNotificationLevels: boolean = true;
  override readonly supportsChatSections: boolean = true;
  override readonly supportsAttachments: boolean = true;

  private mx: MatrixClient | null = null;
  /** Subscribers to the single global event stream. */
  private eventListeners = new Set<ChatEventListener>();
  /** Per-room subscribers to volatile typing state (never persisted/cached). */
  private typingListeners = new Map<string, Set<ChatTypingListener>>();
  private typingSignatures = new Map<string, string>();
  private typingRoomPreparations = new Map<string, Promise<void>>();
  /** Server ids sent by this driver, used to pair local and remote echoes. */
  private sentThreadReplyEventIds = new Set<string>();
  /** Homeserver upload limit in bytes, read once per client. */
  private mediaUploadLimit: Promise<number | null> | null = null;
  /** When each room's key was last prepared for an upcoming send. */
  private encryptionPreparedAt = new Map<string, number>();
  /** Detaches the Matrix `/sync` listeners; set when the client is bootstrapped. */
  private detachSync: () => void = () => {};
  /** Rooms with a level being written: their rule echoes wait for its end. */
  private readonly notificationLevelWrites = new Set<string>();
  /** Reports what the current push rules change, once the bridge listens. */
  private publishPushRuleChanges: () => void = () => {};
  /** Parsed per-account config; source of truth for the fixed server and OIDC. */
  private readonly settings: MatrixDriverSettings;
  /**
   * Server-confirmed joined rooms. `getVisibleRooms()` can include stale rooms
   * restored from IndexedDB after the local homeserver was reset.
   */
  private joinedRoomIds: Set<string> | null = null;
  // Seule la dernière réconciliation peut publier une nouvelle liste de rooms.
  private joinedRoomRevision = 0;
  private joinedRoomRefresh: Promise<Set<string>> | null = null;
  /**
   * Coalesces concurrent creation requests for the same participant set in
   * this driver instance. The Matrix API does not provide an atomic
   * get-or-create operation, so the driver must at least prevent local callers
   * from racing each other.
   */
  private chatCreations = new Map<string, Promise<LocalChat>>();
  /**
   * Successful local writes stay authoritative until `/sync` catches the
   * room account-data marker up. This prevents a delayed server echo from
   * moving the UI boundary backwards after the user has read farther.
   */
  private confirmedMainReadBoundaries = new Map<string, string>();
  /** Visits written by this session, until `/sync` echoes them back. */
  private pendingVisits = new Map<string, RoomVisit>();
  /** Places given by this session, until the homeserver echoes them. */
  private pendingPlaces = new Map<string, PendingRoomPlace>();
  /** Changes of the sections, one after the other: each reads the last one. */
  private organisationWrites = noOrganisationWrites();
  private lastDirectMessageWrite: Promise<unknown> = Promise.resolve();
  /** The conversation being visited: its threads count as seen meanwhile. */
  private visitedChatId: string | null = null;
  /**
   * Storage namespace for the Hub/Matrix login context currently being
   * connected. `matrix-local` may be used by several seeded users in the same
   * browser, so credentials must not be keyed only by account id.
   */
  private storageOwner: string | null = null;

  constructor(
    accountId: AccountId = "matrix-local",
    settings: Record<string, unknown> = MATRIX_LOCAL_SETTINGS,
  ) {
    super(accountId);
    this.settings = parseMatrixDriverSettings(settings);
  }

  async getChats(options?: DriverReadOptions): Promise<LocalChat[]> {
    const mx = this.mx;
    if (!mx) {
      return [];
    }
    // Joined conversations (server-confirmed, so stale rooms restored from
    // IndexedDB after a homeserver reset don't linger) plus pending incoming
    // invitations, which aren't in `/joined_rooms` and are surfaced by their
    // membership instead.
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    // A newer read replaced this one: skip mapping every room for nothing.
    options?.signal?.throwIfAborted();
    const currentUserId = mx.getUserId() ?? undefined;
    return chatRooms(mx)
      .filter(
        (room) =>
          joinedRoomIds.has(room.roomId) ||
          room.getMyMembership() === KnownMembership.Invite,
      )
      .map((room) =>
        joinedRoomIds.has(room.roomId)
          ? this.withPendingPlace(
              matrixJoinedRoomToLocalChat(room, currentUserId),
            )
          : matrixRoomToLocalChat(room, currentUserId),
      );
  }

  /** Initial read-state snapshot for server-confirmed joined rooms. */
  async getUnread(): Promise<Record<string, ChatUnread>> {
    const mx = this.mx;
    if (!mx) {
      return {};
    }
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    const selfUserId = mx.getUserId() ?? undefined;
    return Object.fromEntries(
      chatRooms(mx)
        .filter((room) => joinedRoomIds.has(room.roomId))
        .map((room) => [room.roomId, this.roomUnread(room, selfUserId)]),
    );
  }

  async getChat(
    chatId: string,
    options?: DriverReadOptions,
  ): Promise<LocalChat> {
    const { mx, room } = this.requireRoom("getChat", chatId);
    // A joined room (server-confirmed) or a pending invitation is addressable;
    // anything else (left/banned) is not.
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    if (
      !joinedRoomIds.has(chatId) &&
      room.getMyMembership() !== KnownMembership.Invite
    ) {
      throw new Error(`MatrixDriver.getChat: room "${chatId}" is not joined.`);
    }
    const currentUserId = mx.getUserId() ?? undefined;
    if (joinedRoomIds.has(chatId)) await this.prepareRoom(mx, room);
    options?.signal?.throwIfAborted();
    return joinedRoomIds.has(chatId)
      ? this.withPendingPlace(matrixJoinedRoomToLocalChat(room, currentUserId))
      : matrixRoomToLocalChat(room, currentUserId);
  }

  async getChatMembers(
    chatId: string,
    options?: DriverReadOptions,
  ): Promise<ChatMembers> {
    const { mx, room } = this.requireRoom("getChatMembers", chatId);
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    if (!joinedRoomIds.has(chatId)) {
      throw new Error(
        `MatrixDriver.getChatMembers: room "${chatId}" is not joined.`,
      );
    }
    await room.loadMembersIfNeeded();
    options?.signal?.throwIfAborted();
    const currentUserId = mx.getUserId() ?? undefined;
    const members = room.getMembers();

    return {
      present: sortChatMembers(
        members
          .filter((member) => member.membership === KnownMembership.Join)
          .map((member) => toChatMember(member, currentUserId)),
        currentUserId,
      ),
      pendingInvites: sortChatMembers(
        members
          .filter((member) => member.membership === KnownMembership.Invite)
          .map((member) => toChatMember(member, currentUserId)),
        currentUserId,
      ),
    };
  }

  override findChatMember(chatId: string, userId: string): ChatMember | null {
    const member = this.mx?.getRoom(chatId)?.getMember(userId);
    return member
      ? toChatMember(member, this.mx?.getUserId() ?? undefined)
      : null;
  }

  /** The place given by this session, its /sync echo not received yet. */
  private withPendingPlace(chat: LocalChat): LocalChat {
    const pending = this.pendingPlaces.get(chat.id);
    return pending
      ? { ...chat, sectionOrder: undefined, ...pending.place }
      : chat;
  }

  /**
   * As Element's `tagRoom`: a room is in one section, so the new tag goes with
   * the removal of the others. The room's tags only follow with their /sync
   * echo, the new one possibly before the removal.
   */
  async setChatSection({
    chatId,
    ...place
  }: SetChatSectionParams): Promise<void> {
    const { mx, room } = this.requireRoom("setChatSection", chatId);
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    if (!joinedRoomIds.has(chatId)) {
      throw new Error(
        `MatrixDriver.setChatSection: room "${chatId}" is not joined.`,
      );
    }
    const previous = this.pendingPlaces.get(chatId);
    const pending: PendingRoomPlace = {
      place,
      work: this.writeRoomPlace(mx, room, place, previous),
    };
    this.pendingPlaces.set(chatId, pending);
    /** Not when a newer place replaced it. */
    const forget = () =>
      this.pendingPlaces.get(chatId) === pending &&
      this.pendingPlaces.delete(chatId);
    try {
      await pending.work;
    } catch (error) {
      forget();
      this.emit({ type: "tags:changed", chatId });
      throw error;
    }
    if (isRoomPlace(room, place)) {
      // Already echoed, or nothing to change: no echo is to come.
      forget();
      return;
    }
    // Its echo never comes when another client moves the room meanwhile.
    setTimeout(() => {
      if (forget()) {
        this.emit({ type: "tags:changed", chatId });
      }
    }, PLACE_ECHO_TIMEOUT_MS);
  }

  private async writeRoomPlace(
    mx: MatrixClient,
    room: Room,
    { sectionId, sectionOrder }: RoomPlace,
    previous: PendingRoomPlace | undefined,
  ): Promise<void> {
    await previous?.work.catch(() => {});
    const { roomId } = room;
    const tag = sectionId === null ? null : sectionTagOf(sectionId);
    const former = new Set(sectionTags(room));
    // Written a moment ago, it may not be among the room's tags yet.
    if (previous?.place.sectionId) {
      former.add(sectionTagOf(previous.place.sectionId));
    }
    if (tag) {
      former.delete(tag);
      await mx.setRoomTag(
        roomId,
        tag,
        sectionOrder === undefined ? {} : { order: sectionOrder },
      );
    }
    await Promise.all(
      [...former].map((formerTag) => mx.deleteRoomTag(roomId, formerTag)),
    );
  }

  override async getChatOrganisation(): Promise<ChatOrganisation> {
    return this.mx ? readChatOrganisation(this.mx) : DEFAULT_CHAT_ORGANISATION;
  }

  /**
   * Runs one change of the sections after the ones before it. The SDK resolves
   * an account data write with its /sync echo, so each reads the result of the
   * last, and the first one what other clients did. A single event then reports
   * them, failures included, for the list to never show a state in between.
   */
  private async writeOrganisation(
    write: (mx: MatrixClient) => Promise<unknown>,
  ): Promise<void> {
    const mx = this.requireClient("writeOrganisation");
    // Not the writes of another client: a sign-out starts them over.
    const writes = this.organisationWrites;
    writes.count += 1;
    const { signal } = this.clientAbort;
    const work = writes.last
      .catch(() => {})
      .then(() => waitForNetworkSync(mx, signal))
      .then(() => write(mx));
    writes.last = work;
    try {
      await work;
    } finally {
      writes.count -= 1;
      if (writes.count === 0) {
        this.emit({ type: "sections:changed" });
      }
    }
  }

  override async createChatSection(name: string): Promise<ChatSection> {
    const section: ChatSection = { id: newSectionId(), name };
    await this.writeOrganisation((mx) =>
      mx.setAccountData(
        MATRIX_WEB_SETTINGS,
        withNewSection(readWebSettings(mx), section),
      ),
    );
    return section;
  }

  override async renameChatSection(section: ChatSection): Promise<void> {
    await this.writeOrganisation((mx) =>
      mx.setAccountData(
        MATRIX_WEB_SETTINGS,
        withSectionName(readWebSettings(mx), section),
      ),
    );
  }

  override async reorderChatSections(sectionIds: string[]): Promise<void> {
    await this.writeOrganisation((mx) =>
      mx.setAccountData(
        MATRIX_WEB_SETTINGS,
        withSectionOrder(readWebSettings(mx), sectionIds),
      ),
    );
  }

  override async deleteChatSection(sectionId: string): Promise<void> {
    await this.writeOrganisation((mx) =>
      mx.setAccountData(
        MATRIX_WEB_SETTINGS,
        withoutSection(readWebSettings(mx), sectionId),
      ),
    );
  }

  override async setSplitOtherChats(split: boolean): Promise<void> {
    await this.writeOrganisation((mx) =>
      mx.setAccountData(MATRIX_HUB_CHAT_LIST, { split_other_chats: split }),
    );
  }

  async setChatNotificationLevel(
    chatId: string,
    level: ChatEffectiveNotificationLevel,
  ): Promise<void> {
    const { mx } = this.requireRoom("setChatNotificationLevel", chatId);
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    if (!joinedRoomIds.has(chatId)) {
      throw new Error(
        `MatrixDriver.setChatNotificationLevel: room "${chatId}" is not joined.`,
      );
    }
    await this.writeNotificationLevel(mx, chatId, level);
  }

  /**
   * Writes the level as Tchap's `setRoomNotifsState`, then reads the rules back:
   * their /sync echo comes later, and any read until then would show the former
   * level. Its echo and those of this write's steps stay silent until the end,
   * so the level never shows a state in between.
   */
  private async writeNotificationLevel(
    mx: MatrixClient,
    roomId: string,
    level: ChatEffectiveNotificationLevel,
  ): Promise<void> {
    this.notificationLevelWrites.add(roomId);
    try {
      await Promise.all(pushRuleWrites(mx, roomId, level));
    } finally {
      // Also after a failure, as some of the writes may have gone through. The
      // /sync echo covers for a read that fails.
      await mx.getPushRules().catch(() => {});
      this.notificationLevelWrites.delete(roomId);
      this.publishPushRuleChanges();
    }
  }

  /**
   * A conversation created or joined here starts at All messages. It stays on
   * the inherited level when that fails, which is no reason to block it.
   */
  private async startAtAllMessages(
    mx: MatrixClient,
    roomId: string,
  ): Promise<void> {
    await this.writeNotificationLevel(mx, roomId, "all_messages").catch(
      () => {},
    );
  }

  /**
   * Lists the room among the people in Element and Tchap, which do the same
   * when they create or join one. Not awaited: the SDK resolves with the /sync
   * echo, and a failure is no reason to block the conversation. One at a time,
   * as each write replaces the whole list.
   */
  private markDirectMessage(
    mx: MatrixClient,
    roomId: string,
    userId: string,
  ): void {
    const { signal } = this.clientAbort;
    this.lastDirectMessageWrite = this.lastDirectMessageWrite
      .then(async () => {
        await waitForNetworkSync(mx, signal);
        const content = await mx.getAccountDataFromServer(EventType.Direct);
        await mx.setAccountData(
          EventType.Direct,
          withDirectMessage(content ?? {}, roomId, userId),
        );
      })
      .catch(() => {});
  }

  /**
   * Writes the stable `m.marked_unread` room account data, as Tchap does
   * (`setMarkedUnreadState`). The /sync echo emits `unread:changed`.
   */
  async setChatMarkedUnread(
    chatId: string,
    markedUnread: boolean,
  ): Promise<void> {
    const { mx, room } = this.requireRoom("setChatMarkedUnread", chatId);
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    if (!joinedRoomIds.has(chatId)) {
      throw new Error(
        `MatrixDriver.setChatMarkedUnread: room "${chatId}" is not joined.`,
      );
    }
    if (isMarkedUnreadRoom(room) === markedUnread) {
      return;
    }
    await mx.setRoomAccountData(chatId, EventType.MarkedUnread, {
      unread: markedUnread,
    });
  }

  /**
   * The conversation shows: its thread replies no longer show it unread in
   * the list, those it has and those received until it stops showing. The
   * threads keep them unread.
   */
  async startChatVisit(chatId: string): Promise<void> {
    const { mx, room } = this.requireRoom("startChatVisit", chatId);
    this.visitedChatId = chatId;
    this.emit({
      type: "unread:changed",
      chatId,
      unread: this.roomUnread(room, mx.getUserId() ?? undefined),
    });
    await this.saveRoomVisit(mx, room);
  }

  async endChatVisit(chatId: string): Promise<void> {
    const { mx, room } = this.requireRoom("endChatVisit", chatId);
    const saved = this.saveRoomVisit(mx, room);
    if (this.visitedChatId === chatId) {
      this.visitedChatId = null;
    }
    await saved;
  }

  /**
   * Records the room's threads as seen, in Hub-only room account data so that
   * it follows the person across Hub sessions. Writes only what changed.
   */
  private async saveRoomVisit(mx: MatrixClient, room: Room): Promise<void> {
    const seen = this.lastVisit(room);
    const visit = currentRoomVisit(room, seen);
    const hasThreads = visit.threadTs !== null || visit.threadNotifications > 0;
    if (!hasThreads || isSameRoomVisit(visit, seen)) {
      return;
    }
    this.pendingVisits.set(room.roomId, visit);
    try {
      await mx.setRoomAccountData(room.roomId, MATRIX_HUB_VISIT, {
        thread_ts: visit.threadTs,
        thread_notifications: visit.threadNotifications,
      });
    } catch (error) {
      if (this.pendingVisits.get(room.roomId) === visit) {
        this.pendingVisits.delete(room.roomId);
        this.emit({
          type: "unread:changed",
          chatId: room.roomId,
          unread: this.roomUnread(room, mx.getUserId() ?? undefined),
        });
      }
      throw error;
    }
  }

  /** The last visit, this session's write included before its echo. */
  private lastVisit(room: Room): RoomVisit | null {
    return this.pendingVisits.get(room.roomId) ?? lastRoomVisit(room);
  }

  private roomUnread(room: Room, selfUserId: string | undefined): ChatUnread {
    const seen = this.lastVisit(room);
    return roomUnread(
      room,
      selfUserId,
      room.roomId === this.visitedChatId ? currentRoomVisit(room, seen) : seen,
    );
  }

  /**
   * People available when composing a new chat, from the homeserver user
   * directory. The connected user and the already-selected participants
   * (`excludeIds`) are filtered out; an empty/whitespace term returns nothing
   * without hitting the network (the hook already gates on a non-empty query).
   */
  async getChatUsers(filters?: ChatUserFilters): Promise<ChatUser[]> {
    const mx = this.mx;
    const term = filters?.q?.trim() ?? "";
    if (!mx || term.length === 0) {
      return [];
    }
    const selfUserId = mx.getUserId() ?? undefined;
    const excluded = new Set(filters?.excludeIds ?? []);
    const { results } = await mx.searchUserDirectory({
      term,
      limit: PEOPLE_SEARCH_FETCH_LIMIT,
    });
    return results
      .filter(
        (user) => user.user_id !== selfUserId && !excluded.has(user.user_id),
      )
      .slice(0, PEOPLE_SEARCH_DISPLAY_LIMIT)
      .map(matrixDirectoryUserToChatUser);
  }

  /**
   * The signed-in user's Matrix profile, as Tchap's user menu shows it. The
   * secondary line is the account email when the homeserver lists one, else
   * the Matrix id.
   */
  async getChatProfile(): Promise<ChatUser> {
    const mx = this.requireClient("getChatProfile");
    const userId = mx.getSafeUserId();
    const [profile, threepids] = await Promise.all([
      mx.getProfileInfo(userId),
      mx.getThreePids().then(
        (response) => response.threepids,
        () => [],
      ),
    ]);
    const user = matrixDirectoryUserToChatUser({
      user_id: userId,
      display_name: profile.displayname,
      avatar_url: profile.avatar_url,
    });
    const email = threepids.find(
      (threepid) => threepid.medium === ThreepidMedium.Email,
    )?.address;
    return email
      ? { ...user, email, subtitle: email }
      : { ...user, subtitle: userId };
  }

  /**
   * The existing conversation for exactly this participant set, or `null`. A
   * joined room matches when its members (excluding the connected user) equal
   * the requested Matrix ids — order- and duplicate-independent. One rule
   * serves both direct (one other member) and group (several) conversations.
   * `null` lets the UI keep the placeholder for a genuinely new conversation.
   */
  async getChatForUsers(userIds: string[]): Promise<LocalChat | null> {
    const mx = this.mx;
    if (!mx || userIds.length === 0) {
      return null;
    }
    const selfUserId = mx.getUserId() ?? undefined;
    // Gate on the server-confirmed joined set (like getChats/getChat/
    // getChatMessages), not `getMyMembership()`: a stale room restored from
    // IndexedDB after a homeserver reset can still report membership "join"
    // locally, and must not resolve as an existing conversation (its getChat
    // would then throw "not joined" and block creating a fresh one).
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    const match = chatRooms(mx)
      .filter((room) => joinedRoomIds.has(room.roomId))
      .find((room) => matchesNewConversation(room, selfUserId, userIds));
    return match ? matrixRoomToLocalChat(match, selfUserId) : null;
  }

  /**
   * Resolves a conversation for the given participants, creating a private room
   * only when no joined conversation exists. Starting a direct conversation
   * also implicitly accepts a pending direct invitation from that person: both
   * users have expressed the intent to chat, so reusing the invited room avoids
   * creating a second one. Concurrent local calls for the same participant set
   * share one promise.
   */
  async createChatForUsers(userIds: string[]): Promise<LocalChat> {
    const mx = this.requireClient("createChatForUsers");
    const participantIds = [...new Set(userIds)].filter(Boolean);
    if (participantIds.length === 0) {
      throw new Error(
        "MatrixDriver.createChatForUsers: at least one participant is required.",
      );
    }

    const creationKey = participantSetKey(participantIds);
    const inFlight = this.chatCreations.get(creationKey);
    if (inFlight) {
      return inFlight;
    }

    const creation = this.resolveOrCreateChatForUsers(mx, participantIds);
    this.chatCreations.set(creationKey, creation);
    try {
      return await creation;
    } finally {
      if (this.chatCreations.get(creationKey) === creation) {
        this.chatCreations.delete(creationKey);
      }
    }
  }

  private async resolveOrCreateChatForUsers(
    mx: MatrixClient,
    participantIds: string[],
  ): Promise<LocalChat> {
    // Creation is rare and duplicate rooms are permanent, so bypass the cached
    // joined set for this last-chance check against the homeserver.
    await this.refreshJoinedRoomIds(mx);
    const existing = await this.getChatForUsers(participantIds);
    if (existing) {
      return existing;
    }

    if (participantIds.length === 1) {
      const invitation = this.findIncomingDirectInvitation(
        mx,
        participantIds[0],
      );
      if (invitation) {
        const accepted = await this.acceptChatInvitation(invitation.id);
        const room = mx.getRoom(accepted.id);
        if (!room) {
          throw new Error(
            `MatrixDriver.createChatForUsers: room "${accepted.id}" not found after join.`,
          );
        }
        // `is_direct` is only an invitation marker. Read the complete current
        // state from the homeserver after joining and verify the real active
        // participant set before allowing the caller to send its first message.
        const selfUserId = mx.getUserId() ?? undefined;
        const roomState = await mx.roomState(room.roomId);
        const actualParticipants = roomState
          .filter(
            (event) =>
              event.type === EventType.RoomMember &&
              event.state_key !== selfUserId &&
              (event.content.membership === KnownMembership.Join ||
                event.content.membership === KnownMembership.Invite),
          )
          .map((event) => event.state_key);
        if (
          participantSetKey(actualParticipants) ===
          participantSetKey(participantIds)
        ) {
          return accepted;
        }
        // The invitation was not the requested private conversation. Leave it
        // before creating the exact room so no draft can reach extra members.
        await this.removeChatFromHistory(accepted.id);
      }
    }

    const selfUserId = mx.getUserId() ?? undefined;
    const isDirect = participantIds.length === 1;
    const { room_id: roomId } = await mx.createRoom({
      preset: Preset.PrivateChat,
      is_direct: isDirect,
      invite: participantIds,
      initial_state: [
        {
          type: EventType.RoomEncryption,
          state_key: "",
          content: { algorithm: "m.megolm.v1.aes-sha2" },
        },
      ],
    });
    await this.startAtAllMessages(mx, roomId);

    const room = await this.waitForRoom(mx, roomId);
    if (isDirect) {
      this.markDirectMessage(mx, roomId, participantIds[0]);
    }
    if (room) {
      await this.waitForParticipants(mx, room, participantIds);
      await this.prepareRoom(mx, room);
      return matrixRoomToLocalChat(room, selfUserId);
    }
    // Fallback if the room has not surfaced through /sync within the timeout: a
    // minimal chat built from what we already know, so the UI can navigate; the
    // real name/kind firm up once `getChat` reads the synced room.
    return {
      id: roomId,
      encryption: "unknown",
      name: participantIds[0],
      sectionId: null,
      kind: isDirect ? "direct" : "group",
      isDirectMessage: true,
      participantIds,
      visual: isDirect
        ? { kind: "initials" }
        : { kind: "icon", icon: "groups" },
    };
  }

  /**
   * Finds a pending incoming 1:1 invitation from `participantId`. Invite rooms
   * are intentionally excluded from `getChatForUsers`, because ordinary
   * participant lookup must not turn a new-chat placeholder into an invitation
   * view. Creation uses this narrower lookup to reuse the invitation safely.
   */
  private findIncomingDirectInvitation(
    mx: MatrixClient,
    participantId: string,
  ): LocalChat | null {
    const selfUserId = mx.getUserId() ?? undefined;
    for (const room of chatRooms(mx)) {
      if (room.getMyMembership() !== KnownMembership.Invite) {
        continue;
      }
      const chat = matrixRoomToLocalChat(room, selfUserId);
      if (
        chat.kind === "direct" &&
        chat.invitation?.isDirect === true &&
        chat.invitation.inviterId === participantId
      ) {
        return chat;
      }
    }
    return null;
  }

  /**
   * Resolves once the client knows `roomId` (or after `timeoutMs`). `createRoom`
   * returns before the room necessarily appears in the client's room list, so
   * this bridges that gap before the first send / navigation reads the room.
   */
  private waitForRoom(
    mx: MatrixClient,
    roomId: string,
    timeoutMs = 5000,
  ): Promise<Room | null> {
    const existing = mx.getRoom(roomId);
    if (existing) {
      return Promise.resolve(existing);
    }
    return new Promise<Room | null>((resolve) => {
      const cleanup = () => {
        mx.off(ClientEvent.Room, onRoom);
        clearTimeout(timer);
      };
      const onRoom = (room: Room) => {
        if (room.roomId === roomId) {
          cleanup();
          resolve(room);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve(mx.getRoom(roomId));
      }, timeoutMs);
      mx.on(ClientEvent.Room, onRoom);
    });
  }

  /**
   * Resolves once the room's state lists every participant as joined or
   * invited (or after `timeoutMs`), as Element's `isRoomReady` before the first
   * message. The SDK shares the room key with the members it knows: a message
   * encrypted before the invitations reach this client stays unreadable for
   * the people invited.
   */
  private waitForParticipants(
    mx: MatrixClient,
    room: Room,
    participantIds: string[],
    timeoutMs = 5000,
  ): Promise<void> {
    const ready = () =>
      participantIds.every((userId) => {
        const membership = room.getMember(userId)?.membership;
        return (
          membership === KnownMembership.Join ||
          membership === KnownMembership.Invite
        );
      });
    if (ready()) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const cleanup = () => {
        mx.off(RoomStateEvent.Members, onMembers);
        clearTimeout(timer);
      };
      const onMembers = (
        _event: MatrixEvent,
        _state: unknown,
        member: RoomMember,
      ) => {
        if (member.roomId === room.roomId && ready()) {
          cleanup();
          resolve();
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, timeoutMs);
      mx.on(RoomStateEvent.Members, onMembers);
    });
  }

  /**
   * Resolves `true` once a fully processed `/sync` shows the user's membership
   * of the room, or `false` after `timeoutMs`.
   */
  private waitForOwnMembershipSync(
    mx: MatrixClient,
    roomId: string,
    membership: KnownMembership,
    timeoutMs = 10_000,
  ): Promise<boolean> {
    const synced = () => mx.getRoom(roomId)?.getMyMembership() === membership;
    if (synced()) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      const cleanup = () => {
        mx.off(ClientEvent.Sync, onSync);
        clearTimeout(timer);
      };
      const onSync = () => {
        if (synced()) {
          cleanup();
          resolve(true);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve(false);
      }, timeoutMs);
      mx.on(ClientEvent.Sync, onSync);
    });
  }

  // --- Incoming invitations -----------------------------------------------
  // Accept joins the room and maps it as a joined conversation; refuse leaves
  // it. Both drop the cached joined-room set and emit `chats:changed` so the
  // list reflects the change at once, alongside the `RoomEvent.MyMembership`
  // bridge (see {@link bootstrapClient}).

  /**
   * Accepts an incoming invitation by joining its room, then maps the result as
   * a joined conversation so the open route can switch from the invitation
   * detail view to the normal timeline. Mapped through
   * {@link matrixJoinedRoomToLocalChat} directly (not the membership-branching
   * mapper) so the returned chat is `membership: "join"` even before `/sync` has
   * flipped the local membership.
   */
  async acceptChatInvitation(chatId: string): Promise<LocalChat> {
    const mx = this.requireClient("acceptChatInvitation");
    const directInviterId = mx.getRoom(chatId)?.getDMInviter();
    await mx.joinRoom(chatId);
    if (directInviterId) {
      this.markDirectMessage(mx, chatId, directInviterId);
    }
    await this.startAtAllMessages(mx, chatId);
    // Drop the cached joined set so the conversation's first `getChatMessages`
    // re-reads `/joined_rooms` and sees the room as joined (it isn't in the
    // stale cache captured while the room was still an invite).
    this.joinedRoomIds = null;
    const room = mx.getRoom(chatId);
    if (!room) {
      throw new Error(
        `MatrixDriver.acceptChatInvitation: room "${chatId}" not found after join.`,
      );
    }
    this.emit({ type: "chats:changed" });
    await this.prepareRoom(mx, room);
    return matrixJoinedRoomToLocalChat(room, mx.getUserId() ?? undefined);
  }

  /** Refuses an incoming invitation by leaving its room. */
  async refuseChatInvitation(chatId: string): Promise<void> {
    const mx = this.requireClient("refuseChatInvitation");
    await mx.leave(chatId);
    this.joinedRoomIds = null;
    this.emit({ type: "chats:changed" });
  }

  /**
   * Leaves a joined room, then forgets it for the connected account. Retrying
   * after a partial failure skips the already-completed leave and only calls
   * `/forget` again.
   */
  async removeChatFromHistory(
    chatId: string,
  ): Promise<RemoveChatFromHistoryResult> {
    const mx = this.requireClient("removeChatFromHistory");
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    if (joinedRoomIds.has(chatId)) {
      await mx.leave(chatId);
      this.joinedRoomIds = null;
      this.emit({ type: "chats:changed" });
    }

    const automaticallyForgotten =
      mx.getCachedCapabilities()?.["m.forget_forced_upon_leave"]?.enabled ===
      true;
    if (automaticallyForgotten) {
      return { status: "forgotten" };
    }

    // Forget only once `/sync` has brought the leave, a retry included, as
    // Element offers to forget only a room already left. Forgetting deletes the
    // SDK room: a leave synced afterwards would create it again, ending on the
    // leave and with no way back through its history. After a new invitation,
    // the SDK would recognize that leave in the join's sync, keep that timeline
    // and show the chat empty until a reload. Without the leave, the chat is
    // only left and its retry tries again.
    if (
      !(await this.waitForOwnMembershipSync(mx, chatId, KnownMembership.Leave))
    ) {
      return {
        status: "left_only",
        cause: new Error(
          `MatrixDriver.removeChatFromHistory: the leave of "${chatId}" has not been synced yet.`,
        ),
      };
    }

    try {
      await mx.forget(chatId);
      return { status: "forgotten" };
    } catch (cause) {
      return { status: "left_only", cause };
    }
  }

  private mainTimelineEvents(window: TimelineWindow, room: Room) {
    return window
      .getEvents()
      .filter((event) => isMainTimelineMessage(event, room));
  }

  /**
   * Matrix TimelineWindow installs a Room.timeline listener but exposes no
   * disposal API. These windows are request-scoped, so retain and remove only
   * the listener added by this constructor once the page or scan is complete.
   */
  private scopedTimelineWindow(mx: MatrixClient, room: Room) {
    const existingListeners = new Set(room.listeners(RoomEvent.Timeline));
    const window = new TimelineWindow(mx, room.getUnfilteredTimelineSet(), {
      windowLimit: TIMELINE_WINDOW_LIMIT,
    });
    const windowListeners = room
      .listeners(RoomEvent.Timeline)
      .filter((listener) => !existingListeners.has(listener));

    return {
      window,
      dispose: () => {
        windowListeners.forEach((listener) =>
          room.off(
            RoomEvent.Timeline,
            listener as unknown as RoomTimelineListener,
          ),
        );
      },
    };
  }

  private timelineWindowSignature(
    window: TimelineWindow,
    direction: typeof EventTimeline.BACKWARDS | typeof EventTimeline.FORWARDS,
  ): string {
    const events = window.getEvents();
    const index = window.getTimelineIndex(direction);
    // Only this direction's end: the other one may be extending concurrently.
    const edge =
      direction === EventTimeline.BACKWARDS
        ? events[0]
        : events[events.length - 1];
    return [
      edge?.getId() ?? "",
      index?.index ?? "",
      index?.timeline.getPaginationToken(direction) ?? "",
      index?.timeline.getNeighbouringTimeline(direction) ? "linked" : "",
    ].join(":");
  }

  /**
   * The displayable main-timeline message nearest to an event: the event
   * itself, else the first message after it, else the last one before it. A
   * read marker can sit on an event the timeline does not show (a reaction,
   * an edit, a state change); Element then draws it on the nearest tile.
   */
  private async nearestMainTimelineMessageId(
    window: TimelineWindow,
    room: Room,
    eventId: string,
    eventsPerRequest: number,
  ): Promise<string> {
    const isMain = (event: MatrixEvent) => isMainTimelineMessage(event, room);
    // `undefined` while not found yet, `null` when the event is not loaded.
    const find = (
      direction: typeof EventTimeline.BACKWARDS | typeof EventTimeline.FORWARDS,
    ): MatrixEvent | null | undefined => {
      const events = window.getEvents();
      const index = events.findIndex((event) => event.getId() === eventId);
      if (index < 0) {
        return null;
      }
      if (isMain(events[index])) {
        return events[index];
      }
      return direction === EventTimeline.FORWARDS
        ? events.slice(index + 1).find(isMain)
        : events.slice(0, index).findLast(isMain);
    };
    for (const direction of [
      EventTimeline.FORWARDS,
      EventTimeline.BACKWARDS,
    ] as const) {
      await this.extendTimelineWindow(
        window,
        direction,
        eventsPerRequest,
        () => find(direction) !== undefined,
      );
      const messageId = find(direction)?.getId();
      if (messageId) {
        return messageId;
      }
    }
    return eventId;
  }

  /**
   * Extends an SDK window over the events already in memory, without any
   * request, until the caller has enough displayable messages.
   */
  private extendTimelineWindowInMemory(
    window: TimelineWindow,
    direction: typeof EventTimeline.BACKWARDS | typeof EventTimeline.FORWARDS,
    hasEnough: () => boolean,
  ): void {
    while (!hasEnough()) {
      if (!window.extend(direction, MIN_PAGINATION_EVENTS)) {
        return;
      }
    }
  }

  /**
   * Extends a contextual SDK window until the caller has enough displayable
   * messages or the requested Matrix direction is genuinely exhausted.
   */
  private async extendTimelineWindow(
    window: TimelineWindow,
    direction: typeof EventTimeline.BACKWARDS | typeof EventTimeline.FORWARDS,
    eventsPerRequest: number,
    hasEnough: () => boolean,
  ): Promise<void> {
    for (let step = 0; step < MAX_TIMELINE_PAGINATION_STEPS; step += 1) {
      if (hasEnough() || !window.canPaginate(direction)) {
        return;
      }
      const before = this.timelineWindowSignature(window, direction);
      await window.paginate(direction, eventsPerRequest, true, 20);
      const after = this.timelineWindowSignature(window, direction);
      if (before === after) {
        return;
      }
    }
    throw new Error(
      "MatrixDriver: timeline pagination exceeded the safety limit.",
    );
  }

  private async mapMainTimelinePage(
    room: Room,
    pageEvents: MatrixEvent[],
    nextCursor: string | null,
    newerCursor: string | null,
    isAtLiveEnd: boolean,
    decryption: "await" | "background" = "await",
  ): Promise<ChatMessagesPage> {
    const mx = this.requireClient("mapMainTimelinePage");
    const selfUserId = mx.getUserId() ?? undefined;
    // Paginated events decrypt in the background. Fetched history waits for
    // them, so a thread reply never shows before its decryption removes it.
    // Events from memory show at once, like Element's tiles: those still
    // decrypting keep a placeholder that is patched afterwards.
    // An edit bundled by the server is mapped encrypted: it needs its own
    // decryption, or the edited message keeps a placeholder.
    const decryptions = pageEvents
      .flatMap((event) => [event, event.replacingEvent()])
      .filter((event): event is MatrixEvent => Boolean(event))
      .map((event) => mx.decryptEventIfNeeded(event));
    if (decryption === "await") {
      await Promise.all(decryptions);
    } else {
      decryptions.forEach((pending) => void pending.catch(() => {}));
    }
    const messages = pageEvents.map((event) =>
      matrixEventToChatMessage(event, room, selfUserId),
    );
    if (decryption === "background") {
      this.reconcilePendingDecryptions(
        mx,
        room,
        pageEvents,
        messages,
        selfUserId,
      );
    }
    this.checkPageReactions(mx, room, pageEvents, messages, selfUserId);
    return {
      messages,
      authors: buildAuthors(room, pageEvents, selfUserId),
      nextCursor,
      newerCursor,
      isAtLiveEnd,
    };
  }

  /**
   * Pages show the SDK's reactions at once, as Element does, then check them
   * with the homeserver: the IndexedDB relation container may still hold an
   * older local echo, and reactions outside the loaded events are missing.
   * The checks start after this task, once the page is in the cache.
   */
  private checkPageReactions(
    mx: MatrixClient,
    room: Room,
    events: MatrixEvent[],
    messages: ChatMessage[],
    selfUserId: string | undefined,
  ): void {
    const targetIds = messages
      .filter((message, index) => needsReactionSnapshot(events[index], message))
      .map((message) => message.id);
    if (targetIds.length === 0) {
      return;
    }
    const generation = this.clientGeneration;
    const isCurrent = () =>
      this.mx === mx && generation === this.clientGeneration && !this.disposed;
    window.setTimeout(() => {
      for (const targetId of targetIds) {
        // Backfill and refetches map the same events again: one check each.
        if (this.reactionChecksInFlight.has(targetId)) {
          continue;
        }
        this.reactionChecksInFlight.add(targetId);
        void this.limitReactionCheck(async () => {
          if (!isCurrent()) {
            return;
          }
          const askedAt = performance.now();
          const snapshot = await fetchReactionSnapshot(
            mx,
            room.roomId,
            targetId,
            selfUserId,
          );
          if (!isCurrent() || this.isReactionToggledSince(targetId, askedAt)) {
            return;
          }
          for (const event of reactionUpdateEventsForTarget(
            room,
            targetId,
            snapshot.reactions,
          )) {
            this.emit(event);
          }
        })
          // The SDK's reactions stay shown when the check fails.
          .catch(() => {})
          .finally(() => this.reactionChecksInFlight.delete(targetId));
      }
    }, 0);
  }

  private isReactionToggledSince(eventId: string, time: number): boolean {
    return (this.reactionToggledAt.get(eventId) ?? -Infinity) >= time;
  }

  /**
   * A page mapped before its events finished decrypting enters the cache only
   * after this task, so the decryption bridge may have found no row to patch.
   * Patch those rows again once the page is cached and their decryption ends.
   */
  private reconcilePendingDecryptions(
    mx: MatrixClient,
    room: Room,
    events: MatrixEvent[],
    messages: ChatMessage[],
    selfUserId: string | undefined,
  ): void {
    const pendingEvents = events.filter(
      (_event, index) => messages[index].availability === "encrypted-pending",
    );
    if (pendingEvents.length === 0) {
      return;
    }
    const generation = this.clientGeneration;
    window.setTimeout(() => {
      for (const event of pendingEvents) {
        // An edit decrypting after its original changes the original's row.
        const decryptions = [event, event.replacingEvent()].map((candidate) =>
          candidate?.getDecryptionPromise(),
        );
        void Promise.allSettled(decryptions).then(() => {
          const eventId = event.getId();
          if (
            !eventId ||
            this.mx !== mx ||
            generation !== this.clientGeneration ||
            this.disposed
          ) {
            return;
          }
          this.emit({
            type: "message:reconciled",
            chatId: room.roomId,
            messageId: eventId,
            message: isMainTimelineMessage(event, room)
              ? matrixEventToChatMessage(event, room, selfUserId)
              : null,
          });
        });
      }
    }, 0);
  }

  /**
   * Like Element's EventTile, a row still shown encrypted starts its event's
   * decryption and listens on the event itself. It then updates even when the
   * client-level relay misses the event (the SDK skips it for some events of a
   * batch) or a load of the page wrote an older copy over the readable one.
   */
  override noteMessageShown(chatId: string, messageId: string): void {
    const tracker = this.decryptionTracker;
    if (!tracker || !isAnalyticsEnabled()) return;
    const event = this.mx?.getRoom(chatId)?.findEventById(messageId);
    if (event) tracker.noteShown(event);
  }

  override ensureMessageDecrypted(chatId: string, messageId: string): void {
    const mx = this.mx;
    const room = mx?.getRoom(chatId);
    const event = room?.findEventById(messageId);
    if (!mx || !room || !event) {
      return;
    }
    const generation = this.clientGeneration;
    const publish = () => {
      if (
        this.mx === mx &&
        generation === this.clientGeneration &&
        !this.disposed
      ) {
        this.emitDecryptedMessage(mx, room, event);
      }
    };
    // An edit decrypting after its original changes the original's row.
    const candidates = [event, event.replacingEvent()].filter(
      (candidate): candidate is MatrixEvent =>
        Boolean(candidate?.isEncrypted()),
    );
    for (const candidate of candidates) {
      if (this.decryptionWatches.has(candidate)) {
        continue;
      }
      this.decryptionWatches.add(candidate);
      // A failure stays watched: the SDK retries when the key arrives.
      const onDecrypted = () => {
        if (!candidate.isDecryptionFailure()) {
          candidate.off(MatrixEventEvent.Decrypted, onDecrypted);
        }
        queueMicrotask(publish);
      };
      candidate.on(MatrixEventEvent.Decrypted, onDecrypted);
    }
    void Promise.allSettled(
      candidates.map((candidate) => mx.decryptEventIfNeeded(candidate)),
    ).then(() => {
      // Already readable: the row shows an older copy.
      if (!candidates.some(isUndecryptedEvent)) {
        publish();
      }
    });
  }

  /** Publishes a message again once decrypted, in the caches showing it. */
  private emitDecryptedMessage(
    mx: MatrixClient,
    room: Room,
    event: MatrixEvent,
  ): void {
    const messageId = event.getId();
    if (!messageId) {
      return;
    }
    const selfUserId = mx.getUserId() ?? undefined;
    const threadId = messageThreadId(event, room);
    if (threadId && isMessageEvent(event)) {
      // A thread root shows in both caches, a reply in its thread only.
      this.emit({
        type: "message:updated",
        chatId: room.roomId,
        message: matrixEventToChatMessage(event, room, selfUserId),
        threadId,
      });
      return;
    }
    this.emit({
      type: "message:reconciled",
      chatId: room.roomId,
      messageId,
      message: isMainTimelineMessage(event, room)
        ? matrixEventToChatMessage(event, room, selfUserId)
        : null,
    });
  }

  /**
   * Reads the live page, a context around a stable event id, or the adjacent
   * page in either direction. SDK `TimelineWindow` owns context loading and
   * reconnecting split timelines; cursors remain Matrix event identities.
   */
  async getChatMessages({
    chatId,
    cursor,
    anchorId,
    direction = "older",
    limit = DEFAULT_CHAT_PAGE_SIZE,
  }: GetChatMessagesParams): Promise<ChatMessagesPage> {
    const mx = this.requireClient("getChatMessages");
    const joinedRoomIds = await this.getJoinedRoomIds(mx);
    if (!joinedRoomIds.has(chatId)) {
      throw new Error(
        `MatrixDriver.getChatMessages: room "${chatId}" is not joined.`,
      );
    }
    const room = mx.getRoom(chatId);
    if (!room) {
      throw new Error(
        `MatrixDriver.getChatMessages: room "${chatId}" not found.`,
      );
    }
    const eventsPerRequest = Math.max(limit, MIN_PAGINATION_EVENTS);
    const { window, dispose } = this.scopedTimelineWindow(mx, room);
    try {
      await window.load(anchorId ?? cursor ?? undefined, anchorId ? limit : 1);
      const anchorMessageId = anchorId
        ? await this.nearestMainTimelineMessageId(
            window,
            room,
            anchorId,
            eventsPerRequest,
          )
        : undefined;
      const targetId = anchorMessageId ?? cursor ?? undefined;

      const targetIndex = () =>
        targetId
          ? this.mainTimelineEvents(window, room).findIndex(
              (event) => event.getId() === targetId,
            )
          : -1;

      if (targetId && targetIndex() < 0) {
        throw new Error(
          `MatrixDriver.getChatMessages: event "${targetId}" is not a displayable main-timeline message in room "${chatId}".`,
        );
      }

      if (anchorMessageId) {
        // Bias the contextual page towards newer messages: the target stays
        // visible with enough history above it while reading can continue below.
        const olderTarget = Math.floor(limit / 3);
        const newerTarget = limit - olderTarget - 1;
        // The page shows complete, without messages appearing around the
        // target afterwards: both directions load at once to shorten the wait.
        await Promise.all([
          this.extendTimelineWindow(
            window,
            EventTimeline.BACKWARDS,
            eventsPerRequest,
            () => targetIndex() >= olderTarget,
          ),
          this.extendTimelineWindow(
            window,
            EventTimeline.FORWARDS,
            eventsPerRequest,
            () => {
              const index = targetIndex();
              return (
                index >= 0 &&
                this.mainTimelineEvents(window, room).length - index - 1 >=
                  newerTarget
              );
            },
          ),
        ]);
        const events = this.mainTimelineEvents(window, room);
        const index = targetIndex();
        const startIndex = Math.max(
          0,
          Math.min(index - Math.floor(limit / 3), events.length - limit),
        );
        const pageEvents = events.slice(startIndex, startIndex + limit);
        const hasOlder =
          startIndex > 0 || window.canPaginate(EventTimeline.BACKWARDS);
        const hasNewer =
          startIndex + pageEvents.length < events.length ||
          window.canPaginate(EventTimeline.FORWARDS);
        const page = await this.mapMainTimelinePage(
          room,
          pageEvents,
          hasOlder ? (pageEvents[0]?.getId() ?? null) : null,
          hasNewer
            ? (pageEvents[pageEvents.length - 1]?.getId() ?? null)
            : null,
          !hasNewer,
        );
        return { ...page, anchorId: anchorMessageId };
      }

      if (cursor && direction === "newer") {
        const newerCount = () =>
          this.mainTimelineEvents(window, room).length - targetIndex() - 1;
        // Like older pages: known messages at once, else one request. They
        // are added below what the user reads, so nothing moves on screen.
        this.extendTimelineWindowInMemory(
          window,
          EventTimeline.FORWARDS,
          () => newerCount() >= limit,
        );
        const isFromMemory = newerCount() > 0;
        if (!isFromMemory) {
          await this.extendTimelineWindow(
            window,
            EventTimeline.FORWARDS,
            eventsPerRequest,
            () => newerCount() > 0,
          );
        }
        const events = this.mainTimelineEvents(window, room);
        const startIndex = targetIndex() + 1;
        const available = events.slice(startIndex);
        const pageEvents = available.slice(0, limit);
        const hasNewer =
          available.length > pageEvents.length ||
          window.canPaginate(EventTimeline.FORWARDS);
        return this.mapMainTimelinePage(
          room,
          pageEvents,
          null,
          hasNewer
            ? (pageEvents[pageEvents.length - 1]?.getId() ?? null)
            : null,
          !hasNewer,
          isFromMemory ? "background" : "await",
        );
      }

      // Messages older than the cursor, or every message on the live page.
      const olderCount = () =>
        cursor ? targetIndex() : this.mainTimelineEvents(window, room).length;
      // Like Element (TimelineWindow.load, then fill requests of
      // PAGINATE_SIZE), known messages show at once, however few: the list
      // asks for the next page while its viewport is not full. Only a page
      // with nothing older in memory waits for the homeserver, which is asked
      // one small request at a time until a message arrives.
      this.extendTimelineWindowInMemory(
        window,
        EventTimeline.BACKWARDS,
        () => olderCount() >= limit,
      );
      const isFromMemory = olderCount() > 0;
      if (!isFromMemory) {
        await this.extendTimelineWindow(
          window,
          EventTimeline.BACKWARDS,
          MIN_PAGINATION_EVENTS,
          () => olderCount() > 0,
        );
      }
      const events = this.mainTimelineEvents(window, room);
      const endIndex = olderCount();
      const startIndex = Math.max(0, endIndex - limit);
      const pageEvents = events.slice(startIndex, endIndex);
      const hasOlder =
        startIndex > 0 || window.canPaginate(EventTimeline.BACKWARDS);
      return this.mapMainTimelinePage(
        room,
        pageEvents,
        hasOlder ? (pageEvents[0]?.getId() ?? null) : null,
        null,
        !cursor,
        isFromMemory ? "background" : "await",
      );
    } finally {
      dispose();
    }
  }

  private isEligibleMainTimelineUnread(
    event: MatrixEvent,
    room: Room,
    selfUserId: string,
  ): boolean {
    return (
      isMainTimelineMessage(event, room) &&
      !event.isRedacted() &&
      event.getSender() !== selfUserId
    );
  }

  /**
   * Main-timeline unread state from memory only, as Element shows it. The
   * first unread message is known only when a read marker is already in the
   * live timeline; otherwise `readUpToId` is the marker that the conversation
   * opens around.
   */
  async getMainTimelineUnread(chatId: string): Promise<ChatMainTimelineUnread> {
    const { mx, room } = this.requireRoom("getMainTimelineUnread", chatId);
    const selfUserId = mx.getUserId();
    const liveEvents = room.getLiveTimeline().getEvents();
    const liveEnd = liveEvents
      .filter((event) => isMainTimelineMessage(event, room))
      .at(-1);
    const liveEndId = liveEnd?.getId() ?? null;
    const receiptTarget = liveEnd
      ? this.mainReceiptTarget(room, liveEnd, selfUserId)
      : null;
    const liveEndReceiptId = receiptTarget?.getId() ?? null;
    if (!selfUserId) {
      return {
        hasUnread: false,
        isReceiptBehind: false,
        readUpToId: null,
        firstUnreadId: null,
        liveEndId,
        liveEndReceiptId,
      };
    }
    // Like Element's TimelinePanel, the receipt the homeserver has: not the
    // one the SDK assumes from the person's own events, nor this session's
    // before its echo.
    const serverReceiptId = room.getEventReadUpTo(selfUserId, true);
    const serverReceiptIndex = serverReceiptId
      ? liveEvents.findIndex((event) => event.getId() === serverReceiptId)
      : -1;
    const isReceiptBehind =
      receiptTarget !== null &&
      liveEvents.indexOf(receiptTarget) > serverReceiptIndex;

    const fullyReadContent = room
      .getAccountData(EventType.FullyRead)
      ?.getContent<{ event_id?: unknown }>();
    // getEventReadUpTo discards receipts whose event is not loaded. Keep their
    // real IDs so navigation can still load the conversation around them.
    const receiptIds = [ReceiptType.Read, ReceiptType.ReadPrivate]
      .map((type) => room.getReadReceiptForUserId(selfUserId, true, type))
      .filter(
        (receipt) =>
          receipt &&
          (!receipt.data.thread_id ||
            receipt.data.thread_id === MAIN_ROOM_TIMELINE),
      )
      .map((receipt) => receipt?.eventId);
    // Like Element: `m.fully_read` first, then the receipts. A write from this
    // session stays authoritative until /sync echoes it back. Last, the
    // receipt the SDK synthesizes for the person's own latest event (their
    // join, or a message they sent): Element's TimelinePanel starts from it
    // when nothing was read yet, so a conversation joined but never read still
    // has a boundary.
    const markers = [
      this.confirmedMainReadBoundaries.get(chatId),
      typeof fullyReadContent?.event_id === "string"
        ? fullyReadContent.event_id
        : undefined,
      ...receiptIds,
      room.getEventReadUpTo(selfUserId) ?? undefined,
    ].filter((eventId): eventId is string => Boolean(eventId));
    const markerIndex = Math.max(
      -1,
      ...markers.map((eventId) =>
        liveEvents.findIndex((event) => event.getId() === eventId),
      ),
    );

    let readUpToId: string | null;
    let firstUnreadId: string | null;
    let hasUnread: boolean;
    if (markerIndex >= 0) {
      readUpToId = liveEvents[markerIndex].getId() ?? null;
      firstUnreadId =
        liveEvents
          .slice(markerIndex + 1)
          .find((event) =>
            this.isEligibleMainTimelineUnread(event, room, selfUserId),
          )
          ?.getId() ?? null;
      hasUnread = firstUnreadId !== null;
    } else {
      readUpToId = markers[0] ?? null;
      firstUnreadId = null;
      hasUnread = computeRoomUnread(room, selfUserId);
    }
    return {
      hasUnread,
      isReceiptBehind,
      readUpToId,
      firstUnreadId,
      liveEndId,
      liveEndReceiptId,
    };
  }

  /** Resolves a connected client for Matrix-only operations. */
  private requireClient(method: string): MatrixClient {
    this.assertOwner();
    const mx = this.mx;
    if (!mx) {
      throw new Error(`MatrixDriver.${method}: client is not connected.`);
    }
    return mx;
  }

  private prepareRoom(mx: MatrixClient, room: Room) {
    const generation = this.clientGeneration;
    return this.track(
      prepareRoomSecurity(mx, room, this.clientAbort.signal, () => {
        this.assertOwner();
        if (generation !== this.clientGeneration || this.mx !== mx)
          throw new Error("Matrix client replaced.");
      }),
    );
  }

  private async guardSend(mx: MatrixClient, room: Room): Promise<void> {
    const encryption = await this.prepareRoom(mx, room);
    this.assertOwner();
    if (this.mx !== mx) throw new Error("Matrix client replaced.");
    if (encryption === "encrypted") {
      // Check local SDK trust before every send, from a recent inspection.
      // Server refreshes belong to setup/reconnect/security events, not the
      // normal message round trip.
      await this.security?.assertCanSend();
      this.assertOwner();
      if (this.mx !== mx || !this.securitySnapshot.canSendEncrypted) {
        throw new ChatSecuritySendError("not-ready");
      }
    }
  }

  private async sendContent<T>(
    mx: MatrixClient,
    room: Room,
    send: () => Promise<T>,
  ): Promise<T> {
    try {
      await this.guardSend(mx, room);
      // Once the server accepts a write, retiring the client must not turn it
      // into a failed send and invite a duplicate retry.
      return await this.track(send());
    } catch (error) {
      if (roomSecurity(room) === "encrypted") throw securitySendError(error);
      throw error;
    }
  }

  /** Resolves a connected client and a known room for Matrix-only operations. */
  private requireRoom(
    method: string,
    chatId: string,
  ): { mx: MatrixClient; room: Room } {
    const mx = this.requireClient(method);
    const room = mx.getRoom(chatId);
    if (!room) {
      throw new Error(`MatrixDriver.${method}: room "${chatId}" not found.`);
    }
    return { mx, room };
  }

  /** Resolves an active message on the main timeline or inside one thread. */
  private async requireMessage(
    method:
      | "editChatMessage"
      | "deleteChatMessage"
      | "toggleChatReaction"
      | "toggleChatThreadReaction",
    {
      chatId,
      messageId,
      threadId,
    }: Pick<EditChatMessageParams, "chatId" | "messageId" | "threadId">,
  ): Promise<{ mx: MatrixClient; room: Room; event: MatrixEvent }> {
    const { mx, room } = this.requireRoom(method, chatId);
    const thread = threadId ? room.getThread(threadId) : undefined;
    let event =
      thread?.findEventById(messageId) ??
      (messageId === thread?.id ? thread.rootEvent : undefined) ??
      room.findEventById(messageId) ??
      room.getPendingEvent(messageId);
    // The send response can reach our cache before the SDK has indexed the
    // reply in its thread. A local echo can also still have SENT status, which
    // the SDK rejects for redaction. Resolve the confirmed server event then.
    if ((!event || event.status !== null) && messageId.startsWith("$")) {
      const rawEvent = await mx.fetchRoomEvent(chatId, messageId);
      event = mx.getEventMapper({ decrypt: false })({
        ...rawEvent,
        room_id: chatId,
      });
    }
    if (event) {
      await mx.decryptEventIfNeeded(event);
    }
    const validTarget = threadId
      ? Boolean(
          event &&
          isMessageEvent(event) &&
          (event.getId() === threadId ||
            threadReplyRootId(event, room) === threadId),
        )
      : Boolean(event && isMainTimelineMessage(event, room));
    if (!event || !validTarget) {
      throw new Error(
        `MatrixDriver.${method}: message "${messageId}" not found${
          threadId ? ` in thread "${threadId}"` : " on the main timeline"
        }.`,
      );
    }
    if (event.isRedacted()) {
      throw new Error(
        `MatrixDriver.${method}: message "${messageId}" is already deleted.`,
      );
    }
    return { mx, room, event };
  }

  /** Adds or removes the current user's annotation on one Matrix message. */
  private async toggleReactionOnMessage(
    method: "toggleChatReaction" | "toggleChatThreadReaction",
    chatId: string,
    messageId: string,
    emoji: string,
    threadId?: string,
  ): Promise<ChatMessage> {
    this.reactionToggledAt.set(messageId, performance.now());
    try {
      return await this.sendReactionToggle(
        method,
        chatId,
        messageId,
        emoji,
        threadId,
      );
    } finally {
      // Answers asked while the toggle was in flight may predate it too.
      this.reactionToggledAt.set(messageId, performance.now());
    }
  }

  private async sendReactionToggle(
    method: "toggleChatReaction" | "toggleChatThreadReaction",
    chatId: string,
    messageId: string,
    emoji: string,
    threadId?: string,
  ): Promise<ChatMessage> {
    const {
      mx,
      room,
      event: target,
    } = await this.requireMessage(method, {
      chatId,
      messageId,
      threadId,
    });
    const selfUserId = mx.getUserId();
    if (!selfUserId) {
      throw new Error(`MatrixDriver.${method}: connected user is not known.`);
    }

    const snapshot = await fetchReactionSnapshot(
      mx,
      chatId,
      messageId,
      selfUserId,
    );
    const previousReactions = snapshot.reactions;
    const ownReactions = ownReactionEvents(snapshot.events, emoji, selfUserId);

    if (ownReactions.length > 0) {
      const eventIds = [
        ...new Set(
          ownReactions
            .map((event) => event.getId())
            .filter((eventId): eventId is string => Boolean(eventId)),
        ),
      ];
      if (eventIds.length === 0) {
        throw new Error(
          "MatrixDriver.toggleChatReaction: own reaction has no event id.",
        );
      }
      await Promise.all(
        eventIds.map((eventId) =>
          threadId
            ? mx.redactEvent(chatId, threadId, eventId)
            : mx.redactEvent(chatId, eventId),
        ),
      );
    } else {
      const key = emojiToCodepoints(emoji);
      if (
        previousReactions.some(
          (reaction) =>
            reaction.reactedByMe && emojiToCodepoints(reaction.emoji) === key,
        )
      ) {
        throw new Error(
          "MatrixDriver.toggleChatReaction: own annotation is missing from the relation store.",
        );
      }
      // Annotated: an untyped literal widens `rel_type` to `RelationType`, which
      // no `sendEvent` overload accepts.
      const content: ReactionEventContent = {
        "m.relates_to": {
          rel_type: RelationType.Annotation,
          event_id: messageId,
          key: emoji,
        },
      };
      // The SDK never encrypts reactions, so unlike messages they do not wait
      // for this device to be ready to encrypt; Element does not either.
      await (threadId
        ? mx.sendEvent(chatId, threadId, EventType.Reaction, content)
        : mx.sendEvent(chatId, EventType.Reaction, content));
    }

    return {
      ...matrixEventToChatMessage(target, room, selfUserId),
      reactions: toggleReaction(
        previousReactions,
        emoji,
        reactionSenderFor(room, selfUserId, selfUserId),
      ),
    };
  }

  /** Toggles a reaction on a main-timeline message. */
  async toggleChatReaction({
    chatId,
    messageId,
    emoji,
  }: ToggleChatReactionParams): Promise<ChatMessage> {
    return this.toggleReactionOnMessage(
      "toggleChatReaction",
      chatId,
      messageId,
      emoji,
    );
  }

  /** Toggles a reaction on a root or reply inside a Matrix thread. */
  async toggleChatThreadReaction({
    chatId,
    threadId,
    messageId,
    emoji,
  }: ToggleChatThreadReactionParams): Promise<ChatMessage> {
    return this.toggleReactionOnMessage(
      "toggleChatThreadReaction",
      chatId,
      messageId,
      emoji,
      threadId,
    );
  }

  /**
   * Waits for the end of the SDK's first load of a thread's latest replies,
   * which it starts on its own when it builds the thread. A load that ended
   * without them is not waited for again.
   */
  private waitForThreadInit(thread: Thread): Promise<void> {
    if (thread.initialEventsFetched || this.settledThreadInits.has(thread)) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        window.clearTimeout(timeout);
        thread.off(ThreadEvent.Update, done);
        this.settledThreadInits.add(thread);
        resolve();
      };
      const timeout = window.setTimeout(done, THREAD_INIT_TIMEOUT_MS);
      thread.on(ThreadEvent.Update, done);
    });
  }

  /**
   * Pages the replies before the thread's oldest loaded ones, unless that
   * page's token was already asked for (`seenTokens`). Without a token (the
   * SDK's first load has not run, or failed), the server starts from the
   * latest reply: the SDK skips the replies it holds and puts the older ones
   * before them. Returns whether a page was loaded: none is once the
   * homeserver lost the root, and the replies already received stay shown.
   */
  private async pageOlderThreadReplies(
    mx: MatrixClient,
    thread: Thread,
    limit: number,
    seenTokens: Set<string | null>,
  ): Promise<boolean> {
    const timeline = oldestThreadTimeline(thread);
    const token = timeline.getPaginationToken(EventTimeline.BACKWARDS);
    if (seenTokens.has(token)) {
      return false;
    }
    seenTokens.add(token);
    try {
      await mx.paginateEventTimeline(timeline, { backwards: true, limit });
    } catch (error) {
      const isRootLost =
        error instanceof MatrixError && error.httpStatus === 404;
      if (!isRootLost || sortedThreadReplyEvents(thread).length === 0) {
        throw error;
      }
      markThreadRootLost(thread);
      return false;
    }
    return true;
  }

  /**
   * Back-paginates a thread until it holds its latest replies, as Element's
   * thread view opens at the bottom: older replies load while scrolling up.
   * A failure reaches the thread view and its Retry.
   */
  private async loadLatestThreadReplies(
    mx: MatrixClient,
    thread: Thread,
  ): Promise<void> {
    await this.waitForThreadInit(thread);
    const seenTokens = new Set<string | null>();
    while (
      sortedThreadReplyEvents(thread).length < INITIAL_THREAD_REPLIES &&
      hasOlderThreadReplies(thread) &&
      (await this.pageOlderThreadReplies(
        mx,
        thread,
        INITIAL_THREAD_REPLIES,
        seenTokens,
      ))
    ) {
      // Each page adds the replies before the loaded ones.
    }
  }

  /**
   * Loads the page of replies before the loaded ones. A page can bring none:
   * without a token it starts from the latest replies, already loaded.
   */
  override async loadOlderChatThreadReplies({
    chatId,
    threadId,
  }: GetChatThreadParams): Promise<void> {
    const { mx, room } = this.requireRoom("loadOlderChatThreadReplies", chatId);
    const thread = room.getThread(threadId);
    if (!thread) {
      return;
    }
    const loaded = sortedThreadReplyEvents(thread).length;
    const seenTokens = new Set<string | null>();
    while (
      sortedThreadReplyEvents(thread).length === loaded &&
      hasOlderThreadReplies(thread) &&
      (await this.pageOlderThreadReplies(
        mx,
        thread,
        DEFAULT_CHAT_PAGE_SIZE,
        seenTokens,
      ))
    ) {
      // Pages until one brings older replies, or the root.
    }
  }

  /**
   * Loads the first page of the server-side room thread list once, as
   * Element's thread panel does: older pages load while scrolling, through
   * `loadMoreChatThreads`.
   */
  private loadRoomThreads(room: Room): Promise<void> {
    let load = this.roomThreadLoads.get(room);
    if (!load) {
      load = (async () => {
        // Must run before the first `fetchRoomThreads()`: without these
        // timeline sets the SDK skips `/threads` yet still marks the room's
        // threads ready, leaving `getThreads()` to the roots found in the
        // loaded main timeline.
        await room.createThreadsTimelineSets();
        await room.fetchRoomThreads();
      })();
      this.roomThreadLoads.set(room, load);
      // The next caller retries a failed load.
      void load.catch(() => this.roomThreadLoads.delete(room));
    }
    return load;
  }

  /** The server-side thread list, extended backwards page by page. */
  private roomThreadListTimeline(room: Room): EventTimeline | undefined {
    return room.threadsTimelineSets[0]?.getLiveTimeline();
  }

  private hasMoreRoomThreads(room: Room): boolean {
    return Boolean(
      this.roomThreadListTimeline(room)?.getPaginationToken(
        EventTimeline.BACKWARDS,
      ),
    );
  }

  /**
   * The room threads loaded so far, ordered by their latest reply. While
   * older pages remain, a thread known from elsewhere (the main timeline, a
   * thread opened directly) and older than the loaded pages waits for its
   * page, so a new page never lands above it.
   */
  async getChatThreads(chatId: string): Promise<ChatThread[]> {
    const { mx, room } = this.requireRoom("getChatThreads", chatId);
    await this.loadRoomThreads(room);
    const threads = this.mapRoomThreads(mx, room);
    if (!this.hasMoreRoomThreads(room)) {
      return threads;
    }
    const listedIds = new Set(
      this.roomThreadListTimeline(room)
        ?.getEvents()
        .map((event) => event.getId()),
    );
    const oldestListed = threads.findLast((thread) => listedIds.has(thread.id));
    return oldestListed
      ? threads.filter(
          (thread) => thread.lastReplyAt >= oldestListed.lastReplyAt,
        )
      : threads;
  }

  override async hasMoreChatThreads(chatId: string): Promise<boolean> {
    const { room } = this.requireRoom("hasMoreChatThreads", chatId);
    await this.loadRoomThreads(room);
    return this.hasMoreRoomThreads(room);
  }

  /** Loads the next page of the server-side thread list. */
  override async loadMoreChatThreads(chatId: string): Promise<void> {
    const { mx, room } = this.requireRoom("loadMoreChatThreads", chatId);
    await this.loadRoomThreads(room);
    const timeline = this.roomThreadListTimeline(room);
    if (!timeline || !this.hasMoreRoomThreads(room)) {
      return;
    }
    await mx.paginateEventTimeline(timeline, {
      backwards: true,
      limit: DEFAULT_CHAT_PAGE_SIZE,
    });
  }

  /**
   * Unread threads from memory, as Element's room thread indicator reads
   * them: the threads the client knows and the homeserver's per-thread
   * notification counts. The thread list only loads with the threads panel,
   * so an unread thread missing from memory is not listed.
   */
  async getChatUnreadThreads(chatId: string): Promise<ChatThread[]> {
    const { mx, room } = this.requireRoom("getChatUnreadThreads", chatId);
    return this.mapRoomThreads(mx, room).filter(
      (thread) => thread.unreadCount > 0,
    );
  }

  /** The room threads in memory, ordered by their latest reply. */
  private mapRoomThreads(mx: MatrixClient, room: Room): ChatThread[] {
    const selfUserId = mx.getUserId() ?? undefined;
    return room
      .getThreads()
      .map((thread) => threadToChatThread(room, thread, selfUserId))
      .sort((left, right) => right.lastReplyAt.localeCompare(left.lastReplyAt));
  }

  /**
   * Root + the replies loaded so far, the latest ones first, with a
   * receipt-derived first-unread boundary among them.
   */
  async getChatThread({
    chatId,
    threadId,
  }: GetChatThreadParams): Promise<ChatThreadDetail> {
    const { mx, room } = this.requireRoom("getChatThread", chatId);
    const thread =
      room.getThread(threadId) ??
      (await this.createThreadFromRoot(mx, room, threadId));
    const selfUserId = mx.getUserId() ?? undefined;
    if (!thread) {
      // The SDK removes a thread when its last reply is redacted. Keep the
      // opened composer usable with its root, without restoring deleted replies.
      const rootEvent = room.findEventById(threadId);
      if (!rootEvent || !isMainTimelineMessage(rootEvent, room)) {
        throw new Error(
          `MatrixDriver.getChatThread: thread "${threadId}" not found in room "${chatId}".`,
        );
      }
      return {
        id: threadId,
        rootMessageId: threadId,
        messages: [matrixEventToChatMessage(rootEvent, room, selfUserId)],
        authors: buildAuthors(room, [rootEvent], selfUserId),
        firstUnreadIndex: null,
      };
    }
    await this.loadLatestThreadReplies(mx, thread);
    const detail = threadToChatThreadDetail(room, thread, selfUserId);
    const replies = sortedThreadReplyEvents(thread);
    const events = thread.rootEvent ? [thread.rootEvent, ...replies] : replies;
    // Detail reloads map every reply again: check each one's reactions once,
    // when it first loads, as the main timeline checks its pages.
    const unchecked = events.flatMap((event, index) =>
      this.checkedThreadReactions.has(event)
        ? []
        : [{ event, message: detail.messages[index] }],
    );
    unchecked.forEach(({ event }) => this.checkedThreadReactions.add(event));
    this.checkPageReactions(
      mx,
      room,
      unchecked.map(({ event }) => event),
      unchecked.map(({ message }) => message),
      selfUserId,
    );
    return detail;
  }

  /**
   * Builds a thread the SDK does not know yet from its root, as Element's
   * thread view does, instead of loading the whole thread list to find it.
   * The root comes from the homeserver, whose summary tells whether replies
   * remain: a root in memory can miss replies sent during a sync gap, or still
   * count replies deleted since. Resolves `undefined` without any reply.
   */
  private async createThreadFromRoot(
    mx: MatrixClient,
    room: Room,
    threadId: string,
  ): Promise<Thread | undefined> {
    const root = await mx.fetchRoomEvent(room.roomId, threadId);
    const summary = root.unsigned?.["m.relations"]?.[RelationType.Thread] as
      | { count?: number }
      | undefined;
    if (!summary?.count) {
      return undefined;
    }
    return (
      room.getThread(threadId) ??
      room.createThread(threadId, mx.getEventMapper()(root), [], true)
    );
  }

  /** Advances only this thread's receipt, as Element's thread view. */
  async markChatThreadRead({
    chatId,
    threadId,
  }: MarkChatThreadReadParams): Promise<void> {
    const { mx, room } = this.requireRoom("markChatThreadRead", chatId);
    const thread = room.getThread(threadId);
    if (!thread) {
      return;
    }
    this.clearThreadNotifications(mx, room, [thread]);
    await this.readThroughThread(mx, room, thread);
  }

  /**
   * Advances each known thread receipt independently: the threads in memory,
   * the ones the unread banner lists.
   */
  async markAllChatThreadsRead(chatId: string): Promise<void> {
    const { mx, room } = this.requireRoom("markAllChatThreadsRead", chatId);
    const threads = room.getThreads();
    this.clearThreadNotifications(mx, room, threads);
    await Promise.all(
      threads.map((thread) => this.readThroughThread(mx, room, thread)),
    );
  }

  /**
   * The event Element's thread view reads through (`TimelinePanel`
   * `getLastDisplayedEventIndex`): the latest one, including reactions and
   * edits that have no bubble, before the person's own trailing events and
   * unsent ones. Never the root, whose receipt belongs to the main timeline.
   */
  private threadReceiptTarget(
    thread: Thread,
    selfUserId: string,
  ): MatrixEvent | null {
    const isTarget = (event: MatrixEvent) =>
      event.status === null &&
      event.getSender() !== selfUserId &&
      threadIdForReceipt(event) === thread.id;
    // An uninitialised thread may only know its latest reply.
    const target =
      threadTimelineEvents(thread).findLast(isTarget) ?? thread.replyToEvent;
    return target && isTarget(target) ? target : null;
  }

  /**
   * Like Element (`TimelinePanel.shouldSendReadReceipt`), only moves the
   * receipt forward: the homeserver drops a receipt behind the one it has,
   * e.g. when Tchap already read through the trailing reactions.
   *
   * Compared with the person's own receipts in the thread, not
   * `thread.getEventReadUpTo`: until their first threaded receipt in the room,
   * the SDK takes every thread as read, so no receipt would ever be sent and
   * the homeserver would keep counting its replies.
   */
  private async readThroughThread(
    mx: MatrixClient,
    room: Room,
    thread: Thread,
  ): Promise<void> {
    const selfUserId = mx.getUserId();
    if (!selfUserId) {
      return;
    }
    const target = this.threadReceiptTarget(thread, selfUserId);
    const targetId = target?.getId();
    if (!target || !targetId) {
      return;
    }
    const isRead = [ReceiptType.Read, ReceiptType.ReadPrivate].some((type) => {
      const readId = thread.getReadReceiptForUserId(
        selfUserId,
        true,
        type,
      )?.eventId;
      if (!readId) {
        return false;
      }
      const ordering = room.compareEventOrdering(readId, targetId);
      return readId === targetId || (ordering !== null && ordering >= 0);
    });
    if (isRead) {
      return;
    }
    await mx.sendReadReceipt(target);
  }

  /**
   * Clears the thread notification counts as Element's
   * `clearRoomNotification` does. In an encrypted room the SDK counts them on
   * decryption and only a /sync of the room resets them, which never comes
   * when the homeserver already had the receipt: the thread stayed unread.
   * Runs before the receipts, so their local echo republishes cleared counts.
   */
  private clearThreadNotifications(
    mx: MatrixClient,
    room: Room,
    threads: Thread[],
  ): void {
    const notified = clearThreadNotificationCounts(room, threads);
    if (notified.length === 0) {
      return;
    }
    const selfUserId = mx.getUserId() ?? undefined;
    this.emit({
      type: "unread:changed",
      chatId: room.roomId,
      unread: this.roomUnread(room, selfUserId),
    });
    this.emit({
      type: "threads:changed",
      chatId: room.roomId,
      invalidateDetails: false,
    });
    for (const thread of notified) {
      if (thread.rootEvent) {
        this.emit({
          type: "message:updated",
          chatId: room.roomId,
          message: matrixEventToChatMessage(thread.rootEvent, room, selfUserId),
        });
      }
    }
  }

  /**
   * Marks the whole conversation read, threads included, as Element's
   * `clearRoomNotification` does: an unthreaded receipt on the latest event,
   * thread replies included. Receipts per thread would not do: until the
   * person's first threaded receipt in the room, the SDK takes every thread
   * as read, so `readThroughThread` sends none and the homeserver keeps
   * counting them.
   *
   * The main read marker also moves to the latest message, even when it
   * already covers it (it can rest on the person's own message while the
   * homeserver still counts notifications): the conversation then opens on
   * its latest messages.
   */
  async markChatRead(chatId: string): Promise<void> {
    const { mx, room } = this.requireRoom("markChatRead", chatId);
    const { liveEndId } = await this.getMainTimelineUnread(chatId);
    if (liveEndId) {
      await this.markChatReadThrough(chatId, liveEndId);
    }
    this.clearThreadNotifications(mx, room, room.getThreads());
    const latest = room.getLastLiveEvent();
    if (latest) {
      await mx.sendReadReceipt(latest, ReceiptType.Read, true);
    }
    await this.saveRoomVisit(mx, room);
  }

  async markChatReadThrough(chatId: string, eventId: string): Promise<void> {
    const { mx, room } = this.requireRoom("markChatReadThrough", chatId);
    let event = room.findEventById(eventId);
    if (!event) {
      await mx.getEventTimeline(room.getUnfilteredTimelineSet(), eventId);
      event = room.findEventById(eventId);
    }
    if (!event || !isMainTimelineMessage(event, room)) {
      throw new Error(
        `MatrixDriver.markChatReadThrough: event "${eventId}" is not a main-timeline message in room "${chatId}".`,
      );
    }

    const receiptTarget = this.mainReceiptTarget(room, event, mx.getUserId());
    const currentBoundary = this.confirmedMainReadBoundaries.get(chatId);
    if (currentBoundary) {
      const ordering = room.compareEventOrdering(currentBoundary, eventId);
      const currentEvent = room.findEventById(currentBoundary);
      if (
        currentBoundary === eventId ||
        (ordering !== null && ordering > 0) ||
        (ordering === null &&
          currentEvent !== undefined &&
          currentEvent.getTs() >= event.getTs())
      ) {
        if (currentBoundary === eventId && receiptTarget) {
          await mx.sendReadReceipt(receiptTarget);
        }
        return;
      }
    }

    // Keep `m.fully_read` and the main-thread receipt separate: the SDK's
    // receipt helper adds `thread_id: "main"`, so reading the room timeline
    // cannot accidentally consume unread replies inside threads.
    await mx.setRoomReadMarkers(chatId, eventId);
    this.confirmedMainReadBoundaries.set(chatId, eventId);
    this.emit({ type: "main-timeline-unread:changed", chatId });
    if (receiptTarget) {
      await mx.sendReadReceipt(receiptTarget);
    }
  }

  /**
   * The event a main-timeline receipt through `message` goes on, as Element's
   * TimelinePanel picks it: the last event of someone else that reading
   * through the message covers, the hidden ones right after it included, such
   * as a deletion. A room set to all messages counts those, and a receipt on
   * the message alone would leave the conversation unread. The person's own
   * events need no receipt, thread replies keep theirs, and a local echo
   * cannot take one. Null when no one else wrote.
   */
  private mainReceiptTarget(
    room: Room,
    message: MatrixEvent,
    selfUserId: string | null,
  ): MatrixEvent | null {
    const events = room.getLiveTimeline().getEvents();
    const index = events.findIndex(
      (event) => event.getId() === message.getId(),
    );
    if (index < 0) {
      return message;
    }
    // Reading through the message covers what follows it, up to the next
    // message of someone else or a local echo.
    let end = index + 1;
    while (
      end < events.length &&
      events[end].status === null &&
      !(
        isMainTimelineMessage(events[end], room) &&
        events[end].getSender() !== selfUserId
      )
    ) {
      end++;
    }
    return (
      events
        .slice(0, end)
        .findLast(
          (event) =>
            event.status === null &&
            Boolean(event.getId()) &&
            event.getSender() !== selfUserId &&
            !threadReplyRootId(event, room),
        ) ?? null
    );
  }

  /**
   * Sends a text (`m.text`) or file (`m.image` / `m.file`) message and resolves
   * with the final `ChatMessage`. The id is the REAL server event id, so the
   * composer hook replaces its optimistic bubble with a `/sync`-consistent
   * message (see {@link sendResponseToChatMessage}); the `/sync` echo of this
   * same event is suppressed as our own (see {@link isOwnEcho}), so it never
   * double-renders. The conversation rises in the list for free once the hook
   * invalidates it.
   */
  async sendChatMessage({
    chatId,
    attachment,
    transactionId,
    ...message
  }: SendChatMessageParams): Promise<ChatMessage> {
    const { mx, room } = this.requireRoom("sendChatMessage", chatId);
    const eventId = await this.sendRoomMessage(
      mx,
      room,
      null,
      message,
      attachment,
      transactionId,
    );
    return sendResponseToChatMessage(eventId, message, attachment);
  }

  /** Posts text or an uploaded file, at the room level or inside a thread. */
  private async sendRoomMessage(
    mx: MatrixClient,
    room: Room,
    threadId: string | null,
    message: ChatComposedMessage,
    attachment: ChatAttachment | undefined,
    transactionId?: string,
  ): Promise<string> {
    const chatId = room.roomId;
    if (attachment) {
      // A file uploaded in clear for an unencrypted room must never be posted
      // once the room turned encrypted (or was resolved as such afterwards).
      const source = attachment.source as MatrixAttachmentSource;
      if (!source.file && (await this.isRoomEncrypted(mx, chatId))) {
        throw new Error(
          "MatrixDriver: this conversation is encrypted; the file was uploaded unencrypted.",
        );
      }
    }
    // Sent again in this session: as in Element, the SDK sends its failed event
    // again, as it refuses a new one with the same transaction id. After a
    // reload that event is gone, and the id alone keeps the server from
    // recording the message twice.
    const failedEcho = transactionId && room.getEventForTxnId(transactionId);
    if (failedEcho && failedEcho.status === EventStatus.NOT_SENT) {
      const { event_id: eventId } = await this.sendContent(mx, room, () =>
        mx.resendEvent(failedEcho, room),
      );
      return eventId;
    }
    const content = attachment
      ? ({
          ...matrixAttachmentContent(attachment, message.content),
          ...matrixCaptionContent(message, mx.getUserId()),
        } as RoomMessageEventContent)
      : matrixTextContent(message, mx.getUserId());
    const { event_id: eventId } = await this.sendContent(mx, room, () =>
      mx.sendMessage(chatId, threadId, content, transactionId),
    );
    return eventId;
  }

  /**
   * Uploads a file to the homeserver media repository. In an encrypted room the
   * bytes are encrypted first and the key travels inside the (encrypted) event;
   * a large image also gets an encrypted thumbnail, as the server cannot make
   * one from bytes it cannot read. Without a room yet (New Chat draft) the file
   * is encrypted too: an encrypted attachment can be posted in any room, a
   * clear one cannot.
   */
  async uploadChatAttachment({
    chatId,
    file,
    signal,
    onProgress,
  }: UploadChatAttachmentParams): Promise<ChatAttachment> {
    const mx = chatId
      ? this.requireRoom("uploadChatAttachment", chatId).mx
      : this.requireClient("uploadChatAttachment");
    const maxSize = await this.getMediaUploadLimit(mx);
    if (maxSize !== null && file.size > maxSize) {
      throw new ChatAttachmentTooLargeError(maxSize);
    }
    const mimetype = file.type || "application/octet-stream";
    const [dimensions, isEncrypted] = await Promise.all([
      isInlineImage(mimetype) ? readImageDimensions(file) : undefined,
      chatId ? this.isRoomEncrypted(mx, chatId) : true,
    ]);
    const [encryption, thumbnail] = isEncrypted
      ? await Promise.all([
          encryptAttachment(await file.arrayBuffer()),
          dimensions &&
          needsThumbnail(mimetype, dimensions.width, dimensions.height)
            ? createEncryptedThumbnail(file)
            : null,
        ])
      : [null, null];
    signal?.throwIfAborted();

    const abortController = new AbortController();
    const abort = () => abortController.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const [{ content_uri: url }, thumbnailSource] = await Promise.all([
        mx.uploadContent(encryption ? new Blob([encryption.data]) : file, {
          name: file.name,
          type: encryption ? "application/octet-stream" : mimetype,
          // The name of an encrypted file must not leak in clear text.
          includeFilename: !encryption,
          abortController,
          progressHandler: ({ loaded, total }) =>
            onProgress?.(total > 0 ? loaded / total : 0),
        }),
        thumbnail ? uploadThumbnail(mx, thumbnail, abortController) : undefined,
      ]);
      const source: MatrixAttachmentSource = {
        url,
        ...(encryption ? { file: encryption.file } : {}),
        ...(thumbnailSource ? { thumbnail: thumbnailSource } : {}),
      };
      return {
        kind: dimensions ? "image" : "file",
        name: file.name || "file",
        mimetype,
        size: file.size,
        ...dimensions,
        source,
      };
    } catch (error) {
      // One transfer failed: stop the other one.
      abortController.abort();
      throw error;
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }

  /**
   * Fetches an attachment, or for `preview` a thumbnail sized for the
   * timeline: the server's for a clear image, the sender's for an encrypted
   * one. The original is the fallback when no thumbnail can be had.
   */
  async downloadChatAttachment({
    attachment,
    variant = "original",
    signal,
  }: DownloadChatAttachmentParams): Promise<Blob> {
    const mx = this.requireClient("downloadChatAttachment");
    const source = attachment.source as MatrixAttachmentSource;
    if (
      variant === "preview" &&
      attachment.kind === "image" &&
      needsThumbnail(attachment.mimetype, attachment.width, attachment.height)
    ) {
      try {
        if (!source.file) {
          return await fetchServerThumbnail(mx, source.url, signal);
        }
        if (source.thumbnail) {
          return await fetchMedia(
            mx,
            source.thumbnail,
            source.thumbnail.info?.mimetype ?? "",
            signal,
          );
        }
      } catch {
        // Thumbnails are best effort: the server may not have generated one.
        signal?.throwIfAborted();
      }
    }
    return fetchMedia(mx, source, attachment.mimetype, signal);
  }

  async getChatAvatar({
    avatarUrl,
    size,
    signal,
  }: GetChatAvatarParams): Promise<Blob> {
    const mx = this.requireClient("getChatAvatar");
    return fetchAvatarThumbnail(mx, avatarUrl, size, signal);
  }

  /**
   * As Element's ReplyChain: the quoted event from the room when it is loaded,
   * otherwise loaded through the context API, which also brings its sender's
   * profile. Throws when the homeserver does not give it.
   */
  override async getQuotedChatMessage({
    chatId,
    messageId,
  }: GetQuotedChatMessageParams): Promise<ChatQuotedMessage> {
    const { mx, room } = this.requireRoom("getQuotedChatMessage", chatId);
    let event = room.findEventById(messageId);
    if (!event) {
      const timeline = await mx.getEventTimeline(
        room.getUnfilteredTimelineSet(),
        messageId,
      );
      event = room.findEventById(messageId);
      // The SDK gives no timeline for a thread reply, which the room's cannot
      // hold: fetch it on its own, as Element resolves a link to one. Loading
      // it in the thread's timeline instead would split the one its view
      // paginates.
      if (!event && !timeline) {
        const rawEvent = await mx.fetchRoomEvent(chatId, messageId);
        event = mx.getEventMapper({ decrypt: false })({
          ...rawEvent,
          room_id: chatId,
        });
      }
    }
    if (!event) {
      throw new Error(
        `MatrixDriver.getQuotedChatMessage: message "${messageId}" not found in room "${chatId}".`,
      );
    }
    // A key still missing leaves the message unavailable, not the request.
    await mx.decryptEventIfNeeded(event).catch(() => {});
    const selfUserId = mx.getUserId() ?? undefined;
    const threadId = threadReplyRootId(event, room);
    return {
      message: matrixEventToChatMessage(event, room, selfUserId),
      author: authorForSender(
        room,
        event.getSender() ?? "",
        selfUserId,
        event.sender,
      ),
      ...(threadId ? { threadId } : {}),
    };
  }

  /**
   * Largest file this account accepts: the Hub's own limit (`maxUploadSize`
   * setting), lowered to the homeserver's `m.upload.size` when smaller.
   */
  private async getMediaUploadLimit(mx: MatrixClient): Promise<number | null> {
    this.mediaUploadLimit ??= mx
      .getMediaConfig(true)
      .then((config) => config["m.upload.size"] ?? null)
      .catch(() => {
        // Unknown limit: let the upload itself report a refusal, and retry
        // reading the configuration on the next file.
        this.mediaUploadLimit = null;
        return null;
      });
    const serverLimit = await this.mediaUploadLimit;
    const limits = [serverLimit, this.settings.maxUploadSize].filter(
      (limit): limit is number => typeof limit === "number" && limit > 0,
    );
    return limits.length > 0 ? Math.min(...limits) : null;
  }

  private async isRoomEncrypted(
    mx: MatrixClient,
    roomId: string,
  ): Promise<boolean> {
    const crypto = mx.getCrypto();
    if (crypto) {
      return crypto.isEncryptionEnabledInRoom(roomId);
    }
    return Boolean(mx.getRoom(roomId)?.hasEncryptionStateEvent());
  }

  /** Sends an `m.replace` relation targeting the stable original event id. */
  async editChatMessage({
    chatId,
    messageId,
    threadId,
    ...message
  }: EditChatMessageParams): Promise<ChatMessage> {
    const { mx, room, event } = await this.requireMessage("editChatMessage", {
      chatId,
      messageId,
      threadId,
    });
    const selfUserId = mx.getUserId();
    if (!selfUserId || event.getSender() !== selfUserId) {
      throw new Error(
        "MatrixDriver.editChatMessage: only the message author can edit it.",
      );
    }
    if (event.getContent<{ msgtype?: string }>().msgtype !== MsgType.Text) {
      throw new Error(
        "MatrixDriver.editChatMessage: only text messages can be edited.",
      );
    }

    // The latest version: the SDK applies the last edit to the original.
    const editContent = matrixEditContent(
      message,
      messageId,
      event.getContent(),
      selfUserId,
    );
    await this.sendContent(mx, room, () =>
      threadId
        ? mx.sendMessage(chatId, threadId, editContent)
        : mx.sendMessage(chatId, editContent),
    );

    return {
      ...matrixEventToChatMessage(event, room, selfUserId),
      content: message.content,
      // Set even when absent: the original's formatting must not survive.
      htmlContent: message.htmlContent,
      isEdited: true,
    };
  }

  /** Redacts the event for every room member and returns its tombstone shape. */
  async deleteChatMessage({
    chatId,
    messageId,
    threadId,
  }: DeleteChatMessageParams): Promise<ChatMessage> {
    const { mx, room, event } = await this.requireMessage("deleteChatMessage", {
      chatId,
      messageId,
      threadId,
    });
    const selfUserId = mx.getUserId();
    if (
      !selfUserId ||
      !room.currentState.maySendRedactionForEvent(event, selfUserId)
    ) {
      throw new Error(
        "MatrixDriver.deleteChatMessage: the connected user cannot delete this message.",
      );
    }

    await (threadId
      ? mx.redactEvent(chatId, threadId, messageId)
      : mx.redactEvent(chatId, messageId));
    const message: ChatMessage = {
      ...matrixEventToChatMessage(event, room, selfUserId),
      content: "",
      reactions: [],
      isDeleted: true,
      isEdited: false,
      canEdit: false,
      canDelete: false,
    };
    return message;
  }

  async sendChatTyping({
    chatId,
    isTyping,
  }: SendChatTypingParams): Promise<void> {
    const mx = this.requireClient("sendChatTyping");
    await mx.sendTyping(chatId, isTyping, MATRIX_TYPING_TIMEOUT_MS);
  }

  /**
   * Shares the room key with the members' devices while the user types, as
   * Element does: the first message of a conversation no longer waits for the
   * member list, device queries and key sharing.
   */
  override prepareChatSend(chatId: string): void {
    const mx = this.mx;
    const room = mx?.getRoom(chatId);
    if (
      !mx ||
      !room ||
      roomSecurity(room) !== "encrypted" ||
      !this.securitySnapshot.canSendEncrypted
    )
      return;
    const now = Date.now();
    const preparedAt = this.encryptionPreparedAt.get(chatId) ?? 0;
    if (now - preparedAt < PREPARE_TO_ENCRYPT_INTERVAL_MS) return;
    this.encryptionPreparedAt.set(chatId, now);
    mx.getCrypto()?.prepareToEncrypt(room);
  }

  async sendChatThreadReply({
    chatId,
    threadId,
    attachment,
    transactionId,
    ...message
  }: SendChatThreadReplyParams): Promise<ChatThreadMutationResult> {
    const { mx, room } = this.requireRoom("sendChatThreadReply", chatId);
    if (!threadId.startsWith("$")) {
      throw new Error(
        `MatrixDriver.sendChatThreadReply: invalid Matrix thread id "${threadId}".`,
      );
    }
    const eventId = await this.sendRoomMessage(
      mx,
      room,
      threadId,
      message,
      attachment,
      transactionId,
    );
    this.sentThreadReplyEventIds.add(eventId);
    this.holdRepliedThread(room, threadId);
    return this.buildThreadMutationResult(
      mx,
      room,
      threadId,
      eventId,
      message,
      attachment,
    );
  }

  async startChatThread({
    chatId,
    rootMessageId,
    attachment,
    ...message
  }: StartChatThreadParams): Promise<ChatThreadMutationResult> {
    const { mx, room } = this.requireRoom("startChatThread", chatId);
    if (!rootMessageId.startsWith("$")) {
      throw new Error(
        `MatrixDriver.startChatThread: invalid Matrix root message id "${rootMessageId}".`,
      );
    }
    if (!room.findEventById(rootMessageId)) {
      throw new Error(
        `MatrixDriver.startChatThread: root message "${rootMessageId}" not found in room "${chatId}".`,
      );
    }
    const eventId = await this.sendRoomMessage(
      mx,
      room,
      rootMessageId,
      message,
      attachment,
    );
    this.sentThreadReplyEventIds.add(eventId);
    this.holdRepliedThread(room, rootMessageId);
    return this.buildThreadMutationResult(
      mx,
      room,
      rootMessageId,
      eventId,
      message,
      attachment,
    );
  }

  /**
   * Makes the SDK hold the thread a reply was just sent to, as Element's
   * thread view does. The SDK files its own echoes only into a thread it
   * already holds: without this, the replies of a thread started in this
   * session belong to no thread, and the root loses its summary as soon as it
   * is mapped again, on an edit for instance. Created once every reply sent
   * to it has its echo: the SDK would count one still on its way twice, among
   * the thread's events and as pending. It then loads the replies itself.
   */
  private holdRepliedThread(room: Room, threadId: string): void {
    const hold = (): boolean => {
      if (room.getThread(threadId)) {
        return true;
      }
      const sending = room.relations
        .getAllChildEventsForEvent(threadId)
        .some(
          (event) =>
            event.status !== null &&
            event.getRelation()?.rel_type === RelationType.Thread,
        );
      if (sending) {
        return false;
      }
      room.createThread(threadId, room.findEventById(threadId), [], true);
      return true;
    };
    if (hold()) {
      return;
    }
    const stop = () => {
      room.off(RoomEvent.LocalEchoUpdated, onEcho);
      clearTimeout(timeout);
    };
    const onEcho = () => {
      if (hold()) stop();
    };
    const timeout = setTimeout(stop, REPLIED_THREAD_HOLD_TIMEOUT_MS);
    room.on(RoomEvent.LocalEchoUpdated, onEcho);
  }

  /** Builds the exact cache payload expected by the optimistic thread hooks. */
  private buildThreadMutationResult(
    mx: MatrixClient,
    room: Room,
    rootMessageId: string,
    replyEventId: string,
    composed: ChatComposedMessage,
    attachment?: ChatAttachment,
  ): ChatThreadMutationResult {
    const selfUserId = mx.getUserId() ?? undefined;
    const message = sendResponseToChatMessage(
      replyEventId,
      composed,
      attachment,
    );
    const liveThread = room.getThread(rootMessageId);
    const rootEvent =
      liveThread?.rootEvent ?? room.findEventById(rootMessageId);
    if (!rootEvent) {
      throw new Error(
        `MatrixDriver.buildThreadMutationResult: root message "${rootMessageId}" not found.`,
      );
    }
    const previousReplyEvents = liveThread
      ? sortedThreadReplyEvents(liveThread).filter(
          (event) => event.status === null && event.getId() !== replyEventId,
        )
      : [];
    const replyCount = Math.max(
      liveThread ? threadReplyCount(liveThread) : 0,
      previousReplyEvents.length + 1,
    );
    if (liveThread) {
      rememberThreadReplyCount(liveThread, replyCount);
    }
    const rootMessage: ChatMessage = {
      ...matrixEventToChatMessage(rootEvent, room, selfUserId),
      thread: {
        id: rootMessageId,
        replyCount,
        unreadCount: 0,
      },
    };
    const previousReplies = previousReplyEvents.map((event) =>
      matrixEventToChatMessage(event, room, selfUserId),
    );
    const threadDetail: ChatThreadDetail = {
      id: rootMessageId,
      rootMessageId,
      messages: [rootMessage, ...previousReplies, message],
      authors: buildAuthors(
        room,
        [rootEvent, ...previousReplyEvents],
        selfUserId,
      ),
      firstUnreadIndex: null,
      hasOlderReplies: liveThread ? hasOlderThreadReplies(liveThread) : false,
    };
    const thread: ChatThread = {
      id: rootMessageId,
      rootMessageId,
      author: authorForSender(room, mx.getUserId() ?? "", selfUserId),
      lastReplyAt: message.timestamp,
      // Matches the event body other clients and `threadToChatThread` read.
      lastReplyPreview: composed.content || attachment?.name || "",
      replyCount,
      unreadCount: 0,
    };
    return { message, thread, threadDetail, rootMessage };
  }

  /**
   * Establishes the Matrix session and resolves with the connection state.
   * Called through `useChatConnection` (a React Query query), so retries,
   * caching and de-duplication are handled by React Query — no bespoke store.
   */
  connect(user: User | null | undefined): Promise<ChatConnectionState> {
    if (this.connectionWork) return this.connectionWork;
    const work = this.connectOwned(user);
    this.connectionWork = work;
    void work
      .finally(() => {
        if (this.connectionWork === work) this.connectionWork = null;
      })
      .catch(() => {});
    return work;
  }

  private async connectOwned(
    user: User | null | undefined,
  ): Promise<ChatConnectionState> {
    // The whole flow touches window/localStorage/IndexedDB. Static export has
    // no server runtime, but guard regardless.
    if (typeof window === "undefined") {
      return { status: "connecting", chatUser: null };
    }
    if (this.storageFailure)
      return this.storageFailedState(this.storageFailure);
    this.setStorageOwner(user);
    try {
      // Reserve credentials and sync storage before reading either. The crypto
      // lock is acquired later, once the stored Matrix device is identified.
      await this.ownership.acquire([
        `session:${this.key(STORAGE.user)}`,
        `sync:matrix-js-sdk:${this.key(SYNC_STORE_DB_NAME)}`,
      ]);
      this.assertOwner();
      return await this.connectSession(user);
    } catch (error) {
      // A store failing while connecting aborts the startup: the reload
      // screen, not that abort. The refetch the failure asks for joins this
      // attempt.
      if (this.storageFailure)
        return this.storageFailedState(this.storageFailure);
      if (error instanceof MatrixOwnershipError) {
        return { status: "blocked", chatUser: null, reason: error.reason };
      }
      if (error instanceof MatrixStorageContinuityError) {
        this.lostDeviceSession = true;
        return {
          status: "blocked",
          chatUser: null,
          reason: "storage-continuity",
          diagnostic: {
            check: error.check,
            ...(error.storesLeft && { stores_left: error.storesLeft }),
          },
        };
      }
      this.teardownClient();
      if (error instanceof MatrixSignInError) {
        return {
          status: "blocked",
          chatUser: null,
          reason: error.reason,
          detail: error.detail,
        };
      }
      // The stored session stays: the account works again once renewed.
      if (isExpiredAccountError(error)) {
        return { status: "blocked", chatUser: null, reason: "account-expired" };
      }
      throw error;
    }
  }

  private async connectSession(
    user: User | null | undefined,
  ): Promise<ChatConnectionState> {
    this.assertOwner();

    // 1. Returning user — credentials already persisted.
    const stored = this.readStoredJson<MatrixUserInterface>(STORAGE.user);
    if (stored) {
      if (
        this.serverNameFor(stored.homeserverUrl) === null ||
        !stored.mxId ||
        !stored.accessToken
      ) {
        throw new MatrixStorageContinuityError(
          "The saved session does not match the configured account.",
          "saved-session-mismatch",
        );
      }
      try {
        await this.bootstrapClient(stored);
        return { status: "connected", chatUser: toChatUser(stored) };
      } catch (error) {
        if (!isMatrixSessionInvalidError(error)) {
          // Network or storage failures do not revoke the session. Preserve its
          // credentials and keys instead of silently starting a new device.
          throw error;
        }
        await this.clearStoredSession(stored);
        if (!user?.email) {
          return { status: "idle", chatUser: null };
        }
        return this.beginSignIn(user.email);
      }
    }

    // 2. Back from the identity provider — finish the OIDC code exchange, or
    //    report its refusal. Restarting the login here would loop on a
    //    cancelled or rejected authorization.
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    const authorizationError = params.get("error");
    if (authorizationError && state) {
      if (sessionStorage.getItem(this.key(STORAGE.oidcState)) !== state) {
        return { status: "idle", chatUser: null };
      }
      sessionStorage.removeItem(this.key(STORAGE.oidcState));
      this.clearCallbackParams();
      throw new MatrixSignInError(
        "sign-in-failed",
        params.get("error_description") ?? authorizationError,
      );
    }
    if (code && state) {
      if (sessionStorage.getItem(this.key(STORAGE.oidcState)) !== state) {
        return { status: "idle", chatUser: null };
      }
      let matrixUser: MatrixUserInterface;
      this.emit({ type: "connection:progress", step: "signing-in" });
      try {
        matrixUser = await this.completeLogin(code, state);
      } finally {
        // An authorization code is single-use: a retry must not replay it.
        sessionStorage.removeItem(this.key(STORAGE.oidcState));
        this.clearCallbackParams();
      }
      await this.bootstrapClient(matrixUser, { justSignedIn: true });
      return {
        status: "connected",
        chatUser: toChatUser(matrixUser),
        justSignedIn: true,
      };
    }

    // 3. Nothing to go on yet — wait until the Hub user is known before
    //    redirecting away, so an anonymous first render does not bounce.
    if (!user?.email) {
      return { status: "idle", chatUser: null };
    }

    return this.beginSignIn(user.email);
  }

  override async replaceLostDeviceSession(
    user: User,
  ): Promise<ChatConnectionState> {
    this.assertOwner();
    if (!this.lostDeviceSession)
      throw new Error("This session does not require device replacement.");
    // Only this explicit recovery action abandons the unusable device session;
    // clearStoredSession keeps its crypto database available for recovery.
    await this.clearStoredSession();
    this.lostDeviceSession = false;
    return this.beginSignIn(user.email);
  }

  /**
   * Signs in to the fixed homeserver with the Hub email. A Tchap account waits
   * instead for the email the user types on the sign-in page (`signIn`).
   */
  private async beginSignIn(hubEmail: string): Promise<ChatConnectionState> {
    if (this.settings.discovery === "tchap-email") {
      return { status: "sign-in-required", chatUser: null };
    }
    const redirectTo = await this.startOidcFlow(
      this.settings.baseUrl,
      { clientId: this.settings.oidcClientId },
      hubEmail,
    );
    return { status: "connecting", chatUser: null, redirectTo };
  }

  /**
   * Finds the Tchap homeserver of the email typed by the user, then signs in
   * on its authentication service, which registers the OAuth client and shows
   * the email pre-filled. As in Tchap web, the external server is confirmed
   * first: mistyped email domains also lead there.
   */
  override async signIn(
    user: User,
    email: string,
    { externalConfirmed = false }: ChatSignInOptions = {},
  ): Promise<ChatSignInResult> {
    this.setStorageOwner(user);
    this.assertOwner();
    if (this.settings.discovery !== "tchap-email") {
      throw new Error("This account signs in with the Hub email.");
    }
    // The sign-in page receives the same address as the lookup.
    const address = normalizeTchapEmail(email);
    let homeserver: DiscoveredHomeserver;
    try {
      homeserver = await discoverTchapHomeserver(
        this.accountId,
        address,
        this.settings.homeservers,
      );
    } catch (error) {
      if (!(error instanceof TchapDiscoveryError)) throw error;
      throw new ChatSignInError(SIGN_IN_FAILURES[error.reason], error.message);
    }
    this.assertOwner();
    if (
      homeserver.serverName === this.settings.externalHomeserver &&
      !externalConfirmed
    ) {
      return { status: "confirm-external" };
    }
    const url = await this.startOidcFlow(
      homeserver.baseUrl,
      { clientName: this.settings.clientName },
      address,
    );
    return { status: "redirect", url };
  }

  private async startOidcFlow(
    baseUrl: string,
    client: OidcClient,
    loginHint: string,
  ): Promise<string> {
    const authUrl = await getOIDCAuthUrl(baseUrl, loginHint, client);
    this.assertOwner();
    const state = new URL(authUrl).searchParams.get("state");
    if (state) {
      sessionStorage.setItem(this.key(STORAGE.oidcState), state);
    }
    return authUrl;
  }

  /** Server name of a homeserver this account may use, `null` otherwise. */
  private serverNameFor(homeserverUrl: string): string | null {
    if (this.settings.discovery === "fixed") {
      return homeserverUrl === this.settings.baseUrl
        ? this.settings.serverName
        : null;
    }
    return (
      this.settings.homeservers.find(
        (serverName) => tchapHomeserverUrl(serverName) === homeserverUrl,
      ) ?? null
    );
  }

  private async completeLogin(
    code: string,
    state: string,
  ): Promise<MatrixUserInterface> {
    const oidc = await completeOidcLogin({ code, state });
    this.assertOwner();
    // The homeserver was chosen when the login started and comes back with the
    // authorization state; it must still belong to this account.
    const serverName = this.serverNameFor(oidc.homeserverUrl);
    if (serverName === null) {
      throw new MatrixSignInError("unknown-server", oidc.homeserverUrl);
    }
    const { user_id: mxId, device_id: deviceId } =
      await getUserIdFromAccessToken(oidc.accessToken, oidc.homeserverUrl);
    this.assertOwner();
    if (serverNameOfUserId(mxId) !== serverName) {
      throw new MatrixSignInError(
        "sign-in-failed",
        `${mxId} does not belong to ${serverName}.`,
      );
    }

    const matrixUser: MatrixUserInterface = {
      homeserverUrl: oidc.homeserverUrl,
      mxId,
      deviceId,
      accessToken: oidc.accessToken,
      refreshToken: oidc.refreshToken,
    };
    this.writeStoredJson(STORAGE.user, matrixUser);
    this.writeStoredJson(STORAGE.oidc, {
      clientId: oidc.clientId,
      issuer: oidc.issuer,
    } satisfies StoredOidc);
    return matrixUser;
  }

  /** Shares startup work and lets a failed projection be recreated on retry. */
  private async startConversationSearch(mx: MatrixClient): Promise<void> {
    if (this.conversationSearchStart) return this.conversationSearchStart;
    const database = this.conversationSearchDatabase;
    if (this.mx !== mx || !database || this.conversationSearch) return;
    const work = Promise.resolve().then(async () => {
      if (this.mx !== mx || this.conversationSearchDatabase !== database)
        return;
      let search: MatrixConversationSearch | undefined;
      try {
        search = new MatrixConversationSearch(
          mx,
          this.accountId,
          database,
          () => this.emit({ type: "search:changed" }),
          () => this.refreshJoinedRoomIds(mx),
        );
        this.conversationSearch = search;
        await search.start();
      } catch {
        if (this.conversationSearch === search) this.conversationSearch = null;
        search?.close();
      }
    });
    this.conversationSearchStart = work;
    try {
      await work;
    } finally {
      if (this.conversationSearchStart === work)
        this.conversationSearchStart = null;
    }
  }

  private async bootstrapClient(
    user: MatrixUserInterface,
    { justSignedIn = false } = {},
  ): Promise<void> {
    if (this.mx && this.mx.getUserId() === user.mxId) {
      await this.startConversationSearch(this.mx);
      return;
    }
    this.teardownClient();
    this.clientAbort = new AbortController();
    const generation = this.clientGeneration;
    const assertActive = () => {
      this.assertOwner();
      if (generation !== this.clientGeneration)
        throw new DOMException("Client replaced", "AbortError");
    };
    await Promise.allSettled([...this.pendingWork]);
    assertActive();
    await this.ownership.acquire([`crypto:${this.cryptoStoreDbName(user)}`]);
    assertActive();
    // A new sign-in has nothing cached. Nor has a saved session reloaded
    // before its first sync ended, which `onFullSync` reports.
    let isFirstSync = false;
    const onFirstSync = () => {
      if (isFirstSync) return;
      isFirstSync = true;
      this.emit({ type: "connection:progress", step: "preparing" });
    };
    if (justSignedIn) onFirstSync();
    const mx = await initClient(user, {
      assertActive,
      onFullSync: onFirstSync,
      syncStoreDbName: this.key(SYNC_STORE_DB_NAME),
      cryptoStoreDbName: this.cryptoStoreDbName(user),
      tokenRefresh: this.buildTokenRefresh(user),
      onStorageFailed: (failure) => this.onStorageFailed(failure, generation),
      onSyncStoreReady: async (client, joinedRoomIds) => {
        assertActive();
        this.mx = client;
        // The first conversation list reuses the startup `/joined_rooms`. A
        // membership change from the sync clears it for the next read.
        if (joinedRoomIds) this.joinedRoomIds = new Set(joinedRoomIds);
        this.security = new MatrixSecurity(
          client,
          this.settings,
          (snapshot) => {
            if (generation !== this.clientGeneration || this.disposed) return;
            this.securitySnapshot = snapshot;
            this.securityListeners.forEach((listener) => listener());
          },
        );
        // Before the first decryption, which the sync store can start.
        this.decryptionTracker = new MatrixDecryptionTracker(
          client,
          () => this.securitySnapshot.trust === "verified",
        );
        this.conversationSearchDatabase = this.searchStoreDbName(user);
        await this.startConversationSearch(client);
      },
    });
    if (generation !== this.clientGeneration) {
      await closeMatrixClient(mx);
      assertActive();
    }
    this.mx = mx;
    localStorage.removeItem(this.key("matrixRedactedThreads"));
    if (isFirstSync)
      this.emit({ type: "connection:progress", step: "loading-chats" });
    // Like Element, the chat opens at the first `Prepared`, which a warm start
    // emits from the IndexedDB cache before any network `/sync`. The bridge
    // attaches inside that event, so it observes the first network sync.
    await this.startClientOrFailOnLogout(mx, () => {
      if (this.mx === mx && generation === this.clientGeneration)
        this.attachSyncBridge(mx, generation);
    });
    if (generation !== this.clientGeneration) return;
    void this.security?.refresh();
    void mx
      .setDeviceDetails(user.deviceId!, {
        display_name: "LaSuite Tchap · navigateur",
      })
      .catch(() => {});
    if (this.joinedRoomIds)
      this.conversationSearch?.setJoinedRooms(this.joinedRoomIds);
    assertActive();
  }

  /**
   * Bridges Matrix `/sync` onto the generic event stream, once, for the
   * client's lifetime. The handlers fan out to whatever subscribers exist at
   * the time (an empty set is a harmless no-op). Live timeline events become
   * fine-grained `message:new` / `message:updated` (see
   * {@link timelineEventToChatEvent}); reactions are reconciled against the
   * server before their targeted patch; list membership changes and
   * reconnects stay coarse (`chats:changed`, per-room `chat:changed`).
   */
  private attachSyncBridge(mx: MatrixClient, generation: number): void {
    this.detachSync();
    const emitCurrent = (event: ChatEvent) => {
      if (
        this.mx === mx &&
        generation === this.clientGeneration &&
        !this.disposed
      )
        this.emit(event);
    };
    const detachIncomingEvents = subscribeToIncomingMatrixEvents(mx, (event) =>
      emitCurrent(event),
    );
    const selfUserId = mx.getUserId() ?? undefined;
    const emitUnread = (room: Room) =>
      emitCurrent({
        type: "unread:changed",
        chatId: room.roomId,
        unread: this.roomUnread(room, selfUserId),
      });
    const emitMainTimelineUnread = (room: Room) =>
      emitCurrent({
        type: "main-timeline-unread:changed",
        chatId: room.roomId,
      });
    /** Replaces the root bubble so its summary count / unread badge moves live. */
    const emitThreadRootUpdate = (thread: Thread) => {
      if (!thread.rootEvent) {
        return;
      }
      emitCurrent({
        type: "message:updated",
        chatId: thread.room.roomId,
        message: matrixEventToChatMessage(
          thread.rootEvent,
          thread.room,
          selfUserId,
        ),
      });
    };
    const emitThreadChanged = (thread: Thread, event?: MatrixEvent) => {
      // The optimistic mutation owns this session's local/remote echo.
      if (event && isOwnEcho(event, thread.room)) {
        return;
      }
      const roomId = thread.room.roomId;
      if (event && isThreadReplyMessage(event)) {
        // As Element's thread view, add the reply to its thread from memory.
        emitCurrent({
          type: "thread:reply",
          chatId: roomId,
          threadId: thread.id,
          message: matrixEventToChatMessage(event, thread.room, selfUserId),
          authors: buildAuthors(thread.room, [event], selfUserId),
        });
        emitCurrent({
          type: "threads:changed",
          chatId: roomId,
          invalidateDetails: false,
        });
      } else {
        emitCurrent({
          type: "threads:changed",
          chatId: roomId,
          threadId: thread.id,
        });
      }
      emitThreadRootUpdate(thread);
      emitUnread(thread.room);
    };
    const emitThreadsRefresh = (room: Room) => {
      const threads = room.getThreads();
      if (threads.length === 0) {
        return;
      }
      emitCurrent({ type: "threads:changed", chatId: room.roomId });
      threads.forEach((thread) => emitThreadRootUpdate(thread));
    };
    const pendingLiveThreadReplies = new Set<string>();
    const pendingRedactions = new WeakMap<
      MatrixEvent,
      {
        target: MatrixEvent;
        relationTargetId?: string;
        threadId?: string;
        thread?: Thread;
      }
    >();
    const scopedThreadReplyKey = (
      thread: Thread,
      event: MatrixEvent,
    ): string | undefined => {
      const eventKey = threadReplyEventKey(event);
      return eventKey
        ? `${thread.room.roomId}\u0000${thread.id}\u0000${eventKey}`
        : undefined;
    };
    /**
     * A thread reply this session sent: either still a local echo, or the remote
     * echo of an id the driver just wrote. Both are already on screen through the
     * optimistic mutation, so the bridge must stay silent.
     */
    const isOwnThreadEcho = (event: MatrixEvent, room: Room): boolean => {
      const eventId = event.getId();
      return (
        isOwnEcho(event, room) ||
        (eventId !== undefined && this.sentThreadReplyEventIds.has(eventId))
      );
    };
    const stopTypingForMessageAuthor = (room: Room, event: MatrixEvent) => {
      const sender = event.getSender();
      if (!sender || sender === selfUserId || event.isRedacted()) {
        return;
      }
      const member = room.getMember(sender);
      if (!member?.typing) {
        return;
      }
      // A message closes its author's current typing session. Synapse may
      // coalesce a very brief typing=false with the message, leaving the SDK
      // member at true and causing the next identical true snapshot to be
      // deduplicated. Reset the volatile SDK projection explicitly so the next
      // true is observable as a new session.
      member.typing = false;
      this.typingSignatures.delete(room.roomId);
      this.emitTyping(room);
    };
    const onTimeline = (
      event: MatrixEvent,
      room: Room | undefined,
      toStartOfTimeline: boolean | undefined,
      removed: boolean,
      data: IRoomTimelineData,
    ) => {
      // Backward-pagination history is served by `getChatMessages`, not the
      // live stream.
      if (!room || removed) {
        return;
      }
      // The Room also re-emits its thread list timelines, which re-add an old
      // root as "live" whenever its thread gets a reply. They carry no news.
      if (data.timeline.getTimelineSet().threadListType !== null) {
        return;
      }
      // The SDK leaves live events encrypted. Like Element's timeline, start
      // their decryption for whatever can reach the screen.
      if (event.isEncrypted() && !toStartOfTimeline) {
        void mx.decryptEventIfNeeded(event).catch(() => {});
      }
      if (
        data.liveEvent === true &&
        event.getType() === EventType.RoomMessage
      ) {
        stopTypingForMessageAuthor(room, event);
      }
      // The Room re-emits its thread timeline. Remember only real live events
      // here (the SDK explicitly labels backfill in `data.liveEvent`), then
      // publish after ThreadEvent.NewReply has refreshed thread metadata.
      if (
        !event.isThreadRoot &&
        event.getRelation()?.rel_type === RelationType.Thread
      ) {
        if (isOwnThreadEcho(event, room)) {
          return;
        }
        const threadId = event.threadRootId;
        const thread = threadId ? room.getThread(threadId) : null;
        if (thread) {
          const isLive = data.liveEvent === true;
          const isNew = observeThreadReply(thread, event, isLive);
          const replyKey = scopedThreadReplyKey(thread, event);
          if (isLive && isNew && replyKey) {
            pendingLiveThreadReplies.add(replyKey);
          }
        }
        return;
      }
      // Only events reaching a live end are news, as in Element: the room's,
      // or a thread's, where the SDK keeps reactions to thread replies.
      // History loaded around a read marker or a search result lands in
      // another timeline and must not refresh the list, unread state or
      // reactions.
      if (
        toStartOfTimeline ||
        data.timeline !== data.timeline.getTimelineSet().getLiveTimeline()
      ) {
        return;
      }
      // What moves a conversation up, as in Element, rereads the list: a room
      // setting, a poll, a call, or an edit or a deletion of the user. A new
      // message and a membership already do, through their own events.
      const isNewMessage =
        (event.getType() === EventType.RoomMessage ||
          event.getType() === EventType.RoomMessageEncrypted) &&
        !event.isRelation(RelationType.Replace);
      if (
        data.liveEvent === true &&
        !isNewMessage &&
        event.getType() !== EventType.RoomMember &&
        isListActivity(room, event, selfUserId)
      ) {
        emitCurrent({ type: "chats:changed" });
      }
      if (event.getType() === EventType.Reaction) {
        // The optimistic mutation owns this session's local/remote echo. Other
        // devices are reconciled against the homeserver because the SDK's
        // IndexedDB relation container may still hold an older local echo.
        if (isOwnEcho(event, room)) {
          return;
        }
        const relation = event.getRelation();
        if (
          relation?.rel_type !== RelationType.Annotation ||
          !relation.event_id
        ) {
          return;
        }
        const targetId = relation.event_id;
        const threadIdHint = threadReplyRootId(event, room);
        const askedAt = performance.now();
        void fetchReactionSnapshot(mx, room.roomId, targetId, selfUserId)
          .then((snapshot) => {
            if (
              this.mx !== mx ||
              this.isReactionToggledSince(targetId, askedAt)
            ) {
              return;
            }
            for (const chatEvent of reactionUpdateEventsForTarget(
              room,
              targetId,
              snapshot.reactions,
              threadIdHint,
            )) {
              emitCurrent(chatEvent);
            }
          })
          .catch(() => {
            if (this.mx === mx) {
              emitCurrent({ type: "chat:changed", chatId: room.roomId });
              const threadId =
                threadIdHint ?? room.getThread(targetId)?.id ?? undefined;
              if (threadId) {
                emitCurrent({
                  type: "threads:changed",
                  chatId: room.roomId,
                  threadId,
                });
              }
            }
          });
        return;
      }
      for (const chatEvent of timelineEventToChatEvent(
        event,
        room,
        selfUserId,
      )) {
        // As in Element, only what sync delivers is a new message: a warm
        // start replaying its cache and a forward pagination reaching the live
        // end add events the page reads already.
        if (chatEvent.type === "message:new" && data.liveEvent !== true) {
          continue;
        }
        emitCurrent(chatEvent);
      }
      emitUnread(room);
      emitMainTimelineUnread(room);
    };
    // A limited sync starts a new live timeline after a gap (a frozen tab, a
    // slow homeserver): the cached page ends before the gap and live messages
    // would land after it. Reload the room once that sync is processed, as
    // Element's TimelinePanel reloads its window on a reset.
    const resetRoomIds = new Set<string>();
    const onTimelineReset = (
      room: Room | undefined,
      timelineSet: EventTimelineSet,
      resetAllTimelines: boolean,
    ) => {
      if (room && timelineSet === room.getUnfilteredTimelineSet()) {
        resetRoomIds.add(room.roomId);
      }
      // The SDK's first load of a thread replaces the replies the thread view
      // may have loaded meanwhile: reload it, as Element's TimelinePanel
      // reloads its window. That load starts with a reset too, before the
      // thread counts as loaded; a reset after a gap reloads the whole room.
      const thread = timelineSet.thread;
      if (room && thread?.initialEventsFetched && resetAllTimelines) {
        emitCurrent({
          type: "threads:changed",
          chatId: room.roomId,
          threadId: thread.id,
        });
      }
    };
    const reloadResetRooms = () => {
      for (const roomId of resetRoomIds) {
        const room = mx.getRoom(roomId);
        emitCurrent({ type: "chat:changed", chatId: roomId });
        if (room) {
          emitUnread(room);
          emitMainTimelineUnread(room);
          emitThreadsRefresh(room);
        }
      }
      resetRoomIds.clear();
    };
    const onReceipt = (event: MatrixEvent, room: Room | undefined) => {
      if (!room || !receiptMentionsUser(event, selfUserId)) {
        return;
      }
      emitUnread(room);
      emitMainTimelineUnread(room);
      // A receipt only changes read state, as in Element's thread indicators:
      // the thread lists and root badges of the threads it reads, read from
      // memory. Open threads keep their messages.
      const threadIds = receiptThreadIds(event, selfUserId);
      if (threadIds !== "all" && threadIds.length === 0) {
        return;
      }
      emitCurrent({
        type: "threads:changed",
        chatId: room.roomId,
        invalidateDetails: false,
      });
      const threads =
        threadIds === "all"
          ? room.getThreads()
          : threadIds.flatMap((threadId) => room.getThread(threadId) ?? []);
      threads.forEach((thread) => emitThreadRootUpdate(thread));
    };
    const onReplaced = (event: MatrixEvent) => {
      const roomId = event.getRoomId();
      const room = roomId ? mx.getRoom(roomId) : null;
      if (!room || !isMessageEvent(event)) {
        return;
      }
      const replacement = event.replacingEvent();
      if (replacement && isUndecryptedEvent(replacement)) {
        // A refetched message gets a fresh, still-encrypted copy of its edit:
        // publishing now would replace the displayed text with a placeholder.
        // Wait for the copy's decryption, which the SDK does not re-emit on
        // the client when it re-maps an already known message.
        mx.reEmitter.reEmit(replacement, [MatrixEventEvent.Decrypted]);
        return;
      }
      const threadId = messageThreadId(event, room);
      emitCurrent({
        type: "message:updated",
        chatId: room.roomId,
        message: matrixEventToChatMessage(event, room, selfUserId),
        ...(threadId ? { threadId } : {}),
      });
      if (threadId) {
        emitCurrent({
          type: "threads:changed",
          chatId: room.roomId,
          invalidateDetails: false,
        });
      }
      emitMainTimelineUnread(room);
    };
    const onBeforeRedaction = (target: MatrixEvent, redaction: MatrixEvent) => {
      const eventId = target.getId();
      const targetRoomId = target.getRoomId();
      const targetRoom = targetRoomId ? mx.getRoom(targetRoomId) : null;
      const threadId = targetRoom
        ? messageThreadId(target, targetRoom)
        : undefined;
      const thread = threadId ? targetRoom?.getThread(threadId) : undefined;
      if (thread && eventId !== threadId && !redaction.status) {
        forgetThreadReply(thread, target);
      }
      pendingRedactions.set(redaction, {
        target,
        relationTargetId: target.getRelation()?.event_id,
        threadId,
        ...(thread ? { thread } : {}),
      });
    };
    const onRedaction = (
      redaction: MatrixEvent,
      room: Room,
      emittedThreadId?: string,
    ) => {
      const pending = pendingRedactions.get(redaction);
      const targetId = redaction.getAssociatedId();
      const target =
        pending?.target ?? (targetId ? room.findEventById(targetId) : null);
      const threadId = pending?.threadId ?? emittedThreadId;
      if (target?.getType() === EventType.RoomMessage) {
        // Route by the event's current SDK timeline. Confirmed reply redactions
        // have lost m.thread and now belong to the main timeline.
        const currentThreadId = messageThreadId(target, room);
        emitCurrent({
          type: "message:updated",
          chatId: room.roomId,
          message: matrixEventToChatMessage(target, room, selfUserId),
          ...(currentThreadId ? { threadId: currentThreadId } : {}),
        });
        queueMicrotask(() => {
          if (this.mx !== mx) {
            return;
          }
          // Let Thread.Delete finish before mapping its root or reloading the
          // detail. A moved own echo also needs to be loaded in the main cache.
          if (pending?.thread) {
            emitThreadRootUpdate(pending.thread);
          }
          emitCurrent({ type: "chat:changed", chatId: room.roomId });
          if (threadId) {
            emitCurrent({
              type: "threads:changed",
              chatId: room.roomId,
              threadId,
            });
          }
          emitUnread(room);
          emitMainTimelineUnread(room);
        });
        return;
      }
      // The optimistic mutation owns this session's reaction removal, as
      // `onTimeline` does for additions: a snapshot here could race a re-add.
      if (
        target?.getType() === EventType.Reaction &&
        isOwnEcho(redaction, room)
      ) {
        return;
      }
      if (
        target?.getType() === EventType.Reaction &&
        pending?.relationTargetId
      ) {
        void fetchReactionSnapshot(
          mx,
          room.roomId,
          pending.relationTargetId,
          selfUserId,
        )
          .then(({ reactions }) => {
            if (this.mx !== mx) {
              return;
            }
            reactionUpdateEventsForTarget(
              room,
              pending.relationTargetId!,
              reactions,
              threadId,
            ).forEach((chatEvent) => emitCurrent(chatEvent));
          })
          .catch(() => {
            if (this.mx === mx) {
              emitCurrent({ type: "chat:changed", chatId: room.roomId });
              if (threadId) {
                emitCurrent({
                  type: "threads:changed",
                  chatId: room.roomId,
                  threadId,
                });
              }
            }
          });
        return;
      }
      emitCurrent({ type: "chat:changed", chatId: room.roomId });
      emitMainTimelineUnread(room);
      if (threadId) {
        emitCurrent({ type: "threads:changed", chatId: room.roomId, threadId });
      }
    };
    const onRedactionCancelled = (_event: MatrixEvent, room: Room) => {
      emitCurrent({ type: "chat:changed", chatId: room.roomId });
      emitCurrent({ type: "threads:changed", chatId: room.roomId });
      emitMainTimelineUnread(room);
    };
    // One m.typing EDU updates members sequentially and can emit several
    // RoomMemberEvent.Typing callbacks. Batch them so Alice→Bob never exposes
    // a transient empty snapshot to React between those callbacks.
    const pendingTypingRoomIds = new Set<string>();
    let typingFlushQueued = false;
    const onTyping = (_event: MatrixEvent, member: RoomMember) => {
      pendingTypingRoomIds.add(member.roomId);
      if (typingFlushQueued) {
        return;
      }
      typingFlushQueued = true;
      queueMicrotask(() => {
        typingFlushQueued = false;
        if (this.mx !== mx) {
          pendingTypingRoomIds.clear();
          return;
        }
        pendingTypingRoomIds.forEach((roomId) => {
          const room = mx.getRoom(roomId);
          if (room) {
            this.emitTyping(room);
          }
        });
        pendingTypingRoomIds.clear();
      });
    };
    const onPowerLevel = (_event: MatrixEvent, member: RoomMember) => {
      if (member.userId !== selfUserId) {
        return;
      }
      emitCurrent({ type: "chat:changed", chatId: member.roomId });
      emitCurrent({ type: "threads:changed", chatId: member.roomId });
    };
    // Lazy-loading a room's members (setOutOfBandMembers) emits
    // RoomStateEvent.Members once per member, all in one task: thousands for a
    // large room. Like Element (RoomView throttles them, its room list ignores
    // them), batch them so each room publishes one change once the SDK is done.
    const pendingMemberRoomIds = new Set<string>();
    let membersFlushQueued = false;
    const onMembers = (
      _event: MatrixEvent,
      _state: unknown,
      member: RoomMember,
    ) => {
      pendingMemberRoomIds.add(member.roomId);
      if (membersFlushQueued) {
        return;
      }
      membersFlushQueued = true;
      queueMicrotask(() => {
        membersFlushQueued = false;
        const roomIds = [...pendingMemberRoomIds];
        pendingMemberRoomIds.clear();
        roomIds.forEach((chatId) =>
          emitCurrent({ type: "members:changed", chatId }),
        );
      });
    };
    // Membership events are applied before the SDK recalculates `room.name`.
    // Wait for this final signal before refreshing the conversation metadata,
    // otherwise a remote leave can leave the header/sidebar on the old DM name
    // until an unrelated event triggers another read.
    const onName = (room: Room) => {
      emitCurrent({ type: "chat:changed", chatId: room.roomId });
      emitCurrent({ type: "chats:changed" });
    };
    // A new room avatar is state, not a name or member change.
    const onRoomAvatar = (event: MatrixEvent) => {
      const roomId = event.getRoomId();
      if (event.getType() !== EventType.RoomAvatar || !roomId) return;
      emitCurrent({ type: "chat:changed", chatId: roomId });
      emitCurrent({ type: "chats:changed" });
    };
    const onTags = (_event: MatrixEvent, room: Room) => {
      const pending = this.pendingPlaces.get(room.roomId);
      // Even once it is written, an echo can have the new tag and the former.
      if (pending && isRoomPlace(room, pending.place)) {
        this.pendingPlaces.delete(room.roomId);
      }
      emitCurrent({ type: "tags:changed", chatId: room.roomId });
    };
    const onAccountData = (event: MatrixEvent, room: Room) => {
      const type = event.getType();
      if (type === EventType.FullyRead) {
        emitMainTimelineUnread(room);
      }
      if (type === MATRIX_HUB_VISIT) {
        const pending = this.pendingVisits.get(room.roomId);
        if (pending && isSameRoomVisit(pending, lastRoomVisit(room))) {
          this.pendingVisits.delete(room.roomId);
        }
      }
      if (
        type === EventType.MarkedUnread ||
        type === MATRIX_MARKED_UNREAD_UNSTABLE ||
        // A visit from another Hub session.
        type === MATRIX_HUB_VISIT
      ) {
        emitUnread(room);
      }
    };
    let seenPushRules: NotificationRulesSnapshot | null = mx.pushRules
      ? notificationRulesSnapshot(mx.pushRules)
      : null;
    /**
     * The chat caches only change through events: compares the rules with the
     * last ones seen and reports the rooms they change, whichever client did it.
     * A room with a write in progress keeps its former level until the write
     * ends, which calls this again.
     */
    const publishPushRuleChanges = () => {
      const rules = mx.pushRules;
      if (!rules) {
        return;
      }
      const next = notificationRulesSnapshot(rules);
      const previous = seenPushRules;
      seenPushRules = next;
      if (!previous) {
        emitCurrent({ type: "chats:changed" });
        return;
      }
      for (const roomId of roomsWithChangedLevel(previous, next)) {
        if (this.notificationLevelWrites.has(roomId)) {
          const former = previous.levels.get(roomId);
          if (former) next.levels.set(roomId, former);
          else next.levels.delete(roomId);
          continue;
        }
        emitCurrent({ type: "notification-level:changed", chatId: roomId });
        const room = mx.getRoom(roomId);
        if (room) {
          emitUnread(room);
          emitThreadsRefresh(room);
        }
      }
      if (hasInheritedLevelChanged(previous, next)) {
        // The rooms showing the inherited level: their own caches too.
        for (const room of mx.getVisibleRooms()) {
          if (readNotificationLevel(rules, room.roomId) === "default") {
            emitCurrent({
              type: "notification-level:changed",
              chatId: room.roomId,
            });
          }
        }
        emitCurrent({ type: "chats:changed" });
      }
    };
    this.publishPushRuleChanges = publishPushRuleChanges;
    const onClientAccountData = (event: MatrixEvent) => {
      const type = event.getType();
      if (type === EventType.PushRules) {
        publishPushRuleChanges();
      }
      // A write of this session reports its result once, at its end.
      if (
        (type === MATRIX_WEB_SETTINGS || type === MATRIX_HUB_CHAT_LIST) &&
        this.organisationWrites.count === 0
      ) {
        emitCurrent({ type: "sections:changed" });
      }
    };
    const onThreadNew = (thread: Thread, toStartOfTimeline: boolean) => {
      const reply = thread.replyToEvent ?? undefined;
      if (toStartOfTimeline || !reply) {
        return;
      }
      if (isOwnThreadEcho(reply, thread.room)) {
        return;
      }
      const replyKey = scopedThreadReplyKey(thread, reply);
      const wasPendingLive = Boolean(
        replyKey && pendingLiveThreadReplies.delete(replyKey),
      );
      if (wasPendingLive || observeThreadReply(thread, reply, true)) {
        emitThreadChanged(thread, reply);
      }
    };
    const onThreadReply = (thread: Thread, event: MatrixEvent) => {
      const replyKey = scopedThreadReplyKey(thread, event);
      if (replyKey && pendingLiveThreadReplies.delete(replyKey)) {
        emitThreadChanged(thread, event);
      }
    };
    /**
     * In an encrypted room the SDK counts a reply when it decrypts it. At
     * startup that can run before the thread has loaded the event its receipt
     * points at (a reaction Tchap read through): the read reply counts as
     * unread, and only a /sync of the room would reset it. Once the thread
     * has loaded, clear what its receipt already covers, like the SDK's
     * startup `fixupNotifications`.
     */
    const onThreadUpdate = (thread: Thread) => {
      const room = thread.room;
      // Its replies were not there to read until it loaded. Once per thread.
      const justLoaded =
        thread.initialEventsFetched && !loadedThreads.has(thread);
      if (justLoaded) {
        loadedThreads.add(thread);
      }
      if (
        !selfUserId ||
        !room.hasEncryptionStateEvent() ||
        !isThreadFullyRead(thread, selfUserId) ||
        clearThreadNotificationCounts(room, [thread]).length === 0
      ) {
        if (justLoaded) {
          emitUnread(room);
        }
        return;
      }
      emitUnread(room);
      emitCurrent({
        type: "threads:changed",
        chatId: room.roomId,
        invalidateDetails: false,
      });
      emitThreadRootUpdate(thread);
    };
    const loadedThreads = new WeakSet<Thread>();
    const detachThreadListenersByRoomId = new Map<string, () => void>();
    const attachThreadListeners = (room: Room) => {
      if (detachThreadListenersByRoomId.has(room.roomId)) {
        return;
      }
      room.getThreads().forEach(getThreadReplyCounter);
      room.on(ThreadEvent.New, onThreadNew);
      room.on(ThreadEvent.NewReply, onThreadReply);
      room.on(ThreadEvent.Update, onThreadUpdate);
      room.on(MatrixEventEvent.BeforeRedaction, onBeforeRedaction);
      detachThreadListenersByRoomId.set(room.roomId, () => {
        room.off(ThreadEvent.New, onThreadNew);
        room.off(ThreadEvent.NewReply, onThreadReply);
        room.off(ThreadEvent.Update, onThreadUpdate);
        room.off(MatrixEventEvent.BeforeRedaction, onBeforeRedaction);
      });
      // Threads the SDK loaded before this subscription missed their update.
      room.getThreads().forEach(onThreadUpdate);
    };
    // A joined / left / created room changes what the list shows; drop the
    // cached joined-room set so `getChats` re-reads it.
    const onRoom = (room: Room) => {
      attachThreadListeners(room);
      if (this.typingListeners.has(room.roomId)) {
        this.prepareTypingRoom(room);
      }
      this.joinedRoomIds = null;
      emitUnread(room);
      emitMainTimelineUnread(room);
      emitCurrent({ type: "chats:changed" });
    };
    // Reconnect / first authentic network sync. A warm start resolves the
    // initial sync from IndexedDB (`fromCache`) before the network catches up,
    // and a dropped connection resumes at `Syncing` from a non-`Syncing` state;
    // both can leave the `staleTime: Infinity` caches behind, so force a coarse
    // re-read of the visible rooms. Steady-state `Syncing → Syncing` and the
    // cache-sourced state are skipped, so this fires rarely.
    const onSync = (
      state: SyncState,
      prevState: SyncState | null,
      data?: SyncStateData,
    ) => {
      if (state === SyncState.Syncing || state === SyncState.Prepared) {
        reloadResetRooms();
      }
      if (
        state !== SyncState.Syncing ||
        prevState === SyncState.Syncing ||
        data?.fromCache === true
      ) {
        return;
      }
      this.joinedRoomIds = null;
      if (!this.conversationSearch) this.retryConversationSearch();
      publishPushRuleChanges();
      for (const room of mx.getVisibleRooms()) {
        emitCurrent({ type: "chat:changed", chatId: room.roomId });
        emitUnread(room);
        emitMainTimelineUnread(room);
        emitThreadsRefresh(room);
      }
      emitCurrent({ type: "chats:changed" });
    };
    // Our own membership changing (leaving, being kicked/banned, joining) alters
    // the conversation list, but a leave is an ordinary incremental sync: it
    // fires neither `ClientEvent.Room` (the room is not brand-new) nor `onSync`
    // (steady-state `Syncing`). Drop the cached joined set and refresh the list
    // here so a left room does not linger. `onRoom` handles brand-new joins.
    const onMyMembership = (room: Room) => {
      this.joinedRoomIds = null;
      void this.conversationSearch?.reconcile();
      emitUnread(room);
      emitMainTimelineUnread(room);
      emitCurrent({ type: "chats:changed" });
    };
    mx.getRooms().forEach(attachThreadListeners);
    mx.on(RoomEvent.Timeline, onTimeline);
    mx.on(RoomEvent.TimelineReset, onTimelineReset);
    mx.on(RoomEvent.Receipt, onReceipt);
    mx.on(RoomEvent.Redaction, onRedaction);
    mx.on(RoomEvent.RedactionCancelled, onRedactionCancelled);
    mx.on(MatrixEventEvent.Replaced, onReplaced);
    mx.on(RoomMemberEvent.Typing, onTyping);
    mx.on(RoomMemberEvent.PowerLevel, onPowerLevel);
    mx.on(RoomStateEvent.Members, onMembers);
    mx.on(RoomEvent.Name, onName);
    mx.on(RoomStateEvent.Events, onRoomAvatar);
    mx.on(RoomEvent.Tags, onTags);
    mx.on(RoomEvent.AccountData, onAccountData);
    mx.on(ClientEvent.AccountData, onClientAccountData);
    mx.on(ClientEvent.Room, onRoom);
    mx.on(ClientEvent.Sync, onSync);
    mx.on(RoomEvent.MyMembership, onMyMembership);
    this.typingListeners.forEach((_listeners, roomId) => {
      const room = mx.getRoom(roomId);
      if (room) {
        this.prepareTypingRoom(room);
      }
    });
    const decryptedRooms = new Map<
      string,
      { room: Room; threadsChanged: boolean; chatChanged: boolean }
    >();
    let decryptionFlushQueued = false;
    const flushDecryptedRooms = () => {
      decryptionFlushQueued = false;
      const updates = [...decryptedRooms.values()];
      decryptedRooms.clear();
      if (
        this.mx !== mx ||
        generation !== this.clientGeneration ||
        this.disposed
      )
        return;
      for (const { room, threadsChanged, chatChanged } of updates) {
        if (chatChanged)
          emitCurrent({ type: "chat:changed", chatId: room.roomId });
        // Decrypted thread messages patched their own rows: only the thread
        // lists change.
        if (threadsChanged)
          emitCurrent({
            type: "threads:changed",
            chatId: room.roomId,
            invalidateDetails: false,
          });
        emitUnread(room);
        emitMainTimelineUnread(room);
      }
      // A backup can decrypt hundreds of events at once. Refresh list previews
      // once for the batch while retaining every per-message cache patch.
      if (updates.length) emitCurrent({ type: "chats:changed" });
    };
    const onDecrypted = (event: MatrixEvent) => {
      // Let the SDK finish applying the decrypted event before classifying it
      // as a main-timeline message, thread reply or relation.
      queueMicrotask(() => {
        if (
          this.mx !== mx ||
          generation !== this.clientGeneration ||
          this.disposed
        )
          return;
        const roomId = event.getRoomId();
        const eventId = event.getId();
        const room = roomId ? mx.getRoom(roomId) : null;
        if (!room || !eventId) return;
        // Patch only existing rows: restoring old keys is never a delivery.
        emitCurrent({
          type: "message:reconciled",
          chatId: room.roomId,
          messageId: eventId,
          message: isMainTimelineMessage(event, room)
            ? matrixEventToChatMessage(event, room, selfUserId)
            : null,
        });
        // History decrypted outside the live timeline, around a read marker
        // or a search result, changes no unread state, thread or list preview.
        // Refreshing them for it fed a load-and-decrypt loop in large rooms.
        const isThreadEvent = Boolean(messageThreadId(event, room));
        const pending =
          isThreadEvent ||
          room.getTimelineForEvent(eventId) === room.getLiveTimeline()
            ? (decryptedRooms.get(room.roomId) ?? {
                room,
                threadsChanged: false,
                chatChanged: false,
              })
            : null;
        if (pending) decryptedRooms.set(room.roomId, pending);
        const relation = event.getRelation();
        const replaced =
          relation?.rel_type === RelationType.Replace && relation.event_id
            ? room.findEventById(relation.event_id)
            : undefined;
        if (replaced?.replacingEvent() === event) {
          // The edit was attached before its decryption (see onReplaced).
          // Republish its message, own edits included: it is mapped from the
          // edit the SDK currently applies, so it cannot bring back old text.
          onReplaced(replaced);
        } else if (!event.isDecryptionFailure()) {
          if (event.isThreadRoot && isMessageEvent(event)) {
            // The root is also the first row of its open thread.
            emitCurrent({
              type: "message:updated",
              chatId: room.roomId,
              threadId: eventId,
              message: matrixEventToChatMessage(event, room, selfUserId),
            });
          }
          for (const update of timelineEventToChatEvent(
            event,
            room,
            selfUserId,
          )) {
            if (update.type === "threads:changed") {
              if (pending) pending.threadsChanged = true;
            } else if (update.type === "chat:changed") {
              if (pending) pending.chatChanged = true;
            } else if (
              update.type === "thread:reply" &&
              isOwnThreadEcho(event, room)
            ) {
              // The send mutation owns this session's reply row.
            } else if (update.type === "thread:reply") {
              // Its arrival already moved the conversation up. The grouped
              // refresh below covers the list for the whole batch.
              emitCurrent({ ...update, decrypted: true });
            } else if (update.type !== "message:new") emitCurrent(update);
          }
        }
        // A send mutation already published this session's reply. Decryption
        // can precede its insertion in the SDK thread timeline; refetching now
        // would replace that confirmed reply with an incomplete projection.
        if (pending && isThreadEvent && !isOwnThreadEcho(event, room)) {
          pending.threadsChanged = true;
        }
        if (pending && !decryptionFlushQueued) {
          decryptionFlushQueued = true;
          window.setTimeout(flushDecryptedRooms, DECRYPTION_REFRESH_DELAY_MS);
        }
      });
    };
    mx.on(MatrixEventEvent.Decrypted, onDecrypted);
    const onLoggedOut = () => {
      if (this.mx !== mx || generation !== this.clientGeneration) return;
      // Retire this client immediately. The connection query then validates
      // the saved credentials and starts OIDC only for a definitive failure.
      this.teardownClient();
      this.emit({ type: "connection:invalidated" });
    };
    mx.on(HttpApiEvent.SessionLoggedOut, onLoggedOut);
    this.detachSync = () => {
      mx.off(HttpApiEvent.SessionLoggedOut, onLoggedOut);
      mx.off(MatrixEventEvent.Decrypted, onDecrypted);
      detachIncomingEvents();
      mx.off(RoomEvent.Timeline, onTimeline);
      mx.off(RoomEvent.TimelineReset, onTimelineReset);
      mx.off(RoomEvent.Receipt, onReceipt);
      mx.off(RoomEvent.Redaction, onRedaction);
      mx.off(RoomEvent.RedactionCancelled, onRedactionCancelled);
      mx.off(MatrixEventEvent.Replaced, onReplaced);
      mx.off(RoomMemberEvent.Typing, onTyping);
      mx.off(RoomMemberEvent.PowerLevel, onPowerLevel);
      mx.off(RoomStateEvent.Members, onMembers);
      mx.off(RoomEvent.Name, onName);
      mx.off(RoomStateEvent.Events, onRoomAvatar);
      mx.off(RoomEvent.Tags, onTags);
      mx.off(RoomEvent.AccountData, onAccountData);
      mx.off(ClientEvent.AccountData, onClientAccountData);
      this.publishPushRuleChanges = () => {};
      mx.off(ClientEvent.Room, onRoom);
      mx.off(ClientEvent.Sync, onSync);
      mx.off(RoomEvent.MyMembership, onMyMembership);
      detachThreadListenersByRoomId.forEach((detach) => detach());
      detachThreadListenersByRoomId.clear();
      pendingLiveThreadReplies.clear();
      pendingTypingRoomIds.clear();
      pendingMemberRoomIds.clear();
      decryptedRooms.clear();
      resetRoomIds.clear();
    };
  }

  /**
   * A store failed under the running client (#153): closed by the browser
   * (storage eviction under low disk space, corruption, cleared site data), or
   * failing while open (a full disk). Like Element
   * (MatrixClientPeg.onUnexpectedStoreClose), the client is already stopped
   * and a reload is offered: the Rust crypto store never recovers, so every
   * message would fail to decrypt, and each further `/sync` would acknowledge
   * to-device room keys it can no longer store. The server keeps those until
   * then.
   */
  private storageFailedState(failure: StorageFailure): ChatConnectionState {
    return {
      status: "blocked",
      chatUser: null,
      reason: "storage-failed",
      diagnostic: {
        store: failure.store,
        signal: failure.signal,
        ...(failure.result && { result: failure.result }),
      },
    };
  }

  private onStorageFailed(failure: StorageFailure, generation: number): void {
    if (
      this.disposed ||
      this.storageFailure ||
      generation !== this.clientGeneration
    )
      return;
    console.warn(
      `The ${failure.store} store of the chat failed (${failure.signal}): reload the page.`,
    );
    this.storageFailure = failure;
    this.teardownClient();
    this.emit({ type: "connection:invalidated" });
  }

  private async startClientOrFailOnLogout(
    mx: MatrixClient,
    onPrepared: () => void,
  ): Promise<void> {
    let cleanup = () => {};
    const loggedOut = new Promise<never>((_, reject) => {
      const onLoggedOut = (error: MatrixError) => {
        cleanup();
        reject(error);
      };
      cleanup = () => mx.off(HttpApiEvent.SessionLoggedOut, onLoggedOut);
      mx.once(HttpApiEvent.SessionLoggedOut, onLoggedOut);
    });

    try {
      await Promise.race([
        startClient(mx, this.clientAbort.signal, onPrepared),
        loggedOut,
      ]);
    } finally {
      cleanup();
    }
  }

  /**
   * Wires OIDC token refresh for this session, as Element does. Returns
   * `undefined` when the pieces needed to refresh are missing (no refresh
   * token, no persisted OIDC session): the client then behaves as before,
   * just without auto-refresh. The SDK reads the issuer from the homeserver
   * at the first refresh, so a page load with a valid token makes no extra
   * request. The rotated tokens are persisted so the next page load starts
   * from a valid access token instead of a dead one.
   */
  private buildTokenRefresh(user: MatrixUserInterface) {
    const oidc = this.readStoredJson<StoredOidc>(STORAGE.oidc);
    if (!oidc || !user.refreshToken || !user.deviceId) {
      return undefined;
    }
    const generation = this.clientGeneration;
    return {
      oauthClientId: oidc.clientId,
      onTokenRefresh: ({ accessToken, refreshToken }: AccessTokens) => {
        // A refresh started by the previous client must not overwrite tokens
        // saved by its replacement while the refresh request was in flight.
        this.assertOwner();
        if (generation !== this.clientGeneration)
          throw new DOMException("Session replaced", "AbortError");
        this.writeStoredJson(STORAGE.user, {
          ...user,
          accessToken,
          refreshToken: refreshToken ?? user.refreshToken,
        } satisfies MatrixUserInterface);
      },
    };
  }

  private clearCallbackParams(): void {
    const url = new URL(window.location.href);
    for (const param of [
      "code",
      "state",
      "error",
      "error_description",
      "error_uri",
    ])
      url.searchParams.delete(param);
    window.history.replaceState({}, "", url.toString());
  }

  /**
   * Detaches the `/sync` bridge and drops every client-scoped cache. Safe to run
   * with no client. Subscribers are left alone: `clearStoredSession` reconnects
   * afterwards, and only {@link destroy} ends the stream for good.
   */
  private teardownClient(): void {
    // Invalidate callbacks synchronously; closing the SDK and stores is tracked
    // asynchronous work that shutdown must await before releasing ownership.
    this.clientAbort.abort();
    this.joinedRoomRevision++;
    this.joinedRoomRefresh = null;
    this.clientGeneration++;
    if (this.security) void this.track(this.security.stop());
    this.security = null;
    this.decryptionTracker?.stop();
    this.decryptionTracker = null;
    this.securitySnapshot = { ...EMPTY_SECURITY, supported: true };
    this.securityListeners.forEach((listener) => listener());
    this.conversationSearch?.close();
    this.conversationSearch = null;
    this.conversationSearchStart = null;
    this.conversationSearchDatabase = null;
    this.detachSync();
    this.detachSync = () => {};
    this.typingListeners.forEach((listeners) => {
      listeners.forEach((listener) => listener([]));
    });
    this.typingSignatures.clear();
    this.typingRoomPreparations.clear();
    if (this.mx) void this.track(closeMatrixClient(this.mx)).catch(() => {});
    this.mx = null;
    this.joinedRoomIds = null;
    this.sentThreadReplyEventIds.clear();
    this.reactionChecksInFlight.clear();
    this.reactionToggledAt.clear();
    this.mediaUploadLimit = null;
    this.encryptionPreparedAt.clear();
    this.confirmedMainReadBoundaries.clear();
    this.pendingVisits.clear();
    this.pendingPlaces.clear();
    this.organisationWrites = noOrganisationWrites();
    this.lastDirectMessageWrite = Promise.resolve();
    this.visitedChatId = null;
  }

  destroy(): void {
    void this.shutdown();
  }

  override shutdown(): Promise<void> {
    if (this.shutdownWork) return this.shutdownWork;
    this.disposed = true;
    window.removeEventListener("pagehide", this.onPageHide);
    // Keep pageshow: a bfcache-restored page must recreate a fresh driver.
    this.teardownClient();
    this.eventListeners.clear();
    this.typingListeners.clear();
    this.securityListeners.clear();
    this.shutdownWork = (async () => {
      await Promise.allSettled([this.connectionWork, ...this.pendingWork]);
      // Initialization may have created a client after shutdown began. Its
      // generation check closes it before its connection promise settles.
      await Promise.allSettled([...this.pendingWork]);
      try {
        if (this.clearProjectionOnClose && this.ownership.held)
          await this.clearConversationSearch();
      } finally {
        this.ownership.release();
      }
    })();
    return this.shutdownWork;
  }

  override logout(): Promise<void> {
    this.clearProjectionOnClose = true;
    return this.shutdown();
  }

  /**
   * Single global real-time stream. Subscribers just join/leave the set; the
   * Matrix `/sync` bridge that feeds them is attached for the client's lifetime
   * in {@link bootstrapClient} (it may not exist yet when the UI subscribes).
   * Events for ALL conversations flow through here, so the UI mounts this once.
   */
  subscribeToEvents(listener: ChatEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  private typingUsersForRoom(room: Room): ChatTypingUser[] {
    const selfUserId = this.mx?.getUserId();
    return room
      .getJoinedMembers()
      .filter((member) => member.typing && member.userId !== selfUserId)
      .map((member) => ({
        id: member.userId,
        name: withoutOrganization(member.name),
        avatarUrl: mxcUrl(member.getMxcAvatarUrl()),
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  private emitTyping(room: Room): void {
    const listeners = this.typingListeners.get(room.roomId);
    if (!listeners || listeners.size === 0) {
      return;
    }
    const users = this.typingUsersForRoom(room);
    const signature = users.map(({ id }) => id).join("\u0000");
    if (this.typingSignatures.get(room.roomId) === signature) {
      return;
    }
    this.typingSignatures.set(room.roomId, signature);
    listeners.forEach((listener) => listener(users));
  }

  /**
   * Typing state in matrix-js-sdk is stored on RoomMember instances. With
   * lazy-loaded members, a freshly invited user may initially know only their
   * own member while the inviter already knows both participants. Loading the
   * active room's members before observing typing removes that inviter/invitee
   * asymmetry without disabling lazy loading for every room in the account.
   */
  private prepareTypingRoom(room: Room): void {
    if (this.typingRoomPreparations.has(room.roomId)) {
      return;
    }
    const mx = this.mx;
    const preparation = room
      .loadMembersIfNeeded()
      .then(() => {
        if (this.mx !== mx || mx?.getRoom(room.roomId) !== room) {
          return;
        }
        // Membership hydration can change the snapshot without emitting a
        // typing transition. Force one post-hydration comparison.
        this.typingSignatures.delete(room.roomId);
        this.emitTyping(room);
      })
      // Typing is best-effort ephemeral state. A failed members request must
      // never prevent the rest of the room from loading.
      .catch(() => {})
      .finally(() => {
        if (this.typingRoomPreparations.get(room.roomId) === preparation) {
          this.typingRoomPreparations.delete(room.roomId);
        }
      });
    this.typingRoomPreparations.set(room.roomId, preparation);
  }

  subscribeToChatTyping(
    chatId: string,
    listener: ChatTypingListener,
  ): () => void {
    const listeners = this.typingListeners.get(chatId) ?? new Set();
    listeners.add(listener);
    this.typingListeners.set(chatId, listeners);
    const room = this.mx?.getRoom(chatId);
    listener(room ? this.typingUsersForRoom(room) : []);
    if (room) {
      this.prepareTypingRoom(room);
    }
    return () => {
      const current = this.typingListeners.get(chatId);
      current?.delete(listener);
      if (current?.size === 0) {
        this.typingListeners.delete(chatId);
      }
    };
  }

  private emit(event: ChatEvent): void {
    this.eventListeners.forEach((listener) => listener(event));
  }

  // --- Token persistence (driver-owned, no separate store) ----------------

  /** Preserve unreadable session data and require explicit recovery. */
  private readStoredJson<T>(key: string): T | null {
    this.assertOwner();
    const storageKey = this.key(key);
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as T;
    } catch {
      throw new MatrixStorageContinuityError(
        "The saved Matrix session is unreadable.",
        "saved-session-unreadable",
      );
    }
  }

  private writeStoredJson(key: string, value: unknown): void {
    this.assertOwner();
    localStorage.setItem(this.key(key), JSON.stringify(value));
  }

  private async clearStoredSession(user?: MatrixUserInterface): Promise<void> {
    this.assertOwner();
    const search = this.conversationSearch;
    this.teardownClient();

    await Promise.allSettled([...this.pendingWork]);
    this.assertOwner();

    localStorage.removeItem(this.key(STORAGE.user));
    localStorage.removeItem(this.key(STORAGE.oidc));
    sessionStorage.removeItem(this.key(STORAGE.oidcState));

    let searchCleanup: Promise<void> | undefined;
    if (search) {
      searchCleanup = search.remove();
    } else if (user) {
      searchCleanup = SearchStorage.remove(this.searchStoreDbName(user));
    }

    await Promise.all([
      searchCleanup,
      this.deleteIndexedDb(`matrix-js-sdk:${this.key(SYNC_STORE_DB_NAME)}`),
      // Crypto stores remain isolated by user/device for explicit recovery.
    ]);
  }

  private deleteIndexedDb(dbName: string): Promise<void> {
    if (typeof indexedDB === "undefined") {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(dbName);
      request.onsuccess = () => resolve();
      request.onerror = () => {
        reject(new Error("Matrix cache cleanup failed."));
      };
      request.onblocked = () => {
        reject(
          new Error("Matrix cache cleanup is blocked by another connection."),
        );
      };
    });
  }

  private setStorageOwner(user: User | null | undefined): void {
    const owner = matrixStorageOwner(user);
    if (this.ownership.held && owner !== this.storageOwner) {
      throw new Error("An account change requires a new Matrix driver.");
    }
    this.storageOwner = owner;
  }

  private key(key: string): string {
    return matrixStorageKey(this.accountId, key, this.storageOwner);
  }

  private cryptoStoreDbName(user: MatrixUserInterface): string {
    return this.key(
      `${CRYPTO_STORE_DB_NAME}:${user.mxId}:${user.deviceId ?? "no-device"}`,
    );
  }

  private searchStoreDbName(user: MatrixUserInterface): string {
    return searchDatabaseName(
      this.storageOwner ?? "",
      this.accountId,
      user.homeserverUrl,
      user.mxId,
    );
  }

  private async getJoinedRoomIds(mx: MatrixClient): Promise<Set<string>> {
    return this.joinedRoomIds ?? this.refreshJoinedRoomIds(mx);
  }

  private async refreshJoinedRoomIds(mx: MatrixClient): Promise<Set<string>> {
    const revision = ++this.joinedRoomRevision;
    const refresh = (async () => {
      try {
        const { joined_rooms: joinedRooms } = await mx.getJoinedRooms();
        if (this.mx !== mx) throw new Error("Matrix client has been replaced.");
        if (revision !== this.joinedRoomRevision && this.joinedRoomRefresh)
          return this.joinedRoomRefresh;
        const ids = new Set(joinedRooms);
        this.joinedRoomIds = ids;
        this.conversationSearch?.setJoinedRooms(ids);
        return ids;
      } catch (error) {
        // A superseded caller awaits the latest roster, including its failure.
        // Never turn an unknown membership state into a successful empty list.
        if (
          this.mx === mx &&
          revision !== this.joinedRoomRevision &&
          this.joinedRoomRefresh
        )
          return this.joinedRoomRefresh;
        throw error;
      }
    })();
    this.joinedRoomRefresh = refresh;
    return refresh;
  }
}
