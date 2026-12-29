import { AtSign } from "./AtSign";
import { BellOff } from "./BellOff";

export type UnreadIndicatorState = "muted" | "mention" | "unread";

type UnreadIndicatorProps = {
  state: UnreadIndicatorState;
};

/**
 * What waits in a conversation or a thread (Figma "Unread Indicator").
 * Decorative: the row says it in words to assistive technologies.
 */
export const UnreadIndicator = ({ state }: UnreadIndicatorProps) => (
  <span className="hub__unread-indicator" data-state={state} aria-hidden="true">
    {state === "muted" && <BellOff />}
    {state === "mention" && <AtSign />}
  </span>
);
