import { sendDailySummaryEmailsToOptedInUsers } from '../email/email.service';
import { sendContractCommitteeReminders } from '../email/scheduled/contract-committee-reminder/contract-committee-reminder.service';

export type CronRunOptions = {
  allowedEmails?: ReadonlySet<string>;
};

type CronJobDefinition = {
  run: (options?: CronRunOptions) => Promise<unknown>;
};

// Single source of truth for scheduled jobs. Add a job here and the
// controller, scheduler, direct runner and queue worker all pick it up.
export const cronJobs = {
  'daily-summary-email': {
    run: (options) =>
      sendDailySummaryEmailsToOptedInUsers(new Date(), options?.allowedEmails),
  },
  'contract-committee-reminders': {
    run: (options) => sendContractCommitteeReminders(options),
  },
} satisfies Record<string, CronJobDefinition>;

export type CronJobKind = keyof typeof cronJobs;

export const runCronJob = (kind: CronJobKind, options?: CronRunOptions) =>
  cronJobs[kind].run(options);
