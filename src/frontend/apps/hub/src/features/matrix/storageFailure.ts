import {
  MatrixEventEvent,
  type MatrixClient,
  type MatrixEvent,
} from "matrix-js-sdk/lib/matrix";
import { DecryptionFailureCode } from "matrix-js-sdk/lib/crypto-api";
import type { SyncCryptoCallbacks } from "matrix-js-sdk/lib/common-crypto/CryptoBackend";

import { trackEvent } from "@/features/analytics/analytics";

/** What made the Hub check the crypto store. */
export type StorageFailureSignal =
  | "sync-keys"
  | "decryption"
  | "security-check";

/** The answer of the storage itself. */
export type StorageCheckResult =
  | "ok"
  | "timeout"
  | "missing"
  | "read-failed"
  | "write-failed";

/** A database of the Hub's own, written by each check. */
export const STORAGE_CHECK_DB_NAME = "hub-storage-check";
const STORAGE_CHECK_STORE = "check";
/** A healthy store is not checked again sooner, whatever the signals. */
const MIN_CHECK_INTERVAL_MS = 30_000;
/** A stuck IndexedDB request gives up the check without stopping the chat. */
const CHECK_TIMEOUT_MS = 10_000;

const settle = <T>(
  request: IDBRequest<T>,
  onSuccess: (result: T) => void,
  onError: (error: unknown) => void,
) => {
  request.onsuccess = () => onSuccess(request.result);
  request.onerror = () => onError(request.error);
};

/** Opens an existing database without ever creating it. */
const openExisting = (name: string): Promise<IDBDatabase | null> =>
  new Promise((resolve, reject) => {
    let missing = false;
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => {
      missing = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => (missing ? resolve(null) : reject(request.error));
  });

/** Reads the first entry of the first store, as any key lookup does. */
const readFirstEntry = (database: IDBDatabase): Promise<void> =>
  new Promise((resolve, reject) => {
    const [storeName] = Array.from(database.objectStoreNames);
    if (!storeName) return resolve();
    const transaction = database.transaction(storeName, "readonly");
    transaction.onabort = () => reject(transaction.error);
    settle(
      transaction.objectStore(storeName).openKeyCursor(),
      () => resolve(),
      reject,
    );
  });

/** Writes a timestamp, so that each check needs room on the disk. */
const writeCheck = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(STORAGE_CHECK_DB_NAME, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(STORAGE_CHECK_STORE);
    settle(
      request,
      (database) => {
        try {
          const transaction = database.transaction(
            STORAGE_CHECK_STORE,
            "readwrite",
          );
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
          transaction.onabort = () => {
            database.close();
            reject(transaction.error);
          };
          transaction
            .objectStore(STORAGE_CHECK_STORE)
            .put(new Date().toISOString(), "last");
        } catch (error) {
          database.close();
          reject(error);
        }
      },
      reject,
    );
  });

/**
 * Checks the storage itself: a read of the crypto database, through a
 * connection of its own, then a write to a database of the Hub's own. Firefox
 * with a full disk keeps every connection open while each write fails;
 * corruption makes reads fail.
 */
export const checkStorage = async (
  cryptoDbName: string,
): Promise<StorageCheckResult> => {
  let timer: number | undefined;
  const timeout = new Promise<StorageCheckResult>((resolve) => {
    timer = window.setTimeout(() => resolve("timeout"), CHECK_TIMEOUT_MS);
  });
  const check = async (): Promise<StorageCheckResult> => {
    let database: IDBDatabase | null;
    try {
      database = await openExisting(cryptoDbName);
      if (!database) return "missing";
    } catch {
      return "read-failed";
    }
    try {
      await readFirstEntry(database);
    } catch {
      return "read-failed";
    } finally {
      database.close();
    }
    try {
      await writeCheck();
    } catch {
      return "write-failed";
    }
    return "ok";
  };
  try {
    return await Promise.race([check(), timeout]);
  } finally {
    window.clearTimeout(timer);
  }
};

type StorageGuard = {
  suspect: (signal: StorageFailureSignal) => void;
  stop: () => void;
};

const guards = new WeakMap<MatrixClient, StorageGuard>();

/**
 * Detects a crypto store that fails without being closed (#153), which
 * `watchDatabaseClosure` cannot see: Firefox with a full disk keeps the
 * connection open while every write fails. The SDK then logs the failure to
 * store the room keys of a sync batch and goes on: its next `/sync`
 * acknowledges them, and they are lost for good, without a word.
 *
 * Three signals suggest it: the crypto layer fails to process a sync batch,
 * a message fails to decrypt with an unknown error, the security check fails
 * for a reason that is not the network or the session. None proves it, so
 * each one triggers `checkStorage`. Only a failed check calls `onFailure`,
 * once. The sync batch waits for its check: stopping the client from
 * `onFailure` keeps its keys on the server for the next load.
 */
export const guardCryptoStorage = (
  mx: MatrixClient,
  cryptoDbName: string,
  onFailure: (signal: StorageFailureSignal, result: StorageCheckResult) => void,
): (() => void) => {
  let stopped = false;
  let failed = false;
  let lastHealthy = -Infinity;
  let running: Promise<void> | undefined;
  const reported = new Set<string>();

  const check = (signal: StorageFailureSignal, force: boolean) => {
    if (stopped || failed) return Promise.resolve();
    if (running) return running;
    if (!force && Date.now() - lastHealthy < MIN_CHECK_INTERVAL_MS)
      return Promise.resolve();
    running = (async () => {
      const result = await checkStorage(cryptoDbName);
      if (stopped) return;
      const healthy = result === "ok" || result === "timeout";
      // A failure is reported by the screen it leads to.
      if (healthy && !reported.has(`${signal}:${result}`)) {
        reported.add(`${signal}:${result}`);
        trackEvent("storage:checked", { signal, result });
      }
      if (healthy) {
        lastHealthy = Date.now();
        return;
      }
      failed = true;
      onFailure(signal, result);
    })().finally(() => {
      running = undefined;
    });
    return running;
  };

  // The Rust crypto backend is the SDK's sync callback object: the property
  // shadows its method for this client only.
  const backend = mx.getCrypto() as unknown as SyncCryptoCallbacks;
  const processSyncChanges = backend.processSyncChanges.bind(backend);
  Reflect.set(
    backend,
    "processSyncChanges",
    async (
      changes: Parameters<SyncCryptoCallbacks["processSyncChanges"]>[0],
    ) => {
      try {
        return await processSyncChanges(changes);
      } catch (error) {
        // Before the SDK logs it and requests its next /sync.
        await check("sync-keys", true);
        throw error;
      }
    },
  );

  const onDecrypted = (event: MatrixEvent) => {
    if (event.decryptionFailureReason === DecryptionFailureCode.UNKNOWN_ERROR)
      void check("decryption", false);
  };
  mx.on(MatrixEventEvent.Decrypted, onDecrypted);

  const guard: StorageGuard = {
    suspect: (signal) => void check(signal, false),
    stop: () => {
      stopped = true;
      Reflect.deleteProperty(backend, "processSyncChanges");
      mx.off(MatrixEventEvent.Decrypted, onDecrypted);
      guards.delete(mx);
    },
  };
  guards.set(mx, guard);
  return guard.stop;
};

/** A failure elsewhere that the crypto store may explain. */
export const suspectCryptoStorage = (
  mx: MatrixClient,
  signal: StorageFailureSignal,
): void => guards.get(mx)?.suspect(signal);
