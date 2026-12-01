import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}
// Messages "sent" without SMTP configured. Tests inspect this; it is capped to stay small.
export const outbox: OutgoingMail[] = [];
let transporter: Transporter | null = null;

export const mailConfigured = () => !!env.mail.host;

export async function sendMail(mail: OutgoingMail) {
  if (!mailConfigured()) {
    outbox.push(mail);
    if (outbox.length > 50) outbox.shift();
    if (!env.production && process.env.NODE_ENV !== 'test')
      console.log(`[mail] SMTP not configured; would send "${mail.subject}" to ${mail.to}`);
    return;
  }
  transporter ??= nodemailer.createTransport({
    host: env.mail.host,
    port: env.mail.port,
    secure: env.mail.secure,
    auth: env.mail.user ? { user: env.mail.user, pass: env.mail.pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  await transporter.sendMail({ from: env.mail.from, ...mail });
}
