import {
  NotificationChannel,
  NotificationDeliveryStatus,
} from '@prisma/client';
import { EmailKind } from './email-delivery.type';

export { EmailKind };

export type EmailRecipient = {
  email: string;
  fullName: string;
};

export interface BusinessEmailContent {
  subject: string;
  text: string;
  html: string;
}

export interface BusinessEmailOptions {
  userId?: string | null;
  kind: EmailKind;
  dedupeKey?: string | null;
  notificationId?: string | null;
  submissionId?: string | null;
}

export interface EmailDeliveryDraft {
  userId: string;
  notificationId?: string;
  channel: NotificationChannel;
  subject: string;
  body: string;
  htmlBody?: string;
  dedupeKey?: string | null;
  recipientEmail?: string | null;
  submissionId?: string | null;
  notificationDeliveryId?: string | null;
  emailKind?: EmailKind;
}

export interface EmailDeliveryResult {
  status: NotificationDeliveryStatus;
  errorMessage?: string | null;
  sentAt?: Date | null;
  providerMessageId?: string | null;
  notificationDeliveryId?: string | null;
}

export interface NotificationEmailTransport {
  queue(draft: EmailDeliveryDraft): Promise<EmailDeliveryResult>;
}

export type TrackedEmailResult = {
  notificationDeliveryId: string;
  resendEmailId: string | null;
  status: NotificationDeliveryStatus;
  sentAt: Date | null;
};

export interface ContractCommitteeReminderEmailInput {
  recipientEmail: string;
  recipientName?: string | null;
  projectTitle: string;
  inspectionDate: Date;
  remainingDays: number;
}

export interface DailySummaryCounts {
  new_count: number;
  completed_count: number;
  pending_count: number;
  urgent_count: number;
}

export interface DailySummaryEmailContentInput {
  fullName: string;
  audienceText: string;
  counts: DailySummaryCounts;
  reportDate: Date;
  appPublicUrl: string;
}

export interface VendorPoEmailData {
  poNumber: string;
  vendorName?: string | null;
  additionalMessage?: string | null;
}

export interface VendorPoEmailPreview {
  subject: string;
  lockedBody: string;
  vendorFormUrl: string;
  autoNotice: string;
}

export interface VendorRequestEditEmailData {
  poNumber: string;
  vendorName?: string | null;
  additionalMessage?: string | null;
  installmentNo?: number | null;
  reason?: string | null;
}

export interface VendorRequestEditEmailPreview {
  subject: string;
  lockedBody: string;
  vendorFormUrl: string;
  autoNotice: string;
}
