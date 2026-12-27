import { SUPPORT_EMAIL } from "@/lib/support-contact";

/**
 * Resend instead of raw SMTP — Gmail's SMTP relay silently stalls
 * connections from cloud-hosting IPs (Render included) as an anti-spam
 * measure, no clean refusal, just a multi-minute hang until nodemailer's
 * own connection timeout finally gave up. A plain HTTPS API call has none
 * of that — same request/response shape as any other fetch this app makes.
 */
const RESEND_API_URL = "https://api.resend.com/emails";

/** A hung mail provider must not pin a request (or the after-response task) forever. */
const SEND_TIMEOUT_MS = 10_000;

/** Everything interpolated into HTML goes through this: a browser name comes
 * straight from the caller, and even our own reset URL is escaped. */
function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function sendEmail(message: { to: string; subject: string; text: string; html: string }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    throw new Error("Email isn't configured yet — set RESEND_API_KEY and RESEND_FROM_EMAIL in .env");
  }

  const res = await fetch(RESEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    body: JSON.stringify({ from, ...message }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Resend API error (${res.status}): ${body}`);
  }
}

/** Tells TrackMarg that the support console locked itself after wrong passwords. */
export async function sendSupportLockEmail(alert: { lockedUntil: Date; ip: string; device: string }) {
  const until = alert.lockedUntil.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const device = alert.device.slice(0, 300);
  const lines = [
    "The support console was locked after 3 wrong passwords.",
    `It opens again at ${until} (India time).`,
    `Internet address (IP): ${alert.ip}`,
    `Browser: ${device}`,
    "If this was not you or your team, change SUPPORT_ACCESS_PASSWORD on the server.",
  ];
  await sendEmail({
    to: SUPPORT_EMAIL,
    subject: "Support console locked: 3 wrong passwords",
    text: lines.join("\n\n"),
    html: lines.map((line) => `<p style="font-family: sans-serif;">${escapeHtml(line)}</p>`).join(""),
  });
}

export async function sendPasswordResetEmail(to: string, resetUrl: string) {
  await sendEmail({
    to,
    subject: "Reset your Excavator Manager password",
    text: `We received a request to reset your password.\n\nReset it here (valid for 1 hour):\n${resetUrl}\n\nIf you didn't request this, you can safely ignore this email — your password won't change.`,
    html: `
        <div style="font-family: -apple-system, Segoe UI, Roboto, sans-serif; max-width: 480px; margin: 0 auto; color: #17212b;">
          <div style="background: linear-gradient(90deg, #f4a910, #f6b51e); padding: 20px 24px; border-radius: 12px 12px 0 0;">
            <span style="font-size: 18px; font-weight: 800; color: #1a1207;">Excavator Manager</span>
          </div>
          <div style="border: 1px solid #eee; border-top: none; border-radius: 0 0 12px 12px; padding: 24px;">
            <p style="font-size: 16px;">We received a request to reset your password.</p>
            <p>
              <a href="${escapeHtml(resetUrl)}" style="display: inline-block; background: #f4a910; color: #1a1207; font-weight: 700; text-decoration: none; padding: 12px 24px; border-radius: 10px; margin: 8px 0;">
                Reset Password
              </a>
            </p>
            <p style="color: #687385; font-size: 13px;">This link is valid for 1 hour. If you didn't request this, you can safely ignore this email — your password won't change.</p>
          </div>
        </div>
      `,
  });
}
