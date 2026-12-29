// @vitest-environment jsdom
import "@/i18n/initI18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FAVOURITES_SECTION_ID } from "@/features/drivers/chatSections";
import type { SetChatSectionParams } from "@/features/drivers/Driver";
import type { Chat, ChatRef } from "@/features/drivers/types";

import { chatKeys } from "../../chatKeys";
import type { ChatMove } from "../../chatSections";
import { useMoveChats } from "../useMoveChats";

const { setChatSection, notifyError } = vi.hoisted(() => ({
  setChatSection: vi.fn<(params: SetChatSectionParams) => Promise<void>>(),
  notifyError: vi.fn(),
}));

vi.mock("@/features/drivers/DriverRegistry", () => ({
  getRegistry: () => ({ get: () => ({ setChatSection }) }),
}));
vi.mock("@/features/ui/components/toast", () => ({
  notify: { error: notifyError },
}));

const CHAT_REF: ChatRef = { accountId: "account-a", chatId: "chat-1" };
const CHAT: Chat = {
  id: CHAT_REF.chatId,
  accountId: CHAT_REF.accountId,
  ref: CHAT_REF,
  name: "Alice",
  sectionId: null,
  kind: "direct",
  isDirectMessage: true,
  participantIds: ["alice"],
  visual: { kind: "initials" },
};

const wrapper = (queryClient: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = "TestQueryClientProvider";
  return Wrapper;
};

const seed = (queryClient: QueryClient) => {
  queryClient.setQueryData(chatKeys.chatsOf(CHAT_REF.accountId), [CHAT]);
  queryClient.setQueryData(chatKeys.chat(CHAT_REF), CHAT);
};

const FAVOURITE: ChatMove = {
  ref: CHAT_REF,
  sectionId: FAVOURITES_SECTION_ID,
  sectionOrder: 0.5,
};

describe("useMoveChats", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    setChatSection.mockReset();
    notifyError.mockReset();
    seed(queryClient);
  });

  afterEach(() => queryClient.clear());

  it("moves a chat at once, before the driver answers", async () => {
    let resolveMutation: (() => void) | undefined;
    setChatSection.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveMutation = resolve;
        }),
    );
    const { result } = renderHook(() => useMoveChats(), {
      wrapper: wrapper(queryClient),
    });

    act(() => result.current.moveChats([FAVOURITE]));

    const moved = { sectionId: "favourites", sectionOrder: 0.5 };
    await waitFor(() =>
      expect(
        queryClient.getQueryData(chatKeys.chatsOf(CHAT_REF.accountId)),
      ).toEqual([{ ...CHAT, ...moved }]),
    );
    expect(queryClient.getQueryData(chatKeys.chat(CHAT_REF))).toEqual({
      ...CHAT,
      ...moved,
    });
    expect(setChatSection).toHaveBeenCalledWith({ chatId: "chat-1", ...moved });

    act(() => resolveMutation?.());
    await waitFor(() => expect(result.current.isPending).toBe(false));
  });

  it("reads both caches again when the driver rejects", async () => {
    setChatSection.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useMoveChats(), {
      wrapper: wrapper(queryClient),
    });

    act(() => result.current.moveChats([FAVOURITE]));

    await waitFor(() => expect(notifyError).toHaveBeenCalledOnce());
    for (const queryKey of [
      chatKeys.chatsOf(CHAT_REF.accountId),
      chatKeys.chat(CHAT_REF),
    ]) {
      expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
    }
  });
});
