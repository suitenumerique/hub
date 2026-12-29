import { Fragment, type Ref } from "react";

import {
  AVATAR_ROOM,
  type ComposerDraft,
  type ComposerMention,
  draftSegments,
} from "../composer/composerDraft";
import { renderEmojiText } from "../formattedContent";
import type { ComposerMentionSource } from "../hooks/useMentionCandidates";
import { useMentionedMember } from "../hooks/useMentionedMember";

import { UserMention } from "./UserMention";

type DraftMentionProps = {
  mention: ComposerMention;
  source: ComposerMentionSource | undefined;
};

const DraftMention = ({
  mention: { userId, name },
  source,
}: DraftMentionProps) => {
  const member = useMentionedMember(source?.chatRef ?? null, userId);
  const participant = source?.participants?.find(({ id }) => id === userId);

  return (
    <>
      {AVATAR_ROOM}
      <UserMention
        className="hub__chat-composer__mention"
        accountId={source?.accountId ?? null}
        userId={userId}
        avatarUrl={(member ?? participant)?.avatarUrl}
        fullName={name}
        isDirect={member?.isCurrentUser}
      />
    </>
  );
};

type ComposerMentionBackdropProps = {
  draft: ComposerDraft;
  /** The people the draft can mention, for their avatars. */
  source: ComposerMentionSource | undefined;
  ref?: Ref<HTMLDivElement>;
};

/**
 * Draws the text of a draft holding mentions or emojis behind its textarea,
 * with the same metrics and as the messages show it: the kit's mentions, the
 * emojis' Fluent drawings. The composer hides the textarea's own text, which
 * keeps the caret, the selection and the editing.
 */
export const ComposerMentionBackdrop = ({
  draft,
  source,
  ref,
}: ComposerMentionBackdropProps) => (
  <div ref={ref} className="hub__chat-composer__backdrop" aria-hidden="true">
    {draftSegments(draft).map(({ text, mention }, index) =>
      mention ? (
        <DraftMention
          // Typing before a mention moves it, but keeps its avatar.
          key={`${mention.userId}-${draft.mentions.indexOf(mention)}`}
          mention={mention}
          source={source}
        />
      ) : (
        <Fragment key={`text-${index}`}>{renderEmojiText(text)}</Fragment>
      ),
    )}
    {/* A final newline only makes a line once something follows it. */}
    {draft.text.endsWith("\n") && "​"}
  </div>
);
