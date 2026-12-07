import { Prisma } from '@prisma/client';
import { prisma } from '../../../../config/prisma';
import { nowUtc } from '../../../../utils/date';
import { EmailKind } from '../../email-delivery.type';
import { rejectCompletedSubmissionForEmailFailure } from '../../../submission/submission-email-failure.service';
import {
  buildContractCommitteeReminderEmail,
  buildDeliveryDedupeKey,
  ReminderRecipient,
} from './contract-committee-reminder.util';
import {
  dispatchReservedDeliveries,
  PendingDelivery,
  reserveScheduledDelivery,
} from '../shared/scheduled-delivery.service';

type ReminderSubmission = {
  id: string;
  project_id: string;
  installment_no: number | null;
  project: { title: string };
};

export const reserveReminderDeliveries = async (input: {
  submission: ReminderSubmission;
  recipients: ReminderRecipient[];
  inspectionDate: Date;
  remainingDays: number;
}) => {
  const { submission, recipients, inspectionDate, remainingDays } = input;
  const pending: PendingDelivery[] = [];

  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    for (const recipient of recipients) {
      const dedupeKey = buildDeliveryDedupeKey({
        submissionId: submission.id,
        projectId: submission.project_id,
        installmentNo: submission.installment_no,
        inspectionDate,
        remainingDays,
        email: recipient.email,
      });
      const content = buildContractCommitteeReminderEmail({
        recipientEmail: recipient.email,
        recipientName: recipient.name,
        projectTitle: submission.project.title,
        inspectionDate,
        remainingDays,
      });
      const draft = {
        userId: recipient.userId,
        recipientEmail: recipient.email,
        dedupeKey,
        emailKind: EmailKind.COMMITTEE_REMINDER,
        subject: content.subject,
        body: content.text,
        htmlBody: content.html,
        submissionId: submission.id,
      };

      const reserved = await reserveScheduledDelivery(tx, draft);
      if (reserved) pending.push({ ...draft, deliveryId: reserved.id });
    }
  });

  return pending;
};

export const dispatchReminderDeliveries = (
  submissionId: string,
  pending: PendingDelivery[]
) =>
  dispatchReservedDeliveries(pending, async (errorMessage) => {
    await rejectCompletedSubmissionForEmailFailure({
      submissionId,
      reason: errorMessage || 'Committee reminder email failed',
      occurredAt: nowUtc(),
    });
  });
