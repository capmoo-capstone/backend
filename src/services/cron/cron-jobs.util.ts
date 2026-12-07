import type { CronJobKind } from './cron-jobs';

export type CronTriggerResult = {
  message: string;
  queued?: boolean;
  skipped: boolean;
  direct?: boolean;
};

export const queuedMessage = (kind: CronJobKind, queued: boolean) =>
  queued
    ? `${kind} job enqueued`
    : `${kind} already queued for this schedule window`;

export const toCronResponseBody = (result: CronTriggerResult) => ({
  status: 'success' as const,
  message: result.message,
  ...(result.direct ? { direct: true } : { queued: result.queued ?? true }),
  skipped: result.skipped,
});
