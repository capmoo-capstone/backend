import {
  createBullQueue,
  createBullWorker,
  QueueInstance,
} from '../../config/bullmq';
import { ServiceUnavailableError } from '../../utils/errors';

export type ScheduledEmailJob =
  | { kind: 'daily-summary-email' }
  | { kind: 'contract-committee-reminders' };

export const EMAIL_QUEUE_NAME = 'emails';

let emailQueue: QueueInstance<ScheduledEmailJob> | null = null;

export const getScheduleWindow = (now = new Date()) =>
  now.toISOString().slice(0, 10);

export const scheduledEmailJobId = (
  job: ScheduledEmailJob,
  window = getScheduleWindow()
) => `scheduled-${job.kind}-${window}`;

export const getEmailQueue = () => {
  emailQueue ??= createBullQueue<ScheduledEmailJob>(EMAIL_QUEUE_NAME);
  return emailQueue;
};

export const enqueueScheduledEmail = async (
  job: ScheduledEmailJob,
  window = getScheduleWindow()
) => {
  const queue = getEmailQueue();
  if (!queue) {
    throw new ServiceUnavailableError('Email queue is unavailable');
  }

  return queue.add(job.kind, job, {
    jobId: scheduledEmailJobId(job, window),
    attempts: 3,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: 1000,
    removeOnFail: 1000,
  });
};

export const startEmailWorker = (
  processor: (job: ScheduledEmailJob) => Promise<void>
) =>
  createBullWorker<ScheduledEmailJob>(EMAIL_QUEUE_NAME, async (job) =>
    processor(job.data)
  );
