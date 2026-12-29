import type { ChatRef } from "@/features/drivers/types";

import { useMentionedMember } from "../hooks/useMentionedMember";

import { UserMention } from "./UserMention";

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

  return (
    <UserMention
      className="hub__message-mention"
      title={userId}
      accountId={chatRef.accountId}
      userId={userId}
      avatarUrl={member?.avatarUrl}
      fullName={member?.rawName ?? member?.name ?? text.replace(/^@/, "")}
      isDirect={member?.isCurrentUser}
      isOnBrand={isOnBrand}
    />
  );
};
