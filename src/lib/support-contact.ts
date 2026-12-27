/** How customers reach TrackMarg. Shown on /help, the login screens, Settings and the upgrade message. */
export const SUPPORT_EMAIL = "Trackmarg@gmail.com";
export const SUPPORT_HOURS = "24/7, every day";
export const SUPPORT_ADDRESS = "Pune, Maharashtra";

export const supportMailto = (subject: string, body?: string) =>
  `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ""}`;

export type SupportSender = { businessCode?: string | null; ownerName?: string | null; ownerPhone?: string | null };

/** The help email, already filled in with who is writing. Unknown details stay blank for the sender to type.
 * Mail apps expect CRLF line breaks in a mailto body (RFC 6068). */
export const helpMailto = (sender?: SupportSender) =>
  supportMailto(
    "Help with TrackMarg",
    [
      "Hello TrackMarg Support,",
      "",
      `Business Code: ${sender?.businessCode ?? ""}`,
      `Admin Name: ${sender?.ownerName ?? ""}`,
      `Phone Number: ${sender?.ownerPhone ?? ""}`,
      "",
      "Reason to contact:",
      "",
      "",
    ].join("\r\n"),
  );
