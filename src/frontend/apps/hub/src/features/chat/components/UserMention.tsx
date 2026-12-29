import {
  MentionUser,
  type MentionUserProps,
} from "@gouvfr-lasuite/ui-components";

import type { AccountId } from "@/features/drivers/types";
import { hashAvatarColor } from "@/features/ui/components/avatar/palette";

import { ChatUserAvatar } from "./ChatUserAvatar";

type UserMentionProps = Omit<MentionUserProps, "avatarSrc" | "icon"> & {
  accountId: AccountId | null;
  userId: string;
  avatarUrl?: string;
};

/** The kit's mention of a person, with the avatar the Hub gives them. */
export const UserMention = ({
  accountId,
  userId,
  avatarUrl,
  fullName,
  ...props
}: UserMentionProps) => (
  <MentionUser
    {...props}
    fullName={fullName}
    icon={
      <ChatUserAvatar
        accountId={accountId}
        user={{ name: fullName, avatarUrl, color: hashAvatarColor(userId) }}
        size="xs"
      />
    }
  />
);
