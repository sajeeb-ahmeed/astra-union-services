import fs from "node:fs";
import nodemailer from "nodemailer";
import { isNotificationChannelEnabled } from "./part-c-phase2-routes.js";

/**
 * Phase X: outbound email, closing the E2E QA gaps "email verification absent" and
 * "email notifications not implemented" (J3/J8). The provider abstraction mirrors the OTP
 * module (otp.ts): configuration comes only from the environment, an unconfigured production
 * server reports email unavailable instead of pretending to send, and the "log" provider —
 * for local development, tests and demo deployments without an SMTP account — records each
 * message in the server log and, outside production, in .runtime/email-outbox.log.
 * Security Audit 01, F1: the server log line carries only a masked recipient hint — never
 * the subject (an issuance subject contains the certificate number) and never the body
 * (verification messages contain a live sign-in link). The outbox file is the local
 * development mailbox (full message, git-ignored, never written in production). A real
 * deployment sets EMAIL_PROVIDER=smtp with the owner's SMTP_* settings.
 */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}
export interface MailProvider {
  send(message: MailMessage): Promise<void>;
}

/** Masked recipient for log records: first local-part character + domain, never the address. */
export function emailHint(to: string): string {
  const at = to.lastIndexOf("@");
  if (at < 1) return "***";
  return `${to.slice(0, 1)}***@${to.slice(at + 1)}`;
}

const outbox = ".runtime/email-outbox.log";
export const logMailProvider: MailProvider = {
  async send({ to, subject, text }) {
    const hint = emailHint(to);
    console.log(`[email:log] message for ${hint} (subject and body not logged)`);
    if (process.env.NODE_ENV !== "production") {
      fs.mkdirSync(".runtime", { recursive: true });
      fs.appendFileSync(outbox, `${JSON.stringify({ to, subject, text, at: new Date().toISOString() })}\n`);
    }
  },
};

function smtpProviderFromEnv(): MailProvider | null {
  const host = process.env.SMTP_HOST;
  const from = process.env.SMTP_FROM ?? process.env.SMTP_USER;
  if (!host || !from) {
    console.error(
      "[email] EMAIL_PROVIDER=smtp but SMTP_HOST or SMTP_FROM/SMTP_USER is missing; email is unavailable.",
    );
    return null;
  }
  const port = Number(process.env.SMTP_PORT ?? 587);
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    // Part D #3: a slow or wrong SMTP server must not hold a request open.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    auth:
      process.env.SMTP_USER && process.env.SMTP_PASS
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
  });
  return {
    async send({ to, subject, text }) {
      await transporter.sendMail({ from, to, subject, text });
    },
  };
}

type ProviderName = "log" | "smtp";
let provider: MailProvider | null = null;
let providerName: ProviderName | "custom" | null = null;
/**
 * Part D #3 (Md, 3 Dec 2026): config-ready real sending. Log mode stays the
 * default until SMTP credentials are set; once SMTP_HOST and a sender
 * (SMTP_FROM or SMTP_USER) are present and EMAIL_PROVIDER is not set, real
 * SMTP sending switches on by itself — no code change. An explicit
 * EMAIL_PROVIDER always wins.
 */
export function defaultEmailProviderName(env: NodeJS.ProcessEnv = process.env): string {
  if (env.EMAIL_PROVIDER) return env.EMAIL_PROVIDER;
  if (env.SMTP_HOST && (env.SMTP_FROM || env.SMTP_USER)) return "smtp";
  return env.NODE_ENV === "production" ? "" : "log";
}
function configure() {
  const name = defaultEmailProviderName();
  if (name === "log") {
    provider = logMailProvider;
    providerName = "log";
  } else if (name === "smtp") {
    provider = smtpProviderFromEnv();
    providerName = provider ? "smtp" : null;
  } else {
    provider = null;
    providerName = null;
  }
}
configure();
/** Re-read EMAIL_PROVIDER / SMTP_* (tests and a restart-free config check). */
export const reconfigureMailFromEnv = () => configure();

/** Tests swap the provider; production configuration comes only from EMAIL_PROVIDER. */
export function setMailProvider(next: MailProvider | null, name: ProviderName | "custom" | null = next ? "custom" : null) {
  provider = next;
  providerName = next ? name : null;
}
export const emailAvailable = () => provider !== null;
export const emailProviderName = () => providerName;
/** Security Audit 01, F1: lets the server boot path warn when the log provider is live in production. */
export const emailProviderIsLog = () => providerName === "log";

/**
 * Deliver one message. Never throws: a mail failure must not fail the business action that
 * triggered the message (registration, issuance, rejection). Returns whether it was sent.
 */
/**
 * REG-UX Phase 1 (K2: email optional): an account created without an email holds
 * an internal address on the reserved .invalid domain (RFC 2606). It is never shown
 * and never mailed.
 */
export const PLACEHOLDER_EMAIL_DOMAIN = "no-email.digitalunion.invalid";
export const placeholderEmail = (id: string) => "citizen-" + id + "@" + PLACEHOLDER_EMAIL_DOMAIN;
export const isPlaceholderEmail = (address: string | null | undefined) =>
  typeof address === "string" && address.toLowerCase().endsWith("@" + PLACEHOLDER_EMAIL_DOMAIN);
export async function sendEmail(message: MailMessage): Promise<boolean> {
  if (!provider) return false;
  if (isPlaceholderEmail(message.to)) return false;
  if (!(await isNotificationChannelEnabled("email"))) return false;
  try {
    await provider.send(message);
    return true;
  } catch (error) {
    // Security Audit 01, F1: never the full address in a log line.
    console.error(`[email] delivery to ${emailHint(message.to)} failed:`, error instanceof Error ? error.message : error);
    return false;
  }
}

/**
 * Owner "send a test email": unlike sendEmail it reports why delivery failed
 * (a short, credential-free reason) so the owner can fix the SMTP settings.
 */
export async function sendTestEmail(to: string): Promise<{ sent: boolean; provider: string | null; reason?: string }> {
  if (!provider) return { sent: false, provider: null, reason: "EMAIL_NOT_CONFIGURED" };
  try {
    await provider.send({
      to,
      subject: "DigitalUnion test email / পরীক্ষামূলক ইমেইল",
      text: "এটি DigitalUnion থেকে একটি পরীক্ষামূলক ইমেইল। This is a test email from DigitalUnion.",
    });
    return { sent: true, provider: providerName };
  } catch (error: any) {
    const code = String(error?.code ?? error?.responseCode ?? "SEND_FAILED").slice(0, 40);
    return { sent: false, provider: providerName, reason: code };
  }
}
