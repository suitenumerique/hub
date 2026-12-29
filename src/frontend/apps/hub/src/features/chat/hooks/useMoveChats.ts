import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { ChatMove } from "@/features/chat/chatSections";
import { getRegistry } from "@/features/drivers/DriverRegistry";
import type { Chat } from "@/features/drivers/types";
import { notify } from "@/features/ui/components/toast";

import { chatKeys } from "../chatKeys";
import { sameChatRef } from "../chatRefs";

export type UseMoveChatsResult = {
  /**
   * Puts conversations in their sections. Moving one can take several moves,
   * see `movesToPlace`.
   */
  moveChats: (moves: ChatMove[]) => void;
  isPending: boolean;
};

export const useMoveChats = (): UseMoveChatsResult => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { mutate, isPending } = useMutation<unknown, Error, ChatMove[]>({
    mutationFn: (moves) =>
      Promise.all(
        moves.map(({ ref, sectionId, sectionOrder }) =>
          getRegistry()
            .get(ref.accountId)
            .setChatSection({ chatId: ref.chatId, sectionId, sectionOrder }),
        ),
      ),
    onMutate: async (moves) => {
      await Promise.all(
        moves.flatMap(({ ref }) =>
          [chatKeys.chatsOf(ref.accountId), chatKeys.chat(ref)].map(
            (queryKey) => queryClient.cancelQueries({ queryKey }),
          ),
        ),
      );
      for (const { ref, sectionId, sectionOrder } of moves) {
        const move = (chat: Chat): Chat => ({
          ...chat,
          sectionId,
          sectionOrder,
        });
        queryClient.setQueryData<Chat[]>(
          chatKeys.chatsOf(ref.accountId),
          (chats) =>
            chats?.map((chat) =>
              sameChatRef(chat.ref, ref) ? move(chat) : chat,
            ),
        );
        queryClient.setQueryData<Chat>(
          chatKeys.chat(ref),
          (chat) => chat && move(chat),
        );
      }
    },
    onError: (_error, moves) => {
      // Some of the moves may have gone through: read where the conversations
      // are rather than restoring where they were.
      moves.forEach(({ ref }) => {
        void queryClient.invalidateQueries({
          queryKey: chatKeys.chatsOf(ref.accountId),
        });
        void queryClient.invalidateQueries({ queryKey: chatKeys.chat(ref) });
      });
      notify.error(t("The chat could not be moved. Please try again."));
    },
    meta: { noGlobalError: true },
  });

  return { moveChats: mutate, isPending };
};
