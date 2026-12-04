import {
  ProcurementType,
  ProjectInstallmentStatus,
  ProjectPhaseStatus,
  ProjectStatus,
  SubmissionStatus,
  SubmissionType,
  UnitResponsibleType,
  UrgentType,
  UserRole,
} from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTRACT_UNIT_ID,
  OPS_DEPT_ID,
  PROC1_UNIT_ID,
  REGISTRATION_DEPT_ID,
} from '../utils/constant';
import { OwnProjectTab } from '../services/project/project.type';
import { prismaMock, txMock } from '../test/prisma-mock';
import {
  getAssignedProjects,
  getById,
  getDocumentSummary,
  getOwnProjects,
  getOwnProjectsTotal,
  getSummaryCards,
  getUnassignedProjectsByUnit,
  getWorkload,
  listProjects,
} from '../services/project/project-query.service';
import { ProjectFilterQuerySchema } from '../services/project/project.schema';

vi.mock('../services/storage/storage.service', () => ({
  generatePresignedDownloadUrl: vi.fn(
    async (key: string) => `https://files.test/${key}`
  ),
}));

const supplyUser = {
  id: 'head-1',
  is_delegated: false,
  delegated_by: [],
  roles: [
    { role: UserRole.HEAD_OF_DEPARTMENT, dept_id: OPS_DEPT_ID, unit_id: null },
  ],
} as any;

const externalUser = {
  id: 'rep-1',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.REPRESENTATIVE,
      dept_id: 'dept-1',
      unit_id: 'unit-request',
    },
  ],
} as any;

const registrationGeneralStaff = {
  id: 'registration-staff-1',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.GENERAL_STAFF,
      dept_id: REGISTRATION_DEPT_ID,
      unit_id: 'unit-reg',
    },
  ],
} as any;

const headUnitUser = {
  id: 'head-unit-1',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.HEAD_OF_UNIT,
      dept_id: OPS_DEPT_ID,
      unit_id: PROC1_UNIT_ID,
    },
  ],
} as any;

const staffUser = {
  id: 'staff-1',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.GENERAL_STAFF,
      dept_id: OPS_DEPT_ID,
      unit_id: PROC1_UNIT_ID,
    },
  ],
} as any;

const documentUser = {
  id: 'document-1',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.DOCUMENT_STAFF,
      dept_id: OPS_DEPT_ID,
      unit_id: null,
    },
  ],
} as any;

const financeUser = {
  id: 'finance-1',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.FINANCE_STAFF,
      dept_id: OPS_DEPT_ID,
      unit_id: null,
    },
  ],
} as any;

const unsupportedSupplyUser = {
  id: 'admin-1',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.ADMIN,
      dept_id: OPS_DEPT_ID,
      unit_id: null,
    },
  ],
} as any;

const multiRoleUser = {
  id: 'staff-1',
  is_delegated: false,
  delegated_by: [],
  roles: [
    {
      role: UserRole.GENERAL_STAFF,
      dept_id: OPS_DEPT_ID,
      unit_id: PROC1_UNIT_ID,
    },
    {
      role: UserRole.DOCUMENT_STAFF,
      dept_id: OPS_DEPT_ID,
      unit_id: null,
    },
  ],
} as any;

const projectRow = {
  id: 'project-1',
  receive_no: '2569/00001',
  title: 'Project One',
  status: ProjectStatus.IN_PROGRESS,
  budget: 1000,
  procurement_type: ProcurementType.LT100K,
  current_workflow_type: UnitResponsibleType.LT100K,
  assignee_procurement: [{ id: 'staff-1', full_name: 'Staff One' }],
  assignee_contract: [],
};

const mockOwnProjectPage = (total = 1) => {
  prismaMock.project.findMany.mockResolvedValue([projectRow]);
  prismaMock.project.count.mockResolvedValue(total);
};

const ownProjectWhere = () =>
  prismaMock.project.findMany.mock.calls.at(-1)[0].where;

const ownProjectWhereJson = () => JSON.stringify(ownProjectWhere());

describe('project-query.service', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
  });

  it('listProjects for supply users returns all projects within the default 6-month window', async () => {
    prismaMock.project.findMany.mockResolvedValue([projectRow]);
    prismaMock.project.count.mockResolvedValue(1);

    const result = await listProjects(supplyUser, 1, 10);

    expect(result.total).toBe(1);
    const where = prismaMock.project.findMany.mock.calls[0][0].where;

    expect(where.AND).toEqual([
      { created_at: { gte: new Date('2025-11-30T17:00:00.000Z') } },
    ]);
  });

  it('listProjects for external users scopes to their requesting departments', async () => {
    prismaMock.project.findMany.mockResolvedValue([]);
    prismaMock.project.count.mockResolvedValue(0);

    await listProjects(externalUser, 1, 10);

    expect(
      prismaMock.project.findMany.mock.calls[0][0].where.AND
    ).toContainEqual({
      requesting_dept_id: { in: ['dept-1'] },
    });
  });

  it('listProjects searches by contract_no and flattens contract_no in response', async () => {
    prismaMock.project.findMany.mockResolvedValue([
      {
        ...projectRow,
        contract_no: { contract_no: 'CN-2569/001' },
      },
    ]);
    prismaMock.project.count.mockResolvedValue(1);

    const result = await listProjects(supplyUser, 1, 10, {
      search: 'CN-2569/001',
    });

    expect(result.total).toBe(1);
    expect(result.data[0]).toEqual(
      expect.objectContaining({
        contract_no: { contract_no: 'CN-2569/001' },
      })
    );

    const findCall = prismaMock.project.findMany.mock.calls[0][0];
    const whereJson = JSON.stringify(findCall.where);
    expect(whereJson).toContain(
      '"contract_no":{"contract_no":{"contains":"CN-2569/001","mode":"insensitive"}}'
    );
  });

  it('listProjects sorts by contract_no relation', async () => {
    prismaMock.project.findMany.mockResolvedValue([projectRow]);
    prismaMock.project.count.mockResolvedValue(1);

    await listProjects(supplyUser, 1, 10, {
      sortBy: 'contract_no',
      sortOrder: 'asc',
    });

    const findCall = prismaMock.project.findMany.mock.calls[0][0];
    expect(findCall.orderBy).toEqual([
      { contract_no: { contract_no: 'asc' } },
      { receive_no: 'desc' },
    ]);
  });

  it('listProjects combines status, procurementStatus, and contractStatus with OR', async () => {
    prismaMock.project.findMany.mockResolvedValue([projectRow]);
    prismaMock.project.count.mockResolvedValue(1);

    await listProjects(supplyUser, 1, 10, {
      status: [ProjectStatus.WAITING_ACCEPT],
      procurementStatus: [ProjectStatus.IN_PROGRESS, ProjectStatus.REVIEW_TOR],
      contractStatus: [ProjectStatus.IN_PROGRESS],
    });

    const findCall = prismaMock.project.findMany.mock.calls[0][0];
    expect(findCall.where.AND).toContainEqual({
      OR: [
        { status: { in: [ProjectStatus.WAITING_ACCEPT] } },
        {
          AND: [
            { current_workflow_type: { not: UnitResponsibleType.CONTRACT } },
            {
              status: {
                in: [ProjectStatus.IN_PROGRESS, ProjectStatus.REVIEW_TOR],
              },
            },
          ],
        },
        {
          AND: [
            { current_workflow_type: UnitResponsibleType.CONTRACT },
            { status: { in: [ProjectStatus.IN_PROGRESS] } },
          ],
        },
      ],
    });
  });

  describe('ProjectFilterQuerySchema status validation', () => {
    it('accepts valid statuses and throws on invalid statuses', () => {
      // Valid mainStatus
      expect(() =>
        ProjectFilterQuerySchema.parse({
          status: [ProjectStatus.UNASSIGNED, ProjectStatus.CLOSED],
        })
      ).not.toThrow();

      // Invalid mainStatus (e.g. IN_PROGRESS or REVIEW_TOR is not in mainStatus)
      expect(() =>
        ProjectFilterQuerySchema.parse({
          status: [ProjectStatus.IN_PROGRESS],
        })
      ).toThrow();

      // Valid phaseStatus for procurementStatus
      expect(() =>
        ProjectFilterQuerySchema.parse({
          procurementStatus: [
            ProjectStatus.UNASSIGNED,
            ProjectStatus.REVIEW_TOR,
            ProjectStatus.IN_PROGRESS,
          ],
        })
      ).not.toThrow();

      // Invalid phaseStatus for procurementStatus (e.g. CLOSED or CANCELLED)
      expect(() =>
        ProjectFilterQuerySchema.parse({
          procurementStatus: [ProjectStatus.CLOSED],
        })
      ).toThrow();

      // Valid phaseStatus for contractStatus
      expect(() =>
        ProjectFilterQuerySchema.parse({
          contractStatus: [ProjectStatus.IN_PROGRESS],
        })
      ).not.toThrow();

      // Invalid phaseStatus for contractStatus (e.g. CANCELLED)
      expect(() =>
        ProjectFilterQuerySchema.parse({
          contractStatus: [ProjectStatus.CANCELLED],
        })
      ).toThrow();
    });
  });

  it('getById returns full project details for supply users', async () => {
    txMock.project.findUnique.mockResolvedValue({
      ...projectRow,
      description: 'Description',
      responsible_unit_id: PROC1_UNIT_ID,
      is_urgent: UrgentType.NORMAL,
      procurement_progress: {},
      contract_progress: {},
      installment_rounds: 1,
      installment_amounts: { '1': 10000 },
      budget_plans: [],
      less_no: null,
      pr_no: 'PR-1',
      po_no: null,
      contract_no: null,
      asset_code: null,
      expected_approval_date: null,
      expected_completion_procurement_date: null,
      created_at: new Date('2026-06-01T00:00:00.000Z'),
      updated_at: new Date('2026-06-01T00:00:00.000Z'),
      vendor_name: 'Vendor Co',
      vendor_email: 'vendor@example.test',
      requesting_dept: { id: 'dept-1', name: 'Dept One' },
      requesting_unit: { id: 'unit-1', name: 'Unit One' },
      creator: { id: 'creator-1', full_name: 'Creator' },
      project_cancellation: [],
    });

    const result = await getById(supplyUser, 'project-1');

    expect(result).toMatchObject({
      id: 'project-1',
      installment_amounts: { '1': 10000 },
      requester: {
        dept_id: 'dept-1',
        unit_id: 'unit-1',
      },
      vendor: {
        name: 'Vendor Co',
        email: 'vendor@example.test',
      },
    });
  });

  it('getUnassignedProjectsByUnit returns projects from only the current budget year', async () => {
    prismaMock.project.findMany.mockResolvedValue([projectRow]);
    prismaMock.project.count.mockResolvedValue(1);

    const result = await getUnassignedProjectsByUnit(supplyUser, PROC1_UNIT_ID);

    expect(result.total).toBe(1);
    expect(prismaMock.project.findMany.mock.calls[0][0].where).toMatchObject({
      status: ProjectStatus.UNASSIGNED,
      responsible_unit_id: PROC1_UNIT_ID,
      receive_no: { startsWith: '2569/' },
    });
    expect(prismaMock.project.count.mock.calls[0][0].where).toEqual(
      prismaMock.project.findMany.mock.calls[0][0].where
    );
  });

  it('getUnassignedProjectsByUnit rolls over the budget year in October Bangkok time', async () => {
    vi.setSystemTime(new Date('2026-09-30T17:00:00.000Z'));
    prismaMock.project.findMany.mockResolvedValue([]);
    prismaMock.project.count.mockResolvedValue(0);

    await getUnassignedProjectsByUnit(supplyUser, PROC1_UNIT_ID);

    expect(
      prismaMock.project.findMany.mock.calls[0][0].where.receive_no
    ).toEqual({ startsWith: '2570/' });
  });

  it('getAssignedProjects returns staff-assigned projects with flattened assignee data', async () => {
    prismaMock.project.findMany.mockResolvedValue([projectRow]);
    prismaMock.project.count.mockResolvedValue(1);

    const result = await getAssignedProjects(staffUser, new Date('2026-06-01'));

    expect((result.data[0] as any).assignee).toEqual([
      { id: 'staff-1', full_name: 'Staff One' },
    ]);
    expect(prismaMock.project.findMany.mock.calls[0][0].where.AND).toEqual(
      expect.arrayContaining([
        {
          OR: [
            { assignee_procurement: { some: { id: 'staff-1' } } },
            { assignee_contract: { some: { id: 'staff-1' } } },
          ],
        },
      ])
    );
  });

  it('getAssignedProjects allows proc head to see projects even if current_workflow_type is CONTRACT and shows proc assignee', async () => {
    prismaMock.unit.findMany.mockResolvedValue([
      { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
    ]);
    const contractPhaseProject = {
      ...projectRow,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      procurement_unit_id: PROC1_UNIT_ID,
      contract_unit_id: 'CONTRACT_UNIT_ID',
      assignee_procurement: [{ id: 'staff-1', full_name: 'Proc Staff' }],
      assignee_contract: [{ id: 'staff-2', full_name: 'Contract Staff' }],
    };
    prismaMock.project.findMany.mockResolvedValue([contractPhaseProject]);
    prismaMock.project.count.mockResolvedValue(1);

    const result = await getAssignedProjects(
      headUnitUser,
      new Date('2026-06-01')
    );

    expect((result.data[0] as any).assignee).toEqual([
      { id: 'staff-2', full_name: 'Contract Staff' },
    ]);
    expect(prismaMock.project.findMany.mock.calls[0][0].where.AND).toEqual(
      expect.arrayContaining([
        {
          OR: [
            { responsible_unit_id: { in: [PROC1_UNIT_ID] } },
            { procurement_unit_id: { in: [PROC1_UNIT_ID] } },
          ],
        },
      ])
    );
  });

  describe('getOwnProjects role tabs', () => {
    it('combines general staff tab conditions on the all tab', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(staffUser, 1, 10, { tab: OwnProjectTab.ALL });

      expect(ownProjectWhere().OR).toHaveLength(5);
      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.WAITING_ACCEPT}"`
      );
      expect(ownProjectWhereJson()).toContain(
        '"assignee_procurement":{"some":{"id":"staff-1"}}'
      );
    });

    it('filters general staff waiting_accept by project status and maps response status', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      const result = await getOwnProjects(staffUser, 1, 10, {
        tab: OwnProjectTab.WAITING_ACCEPT,
      });

      expect(ownProjectWhere()).toMatchObject({
        AND: [expect.any(Object), { status: ProjectStatus.WAITING_ACCEPT }],
      });
      expect(result.data[0].status).toBe('WAITING_ACCEPT');
      expect((result.data[0] as any).assignee).toEqual([
        { id: 'staff-1', full_name: 'Staff One' },
      ]);
    });

    it('maps contract assignee when current_workflow_type is CONTRACT', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      prismaMock.project.findMany.mockResolvedValue([
        {
          ...projectRow,
          current_workflow_type: UnitResponsibleType.CONTRACT,
          assignee_procurement: [{ id: 'staff-1', full_name: 'Staff One' }],
          assignee_contract: [
            { id: 'contract-staff-1', full_name: 'Contract Staff' },
          ],
        },
      ]);
      prismaMock.project.count.mockResolvedValue(1);

      const result = await getOwnProjects(staffUser, 1, 10, {
        tab: OwnProjectTab.ALL,
      });

      expect((result.data[0] as any).assignee).toEqual([
        { id: 'contract-staff-1', full_name: 'Contract Staff' },
      ]);
    });

    it('filters general staff need_action to active work or completed procurement handoff', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(staffUser, 1, 10, {
        tab: OwnProjectTab.NEED_ACTION,
      });

      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.REVIEW_TOR}"`
      );
      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.IN_PROGRESS}"`
      );
      expect(ownProjectWhereJson()).toContain(
        '"path":["GENERAL_STAFF","status"]'
      );
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.IN_PROGRESS}"`
      );
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.NOT_STARTED}"`
      );
      expect(ownProjectWhereJson()).toContain(
        '"path":["HEAD_OF_UNIT","status"]'
      );
      expect(ownProjectWhereJson()).toContain(
        '"path":["DOCUMENT_STAFF","status"]'
      );
      expect(ownProjectWhereJson()).not.toContain(
        `"equals":"${ProjectPhaseStatus.REJECTED}"`
      );
    });

    it('filters general staff rejected tab to rejected own progress', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(staffUser, 1, 10, { tab: OwnProjectTab.REJECTED });

      expect(ownProjectWhereJson()).toContain(
        '"path":["GENERAL_STAFF","status"]'
      );
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.REJECTED}"`
      );
      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.IN_PROGRESS}"`
      );
    });

    it('includes contract assignee clause for general staff in procurement unit', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(staffUser, 1, 10, { tab: OwnProjectTab.ALL });

      expect(ownProjectWhereJson()).toContain(
        `"current_workflow_type":"${UnitResponsibleType.CONTRACT}"`
      );
      expect(ownProjectWhereJson()).toContain(
        '"assignee_contract":{"some":{"id":"staff-1"}}'
      );
    });

    it('combines head-of-unit tab conditions on the all tab', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(headUnitUser, 1, 10, { tab: OwnProjectTab.ALL });

      expect(ownProjectWhere().OR).toHaveLength(3);
      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.WAITING_CANCEL}"`
      );
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.WAITING_APPROVAL}"`
      );
      expect(ownProjectWhereJson()).toContain(
        '"responsible_unit_id":"UNIT-PROC-1"'
      );
    });

    it('filters head-of-unit waiting_approval to own progress approval state', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(headUnitUser, 1, 10, {
        tab: OwnProjectTab.WAITING_APPROVAL,
      });

      expect(ownProjectWhereJson()).toContain(
        '"path":["HEAD_OF_UNIT","status"]'
      );
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.WAITING_APPROVAL}"`
      );
      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.IN_PROGRESS}"`
      );
    });

    it('filters head of contract unit waiting_approval across all CONTRACT projects', async () => {
      const headContractUser = {
        id: 'head-contract-1',
        is_delegated: false,
        delegated_by: [],
        roles: [
          {
            role: UserRole.HEAD_OF_UNIT,
            dept_id: OPS_DEPT_ID,
            unit_id: CONTRACT_UNIT_ID,
          },
        ],
      } as any;

      prismaMock.unit.findMany.mockResolvedValue([
        { id: CONTRACT_UNIT_ID, type: [UnitResponsibleType.CONTRACT] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(headContractUser, 1, 10, {
        tab: OwnProjectTab.WAITING_APPROVAL,
      });

      expect(ownProjectWhereJson()).toContain(
        `"current_workflow_type":"${UnitResponsibleType.CONTRACT}"`
      );
      expect(ownProjectWhereJson()).not.toContain(
        `"responsible_unit_id":"${CONTRACT_UNIT_ID}"`
      );
    });

    it('filters head-of-unit waiting_cancel by project status', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(headUnitUser, 1, 10, {
        tab: OwnProjectTab.WAITING_CANCEL,
      });

      expect(ownProjectWhere()).toMatchObject({
        AND: [expect.any(Object), { status: ProjectStatus.WAITING_CANCEL }],
      });
    });

    it('filters document staff proposal and signature tabs by own progress', async () => {
      mockOwnProjectPage();

      await getOwnProjects(documentUser, 1, 10, {
        tab: OwnProjectTab.WAITING_PROPOSAL,
      });
      expect(ownProjectWhereJson()).toContain(
        '"path":["DOCUMENT_STAFF","status"]'
      );
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.WAITING_PROPOSAL}"`
      );

      prismaMock.project.findMany.mockClear();
      prismaMock.project.count.mockClear();
      mockOwnProjectPage();

      await getOwnProjects(documentUser, 1, 10, {
        tab: OwnProjectTab.WAITING_SIGNATURE,
      });
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.WAITING_SIGNATURE}"`
      );
      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.IN_PROGRESS}"`
      );
    });

    it('filters general staff waiting_others to completed work awaiting another role', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(staffUser, 1, 10, {
        tab: OwnProjectTab.WAITING_OTHERS,
      });

      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.COMPLETED}"`
      );
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.WAITING_APPROVAL}"`
      );
      expect(ownProjectWhereJson()).toContain(
        '"path":["HEAD_OF_UNIT","status"]'
      );
      expect(ownProjectWhereJson()).toContain(
        '"path":["DOCUMENT_STAFF","status"]'
      );
      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.IN_PROGRESS}"`
      );
    });

    it('filters head-of-unit waiting_others to a rejected general staff project', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(headUnitUser, 1, 10, {
        tab: OwnProjectTab.WAITING_OTHERS,
      });

      expect(ownProjectWhereJson()).toContain(
        '"path":["GENERAL_STAFF","status"]'
      );
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.REJECTED}"`
      );
      expect(ownProjectWhereJson()).toContain(
        '"path":["HEAD_OF_UNIT","status"]'
      );
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.NOT_STARTED}"`
      );
    });

    it('returns no waiting_others rows for finance-only users', async () => {
      mockOwnProjectPage(0);

      await getOwnProjects(financeUser, 1, 10, {
        tab: OwnProjectTab.WAITING_OTHERS,
      });

      expect(ownProjectWhere()).toEqual({ id: { in: [] } });
    });

    it('returns no waiting_others rows for document-staff-only users', async () => {
      mockOwnProjectPage(0);

      await getOwnProjects(documentUser, 1, 10, {
        tab: OwnProjectTab.WAITING_OTHERS,
      });

      expect(ownProjectWhere()).toEqual({ id: { in: [] } });
    });

    it('applies shared urgent tabs within role scopes and unions multi-role users', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(multiRoleUser, 1, 10, {
        tab: OwnProjectTab.URGENT,
      });

      expect(ownProjectWhere().OR).toHaveLength(2);
      expect(ownProjectWhereJson()).toContain(
        `"is_urgent":{"not":"${UrgentType.NORMAL}"}`
      );
      expect(ownProjectWhereJson()).toContain(
        '"assignee_procurement":{"some":{"id":"staff-1"}}'
      );
    });

    it('returns an empty page for unsupported supply roles', async () => {
      mockOwnProjectPage(0);

      await getOwnProjects(unsupportedSupplyUser, 1, 10, {
        tab: OwnProjectTab.ALL,
      });

      expect(ownProjectWhere()).toEqual({ id: { in: [] } });
    });

    it('filters finance export tab to active contract projects with pending export rows', async () => {
      mockOwnProjectPage();

      await getOwnProjects(financeUser, 1, 10, {
        tab: OwnProjectTab.WAITING_FINANCE_EXPORT,
      });

      expect(ownProjectWhere()).toEqual({
        AND: [
          { status: ProjectStatus.IN_PROGRESS },
          { current_workflow_type: UnitResponsibleType.CONTRACT },
          {
            project_installments: {
              some: {
                status: ProjectInstallmentStatus.WAITING_EXPORT,
              },
              none: {
                status: ProjectInstallmentStatus.REQUEST_EDIT,
              },
            },
          },
        ],
      });
    });

    it('combines document and finance tab conditions on their all tabs', async () => {
      mockOwnProjectPage();

      await getOwnProjects(documentUser, 1, 10, { tab: OwnProjectTab.ALL });
      expect(ownProjectWhere().OR).toHaveLength(2);
      expect(ownProjectWhereJson()).toContain(
        `"equals":"${ProjectPhaseStatus.WAITING_PROPOSAL}"`
      );

      prismaMock.project.findMany.mockClear();
      prismaMock.project.count.mockClear();
      mockOwnProjectPage();

      await getOwnProjects(financeUser, 1, 10, { tab: OwnProjectTab.ALL });
      expect(ownProjectWhere().OR).toHaveLength(3);
      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.WAITING_CLOSE}"`
      );
    });

    it('filters urgent tab by combining the role action tabs with is_urgent status', async () => {
      mockOwnProjectPage();

      await getOwnProjects(financeUser, 1, 10, { tab: OwnProjectTab.URGENT });
      expect(ownProjectWhere().AND).toBeDefined();
      expect(ownProjectWhereJson()).toContain(
        `"is_urgent":{"not":"${UrgentType.NORMAL}"}`
      );
      expect(ownProjectWhereJson()).toContain(
        `"status":"${ProjectStatus.WAITING_CLOSE}"`
      );
    });

    it('filters finance close tab to projects with WAITING_CLOSE status', async () => {
      prismaMock.project.findMany.mockResolvedValueOnce([projectRow]);
      prismaMock.project.count.mockResolvedValue(1);

      await getOwnProjects(financeUser, 1, 10, {
        tab: OwnProjectTab.WAITING_CLOSE_PROJECT,
      });

      expect(ownProjectWhere()).toEqual({
        status: ProjectStatus.WAITING_CLOSE,
      });
    });

    it('filters completed tab without date restrictions when dates are omitted', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      const result = await getOwnProjects(staffUser, 1, 10, {
        tab: OwnProjectTab.COMPLETED,
      });

      expect(result.data[0].status).toBe('COMPLETED');
    });

    it('filters completed tab with dateFrom and dateTo across workflow types', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(staffUser, 1, 10, {
        tab: OwnProjectTab.COMPLETED,
        dateFrom: new Date('2026-01-01'),
        dateTo: new Date('2026-01-31'),
      });

      expect(ownProjectWhereJson()).toContain('"procurement_completed_at"');
      expect(ownProjectWhereJson()).toContain('"contract_completed_at"');
    });

    it('includes procurement completed projects forwarded to CONTRACT in completed tab for procurement staff', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(staffUser, 1, 10, {
        tab: OwnProjectTab.COMPLETED,
      });

      expect(ownProjectWhereJson()).toContain(
        '"assignee_procurement":{"some":{"id":"staff-1"}}'
      );
      expect(ownProjectWhereJson()).toContain(
        '"procurement_completed_at":{"not":null}'
      );
      expect(ownProjectWhereJson()).toContain(
        '"current_workflow_type":"CONTRACT"'
      );
    });

    it('applies search query filter on receive_no, title, and assignees', async () => {
      prismaMock.unit.findMany.mockResolvedValue([
        { id: PROC1_UNIT_ID, type: [UnitResponsibleType.LT100K] },
      ]);
      mockOwnProjectPage();

      await getOwnProjects(staffUser, 1, 10, {
        tab: OwnProjectTab.ALL,
        search: 'Project Alpha',
      });

      expect(ownProjectWhereJson()).toContain(
        '"receive_no":{"contains":"Project Alpha","mode":"insensitive"}'
      );
      expect(ownProjectWhereJson()).toContain(
        '"title":{"contains":"Project Alpha","mode":"insensitive"}'
      );
      expect(ownProjectWhereJson()).toContain('"assignee_procurement"');
      expect(ownProjectWhereJson()).toContain('"assignee_contract"');
      expect(ownProjectWhereJson()).toContain('"contract_no"');
    });

    describe('getOwnProjectsTotal', () => {
      it('returns project counts per tab for finance user', async () => {
        prismaMock.project.count.mockResolvedValue(3);

        const totals = await getOwnProjectsTotal(financeUser);

        expect(totals).toEqual({
          all: 3,
          waiting_finance_export: 3,
          waiting_edit: 3,
          waiting_close_project: 3,
          urgent: 3,
        });
      });

      it('returns empty object for user with no supply roles', async () => {
        const totals = await getOwnProjectsTotal(unsupportedSupplyUser);
        expect(totals).toEqual({});
      });
    });
  });

  it('getWorkload for head-of-department returns all units with staff workload', async () => {
    prismaMock.unit.findMany.mockResolvedValue([
      {
        id: PROC1_UNIT_ID,
        name: 'Procurement 1',
        type: [UnitResponsibleType.LT100K],
      },
    ]);
    prismaMock.project.findMany.mockResolvedValue([
      {
        responsible_unit_id: PROC1_UNIT_ID,
        current_workflow_type: UnitResponsibleType.LT100K,
        assignee_procurement: [{ id: 'staff-1', full_name: 'Staff One' }],
        assignee_contract: [],
      },
    ]);

    const result = await getWorkload(supplyUser);

    expect(result).toMatchObject({
      role: UserRole.HEAD_OF_DEPARTMENT,
      units: [
        {
          unit_id: PROC1_UNIT_ID,
          staff: [{ user_id: 'staff-1', full_name: 'Staff One', workload: 1 }],
        },
      ],
    });
  });

  it('getWorkload for head-of-unit users returns own unit workload only', async () => {
    prismaMock.unit.findUnique.mockResolvedValue({
      id: PROC1_UNIT_ID,
      name: 'Procurement 1',
    });
    prismaMock.project.findMany.mockResolvedValue([
      {
        current_workflow_type: UnitResponsibleType.CONTRACT,
        assignee_procurement: [],
        assignee_contract: [{ id: 'staff-2', full_name: 'Staff Two' }],
      },
    ]);

    const result = await getWorkload(headUnitUser);

    expect(result).toMatchObject({
      role: UserRole.HEAD_OF_UNIT,
      unit_id: PROC1_UNIT_ID,
      staff: [{ user_id: 'staff-2', full_name: 'Staff Two', workload: 1 }],
    });
  });

  it('getSummaryCards returns supply counts with unassigned and waiting accept', async () => {
    prismaMock.project.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(5);

    const result = await getSummaryCards(supplyUser);

    expect(result).toMatchObject({
      role: 'SUPPLY',
      total: 10,
      UNASSIGNED: 2,
      WAITING_ACCEPT: 3,
      URGENT: 5,
    });
  });

  it('getSummaryCards returns external counts scoped to the user department', async () => {
    prismaMock.project.count
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1);

    const result = await getSummaryCards(externalUser);

    expect(result).toMatchObject({
      role: 'EXTERNAL',
      total: 5,
      NOT_STARTED: 1,
      IN_PROGRESS: 2,
      URGENT: 1,
    });
    expect(prismaMock.project.count.mock.calls[0][0]).toEqual({
      where: { requesting_dept_id: { in: ['dept-1'] } },
    });
  });

  it('getSummaryCards returns global external counts for DEPT-REG general staff', async () => {
    prismaMock.project.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(5);

    const result = await getSummaryCards(registrationGeneralStaff);

    expect(result).toMatchObject({
      role: 'EXTERNAL',
      total: 10,
      NOT_STARTED: 2,
      IN_PROGRESS: 4,
      URGENT: 5,
    });
    expect(prismaMock.project.count.mock.calls[0][0]).toEqual({ where: {} });
  });

  it('getSummaryCards applies date range and deptId filters for supply user', async () => {
    prismaMock.project.count
      .mockResolvedValueOnce(6)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0);

    const dateFrom = new Date('2026-10-01T00:00:00.000Z');
    const dateTo = new Date('2027-09-30T00:00:00.000Z');

    const result = await getSummaryCards(supplyUser, {
      dateFrom,
      dateTo,
      deptId: 'dept-99',
    });

    expect(result).toMatchObject({
      role: 'SUPPLY',
      total: 6,
      UNASSIGNED: 1,
      WAITING_ACCEPT: 1,
    });

    const firstCallWhere = prismaMock.project.count.mock.calls[0][0].where;
    expect(firstCallWhere).toEqual({
      AND: [
        {
          created_at: {
            gte: expect.any(Date),
            lte: expect.any(Date),
          },
        },
        { requesting_dept_id: 'dept-99' },
      ],
    });
  });

  it('getSummaryCards scopes deptId correctly for external user', async () => {
    prismaMock.project.count
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);

    // When external user (dept-1) filters by allowed dept-1
    await getSummaryCards(externalUser, { deptId: 'dept-1' });
    expect(prismaMock.project.count.mock.calls[0][0].where).toEqual({
      requesting_dept_id: 'dept-1',
    });

    prismaMock.project.count.mockClear();
    prismaMock.project.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);

    // When external user (dept-1) filters by unauthorized dept-2
    await getSummaryCards(externalUser, { deptId: 'dept-2' });
    expect(prismaMock.project.count.mock.calls[0][0].where).toEqual({
      id: { in: [] },
    });
  });

  describe('getDocumentSummary', () => {
    it('throws ForbiddenError if the user does not have access to the project', async () => {
      prismaMock.project.count.mockResolvedValue(0);

      await expect(
        getDocumentSummary(externalUser, 'project-1')
      ).rejects.toThrowError('You do not have access to this project');
    });

    it('returns empty document lists for all steps if no submissions exist', async () => {
      prismaMock.project.count.mockResolvedValue(1);
      prismaMock.project.findUniqueOrThrow.mockResolvedValue({
        procurement_type: ProcurementType.LT100K,
        installment_rounds: 1,
      });
      prismaMock.projectSubmission.findMany.mockResolvedValue([]);

      const result = await getDocumentSummary(supplyUser, 'project-1');

      expect(result.procurement).toHaveLength(5);
      expect(result.contract).toHaveLength(1);
      expect(result.contract[0]).toMatchObject({
        installment_no: 1,
        steps: expect.any(Array),
      });

      expect(result.procurement[0]).toMatchObject({
        step_order: 0,
        step_status: 'NOT_STARTED',
        documents: [],
      });
    });

    it('returns approved (COMPLETED) submission documents when they exist, even if there are later non-completed rounds', async () => {
      prismaMock.project.count.mockResolvedValue(1);
      prismaMock.project.findUniqueOrThrow.mockResolvedValue({
        procurement_type: ProcurementType.LT100K,
        installment_rounds: 1,
      });

      prismaMock.projectSubmission.findMany.mockResolvedValue([
        {
          id: 'sub-round-2',
          workflow_type: UnitResponsibleType.LT100K,
          step_order: 1,
          submission_round: 2,
          status: SubmissionStatus.WAITING_APPROVAL,
          submission_type: SubmissionType.STAFF,
          documents: [
            { field_key: 'prop', file_name: 'round2.pdf', file_path: 'r2.pdf' },
          ],
        },
        {
          id: 'sub-round-1',
          workflow_type: UnitResponsibleType.LT100K,
          step_order: 1,
          submission_round: 1,
          status: SubmissionStatus.COMPLETED,
          submission_type: SubmissionType.STAFF,
          documents: [
            {
              field_key: 'prop',
              file_name: 'round1-completed.pdf',
              file_path: 'r1.pdf',
            },
          ],
        },
      ] as any);

      const result = await getDocumentSummary(supplyUser, 'project-1');

      expect(result.procurement[1].step_status).toBe(
        SubmissionStatus.WAITING_APPROVAL
      );
      expect(result.procurement[1].documents).toHaveLength(1);
      expect(result.procurement[1].documents[0]).toMatchObject({
        file_name: 'round1-completed.pdf',
        download_url: 'https://files.test/r1.pdf',
      });
    });

    it('falls back to latest submission documents if no COMPLETED submission exists for a step', async () => {
      prismaMock.project.count.mockResolvedValue(1);
      prismaMock.project.findUniqueOrThrow.mockResolvedValue({
        procurement_type: ProcurementType.LT100K,
        installment_rounds: 1,
      });

      prismaMock.projectSubmission.findMany.mockResolvedValue([
        {
          id: 'sub-round-1',
          workflow_type: UnitResponsibleType.LT100K,
          step_order: 1,
          submission_round: 1,
          status: SubmissionStatus.WAITING_APPROVAL,
          submission_type: SubmissionType.STAFF,
          documents: [
            {
              field_key: 'prop',
              file_name: 'round1-latest.pdf',
              file_path: 'r1.pdf',
            },
          ],
        },
      ] as any);

      const result = await getDocumentSummary(supplyUser, 'project-1');

      expect(result.procurement[1].step_status).toBe(
        SubmissionStatus.WAITING_APPROVAL
      );
      expect(result.procurement[1].documents).toHaveLength(1);
      expect(result.procurement[1].documents[0]).toMatchObject({
        file_name: 'round1-latest.pdf',
        download_url: 'https://files.test/r1.pdf',
      });
    });

    it('groups contract document summary by installment', async () => {
      prismaMock.project.count.mockResolvedValue(1);
      prismaMock.project.findUniqueOrThrow.mockResolvedValue({
        procurement_type: ProcurementType.LT100K,
        installment_rounds: 2,
      });

      prismaMock.projectSubmission.findMany.mockResolvedValue([
        {
          id: 'contract-installment-2',
          workflow_type: UnitResponsibleType.CONTRACT,
          installment_no: 2,
          step_order: 2,
          submission_round: 1,
          status: SubmissionStatus.COMPLETED,
          submission_type: SubmissionType.VENDOR,
          documents: [
            {
              field_key: 'invoice',
              file_name: 'installment-2.pdf',
              file_path: 'i2.pdf',
            },
          ],
        },
      ] as any);

      const result = await getDocumentSummary(supplyUser, 'project-1');

      expect(result.contract).toHaveLength(2);
      expect(result.contract[1]).toMatchObject({
        installment_no: 2,
      });
      expect(result.contract[1].steps[1]).toMatchObject({
        installment_no: 2,
        step_order: 2,
        step_status: SubmissionStatus.COMPLETED,
      });
    });
  });
});
