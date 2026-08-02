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

// ─── Transport ──────────────────────────────────────────────────────────────────

function createTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || user;

  if (!host || !user || !pass) {
    logger.warn("SMTP not configured — email sending disabled");
    return null;
  }

  return {
    transporter: nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } }),
    from: from!,
  };
}

const transport = createTransport();

// ─── Send helpers ───────────────────────────────────────────────────────────────

async function send(to: string, subject: string, html: string): Promise<void> {
  if (!transport) {
    logger.warn({ to, subject }, "Email not sent — SMTP not configured");
    return;
  }

  try {
    await transport.transporter.sendMail({ from: transport.from, to, subject, html });
    logger.info({ to, subject }, "Email sent");
  } catch (err) {
    logger.error({ err, to, subject }, "Failed to send email");
  }
}

// ─── Public API ─────────────────────────────────────────────────────────────────

export async function sendPasswordResetEmail(
  email: string,
  resetUrl: string,
): Promise<void> {
  await send(
    email,
    "Reset your DLWΛY password",
    `<div style="font-family:Inter,system-ui,sans-serif;max-width:480px;margin:0 auto">
      <h1 style="font-size:24px;font-weight:700;color:#6c5ce7">DLWΛY</h1>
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
  const to = process.env.CONTACT_INBOX || transport?.from || "hello@dlway.dev";
  await send(
    to,
    `[Contact] ${fields.subject} — ${fields.name}`,
    `<div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto">
      <h1 style="font-size:20px;font-weight:700;color:#6c5ce7">New contact message</h1>
      <p style="font-size:14px;color:#333"><strong>From:</strong> ${fields.name} (${fields.email})</p>
      <p style="font-size:14px;color:#333"><strong>Subject:</strong> ${fields.subject}</p>
      <p style="font-size:14px;color:#333;white-space:pre-wrap;border-top:1px solid #eee;padding-top:12px;margin-top:12px">${fields.message}</p>
    </div>`,
  );
}

export async function sendWaitlistNotification(email: string, plan: string): Promise<void> {
  const to = process.env.CONTACT_INBOX || transport?.from || "hello@dlway.dev";
  await send(
    to,
    `[Waitlist] ${plan} plan — ${email}`,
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
    "Your DLWΛY verification code",
    `<div style="font-family:Inter,system-ui,sans-serif;max-width:480px;margin:0 auto">
      <h1 style="font-size:24px;font-weight:700;color:#6c5ce7">DLWΛY</h1>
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
