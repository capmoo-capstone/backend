import { runtimeConfig } from '../../config/runtime';
import { ServiceUnavailableError } from '../../utils/errors';
import {
  enqueueScheduledEmail,
  getScheduleWindow,
  isScheduledEmailQueued,
  ScheduledEmailJob,
} from '../queue/email.queue';
import { CronJobKind, runCronJob } from './cron-jobs';
import { queuedMessage } from './cron-jobs.util';

export type DirectCronJob = CronJobKind;

export type DirectCronResult = {
  message: string;
  skipped: boolean;
};

// Direct mode: run the job inline, restricted to the email allow-list.
export const executeCronJobDirect = async (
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
    await runCronJob(job, { allowedEmails: runtimeConfig.cronEmailAllowlist });
    return { message: `${job} completed`, skipped: false };
  } catch (error) {
    console.error('Direct cron execution failed', {
      job,
      error: error instanceof Error ? error.message : String(error),
    });
    throw new ServiceUnavailableError('Cron execution failed');
  }
};

// Queued mode: enqueue once per schedule window (deduped by BullMQ jobId).
export const enqueueCronJob = async (job: ScheduledEmailJob) => {
  const window = getScheduleWindow();

  const alreadyQueued = await isScheduledEmailQueued(job, window);
  if (!alreadyQueued) {
    await enqueueScheduledEmail(job, window);
  }

  return {
    message: queuedMessage(job.kind, !alreadyQueued),
    queued: !alreadyQueued,
    skipped: alreadyQueued,
  };
};

// Worker side of queued mode.
export const processQueuedCronJob = async (job: ScheduledEmailJob) =>
  runCronJob(job.kind);
