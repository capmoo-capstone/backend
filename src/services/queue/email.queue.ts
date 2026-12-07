import { ServiceUnavailableError } from '../../utils/errors';
import type { CronJobKind } from '../cron/cron-jobs';
import { getScheduleWindow, scheduledEmailJobId } from './email.queue.util';
import { defineQueue } from './queue-factory';
import { scheduledJobOptions } from './queue-factory.util';

export type ScheduledEmailJob = { kind: CronJobKind };

export const EMAIL_QUEUE_NAME = 'emails';

const emailQueue = defineQueue<ScheduledEmailJob>(EMAIL_QUEUE_NAME);

export const getEmailQueue = emailQueue.getQueue;
export const startEmailWorker = emailQueue.startWorker;
export { getScheduleWindow, scheduledEmailJobId };

const requireEmailQueue = () => {
  const queue = getEmailQueue();
  if (!queue) {
    throw new ServiceUnavailableError('Email queue is unavailable');
  }
  return queue;
};

export const isScheduledEmailQueued = async (
  job: ScheduledEmailJob,
  window = getScheduleWindow()
) => {
  const queue = requireEmailQueue();
  if (!queue.getJob) return false;
  return Boolean(await queue.getJob(scheduledEmailJobId(job, window)));
};

export const enqueueScheduledEmail = async (
  job: ScheduledEmailJob,
  window = getScheduleWindow()
) =>
  requireEmailQueue().add(
    job.kind,
    job,
    scheduledJobOptions(scheduledEmailJobId(job, window))
  );
