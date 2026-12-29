import {
  Alert,
  Button,
  Input,
  Spinner,
  VariantType,
} from "@gouvfr-lasuite/ui-components";
import { QuestionMark } from "@gouvfr-lasuite/ui-components/icons";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { trackEvent } from "@/features/analytics/analytics";
import { ChatSignInError } from "@/features/drivers/Driver";
import { useDriverEntries } from "@/features/drivers/DriverRegistry";
import type { AccountId, User } from "@/features/drivers/types";
import { SupportLink } from "@/features/layouts/components/SupportLink/SupportLink";
import { TchapLogo } from "@/features/layouts/LeftPanel/TchapLogo";

import { logout } from "../../Auth";
import { ExternalServerModal } from "./ExternalServerModal";
import { ProConnectLogo } from "./ProConnectLogo";

type ChatSignInProps = {
  user: User;
  accountId: AccountId;
};

/**
 * Asks the email that finds the user's chat server, as Tchap web does before
 * its sign-in page, then continues the sign-in on that server.
 */
export const ChatSignIn = ({ user, accountId }: ChatSignInProps) => {
  const { t } = useTranslation();
  const driver = useDriverEntries().find(
    (entry) => entry.accountId === accountId,
  )?.driver;
  const emailField = useRef<HTMLInputElement>(null);
  const helpId = useId();
  // Usually the chat address: the Hub signs in with the same identity
  // provider. Editable for accounts whose chat address differs.
  const [email, setEmail] = useState(user.email);
  const [invalidEmail, setInvalidEmail] = useState(false);
  const [externalEmail, setExternalEmail] = useState<string | null>(null);

  const signIn = useMutation({
    mutationFn: ({
      address,
      externalConfirmed,
    }: {
      address: string;
      externalConfirmed?: boolean;
    }) => {
      if (!driver) throw new Error("The chat account is not available.");
      return driver.signIn(user, address, { externalConfirmed });
    },
    onSuccess: (result, { address }) => {
      if (result.status === "redirect") window.location.assign(result.url);
      else setExternalEmail(address);
    },
    onError: (failure) => {
      trackEvent("chat-account:sign-in-failed", {
        reason:
          failure instanceof ChatSignInError ? failure.reason : "unavailable",
      });
    },
    meta: { noGlobalError: true },
  });
  // Still signing in while the browser leaves for the server's sign-in page.
  const signingIn = signIn.isPending || signIn.data?.status === "redirect";

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (signingIn) return;
    const field = event.currentTarget.elements.namedItem("email");
    if (!(field instanceof HTMLInputElement) || !field.validity.valid) {
      setInvalidEmail(true);
      trackEvent("chat-account:sign-in-failed", { reason: "invalid-email" });
      return;
    }
    signIn.mutate({ address: email.trim() });
  };

  let error: string | undefined;
  if (invalidEmail) {
    error = t("Enter a valid email address.");
  } else if (signIn.error instanceof ChatSignInError) {
    switch (signIn.error.reason) {
      case "invalid-email":
        error = t("Enter a valid email address.");
        break;
      case "unknown-server":
        error = t(
          "The chat server found for your email is not allowed in this environment.",
        );
        break;
      case "unavailable":
        error = t("The chat servers cannot be reached. Try again in a moment.");
    }
  } else if (signIn.error) {
    error = t(
      "Signing in to the chat did not succeed. Try again, or contact your administrator if the problem persists.",
    );
  }

  return (
    <main className="hub__chat-sign-in">
      <div className="hub__chat-sign-in__toolbar">
        <TchapLogo />
        {/* Without a chat account, leaving the Hub is the only way out. */}
        <Button
          variant="tertiary"
          color="neutral"
          size="medium"
          onClick={() => {
            void logout();
          }}
        >
          {t("Log out")}
        </Button>
      </div>

      <div className="hub__chat-sign-in__content">
        <div className="hub__chat-sign-in__logo" aria-hidden="true">
          <img
            src="/assets/lasuite-logo-mark.svg"
            alt=""
            width={230}
            height={230}
          />
        </div>
        <h1 className="hub__chat-sign-in__title">{t("Sign in to LaSuite")}</h1>
        <form
          className="hub__chat-sign-in__form"
          noValidate
          onSubmit={onSubmit}
        >
          <Alert type={VariantType.INFO} icon={<ProConnectLogo />}>
            <span id={helpId}>
              {t(
                "Enter the ProConnect address you use for Tchap and the other LaSuite products.",
              )}
            </span>
          </Alert>
          <Input
            ref={emailField}
            type="email"
            name="email"
            variant="classic"
            label={t("Email address")}
            hideLabel
            placeholder={t("Email address")}
            autoComplete="email"
            autoFocus
            required
            fullWidth
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setInvalidEmail(false);
              signIn.reset();
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={helpId}
            state={error ? "error" : "default"}
            text={error}
          />
          {/* The field does not link its text to the input: announce errors. */}
          <p className="hub__visually-hidden" role="alert">
            {error}
          </p>
          <Button
            type="submit"
            fullWidth
            aria-busy={signingIn}
            icon={signingIn ? <Spinner size="md" /> : undefined}
          >
            {signingIn ? t("Signing in…") : t("Sign in with ProConnect")}
          </Button>
        </form>
      </div>

      <ExternalServerModal
        email={externalEmail}
        onCancel={() => {
          setExternalEmail(null);
          emailField.current?.focus();
        }}
        onConfirm={() => {
          if (externalEmail === null) return;
          signIn.mutate({ address: externalEmail, externalConfirmed: true });
          setExternalEmail(null);
        }}
      />

      <div className="hub__chat-sign-in__help">
        <SupportLink size="medium" icon={<QuestionMark size={16} />}>
          {t("Need help? Contact support")}
        </SupportLink>
      </div>
    </main>
  );
};
