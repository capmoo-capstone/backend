import { EmailKind } from './email-delivery.type';
import {
  BusinessEmailContent,
  escapeHtml,
  withBusinessEmailClosing,
} from './email-layout';
import {
  type EmailRecipient,
  getAppPublicUrl,
  sendBusinessEmail,
} from './email-shared';

const formatPersonGreeting = (fullName: string) => `สวัสดีคุณ ${fullName},`;

const buildRegistrationPendingEmailContent = (
  recipient: EmailRecipient
): BusinessEmailContent =>
  withBusinessEmailClosing({
    subject: 'แจ้งสถานะการลงทะเบียน - อยู่ระหว่างรอการอนุมัติ',
    text: [
      formatPersonGreeting(recipient.fullName),
      '',
      'ขอบคุณสำหรับการลงทะเบียน ระบบได้รับข้อมูลของคุณเรียบร้อยแล้ว',
      '',
      'ขณะนี้อยู่ระหว่างการตรวจสอบโดยผู้ดูแลระบบ (Admin) เมื่อบัญชีของคุณได้รับการอนุมัติเรียบร้อยแล้ว ระบบจะส่งอีเมลแจ้งให้ทราบอีกครั้ง',
    ].join('\n'),
    html: [
      `<p>สวัสดีคุณ ${escapeHtml(recipient.fullName)},</p>`,
      '<p>ขอบคุณสำหรับการลงทะเบียน ระบบได้รับข้อมูลของคุณเรียบร้อยแล้ว</p>',
      '<p>ขณะนี้อยู่ระหว่างการตรวจสอบโดยผู้ดูแลระบบ (Admin) เมื่อบัญชีของคุณได้รับการอนุมัติเรียบร้อยแล้ว ระบบจะส่งอีเมลแจ้งให้ทราบอีกครั้ง</p>',
    ].join('\n'),
  });

const buildRegistrationApprovedEmailContent = (
  recipient: EmailRecipient
): BusinessEmailContent => {
  const loginUrl = `${getAppPublicUrl()}/login`;

  return withBusinessEmailClosing({
    subject: 'บัญชีของคุณได้รับการอนุมัติแล้ว - เข้าสู่ระบบได้ทันที',
    text: [
      formatPersonGreeting(recipient.fullName),
      '',
      'ยินดีด้วย! บัญชีของคุณได้รับการอนุมัติจากผู้ดูแลระบบเรียบร้อยแล้ว',
      '',
      'คุณสามารถเข้าสู่ระบบเพื่อเริ่มใช้งานได้ผ่านลิงก์ด้านล่างนี้:',
      loginUrl,
    ].join('\n'),
    html: [
      `<p>สวัสดีคุณ ${escapeHtml(recipient.fullName)},</p>`,
      '<p>ยินดีด้วย! บัญชีของคุณได้รับการอนุมัติจากผู้ดูแลระบบเรียบร้อยแล้ว</p>',
      `<p>คุณสามารถเข้าสู่ระบบเพื่อเริ่มใช้งานได้ผ่านลิงก์ด้านล่างนี้:<br /><a href="${escapeHtml(loginUrl)}">${escapeHtml(loginUrl)}</a></p>`,
    ].join('\n'),
  });
};

export const sendHelloTestEmail = async (to?: string | null) => {
  const recipient = to?.trim() || '';
  await sendBusinessEmail(
    recipient,
    {
      subject: 'NexusProcure test email',
      text: 'hello test email',
    },
    { kind: EmailKind.TEST }
  );
};

export const sendRegistrationPendingEmail = async (
  recipient: EmailRecipient
) => {
  await sendBusinessEmail(
    recipient.email,
    buildRegistrationPendingEmailContent(recipient),
    { kind: EmailKind.REGISTRATION_PENDING }
  );
};

export const sendRegistrationApprovedEmail = async (
  recipient: EmailRecipient
) => {
  await sendBusinessEmail(
    recipient.email,
    buildRegistrationApprovedEmailContent(recipient),
    { kind: EmailKind.REGISTRATION_APPROVED }
  );
};
