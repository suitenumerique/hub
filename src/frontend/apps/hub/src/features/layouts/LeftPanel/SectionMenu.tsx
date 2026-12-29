import {
  Button,
  DropdownMenu,
  useDropdownMenu,
} from "@gouvfr-lasuite/ui-components";
import {
  ArrowDown,
  ArrowUp,
  Edit,
  More,
  Trash,
} from "@gouvfr-lasuite/ui-components/icons";
import { useTranslation } from "react-i18next";

import type { CustomChatSection } from "@/features/chat/chatSections";
import { useChatSectionActions } from "@/features/chat/hooks/useChatSectionActions";

const ICON_SIZE = 16;

type SectionMenuProps = {
  section: CustomChatSection;
  /** Its place among the sections of its account. */
  index: number;
  count: number;
  /** Not with the unread filter on: it hides some of the sections around. */
  canMove: boolean;
  onRename: (section: CustomChatSection) => void;
};

/** What the user can do with a section of their own. */
export const SectionMenu = ({
  section,
  index,
  count,
  canMove,
  onRename,
}: SectionMenuProps) => {
  const { t } = useTranslation();
  const menu = useDropdownMenu();
  const { move, remove } = useChatSectionActions();

  return (
    <DropdownMenu
      {...menu}
      onOpenChange={menu.setIsOpen}
      variant="tiny"
      options={[
        {
          id: "rename",
          label: t("Rename"),
          icon: <Edit size={ICON_SIZE} />,
          callback: () => onRename(section),
        },
        { type: "separator" },
        {
          id: "move-up",
          label: t("Move up"),
          icon: <ArrowUp size={ICON_SIZE} />,
          isDisabled: !canMove || index === 0,
          callback: () => move(section, index - 1, "menu"),
        },
        {
          id: "move-down",
          label: t("Move down"),
          icon: <ArrowDown size={ICON_SIZE} />,
          isDisabled: !canMove || index === count - 1,
          callback: () => move(section, index + 1, "menu"),
        },
        { type: "separator" },
        {
          id: "delete",
          label: t("Delete"),
          icon: <Trash size={ICON_SIZE} />,
          callback: () => remove(section),
        },
      ]}
    >
      <Button
        type="button"
        variant="tertiary"
        color="neutral"
        size="small"
        aria-label={t("More options for section {{name}}", {
          name: section.name,
        })}
        aria-haspopup="menu"
        aria-expanded={menu.isOpen}
        icon={<More size={16} />}
        onClick={() => menu.setIsOpen((open) => !open)}
      />
    </DropdownMenu>
  );
};
