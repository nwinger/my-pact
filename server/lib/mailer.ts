import { env } from '../env';

export type Mail = { to: string; subject: string; text: string };

/** Mail "sent" in development and in tests. Never filled in production. */
export const outbox: Mail[] = [];

/** False in production until RESEND_API_KEY and EMAIL_FROM are set. */
export function canSendMail(): boolean {
  return env.dev || (env.mail.apiKey !== undefined && env.mail.from !== undefined);
}

/** Send plain text through Resend, or print it in development. Throws when Resend refuses. */
export async function sendMail(mail: Mail): Promise<void> {
  if (!env.mail.apiKey || !env.mail.from) {
    if (!env.dev) throw new Error('Email is not set up: RESEND_API_KEY and EMAIL_FROM are missing.');
    outbox.push(mail);
    console.log(`\n── Mail to ${mail.to} ──\n${mail.subject}\n\n${mail.text}\n`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.mail.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.mail.from, ...mail }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status}: ${await res.text()}`);
}
