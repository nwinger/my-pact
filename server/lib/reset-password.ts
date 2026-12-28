import { and, eq } from 'drizzle-orm';

import { db } from '../db';
import { account } from '../db/schema';
import { env } from '../env';
import { sendMail } from './mailer';

/**
 * The "forgot password" mail. The link goes to our own page, which opens the
 * app: mail programs often strip links straight to an app scheme.
 *
 * Never throws. Better Auth calls this only when the address has an account,
 * so an error here would tell the asker that it has one.
 */
export async function sendResetPassword(
  user: { id: string; email: string },
  token: string
): Promise<void> {
  try {
    const [password] = await db
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, user.id), eq(account.providerId, 'credential')));
    const ignore = 'If you didn’t ask for this, you can ignore this email.';
    if (!password) {
      const linked = await db
        .select({ provider: account.providerId })
        .from(account)
        .where(eq(account.userId, user.id));
      const names = linked.map((l) => (l.provider === 'apple' ? 'Apple' : 'Google')).join(' or ');
      await sendMail({
        to: user.email,
        subject: 'Signing in to Pact',
        text: `Your Pact account has no password. Open the app and choose Continue with ${names}.\n\n${ignore}`,
      });
      return;
    }
    const link = `${env.baseUrl}/api/open/reset-password?token=${encodeURIComponent(token)}`;
    await sendMail({
      to: user.email,
      subject: 'Choose a new password for Pact',
      text: `Open this link on the phone where you have Pact:\n\n${link}\n\nIt works for one hour, one time. ${ignore}`,
    });
  } catch (e) {
    console.error('Could not send the reset mail:', e);
  }
}
