import { UserRole } from '@prisma/client';
import { OPS_DEPT_ID } from '../../../../utils/constant';
import { AuthPayload, AuthRoleDetail } from '../../../auth/auth.type';
import { OwnProjectRole } from '../../../project/project-query-own.helper';
import {
  BusinessEmailContent,
  escapeHtml,
  withBusinessEmailClosing,
} from '../../email-layout';
import type { EmailRecipient } from '../../email-shared';
import type {
  DailySummaryCounts,
  DailySummaryEmailContentInput,
} from '../../email.type';

export type { DailySummaryCounts, DailySummaryEmailContentInput };

export type DailySummaryRecipient = EmailRecipient & {
  id: string;
  role: ReturnType<typeof resolveDailySummaryRole>;
  audienceText: string;
  auth: AuthPayload;
};

const DAILY_SUMMARY_ROLE_PRIORITY = [
  UserRole.HEAD_OF_UNIT,
  UserRole.DOCUMENT_STAFF,
  UserRole.FINANCE_STAFF,
  UserRole.GENERAL_STAFF,
] as const satisfies OwnProjectRole[];

const thaiBuddhistDateFormatter = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const unique = <T>(values: T[]) => Array.from(new Set(values));

export const formatThaiBuddhistDate = (date: Date) =>
  thaiBuddhistDateFormatter.format(date);

export const resolveDailySummaryRole = (
  user: Pick<AuthPayload, 'roles'>
): OwnProjectRole | null => {
  for (const role of DAILY_SUMMARY_ROLE_PRIORITY) {
    if (user.roles.some((entry) => entry.role === role)) {
      return role;
    }
  }

  return null;
};

export const buildDailySummaryAudienceText = (input: {
  role: UserRole;
  unitNames?: string[];
}) => {
  if (
    input.role === UserRole.HEAD_OF_DEPARTMENT ||
    input.role === UserRole.DOCUMENT_STAFF
  ) {
    return 'สถานะโครงการทั้งหมด';
  }

  if (input.role === UserRole.HEAD_OF_UNIT) {
    const unitNames = unique(
      (input.unitNames ?? []).map((name) => name.trim()).filter(Boolean)
    );
    const unitLabel = unitNames.join(', ');

    if (!unitLabel) {
      return 'สถานะโครงการของกลุ่มงาน';
    }

    return unitLabel.startsWith('กลุ่มงาน')
      ? `สถานะโครงการของ${unitLabel}`
      : `สถานะโครงการของกลุ่มงาน${unitLabel}`;
  }

  return 'สถานะโครงการที่ท่านรับผิดชอบ';
};

export const buildDailySummaryEmailContent = (
  input: DailySummaryEmailContentInput
): BusinessEmailContent => {
  const thaiDate = formatThaiBuddhistDate(input.reportDate);
  const subject = `สรุปงานในระบบ NexusProcure ประจำวันที่ ${thaiDate}`;
  const text = [
    `เรียน คุณ${input.fullName}`,
    '',
    `ระบบ NexusProcure ขอส่งรายงานสรุป${input.audienceText} ประจำวันที่ ${thaiDate} ณ เวลา 10:00 น. มีรายละเอียดดังนี้`,
    '',
    `- งานที่เพิ่มใหม่ทั้งสิ้น ${input.counts.new_count} โครงการ`,
    `- งานที่แล้วเสร็จทั้งสิ้น ${input.counts.completed_count} โครงการ`,
    `- งานคงค้างทั้งสิ้น ${input.counts.pending_count} โครงการ`,
    `- งานเร่งด่วนทั้งสิ้น ${input.counts.urgent_count} โครงการ`,
    '',
    `ท่านสามารถเข้าสู่ระบบเพื่อดูรายละเอียดโครงการทั้งหมดได้ที่ ${input.appPublicUrl}`,
  ].join('\n');
  const html = [
    `<p>เรียน คุณ<strong>${escapeHtml(input.fullName)}</strong></p>`,
    `<p>ระบบ NexusProcure ขอส่งรายงานสรุป${escapeHtml(input.audienceText)} ประจำวันที่ <strong>${escapeHtml(thaiDate)}</strong> ณ เวลา 10:00 น. มีรายละเอียดดังนี้</p>`,
    '<ul>',
    `  <li>งานที่เพิ่มใหม่ทั้งสิ้น <strong>${input.counts.new_count}</strong> โครงการ</li>`,
    `  <li>งานที่แล้วเสร็จทั้งสิ้น <strong>${input.counts.completed_count}</strong> โครงการ</li>`,
    `  <li>งานคงค้างทั้งสิ้น <strong>${input.counts.pending_count}</strong> โครงการ</li>`,
    `  <li>งานเร่งด่วนทั้งสิ้น <strong>${input.counts.urgent_count}</strong> โครงการ</li>`,
    '</ul>',
    `<p>ท่านสามารถเข้าสู่ระบบเพื่อดูรายละเอียดโครงการทั้งหมดได้ที่ <a href="${escapeHtml(input.appPublicUrl)}">${escapeHtml(input.appPublicUrl)}</a></p>`,
  ].join('\n');

  return withBusinessEmailClosing({
    subject,
    text,
    html,
  });
};

export const mapAuthRoles = (
  roles: Array<{
    role: AuthRoleDetail['role'];
    department: { id: string; name: string };
    unit: { id: string; name: string } | null;
  }>
): AuthRoleDetail[] =>
  roles.map((role) => ({
    role: role.role,
    dept_id: role.department.id,
    dept_name: role.department.name,
    unit_id: role.unit?.id || null,
    unit_name: role.unit?.name || null,
  }));

export const resolveDailySummaryRecipient = (user: {
  id: string;
  username: string;
  full_name: string;
  email: string | null;
  roles: Array<{
    role: AuthRoleDetail['role'];
    department: { id: string; name: string };
    unit: { id: string; name: string } | null;
  }>;
}): DailySummaryRecipient | null => {
  if (!user.email?.trim()) return null;

  const auth: AuthPayload = {
    token: '',
    id: user.id,
    username: user.username,
    full_name: user.full_name,
    email: user.email,
    roles: mapAuthRoles(user.roles),
    is_delegated: false,
    delegated_by: [],
  };
  const role = resolveDailySummaryRole({
    roles: auth.roles.filter((entry) => entry.dept_id === OPS_DEPT_ID),
  });

  return {
    id: user.id,
    email: user.email,
    fullName: user.full_name,
    role,
    audienceText: role
      ? buildDailySummaryAudienceText({
          role,
          unitNames: auth.roles
            .filter(
              (entry) => entry.role === role && entry.dept_id === OPS_DEPT_ID
            )
            .map((entry) => entry.unit_name ?? '')
            .filter(Boolean),
        })
      : 'สถานะโครงการที่ท่านสามารถเข้าถึงได้',
    auth,
  };
};
