import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  sendContractCommitteeReminders,
  sendDailySummaryEmailsToOptedInUsers,
} = vi.hoisted(() => ({
  sendContractCommitteeReminders: vi.fn(),
  sendDailySummaryEmailsToOptedInUsers: vi.fn(),
}));

const { runtimeConfig } = vi.hoisted(() => ({
  runtimeConfig: {
    cronEmailAllowlist: new Set<string>(['allowed@example.com']),
  },
}));

vi.mock('../config/runtime', () => ({ runtimeConfig }));
vi.mock('../services/email/scheduled/contract-committee-reminder/contract-committee-reminder.service', () => ({
  sendContractCommitteeReminders,
}));
vi.mock('../services/email/email.service', () => ({
  sendDailySummaryEmailsToOptedInUsers,
}));

import { executeCronJobDirect } from '../services/cron/cron.service';

describe('direct cron execution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runtimeConfig.cronEmailAllowlist = new Set(['allowed@example.com']);
    sendContractCommitteeReminders.mockResolvedValue({});
    sendDailySummaryEmailsToOptedInUsers.mockResolvedValue({});
  });

  it('passes the normalized allow-list to committee reminders', async () => {
    await executeCronJobDirect('contract-committee-reminders');

    expect(sendContractCommitteeReminders).toHaveBeenCalledWith({
      allowedEmails: new Set(['allowed@example.com']),
    });
  });

  it('skips email jobs when the allow-list is empty', async () => {
    runtimeConfig.cronEmailAllowlist = new Set();

    await expect(executeCronJobDirect('daily-summary-email')).resolves.toEqual({
      message:
        'daily-summary-email skipped because CRON_EMAIL_ALLOWLIST is empty',
      skipped: true,
    });
    expect(sendDailySummaryEmailsToOptedInUsers).not.toHaveBeenCalled();
  });

  it('converts direct execution failures to retryable errors', async () => {
    sendContractCommitteeReminders.mockRejectedValue(
      new Error('provider down')
    );

    await expect(
      executeCronJobDirect('contract-committee-reminders')
    ).rejects.toMatchObject({
      message: 'Cron execution failed',
      statusCode: 503,
    });
  });
});
