import { useTranslation } from "react-i18next";

import type { DropTarget } from "./chatListDrag";

type ChatDropAreasProps = {
  /** While a conversation is dragged. */
  isOpen: boolean;
  /** Whether the list shows them, to drop a conversation there. */
  hasFavourites: boolean;
  target: DropTarget | null;
};

/**
 * Where to drop a conversation for a section the list does not show yet. They
 * take the place of the header, so the list stays still.
 */
export const ChatDropAreas = ({
  isOpen,
  hasFavourites,
  target,
}: ChatDropAreasProps) => {
  const { t } = useTranslation();
  return (
    // Always there, to fade in.
    <div
      className="hub__left-panel__drop-areas"
      data-open={isOpen || undefined}
    >
      {!hasFavourites && (
        <div
          data-favourites
          className="hub__left-panel__drop-area"
          data-over={
            (target?.kind === "in-section" &&
              target.sectionKey === "favourites") ||
            undefined
          }
        >
          {t("Favourites")}
        </div>
      )}
      <div
        data-new-section
        className="hub__left-panel__drop-area"
        data-over={target?.kind === "new-section" || undefined}
      >
        {t("New section")}
      </div>
    </div>
  );
};
