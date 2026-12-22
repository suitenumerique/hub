import { Badge, Button } from "@gouvfr-lasuite/ui-components";
import {
  ArrowUpRight,
  Checkmark,
  ChevronDown,
  Computer,
  Key,
} from "@gouvfr-lasuite/ui-components/icons";
import { useEffect, useId, useRef, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import type {
  ChatSecurityCommand,
  ChatSecuritySnapshot,
} from "@/features/drivers/security";

import { EncryptionVerification } from "./EncryptionVerification";
import { securityFailureMessage } from "../securityMessages";

type Props = {
  security: ChatSecuritySnapshot;
  commandFailed: boolean;
  onCommand: (command: ChatSecurityCommand) => void;
};

export const EncryptionSettingsContent = ({
  security,
  commandFailed,
  onCommand,
}: Props) => {
  const { t } = useTranslation();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const phase = security.verification.phase;
  useEffect(() => {
    // SAS transitions remove the focused Accept/Confirm button. Keep keyboard
    // focus in the dialog so Escape and the modal's focus trap still work.
    const frame = requestAnimationFrame(() => {
      const dialog = root.current?.closest('[role="dialog"]');
      if (dialog && !dialog.contains(document.activeElement)) {
        const target =
          root.current?.querySelector<HTMLButtonElement>(
            "button:not(:disabled)",
          ) ?? dialog.querySelector<HTMLButtonElement>("button:not(:disabled)");
        target?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [phase]);
  const external = security.externalClient;
  const clientLabel = external?.label ?? t("your reference app");
  const verified = security.trust === "verified";
  const checking = security.trust === "checking";
  const missingIdentity = security.trust === "missing-identity";
  const noReferenceDevice = security.referenceDeviceCount === 0;
  const verifying = [
    "incoming",
    "requesting",
    "waiting",
    "comparing",
    "confirming",
  ].includes(phase);
  // Hub verifies an existing identity and restores its backup. Creating an
  // identity or recovering one without another device belongs to the reference app.
  const needsExternalSetup =
    missingIdentity || (!verified && noReferenceDevice);
  const delayed = verified && security.secrets === "delayed";
  const backupNeedsSetup = ["missing", "disabled", "untrusted"].includes(
    security.backup,
  );
  // Without a usable backup, only the keys that sending needs are worth a wait.
  const keysOverdue =
    delayed && (!backupNeedsSetup || !security.canSendEncrypted);
  const historyIncomplete = ["partial", "error"].includes(security.history);
  const restoring = security.history === "restoring";
  // An active backup does not imply that all historical keys were recovered.
  // Keep its status separate from the history feedback shown below.
  const backupActive = verified && security.backup === "active";
  const canRetry =
    !verifying &&
    !restoring &&
    (!!security.issue ||
      keysOverdue ||
      (verified &&
        !backupNeedsSetup &&
        (historyIncomplete ||
          security.backup === "unavailable" ||
          (backupActive && security.history === "idle"))));
  const showExternal =
    !!external &&
    !verifying &&
    !checking &&
    (needsExternalSetup || (verified && backupNeedsSetup));
  const openExternal = () => {
    if (external) window.open(external.url, "_blank", "noopener,noreferrer");
  };

  type Status = { type: ComponentProps<typeof Badge>["type"]; label: string };
  const getDeviceStatus = (): Status => {
    if (verified) return { type: "success", label: t("Verified") };
    if (checking) return { type: "neutral", label: t("Checking…") };
    if (missingIdentity)
      return { type: "warning", label: t("Set up required") };
    return { type: "warning", label: t("Verification required") };
  };
  const getBackupStatus = (): Status => {
    if (backupActive) return { type: "success", label: t("Active") };
    if (!verified) return { type: "neutral", label: t("Pending verification") };
    if (security.backup === "checking")
      return { type: "neutral", label: t("Checking…") };
    if (security.backup === "waiting-key")
      return { type: "neutral", label: t("Waiting for keys") };
    if (security.backup === "disabled")
      return { type: "neutral", label: t("Turned off") };
    if (security.backup === "stale-key")
      return { type: "warning", label: t("History unavailable") };
    return { type: "warning", label: t("Needs attention") };
  };
  const deviceStatus = getDeviceStatus();
  const backupStatus = getBackupStatus();

  const deviceDescription = () => {
    if (checking) return t("Checking the security of this browser…");
    if (missingIdentity)
      return t(
        "Set up encryption in {{client}}, then return here to verify this device.",
        { client: clientLabel },
      );
    if (security.trust === "changed")
      return t(
        "Your encryption identity has changed. Verify this device again before sending encrypted messages.",
      );
    if (!verified && noReferenceDevice)
      return t(
        "First sign in to {{client}} with the same account and set up encryption there.",
        { client: clientLabel },
      );
    if (!verified)
      return t(
        "Confirm that this browser belongs to you by comparing emojis with another device signed in to the same account.",
      );
    if (!security.canSendEncrypted)
      return t(
        "This device is verified. Encryption will be available once the keys from your other device have arrived.",
      );
    return t("You can send encrypted messages from this browser.");
  };

  const backupDescription = () => {
    if (checking) return t("Checking your backup…");
    if (!verified)
      return t(
        "Verify this device first to access your backup and recover your message history.",
      );
    switch (security.backup) {
      case "missing":
        return t(
          "No backup is set up. You can send messages, but your history cannot be recovered on a new device.",
        );
      case "disabled":
        return t(
          "The backup is turned off for your account. You can send messages, but your history cannot be recovered on a new device.",
        );
      case "untrusted":
        return t(
          "This browser cannot trust your backup. You can send messages, but your history cannot be recovered on a new device.",
        );
      case "waiting-key":
        return delayed
          ? t(
              "The keys are taking longer than expected. Keep {{client}} open and unlocked, then retry recovery.",
              { client: clientLabel },
            )
          : t(
              "Keep {{client}} open and unlocked while the backup key is shared with this browser.",
              { client: clientLabel },
            );
      case "stale-key":
        return t(
          "Your backup was replaced on another device and this browser cannot read it. New messages are still backed up, but earlier history cannot be recovered here.",
        );
      case "unavailable":
        return t(
          "The backup is temporarily unavailable. Keys already on this device are kept; try again when the connection is restored.",
        );
      case "checking":
        return t("Checking your backup…");
      case "active":
        return t(
          "Your encryption keys are backed up securely so you can recover messages on another device.",
        );
    }
  };

  return (
    <div className="hub__security-details" ref={root}>
      <p className="hub__security-intro">
        {t(
          "Manage this device’s security and access to your encrypted messages.",
        )}
      </p>
      {commandFailed && (
        <p className="hub__security-feedback" role="alert">
          {t(
            "This action could not be completed. Check your connection and try again.",
          )}
        </p>
      )}
      {security.issue && (
        <p className="hub__security-feedback" role="alert">
          {securityFailureMessage(security.issue.reason, t)}
        </p>
      )}

      <section
        className="hub__security-section"
        aria-labelledby={`${id}-device`}
      >
        <div className="hub__security-section-heading">
          <h4 id={`${id}-device`}>
            <Computer aria-hidden="true" />
            {t("This device")}
          </h4>
          <Badge type={deviceStatus.type}>
            {verified && <Checkmark aria-hidden="true" />}
            {deviceStatus.label}
          </Badge>
        </div>
        <p>{deviceDescription()}</p>
        {keysOverdue && security.backup !== "waiting-key" && (
          <p className="hub__security-feedback" role="status">
            {t(
              "The keys are taking longer than expected. Keep {{client}} open and unlocked, then retry recovery.",
              { client: clientLabel },
            )}
          </p>
        )}
        <EncryptionVerification security={security} onCommand={onCommand} />
        {!verified && !checking && !needsExternalSetup && !verifying && (
          <div className="hub__security-actions">
            <Button onClick={() => onCommand({ type: "verify" })}>
              {t("Verify this device")}
            </Button>
          </div>
        )}
        {showExternal && needsExternalSetup && (
          <div className="hub__security-actions">
            <Button
              icon={<ArrowUpRight aria-hidden="true" />}
              iconPosition="right"
              onClick={openExternal}
            >
              {t("Open {{client}}", { client: clientLabel })}
            </Button>
          </div>
        )}
      </section>

      <section
        className="hub__security-section"
        aria-labelledby={`${id}-backup`}
      >
        <div className="hub__security-section-heading">
          <h4 id={`${id}-backup`}>
            <Key aria-hidden="true" />
            {t("Backup and history")}
          </h4>
          <Badge type={backupStatus.type}>
            {backupActive && <Checkmark aria-hidden="true" />}
            {backupStatus.label}
          </Badge>
        </div>
        <p>{backupDescription()}</p>
        {verified && backupNeedsSetup && (
          <>
            <p>
              {t("To turn on the backup in {{client}}:", {
                client: clientLabel,
              })}
            </p>
            {/* The names of the Tchap screens, as its own interface shows them. */}
            <ol className="hub__security-steps">
              <li>{t("Open Settings → Encrypted messages.")}</li>
              <li>{t("Turn on “Activate automatic backup of messages”.")}</li>
              <li>
                {t("If a verification code is requested instead, enter yours.")}
              </li>
            </ol>
          </>
        )}
        {backupActive && (
          <p className="hub__security-note">
            {t(
              "Only messages whose keys are in the backup can be recovered. Keep the recovery key provided by {{client}} in a safe place.",
              { client: clientLabel },
            )}
          </p>
        )}
        {verified && (restoring || historyIncomplete) && (
          <p className="hub__security-feedback" role="status">
            {restoring
              ? t("Recovering your message history…")
              : t(
                  "Some message history could not be recovered. Messages already recovered remain available.",
                )}
          </p>
        )}
        {backupActive &&
          !restoring &&
          !historyIncomplete &&
          (security.backupRemaining ?? 0) > 0 && (
            <p className="hub__security-note" role="status">
              {t("Backing up new keys…")}
            </p>
          )}
        {(canRetry || (showExternal && !needsExternalSetup)) && (
          <div className="hub__security-actions">
            {canRetry && (
              <Button
                variant="secondary"
                onClick={() => onCommand({ type: "retry" })}
              >
                {security.history === "idle" && !security.issue
                  ? t("Recover message history")
                  : t("Retry recovery")}
              </Button>
            )}
            {showExternal && !needsExternalSetup && (
              <Button
                variant="secondary"
                icon={<ArrowUpRight aria-hidden="true" />}
                iconPosition="right"
                onClick={openExternal}
              >
                {t("Open {{client}}", { client: clientLabel })}
              </Button>
            )}
          </div>
        )}
      </section>

      <details className="hub__security-technical">
        <summary>
          {t("Technical details")}
          <ChevronDown aria-hidden="true" />
        </summary>
        <p className="hub__security-note">
          {t("These identifiers and counters can help diagnose a problem.")}
        </p>
        <dl>
          <div>
            <dt>{t("Matrix account")}</dt>
            <dd>{security.userId ?? "—"}</dd>
          </div>
          <div>
            <dt>{t("Device ID")}</dt>
            <dd>{security.deviceId ?? "—"}</dd>
          </div>
          {security.verification.deviceId && (
            <div>
              <dt>{t("Reference device")}</dt>
              <dd>{security.verification.deviceId}</dd>
            </div>
          )}
          {security.backupVersion && (
            <div>
              <dt>{t("Backup version")}</dt>
              <dd>{security.backupVersion}</dd>
            </div>
          )}
          {security.backupRemaining !== undefined && (
            <div>
              <dt>{t("Keys awaiting backup")}</dt>
              <dd>{security.backupRemaining}</dd>
            </div>
          )}
          {security.historyTotal !== undefined && (
            <div>
              <dt>{t("Keys recovered from backup")}</dt>
              <dd>
                {security.historyImported ?? 0} / {security.historyTotal}
              </dd>
            </div>
          )}
        </dl>
      </details>
    </div>
  );
};
