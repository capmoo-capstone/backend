import { prisma } from '../../../../config/prisma';
import { EmailKind } from '../../email-delivery.type';
import { getAppPublicUrl } from '../../email-shared';
import {
  dispatchReservedDeliveries,
  PendingDelivery,
  reserveScheduledDelivery,
} from '../shared/scheduled-delivery.service';
import { getDailySummaryCountsForRole } from './daily-summary.repository';
import {
  buildDailySummaryEmailContent,
  DailySummaryCounts,
  DailySummaryRecipient,
} from './daily-summary.util';

export const reserveDailySummaryDelivery = async (input: {
  recipient: DailySummaryRecipient;
  reportDate: Date;
  counts: DailySummaryCounts;
}): Promise<PendingDelivery | null> => {
  const { recipient, reportDate, counts } = input;
  const content = buildDailySummaryEmailContent({
    fullName: recipient.fullName,
    audienceText: recipient.audienceText,
    counts,
    reportDate,
    appPublicUrl: getAppPublicUrl(),
  });

  const dateKey = reportDate.toISOString().slice(0, 10);
  const draft = {
    userId: recipient.id,
    recipientEmail: recipient.email,
    dedupeKey: `daily-summary-${recipient.id}-${dateKey}`,
    emailKind: EmailKind.DAILY_SUMMARY,
    subject: content.subject,
    body: content.text,
    htmlBody: content.html ?? '',
  };

  // retryable: a row left PENDING/FAILED by a crashed run is sent again.
  const reserved = await reserveScheduledDelivery(prisma, draft, {
    retryable: true,
  });
  return reserved ? { ...draft, deliveryId: reserved.id } : null;
};

export const dispatchDailySummaryDelivery = (pending: PendingDelivery) =>
  dispatchReservedDeliveries([pending]);

export const deliverDailySummaryToRecipient = async (
  recipient: DailySummaryRecipient,
  reportDate: Date = new Date()
) => {
  const counts = await getDailySummaryCountsForRole(
    recipient.auth,
    recipient.role,
    reportDate
  );
  const pending = await reserveDailySummaryDelivery({
    recipient,
    reportDate,
    counts,
  });
  if (!pending) return false;

  await dispatchDailySummaryDelivery(pending);
  return true;
};
