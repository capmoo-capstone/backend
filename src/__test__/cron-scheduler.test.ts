import { beforeEach, describe, expect, it, vi } from 'vitest';

const { runtimeConfig, executeCronJobDirect, enqueueCronJob } =
  vi.hoisted(() => ({
    runtimeConfig: { cronExecutionMode: 'queue' as string },
    executeCronJobDirect: vi.fn(),
    enqueueCronJob: vi.fn(),
  }));

vi.mock('../config/runtime', () => ({ runtimeConfig }));
vi.mock('../services/cron/cron.service', () => ({
  executeCronJobDirect,
  enqueueCronJob,
}));
vi.mock('../services/cron/cron-jobs', () => ({}));

import { triggerCron } from '../services/cron/cron-scheduler';

beforeEach(() => vi.clearAllMocks());

describe('triggerCron', () => {
  it('runs inline in direct mode', async () => {
    runtimeConfig.cronExecutionMode = 'direct';
    executeCronJobDirect.mockResolvedValue({ message: 'ok', skipped: false });

    await expect(triggerCron('daily-summary-email')).resolves.toEqual({
      message: 'ok',
      skipped: false,
      direct: true,
    });
    expect(enqueueCronJob).not.toHaveBeenCalled();
  });

  it('enqueues otherwise', async () => {
    runtimeConfig.cronExecutionMode = 'queue';
    enqueueCronJob.mockResolvedValue({
      message: 'queued',
      queued: true,
      skipped: false,
    });

    await triggerCron('contract-committee-reminders');

    expect(enqueueCronJob).toHaveBeenCalledWith({
      kind: 'contract-committee-reminders',
    });
    expect(executeCronJobDirect).not.toHaveBeenCalled();
  });
});
