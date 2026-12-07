import { nowUtc } from '../../../../utils/date';
import { loadCandidateSubmissions } from './contract-committee-reminder.repository';
import {
  dispatchReminderDeliveries,
  reserveReminderDeliveries,
} from './contract-committee-reminder.sender';
import {
  evaluateReminder,
  pickLatestPerInstallment,
} from './contract-committee-reminder.util';
import type { SenderOptions } from '../shared/scheduled-sender.util';

export const sendContractCommitteeReminders = async (
  options?: SenderOptions
) => {
  const submissions = pickLatestPerInstallment(
    await loadCandidateSubmissions()
  );
  const now = nowUtc();

  let matchedSubmissionCount = 0;
  let recipientCount = 0;
  let deliveryCount = 0;

  for (const submission of submissions) {
    const reminder = evaluateReminder(submission, now, options?.allowedEmails);
    if (!reminder) continue;

    matchedSubmissionCount += 1;
    recipientCount += reminder.recipients.length;

    const pending = await reserveReminderDeliveries({
      submission,
      ...reminder,
    });
    deliveryCount += await dispatchReminderDeliveries(submission.id, pending);
  }

  return { matchedSubmissionCount, recipientCount, deliveryCount };
};
