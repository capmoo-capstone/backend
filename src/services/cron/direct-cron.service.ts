import { runtimeConfig } from '../../config/runtime';
import { ServiceUnavailableError } from '../../utils/errors';
import { sendContractCommitteeReminders } from '../notification/email/contract-committee-reminder.service';
import { sendDailySummaryEmailsToOptedInUsers } from '../notification/email/notification-email.service';

export type DirectCronJob =
  | 'contract-committee-reminders'
  | 'daily-summary-email';

export type DirectCronResult = {
  message: string;
  skipped: boolean;
};

const runDirectWork = async (job: DirectCronJob) => {
  switch (job) {
    case 'contract-committee-reminders':
      return sendContractCommitteeReminders({
        allowedEmails: runtimeConfig.cronEmailAllowlist,
      });
    case 'daily-summary-email':
      return sendDailySummaryEmailsToOptedInUsers(
        new Date(),
        runtimeConfig.cronEmailAllowlist
      );
  }
};

export const runDirectCronTask = async (
  job: DirectCronJob
): Promise<DirectCronResult> => {
  if (runtimeConfig.cronEmailAllowlist.size === 0) {
    console.warn('Direct cron email delivery skipped: allow-list is empty', {
      job,
    });
    return {
      message: `${job} skipped because CRON_EMAIL_ALLOWLIST is empty`,
      skipped: true,
    };
  }

  try {
    await runDirectWork(job);
    return { message: `${job} completed`, skipped: false };
  } catch (error) {
    console.error('Direct cron execution failed', {
      job,
      error: error instanceof Error ? error.message : String(error),
    });
    throw new ServiceUnavailableError('Cron execution failed');
  }
};
