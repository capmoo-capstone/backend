import { randomUUID } from 'crypto';
import { NotificationOutboxStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { nowUtc } from '../../utils/date';
import type {
  NotificationListItemResponse,
  PersistedNotificationResult,
} from './notification.type';
import { mapNotificationRecord } from './notification-mapper';
import {
  buildClaimableOutboxWhere,
  toErrorMessage,
  toNotificationPayloadJson,
} from './notification-outbox.util';
import { publishNotificationRealtimeEvent } from './realtime/sse.service';

type NotificationRealtimeEventType =
  | 'notification.created'
  | 'notification.updated';

type PrismaClientLike = typeof prisma;

export const queueNotificationOutboxEvent = async (
  db: Pick<Prisma.TransactionClient, 'notificationOutbox'>,
  item: PersistedNotificationResult
) => {
  const eventType: NotificationRealtimeEventType =
    item.action === 'created' ? 'notification.created' : 'notification.updated';

  const now = nowUtc();
  await db.notificationOutbox.create({
    data: {
      id: randomUUID(),
      notification_id: item.notification.id,
      user_id: item.userId,
      event_type: eventType,
      payload: toNotificationPayloadJson(
        mapNotificationRecord(item.notification)
      ),
      unread_count: item.unreadCount,
      created_at: now,
      updated_at: now,
    },
  });
};

const loadNotificationOutboxRows = async (
  db: Pick<PrismaClientLike, 'notificationOutbox'>,
  options?: {
    notificationIds?: string[];
    limit?: number;
  }
) => {
  const limit = options?.limit ?? 100;
  const rows = await db.notificationOutbox.findMany({
    where: {
      ...buildClaimableOutboxWhere(nowUtc()),
      ...(options?.notificationIds?.length
        ? {
            notification_id: {
              in: options.notificationIds,
            },
          }
        : {}),
    },
    select: {
      id: true,
      notification_id: true,
      user_id: true,
      event_type: true,
      payload: true,
      unread_count: true,
    },
    orderBy: {
      created_at: 'asc',
    },
    take: limit,
  });

  return rows.map((row) => ({
    ...row,
    event_type: row.event_type as NotificationRealtimeEventType,
    payload: row.payload as unknown as NotificationListItemResponse,
  }));
};

const claimNotificationOutboxRow = async (
  db: Pick<PrismaClientLike, 'notificationOutbox'>,
  id: string
) => {
  const now = nowUtc();
  const claimed = await db.notificationOutbox.updateMany({
    where: {
      id,
      ...buildClaimableOutboxWhere(now),
    },
    data: {
      status: NotificationOutboxStatus.PROCESSING,
      attempts: {
        increment: 1,
      },
      last_attempted_at: now,
      updated_at: now,
    },
  });

  return claimed.count > 0;
};

const markNotificationOutboxPublished = async (
  db: Pick<PrismaClientLike, 'notificationOutbox'>,
  id: string
) => {
  await db.notificationOutbox.update({
    where: { id },
    data: {
      status: NotificationOutboxStatus.PUBLISHED,
      published_at: nowUtc(),
      error_message: null,
    },
  });
};

const markNotificationOutboxFailed = async (
  db: Pick<PrismaClientLike, 'notificationOutbox'>,
  id: string,
  errorMessage: string
) => {
  await db.notificationOutbox.update({
    where: { id },
    data: {
      status: NotificationOutboxStatus.FAILED,
      error_message: errorMessage,
    },
  });
};

const publishOutboxRow = async (
  row: Awaited<ReturnType<typeof loadNotificationOutboxRows>>[number]
) => {
  const claimed = await claimNotificationOutboxRow(prisma, row.id);
  if (!claimed) {
    return;
  }

  try {
    await publishNotificationRealtimeEvent(row.user_id, {
      type: row.event_type,
      notification: row.payload,
      unread_count: row.unread_count,
    });
    await markNotificationOutboxPublished(prisma, row.id);
  } catch (error) {
    await markNotificationOutboxFailed(prisma, row.id, toErrorMessage(error));
  }
};

export const publishPersistedNotifications = async (
  persistedNotifications: PersistedNotificationResult[]
) => {
  if (persistedNotifications.length === 0) {
    return;
  }

  await publishPendingNotificationOutbox({
    notificationIds: persistedNotifications.map((item) => item.notification.id),
  });
};

export const publishPendingNotificationOutbox = async (options?: {
  notificationIds?: string[];
  limit?: number;
}) => {
  const rows = await loadNotificationOutboxRows(prisma, options);

  for (const row of rows) {
    await publishOutboxRow(row);
  }
};
