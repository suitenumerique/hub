import { useTranslation } from "react-i18next";

type BackupSetupStepsProps = {
  client: string;
  /** A backup exists, which turning it on again deletes. */
  isReplacing: boolean;
};

/**
 * How to turn on the key backup. The names of the screens are those of Tchap,
 * as its own interface shows them.
 */
export const BackupSetupSteps = ({
  client,
  isReplacing,
}: BackupSetupStepsProps) => {
  const { t } = useTranslation();

  if (isReplacing) {
    return (
      <>
        <p>{t("To repair the backup in {{client}}:", { client })}</p>
        <ol className="hub__security-steps">
          <li>{t("Open Settings → Encrypted messages.")}</li>
          <li>{t("If a verification code is requested, enter yours.")}</li>
          <li>
            {t(
              "Otherwise, turn on “Activate automatic backup of messages”. This replaces the current backup: the history kept only there is lost.",
            )}
          </li>
        </ol>
      </>
    );
  }

  return (
    <>
      <p>{t("To turn on the backup in {{client}}:", { client })}</p>
      <ol className="hub__security-steps">
        <li>{t("Open Settings → Encrypted messages.")}</li>
        <li>{t("Turn on “Activate automatic backup of messages”.")}</li>
        <li>
          {t("If a verification code is requested instead, enter yours.")}
        </li>
      </ol>
    </>
  );
};
