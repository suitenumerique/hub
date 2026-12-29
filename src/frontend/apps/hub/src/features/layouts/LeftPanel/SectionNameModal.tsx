import { Button, Input, Modal, ModalSize } from "@gouvfr-lasuite/ui-components";
import { type FormEvent, useCallback, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { growFrom, shrinkInto } from "./listMotion";

type SectionNameModalProps = {
  title: string;
  description?: string;
  submitLabel: string;
  initialName?: string;
  /** The place of the page it opens from, if any. */
  openFrom?: DOMRect;
  /**
   * `closeInto` hides the dialog into a place, read once it is there. The user
   * can close it meanwhile, which stops nothing.
   */
  onSubmit: (
    name: string,
    closeInto: (place: () => DOMRect | undefined) => Promise<void>,
  ) => void | Promise<void>;
  onClose: () => void;
};

const nextFrame = () =>
  new Promise((resolve) => {
    requestAnimationFrame(resolve);
  });

/** Names a section, a new one or not. Mounted while it is open. */
export const SectionNameModal = ({
  title,
  description,
  submitLabel,
  initialName = "",
  openFrom,
  onSubmit,
  onClose,
}: SectionNameModalProps) => {
  const { t } = useTranslation();
  const formId = useId();
  const [name, setName] = useState(initialName);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const trimmedName = name.trim();
  const canSubmit = trimmedName !== "" && !isSubmitting;

  const dialogRef = useRef<Element | null>(null);
  // The kit's dialog gives no access to its element.
  const setForm = useCallback(
    (form: HTMLFormElement | null) => {
      const dialog = form?.closest('[role="dialog"]') ?? null;
      dialogRef.current = dialog;
      if (dialog && openFrom) {
        growFrom(dialog, openFrom);
      }
    },
    [openFrom],
  );
  const closeInto = async (place: () => DOMRect | undefined) => {
    setIsClosing(true);
    // The list renders it a little after the change.
    await nextFrame();
    await nextFrame();
    const rect = place();
    if (rect && dialogRef.current) {
      await shrinkInto(dialogRef.current, rect);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    setIsSubmitting(true);
    await onSubmit(trimmedName, closeInto);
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
      preventClose={isClosing}
    >
      <form
        ref={setForm}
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
          disabled={isClosing}
          onClick={onClose}
        >
          {t("Cancel")}
        </Button>
      </form>
    </Modal>
  );
};
