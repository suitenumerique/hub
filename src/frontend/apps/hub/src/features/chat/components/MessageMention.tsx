import { MentionUser } from "@gouvfr-lasuite/ui-components";

import type { ChatRef } from "@/features/drivers/types";
import { hashAvatarColor } from "@/features/ui/components/avatar/palette";

import { useMentionedMember } from "../hooks/useMentionedMember";

import { ChatUserAvatar } from "./ChatUserAvatar";

type MessageMentionProps = {
  chatRef: ChatRef;
  userId: string;
  /** Text of the mention in the message, for someone the chat does not know. */
  text: string;
  /** Whether the message shows on a brand background. */
  isOnBrand?: boolean;
};

/** A person mentioned in a message: their avatar and name, red for oneself. */
export const MessageMention = ({
  chatRef,
  userId,
  text,
  isOnBrand,
}: MessageMentionProps) => {
  const member = useMentionedMember(chatRef, userId);
  const name = member?.rawName ?? member?.name ?? text.replace(/^@/, "");

  return (
    <MentionUser
      className="hub__message-mention"
      title={userId}
      fullName={name}
      isDirect={member?.isCurrentUser}
      isOnBrand={isOnBrand}
      icon={
        <ChatUserAvatar
          accountId={chatRef.accountId}
          user={{
            name,
            avatarUrl: member?.avatarUrl,
            color: hashAvatarColor(userId),
          }}
          size="xs"
        />
      }
    />
  );
};
