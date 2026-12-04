import {
  ProcurementType,
  ProjectStatus,
  UnitResponsibleType,
  UserRole,
} from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPS_DEPT_ID, REGISTRATION_DEPT_ID } from '../utils/constant';
import { IndividualTodoQuerySchema } from '../services/dashboard/dashboard.schema';
import { prismaMock } from '../test/prisma-mock';
import { AuthPayload } from '../services/auth/auth.type';
import * as DashboardService from '../services/dashboard/dashboard.service';
import {
  getPeriodicSummary,
  getProcurementOverview,
} from '../services/dashboard/dashboard.service';
import {
  HomePageResponse,
  OverviewPageResponse,
} from '../services/dashboard/dashboard.type';
import { OwnProjectTab } from '../services/project/project.type';

const supplyUser: AuthPayload = {
  token: 'token',
  id: 'head-1',
  username: 'head',
  full_name: 'Head User',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.HEAD_OF_DEPARTMENT,
      dept_id: OPS_DEPT_ID,
      dept_name: 'Supply',
      unit_id: null,
      unit_name: null,
    },
  ],
};

const staffUser: AuthPayload = {
  token: 'token',
  id: 'staff-1',
  username: 'staff',
  full_name: 'Staff User',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.GENERAL_STAFF,
      dept_id: OPS_DEPT_ID,
      dept_name: 'Supply',
      unit_id: 'unit-proc',
      unit_name: 'Procurement',
    },
  ],
};

const externalUser: AuthPayload = {
  token: 'token',
  id: 'rep-1',
  username: 'rep',
  full_name: 'Rep User',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.REPRESENTATIVE,
      dept_id: 'dept-1',
      dept_name: 'External Dept',
      unit_id: 'unit-request',
      unit_name: 'External Unit',
    },
  ],
};

const registrationGeneralStaff: AuthPayload = {
  token: 'token',
  id: 'registration-staff-1',
  username: 'registration-staff',
  full_name: 'Registration Staff',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.GENERAL_STAFF,
      dept_id: REGISTRATION_DEPT_ID,
      dept_name: 'Registration',
      unit_id: 'unit-reg',
      unit_name: 'Registration Unit',
    },
  ],
};

describe('dashboard.service', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-07-12T05:00:00.000Z'));
  });

  it('returns periodic summary comparisons scoped to external user units', async () => {
    prismaMock.project.count
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(7)
      .mockResolvedValueOnce(7);
    prismaMock.projectHistory.count
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(4);

    const result = await getPeriodicSummary(externalUser, {
      dateFrom: new Date('2026-06-30T17:00:00.000Z'),
      dateTo: new Date('2026-07-31T16:59:59.999Z'),
    });

    expect(result.newWork).toEqual({
      current: 5,
      previous: 3,
      change: 2,
      trend: 'increase',
    });
    expect(result.completedWork).toEqual({
      current: 2,
      previous: 4,
      change: -2,
      trend: 'decrease',
    });
    expect(result.pendingWork.trend).toBe('same');

    expect(prismaMock.project.count.mock.calls[0][0].where).toMatchObject({
      AND: [
        { requesting_dept_id: { in: ['dept-1'] } },
        { created_at: expect.any(Object) },
      ],
    });
    expect(
      prismaMock.projectHistory.count.mock.calls[0][0].where
    ).toMatchObject({
      new_value: {
        path: ['status'],
        equals: ProjectStatus.CLOSED,
      },
      project: { requesting_dept_id: { in: ['dept-1'] } },
    });
  });

  it('uses dateFrom and dateTo ranges for periodic fiscal year summaries', async () => {
    prismaMock.project.count.mockResolvedValue(0);
    prismaMock.projectHistory.count.mockResolvedValue(0);

    const result = await getPeriodicSummary(supplyUser, {
      dateFrom: new Date('2025-09-30T17:00:00.000Z'),
      dateTo: new Date('2026-07-12T16:59:59.999Z'),
    });

    expect(result.range.from.toISOString()).toBe('2025-09-30T17:00:00.000Z');
    expect(result.range.to.toISOString()).toBe('2026-07-12T16:59:59.999Z');
    expect(result.previousRange.from.toISOString()).toBe(
      '2024-12-19T17:00:00.000Z'
    );
    expect(result.previousRange.to.toISOString()).toBe(
      '2025-09-30T16:59:59.999Z'
    );
  });

  it('builds procurement overview buckets for fiscal Q1', async () => {
    prismaMock.project.count.mockResolvedValue(0);
    prismaMock.projectHistory.count.mockResolvedValue(0);
    prismaMock.project.aggregate.mockResolvedValue({
      _sum: { budget: 1000, actual_cost: 800 },
    });
    prismaMock.budgetPlan.groupBy.mockResolvedValue([
      {
        activity_type_name: 'งบประมาณแผ่นดิน',
        _count: { _all: 2 },
        _sum: { budget_amount: 1500 },
      },
      {
        activity_type_name: 'เงินรายได้',
        _count: { _all: 1 },
        _sum: { budget_amount: 500 },
      },
    ]);

    const result = (await getProcurementOverview(supplyUser, {
      page: 'dashboard',
      deptId: OPS_DEPT_ID,
      dateFrom: new Date('2025-09-30T17:00:00.000Z'),
      dateTo: new Date('2025-12-31T16:59:59.999Z'),
    })) as OverviewPageResponse;

    expect(result.range.from.toISOString()).toBe('2025-09-30T17:00:00.000Z');
    expect(result.range.to.toISOString()).toBe('2025-12-31T16:59:59.999Z');
    expect(result.procurementTypes).toHaveLength(6);
    expect(result.costSummary).toEqual({
      totalBudget: 1000,
      totalActualCost: 800,
    });
    expect(result.statusBar.map((point) => point.status)).toEqual([
      ProjectStatus.UNASSIGNED,
      ProjectStatus.WAITING_ACCEPT,
      ProjectStatus.IN_PROGRESS,
      ProjectStatus.CLOSED,
      ProjectStatus.CANCELLED,
    ]);
    expect(result.timeline.map((point) => point.label)).toEqual([
      '2025-10',
      '2025-11',
      '2025-12',
    ]);
  });

  it('aggregates total budget and total actual cost for cost summary in procurement overview home page', async () => {
    prismaMock.project.count.mockResolvedValue(0);
    prismaMock.projectHistory.count.mockResolvedValue(0);
    prismaMock.project.aggregate.mockResolvedValue({
      _sum: { budget: 150000.5, actual_cost: 120000.25 },
    });

    const result = (await getProcurementOverview(supplyUser, {
      page: 'home',
      dateFrom: new Date('2025-09-30T17:00:00.000Z'),
      dateTo: new Date('2026-09-30T16:59:59.999Z'),
    })) as HomePageResponse;

    expect(result.costSummary).toEqual({
      totalBudget: 150000.5,
      totalActualCost: 120000.25,
    });
    expect(prismaMock.project.aggregate).toHaveBeenCalledWith({
      where: {
        AND: [
          { created_at: expect.any(Object) },
          { status: { not: 'CANCELLED' } },
        ],
      },
      _sum: {
        budget: true,
        actual_cost: true,
      },
    });
  });

  it('queries all fiscal years in multi-year date range for home page plan summary', async () => {
    prismaMock.project.count.mockResolvedValue(0);
    prismaMock.project.aggregate.mockResolvedValue({
      _sum: { budget: 0, actual_cost: 0 },
    });
    prismaMock.budgetPlan.aggregate.mockResolvedValue({
      _sum: { budget_amount: 300000 },
    });
    prismaMock.budgetPlan.count.mockResolvedValue(5);

    const result = (await getProcurementOverview(supplyUser, {
      page: 'home',
      dateFrom: new Date('2024-09-30T17:00:00.000Z'), // FY 2568
      dateTo: new Date('2026-09-30T16:59:59.999Z'),   // FY 2569
    })) as HomePageResponse;

    expect(result.budgetPlanSummary).toBeDefined();
    expect(prismaMock.budgetPlan.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          budget_year: { in: [2568, 2569] },
        }),
      })
    );
  });

  it('uses external status buckets and unit visibility for procurement overview', async () => {
    prismaMock.project.count.mockResolvedValue(0);
    prismaMock.projectHistory.count.mockResolvedValue(0);
    prismaMock.project.aggregate.mockResolvedValue({
      _sum: { budget: null, actual_cost: null },
    });
    prismaMock.budgetPlan.groupBy.mockResolvedValue([]);

    const result = (await getProcurementOverview(externalUser, {
      page: 'dashboard',
      dateFrom: new Date('2026-06-30T17:00:00.000Z'),
      dateTo: new Date('2026-07-31T16:59:59.999Z'),
    })) as OverviewPageResponse;

    expect(result.costSummary).toEqual({
      totalBudget: 0,
      totalActualCost: 0,
    });
    expect(result.statusBar.map((point) => point.status)).toEqual([
      'NOT_STARTED',
      ProjectStatus.IN_PROGRESS,
      ProjectStatus.CLOSED,
      ProjectStatus.CANCELLED,
    ]);
    expect(prismaMock.project.count.mock.calls[0][0].where).toMatchObject({
      AND: [
        { requesting_dept_id: { in: ['dept-1'] } },
        { created_at: expect.any(Object) },
        { procurement_type: ProcurementType.LT100K },
      ],
    });
  });

  it('queries budget plans by fiscal year for date range on home page', async () => {
    prismaMock.project.count.mockResolvedValue(0);
    prismaMock.projectHistory.count.mockResolvedValue(0);
    prismaMock.project.aggregate.mockResolvedValue({ _sum: { budget: null, actual_cost: null } });
    prismaMock.budgetPlan.groupBy.mockResolvedValue([]);
    prismaMock.budgetPlan.aggregate.mockResolvedValueOnce({
      _sum: { budget_amount: 50000 },
    });
    prismaMock.budgetPlan.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(2);

    const result = (await getProcurementOverview(externalUser, {
      page: 'home',
      deptId: 'dept-1',
      dateFrom: new Date('2025-09-30T17:00:00.000Z'),
      dateTo: new Date('2026-09-30T16:59:59.999Z'),
    })) as HomePageResponse;

    expect(result.budgetPlanSummary).toEqual({
      totalBudget: 50000,
      totalPlans: 10,
      notStartedPlans: 3,
      inProgressPlans: 5,
      completedPlans: 2,
    });

    expect(prismaMock.budgetPlan.aggregate.mock.calls[0][0].where).toEqual({
      budget_year: 2569,
      unit: { dept_id: { in: ['dept-1'] } },
    });
    // Verify totalPlans count
    expect(prismaMock.budgetPlan.count.mock.calls[0][0].where).toEqual({
      budget_year: 2569,
      unit: { dept_id: { in: ['dept-1'] } },
    });
    // Verify notStartedPlans count
    expect(prismaMock.budgetPlan.count.mock.calls[1][0].where).toEqual({
      budget_year: 2569,
      unit: { dept_id: { in: ['dept-1'] } },
      project_id: null,
    });
    // Verify inProgressPlans count includes active statuses (including REVIEW_TOR) and does not filter project by created_at range
    const inProgressPlanWhere =
      prismaMock.budgetPlan.count.mock.calls[2][0].where;
    expect(inProgressPlanWhere).toMatchObject({
      budget_year: 2569,
      unit: { dept_id: { in: ['dept-1'] } },
      project: {
        AND: expect.arrayContaining([
          { requesting_dept_id: { in: ['dept-1'] } },
          {
            status: {
              in: [
                ProjectStatus.UNASSIGNED,
                ProjectStatus.WAITING_ACCEPT,
                ProjectStatus.REVIEW_TOR,
                ProjectStatus.IN_PROGRESS,
                ProjectStatus.WAITING_CANCEL,
                ProjectStatus.WAITING_CLOSE,
              ],
            },
          },
        ]),
      },
    });
    expect(inProgressPlanWhere?.project).not.toHaveProperty('created_at');

    // Verify completedPlans count
    const completedPlanWhere =
      prismaMock.budgetPlan.count.mock.calls[3][0].where;
    expect(completedPlanWhere).toMatchObject({
      budget_year: 2569,
      unit: { dept_id: { in: ['dept-1'] } },
      project: {
        AND: expect.arrayContaining([
          { requesting_dept_id: { in: ['dept-1'] } },
          { status: ProjectStatus.CLOSED },
        ]),
      },
    });
  });

  it('uses global project and budget visibility for DEPT-REG general staff', async () => {
    prismaMock.project.count.mockResolvedValue(0);
    prismaMock.projectHistory.count.mockResolvedValue(0);
    prismaMock.project.aggregate.mockResolvedValue({ _sum: { budget: null, actual_cost: null } });
    prismaMock.budgetPlan.aggregate.mockResolvedValueOnce({
      _sum: { budget_amount: 50000 },
    });
    prismaMock.budgetPlan.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(2);

    const result = (await getProcurementOverview(registrationGeneralStaff, {
      page: 'home',
      dateFrom: new Date('2025-09-30T17:00:00.000Z'),
      dateTo: new Date('2026-09-30T16:59:59.999Z'),
    })) as HomePageResponse;

    expect(result.budgetPlanSummary).toEqual({
      totalBudget: 50000,
      totalPlans: 10,
      notStartedPlans: 3,
      inProgressPlans: 5,
      completedPlans: 2,
    });

    expect(prismaMock.budgetPlan.aggregate.mock.calls[0][0].where).toEqual({
      budget_year: 2569,
    });
    expect(prismaMock.budgetPlan.count.mock.calls[0][0].where).toEqual({
      budget_year: 2569,
    });
    expect(prismaMock.budgetPlan.count.mock.calls[1][0].where).toEqual({
      budget_year: 2569,
      project_id: null,
    });
    expect(prismaMock.project.count.mock.calls[0][0].where).not.toMatchObject({
      requesting_dept_id: expect.anything(),
    });
  });

  describe('Unit Group KPI Dashboard', () => {
    it('uses completed phase timestamps for executive metrics', async () => {
      prismaMock.unit.findUnique.mockResolvedValue({
        id: 'unit-proc',
        type: [UnitResponsibleType.LT100K],
      });
      prismaMock.holiday.findMany.mockResolvedValue([]);
      prismaMock.project.findMany
        .mockResolvedValueOnce([
          {
            id: 'p1',
            procurement_type: ProcurementType.LT100K,
            procurement_unit_id: 'unit-proc',
            contract_unit_id: null,
            status: ProjectStatus.IN_PROGRESS,
            created_at: new Date('2026-07-01T00:00:00.000Z'),
            expected_approval_date: new Date('2026-07-07T00:00:00.000Z'),
            procurement_started_at: new Date('2026-07-01T00:00:00.000Z'),
            procurement_completed_at: new Date('2026-07-08T00:00:00.000Z'),
            contract_started_at: null,
            contract_completed_at: null,
          },
          {
            id: 'p2',
            procurement_type: ProcurementType.LT500K,
            procurement_unit_id: 'unit-other',
            contract_unit_id: null,
            status: ProjectStatus.CLOSED,
            created_at: new Date('2026-07-05T00:00:00.000Z'),
            expected_approval_date: new Date('2026-07-10T00:00:00.000Z'),
            procurement_started_at: new Date('2026-07-05T00:00:00.000Z'),
            procurement_completed_at: null,
            contract_started_at: null,
            contract_completed_at: null,
          },
        ])
        .mockResolvedValueOnce([]);

      const result = await DashboardService.getUnitGroupExecutiveSummary(
        staffUser,
        {
          unitId: 'unit-proc',
          dateFrom: new Date('2025-09-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-12T16:59:59.999Z'),
        }
      );

      expect(result.unitId).toBe('unit-proc');
      expect(result.longestProcurementMethod).toBe(ProcurementType.LT100K);
      expect(result.avgDurationDays.current).toBe(5);
      expect(result.workloadVsDurationTimeline.length).toBeGreaterThan(0);
      expect(
        result.workloadVsDurationTimeline.find(
          (point) => point.label === '2026-07'
        )
      ).toMatchObject({ workloadCount: 1, avgDurationDays: 5 });
    });

    it('returns procurement metrics donut distributions', async () => {
      prismaMock.project.count
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0);

      const result = await DashboardService.getUnitGroupProcurementMetrics(
        staffUser,
        {
          unitId: 'unit-proc',
          dateFrom: new Date('2025-09-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-12T16:59:59.999Z'),
        }
      );

      expect(result.unitId).toBe('unit-proc');
      expect(result.totalProjects.total).toBe(1);
      expect(prismaMock.project.count.mock.calls[0][0].where).toMatchObject({
        AND: expect.arrayContaining([
          expect.objectContaining({
            procurement_unit_id: 'unit-proc',
            procurement_type: ProcurementType.LT100K,
          }),
        ]),
      });
    });

    it('averages completed phases from projects created in range', async () => {
      prismaMock.unit.findUnique.mockResolvedValue({
        id: 'unit-proc',
        type: [UnitResponsibleType.LT100K],
      });
      prismaMock.holiday.findMany.mockResolvedValue([
        { date: new Date('2026-07-03T00:00:00.000Z') },
      ]);
      prismaMock.project.findMany
        .mockResolvedValueOnce([
          {
            id: 'p-1',
            procurement_type: ProcurementType.LT100K,
            procurement_unit_id: 'unit-proc',
            contract_unit_id: 'unit-proc',
            status: ProjectStatus.IN_PROGRESS,
            expected_approval_date: new Date('2026-07-10T00:00:00.000Z'),
            created_at: new Date('2026-07-01T00:00:00.000Z'),
            updated_at: new Date('2026-07-10T00:00:00.000Z'),
            procurement_started_at: new Date('2026-07-29T00:00:00.000Z'),
            procurement_completed_at: new Date('2026-08-04T00:00:00.000Z'),
            contract_started_at: new Date('2026-07-29T00:00:00.000Z'),
            contract_completed_at: new Date('2026-08-04T00:00:00.000Z'),
          },
        ])
        .mockResolvedValueOnce([
          {
            procurement_type: ProcurementType.LT100K,
            status: ProjectStatus.CLOSED,
            expected_approval_date: new Date('2026-07-10T00:00:00.000Z'),
            procurement_started_at: new Date('2026-06-30T17:00:00.000Z'),
            procurement_completed_at: new Date('2026-07-05T17:00:00.000Z'),
          },
        ]);

      const result = await DashboardService.getUnitGroupProcurementDetails(
        staffUser,
        {
          unitId: 'unit-proc',
          dateFrom: new Date('2026-06-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-31T16:59:59.999Z'),
        }
      );

      expect(result.methods[0].avgPhaseDurationDays).toEqual({
        procurementPhaseDays: 4,
        contractPhaseDays: 4,
      });
    });

    it('combines REVIEW_TOR, WAITING_CANCEL, and WAITING_CLOSE into IN_PROGRESS in statusDistribution', async () => {
      prismaMock.unit.findUnique.mockResolvedValue({
        id: 'unit-proc',
        type: [UnitResponsibleType.LT100K],
      });
      prismaMock.holiday.findMany.mockResolvedValue([]);
      prismaMock.project.findMany.mockResolvedValueOnce([
        {
          id: 'p-in-prog',
          procurement_type: ProcurementType.LT100K,
          procurement_unit_id: 'unit-proc',
          contract_unit_id: 'unit-proc',
          status: ProjectStatus.IN_PROGRESS,
          expected_approval_date: null,
          created_at: new Date('2026-07-01T00:00:00.000Z'),
          updated_at: new Date('2026-07-01T00:00:00.000Z'),
          procurement_started_at: null,
          procurement_completed_at: null,
          contract_started_at: null,
          contract_completed_at: null,
        },
        {
          id: 'p-review-tor',
          procurement_type: ProcurementType.LT100K,
          procurement_unit_id: 'unit-proc',
          contract_unit_id: 'unit-proc',
          status: ProjectStatus.REVIEW_TOR,
          expected_approval_date: null,
          created_at: new Date('2026-07-01T00:00:00.000Z'),
          updated_at: new Date('2026-07-01T00:00:00.000Z'),
          procurement_started_at: null,
          procurement_completed_at: null,
          contract_started_at: null,
          contract_completed_at: null,
        },
        {
          id: 'p-waiting-cancel',
          procurement_type: ProcurementType.LT100K,
          procurement_unit_id: 'unit-proc',
          contract_unit_id: 'unit-proc',
          status: ProjectStatus.WAITING_CANCEL,
          expected_approval_date: null,
          created_at: new Date('2026-07-01T00:00:00.000Z'),
          updated_at: new Date('2026-07-01T00:00:00.000Z'),
          procurement_started_at: null,
          procurement_completed_at: null,
          contract_started_at: null,
          contract_completed_at: null,
        },
        {
          id: 'p-waiting-close',
          procurement_type: ProcurementType.LT100K,
          procurement_unit_id: 'unit-proc',
          contract_unit_id: 'unit-proc',
          status: ProjectStatus.WAITING_CLOSE,
          expected_approval_date: null,
          created_at: new Date('2026-07-01T00:00:00.000Z'),
          updated_at: new Date('2026-07-01T00:00:00.000Z'),
          procurement_started_at: null,
          procurement_completed_at: null,
          contract_started_at: null,
          contract_completed_at: null,
        },
      ]);

      const result = await DashboardService.getUnitGroupProcurementDetails(
        staffUser,
        {
          unitId: 'unit-proc',
          dateFrom: new Date('2026-06-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-31T16:59:59.999Z'),
        }
      );

      const lt100kMethod = result.methods.find(
        (m) => m.procurementType === ProcurementType.LT100K
      );
      expect(lt100kMethod).toBeDefined();
      expect(lt100kMethod?.totalCount).toBe(4);

      const inProgressSegment = lt100kMethod?.statusDistribution.find(
        (s) => s.status === ProjectStatus.IN_PROGRESS
      );
      expect(inProgressSegment?.count).toBe(4);
    });

    it('returns top delayed projects stage breakdown', async () => {
      prismaMock.holiday.findMany.mockResolvedValue([]);
      prismaMock.project.findMany.mockResolvedValueOnce([
        {
          id: 'p-delayed-1',
          title: 'Delayed Project 1',
          procurement_type: ProcurementType.LT100K,
          procurement_unit_id: 'unit-proc',
          contract_unit_id: 'unit-other',
          status: ProjectStatus.WAITING_CLOSE,
          created_at: new Date('2026-06-01T00:00:00.000Z'),
          updated_at: null,
          procurement_started_at: new Date('2026-07-01T00:00:00.000Z'),
          procurement_completed_at: new Date('2026-07-03T00:00:00.000Z'),
          contract_started_at: new Date('2026-07-06T00:00:00.000Z'),
          contract_completed_at: new Date('2026-07-08T00:00:00.000Z'),
          project_histories: [
            { changed_at: new Date('2026-07-09T00:00:00.000Z') },
          ],
          submissions: [
            {
              workflow_type: UnitResponsibleType.LT100K,
              status: 'COMPLETED',
              submitted_at: new Date('2026-07-01T00:00:00.000Z'),
              approved_at: new Date('2026-07-02T00:00:00.000Z'),
              completed_at: new Date('2026-07-03T00:00:00.000Z'),
            },
            {
              workflow_type: UnitResponsibleType.LT100K,
              status: 'COMPLETED',
              submitted_at: new Date('2026-07-02T00:00:00.000Z'),
              approved_at: new Date('2026-07-03T00:00:00.000Z'),
              completed_at: new Date('2026-07-04T00:00:00.000Z'),
            },
            {
              workflow_type: UnitResponsibleType.LT100K,
              status: 'COMPLETED',
              submitted_at: new Date('2026-07-04T00:00:00.000Z'),
              approved_at: null,
              completed_at: null,
            },
            {
              workflow_type: UnitResponsibleType.CONTRACT,
              status: 'REJECTED',
              submitted_at: new Date('2026-07-06T00:00:00.000Z'),
              approved_at: new Date('2026-07-08T00:00:00.000Z'),
              completed_at: null,
            },
          ],
        },
      ]);

      const result = await DashboardService.getUnitGroupTopDelayedProjects(
        staffUser,
        {
          unitId: 'unit-proc',
          procurementType: ProcurementType.LT100K,
          dateFrom: new Date('2025-09-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-12T16:59:59.999Z'),
        }
      );

      expect(result.projects).toHaveLength(1);
      expect(result.projects[0].projectId).toBe('p-delayed-1');
      expect(result.projects[0]).toMatchObject({
        workflowType: UnitResponsibleType.LT100K,
        totalDays: 24,
        stageBreakdownDays: {
          assignmentDays: 22,
          procurementDays: 0,
          approvalDays: 2,
        },
      });
      const project = result.projects[0];
      expect(
        project.stageBreakdownDays.assignmentDays +
          project.stageBreakdownDays.procurementDays +
          project.stageBreakdownDays.approvalDays
      ).toBe(project.totalDays);
    });

    it('ends the procurement stage at procurement_completed_at', async () => {
      prismaMock.holiday.findMany.mockResolvedValue([]);
      prismaMock.project.findMany.mockResolvedValueOnce([
        {
          id: 'p-proc-complete',
          title: 'Waiting for contract',
          procurement_type: ProcurementType.LT100K,
          procurement_unit_id: 'unit-proc',
          created_at: new Date('2026-07-01T00:00:00.000Z'),
          procurement_started_at: new Date('2026-07-02T00:00:00.000Z'),
          procurement_completed_at: new Date('2026-07-06T00:00:00.000Z'),
          submissions: [],
        },
      ]);

      const result = await DashboardService.getUnitGroupTopDelayedProjects(
        staffUser,
        {
          unitId: 'unit-proc',
          procurementType: ProcurementType.LT100K,
          dateFrom: new Date('2026-06-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-31T16:59:59.999Z'),
        }
      );

      expect(result.projects[0]).toMatchObject({
        totalDays: 3,
        stageBreakdownDays: {
          assignmentDays: 1,
          procurementDays: 2,
          approvalDays: 0,
        },
      });
    });

    it('queries top delayed projects for procurement_unit_id only', async () => {
      prismaMock.holiday.findMany.mockResolvedValue([]);
      prismaMock.project.findMany.mockResolvedValueOnce([
        {
          id: 'p-proc-delayed',
          title: 'Procurement Delayed Project',
          procurement_type: ProcurementType.LT100K,
          procurement_unit_id: 'unit-proc',
          status: ProjectStatus.IN_PROGRESS,
          created_at: new Date('2026-07-01T00:00:00.000Z'),
          procurement_started_at: new Date('2026-07-03T00:00:00.000Z'),
          procurement_completed_at: null,
          submissions: [],
        },
      ]);

      const result = await DashboardService.getUnitGroupTopDelayedProjects(
        staffUser,
        {
          unitId: 'unit-proc',
          procurementType: ProcurementType.LT100K,
          dateFrom: new Date('2026-06-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-31T16:59:59.999Z'),
        }
      );

      expect(prismaMock.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: expect.arrayContaining([
              expect.objectContaining({
                procurement_unit_id: 'unit-proc',
                status: { not: ProjectStatus.CANCELLED },
              }),
            ]),
          }),
        })
      );
      expect(result.projects).toHaveLength(1);
      expect(result.projects[0].projectId).toBe('p-proc-delayed');
    });

    it('aggregates completed phase durations for all current unit staff', async () => {
      prismaMock.unit.findUnique.mockResolvedValue({ id: 'unit-proc' });
      prismaMock.user.findMany.mockResolvedValue([
        { id: 'staff-1', full_name: 'Ava' },
        { id: 'staff-2', full_name: 'Ben' },
        { id: 'staff-3', full_name: 'Chai' },
      ]);
      prismaMock.project.findMany.mockResolvedValue([
        {
          procurement_unit_id: 'unit-proc',
          contract_unit_id: null,
          procurement_started_at: new Date('2026-06-30T17:00:00.000Z'),
          procurement_completed_at: new Date('2026-07-05T17:00:00.000Z'),
          contract_started_at: null,
          contract_completed_at: null,
          assignee_procurement: [{ id: 'staff-1' }, { id: 'staff-2' }],
          assignee_contract: [],
        },
        {
          procurement_unit_id: 'unit-other',
          contract_unit_id: 'unit-proc',
          procurement_started_at: null,
          procurement_completed_at: null,
          contract_started_at: new Date('2026-07-05T17:00:00.000Z'),
          contract_completed_at: new Date('2026-07-07T17:00:00.000Z'),
          assignee_procurement: [],
          assignee_contract: [{ id: 'staff-1' }],
        },
        {
          procurement_unit_id: 'unit-other',
          contract_unit_id: 'unit-proc',
          procurement_started_at: null,
          procurement_completed_at: new Date('2026-07-05T17:00:00.000Z'),
          contract_started_at: new Date('2026-07-01T17:00:00.000Z'),
          contract_completed_at: new Date('2026-08-01T17:00:00.000Z'),
          assignee_procurement: [{ id: 'staff-1' }],
          assignee_contract: [{ id: 'staff-1' }],
        },
      ]);
      prismaMock.holiday.findMany.mockResolvedValue([
        { date: new Date('2026-07-03T00:00:00.000Z') },
      ]);

      const result = await DashboardService.getUnitGroupStaffPerformance(
        staffUser,
        {
          unitId: 'unit-proc',
          dateFrom: new Date('2026-06-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-31T16:59:59.999Z'),
          page: 1,
          limit: 2,
        }
      );

      expect(result).toMatchObject({
        unitId: 'unit-proc',
        total: 3,
        page: 1,
        pageSize: 2,
        totalPages: 2,
        data: [
          {
            userId: 'staff-1',
            fullName: 'Ava',
            projectCount: 3,
            inProgressProjectCount: 1,
            completedProjectCount: 2,
            avgWorkingDurationDays: 2,
          },
          {
            userId: 'staff-2',
            fullName: 'Ben',
            projectCount: 1,
            inProgressProjectCount: 0,
            completedProjectCount: 1,
            avgWorkingDurationDays: 2,
          },
        ],
      });
      expect(prismaMock.holiday.findMany).toHaveBeenCalledTimes(1);
      const secondPage = await DashboardService.getUnitGroupStaffPerformance(
        staffUser,
        {
          unitId: 'unit-proc',
          dateFrom: new Date('2026-06-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-31T16:59:59.999Z'),
          page: 2,
          limit: 2,
        }
      );
      expect(secondPage.data).toEqual([
        {
          userId: 'staff-3',
          fullName: 'Chai',
          projectCount: 0,
          inProgressProjectCount: 0,
          completedProjectCount: 0,
          avgWorkingDurationDays: null,
        },
      ]);
      expect(prismaMock.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { not: ProjectStatus.CANCELLED },
            OR: [
              {
                procurement_unit_id: 'unit-proc',
                created_at: { gte: expect.any(Date), lte: expect.any(Date) },
                assignee_procurement: {
                  some: { id: { in: ['staff-1', 'staff-2', 'staff-3'] } },
                },
              },
              {
                contract_unit_id: 'unit-proc',
                created_at: { gte: expect.any(Date), lte: expect.any(Date) },
                assignee_contract: {
                  some: { id: { in: ['staff-1', 'staff-2', 'staff-3'] } },
                },
              },
            ],
          }),
        })
      );
      expect(prismaMock.projectHistory.findMany).not.toHaveBeenCalled();
      expect(prismaMock.projectInstallment.findMany).not.toHaveBeenCalled();
    });

    it('counts WAITING_ACCEPT and REVIEW_TOR projects with null started_at in inProgressProjectCount', async () => {
      prismaMock.unit.findUnique.mockResolvedValue({ id: 'unit-proc' });
      prismaMock.user.findMany.mockResolvedValue([
        { id: 'staff-1', full_name: 'Ava' },
      ]);
      prismaMock.project.findMany.mockResolvedValue([
        {
          status: ProjectStatus.WAITING_ACCEPT,
          created_at: new Date('2026-07-01T17:00:00.000Z'),
          procurement_unit_id: 'unit-proc',
          contract_unit_id: null,
          procurement_started_at: null,
          procurement_completed_at: null,
          contract_started_at: null,
          contract_completed_at: null,
          assignee_procurement: [{ id: 'staff-1' }],
          assignee_contract: [],
        },
        {
          status: ProjectStatus.REVIEW_TOR,
          created_at: new Date('2026-07-01T17:00:00.000Z'),
          procurement_unit_id: 'unit-proc',
          contract_unit_id: null,
          procurement_started_at: null,
          procurement_completed_at: null,
          contract_started_at: null,
          contract_completed_at: null,
          assignee_procurement: [{ id: 'staff-1' }],
          assignee_contract: [],
        },
        {
          status: ProjectStatus.IN_PROGRESS,
          created_at: new Date('2026-07-01T17:00:00.000Z'),
          procurement_unit_id: 'unit-proc',
          contract_unit_id: null,
          procurement_started_at: new Date('2026-07-01T17:00:00.000Z'),
          procurement_completed_at: null,
          contract_started_at: null,
          contract_completed_at: null,
          assignee_procurement: [{ id: 'staff-1' }],
          assignee_contract: [],
        },
      ]);
      prismaMock.holiday.findMany.mockResolvedValue([]);

      const result = await DashboardService.getUnitGroupStaffPerformance(
        staffUser,
        {
          unitId: 'unit-proc',
          dateFrom: new Date('2026-06-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-31T16:59:59.999Z'),
          page: 1,
          limit: 10,
        }
      );

      expect(result.data).toEqual([
        {
          userId: 'staff-1',
          fullName: 'Ava',
          projectCount: 3,
          inProgressProjectCount: 3,
          completedProjectCount: 0,
          avgWorkingDurationDays: null,
        },
      ]);
    });

    it('returns a not-found error when the selected unit does not exist', async () => {
      prismaMock.unit.findUnique.mockResolvedValue(null);

      await expect(
        DashboardService.getUnitGroupStaffPerformance(staffUser, {
          unitId: 'missing-unit',
          dateFrom: new Date('2026-06-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-31T16:59:59.999Z'),
          page: 1,
          limit: 50,
        })
      ).rejects.toThrowError('Unit not found');
      expect(prismaMock.user.findMany).not.toHaveBeenCalled();
    });

    it('rejects staff-performance access to a unit outside the caller scope', async () => {
      await expect(
        DashboardService.getUnitGroupStaffPerformance(externalUser, {
          unitId: 'unit-proc',
          dateFrom: new Date('2026-06-30T17:00:00.000Z'),
          dateTo: new Date('2026-07-31T16:59:59.999Z'),
          page: 1,
          limit: 50,
        })
      ).rejects.toThrowError('You do not have access to this unit');
      expect(prismaMock.unit.findUnique).not.toHaveBeenCalled();
    });

    describe('getContractUnitSummary', () => {
      it('returns an empty contract summary for a unit before it owns contract work', async () => {
        prismaMock.unit.findUnique.mockResolvedValue({
          id: 'unit-proc',
          dept_id: OPS_DEPT_ID,
          name: 'Procurement Unit',
          type: [UnitResponsibleType.LT100K],
        } as any);
        prismaMock.project.groupBy.mockResolvedValue([]);
        prismaMock.project.findMany.mockResolvedValue([]);

        const result = await DashboardService.getContractUnitSummary(
          supplyUser,
          {
            unitId: 'unit-proc',
            dateFrom: new Date('2026-06-30T17:00:00.000Z'),
            dateTo: new Date('2026-07-31T16:59:59.999Z'),
          }
        );

        expect(result.statusBreakdown).toEqual({
          unassigned: 0,
          waitingAccept: 0,
          inProgress: 0,
          completed: 0,
          cancelled: 0,
        });
        expect(prismaMock.project.groupBy).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ contract_unit_id: 'unit-proc' }),
          })
        );
      });

      it('returns status breakdown and average contract duration for contract unit', async () => {
        prismaMock.unit.findUnique.mockResolvedValue({
          id: 'unit-contract',
          dept_id: OPS_DEPT_ID,
          name: 'Contract Unit',
          type: [UnitResponsibleType.CONTRACT],
        } as any);
        prismaMock.holiday.findMany.mockResolvedValue([]);

        prismaMock.project.groupBy.mockResolvedValueOnce([
          { status: ProjectStatus.UNASSIGNED, _count: { _all: 1 } },
          { status: ProjectStatus.WAITING_ACCEPT, _count: { _all: 1 } },
          { status: ProjectStatus.IN_PROGRESS, _count: { _all: 1 } },
          { status: ProjectStatus.WAITING_CLOSE, _count: { _all: 1 } },
          { status: ProjectStatus.CLOSED, _count: { _all: 2 } },
          { status: ProjectStatus.CANCELLED, _count: { _all: 1 } },
        ] as any);

        prismaMock.project.findMany.mockResolvedValueOnce([
          {
            contract_started_at: new Date('2026-07-01T00:00:00.000Z'),
            contract_completed_at: new Date('2026-07-06T00:00:00.000Z'),
          },
          {
            contract_started_at: new Date('2026-07-07T00:00:00.000Z'),
            contract_completed_at: null,
          },
        ] as any);

        const result = await DashboardService.getContractUnitSummary(
          supplyUser,
          {
            unitId: 'unit-contract',
            dateFrom: new Date('2026-06-30T17:00:00.000Z'),
            dateTo: new Date('2026-07-31T16:59:59.999Z'),
          }
        );

        expect(result.unitId).toBe('unit-contract');
        expect(result.statusBreakdown).toEqual({
          unassigned: 1,
          waitingAccept: 1,
          inProgress: 2,
          completed: 2,
          cancelled: 1,
        });
        expect(result.phaseWorkload).toEqual({ inProgress: 1, completed: 1 });
        expect(result.avgContractDurationDays).toBeGreaterThanOrEqual(0);
        expect(prismaMock.project.groupBy).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              created_at: { gte: expect.any(Date), lte: expect.any(Date) },
            }),
          })
        );
        expect(prismaMock.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              created_at: { gte: expect.any(Date), lte: expect.any(Date) },
            }),
          })
        );
      });
    });

    describe('getIndividualStaffDashboard', () => {
      it('accepts an individual todo query without unitId', () => {
        expect(
          IndividualTodoQuerySchema.parse({ targetUserId: 'staff-1' })
        ).toEqual({
          targetUserId: 'staff-1',
          tab: 'ALL',
        });
      });

      it("returns the selected user's project-own todo list", async () => {
        prismaMock.project.findMany.mockResolvedValue([
          { id: 'project-1', title: 'Target todo' },
        ] as any);
        prismaMock.project.count.mockResolvedValue(1);

        const result = await DashboardService.getIndividualStaffTodo(2, 20, {
          targetUserId: 'staff-1',
          tab: 'IN_PROGRESS',
        });

        expect(result).toMatchObject({
          total: 1,
          page: 2,
          pageSize: 20,
          totalPages: 1,
          data: [{ id: 'project-1', title: 'Target todo' }],
        });
        expect(prismaMock.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            skip: 20,
            take: 20,
            where: expect.any(Object),
          })
        );
        expect(prismaMock.project.count).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.any(Object),
          })
        );
      });

      it("returns completed projects when tab is COMPLETED", async () => {
        prismaMock.project.findMany.mockResolvedValue([
          { id: 'project-completed-1', title: 'Completed Project' },
        ] as any);
        prismaMock.project.count.mockResolvedValue(1);

        const result = await DashboardService.getIndividualStaffTodo(1, 10, {
          targetUserId: 'staff-1',
          tab: 'COMPLETED',
        });

        expect(result.data).toHaveLength(1);
        expect(prismaMock.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              OR: [
                expect.objectContaining({
                  assignee_procurement: { some: { id: 'staff-1' } },
                  assignee_contract: { none: { id: 'staff-1' } },
                  current_workflow_type: UnitResponsibleType.CONTRACT,
                  status: { not: ProjectStatus.CANCELLED },
                }),
                expect.objectContaining({
                  assignee_procurement: { some: { id: 'staff-1' } },
                  status: { in: expect.any(Array) },
                }),
                expect.objectContaining({
                  assignee_contract: { some: { id: 'staff-1' } },
                  current_workflow_type: UnitResponsibleType.CONTRACT,
                  status: { in: expect.any(Array) },
                }),
              ],
            }),
          })
        );
      });

      it('throws NotFoundError when given an invalid tab', async () => {
        await expect(
          DashboardService.getIndividualStaffTodo(1, 10, {
            targetUserId: 'staff-1',
            tab: 'INVALID_TAB' as any,
          })
        ).rejects.toThrowError('Invalid tab');
        expect(prismaMock.project.findMany).not.toHaveBeenCalled();
      });

      it('returns total counts by tab for individual staff todos', async () => {
        prismaMock.project.count
          .mockResolvedValueOnce(5)
          .mockResolvedValueOnce(3)
          .mockResolvedValueOnce(2);

        const totals = await DashboardService.getIndividualStaffTodoTotal({
          targetUserId: 'staff-1',
        });

        expect(totals).toBeDefined();
        expect(totals).toEqual({
          ALL: 5,
          IN_PROGRESS: 3,
          COMPLETED: 2,
        });
      });

      it('throws NotFoundError when staff user is not in the unit', async () => {
        prismaMock.unit.findUnique.mockResolvedValue({
          id: 'unit-proc',
        } as any);
        prismaMock.user.findFirst.mockResolvedValue(null);

        await expect(
          DashboardService.getIndividualStaffDashboard(supplyUser, {
            unitId: 'unit-proc',
            targetUserId: 'nonexistent-user',
          })
        ).rejects.toThrowError('Staff user not found in this unit');
      });

      it('returns individual staff dashboard with duration comparison and procurement method metrics', async () => {
        prismaMock.unit.findUnique.mockResolvedValue({
          id: 'unit-proc',
          type: [UnitResponsibleType.LT100K, UnitResponsibleType.LT500K],
        } as any);
        prismaMock.user.findFirst.mockResolvedValue({
          id: 'staff-1',
          full_name: 'Somchai Jaidee',
        } as any);
        prismaMock.holiday.findMany.mockResolvedValue([]);

        prismaMock.project.findMany
          .mockResolvedValueOnce([
            {
              procurement_type: ProcurementType.LT100K,
              procurement_unit_id: 'unit-proc',
              contract_unit_id: null,
              assignee_procurement: [{ id: 'staff-1' }],
              assignee_contract: [],
            },
            {
              procurement_type: ProcurementType.LT100K,
              procurement_unit_id: 'unit-proc',
              contract_unit_id: null,
              assignee_procurement: [{ id: 'staff-1' }],
              assignee_contract: [],
            },
            {
              procurement_type: ProcurementType.LT500K,
              procurement_unit_id: null,
              contract_unit_id: 'unit-proc',
              assignee_procurement: [],
              assignee_contract: [{ id: 'staff-1' }],
            },
          ] as any)
          .mockResolvedValueOnce([
            {
              procurement_type: ProcurementType.LT100K,
              procurement_unit_id: 'unit-proc',
              contract_unit_id: null,
              procurement_started_at: new Date('2026-07-01T00:00:00.000Z'),
              procurement_completed_at: new Date('2026-07-11T00:00:00.000Z'),
              contract_started_at: null,
              contract_completed_at: null,
              assignee_procurement: [{ id: 'staff-1' }],
              assignee_contract: [],
            },
            {
              procurement_type: ProcurementType.LT500K,
              procurement_unit_id: null,
              contract_unit_id: 'unit-proc',
              procurement_started_at: null,
              procurement_completed_at: null,
              contract_started_at: new Date('2026-07-01T00:00:00.000Z'),
              contract_completed_at: new Date('2026-07-08T00:00:00.000Z'),
              assignee_procurement: [],
              assignee_contract: [{ id: 'staff-1' }],
            },
          ] as any);

        const result = await DashboardService.getIndividualStaffDashboard(
          supplyUser,
          {
            unitId: 'unit-proc',
            targetUserId: 'staff-1',
          }
        );

        expect(result.unitId).toBe('unit-proc');
        expect(result.user).toEqual({
          id: 'staff-1',
          fullName: 'Somchai Jaidee',
        });
        expect(result.procurementMethodMetrics?.total).toBe(3);
        expect(result.procurementMethodMetrics?.byProcurementType).toEqual(
          expect.arrayContaining([
            { type: ProcurementType.LT100K, count: 2 },
            { type: ProcurementType.LT500K, count: 1 },
          ])
        );
        expect(result.durationComparison.length).toBeGreaterThan(0);
        expect(result.durationComparison[0].workflowType).toBeDefined();
        expect(result.durationComparison).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              workflowType: UnitResponsibleType.CONTRACT,
            }),
          ])
        );
      });

      it('applies date range filtering in getIndividualStaffDashboard', async () => {
        prismaMock.unit.findUnique.mockResolvedValue({
          id: 'unit-proc',
          dept_id: OPS_DEPT_ID,
          name: 'Procurement Unit',
          type: [UnitResponsibleType.LT100K],
        } as any);

        prismaMock.user.findFirst.mockResolvedValue({
          id: 'staff-1',
          full_name: 'Somchai Jaidee',
        } as any);

        prismaMock.holiday.findMany.mockResolvedValue([]);

        prismaMock.project.findMany
          .mockResolvedValueOnce([
            {
              procurement_type: ProcurementType.LT100K,
              procurement_unit_id: 'unit-proc',
              contract_unit_id: null,
              procurement_started_at: new Date('2026-07-01T00:00:00.000Z'),
              procurement_completed_at: new Date('2026-07-05T00:00:00.000Z'),
              contract_started_at: null,
              contract_completed_at: null,
              assignee_procurement: [{ id: 'staff-1' }],
              assignee_contract: [],
            },
          ] as any)
          .mockResolvedValueOnce([
            {
              procurement_type: ProcurementType.LT100K,
              procurement_unit_id: 'unit-proc',
              contract_unit_id: null,
              procurement_started_at: new Date('2026-07-01T00:00:00.000Z'),
              procurement_completed_at: new Date('2026-07-05T00:00:00.000Z'),
              contract_started_at: null,
              contract_completed_at: null,
              assignee_procurement: [{ id: 'staff-1' }],
              assignee_contract: [],
            },
          ] as any);

        const result = await DashboardService.getIndividualStaffDashboard(
          supplyUser,
          {
            unitId: 'unit-proc',
            targetUserId: 'staff-1',
            dateFrom: new Date('2026-06-30T17:00:00.000Z'),
            dateTo: new Date('2026-07-31T16:59:59.999Z'),
          }
        );

        expect(result.procurementMethodMetrics.total).toBe(1);
        expect(prismaMock.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              status: { not: ProjectStatus.CANCELLED },
            }),
          })
        );
      });
    });
  });
});
