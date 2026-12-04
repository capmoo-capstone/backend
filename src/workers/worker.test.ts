import { describe, expect, it, vi } from 'vitest';

const registerNotificationQueueSchedules = vi.fn();
const enqueueNotificationOutboxFlush = vi.fn();
const enqueueNotificationCleanup = vi.fn();
const startNotificationWorker = vi.fn();
const startEmailWorker = vi.fn();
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

vi.mock('../services/queue/email-queue.service', () => ({
  EMAIL_QUEUE_NAME: 'emails',
  startEmailWorker,
}));

vi.mock('../config/bullmq', () => ({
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
    startEmailWorker.mockReturnValue(worker);

    await import('./worker');

    expect(assertRedisConfigured).toHaveBeenCalledWith('worker');
    expect(registerNotificationQueueSchedules).toHaveBeenCalledOnce();
    expect(enqueueNotificationOutboxFlush).toHaveBeenCalledOnce();
    expect(enqueueNotificationCleanup).toHaveBeenCalledOnce();
    expect(startNotificationWorker).toHaveBeenCalledOnce();
    expect(startEmailWorker).toHaveBeenCalledOnce();
  });
});
