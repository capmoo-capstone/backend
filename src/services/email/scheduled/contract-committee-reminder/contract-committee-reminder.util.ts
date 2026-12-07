import {
  type BusinessEmailContent,
  type ContractCommitteeReminderEmailInput,
} from '../../email.type';
import { escapeHtml, withBusinessEmailClosing } from '../../email-layout';
import {
  wholeDayDiff,
  formatBangkokDate,
  parseBangkokDateTime,
} from '../../../../utils/date';
import { normalizeEmail, filterAllowed } from '../shared/scheduled-sender.util';

const CONTRACT_COMMITTEE_EMAIL_KEY = 'contract_committee_email';
const CONTRACT_ENABLE_NOTIFICATION_KEY = 'contract_enable_notification';
const CONTRACT_INSPECTION_DATE_KEY = 'contract_inspection_date';
const CONTRACT_NOTIFICATION_DAYS_KEY = 'contract_notification_days';
const SUPPORTED_LEAD_TIMES = new Set([3, 5, 7, 15]);

type SubmissionMetaItem = {
  field_key?: unknown;
  value?: unknown;
};

export type ReminderRecipient = {
  email: string;
  name?: string | null;
  userId: string;
};

const isMetaItem = (value: unknown): value is SubmissionMetaItem =>
  Boolean(value) && typeof value === 'object';

export const getMetaValue = (metaData: unknown[], fieldKey: string) => {
  for (const item of metaData) {
    if (!isMetaItem(item)) {
      continue;
    }

    if (item.field_key === fieldKey) {
      return item.value;
    }
  }

  return undefined;
};

export const parseBooleanValue = (value: unknown) => {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') {
      return true;
    }
    if (normalized === 'false') {
      return false;
    }
  }

  return false;
};

const parseJsonArray = (value: unknown): unknown[] => {
  if (Array.isArray(value)) {
    return value;
  }

  if (typeof value !== 'string') {
    return [];
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return [];
  }

  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const parseNumberArray = (value: unknown) =>
  Array.from(
    new Set(
      parseJsonArray(value)
        .map((item) =>
          typeof item === 'number'
            ? item
            : typeof item === 'string'
              ? Number(item)
              : Number.NaN
        )
        .filter(
          (item): item is number =>
            Number.isInteger(item) && SUPPORTED_LEAD_TIMES.has(item)
        )
    )
  );

export const parseEmailArray = (value: unknown) =>
  Array.from(
    new Set(
      parseJsonArray(value)
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );

export const parseInspectionDate = (value: unknown) => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }

  try {
    return parseBangkokDateTime(value);
  } catch {
    return null;
  }
};

export const buildReminderRecipients = (input: {
  committeeEmails: string[];
  assignees: Array<{ id: string; email: string | null; full_name: string }>;
  fallbackUserId: string;
}) => {
  const recipients = new Map<string, ReminderRecipient>();

  for (const assignee of input.assignees) {
    if (!assignee.email) {
      continue;
    }

    recipients.set(normalizeEmail(assignee.email), {
      email: assignee.email,
      name: assignee.full_name,
      userId: assignee.id,
    });
  }

  for (const committeeEmail of input.committeeEmails) {
    const key = normalizeEmail(committeeEmail);
    if (recipients.has(key)) {
      continue;
    }

    recipients.set(key, {
      email: committeeEmail,
      name: 'กรรมการตรวจรับ',
      userId: input.fallbackUserId,
    });
  }

  return Array.from(recipients.values());
};

export const buildDeliveryDedupeKey = (input: {
  submissionId: string;
  projectId: string;
  installmentNo: number | null;
  inspectionDate: Date;
  remainingDays: number;
  email: string;
}) =>
  [
    'contract-committee-reminder',
    input.submissionId,
    input.projectId,
    input.installmentNo ?? 'none',
    `${input.remainingDays}d`,
    formatBangkokDate(input.inspectionDate),
    normalizeEmail(input.email),
  ].join(':');

export const buildSubmissionGroupKey = (input: {
  projectId: string;
  installmentNo: number | null;
}) => `${input.projectId}:${input.installmentNo ?? 'none'}`;

type SubmissionForReminder = {
  id: string;
  project_id: string;
  installment_no: number | null;
  meta_data: unknown;
  project: {
    title: string;
    created_by: string;
    assignee_contract: Array<{
      id: string;
      email: string | null;
      full_name: string;
    }>;
  };
};

// Input must be ordered newest-first per (project, installment).
export const pickLatestPerInstallment = <
  T extends { project_id: string; installment_no: number | null },
>(
  submissions: T[]
) => {
  const latest = new Map<string, T>();
  for (const submission of submissions) {
    const key = buildSubmissionGroupKey({
      projectId: submission.project_id,
      installmentNo: submission.installment_no,
    });
    if (!latest.has(key)) {
      latest.set(key, submission);
    }
  }
  return Array.from(latest.values());
};

// Returns null when the submission should not trigger a reminder today.
export const evaluateReminder = (
  submission: SubmissionForReminder,
  now: Date,
  allowedEmails?: ReadonlySet<string>
) => {
  const metaData = Array.isArray(submission.meta_data)
    ? submission.meta_data
    : [];

  if (
    !parseBooleanValue(getMetaValue(metaData, CONTRACT_ENABLE_NOTIFICATION_KEY))
  ) {
    return null;
  }

  const inspectionDate = parseInspectionDate(
    getMetaValue(metaData, CONTRACT_INSPECTION_DATE_KEY)
  );
  if (!inspectionDate) return null;

  const notificationDays = parseNumberArray(
    getMetaValue(metaData, CONTRACT_NOTIFICATION_DAYS_KEY)
  );
  if (notificationDays.length === 0) return null;

  const committeeEmails = parseEmailArray(
    getMetaValue(metaData, CONTRACT_COMMITTEE_EMAIL_KEY)
  );
  if (committeeEmails.length === 0) return null;

  const remainingDays = wholeDayDiff(inspectionDate, now);
  if (!notificationDays.includes(remainingDays)) return null;

  const recipients = filterAllowed(
    buildReminderRecipients({
      committeeEmails,
      assignees: submission.project.assignee_contract,
      fallbackUserId: submission.project.created_by,
    }),
    allowedEmails
  );
  if (recipients.length === 0) return null;

  return { inspectionDate, remainingDays, recipients };
};

export type { ContractCommitteeReminderEmailInput };

export const buildContractCommitteeReminderEmail = (
  input: ContractCommitteeReminderEmailInput
): BusinessEmailContent => {
  const subject = `แจ้งเตือนกำหนดตรวจรับอีก ${input.remainingDays} วัน - ${input.projectTitle}`;
  const greeting = input.recipientName?.trim()
    ? `เรียน ${input.recipientName.trim()},`
    : 'เรียน กรรมการตรวจรับ';
  const inspectionDateLabel = formatBangkokDate(input.inspectionDate);

  return withBusinessEmailClosing({
    subject,
    text: [
      greeting,
      '',
      `ขอแจ้งเตือนกำหนดตรวจรับสำหรับโครงการ ${input.projectTitle}`,
      `วันที่ตรวจรับ: ${inspectionDateLabel}`,
      `เหลือเวลาอีก ${input.remainingDays} วัน`,
      '',
      'กรุณาเตรียมการตรวจรับและดำเนินการตามขั้นตอนที่เกี่ยวข้องให้เรียบร้อย',
    ].join('\n'),
    html: [
      `<p>${escapeHtml(greeting)}</p>`,
      `<p>ขอแจ้งเตือนกำหนดตรวจรับสำหรับโครงการ ${escapeHtml(input.projectTitle)}</p>`,
      `<p>วันที่ตรวจรับ: ${escapeHtml(inspectionDateLabel)}<br />เหลือเวลาอีก <strong>${input.remainingDays}</strong> วัน</p>`,
      '<p>กรุณาเตรียมการตรวจรับและดำเนินการตามขั้นตอนที่เกี่ยวข้องให้เรียบร้อย</p>',
    ].join('\n'),
  });
};
