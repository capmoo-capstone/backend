import { prisma } from '../../../config/prisma';
import { activeUserWhere } from '../../../utils/active-state';
import { OPS_DEPT_ID } from '../../../utils/constant';
import { AuthPayload, AuthRoleDetail } from '../../auth/auth.type';
import { EmailKind } from '../email-delivery.type';
import {
  type EmailRecipient,
  getAppPublicUrl,
  sendBusinessEmail,
} from '../email-shared';
import {
  buildDailySummaryAudienceText,
  buildDailySummaryEmailContent,
  getDailySummaryCountsForRole,
  resolveDailySummaryRole,
} from './daily-summary-email.service';

type DailySummaryRecipient = EmailRecipient & {
  id: string;
  role: ReturnType<typeof resolveDailySummaryRole>;
  audienceText: string;
  auth: AuthPayload;
};

const isAllowedEmail = (email: string, allowedEmails?: ReadonlySet<string>) =>
  !allowedEmails || allowedEmails.has(email.trim().toLowerCase());

const dedupeRecipientsByEmail = <T extends { email: string }>(
  recipients: T[]
) => {
  const seen = new Set<string>();
  return recipients.filter((recipient) => {
    const key = recipient.email.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const mapAuthRoles = (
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

const resolveDailySummaryRecipient = (user: {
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

export const sendDailySummaryEmail = async (
  recipient: DailySummaryRecipient,
  reportDate: Date = new Date()
) => {
  const counts = await getDailySummaryCountsForRole(
    recipient.auth,
    recipient.role,
    reportDate
  );
  const content = buildDailySummaryEmailContent({
    fullName: recipient.fullName,
    audienceText: recipient.audienceText,
    counts,
    reportDate,
    appPublicUrl: getAppPublicUrl(),
  });

  const dateKey = reportDate.toISOString().slice(0, 10);
  await sendBusinessEmail(recipient.email, content, {
    userId: recipient.id,
    kind: EmailKind.DAILY_SUMMARY,
    dedupeKey: `daily-summary-${recipient.id}-${dateKey}`,
  });
};

export const sendDailySummaryEmailsToOptedInUsers = async (
  reportDate: Date = new Date(),
  allowedEmails?: ReadonlySet<string>
) => {
  const users = await prisma.user.findMany({
    where: {
      ...activeUserWhere(),
      daily_email: true,
      email: { not: null },
    },
    select: {
      id: true,
      username: true,
      email: true,
      full_name: true,
      roles: {
        select: {
          role: true,
          department: { select: { id: true, name: true } },
          unit: { select: { id: true, name: true } },
        },
      },
    },
  });

  const recipients = dedupeRecipientsByEmail(
    users.flatMap((user) => {
      const recipient = resolveDailySummaryRecipient(user);
      return recipient && isAllowedEmail(recipient.email, allowedEmails)
        ? [recipient]
        : [];
    })
  );

  for (const recipient of recipients) {
    await sendDailySummaryEmail(recipient, reportDate);
  }

  return { recipientCount: recipients.length };
};
