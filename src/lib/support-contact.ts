/** How customers reach TrackMarg. Shown on /help, the login screens, Settings and the upgrade message. */
export const SUPPORT_EMAIL = "Trackmarg@gmail.com";
export const SUPPORT_HOURS = "24/7, every day";
export const SUPPORT_ADDRESS = "Pune, Maharashtra";

export const supportMailto = (subject: string) => `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`;
