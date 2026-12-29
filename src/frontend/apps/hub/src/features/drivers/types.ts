import { FooterProps } from "@gouvfr-lasuite/ui-components";

import { AvatarColor } from "@/features/ui/components/avatar/palette";

export type AccountId = string;

export type ChatRef = {
  accountId: AccountId;
  chatId: string;
};

export type ChatAccountConfig = {
  accountId: AccountId;
  label: string;
  criticality: "required" | "optional";
  enabled: boolean;
  settings?: Record<string, unknown>;
  /**
   * Who the user is on this account. `"hub"` (default): the Hub user, as on a
   * chat server provisioned from the Hub's identity provider. `"account"`: an
   * identity of its own (Tchap), shown from the driver's `getChatProfile`.
   */
  identity?: "hub" | "account";
};

export type User = {
  id: string;
  email: string;
  full_name?: string;
  short_name?: string;
  language: string | null;
  last_release_note_seen?: string | null;
};

/**
 * Visual identity of a conversation row: initials avatar, an emoji, or a
 * Material-icon name. The shape mirrors what the backend will eventually
 * return as the `visual` field of a `Chat`.
 */
export type ChatVisual =
  | { kind: "initials" }
  | { kind: "emoji"; emoji: string }
  | { kind: "icon"; icon: string };

/**
 * Read state lives outside the conversation and message payloads so a receipt
 * can move the unread dot without invalidating either cache. `highlight` is a
 * stronger Matrix notification (for example a mention). `markedUnread` is set
 * when the user marked the conversation unread, which also sets `unread`.
 */
export type ChatUnread = {
  unread: boolean;
  highlight: boolean;
  markedUnread: boolean;
};

/**
 * The current user's relationship to a conversation. `join` is a normal,
 * sendable conversation; `invite` is a pending incoming invitation that must be
 * accepted before its timeline becomes available. Driver-neutral: the Matrix
 * driver maps it from `room.getMyMembership()`. Optional on `LocalChat` for
 * backwards compatibility — a chat without it is treated as `join` (see
 * `isInvitationChat`).
 */
export type ChatMembership = "join" | "invite";

/**
 * Metadata of a pending incoming invitation, carried on an `invite` chat so the
 * invitation view can show who invited the user, when, and why. All fields are
 * optional because an invite room exposes only sparse state.
 */
export type ChatInvitation = {
  /** Matrix id (or backend handle) of the person who sent the invite. */
  inviterId?: string;
  /** Display name of the inviter, when the room state carries it. */
  inviterName?: string;
  /** Free-text reason attached to the invite, when present. */
  reason?: string;
  /** ISO 8601 timestamp of the invitation event, when known. */
  invitedAt?: string;
  /** Whether the invite marks a direct (one-to-one) conversation. */
  isDirect?: boolean;
};

/** How much a conversation notifies the user, once its setting is resolved. */
export type ChatEffectiveNotificationLevel =
  | "all_messages"
  | "mentions_and_following"
  | "mute";

/**
 * The setting of a conversation. `default` means it has none of its own and
 * inherits the user's global setting, which only other clients can restore.
 */
export type ChatNotificationLevel = "default" | ChatEffectiveNotificationLevel;

/** A section the user made to keep conversations in place. */
export type ChatSection = {
  id: string;
  name: string;
};

/** How the user organised the conversation list of an account. */
export type ChatOrganisation = {
  /** In the user's order. Favourites is not one of them: it is always first. */
  sections: ChatSection[];
  /**
   * Whether the conversations left out of the sections are listed as direct
   * chats and groups rather than together.
   */
  splitsOtherChats: boolean;
};

export type LocalChat = {
  encryption?: "encrypted" | "plaintext" | "unknown";
  id: string;
  lastActivityAt?: string;
  name: string;
  /**
   * The personal section the user put the conversation in, Favourites
   * included (`FAVOURITES_SECTION_ID`), or `null`.
   */
  sectionId: string | null;
  /** Place the user gave it there, from 0 to 1. Absent until they move it. */
  sectionOrder?: number;
  /**
   * Determines whether the conversation has a single counterpart or several.
   * Explicit (rather than inferred from the name) so the data shape stays
   * stable when the real backend ships.
   */
  kind: "direct" | "group";
  /**
   * Whether the conversation is one between people, with one of them or
   * several, rather than a group with a name of its own.
   */
  isDirectMessage: boolean;
  /**
   * User ids that make up the conversation. The current user is implicit, so a
   * direct chat carries one participant and a group chat carries two or more.
   */
  participantIds: string[];
  visual: ChatVisual;
  /**
   * Image of the conversation: its own avatar, or the other person's in a
   * direct chat. Opaque to the UI, which loads it with `Driver.getChatAvatar`
   * and keeps `visual` while it loads or when there is none.
   */
  avatarUrl?: string;
  /**
   * The current user's membership. Optional for backwards compatibility: chats
   * that omit it are treated as joined (see `isInvitationChat`). Matrix-mapped
   * chats always set it.
   */
  membership?: ChatMembership;
  /** Invitation metadata; present only when `membership === "invite"`. */
  invitation?: ChatInvitation;
  /**
   * Absent for an invitation, and while the driver has not loaded the setting.
   */
  notificationLevel?: ChatNotificationLevel;
  /** What `notificationLevel` amounts to, the inherited setting included. */
  effectiveNotificationLevel?: ChatEffectiveNotificationLevel;
};

export type Chat = LocalChat & {
  accountId: AccountId;
  ref: ChatRef;
};

export type MergedChatsResult = {
  /** Conversations of every account, in no given order. */
  chats: Chat[];
  byAccount: Map<AccountId, Chat[]>;
  accountErrors: Map<AccountId, unknown>;
  isLoadingRequiredAccounts: boolean;
  isLoading: boolean;
  isError: boolean;
};

export type LocalizedThemeCustomization<T> = {
  default: T;
  [key: string]: T;
};

export interface ThemeCustomization {
  footer?: LocalizedThemeCustomization<FooterProps>;
}

export type ApiConfig = {
  /** Empty when PostHog is not configured for the environment. */
  POSTHOG_KEY?: { id?: string; host?: string };
  ENVIRONMENT?: string;
  RELEASE?: string;
  FRONTEND_THEME?: string;
  /** Chat environment: `local`, `tchap-preprod` or `tchap-prod`. */
  FRONTEND_CHAT_ENVIRONMENT?: string;
  FRONTEND_HIDE_GAUFRE?: boolean;
  FRONTEND_SILENT_LOGIN_ENABLED?: boolean;
  FRONTEND_EXTERNAL_HOME_URL?: string;
  FRONTEND_CSS_URL?: string;
  FRONTEND_JS_URL?: string;
  LANGUAGES: [string, string][];
  LANGUAGE_CODE: string;
  theme_customization?: ThemeCustomization;
};

export interface APIList<T> {
  count: number;
  next?: string | null;
  previous?: string | null;
  results: T[];
}

export type ChatMessageAuthor = {
  id: string;
  name: string;
  initials: string;
  color: AvatarColor;
  /** Profile picture, loaded through the driver's `getChatAvatar`. */
  avatarUrl?: string;
};

export type ChatUser = ChatMessageAuthor & {
  email: string;
  /** Secondary line shown in people search results. */
  subtitle: string;
};

/**
 * A member of one conversation. Kept separate from `ChatUser`: room membership
 * comes from the room state and may expose less profile data than directory
 * search. `secondaryText` can be an email, organization, or Matrix id.
 */
export type ChatMember = {
  id: string;
  /** Display name, followed by the id when another member shares it. */
  name: string;
  secondaryText: string;
  /** Display name alone: the text a mention of this member shows. */
  rawName?: string;
  /** Profile picture, loaded through the driver's `getChatAvatar`. */
  avatarUrl?: string;
  isCurrentUser?: boolean;
};

/** Read-only membership snapshot used by the conversation members modal. */
export type ChatMembers = {
  present: ChatMember[];
  pendingInvites: ChatMember[];
};

/** A user who reacted with an emoji, as the reaction tooltip names them. */
export type ChatReactionSender = {
  /** User id, or `"me"` for the current user, as `ChatMessage.authorId`. */
  id: string;
  /** Display name in the conversation. */
  name: string;
};

/**
 * One emoji's worth of reactions on a message, aggregated across users: the
 * count and whether the current user is part of it for the chip, and who
 * reacted for its tooltip.
 */
export type ChatReaction = {
  /** Native emoji character, e.g. "👍". */
  emoji: string;
  /** Number of users who reacted with this emoji. Always >= 1 when present. */
  count: number;
  /** Whether the current user reacted with this emoji. */
  reactedByMe: boolean;
  /**
   * Users who reacted, once each, in the order they reacted. Absent when the
   * driver does not tell who reacted.
   */
  senders?: ChatReactionSender[];
};

/**
 * Lightweight thread marker carried on the message a thread hangs off. Present
 * only on messages that started a thread — drives the thread button rendered
 * under the bubble (see the `chat-thread-button` design).
 */
export type ChatThreadSummary = {
  /** Thread id — used to open the thread detail panel. */
  id: string;
  /** Total number of replies in the thread. */
  replyCount: number;
  /** Replies the current user has not read yet. `0` when fully read. */
  unreadCount: number;
  /** Unread replies that mention the current user. Absent when none does. */
  mentionCount?: number;
};

/**
 * Driver-owned locator of a stored file. Serializable so it can live in the
 * React Query cache; the UI never inspects it and only hands it back to
 * `Driver.downloadChatAttachment`.
 */
export type ChatAttachmentSource = Readonly<Record<string, unknown>>;

/**
 * A file carried by a message. `image` attachments render inline in the
 * timeline; every other file renders as a card with its type icon.
 */
export type ChatAttachment = {
  kind: "image" | "file";
  name: string;
  mimetype: string;
  /** Size in bytes, when the sender declared it. */
  size?: number;
  /** Intrinsic image dimensions, when known; used to reserve layout space. */
  width?: number;
  height?: number;
  source: ChatAttachmentSource;
};

/** A message as the composer hands it over for sending or editing. */
export type ChatComposedMessage = {
  /** Plain body: the text as typed (markdown included), mentions as names. */
  content: string;
  /** Same message as HTML in the Matrix `org.matrix.custom.html` subset, when formatted. */
  htmlContent?: string;
  /** Users mentioned on purpose, in order and without duplicates. */
  mentionedUserIds?: string[];
};

export type ChatMessage = {
  /**
   * `encrypted-pending`: being decrypted. `encrypted-missing-key`: its key has
   * not been received yet, a key backup restore can still bring it.
   * `encrypted-unavailable` / `encrypted-error`: other decryption failures.
   */
  availability?:
    | "clear"
    | "encrypted-pending"
    | "encrypted-missing-key"
    | "encrypted-unavailable"
    | "encrypted-error"
    | "unsupported-media";
  id: string;
  authorId: string;
  /** Text of the message, or the caption of an attachment (often empty). */
  content: string;
  /**
   * Formatted version of `content`: untrusted HTML in the Matrix
   * `org.matrix.custom.html` subset. Render it only through `MessageContent`;
   * `content` stays the plain text for previews, copy and editing.
   */
  htmlContent?: string;
  /** Present when the message carries a file instead of plain text. */
  attachment?: ChatAttachment;
  /** ISO 8601 string. Use `formatChatTime` from @/features/chat/formatTimestamp for display. */
  timestamp: string;
  /** Aggregated reactions, in stable insertion order. Empty when none. */
  reactions: ChatReaction[];
  /** Matrix redaction rendered as a stable tombstone rather than a removed row. */
  isDeleted?: boolean;
  /** Whether the visible body comes from an `m.replace` relation. */
  isEdited?: boolean;
  /** Server-derived permissions for the connected user. */
  canEdit?: boolean;
  canDelete?: boolean;
  /** Could not be sent: only this browser knows it, until it is sent again. */
  sendFailed?: boolean;
  /** The send it came from, for a message of this device. */
  transactionId?: string;
  /** Set when this message opened a thread; omitted otherwise. */
  thread?: ChatThreadSummary;
  /** Id of the message this one replies to, quoted above it. */
  replyToId?: string;
};

/** A message as quoted above a reply to it, with who sent it. */
export type ChatQuotedMessage = {
  message: ChatMessage;
  author: ChatMessageAuthor;
  /** Thread the message is a reply in; omitted in the main timeline. */
  threadId?: string;
};

/** Volatile room member identity used only by the typing indicator. */
export type ChatTypingUser = {
  id: string;
  name: string;
  /** Profile picture, loaded through the driver's `getChatAvatar`. */
  avatarUrl?: string;
};

export type ChatMessagesPage = {
  messages: ChatMessage[];
  authors: ChatMessageAuthor[];
  /** Cursor for the page immediately older than this one. */
  nextCursor: string | null;
  /** Cursor for the page immediately newer than this one. */
  newerCursor?: string | null;
  /** True only when this page reaches the genuine live end of the room. */
  isAtLiveEnd?: boolean;
  /**
   * Message a contextual page is built around. It differs from the requested
   * anchor when that event is not shown, such as a reaction or an edit.
   */
  anchorId?: string;
};

/** Persistent read boundary for one room's Matrix main timeline. */
export type ChatMainTimelineUnread = {
  /** Whether messages from others follow the boundary. */
  hasUnread: boolean;
  /**
   * Whether the person's receipt on the homeserver is behind
   * `liveEndReceiptId`. Like Element, reading then sends one even with no
   * message left to read, as for one deleted before it was read: the
   * homeserver counts what the receipt has not reached.
   */
  isReceiptBehind: boolean;
  /** Last persisted or locally-confirmed event before the unread boundary. */
  readUpToId: string | null;
  /** First eligible remote message after the boundary, when it is loaded. */
  firstUnreadId: string | null;
  /** Last main-timeline message at the genuine live end. */
  liveEndId: string | null;
  /**
   * Event a read receipt through `liveEndId` goes on: the last event of
   * someone else it covers, hidden ones such as a deletion included.
   */
  liveEndReceiptId: string | null;
};

/**
 * One row of the threads tools panel — a thread scoped to a single
 * conversation. The driver is the swap point: a real backend returns this
 * shape, or a richer one the driver narrows down.
 */
export type ChatThread = {
  id: string;
  /** Id of the message the thread hangs off. */
  rootMessageId: string;
  /** Author of the most recent reply — shown in the list row. */
  author: ChatMessageAuthor;
  /** ISO 8601 timestamp of the most recent reply. */
  lastReplyAt: string;
  /** Preview text of the most recent reply. */
  lastReplyPreview: string;
  /** Lets the UI localize a redacted latest-reply tombstone. */
  lastReplyDeleted?: boolean;
  /** Total number of replies. */
  replyCount: number;
  /** Replies the current user has not read yet. `0` when fully read. */
  unreadCount: number;
  /** Unread replies that mention the current user. Absent when none does. */
  mentionCount?: number;
};

/**
 * Full content of a single thread, shown in the thread detail view: the root
 * message followed by its replies.
 */
export type ChatThreadDetail = {
  id: string;
  rootMessageId: string;
  /** Root message first, then replies in chronological order. */
  messages: ChatMessage[];
  /** Authors referenced by `messages`, for avatar/name lookup. */
  authors: ChatMessageAuthor[];
  /**
   * Index in `messages` of the first unread reply, or `null` when nothing is
   * unread. Drives the "Unread" separator in the detail view.
   */
  firstUnreadIndex: number | null;
  /**
   * Older replies remain to load above `messages`, which then hold the
   * latest replies only. Absent for a thread loaded from its root.
   */
  hasOlderReplies?: boolean;
};

export type ChatThreadMutationResult = {
  /** Reply message that was sent inside the thread. */
  message: ChatMessage;
  /** Updated thread list row. */
  thread: ChatThread;
  /** Updated thread detail snapshot. */
  threadDetail: ChatThreadDetail;
  /** Root timeline message with its latest thread summary. */
  rootMessage: ChatMessage;
};

/**
 * The user connected to a chat account. Credentials stay inside the driver.
 */
export type ChatLocalUser = {
  userId: string;
};
