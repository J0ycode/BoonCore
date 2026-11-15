import nodemailer from "nodemailer";
import { setting, settingsVersion } from "./serviceSettings.js";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Outgoing email channel. SMTP when an SMTP host is set (ops settings or SMTP_HOST), otherwise console (dev) or a silent no-op (test). */
export interface Mailer {
  readonly name: string;
  send(message: MailMessage): Promise<void>;
}

const consoleMailer: Mailer = {
  name: "console",
  async send({ to, subject }) {
    console.info(`[mail] to=${to} subject=${subject}`);
  },
};

const noopMailer: Mailer = { name: "noop", async send() {} };

/** SMTP transport options from the effective settings (database, else env). */
export function smtpTransportOptions() {
  const user = setting("smtp.user");
  return {
    host: setting("smtp.host"),
    port: Number(setting("smtp.port")) || 587,
    secure: setting("smtp.secure") === "true",
    auth: user ? { user, pass: setting("smtp.password") } : undefined,
  };
}

export const createSmtpTransport = () => nodemailer.createTransport(smtpTransportOptions());

function smtpMailer(): Mailer {
  const transport = createSmtpTransport();
  const from = setting("smtp.from") || "Boon Baby <no-reply@boonbaby.in>";
  return {
    name: "smtp",
    async send({ to, subject, text }) {
      await transport.sendMail({ from, to, subject, text });
    },
  };
}

let override: Mailer | null = null;
let built: { mailer: Mailer; version: number } | null = null;

/** The active mailer, rebuilt when service settings change so SMTP edits apply without a redeploy. */
export function getMailer(): Mailer {
  if (override) return override;
  if (!built || built.version !== settingsVersion()) {
    const mailer = setting("smtp.host") ? smtpMailer() : process.env.NODE_ENV === "test" ? noopMailer : consoleMailer;
    built = { mailer, version: settingsVersion() };
  }
  return built.mailer;
}

/** Test hook: swap the active mailer (null restores the configured one). */
export function setMailer(next: Mailer | null) {
  override = next;
}
