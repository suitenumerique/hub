/**
 * The `m.direct` account data: the rooms the account holds as direct messages,
 * by the other person. Element and Tchap list a room among the people through
 * it alone, `is_direct` only marks the invitation.
 */

/**
 * The content with the room as the direct message with `userId`, and with no
 * one else, as Element's `setDMRoom`. Entries that are not a list are dropped.
 */
export const withDirectMessage = (
  content: Record<string, unknown>,
  roomId: string,
  userId: string,
): Record<string, string[]> => {
  const direct = Object.fromEntries(
    Object.entries(content).flatMap(([id, rooms]) =>
      Array.isArray(rooms)
        ? [[id, rooms.filter((room) => room !== roomId)] as const]
        : [],
    ),
  );
  direct[userId] = [...(direct[userId] ?? []), roomId];
  return direct;
};
