import {
  NotificationChannel,
  NotificationDeliveryStatus,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import {
  EmailKind,
  type BusinessEmailOptions,
  type EmailDeliveryDraft,
  type EmailDeliveryResult,
  type EmailRecipient,
  type NotificationEmailTransport,
} from './email.type';
import {
  EmailDeliverySendError,
  sendTrackedEmail,
} from './email-transport.service';

export type {
  BusinessEmailOptions,
  EmailDeliveryDraft,
  EmailDeliveryResult,
  EmailRecipient,
  NotificationEmailTransport,
};

const normalizeUrl = (value: string) => value.replace(/\/+$/, '');

export const getAppPublicUrl = () => {
  const appPublicUrl = process.env.APP_PUBLIC_URL?.trim() || '';
  if (!appPublicUrl) {
    throw new Error('APP_PUBLIC_URL is not configured');
  }
  return normalizeUrl(appPublicUrl);
};

export const sendBusinessEmail = async (
  recipientEmail: string,
  content: { subject: string; text: string; html?: string },
  options?: BusinessEmailOptions
): Promise<{
  providerMessageId: string | null;
  notificationDeliveryId: string | null;
}> => {
  const recipient = recipientEmail?.trim() || '';
  const userId = options?.userId ?? null;

  if (options?.dedupeKey) {
    const existing = await prisma.notificationDelivery.findFirst({
      where: {
        ...(userId ? { user_id: userId } : {}),
        recipient_email: recipient,
        channel: NotificationChannel.EMAIL_IMMEDIATE,
        dedupe_key: options.dedupeKey,
      },
      select: { id: true, provider_message_id: true },
    });

    if (existing) {
      return {
        providerMessageId: existing.provider_message_id,
        notificationDeliveryId: existing.id,
      };
    }
  }

  const result = await sendTrackedEmail({
    kind: options?.kind ?? EmailKind.NOTIFICATION,
    recipient,
    subject: content.subject,
    text: content.text,
    html: content.html,
    submissionId: options?.submissionId,
    notificationId: options?.notificationId,
    userId,
    dedupeKey: options?.dedupeKey,
  });

  return {
    providerMessageId: result.resendEmailId,
    notificationDeliveryId: result.notificationDeliveryId,
  };
};

class ResendNotificationEmailTransport implements NotificationEmailTransport {
  async queue(draft: EmailDeliveryDraft): Promise<EmailDeliveryResult> {
    const recipient = draft.recipientEmail?.trim() || '';

    try {
      const result = await sendTrackedEmail({
        kind: draft.emailKind ?? EmailKind.NOTIFICATION,
        recipient,
        subject: draft.subject,
        text: draft.body,
        html: draft.htmlBody,
        submissionId: draft.submissionId,
        notificationDeliveryId: draft.notificationDeliveryId,
        userId: draft.userId,
        dedupeKey: draft.dedupeKey,
        channel: draft.channel,
      });

      return {
        status: result.status,
        sentAt: result.sentAt,
        errorMessage: null,
        providerMessageId: result.resendEmailId,
        notificationDeliveryId: result.notificationDeliveryId,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown email failure';
      const skipped =
        error instanceof EmailDeliverySendError &&
        error.status === NotificationDeliveryStatus.SKIPPED;

      return {
        status: skipped
          ? NotificationDeliveryStatus.SKIPPED
          : NotificationDeliveryStatus.FAILED,
        errorMessage: message,
        notificationDeliveryId:
          error instanceof EmailDeliverySendError
            ? error.notificationDeliveryId
            : null,
      };
    }
  }
}

export const notificationEmailTransport: NotificationEmailTransport =
  new ResendNotificationEmailTransport();
