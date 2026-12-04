import { runtimeConfig } from '../../config/runtime';
import {
  createBullQueue,
  createBullWorker,
  QueueInstance,
} from './bullmq-runtime.service';

export type NotificationQueueJob =
  | { kind: 'outbox-flush' }
  | { kind: 'cleanup' };

export const NOTIFICATION_QUEUE_NAME = 'notifications';

let notificationQueue: QueueInstance<NotificationQueueJob> | null = null;

export const getNotificationQueue = () => {
  notificationQueue ??= createBullQueue<NotificationQueueJob>(
    NOTIFICATION_QUEUE_NAME
  );
  return notificationQueue;
};

export const enqueueNotificationOutboxFlush = async () => {
  const queue = getNotificationQueue();
  if (!queue) return null;

  return queue.add(
    'outbox-flush',
    { kind: 'outbox-flush' },
    {
      jobId: 'notification-outbox-flush',
      removeOnComplete: 1000,
    }
  );
};

export const enqueueNotificationCleanup = async () => {
  const queue = getNotificationQueue();
  if (!queue) return null;

  return queue.add(
    'cleanup',
    { kind: 'cleanup' },
    {
      jobId: 'notification-cleanup-once',
      removeOnComplete: 1000,
    }
  );
};

export const startNotificationWorker = (
  processor: (job: NotificationQueueJob) => Promise<void>
) =>
  createBullWorker<NotificationQueueJob>(
    NOTIFICATION_QUEUE_NAME,
    async (job) => {
      await processor(job.data);
    }
  );

export const registerNotificationQueueSchedules = async () => {
  const queue = getNotificationQueue();
  if (!queue) return [];

  await queue.add('outbox-flush', { kind: 'outbox-flush' }, {
    jobId: 'notification-outbox-flush-repeat',
    repeat: { every: runtimeConfig.outboxWorkerRepeatMs },
    removeOnComplete: 1000,
  } as Record<string, unknown>);

  await queue.add('cleanup', { kind: 'cleanup' }, {
    jobId: 'notification-cleanup-repeat',
    repeat: { every: runtimeConfig.notificationCleanupRepeatMs },
    removeOnComplete: 1000,
  } as Record<string, unknown>);

  return ['outbox-flush', 'cleanup'];
};
