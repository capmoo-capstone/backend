import { beforeEach, describe, expect, it, vi } from 'vitest';

const { runWithCronLock, triggerScheduledCronTask } = vi.hoisted(() => ({
  runWithCronLock: vi.fn(),
  triggerScheduledCronTask: vi.fn(),
}));

vi.mock('../services/cron/cron-lock.service', () => ({ runWithCronLock }));
vi.mock('../services/cron/cron-task.service', () => ({
  triggerScheduledCronTask,
}));

import {
  sendContractCommitteeReminderEmail,
  sendDailySummaryEmail,
} from '../services/cron/cron.controller';

const response = () => {
  const json = vi.fn();
  return { json, status: vi.fn().mockReturnValue({ json }) };
};

beforeEach(() => {
  vi.clearAllMocks();
  runWithCronLock.mockImplementation(async (_job, task) => ({
    acquired: true,
    value: await task(),
  }));
  triggerScheduledCronTask.mockImplementation(async ({ kind }) => ({
    message: `${kind} job enqueued`,
    queued: true,
    skipped: false,
  }));
});

describe('cron controller', () => {
  it('reports an active lock as a successful skip', async () => {
    runWithCronLock.mockResolvedValue({ acquired: false });
    const res = response();

    await sendDailySummaryEmail({} as any, res as any);

    expect(triggerScheduledCronTask).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      status: 'success',
      message: 'daily-summary-email is already being queued',
      skipped: true,
    });
  });

  it('enqueues the daily summary work', async () => {
    const res = response();
    await sendDailySummaryEmail({} as any, res as any);

    expect(triggerScheduledCronTask).toHaveBeenCalledWith({
      kind: 'daily-summary-email',
    });
    expect(res.json).toHaveBeenCalledWith({
      status: 'success',
      message: 'daily-summary-email job enqueued',
      queued: true,
      skipped: false,
    });
  });

  it('enqueues the committee reminder work', async () => {
    const res = response();
    await sendContractCommitteeReminderEmail({} as any, res as any);

    expect(triggerScheduledCronTask).toHaveBeenCalledWith({
      kind: 'contract-committee-reminders',
    });
  });
});
