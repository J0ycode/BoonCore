import { isProduction } from "../../lib/config.js";

export interface OtpMessage {
  phone: string;
  name: string;
  otp: string;
  expiresAt: Date;
}

/** Delivery channel for customer OTPs. Add a WhatsApp Cloud API implementation here once the account is set up. */
export interface OtpSender {
  readonly name: string;
  send(message: OtpMessage): Promise<void>;
}

/** Dev only: prints the OTP to the API console. */
export const consoleOtpSender: OtpSender = {
  name: "console",
  async send({ phone, otp }) {
    console.info(`[otp] ${phone}: ${otp}`);
  },
};

/** No-op: staff read pending OTPs in admin and send them by WhatsApp manually. */
export const manualOtpSender: OtpSender = {
  name: "manual",
  async send() {},
};

const senders: Record<string, OtpSender> = { console: consoleOtpSender, manual: manualOtpSender };

export function getOtpSender(): OtpSender {
  const configured = process.env.OTP_SENDER || (isProduction || process.env.NODE_ENV === "test" ? "manual" : "console");
  const sender = senders[configured];
  if (!sender) throw new Error(`Unknown OTP_SENDER "${configured}"`);
  if (isProduction && sender === consoleOtpSender) throw new Error("OTP_SENDER=console is not allowed in production");
  return sender;
}

export function otpMessageText(otp: string) {
  return `Your Boon Baby login code is ${otp}. It expires in 10 minutes. Do not share it with anyone.`;
}
