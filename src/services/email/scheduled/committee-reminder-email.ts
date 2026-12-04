import { formatBangkokDate } from '../../../utils/date';
import {
  EmailKind,
  type BusinessEmailContent,
  type ContractCommitteeReminderEmailInput,
} from '../email.type';
import { escapeHtml, withBusinessEmailClosing } from '../email-layout';
import { sendBusinessEmail } from '../email-shared';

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

export const sendContractCommitteeReminderEmail = async (
  input: ContractCommitteeReminderEmailInput
) => {
  const content = buildContractCommitteeReminderEmail(input);
  await sendBusinessEmail(input.recipientEmail, content, {
    kind: EmailKind.COMMITTEE_REMINDER,
    dedupeKey: `contract-committee-${input.projectTitle}-${input.recipientEmail}-${input.remainingDays}`,
  });
};
