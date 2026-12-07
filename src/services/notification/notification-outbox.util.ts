import { NotificationOutboxStatus, Prisma } from '@prisma/client';
import type { NotificationListItemResponse } from './notification.type';

export const STALE_PROCESSING_MS = 5 * 60_000;

export const claimableOutboxStatuses: NotificationOutboxStatus[] = [
  NotificationOutboxStatus.PENDING,
  NotificationOutboxStatus.FAILED,
];

export const toErrorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'Unknown notification publish failure';

export const toNotificationPayloadJson = (
  value: NotificationListItemResponse
): Prisma.InputJsonValue => value as unknown as Prisma.InputJsonValue;

export const staleProcessingCutoff = (now: Date) =>
  new Date(now.getTime() - STALE_PROCESSING_MS);

// Rows that are pending/failed, or stuck in PROCESSING after a worker crash.
export const buildClaimableOutboxWhere = (
  now: Date
): Prisma.NotificationOutboxWhereInput => ({
  OR: [
    { status: { in: claimableOutboxStatuses } },
    {
      status: NotificationOutboxStatus.PROCESSING,
      last_attempted_at: { lt: staleProcessingCutoff(now) },
    },
  ],
});
