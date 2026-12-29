import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { getRegistry } from "@/features/drivers/DriverRegistry";
import type {
  Chat,
  ChatEffectiveNotificationLevel,
  ChatRef,
} from "@/features/drivers/types";
import { notify } from "@/features/ui/components/toast";

import { chatKeys } from "../chatKeys";

type NotificationLevelMutationContext = {
  previousChat?: Chat;
  previousChats?: Chat[];
};

const withLevel = (
  chat: Chat,
  level: ChatEffectiveNotificationLevel,
): Chat => ({
  ...chat,
  notificationLevel: level,
  effectiveNotificationLevel: level,
});

export type UseChatNotificationLevelResult = {
  setLevel: (level: ChatEffectiveNotificationLevel) => void;
  isPending: boolean;
};

export const useChatNotificationLevel = (
  ref: ChatRef,
): UseChatNotificationLevelResult => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { mutate, isPending } = useMutation<
    void,
    Error,
    ChatEffectiveNotificationLevel,
    NotificationLevelMutationContext
  >({
    mutationFn: (level) =>
      getRegistry()
        .get(ref.accountId)
        .setChatNotificationLevel(ref.chatId, level),
    onMutate: async (level) => {
      await Promise.all([
        queryClient.cancelQueries({
          queryKey: chatKeys.chatsOf(ref.accountId),
        }),
        queryClient.cancelQueries({ queryKey: chatKeys.chat(ref) }),
      ]);
      const previousChats = queryClient.getQueryData<Chat[]>(
        chatKeys.chatsOf(ref.accountId),
      );
      const previousChat = queryClient.getQueryData<Chat>(chatKeys.chat(ref));

      queryClient.setQueryData<Chat[]>(
        chatKeys.chatsOf(ref.accountId),
        (chats) =>
          chats?.map((chat) =>
            chat.id === ref.chatId ? withLevel(chat, level) : chat,
          ),
      );
      queryClient.setQueryData<Chat>(
        chatKeys.chat(ref),
        (chat) => chat && withLevel(chat, level),
      );
      return { previousChat, previousChats };
    },
    onError: (_error, _level, context) => {
      if (context?.previousChats) {
        queryClient.setQueryData(
          chatKeys.chatsOf(ref.accountId),
          context.previousChats,
        );
      }
      if (context?.previousChat) {
        queryClient.setQueryData(chatKeys.chat(ref), context.previousChat);
      }
      notify.error(
        t("The notification level could not be changed. Please try again."),
      );
    },
    meta: { noGlobalError: true },
  });

  const setLevel = useCallback(
    (level: ChatEffectiveNotificationLevel) => mutate(level),
    [mutate],
  );

  return { setLevel, isPending };
};
