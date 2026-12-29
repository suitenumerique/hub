import { useMemo } from "react";

import type { ChatRef } from "@/features/drivers/types";

import {
  renderFormattedContent,
  renderPlainContent,
} from "../formattedContent";

import { MessageMention } from "./MessageMention";

type MessageContentProps = {
  chatRef: ChatRef;
  content: string;
  htmlContent?: string;
  /** Whether the text shows on a brand background, as in a sent message. */
  isOnBrand?: boolean;
};

/**
 * The text of a message: its formatted body when it has one, as Element shows
 * it, else its plain text (newlines kept by the bubble), with clickable URLs
 * either way.
 */
export const MessageContent = ({
  chatRef,
  content,
  htmlContent,
  isOnBrand,
}: MessageContentProps) => {
  const formatted = useMemo(
    () =>
      htmlContent
        ? renderFormattedContent(htmlContent, (userId, text) => (
            <MessageMention
              chatRef={chatRef}
              userId={userId}
              text={text}
              isOnBrand={isOnBrand}
            />
          ))
        : null,
    [chatRef, htmlContent, isOnBrand],
  );
  const usesFormatted = formatted !== null && !formatted.isEmpty;
  const plain = useMemo(
    () => (usesFormatted ? null : renderPlainContent(content)),
    [content, usesFormatted],
  );
  if (!usesFormatted) {
    return plain;
  }
  // Text-only formatted bodies (`\*x\*` sent as `*x*`) keep the line breaks.
  return formatted.hasMarkup ? (
    <div className="hub__message-content">{formatted.nodes}</div>
  ) : (
    formatted.nodes
  );
};
