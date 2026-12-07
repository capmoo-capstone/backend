import { describe, expect, it } from 'vitest';
import {
  getScheduleWindow,
  scheduledEmailJobId,
} from '../services/queue/email.queue';

describe('scheduled email queue', () => {
  it('uses one deterministic ID for a job kind in one UTC date window', () => {
    const window = getScheduleWindow(new Date('2026-09-03T03:00:00.000Z'));
    expect(scheduledEmailJobId({ kind: 'daily-summary-email' }, window)).toBe(
      'scheduled-daily-summary-email-2026-09-03'
    );
  });
});

describe('scheduled job options', () => {
  it('retains completed jobs for a day so jobId dedupe survives busy queues', async () => {
    const { scheduledJobOptions } =
      await import('../services/queue/queue-factory.util');
    expect(scheduledJobOptions('id').removeOnComplete).toEqual({
      age: 86400,
      count: 1000,
    });
  });
});
