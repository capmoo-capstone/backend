import { sendContractCommitteeReminders } from '../email/scheduled/contract-committee-reminder.service';
import { sendDailySummaryEmailsToOptedInUsers } from '../email/email.service';
import {
  enqueueScheduledEmail,
  getScheduleWindow,
  ScheduledEmailJob,
} from '../queue/email-queue.service';
import { runInCronScheduleWindow } from './cron-lock.service';

export const triggerScheduledCronTask = async (job: ScheduledEmailJob) => {
  const window = getScheduleWindow();
  const result = await runInCronScheduleWindow(job.kind, window, () =>
    enqueueScheduledEmail(job, window)
  );

  return {
    message: result.acquired
      ? `${job.kind} job enqueued`
      : `${job.kind} already queued for this schedule window`,
    queued: result.acquired,
    skipped: !result.acquired,
  };
};

export const runScheduledCronTask = async (job: ScheduledEmailJob) => {
  switch (job.kind) {
    case 'daily-summary-email':
      return sendDailySummaryEmailsToOptedInUsers();
    case 'contract-committee-reminders':
      return sendContractCommitteeReminders();
  }
};
