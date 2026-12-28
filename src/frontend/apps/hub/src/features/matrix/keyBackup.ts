import type { MatrixClient } from "matrix-js-sdk/lib/matrix";
import type { KeyBackupInfo } from "matrix-js-sdk/lib/crypto-api/keybackup";
import { ClientPrefix, MatrixError, Method } from "matrix-js-sdk/lib/http-api";

import type { ChatSecuritySnapshot } from "@/features/drivers/security";

// Without a limit, a server that never answers would hold every later check.
const BACKUP_REQUEST_TIMEOUT = 20_000;

/** Stops waiting for a request of the SDK, which takes no time limit. */
const withTimeout = async <T>(request: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new DOMException("No answer in time", "TimeoutError")),
      BACKUP_REQUEST_TIMEOUT,
    );
  });
  try {
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

type BackupInspection = {
  version?: string;
  state: ChatSecuritySnapshot["backup"];
  matching: boolean;
  /** New room keys of this device are uploaded to the backup. */
  uploading: boolean;
};

// The account data where Element and Tchap keep the choice to turn the backup
// off, and its unstable equivalent, read only without the first one.
const BACKUP_PREFERENCE = "m.key_backup";
const BACKUP_DISABLED_UNSTABLE = "m.org.matrix.custom.backup_disabled";

export const isBackupPreference = (eventType: string): boolean =>
  eventType === BACKUP_PREFERENCE || eventType === BACKUP_DISABLED_UNSTABLE;

/** Cache public metadata only; decryption keys remain owned by Rust Crypto. */
export class MatrixKeyBackup {
  private info: KeyBackupInfo | null | undefined;
  private failure: { cause: unknown } | undefined;

  constructor(private readonly mx: MatrixClient) {}

  async inspect(
    refreshServer: boolean,
    assertCurrent: () => void,
  ): Promise<BackupInspection> {
    assertCurrent();
    if (refreshServer || (this.info === undefined && !this.failure)) {
      try {
        this.info = await this.readServerInfo();
        this.failure = undefined;
      } catch (cause) {
        // An unreachable server must not erase the last known backup version.
        this.failure = { cause };
        throw cause;
      }
    }
    assertCurrent();
    if (this.failure) throw this.failure.cause;
    if (!this.info)
      return {
        state: this.isTurnedOff() ? "disabled" : "missing",
        matching: false,
        uploading: false,
      };
    const version = this.info.version;
    if (!version) throw new Error("Backup response has no version");

    const crypto = this.mx.getCrypto()!;
    const trust = await crypto.isKeyBackupTrusted(this.info);
    assertCurrent();
    let active = await crypto.getActiveSessionBackupVersion();
    assertCurrent();
    // Like the SDK: signed by a trusted key, or matching the decryption key that
    // this device holds.
    const usable = trust.trusted || trust.matchesDecryptionKey;
    // Activation can query the server too. Keep it on the explicit server-check
    // path so an unavailable backup does not add a network retry to every send.
    if (refreshServer && usable && active !== version) {
      const enabled = await withTimeout(crypto.checkKeyBackupAndEnable());
      assertCurrent();
      // In SDK 41.6 this API also returns null on network failure. It cannot
      // establish absence, nor can a concurrent version change certify our read.
      if (!enabled || enabled.backupInfo.version !== version)
        throw new Error("Backup activation could not be confirmed");
      active = await crypto.getActiveSessionBackupVersion();
    }
    let state: BackupInspection["state"] = "unavailable";
    if (!usable) state = this.isTurnedOff() ? "disabled" : "untrusted";
    else if (!trust.matchesDecryptionKey) {
      // The SDK asks other devices for a backup key only when none is stored:
      // a key left from a replaced backup prevents requesting the new one.
      const storedKey = await crypto.getSessionBackupPrivateKey();
      assertCurrent();
      state = storedKey ? "stale-key" : "waiting-key";
    } else if (active === version) state = "active";
    return {
      version,
      state,
      matching: trust.matchesDecryptionKey,
      uploading: usable && active === version,
    };
  }

  /** Whether the person chose, in another client, to go without a backup. */
  private isTurnedOff(): boolean {
    const preference = this.mx.getAccountData(BACKUP_PREFERENCE)?.getContent();
    if (preference) return preference.enabled === false;
    return (
      this.mx.getAccountData(BACKUP_DISABLED_UNSTABLE)?.getContent()
        .disabled === true
    );
  }

  private async readServerInfo(): Promise<KeyBackupInfo | null> {
    try {
      // Use the public client HTTP API: the crypto convenience methods collapse
      // failed requests and M_NOT_FOUND into the same null result in SDK 41.6.
      return await this.mx.http.authedRequest<KeyBackupInfo>(
        Method.Get,
        "/room_keys/version",
        undefined,
        undefined,
        {
          prefix: ClientPrefix.V3,
          localTimeoutMs: BACKUP_REQUEST_TIMEOUT,
        },
      );
    } catch (error) {
      if (error instanceof MatrixError && error.errcode === "M_NOT_FOUND")
        return null;
      throw error;
    }
  }
}
