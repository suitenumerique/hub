import {
  EMPTY_SEARCH_STATUS,
  type ConversationSearchRequest,
  type ConversationSearchPage,
  type ConversationSearchStatus,
} from "@/features/chat/search/types";

import {
  AccountId,
  ChatAttachment,
  ChatComposedMessage,
  ChatEffectiveNotificationLevel,
  ChatLocalUser,
  ChatMainTimelineUnread,
  ChatMember,
  ChatMessage,
  ChatMessageAuthor,
  ChatMessagesPage,
  ChatMembers,
  ChatOrganisation,
  ChatQuotedMessage,
  ChatReaction,
  ChatSection,
  ChatThread,
  ChatThreadDetail,
  ChatThreadMutationResult,
  ChatTypingUser,
  ChatUnread,
  ChatUser,
  LocalChat,
  User,
} from "./types";
import { DEFAULT_CHAT_ORGANISATION } from "./chatSections";
import {
  EMPTY_SECURITY,
  type ChatSecurityCommand,
  type ChatSecuritySnapshot,
} from "./security";

export type ChatUserFilters = {
  q?: string;
  excludeIds?: string[];
};

/**
 * Options of a read that React Query may supersede: when `signal` aborts, the
 * read stops before its synchronous mapping instead of computing a result that
 * would be thrown away.
 */
export type DriverReadOptions = {
  signal?: AbortSignal;
};

/**
 * Read options for a React Query `queryFn`, whose signal is only read when the
 * driver checks it, after its await. React Query aborts a superseded read
 * either way. But once a `queryFn` reads its signal, losing the query's last
 * observer cancels the read and reverts the query to its previous state, which
 * can drop an invalidation that arrived meanwhile: with `staleTime: Infinity`,
 * nothing would refetch it.
 */
export const queryReadOptions = (context: {
  signal: AbortSignal;
}): DriverReadOptions => ({
  get signal() {
    return context.signal;
  },
});

export type GetChatMessagesParams = {
  chatId: string;
  /**
   * Cursor returned in `nextCursor` by the previous page. When provided, the
   * driver returns the page of messages immediately older than this cursor.
   * `null` or omitted means "fetch the latest page".
   */
  cursor?: string | null;
  /** Resolve a fresh contextual window around this stable Matrix event id. */
  anchorId?: string;
  /** Direction used when continuing a contextual window from `cursor`. */
  direction?: "older" | "newer";
  /** Maximum number of messages to return. Drivers may clamp to a server cap. */
  limit?: number;
};

export type ToggleChatReactionParams = {
  chatId: string;
  messageId: string;
  /** Native emoji character to toggle for the current user. */
  emoji: string;
};

export type GetChatThreadParams = {
  chatId: string;
  threadId: string;
};

export type ToggleChatThreadReactionParams = {
  chatId: string;
  threadId: string;
  messageId: string;
  /** Native emoji character to toggle for the current user. */
  emoji: string;
};

export type SetChatSectionParams = Pick<
  LocalChat,
  "sectionId" | "sectionOrder"
> & {
  chatId: string;
};

export type MarkChatThreadReadParams = {
  chatId: string;
  threadId: string;
};

/** The message, whose `content` is the caption of `attachment` when one is sent. */
export type SendChatMessageParams = ChatComposedMessage & {
  chatId: string;
  /** Posts a file previously stored through `uploadChatAttachment`. */
  attachment?: ChatAttachment;
  /** Sending again with the same one never records the message twice. */
  transactionId?: string;
};

export type UploadChatAttachmentParams = {
  /**
   * Conversation the file is meant for. Omitted while it does not exist yet
   * (New Chat draft): the driver then stores the file so that it can be posted
   * whatever the conversation turns out to be, e.g. encrypted for Matrix.
   */
  chatId?: string;
  file: File;
  /** Aborts the transfer, e.g. when the user removes the pending file. */
  signal?: AbortSignal;
  /** Reports the uploaded fraction, from 0 to 1. */
  onProgress?: (fraction: number) => void;
};

export type GetChatAvatarParams = {
  /** `LocalChat.avatarUrl` of the conversation. */
  avatarUrl: string;
  /** Square size requested, in device pixels. */
  size: number;
  signal?: AbortSignal;
};

export type GetQuotedChatMessageParams = {
  chatId: string;
  messageId: string;
};

export type DownloadChatAttachmentParams = {
  attachment: ChatAttachment;
  /**
   * `preview` lets the driver return a lighter rendition sized for the
   * timeline (an image thumbnail); `original` is always the stored file.
   */
  variant?: "original" | "preview";
  signal?: AbortSignal;
};

/**
 * Raised by `uploadChatAttachment` when a file exceeds the account's upload
 * limit, so the composer can explain it instead of a generic failure.
 */
export class ChatAttachmentTooLargeError extends Error {
  readonly maxSize: number;

  constructor(maxSize: number) {
    super(`The file exceeds the ${maxSize} bytes upload limit.`);
    this.name = "ChatAttachmentTooLargeError";
    this.maxSize = maxSize;
  }
}

export type EditChatMessageParams = ChatComposedMessage & {
  chatId: string;
  messageId: string;
  /** Present when the edited message belongs to a Matrix thread. */
  threadId?: string;
};

export type DeleteChatMessageParams = {
  chatId: string;
  messageId: string;
  /** Present when the redacted message belongs to a Matrix thread. */
  threadId?: string;
};

/**
 * Removing a conversation is not atomic on every backend: Matrix must first
 * leave the room, then forget it. A failed second step is retryable even though
 * the user is already no longer a member.
 */
export type RemoveChatFromHistoryResult =
  | { status: "forgotten" }
  | { status: "left_only"; cause: unknown };

export type SendChatTypingParams = {
  chatId: string;
  isTyping: boolean;
};

export type ChatTypingListener = (users: ChatTypingUser[]) => void;

/** The reply, whose `content` is the caption of `attachment` when one is sent. */
export type SendChatThreadReplyParams = ChatComposedMessage & {
  chatId: string;
  threadId: string;
  attachment?: ChatAttachment;
  /** Sending again with the same one never records the message twice. */
  transactionId?: string;
};

/** The first reply, whose `content` is the caption of `attachment` when one is sent. */
export type StartChatThreadParams = ChatComposedMessage & {
  chatId: string;
  rootMessageId: string;
  attachment?: ChatAttachment;
};

/**
 * Backend-agnostic connection lifecycle. The UI only ever observes this status;
 * *how* a connection is established (Matrix OIDC handshake, a backend session
 * cookie, or another protocol) is entirely the driver's concern.
 */
export type ChatConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  /** The user's server is found from their email: ask it, then `signIn`. */
  | "sign-in-required"
  | "blocked"
  | "error";

/**
 * What a first connection is doing, in this order:
 * - `signing-in`: checking the account after its sign-in page;
 * - `preparing`: setting up this device, its storage and its encryption;
 * - `loading-chats`: loading the whole account for the first time.
 */
export type ChatConnectionStep = "signing-in" | "preparing" | "loading-chats";

/**
 * Raised by `signIn` when the sign-in cannot start, so the sign-in page can
 * explain it and let the user correct the email:
 * - `invalid-email`: the server rejected the address;
 * - `unknown-server`: the address belongs to a server outside this environment;
 * - `unavailable`: no server answered.
 */
export class ChatSignInError extends Error {
  constructor(
    readonly reason: "invalid-email" | "unknown-server" | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "ChatSignInError";
  }
}

/**
 * Next step of `signIn`: continue at the server's sign-in page, or first ask
 * the user to confirm an external server (`confirm-external`), where unknown
 * and mistyped email domains also lead.
 */
export type ChatSignInResult =
  | { status: "redirect"; url: string }
  | { status: "confirm-external" };

export type ChatSignInOptions = {
  /** The user confirmed signing in to the external server. */
  externalConfirmed?: boolean;
};

export type ChatConnectionState = {
  status: ChatConnectionStatus;
  /** Credentials of the current user on the chat backend, when connected. */
  chatUser: ChatLocalUser | null;
  /** Optional redirect coordinated by the connection layer. */
  redirectTo?: string;
  error?: unknown;
  reason?:
    | "another-tab"
    | "unsupported"
    | "storage-continuity"
    | "storage-failed"
    | "sign-in-failed"
    | "unknown-server"
    | "account-expired";
  /** Server-provided explanation shown as is, e.g. an OAuth error description. */
  detail?: string;
  /**
   * What blocked the connection, reported to analytics and never shown as is.
   * A missing crypto store (`check`) also picks the message of the screen.
   */
  diagnostic?: {
    check?: string;
    store?: string;
    stores_left?: string;
    signal?: string;
    result?: string;
  };
  /** Connected by a sign-in just completed, not from a saved session. */
  justSignedIn?: boolean;
};

/**
 * A backend-neutral real-time event, emitted by the driver's single global
 * stream (Matrix `/sync`, SSE, WebSocket…). The React Query bridge
 * (`useChatEvents`) decides, per event, whether to **patch** the cache directly
 * (fine-grained events that carry a payload) or **invalidate** it and let the
 * hook refetch (coarse events that only name what changed).
 *
 * The stream is GLOBAL, not per-conversation: a messaging app must react to
 * activity in conversations that are not currently open (unread badges, the
 * conversation list, invitations…). Events therefore always carry the `chatId`
 * (or none, for list-level changes) so the bridge can target the right cache.
 */
export type ChatEvent =
  | { type: "connection:invalidated" }
  // Only for a first connection: a later one opens from this device's cache.
  | { type: "connection:progress"; step: ChatConnectionStep }
  | { type: "search:changed" }
  | {
      type: "message:reconciled";
      chatId: string;
      messageId: string;
      message: ChatMessage | null;
    }
  // Delivery signals are independent from timeline/cache patches.
  | {
      type: "message:received";
      chatId: string;
      chatName: string;
      content: string;
    }
  | {
      type: "invitation:received";
      chatId: string;
      chatName: string;
      inviterName?: string;
    }
  // --- Fine-grained: carry enough data for a direct cache patch ----------
  | {
      type: "message:new";
      chatId: string;
      message: ChatMessage;
      /** Authors referenced by the message, to merge into the page cache. */
      authors?: ChatMessageAuthor[];
    }
  | {
      type: "message:updated";
      chatId: string;
      message: ChatMessage;
      /** Set when the updated message is also rendered in thread detail. */
      threadId?: string;
    }
  | {
      type: "thread:reply";
      chatId: string;
      threadId: string;
      message: ChatMessage;
      /** Authors referenced by the reply, to merge into the thread detail. */
      authors?: ChatMessageAuthor[];
      /**
       * The reply is not new: it only finished decrypting, which changes its
       * text and nothing in the conversation list.
       */
      decrypted?: boolean;
    }
  | {
      type: "reaction:updated";
      chatId: string;
      messageId: string;
      reactions: ChatReaction[];
      /** Set when the message lives inside a thread rather than the timeline. */
      threadId?: string;
    }
  | { type: "unread:changed"; chatId: string; unread: ChatUnread }
  | { type: "main-timeline-unread:changed"; chatId: string }
  // --- Coarse: only name what changed; the bridge invalidates & refetches -
  | { type: "chat:changed"; chatId: string }
  | {
      type: "threads:changed";
      chatId: string;
      /** False when a preceding fine-grained event already patched the open
       * detail and only the thread list metadata needs a refresh. */
      invalidateDetails?: boolean;
      /** Reloads only this thread's detail instead of every open one. */
      threadId?: string;
    }
  | { type: "members:changed"; chatId: string }
  | { type: "tags:changed"; chatId: string }
  | { type: "notification-level:changed"; chatId: string }
  | { type: "chats:changed" }
  /** The user's sections, from this session or another client. */
  | { type: "sections:changed" };

export type ChatEventListener = (event: ChatEvent) => void;

export abstract class Driver {
  getSecuritySnapshot(): ChatSecuritySnapshot {
    return EMPTY_SECURITY;
  }
  subscribeToSecurity(_listener: () => void): () => void {
    void _listener;
    return () => {};
  }
  async securityCommand(_command: ChatSecurityCommand): Promise<void> {
    void _command;
  }
  readonly accountId: AccountId;
  readonly supportsConversationSearch: boolean = false;

  /** Local-only reads. Connection and preparation belong to the lifecycle. */
  async searchConversations(
    _request: ConversationSearchRequest,
  ): Promise<ConversationSearchPage> {
    void _request;
    return {
      results: [],
      total: 0,
    };
  }

  getConversationSearchStatus(): ConversationSearchStatus {
    return EMPTY_SEARCH_STATUS;
  }

  retryConversationSearch(): void {}

  /** Explicit Hub logout erases search; an ordinary destroy preserves it. */
  async clearConversationSearch(): Promise<void> {}
  readonly supportsComposition: boolean = false;
  readonly supportsThreadComposition: boolean = false;
  /**
   * Whether a thread is identified by its root message. A new thread then
   * opens on its root at once and its first message is an ordinary reply, as
   * in Element; otherwise it is drafted until `startChatThread` names it.
   */
  readonly threadsKeyedByRoot: boolean = false;
  /** Whether files can be uploaded and sent to a conversation. */
  readonly supportsAttachments: boolean = false;
  /** Whether the driver can leave and forget a conversation for this account. */
  readonly supportsConversationHistoryRemoval: boolean = false;
  /**
   * Whether the driver can start a brand-new conversation from a participant set
   * (see `createChatForUsers`). Off by default so drivers opt in; gates the
   * New Chat composer for a not-yet-existing conversation.
   */
  readonly supportsConversationCreation: boolean = false;
  /** Whether each conversation can have its own notification level. */
  readonly supportsNotificationLevels: boolean = false;
  /** Whether the user can make sections of their own, besides Favourites. */
  readonly supportsChatSections: boolean = false;

  constructor(accountId: AccountId = "default") {
    this.accountId = accountId;
  }

  abstract getChats(options?: DriverReadOptions): Promise<LocalChat[]>;
  /** People available when composing a new chat. */
  abstract getChatUsers(filters?: ChatUserFilters): Promise<ChatUser[]>;
  /** Joined members and pending invitees of one conversation. */
  abstract getChatMembers(
    chatId: string,
    options?: DriverReadOptions,
  ): Promise<ChatMembers>;
  /**
   * One member of a conversation as the driver already knows them, without any
   * request, or `null`.
   */
  findChatMember(_chatId: string, _userId: string): ChatMember | null {
    void _chatId;
    void _userId;
    return null;
  }
  /** Existing conversation for exactly these participants, or `null`. */
  abstract getChatForUsers(userIds: string[]): Promise<LocalChat | null>;
  /** Single conversation, fetched by id. */
  abstract getChat(
    chatId: string,
    options?: DriverReadOptions,
  ): Promise<LocalChat>;
  abstract getChatMessages(
    params: GetChatMessagesParams,
  ): Promise<ChatMessagesPage>;
  /**
   * Main-timeline read marker and, when the marker is in memory, the first
   * unread message. Never loads history.
   */
  abstract getMainTimelineUnread(
    chatId: string,
  ): Promise<ChatMainTimelineUnread>;
  /**
   * Toggles the current user's reaction with `emoji` on a message and resolves
   * with the updated message. Adding when absent, removing when already
   * present — see the `toggleReaction` helper in `features/chat/reactions`.
   */
  abstract toggleChatReaction(
    params: ToggleChatReactionParams,
  ): Promise<ChatMessage>;
  /**
   * Threads opened from messages of the given conversation, as far as they
   * are loaded: {@link loadMoreChatThreads} loads older ones.
   */
  abstract getChatThreads(chatId: string): Promise<ChatThread[]>;
  /** Threads with unread replies among those the client already knows. */
  abstract getChatUnreadThreads(chatId: string): Promise<ChatThread[]>;
  /**
   * Root message and replies of a single thread, as far as they are loaded:
   * {@link loadOlderChatThreadReplies} loads older replies.
   */
  abstract getChatThread(
    params: GetChatThreadParams,
  ): Promise<ChatThreadDetail>;
  /** Toggles the current user's reaction on a message inside a thread. */
  abstract toggleChatThreadReaction(
    params: ToggleChatThreadReactionParams,
  ): Promise<ChatMessage>;
  /** Marks every reply of a thread as read for the current user. */
  abstract markChatThreadRead(params: MarkChatThreadReadParams): Promise<void>;
  /** Marks every thread of a conversation as read for the current user. */
  abstract markAllChatThreadsRead(chatId: string): Promise<void>;
  /** Marks the whole conversation read, threads included ("Mark as read"). */
  abstract markChatRead(chatId: string): Promise<void>;
  /** Advances the main boundary through one genuinely visible Matrix event. */
  abstract markChatReadThrough(chatId: string, eventId: string): Promise<void>;
  /** Initial per-conversation read state; live changes use `unread:changed`. */
  abstract getUnread(): Promise<Record<string, ChatUnread>>;

  /**
   * Puts one conversation in a personal section, and in no other, or back in
   * the default lists. Without an order it has no place of its own there.
   */
  abstract setChatSection(params: SetChatSectionParams): Promise<void>;

  /** The user's sections; live changes use `sections:changed`. */
  async getChatOrganisation(): Promise<ChatOrganisation> {
    return DEFAULT_CHAT_ORGANISATION;
  }
  /** Adds a section before the others, just below Favourites. */
  async createChatSection(_name: string): Promise<ChatSection> {
    void _name;
    throw new Error("Chat sections are not supported by this driver.");
  }
  async renameChatSection(_section: ChatSection): Promise<void> {
    void _section;
    throw new Error("Chat sections are not supported by this driver.");
  }
  async reorderChatSections(_sectionIds: string[]): Promise<void> {
    void _sectionIds;
    throw new Error("Chat sections are not supported by this driver.");
  }
  /** Its conversations go back to the default lists. */
  async deleteChatSection(_sectionId: string): Promise<void> {
    void _sectionId;
    throw new Error("Chat sections are not supported by this driver.");
  }
  /** Lists direct chats and groups apart, on every device of the account. */
  async setSplitOtherChats(_split: boolean): Promise<void> {
    void _split;
    throw new Error("Chat sections are not supported by this driver.");
  }

  /**
   * Gives one conversation a notification level of its own. It cannot go back
   * to inheriting the global setting from here: only other clients can do it.
   */
  async setChatNotificationLevel(
    _chatId: string,
    _level: ChatEffectiveNotificationLevel,
  ): Promise<void> {
    void _chatId;
    void _level;
    throw new Error(
      `${this.constructor.name}.setChatNotificationLevel: notification levels are not supported by this driver.`,
    );
  }

  /**
   * Flags one conversation unread for the current user, or clears the flag.
   * The flag shows the conversation unread without any unread message.
   */
  abstract setChatMarkedUnread(
    chatId: string,
    markedUnread: boolean,
  ): Promise<void>;
  /**
   * The conversation starts showing, then stops: its thread replies until then
   * no longer show it unread, while the threads keep them unread.
   */
  abstract startChatVisit(chatId: string): Promise<void>;
  abstract endChatVisit(chatId: string): Promise<void>;

  /**
   * Leaves a conversation and removes its history from the current account.
   * Unsupported by default so account drivers opt into the destructive flow.
   */
  async removeChatFromHistory(
    _chatId: string,
  ): Promise<RemoveChatFromHistoryResult> {
    void _chatId;
    throw new Error(
      `${this.constructor.name}.removeChatFromHistory: conversation history removal is not supported by this driver.`,
    );
  }

  // --- Composition --------------------------------------------------------
  // Unsupported by default so drivers can opt into composition incrementally.
  // Implementations advertise each supported surface through capability flags.

  async sendChatMessage(_params: SendChatMessageParams): Promise<ChatMessage> {
    void _params;
    throw new Error(
      `${this.constructor.name}.sendChatMessage: composition is not supported by this driver.`,
    );
  }

  /**
   * Stores a file on the backend without posting anything yet, so the composer
   * can show it as pending until the user sends the message. The send methods
   * then post it through their `attachment` parameter.
   */
  async uploadChatAttachment(
    _params: UploadChatAttachmentParams,
  ): Promise<ChatAttachment> {
    void _params;
    throw new Error(
      `${this.constructor.name}.uploadChatAttachment: attachments are not supported by this driver.`,
    );
  }

  /** Fetches the content of an attachment carried by a message. */
  async downloadChatAttachment(
    _params: DownloadChatAttachmentParams,
  ): Promise<Blob> {
    void _params;
    throw new Error(
      `${this.constructor.name}.downloadChatAttachment: attachments are not supported by this driver.`,
    );
  }

  /** The signed-in user's own profile on this account. */
  async getChatProfile(): Promise<ChatUser> {
    throw new Error(
      `${this.constructor.name}.getChatProfile: profiles are not supported by this driver.`,
    );
  }

  /** Image of a conversation's avatar. Without one, the UI keeps its visual. */
  async getChatAvatar(_params: GetChatAvatarParams): Promise<Blob> {
    void _params;
    throw new Error(
      `${this.constructor.name}.getChatAvatar: avatars are not supported by this driver.`,
    );
  }

  /**
   * A message quoted by a reply (`ChatMessage.replyToId`), fetched by id when
   * no loaded page holds it. Throws when it cannot be loaded.
   */
  async getQuotedChatMessage(
    _params: GetQuotedChatMessageParams,
  ): Promise<ChatQuotedMessage> {
    void _params;
    throw new Error(
      `${this.constructor.name}.getQuotedChatMessage: replies are not supported by this driver.`,
    );
  }

  async editChatMessage(_params: EditChatMessageParams): Promise<ChatMessage> {
    void _params;
    throw new Error(
      `${this.constructor.name}.editChatMessage: message editing is not supported by this driver.`,
    );
  }

  async deleteChatMessage(
    _params: DeleteChatMessageParams,
  ): Promise<ChatMessage> {
    void _params;
    throw new Error(
      `${this.constructor.name}.deleteChatMessage: message deletion is not supported by this driver.`,
    );
  }

  /** Sends a volatile typing state. Unsupported drivers silently ignore it. */
  async sendChatTyping(_params: SendChatTypingParams): Promise<void> {
    void _params;
  }

  /**
   * The user started composing in this conversation. A driver may prepare the
   * next send ahead of time, so sending only posts the message. Best effort.
   */
  prepareChatSend(_chatId: string): void {
    void _chatId;
  }

  /**
   * A message is shown still encrypted. A driver may start its decryption and
   * publish it again once readable. Best effort.
   */
  ensureMessageDecrypted(_chatId: string, _messageId: string): void {
    void _chatId;
    void _messageId;
  }

  /** A message is displayed, for the decryption measures of a driver. */
  noteMessageShown(_chatId: string, _messageId: string): void {
    void _chatId;
    void _messageId;
  }

  /**
   * Subscribes to the current typers of one conversation. This deliberately
   * stays outside React Query: typing is ephemeral and must never enter an
   * infinite timeline cache or survive a page reload.
   */
  subscribeToChatTyping(
    _chatId: string,
    _listener: ChatTypingListener,
  ): () => void {
    void _chatId;
    void _listener;
    return () => {};
  }

  /** Whether {@link getChatThreads} leaves older threads to load. */
  async hasMoreChatThreads(_chatId: string): Promise<boolean> {
    void _chatId;
    return false;
  }

  /** Loads the next page of older threads into {@link getChatThreads}. */
  async loadMoreChatThreads(_chatId: string): Promise<void> {
    void _chatId;
  }

  /**
   * Loads the page of replies before those {@link getChatThread} has, while
   * its detail says older replies remain.
   */
  async loadOlderChatThreadReplies(
    _params: GetChatThreadParams,
  ): Promise<void> {
    void _params;
  }

  async sendChatThreadReply(
    _params: SendChatThreadReplyParams,
  ): Promise<ChatThreadMutationResult> {
    void _params;
    throw new Error(
      `${this.constructor.name}.sendChatThreadReply: composition is not supported by this driver.`,
    );
  }

  async startChatThread(
    _params: StartChatThreadParams,
  ): Promise<ChatThreadMutationResult> {
    void _params;
    throw new Error(
      `${this.constructor.name}.startChatThread: composition is not supported by this driver.`,
    );
  }

  /**
   * Creates a brand-new conversation for exactly these participants (a direct
   * chat for one, a group for several) and resolves with it. Idempotent where it
   * can be: a driver that already has a conversation for the set SHOULD return it
   * rather than create a duplicate. Drives the New Chat "start a conversation"
   * flow — the UI creates the conversation lazily, on confirming the selection.
   * Unsupported by default so drivers opt in (see `supportsConversationCreation`).
   */
  async createChatForUsers(_userIds: string[]): Promise<LocalChat> {
    void _userIds;
    throw new Error(
      `${this.constructor.name}.createChatForUsers: creating a conversation is not supported by this driver.`,
    );
  }

  // --- Incoming invitations -----------------------------------------------
  // Unsupported by default so drivers opt into the invitation flow. The Matrix
  // driver implements both.

  /**
   * Accepts the pending incoming invitation for `chatId` and resolves with the
   * now-joined conversation, so the open route can switch from the invitation
   * detail view to the normal timeline. Unsupported by default.
   */
  async acceptChatInvitation(_chatId: string): Promise<LocalChat> {
    void _chatId;
    throw new Error(
      `${this.constructor.name}.acceptChatInvitation: invitations are not supported by this driver.`,
    );
  }

  /**
   * Refuses the pending incoming invitation for `chatId`, removing it from the
   * conversation list. Unsupported by default.
   */
  async refuseChatInvitation(_chatId: string): Promise<void> {
    void _chatId;
    throw new Error(
      `${this.constructor.name}.refuseChatInvitation: invitations are not supported by this driver.`,
    );
  }

  // --- Connection lifecycle (generic) -------------------------------------
  // Default implementations make a driver "connected" with no handshake, so
  // backends that need no handshake need not override them. Stateful backends
  // override `connect` to drive an auth flow. Connection state is
  // owned by React Query (see `useChatConnection`), not a bespoke store.

  /** Run once when the driver becomes the active driver. Default: no-op. */
  initialize(): void {}

  /** Run on teardown (logout / unmount). Releases listeners, stops clients. */
  destroy(): void {}

  /** Awaitable barrier used before leaving the account/origin. */
  async shutdown(): Promise<void> {
    this.destroy();
  }

  async logout(): Promise<void> {
    await this.shutdown();
  }

  /** Explicit recovery after lost local device keys; keeps the old stores. */
  async replaceLostDeviceSession(_user: User): Promise<ChatConnectionState> {
    void _user;
    throw new Error("Device recovery is not available.");
  }

  /**
   * Opens the chat-backend connection for the given Hub user (auth handshake,
   * client bootstrap…) and resolves with the resulting connection state. The
   * default makes the backend immediately usable with no handshake. The result
   * is cached/observed through React Query.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async connect(user: User | null | undefined): Promise<ChatConnectionState> {
    return { status: "connected", chatUser: null };
  }

  /**
   * Starts the sign-in of a connection waiting for the user's email
   * (`sign-in-required`). Resolves with its next step; throws
   * `ChatSignInError` when the email does not lead to a usable server.
   */
  async signIn(
    _user: User,
    _email: string,
    _options?: ChatSignInOptions,
  ): Promise<ChatSignInResult> {
    void _user;
    void _email;
    void _options;
    throw new Error("Signing in with an email is not available.");
  }

  /**
   * Subscribes to the driver's SINGLE GLOBAL real-time event stream. The driver
   * invokes `listener` for every backend event across all conversations (new
   * messages anywhere, reactions, invitations, conversation-list changes…),
   * sourced from its transport (Matrix `/sync`, SSE, WebSocket…). The React
   * Query bridge (`useChatEvents`) then patches or invalidates the matching
   * cache. Mounted once for the whole messaging app, not per conversation.
   * Drivers without real-time support return a no-op. Returns an unsubscribe fn.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  subscribeToEvents(listener: ChatEventListener): () => void {
    return () => {};
  }
}
