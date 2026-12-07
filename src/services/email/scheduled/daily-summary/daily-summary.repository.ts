import { Prisma, ProjectStatus, UrgentType, UserRole } from '@prisma/client';
import { prisma } from '../../../../config/prisma';
import { activeUserWhere } from '../../../../utils/active-state';
import { bangkokDayEndUtc, bangkokDayStartUtc } from '../../../../utils/date';
import { projectReadWhere } from '../../../../utils/project-scope';
import { AuthPayload } from '../../../auth/auth.type';
import {
  buildOwnProjectCompletedDateFilter,
  buildOwnProjectRoleScopes,
  buildOwnProjectRoleTabWhere,
  OwnProjectRole,
  OWN_PROJECT_ACTION_TABS,
} from '../../../project/project-query-own.helper';
import { OwnProjectTab } from '../../../project/project.type';
import type { DailySummaryCounts } from '../../email.type';

const PENDING_TABS_BY_ROLE: Record<OwnProjectRole, OwnProjectTab[]> = {
  [UserRole.GENERAL_STAFF]: [
    OwnProjectTab.WAITING_ACCEPT,
    OwnProjectTab.NEED_ACTION,
    OwnProjectTab.REJECTED,
    OwnProjectTab.WAITING_OTHERS,
  ],
  [UserRole.HEAD_OF_UNIT]: [
    OwnProjectTab.WAITING_APPROVAL,
    OwnProjectTab.WAITING_CANCEL,
    OwnProjectTab.WAITING_OTHERS,
  ],
  [UserRole.DOCUMENT_STAFF]: [
    OwnProjectTab.WAITING_PROPOSAL,
    OwnProjectTab.WAITING_SIGNATURE,
  ],
  [UserRole.FINANCE_STAFF]: [
    OwnProjectTab.WAITING_FINANCE_EXPORT,
    OwnProjectTab.WAITING_EDIT,
    OwnProjectTab.WAITING_CLOSE_PROJECT,
  ],
};

const emptyWhere = (): Prisma.ProjectWhereInput => ({ id: { in: [] } });

const andWhere = (
  ...clauses: Prisma.ProjectWhereInput[]
): Prisma.ProjectWhereInput => {
  const filtered = clauses.filter((clause) => Object.keys(clause).length > 0);
  return filtered.length === 0
    ? {}
    : filtered.length === 1
      ? filtered[0]
      : { AND: filtered };
};

export const loadOptedInUsers = () =>
  prisma.user.findMany({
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

export const getDailySummaryCountsForRole = async (
  user: AuthPayload,
  role: OwnProjectRole | null,
  reportDate: Date = new Date()
): Promise<DailySummaryCounts> => {
  // Role controls summary content, never eligibility to receive an opted-in email.
  if (role === null) {
    const scope = projectReadWhere(user);
    const pendingWhere: Prisma.ProjectWhereInput = {
      status: { notIn: [ProjectStatus.CLOSED, ProjectStatus.CANCELLED] },
    };
    const [new_count, completed_count, pending_count, urgent_count] =
      await prisma.$transaction([
        prisma.project.count({
          where: andWhere(scope, {
            created_at: {
              gte: bangkokDayStartUtc(reportDate),
              lte: bangkokDayEndUtc(reportDate),
            },
          }),
        }),
        prisma.project.count({
          where: andWhere(
            scope,
            buildOwnProjectCompletedDateFilter(reportDate, reportDate)
          ),
        }),
        prisma.project.count({ where: andWhere(scope, pendingWhere) }),
        prisma.project.count({
          where: andWhere(scope, pendingWhere, {
            is_urgent: { not: UrgentType.NORMAL },
          }),
        }),
      ]);
    return { new_count, completed_count, pending_count, urgent_count };
  }

  const scopes = await buildOwnProjectRoleScopes(user);
  const scope = scopes.find((entry) => entry.role === role);

  if (!scope) {
    return {
      new_count: 0,
      completed_count: 0,
      pending_count: 0,
      urgent_count: 0,
    };
  }

  const dayStart = bangkokDayStartUtc(reportDate);
  const dayEnd = bangkokDayEndUtc(reportDate);
  const allWhere =
    buildOwnProjectRoleTabWhere(scope, OwnProjectTab.ALL) ?? emptyWhere();
  const completedWhere =
    buildOwnProjectRoleTabWhere(scope, OwnProjectTab.COMPLETED) ?? emptyWhere();
  const urgentWhere =
    buildOwnProjectRoleTabWhere(scope, OwnProjectTab.URGENT) ?? emptyWhere();
  const pendingTabs =
    PENDING_TABS_BY_ROLE[role] ?? OWN_PROJECT_ACTION_TABS[role];
  const pendingWheres = pendingTabs.map(
    (tab) => buildOwnProjectRoleTabWhere(scope, tab) ?? emptyWhere()
  );

  const countQueries = [
    andWhere(allWhere, {
      created_at: {
        gte: dayStart,
        lte: dayEnd,
      },
    }),
    andWhere(
      completedWhere,
      buildOwnProjectCompletedDateFilter(reportDate, reportDate)
    ),
    ...pendingWheres,
    urgentWhere,
  ].map((where) => prisma.project.count({ where }));

  const counts = await prisma.$transaction(countQueries);
  const new_count = counts[0] ?? 0;
  const completed_count = counts[1] ?? 0;
  const urgent_count = counts[counts.length - 1] ?? 0;
  const pending_count = counts
    .slice(2, counts.length - 1)
    .reduce((sum, value) => sum + value, 0);

  return {
    new_count,
    completed_count,
    pending_count,
    urgent_count,
  };
};
