import {
  dedupeRecipientsByEmail,
  isAllowedEmail,
} from '../shared/scheduled-sender.util';
import { loadOptedInUsers } from './daily-summary.repository';
import { deliverDailySummaryToRecipient } from './daily-summary.sender';
import { resolveDailySummaryRecipient } from './daily-summary.util';

export { deliverDailySummaryToRecipient } from './daily-summary.sender';

export const sendDailySummaryEmailsToOptedInUsers = async (
  reportDate: Date = new Date(),
  allowedEmails?: ReadonlySet<string>
) => {
  const users = await loadOptedInUsers();

  const recipients = dedupeRecipientsByEmail(
    users.flatMap((user) => {
      const recipient = resolveDailySummaryRecipient(user);
      return recipient && isAllowedEmail(recipient.email, allowedEmails)
        ? [recipient]
        : [];
    })
  );

  for (const recipient of recipients) {
    await deliverDailySummaryToRecipient(recipient, reportDate);
  }

  return { recipientCount: recipients.length };
};
