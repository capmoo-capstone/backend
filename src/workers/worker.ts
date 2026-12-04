import '../config/env';
import { processNotificationQueueJob } from '../services/queue/notification-queue.handler';
import {
  enqueueNotificationCleanup,
  enqueueNotificationOutboxFlush,
  NOTIFICATION_QUEUE_NAME,
  registerNotificationQueueSchedules,
  startNotificationWorker,
} from '../services/queue/notification-queue.service';
import {
  EMAIL_QUEUE_NAME,
  startEmailWorker,
} from '../services/queue/email-queue.service';
import { runScheduledCronTask } from '../services/cron/cron-task.service';
import {
  assertRedisConfigured,
  WorkerInstance,
  WorkerJob,
} from '../config/bullmq';

const observeWorker = <T>(queueName: string, worker: WorkerInstance<T>) => {
  worker.on('ready', () =>
    console.info('BullMQ worker connected', { queueName })
  );

  worker.on('failed', (job, error) => {
    const failedJob = job as WorkerJob<T> | undefined;
    console.error('BullMQ job failed', {
      queueName,
      jobId: failedJob?.id ?? null,
      jobName: failedJob?.name ?? null,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  worker.on('error', (error) => {
    console.error('BullMQ worker error', {
      queueName,
      error: error instanceof Error ? error.message : String(error),
    });
  });
};

const run = async () => {
  assertRedisConfigured('worker');

  // Register repeatable BullMQ jobs in Redis and prime one immediate run on startup:
  //   - outbox-flush : every 30s (NOTIFICATIONS_OUTBOX_REPEAT_MS)
  //   - cleanup      : every 24h
  await registerNotificationQueueSchedules();
  await enqueueNotificationOutboxFlush();
  await enqueueNotificationCleanup();

  // Queue 1 ("notifications"): Scheduled notification background jobs
  //   - outbox-flush : publish pending notifications to Redis Pub/Sub -> SSE
  //   - cleanup      : delete expired notifications older than 30 days
  const notificationWorker = startNotificationWorker(
    processNotificationQueueJob
  );

  // Queue 2 ("emails"): Scheduled email jobs (enqueued by /api/v1/cron/* in queue mode)
  //   - daily-summary-email         : send daily digest emails
  //   - contract-committee-reminders: send committee deadline reminder emails
  const emailWorker = startEmailWorker(async (job) => {
    await runScheduledCronTask(job);
  });

  if (!notificationWorker || !emailWorker) {
    throw new Error('Worker failed to start queue consumers');
  }

  observeWorker(
    NOTIFICATION_QUEUE_NAME,
    notificationWorker as WorkerInstance<unknown>
  );
  observeWorker(EMAIL_QUEUE_NAME, emailWorker as WorkerInstance<unknown>);
};

run().catch((error) => {
  console.error('BullMQ worker startup failed', error);
  process.exitCode = 1;
});
