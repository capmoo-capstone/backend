import { beforeEach, describe, expect, it, vi } from 'vitest';

const { triggerCron } = vi.hoisted(() => ({ triggerCron: vi.fn() }));

vi.mock('../services/cron/cron-scheduler', () => ({ triggerCron }));

import {
  triggerContractCommitteeReminderCron,
  triggerDailySummaryCron,
} from '../services/cron/cron.controller';

const response = () => {
  const json = vi.fn();
  return { json, status: vi.fn().mockReturnValue({ json }) };
};

beforeEach(() => {
  vi.clearAllMocks();
  triggerCron.mockImplementation(async (kind: string) => ({
    message: `${kind} job enqueued`,
    queued: true,
    skipped: false,
  }));
});

describe('cron controller', () => {
  it('reports an already queued job as a successful skip', async () => {
    triggerCron.mockResolvedValue({
      message: 'daily-summary-email already queued for this schedule window',
      queued: false,
      skipped: true,
    });
    const res = response();

    await triggerDailySummaryCron({} as any, res as any);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      status: 'success',
      message: 'daily-summary-email already queued for this schedule window',
      queued: false,
      skipped: true,
    });
  });

  it('enqueues the daily summary work', async () => {
    const res = response();
    await triggerDailySummaryCron({} as any, res as any);

    expect(triggerCron).toHaveBeenCalledWith('daily-summary-email');
    expect(res.json).toHaveBeenCalledWith({
      status: 'success',
      message: 'daily-summary-email job enqueued',
      queued: true,
      skipped: false,
    });
  });

  it('enqueues the committee reminder work', async () => {
    const res = response();
    await triggerContractCommitteeReminderCron({} as any, res as any);

    expect(triggerCron).toHaveBeenCalledWith('contract-committee-reminders');
  });

  it('reports direct-mode results with the direct flag', async () => {
    triggerCron.mockResolvedValue({
      message: 'daily-summary-email completed',
      skipped: false,
      direct: true,
    });
    const res = response();

    await triggerDailySummaryCron({} as any, res as any);

    expect(res.json).toHaveBeenCalledWith({
      status: 'success',
      message: 'daily-summary-email completed',
      direct: true,
      skipped: false,
    });
  });
});
