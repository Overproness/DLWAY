/**
 * lib/email.ts
 *
 * Nodemailer transport singleton. Reads SMTP credentials from env vars.
 *
 * Required env vars:
 *   SMTP_HOST  – e.g. smtp.gmail.com
 *   SMTP_PORT  – e.g. 587
 *   SMTP_USER  – SMTP auth username
 *   SMTP_PASS  – SMTP auth password (app password for Gmail)
 *   SMTP_FROM  – "From" address for outgoing emails
 */

import nodemailer from "nodemailer";
import { logger } from "./logger";
import { SUPPORT_EMAIL } from "./site";

// ─── Transport ──────────────────────────────────────────────────────────────────

function createTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || user;

  if (!host || !user || !pass) {
    logger.warn("SMTP not configured, email sending disabled");
    return null;
  }

  return {
    transporter: nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } }),
    from: from!,
  };
}

const transport = createTransport();

// ─── Send helpers ───────────────────────────────────────────────────────────────

interface SendOptions {
  replyTo?: string;
  text?: string;
}

/** Sends one email and says whether it was handed to the mail server. Failures are logged, not thrown. */
async function deliver(to: string, subject: string, html: string, options: SendOptions = {}): Promise<boolean> {
  if (!transport) {
    logger.warn({ to, subject }, "Email not sent: SMTP not configured");
    return false;
  }

  try {
    await transport.transporter.sendMail({ from: transport.from, to, subject, html, ...(options.text ? { text: options.text } : {}), ...(options.replyTo ? { replyTo: options.replyTo } : {}) });
    logger.info({ to, subject }, "Email sent");
    return true;
  } catch (err) {
    logger.error({ err, to, subject }, "Failed to send email");
    return false;
  }
}

async function send(to: string, subject: string, html: string): Promise<void> {
  await deliver(to, subject, html);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ─── Public API ─────────────────────────────────────────────────────────────────

export async function sendPasswordResetEmail(
  email: string,
  resetUrl: string,
): Promise<void> {
  await send(
    email,
    "Reset your DLWAY password",
    `<div style="font-family:Inter,system-ui,sans-serif;max-width:480px;margin:0 auto">
      <h1 style="font-size:24px;font-weight:700;color:#6c5ce7">DLWAY</h1>
      <p style="font-size:16px;color:#333;margin-top:24px">
        You requested a password reset. Click the button below to set a new password.
        This link expires in <strong>1 hour</strong>.
      </p>
      <a href="${resetUrl}" style="display:inline-block;background:#6c5ce7;color:#fff;padding:12px 32px;border-radius:8px;text-decoration:none;font-weight:600;margin:16px 0">Reset Password</a>
      <p style="font-size:14px;color:#888">
        If you didn't request this, you can safely ignore this email.
      </p>
    </div>`,
  );
}

export async function sendContactMessage(fields: {
  name: string;
  email: string;
  subject: string;
  message: string;
}): Promise<void> {
  const to = process.env.CONTACT_INBOX || transport?.from || "info@dlway.org";
  await send(
    to,
    `[Contact] ${fields.subject}: ${fields.name}`,
    `<div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto">
      <h1 style="font-size:20px;font-weight:700;color:#6c5ce7">New contact message</h1>
      <p style="font-size:14px;color:#333"><strong>From:</strong> ${fields.name} (${fields.email})</p>
      <p style="font-size:14px;color:#333"><strong>Subject:</strong> ${fields.subject}</p>
      <p style="font-size:14px;color:#333;white-space:pre-wrap;border-top:1px solid #eee;padding-top:12px;margin-top:12px">${fields.message}</p>
    </div>`,
  );
}

export async function sendWaitlistNotification(email: string, plan: string): Promise<void> {
  const to = process.env.CONTACT_INBOX || transport?.from || "info@dlway.org";
  await send(
    to,
    `[Waitlist] ${plan} plan: ${email}`,
    `<div style="font-family:Inter,system-ui,sans-serif;max-width:480px;margin:0 auto">
      <h1 style="font-size:20px;font-weight:700;color:#6c5ce7">New waitlist signup</h1>
      <p style="font-size:14px;color:#333"><strong>Email:</strong> ${email}</p>
      <p style="font-size:14px;color:#333"><strong>Plan:</strong> ${plan}</p>
    </div>`,
  );
}

export async function sendTwoFactorCode(
  email: string,
  code: string,
): Promise<void> {
  await send(
    email,
    "Your DLWAY verification code",
    `<div style="font-family:Inter,system-ui,sans-serif;max-width:480px;margin:0 auto">
      <h1 style="font-size:24px;font-weight:700;color:#6c5ce7">DLWAY</h1>
      <p style="font-size:16px;color:#333;margin-top:24px">
        Your verification code is:
      </p>
      <div style="font-family:'JetBrains Mono',monospace;font-size:32px;font-weight:700;letter-spacing:0.25em;color:#333;background:#f4f4f4;padding:16px 24px;border-radius:8px;margin:16px 0;text-align:center">
        ${code}
      </div>
      <p style="font-size:14px;color:#888">
        This code expires in 5 minutes. If you didn't request this, please secure your account.
      </p>
    </div>`,
  );
}

/**
 * A bug report or suggestion from the feedback page, to the support inbox. Returns false when it could
 * not be sent (SMTP is not set up, or the server refused it), so the page can say so instead of
 * claiming it was delivered. The sender's address, when given, is the Reply-To.
 */
export async function sendFeedbackReport(report: {
  kind: "bug" | "suggestion";
  moduleLabel: string;
  summary: string;
  details: string;
  name?: string;
  email?: string;
  diagnostics?: Record<string, string | undefined>;
}): Promise<boolean> {
  const to = process.env.FEEDBACK_INBOX || SUPPORT_EMAIL;
  const kind = report.kind === "bug" ? "Bug" : "Suggestion";
  const from = [report.name, report.email ? `<${report.email}>` : ""].filter(Boolean).join(" ") || "anonymous";
  const diagnostics = Object.entries(report.diagnostics ?? {}).filter(([, value]) => value);
  const text = [
    `${kind} in ${report.moduleLabel}`,
    `From: ${from}`,
    "",
    report.summary,
    "",
    report.details,
    ...(diagnostics.length ? ["", "Technical details", ...diagnostics.map(([key, value]) => `${key}: ${value}`)] : []),
  ].join("\n");
  const html = `<div style="font-family:Inter,system-ui,sans-serif;max-width:600px;margin:0 auto">
      <p style="font-size:12px;color:#6c5ce7;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin:0">${escapeHtml(kind)} &middot; ${escapeHtml(report.moduleLabel)}</p>
      <h1 style="font-size:20px;font-weight:700;color:#222;margin:6px 0 12px">${escapeHtml(report.summary)}</h1>
      <p style="font-size:13px;color:#555;margin:0 0 12px"><strong>From:</strong> ${escapeHtml(from)}</p>
      <p style="font-size:14px;color:#222;white-space:pre-wrap;border-top:1px solid #eee;padding-top:12px;margin:0">${escapeHtml(report.details)}</p>
      ${diagnostics.length ? `<table style="font-size:12px;color:#666;margin-top:20px;border-top:1px solid #eee;padding-top:8px;width:100%">${diagnostics.map(([key, value]) => `<tr><td style="padding:2px 12px 2px 0;white-space:nowrap;vertical-align:top"><strong>${escapeHtml(key)}</strong></td><td>${escapeHtml(String(value))}</td></tr>`).join("")}</table>` : ""}
    </div>`;
  return deliver(to, `[${kind}] [${report.moduleLabel}] ${report.summary}`.slice(0, 200), html, { replyTo: report.email || undefined, text });
}
