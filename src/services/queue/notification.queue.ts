import { runtimeConfig } from '../../config/runtime';
import { defineQueue } from './queue-factory';
import { onceJobOptions, repeatJobOptions } from './queue-factory.util';

export type NotificationQueueJob =
  | { kind: 'outbox-flush' }
  | { kind: 'cleanup' };

export const NOTIFICATION_QUEUE_NAME = 'notifications';

const notificationQueue = defineQueue<NotificationQueueJob>(
  NOTIFICATION_QUEUE_NAME
);

export const getNotificationQueue = notificationQueue.getQueue;
export const startNotificationWorker = notificationQueue.startWorker;

export const enqueueNotificationOutboxFlush = async () =>
  getNotificationQueue()?.add(
    'outbox-flush',
    { kind: 'outbox-flush' },
    onceJobOptions('notification-outbox-flush')
  ) ?? null;

export const enqueueNotificationCleanup = async () =>
  getNotificationQueue()?.add(
    'cleanup',
    { kind: 'cleanup' },
    onceJobOptions('notification-cleanup-once')
  ) ?? null;

export const registerNotificationQueueSchedules = async () => {
  const queue = getNotificationQueue();
  if (!queue) return [];

  await queue.add(
    'outbox-flush',
    { kind: 'outbox-flush' },
    repeatJobOptions(
      'notification-outbox-flush-repeat',
      runtimeConfig.outboxWorkerRepeatMs
    )
  );
  await queue.add(
    'cleanup',
    { kind: 'cleanup' },
    repeatJobOptions(
      'notification-cleanup-repeat',
      runtimeConfig.notificationCleanupRepeatMs
    )
  );

  return ['outbox-flush', 'cleanup'];
};
