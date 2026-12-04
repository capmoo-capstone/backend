import '../config/env';
import {
  enqueueDeadlineScan,
  enqueueNotificationCleanup,
  enqueueNotificationOutboxFlush,
  registerNotificationQueueSchedules,
} from '../services/queue/notification-queue.service';
import { assertRedisConfigured } from '../services/queue/bullmq-runtime.service';

const run = async () => {
  assertRedisConfigured('scheduler');

  // Register repeatable BullMQ jobs in Redis (consumed by worker.job.ts):
  //   - scan         : every 5m  (NOTIFICATIONS_DEADLINE_REPEAT_MS)
  //   - outbox-flush : every 30s (NOTIFICATIONS_OUTBOX_REPEAT_MS)
  //   - cleanup      : every 24h
  await registerNotificationQueueSchedules();

  // Enqueue one immediate run of each job on startup
  await enqueueDeadlineScan();
  await enqueueNotificationOutboxFlush();
  await enqueueNotificationCleanup();
};

run().catch((error) => {
  console.error('Notification scheduler startup failed', error);
  process.exitCode = 1;
});
