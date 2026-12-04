import { describe, expect, it, vi } from 'vitest';

const registerNotificationQueueSchedules = vi.fn();
const enqueueNotificationOutboxFlush = vi.fn();
const enqueueNotificationCleanup = vi.fn();
const startNotificationWorker = vi.fn();
const startScheduledCronTaskWorker = vi.fn();
const assertRedisConfigured = vi.fn();

vi.mock('../services/queue/notification-queue.handler', () => ({
  processNotificationQueueJob: vi.fn(),
}));

vi.mock('../services/queue/notification-queue.service', () => ({
  NOTIFICATION_QUEUE_NAME: 'notifications',
  registerNotificationQueueSchedules,
  enqueueNotificationOutboxFlush,
  enqueueNotificationCleanup,
  startNotificationWorker,
}));

vi.mock('../services/cron/cron-task.service', () => ({
  runScheduledCronTask: vi.fn(),
}));

vi.mock('../services/queue/cron-queue.service', () => ({
  SCHEDULED_CRON_QUEUE_NAME: 'system-scheduled-cron',
  startScheduledCronTaskWorker,
}));

vi.mock('../services/queue/bullmq-runtime.service', () => ({
  assertRedisConfigured,
}));

describe('worker', () => {
  it('registers notification schedules, primes jobs, and starts both queue consumers', async () => {
    const worker = {
      on: vi.fn().mockReturnThis(),
    };

    registerNotificationQueueSchedules.mockResolvedValue([
      'outbox-flush',
      'cleanup',
    ]);
    enqueueNotificationOutboxFlush.mockResolvedValue(undefined);
    enqueueNotificationCleanup.mockResolvedValue(undefined);
    startNotificationWorker.mockReturnValue(worker);
    startScheduledCronTaskWorker.mockReturnValue(worker);

    await import('./worker');

    expect(assertRedisConfigured).toHaveBeenCalledWith('worker');
    expect(registerNotificationQueueSchedules).toHaveBeenCalledOnce();
    expect(enqueueNotificationOutboxFlush).toHaveBeenCalledOnce();
    expect(enqueueNotificationCleanup).toHaveBeenCalledOnce();
    expect(startNotificationWorker).toHaveBeenCalledOnce();
    expect(startScheduledCronTaskWorker).toHaveBeenCalledOnce();
  });
});
