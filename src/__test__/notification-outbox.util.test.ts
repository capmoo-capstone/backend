import { describe, expect, it } from 'vitest';
import {
  buildClaimableOutboxWhere,
  STALE_PROCESSING_MS,
  staleProcessingCutoff,
} from '../services/notification/notification-outbox.util';

describe('notification outbox util', () => {
  it('reclaims PROCESSING rows older than the stale threshold', () => {
    const now = new Date('2026-12-07T00:10:00.000Z');
    const cutoff = staleProcessingCutoff(now);
    expect(now.getTime() - cutoff.getTime()).toBe(STALE_PROCESSING_MS);

    const where = buildClaimableOutboxWhere(now);
    expect(where.OR).toContainEqual({
      status: 'PROCESSING',
      last_attempted_at: { lt: cutoff },
    });
    expect(where.OR).toContainEqual({
      status: { in: ['PENDING', 'FAILED'] },
    });
  });
});
