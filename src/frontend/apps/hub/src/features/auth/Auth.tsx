import { Button } from "@gouvfr-lasuite/ui-components";
import { useTranslation } from "react-i18next";
import React, { PropsWithChildren, useEffect, useRef, useState } from "react";

import { fetchAPI } from "@/features/api/fetchApi";
import { User } from "@/features/auth/types";
import {
  clearAnalyticsStorage,
  identifyUser,
  markLoginStarted,
  resetAnalyticsIdentity,
  trackEvent,
  trackLoginCompleted,
} from "../analytics/analytics";
import { useSecurityAnalytics } from "../analytics/useSecurityAnalytics";
import { APIError } from "../api/APIError";
import { baseApiUrl } from "../api/utils";
import { useChatAccountsBootstrap } from "../chat/hooks/useChatAccounts";
import { useChatConnections } from "../chat/hooks/useChatConnection";
import { clearComposerDrafts } from "../chat/composer/composerDraftStore";
import { clearFailedMessages } from "../chat/composer/failedMessagesStore";
import { useConfig } from "../config/ConfigProvider";
import type { ChatConnectionState } from "../drivers/Driver";
import { getRegistry } from "../drivers/DriverRegistry";
import { AppLoader } from "../layouts/components/AppLoader/AppLoader";
import { keepSiteStorage } from "../storage/persistentStorage";
import { ChatLocalUser } from "../drivers/types";
import { useSynchronizedLanguage } from "../language/hooks/useSynchronizedLanguage";
import { authUrl } from "./authUrl";
import { ChatSignIn } from "./components/ChatSignIn/ChatSignIn";
import { SlowConnection } from "./components/SlowConnection/SlowConnection";
import { useSlowConnection } from "./hooks/useSlowConnection";
import { attemptSilentLogin, canAttemptSilentLogin } from "./silentLogin";

export const logout = async () => {
  const registry = getRegistry();
  // Cleanup remains under device ownership until all pending work has stopped.
  const cleanup = registry.getSnapshot().map(({ driver }) => driver.logout());
  registry.destroyAll();
  // Unavailable local storage must not prevent logout from Hub itself.
  await Promise.allSettled(cleanup);
  // Last: a send interrupted by the cleanup above keeps its text on disk.
  clearComposerDrafts();
  clearFailedMessages();
  clearAnalyticsStorage();
  window.location.replace(new URL("logout/", baseApiUrl()).href);
  resetAnalyticsIdentity();
};

const fetchCurrentUser = () =>
  fetchAPI(`users/me/`, undefined, {
    redirectOn40x: false,
  });

let currentUserRequested = false;
let prefetchedCurrentUser: Promise<Response> | null = null;

/**
 * Starts the first `users/me` request together with the config request
 * instead of after it: neither depends on the other. `Auth` reads it once.
 */
export const prefetchCurrentUser = () => {
  if (currentUserRequested) return;
  currentUserRequested = true;
  prefetchedCurrentUser = fetchCurrentUser();
  // `Auth` handles the failure when it reads the response.
  prefetchedCurrentUser.catch(() => {});
};

export const login = (returnTo?: string) => {
  markLoginStarted();
  const url = authUrl({ returnTo });
  window.location.replace(url.href);
};

interface AuthContextInterface {
  user?: User | null;
  init?: () => Promise<User | null>;
  refreshUser?: () => Promise<void>;
  chatUser?: ChatLocalUser | null;
}

export const AuthContext = React.createContext<AuthContextInterface>({});

export const useAuth = () => React.useContext(AuthContext);

/** Reports the full-screen error while it shows. */
const ConnectionErrorShown = ({
  reason,
  diagnostic,
}: {
  reason: string;
  diagnostic?: ChatConnectionState["diagnostic"];
}) => {
  const { check, store, stores_left, signal, result } = diagnostic ?? {};
  useEffect(() => {
    trackEvent("connection:error-shown", {
      reason,
      check,
      store,
      stores_left,
      signal,
      result,
    });
  }, [reason, check, store, stores_left, signal, result]);
  return null;
};

export const Auth = ({ children }: PropsWithChildren) => {
  const { t, i18n } = useTranslation();
  const [user, setUser] = useState<User | null>();
  const { changeLanguageSynchronized } = useSynchronizedLanguage();
  const isLanguageSynchronized = useRef(false);
  const [replacingDevice, setReplacingDevice] = useState(false);
  const [replacementFailed, setReplacementFailed] = useState(false);
  const { config } = useConfig();
  const chatAccounts = useChatAccountsBootstrap(user?.id ?? null);

  // Backend-agnostic chat connection: the driver owns the handshake, the UI
  // only observes a generic aggregate status.
  const {
    status: chatStatus,
    chatUser,
    redirectTo,
    reason,
    detail,
    diagnostic,
    accountId: chatAccountId,
    justSignedIn,
    step,
  } = useChatConnections(user);
  const isConnecting = chatStatus === "connecting";
  const isConnectionSlow = useSlowConnection(isConnecting);
  useSecurityAnalytics();

  const init = async () => {
    try {
      currentUserRequested = true;
      const request = prefetchedCurrentUser ?? fetchCurrentUser();
      prefetchedCurrentUser = null;
      const response = await request;
      const data = (await response.json()) as User;
      if (user?.id && user.id !== data.id) {
        // Retire the entire old page before connecting a different Hub person:
        // late mutation callbacks must not write into the next person's caches.
        setUser(undefined);
        await getRegistry().shutdownAll();
        window.location.reload();
        return data;
      }
      setUser(data);
      return data;
    } catch (error) {
      if (
        config.FRONTEND_SILENT_LOGIN_ENABLED &&
        error instanceof APIError &&
        error.code === 401
      ) {
        if (canAttemptSilentLogin()) {
          attemptSilentLogin(30);
        } else {
          setUser(null);
        }
      } else {
        setUser(null);
      }
      return null;
    }
  };

  const refreshUser = async () => {
    void init();
  };

  useEffect(() => {
    void init();
  }, []);

  useEffect(() => {
    if (user) {
      identifyUser(user);
      trackLoginCompleted();
    }
  }, [user]);

  useEffect(() => {
    if (chatStatus === "connected" && justSignedIn) {
      trackEvent("chat-account:connected", {});
    }
  }, [chatStatus, justSignedIn]);

  // Like Element at each start of the session, once the chat holds its keys.
  useEffect(() => {
    if (chatStatus === "connected") void keepSiteStorage();
  }, [chatStatus]);

  // Apply the language saved on the profile once logged in, or save the
  // detected one when the profile has none yet. Visitors get the detected
  // language when it is offered.
  useEffect(() => {
    if (user === undefined || isLanguageSynchronized.current) {
      return;
    }
    isLanguageSynchronized.current = true;
    changeLanguageSynchronized(
      user?.language ?? i18n.resolvedLanguage ?? i18n.language,
      user,
    )
      .then((updatedUser) => {
        if (updatedUser) {
          setUser((current) =>
            current ? { ...current, language: updatedUser.language } : current,
          );
        }
      })
      .catch(() => {
        // The interface keeps its language when the profile cannot be saved.
      });
  }, [user]);

  useEffect(() => {
    if (redirectTo) {
      window.location.assign(redirectTo);
    }
  }, [redirectTo]);

  if (isConnecting && isConnectionSlow) {
    return <SlowConnection step={step} />;
  }

  if (user === undefined || chatAccounts.isReconciling || isConnecting) {
    return <AppLoader step={step} />;
  }

  if (chatStatus === "sign-in-required" && user && chatAccountId) {
    return <ChatSignIn user={user} accountId={chatAccountId} />;
  }

  const chatUnconfigured = Boolean(user) && chatAccounts.isUnconfigured;
  if (chatUnconfigured || chatStatus === "blocked" || chatStatus === "error") {
    let message: string;
    switch (chatUnconfigured ? "unconfigured" : reason) {
      case "unconfigured":
        message = t(
          "Chat is not configured on LaSuite Tchap v2. Contact your administrator.",
        );
        break;
      case "another-tab":
        message = t(
          "Another LaSuite Tchap v2 tab is using this session. Close that tab, then try again here. You can keep Tchap open.",
        );
        break;
      case "unsupported":
        message = t(
          "This browser cannot protect encryption storage. Use a browser that supports Web Locks.",
        );
        break;
      case "storage-continuity":
        // A missing crypto store means the browser deleted the keys (#153).
        // The other checks find data kept on the device but unusable.
        message =
          diagnostic?.check === "crypto-store-missing"
            ? t(
                "Your browser deleted the encryption keys of this device, for example to free up disk space. Reconnect LaSuite Tchap v2 with a new device, then verify it to recover your message history.",
              )
            : t(
                "This device’s local keys are missing or no longer match its session. Stored data has not been deleted. A new device session is required.",
              );
        break;
      case "storage-failed":
        message = t(
          "The browser can no longer store the chat’s data, for example because disk space is running out. Try again to reload the chat. If this happens again, free up space on your computer.",
        );
        break;
      case "sign-in-failed":
        message = t(
          "Signing in to the chat did not succeed. Try again, or contact your administrator if the problem persists.",
        );
        break;
      case "unknown-server":
        message = t(
          "The chat server found for your email is not allowed in this environment.",
        );
        break;
      case "account-expired":
        message = t(
          "Your chat account has expired. Renew it with the link sent to you by email, then try again.",
        );
        break;
      default:
        message = t(
          "The server or storage is unavailable. Your keys are preserved. Try again when the connection is restored.",
        );
    }
    return (
      <main className="hub__connection-error">
        <ConnectionErrorShown
          reason={chatUnconfigured ? "unconfigured" : (reason ?? "unavailable")}
          diagnostic={chatUnconfigured ? undefined : diagnostic}
        />
        <h1>{t("Chat connection interrupted")}</h1>
        <p role="alert">{message}</p>
        {detail && <p>{detail}</p>}
        <div className="hub__connection-error__actions">
          <Button onClick={() => window.location.reload()}>
            {t("Try again")}
          </Button>
          {reason === "storage-continuity" && user && (
            <Button
              disabled={replacingDevice}
              onClick={() => {
                setReplacingDevice(true);
                setReplacementFailed(false);
                const driver = getRegistry()
                  .getSnapshot()
                  .find((entry) => entry.criticality === "required")?.driver;
                void driver
                  ?.replaceLostDeviceSession(user)
                  .then((state) => {
                    if (state.redirectTo)
                      window.location.assign(state.redirectTo);
                    // A Tchap account asks for the email on the sign-in page.
                    else window.location.reload();
                  })
                  .finally(() => setReplacingDevice(false))
                  .catch(() => setReplacementFailed(true));
              }}
            >
              {t("Reconnect LaSuite Tchap v2 with a new device")}
            </Button>
          )}
          <Button
            variant="tertiary"
            onClick={() => {
              void logout();
            }}
          >
            {t("Log out")}
          </Button>
        </div>
        {replacementFailed && (
          <p role="alert">
            {t("Reconnection failed. Check your connection and try again.")}
          </p>
        )}
      </main>
    );
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        init,
        refreshUser,
        chatUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
