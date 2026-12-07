import nodemailer, { type Transporter } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";

type EmailEnv = Record<string, string | undefined>;

export type EmailMessage = {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
  messageId?: string;
};

export function smtpConfig(env: EmailEnv = process.env): string | SMTPTransport.Options | null {
  const url = env.SMTP_URL?.trim();
  if (url) return url;
  const host = env.SMTP_HOST?.trim();
  if (!host) return null;
  const port = Number(env.SMTP_PORT || 587);
  const secure = env.SMTP_SECURE ? env.SMTP_SECURE === "true" : port === 465;
  return {
    host,
    port,
    secure,
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? "" } } : {}),
  };
}

export function emailConfigured(env: EmailEnv = process.env): boolean {
  return Boolean(smtpConfig(env) && env.EMAIL_FROM?.trim());
}

export function emailDomain(env: EmailEnv = process.env): string {
  return env.EMAIL_FROM?.match(/@([A-Za-z0-9.-]+)/)?.[1]?.toLowerCase() || "localhost";
}

let cached: { key: string; transport: Transporter<SMTPTransport.SentMessageInfo> } | null = null;

function transport(config: string | SMTPTransport.Options) {
  const key = JSON.stringify(config);
  if (cached?.key !== key)
    cached = {
      key,
      transport: nodemailer.createTransport(
        typeof config === "string"
          ? config
          : { ...config, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 },
      ),
    };
  return cached.transport;
}

export async function sendEmail(message: EmailMessage): Promise<{ id: string }> {
  const config = smtpConfig();
  const from = process.env.EMAIL_FROM?.trim();
  if (!config || !from) throw new Error("EMAIL_NOT_CONFIGURED");
  const info = await transport(config).sendMail({
    from,
    to: message.to,
    subject: message.subject.replace(/[\r\n]+/g, " "),
    text: message.text,
    html: message.html,
    ...(message.messageId ? { messageId: message.messageId } : {}),
  });
  if (info.rejected?.length || !info.accepted?.length) throw new Error("EMAIL_REJECTED");
  return { id: info.messageId || message.messageId || "accepted" };
}
