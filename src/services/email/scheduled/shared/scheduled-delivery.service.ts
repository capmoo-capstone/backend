import {
  NotificationChannel,
  NotificationDeliveryStatus,
  Prisma,
} from '@prisma/client';
import { EmailKind } from '../../email-delivery.type';
import { notificationEmailTransport } from '../../email.service';
import { isUniqueConstraintError } from './scheduled-sender.util';

type DeliveryDb = Pick<Prisma.TransactionClient, 'notificationDelivery'>;

export type DeliveryDraft = {
  userId: string;
  recipientEmail: string;
  dedupeKey: string;
  emailKind: EmailKind;
  subject: string;
  body: string;
  htmlBody: string;
  submissionId?: string;
};

export type PendingDelivery = DeliveryDraft & { deliveryId: string };

const RETRYABLE_STATUSES: NotificationDeliveryStatus[] = [
  NotificationDeliveryStatus.PENDING,
  NotificationDeliveryStatus.FAILED,
];

/**
 * Reserves a PENDING delivery row so concurrent runs cannot double-send.
 * Returns null when the delivery already exists. With `retryable`, an
 * existing PENDING/FAILED row is returned so it can be sent again.
 */
export const reserveScheduledDelivery = async (
  db: DeliveryDb,
  draft: DeliveryDraft,
  options?: { retryable?: boolean }
): Promise<{ id: string } | null> => {
  const existing = await db.notificationDelivery.findFirst({
    where: {
      user_id: draft.userId,
      channel: NotificationChannel.EMAIL_IMMEDIATE,
      dedupe_key: draft.dedupeKey,
    },
    select: { id: true, status: true },
  });

  if (existing) {
    return options?.retryable && RETRYABLE_STATUSES.includes(existing.status)
      ? { id: existing.id }
      : null;
  }

  try {
    return await db.notificationDelivery.create({
      data: {
        user_id: draft.userId,
        recipient_email: draft.recipientEmail,
        channel: NotificationChannel.EMAIL_IMMEDIATE,
        email_type: draft.emailKind,
        subject: draft.subject,
        body: draft.body,
        dedupe_key: draft.dedupeKey,
        status: NotificationDeliveryStatus.PENDING,
      },
      select: { id: true },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    return null;
  }
};

export const dispatchReservedDeliveries = async (
  deliveries: PendingDelivery[],
  onFailure?: (
    errorMessage: string | null,
    delivery: PendingDelivery
  ) => Promise<void>
) => {
  let count = 0;

  for (const delivery of deliveries) {
    const result = await notificationEmailTransport.queue({
      userId: delivery.userId,
      channel: NotificationChannel.EMAIL_IMMEDIATE,
      subject: delivery.subject,
      body: delivery.body,
      htmlBody: delivery.htmlBody,
      recipientEmail: delivery.recipientEmail,
      submissionId: delivery.submissionId,
      notificationDeliveryId: delivery.deliveryId,
      dedupeKey: delivery.dedupeKey,
      emailKind: delivery.emailKind,
    });

    if (
      result.status === NotificationDeliveryStatus.FAILED ||
      result.status === NotificationDeliveryStatus.SKIPPED
    ) {
      if (onFailure) {
        await onFailure(result.errorMessage ?? null, delivery);
      } else {
        console.error('Scheduled email delivery failed', {
          kind: delivery.emailKind,
          deliveryId: delivery.deliveryId,
          error: result.errorMessage,
        });
      }
    }

    count += 1;
  }

  return count;
};
