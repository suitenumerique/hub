import { Button, Input, Modal, ModalSize } from "@gouvfr-lasuite/ui-components";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

type SectionNameModalProps = {
  title: string;
  description?: string;
  submitLabel: string;
  initialName?: string;
  /** The user can close the dialog meanwhile, which stops nothing. */
  onSubmit: (name: string) => void | Promise<void>;
  onClose: () => void;
};

/** Names a section, a new one or not. Mounted while it is open. */
export const SectionNameModal = ({
  title,
  description,
  submitLabel,
  initialName = "",
  onSubmit,
  onClose,
}: SectionNameModalProps) => {
  const { t } = useTranslation();
  const formId = useId();
  const [name, setName] = useState(initialName);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const trimmedName = name.trim();
  const canSubmit = trimmedName !== "" && !isSubmitting;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    setIsSubmitting(true);
    await onSubmit(trimmedName);
    setIsSubmitting(false);
  };

  return (
    <Modal
      isOpen
      size={ModalSize.SMALL}
      title={title}
      subtitle={description}
      aria-label={title}
      onClose={onClose}
    >
      <form
        id={formId}
        className="hub__section-name-form"
        onSubmit={submit}
        noValidate
      >
        <Input
          variant="classic"
          label={t("Section name")}
          hideLabel
          placeholder={t("Section name")}
          fullWidth
          autoFocus
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          // A name to change is more often replaced than completed.
          onFocus={(event) => event.target.select()}
        />
        <Button type="submit" fullWidth disabled={!canSubmit}>
          {submitLabel}
        </Button>
        <Button
          type="button"
          variant="bordered"
          color="neutral"
          fullWidth
          onClick={onClose}
        >
          {t("Cancel")}
        </Button>
      </form>
    </Modal>
  );
};
