import { Button, Tooltip } from "@gouvfr-lasuite/ui-components";
import { type EventProperty, trackEvent } from "@/features/analytics/analytics";
import {
  ArrowUp,
  AttachFile,
  Edit,
  XMark,
} from "@gouvfr-lasuite/ui-components/icons";
import {
  FormEvent,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/Auth";
import type {
  ChatAttachment,
  ChatComposedMessage,
} from "@/features/drivers/types";
import { notify } from "@/features/ui/components/toast";

import { MAX_PENDING_ATTACHMENTS } from "../attachments";
import {
  type ComposerDraft,
  EMPTY_DRAFT,
  fieldDraft,
  joinDrafts,
  rangeHasMention,
  trimDraft,
} from "../composer/composerDraft";
import {
  loadComposerDraft,
  saveComposerDraft,
} from "../composer/composerDraftStore";
import { mentionsFromFormattedBody } from "../composer/editDraftMentions";
import { linkPastedOnSelection } from "../composer/pastedLink";
import { serializeComposerDraft } from "../composer/serializeComposerDraft";
import { hasEmoji } from "../emojiText";
import type { UploadChatAttachment } from "../hooks/useChatAttachmentActions";
import { useComposerDraft } from "../hooks/useComposerDraft";
import { useEmojiShortcodeAutocomplete } from "../hooks/useEmojiShortcodeAutocomplete";
import { useMentionAutocomplete } from "../hooks/useMentionAutocomplete";
import type { ComposerMentionSource } from "../hooks/useMentionCandidates";
import { usePendingAttachments } from "../hooks/usePendingAttachments";
import { sendFailureMessage } from "../securityMessages";

import { ComposerAttachments } from "./ComposerAttachments";
import { ComposerEmojiButton } from "./ComposerEmojiButton";
import { ComposerMentionBackdrop } from "./ComposerMentionBackdrop";
import { ComposerSuggestionsStatus } from "./ComposerSuggestionsStatus";
import { EmojiShortcodeAutocomplete } from "./EmojiShortcodeAutocomplete";
import { MentionAutocomplete } from "./MentionAutocomplete";

type ChatComposerProps = {
  /** Input placeholder. Defaults to the conversation composer wording. */
  placeholder?: string;
  /** Accessible name of the input. Defaults to "Message". */
  inputLabel?: string;
  /**
   * Identifies the conversation or thread the draft belongs to. Each one keeps
   * its own draft until it is sent, so a message typed for one is still there
   * on coming back and can never be sent to another.
   */
  conversationId?: string;
  /**
   * The people of a new conversation are being chosen: while they change, what
   * is typed and the attached files follow, whichever conversation they resolve
   * to. Leaving this state leaves them behind, in its own draft.
   */
  followsSelection?: boolean;
  disabled?: boolean;
  isSubmitting?: boolean;
  autoFocus?: boolean;
  /**
   * Imperative focus trigger: whenever this number changes (and the input is
   * enabled), the composer takes focus. Lets the New Chat search bar move focus
   * into the composer on Enter without holding a ref to it.
   */
  focusSignal?: number;
  /** Message of the error toast when `onSubmit` rejects. Defaults to a generic one. */
  errorMessage?: string;
  /** Receives the text as typed and its formatted version (markdown, mentions). */
  onSubmit?: (message: ChatComposedMessage) => Promise<unknown> | unknown;
  /** Message whose current text should be edited by this composer. */
  editDraft?: { id: string; content: string; htmlContent?: string } | null;
  onCancelEdit?: () => void;
  /**
   * Opens the last message of this user for editing, from the up arrow of the
   * empty composer. Returns false when there is none, the arrow then doing
   * nothing.
   */
  onEditLastMessage?: () => boolean;
  /** Reports real keyboard input for volatile typing notifications. */
  onTypingActivity?: (hasText: boolean) => Promise<unknown> | unknown;
  /**
   * Posts one uploaded file to the surface's conversation or thread.
   * Providing it shows the attach button.
   */
  onSendAttachment?: (attachment: ChatAttachment) => Promise<unknown>;
  /**
   * Uploads a picked, dropped or pasted file. Omitted while files cannot be
   * stored yet (no conversation, or an account without file support), which
   * disables the attach button.
   */
  onUploadAttachment?: UploadChatAttachment;
  /**
   * Called once everything submitted together (text, then each file) has been
   * posted; never after an edit. Lets a surface defer what would unmount the
   * composer mid-way, such as opening a newly created thread.
   */
  onSubmitted?: () => void;
  /** Same moment as `onSubmitted`, for a surface to tell what was sent and how. */
  onMessageSent?: (details: {
    trigger: EventProperty<"message:sent", "trigger">;
    hasAttachment: boolean;
  }) => void;
  /**
   * Area where dropped files are added to this composer, such as the whole
   * conversation or thread. Defaults to the composer itself.
   */
  dropTargetRef?: RefObject<HTMLElement | null>;
  /** People `@` offers to mention; without it, `@` is plain text. */
  mentions?: ComposerMentionSource;
  /** Where the composer stands, for analytics. Defaults to the conversation. */
  surface?: EventProperty<"emoji:inserted", "surface">;
};

const hasDraggedFiles = (event: DragEvent) =>
  event.dataTransfer?.types.includes("Files") ?? false;

const isPlainArrowUp = (event: KeyboardEvent<HTMLTextAreaElement>) =>
  event.key === "ArrowUp" &&
  !event.shiftKey &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey;

/**
 * Up from the first line, the caret goes to the start of the text, as macOS
 * and Linux do: Windows leaves it in place. Checked once the browser has
 * moved it, the only way to tell the first line of wrapped text.
 */
const moveCaretToStartPastFirstLine = (input: HTMLTextAreaElement) => {
  const { selectionStart, selectionEnd } = input;
  requestAnimationFrame(() => {
    if (
      document.activeElement === input &&
      input.selectionStart === selectionStart &&
      input.selectionEnd === selectionEnd
    ) {
      input.setSelectionRange(0, 0);
    }
  });
};

export const ChatComposer = ({
  placeholder,
  inputLabel,
  conversationId,
  followsSelection = false,
  disabled = false,
  isSubmitting = false,
  autoFocus = false,
  focusSignal,
  errorMessage,
  onSubmit,
  editDraft,
  onCancelEdit,
  onEditLastMessage,
  onTypingActivity,
  onSendAttachment,
  onUploadAttachment,
  onSubmitted,
  onMessageSent,
  dropTargetRef,
  mentions,
  surface = "main",
}: ChatComposerProps) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { user } = useAuth();
  // Drafts stay on disk: people sharing a browser never see each other's.
  const draftKey =
    user && conversationId ? `${user.id}:${conversationId}` : undefined;
  const {
    draft,
    draftRef,
    setDraft,
    onChange: onDraftChange,
    onCopy,
    onDragStart,
    onKeyDown: onDraftKeyDown,
    onSelect: onDraftSelect,
    onPointerDown,
    onPointerUp,
    replaceRange,
    insertMention,
  } = useComposerDraft(inputRef, editDraft ? undefined : draftKey);
  const [isSubmittingDraft, setIsSubmittingDraft] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const draftKeyRef = useRef(draftKey);
  const followedSelectionRef = useRef(followsSelection);
  // Changes when the composer moves on to another message than the one typed.
  const compositionRef = useRef(0);
  const wasEditingRef = useRef(false);
  const handledFocusSignalRef = useRef<number | undefined>(undefined);
  const trimmedDraft = useMemo(() => draft.text.trim(), [draft.text]);
  const draftHasEmoji = useMemo(() => hasEmoji(draft.text), [draft.text]);
  const {
    items: pendingItems,
    addFiles: queueFiles,
    remove: removeAttachment,
    retry: retryAttachment,
    clear: clearAttachments,
    isFull: isAttachmentQueueFull,
    hasRefusedFiles,
  } = usePendingAttachments(onUploadAttachment);
  const isBusy = isSubmitting || isSubmittingDraft;
  const autocomplete = useMentionAutocomplete({
    source: mentions,
    inputRef,
    draftRef,
    insertMention,
    disabled: disabled || isSubmitting,
  });
  const trackEmojiInserted = useCallback(
    (trigger: EventProperty<"emoji:inserted", "trigger">) =>
      trackEvent("emoji:inserted", {
        trigger,
        surface,
        is_edit: Boolean(editDraft),
      }),
    [editDraft, surface],
  );
  const onShortcodeInserted = useCallback(
    () => trackEmojiInserted("autocomplete"),
    [trackEmojiInserted],
  );
  const onPickedEmojiInserted = useCallback(
    () => trackEmojiInserted("picker"),
    [trackEmojiInserted],
  );
  const shortcodes = useEmojiShortcodeAutocomplete({
    inputRef,
    draftRef,
    replaceRange,
    onInserted: onShortcodeInserted,
    disabled: disabled || isSubmitting,
  });
  // One list at a time: `@` and `:` never start the same word. The textarea
  // points at it and its selected row; a textbox has no `aria-expanded`, the
  // list opening is announced instead.
  const openList = [autocomplete, shortcodes].find(({ isOpen }) => isOpen);
  let suggestionsMessage = "";
  if (autocomplete.isOpen) {
    suggestionsMessage = t(
      "{{count}} mention suggestions, use the arrow keys to choose",
      { count: autocomplete.items.length },
    );
  } else if (shortcodes.isOpen) {
    suggestionsMessage = t(
      "{{count}} emoji suggestions, use the arrow keys to choose",
      { count: shortcodes.items.length },
    );
  }
  // An edit only replaces text: queued files stay aside until it is done.
  const showsAttachments = Boolean(onSendAttachment) && !editDraft;
  const canAttach =
    showsAttachments && Boolean(onUploadAttachment) && !disabled;
  const attachments = showsAttachments ? pendingItems : [];
  const readyAttachments = attachments.flatMap((item) =>
    item.status === "ready" ? [item] : [],
  );
  // Every queued file must be stored first: a failed one is retried or removed
  // rather than silently left out of the message.
  const hasUnstoredAttachments = readyAttachments.length < attachments.length;
  const canSubmit =
    Boolean(onSubmit) &&
    !disabled &&
    !isBusy &&
    !hasUnstoredAttachments &&
    (trimmedDraft.length > 0 || readyAttachments.length > 0);

  const resizeInput = useCallback(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    // Reset before measuring so removed text and wider layouts can shrink the
    // field. An empty draft keeps rows={1}: the placeholder can wrap while the
    // tools panel animates from zero width and must not determine its height.
    input.style.height = "auto";
    if (input.value) {
      input.style.height = `${input.scrollHeight}px`;
    }
    // The backdrop wraps and scrolls like the text above it.
    editorRef.current?.style.setProperty(
      "--hub-composer-scrollbar-width",
      `${input.offsetWidth - input.clientWidth}px`,
    );
    if (backdropRef.current) {
      backdropRef.current.scrollTop = input.scrollTop;
    }
  }, []);

  useLayoutEffect(() => {
    resizeInput();
  }, [draft, resizeInput]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    let previousWidth: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width === previousWidth) {
        return;
      }
      // Ignore height changes caused by our own measurement.
      previousWidth = entry.contentRect.width;
      resizeInput();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [resizeInput]);

  // Show the draft of the conversation the composer now belongs to, before
  // paint: the text of conversation A must not appear in conversation B. The
  // draft left behind is already stored. Only while the people of a new
  // conversation change does the message stay, after the draft that
  // conversation may already hold.
  useLayoutEffect(() => {
    const previous = draftKeyRef.current;
    const followedSelection = followedSelectionRef.current;
    draftKeyRef.current = draftKey;
    followedSelectionRef.current = followsSelection;
    if (previous === draftKey) {
      return;
    }
    const stored = draftKey ? loadComposerDraft(draftKey) : EMPTY_DRAFT;
    if (previous && followedSelection && followsSelection) {
      saveComposerDraft(previous, EMPTY_DRAFT);
      setDraft((typed) => {
        if (!typed.text.trim()) {
          return stored;
        }
        return stored.text ? joinDrafts(stored, "\n", typed) : typed;
      });
      return;
    }
    compositionRef.current += 1;
    setDraft(stored);
    clearAttachments();
  }, [clearAttachments, draftKey, followsSelection, setDraft]);

  useEffect(() => {
    if (!editDraft) {
      // An edit only borrows the field: the draft set aside comes back.
      if (wasEditingRef.current) {
        wasEditingRef.current = false;
        setDraft(draftKey ? loadComposerDraft(draftKey) : EMPTY_DRAFT);
      }
      return;
    }
    wasEditingRef.current = true;
    const edited = fieldDraft({
      text: editDraft.content,
      mentions: mentionsFromFormattedBody(
        editDraft.content,
        editDraft.htmlContent,
      ),
    });
    setDraft(edited);
    const raf = requestAnimationFrame(() => {
      if (document.querySelector('[role="dialog"]')) return;
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(
        edited.text.length,
        edited.text.length,
      );
    });
    return () => cancelAnimationFrame(raf);
  }, [editDraft?.id]);

  useEffect(() => {
    if (!autoFocus || disabled) {
      return;
    }

    const raf = requestAnimationFrame(() => {
      // Becoming ready after SAS must not steal focus from its open modal.
      if (document.querySelector('[role="dialog"]')) return;
      inputRef.current?.focus();
    });

    return () => cancelAnimationFrame(raf);
  }, [autoFocus, disabled]);

  // Move focus into the input whenever the parent bumps `focusSignal` (e.g. the
  // New Chat search bar on Enter), as long as the composer is enabled.
  useEffect(() => {
    if (!focusSignal) {
      handledFocusSignalRef.current = undefined;
      return;
    }
    if (disabled || handledFocusSignalRef.current === focusSignal) {
      return;
    }
    const raf = requestAnimationFrame(() => {
      if (document.querySelector('[role="dialog"]')) return;
      inputRef.current?.focus();
      // Only consume the request after focusing: effect cleanup can cancel the
      // frame before it runs, including during React Strict Mode's first mount.
      handledFocusSignalRef.current = focusSignal;
    });

    return () => cancelAnimationFrame(raf);
  }, [focusSignal, disabled]);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!onSubmit || !canSubmit) {
        return;
      }

      setIsSubmittingDraft(true);
      // Enter submits through `requestSubmit()`, which has no submitter.
      const trigger = (event.nativeEvent as SubmitEvent).submitter
        ? "send_button"
        : "enter";
      // Like Element, empty the field at once: the message already shows as an
      // optimistic bubble, and a conversation keeps what fails to send. Only
      // what has nowhere else to go comes back below: a New Chat message without
      // its conversation yet. The text of an edit stays until it is saved.
      const sent = trimDraft(draftRef.current);
      const text = sent.text;
      const composition = compositionRef.current;
      const sentFrom = draftKeyRef.current;
      if (text.length > 0 && !editDraft) setDraft(EMPTY_DRAFT);
      let textSent = text.length === 0;
      // useChatTyping keeps typing writes ordered; the send never waits for it.
      void onTypingActivity?.(false);
      try {
        if (!textSent) {
          await onSubmit(serializeComposerDraft(sent));
          textSent = true;
        }
        // The text goes first, as in a message with files below it. Each file
        // leaves the list once handed over: to the conversation's send queue,
        // or once posted in a new conversation, where a failure keeps the rest.
        if (!editDraft) {
          for (const item of readyAttachments) {
            await onSendAttachment?.(item.attachment);
            removeAttachment(item.id);
          }
          onMessageSent?.({
            trigger,
            hasAttachment: readyAttachments.length > 0,
          });
          onSubmitted?.();
        }
      } catch (error) {
        // Give the draft back so the user can retry, ahead of anything typed
        // meanwhile, and surface the failure: the send mutations silence the
        // global error handler (noGlobalError), so without this toast a failed
        // send would vanish with no feedback. Never into another conversation.
        const giveBack = (current: ComposerDraft) =>
          current.text.trim() ? joinDrafts(sent, "\n", current) : sent;
        if (!textSent && !editDraft) {
          if (compositionRef.current === composition) {
            setDraft(giveBack);
          } else if (sentFrom) {
            // Moved on meanwhile: it waits in the draft it was written from.
            saveComposerDraft(sentFrom, giveBack(loadComposerDraft(sentFrom)));
          }
        }
        notify.error(
          sendFailureMessage(
            error,
            t,
            errorMessage ??
              t("Your message could not be sent. Please try again."),
          ),
        );
      } finally {
        setIsSubmittingDraft(false);
      }
    },
    [
      canSubmit,
      editDraft,
      errorMessage,
      onMessageSent,
      onSendAttachment,
      onSubmit,
      onSubmitted,
      onTypingActivity,
      draftRef,
      readyAttachments,
      removeAttachment,
      setDraft,
      t,
    ],
  );

  const addFiles = useCallback(
    (
      files: FileList | File[] | null | undefined,
      method: EventProperty<"attachment:added", "method">,
    ) => {
      if (!canAttach || !files || files.length === 0) {
        return;
      }
      const accepted = queueFiles(files);
      for (let index = 0; index < accepted; index += 1) {
        trackEvent("attachment:added", { method });
      }
      inputRef.current?.focus();
    },
    [canAttach, queueFiles],
  );

  // Read by the native drop listeners, which are not re-bound on every render.
  const addFilesRef = useRef(addFiles);
  useEffect(() => {
    addFilesRef.current = addFiles;
  }, [addFiles]);

  // Drag events fire again for every child crossed; count the nesting so the
  // drop state only ends once the pointer leaves the target.
  useEffect(() => {
    const target = dropTargetRef?.current ?? containerRef.current;
    if (!canAttach || !target) {
      return;
    }
    let depth = 0;
    const onDragEnter = (event: DragEvent) => {
      if (!hasDraggedFiles(event)) {
        return;
      }
      event.preventDefault();
      depth += 1;
      setIsDraggingFiles(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!hasDraggedFiles(event) || !event.dataTransfer) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasDraggedFiles(event)) {
        return;
      }
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        setIsDraggingFiles(false);
      }
    };
    const onDrop = (event: DragEvent) => {
      if (!hasDraggedFiles(event)) {
        return;
      }
      event.preventDefault();
      depth = 0;
      setIsDraggingFiles(false);
      addFilesRef.current(event.dataTransfer?.files, "drag_and_drop");
    };
    target.addEventListener("dragenter", onDragEnter);
    target.addEventListener("dragover", onDragOver);
    target.addEventListener("dragleave", onDragLeave);
    target.addEventListener("drop", onDrop);
    return () => {
      target.removeEventListener("dragenter", onDragEnter);
      target.removeEventListener("dragover", onDragOver);
      target.removeEventListener("dragleave", onDragLeave);
      target.removeEventListener("drop", onDrop);
      setIsDraggingFiles(false);
    };
  }, [canAttach, dropTargetRef]);

  const attachLabel = isAttachmentQueueFull
    ? t("{{count}} files maximum per message", {
        count: MAX_PENDING_ATTACHMENTS,
      })
    : t("Attach a file");
  const limitMessage = t("You can attach up to {{count}} files per message.", {
    count: MAX_PENDING_ATTACHMENTS,
  });
  const submitLabel = editDraft ? t("Save changes") : t("Send message");
  const hasBackdrop = draft.mentions.length > 0 || draftHasEmoji;

  const cancelEdit = useCallback(() => {
    void onTypingActivity?.(false);
    onCancelEdit?.();
  }, [onCancelEdit, onTypingActivity]);

  return (
    <div className="hub__chat-composer-container" ref={containerRef}>
      {autocomplete.isOpen && mentions && (
        <MentionAutocomplete
          id={autocomplete.listId}
          accountId={mentions.accountId}
          items={autocomplete.items}
          selectedIndex={autocomplete.selectedIndex}
          optionId={autocomplete.optionId}
          onConfirm={autocomplete.confirm}
        />
      )}
      {shortcodes.isOpen && (
        <EmojiShortcodeAutocomplete
          id={shortcodes.listId}
          inputRef={inputRef}
          triggerStart={shortcodes.triggerStart}
          items={shortcodes.items}
          selectedIndex={shortcodes.selectedIndex}
          optionId={shortcodes.optionId}
          onConfirm={shortcodes.confirm}
        />
      )}
      <ComposerSuggestionsStatus message={suggestionsMessage} />
      {editDraft && (
        <div className="hub__chat-composer-edit" role="status">
          <span className="hub__chat-composer-edit__label">
            <Edit size={16} aria-hidden="true" />
            {t("Editing message")}
          </span>
          <button
            type="button"
            className="hub__chat-composer-edit__cancel"
            aria-label={t("Cancel editing")}
            onClick={cancelEdit}
          >
            <XMark size={16} />
          </button>
        </div>
      )}
      <form
        className="hub__chat-composer"
        data-has-attachments={attachments.length > 0 || undefined}
        data-dragging={isDraggingFiles || undefined}
        data-full={(isDraggingFiles && isAttachmentQueueFull) || undefined}
        onSubmit={handleSubmit}
      >
        <div className="hub__chat-composer__main">
          <ComposerAttachments
            items={attachments}
            onRemove={removeAttachment}
            onRetry={retryAttachment}
            limitNotice={
              showsAttachments && hasRefusedFiles ? limitMessage : undefined
            }
          />
          <div className="hub__chat-composer__field">
            <div
              className="hub__chat-composer__editor"
              ref={editorRef}
              // A disabled textarea draws its own, greyed text.
              data-painted={(hasBackdrop && !disabled) || undefined}
            >
              {hasBackdrop && (
                <ComposerMentionBackdrop
                  ref={backdropRef}
                  draft={draft}
                  source={mentions}
                />
              )}
              <textarea
                ref={inputRef}
                rows={1}
                className="hub__chat-composer__input"
                placeholder={placeholder ?? t("Send a message…")}
                aria-label={inputLabel ?? t("Message")}
                enterKeyHint="send"
                value={draft.text}
                disabled={disabled}
                readOnly={isSubmitting}
                aria-busy={isBusy || undefined}
                aria-autocomplete="list"
                aria-haspopup="listbox"
                aria-controls={openList?.listId}
                aria-activedescendant={openList?.activeOptionId}
                onChange={(event) => {
                  const next = onDraftChange(event);
                  const inputType =
                    (event.nativeEvent as InputEvent).inputType ?? "";
                  const caret = event.currentTarget.selectionEnd;
                  autocomplete.onInput(inputType, next, caret);
                  shortcodes.onInput(inputType, next, caret);
                  void onTypingActivity?.(next.text.trim().length > 0);
                }}
                onSelect={() => {
                  onDraftSelect();
                  autocomplete.onSelectionChange();
                  shortcodes.onSelectionChange();
                }}
                onBlur={() => {
                  autocomplete.onBlur();
                  shortcodes.onBlur();
                }}
                onCopy={onCopy}
                onCut={onCopy}
                onDragStart={onDragStart}
                onPointerDown={onPointerDown}
                onPointerUp={onPointerUp}
                onScroll={(event) => {
                  if (backdropRef.current) {
                    backdropRef.current.scrollTop =
                      event.currentTarget.scrollTop;
                  }
                }}
                onKeyDown={(event) => {
                  // An input method composing text owns its keys, Enter included.
                  if (event.nativeEvent.isComposing || event.keyCode === 229) {
                    return;
                  }
                  if (
                    autocomplete.onKeyDown(event) ||
                    shortcodes.onKeyDown(event) ||
                    onDraftKeyDown(event)
                  ) {
                    return;
                  }
                  if (event.key === "Escape" && editDraft) {
                    event.preventDefault();
                    cancelEdit();
                    return;
                  }
                  if (isPlainArrowUp(event)) {
                    const input = event.currentTarget;
                    if (editDraft) {
                      // The edit stays on its message: no older one opens.
                      moveCaretToStartPastFirstLine(input);
                      return;
                    }
                    // As in Element, the empty field edits the last message
                    // sent, but not while files wait to go with a new one.
                    if (
                      !input.value &&
                      attachments.length === 0 &&
                      onEditLastMessage?.()
                    ) {
                      event.preventDefault();
                    }
                    return;
                  }
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                onPaste={(event) => {
                  // Pasted screenshots arrive as files only; rich text that also
                  // carries an image keeps its normal text paste.
                  const { clipboardData } = event;
                  const { files, types } = clipboardData;
                  if (
                    canAttach &&
                    files.length > 0 &&
                    !types.includes("text/plain")
                  ) {
                    event.preventDefault();
                    addFiles(files, "paste");
                    return;
                  }
                  // A URL pasted on selected text links it, in one undo step.
                  // A mention is a link already: it gets the normal paste.
                  const input = event.currentTarget;
                  const { selectionStart: start, selectionEnd: end } = input;
                  const link =
                    !input.readOnly &&
                    start < end &&
                    !rangeHasMention(draftRef.current.mentions, start, end)
                      ? linkPastedOnSelection(
                          input.value.slice(start, end),
                          clipboardData.getData("text/plain"),
                        )
                      : null;
                  if (link !== null) {
                    event.preventDefault();
                    replaceRange(start, end, link);
                    return;
                  }
                  // Shortcodes pasted in full become emojis once pasted.
                  const pasted = clipboardData.getData("text/plain");
                  if (!input.readOnly && pasted) {
                    setTimeout(() => void shortcodes.onPasted(start, pasted));
                  }
                }}
              />
            </div>
          </div>
        </div>
        <div className="hub__chat-composer__actions">
          <ComposerEmojiButton
            inputRef={inputRef}
            replaceRange={replaceRange}
            disabled={disabled || isSubmitting}
            onInserted={onPickedEmojiInserted}
          />
          {/* Attaching makes no sense while editing: the button leaves. */}
          {showsAttachments && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                tabIndex={-1}
                onChange={(event) => {
                  addFiles(
                    Array.from(event.currentTarget.files ?? []),
                    "attach_button",
                  );
                  // Allows picking the same file again after removing it.
                  event.currentTarget.value = "";
                }}
              />
              <Tooltip
                content={attachLabel}
                placement="top"
                className="hub__delayed-tooltip"
              >
                <Button
                  type="button"
                  size="small"
                  variant="tertiary"
                  color="neutral"
                  aria-label={attachLabel}
                  icon={<AttachFile size={16} aria-hidden="true" />}
                  disabled={!canAttach || isAttachmentQueueFull}
                  onClick={() => fileInputRef.current?.click()}
                />
              </Tooltip>
            </>
          )}
          <Tooltip
            content={submitLabel}
            placement="top"
            className="hub__delayed-tooltip"
          >
            <Button
              type="submit"
              size="small"
              variant="primary"
              color="brand"
              aria-label={submitLabel}
              icon={<ArrowUp size={16} aria-hidden="true" />}
              disabled={!canSubmit}
              aria-disabled={!canSubmit}
            />
          </Tooltip>
        </div>
        {isDraggingFiles && (
          // A full queue would refuse the drop: say so before it happens.
          <div className="hub__chat-composer__dropzone" aria-hidden="true">
            {isAttachmentQueueFull ? limitMessage : t("Drop your files here")}
          </div>
        )}
      </form>
    </div>
  );
};
