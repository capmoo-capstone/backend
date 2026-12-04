import {
  BadRequestError,
  NotFoundError,
  BatchOperationError,
} from '../utils/errors';
import {
  ProcurementType,
  ProjectStatus,
  UnitResponsibleType,
  UrgentType,
} from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { txMock } from '../test/prisma-mock';
import {
  GetNewContractNumberSchema,
  UpdateProjectSchema,
} from '../services/project/project.schema';
import {
  cancelContractNumber,
  createManualContractNumber,
  createProject,
  generateContractNumber,
  importProjects,
  updateProjectData,
} from '../services/project/project-data.service';

const user = {
  id: 'user-1',
  full_name: 'Procurement Staff',
  roles: [{ role: 'SUPER_ADMIN' }],
} as any;

const createProjectDto = (overrides = {}) =>
  ({
    title: 'New procurement',
    description: 'Office supplies',
    budget: 1000,
    procurement_type: ProcurementType.LT100K,
    requesting_dept_id: 'dept-1',
    requesting_unit_id: 'unit-request',
    pr_no: 'PR-1',
    less_no: 'LESS-1',
    budget_year: 2569,
    budget_plan_id: ['budget-1'],
    ...overrides,
  }) as any;

const mockResponsibleUnit = () => {
  txMock.unit.findMany.mockResolvedValue([
    { id: 'unit-proc-1', type: [UnitResponsibleType.LT100K] },
  ]);
};

describe('project-data.service', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
  });

  it('createProject creates a project with an advisory lock, receive number, and responsible unit', async () => {
    txMock.project.findFirst.mockResolvedValue(null);
    txMock.budgetPlan.findMany.mockResolvedValue([{ id: 'budget-1' }]);
    txMock.project.count.mockResolvedValue(4);
    mockResponsibleUnit();
    txMock.project.create.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.UNASSIGNED,
      receive_no: '2569/00005',
      responsible_unit_id: 'unit-proc-1',
    });

    const result = await createProject(user, createProjectDto());

    expect(result.receive_no).toBe('2569/00005');
    expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(txMock.$executeRaw.mock.calls[0][0][0]).toContain(
      'project_creation_lock'
    );
    expect(txMock.project.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          receive_no: '2569/00005',
          responsible_unit_id: 'unit-proc-1',
          procurement_unit_id: 'unit-proc-1',
          status: ProjectStatus.UNASSIGNED,
          created_by: user.id,
        }),
      })
    );
    expect(txMock.budgetPlan.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['budget-1'] } },
      data: { project_id: 'project-1' },
    });
  });

  it('importProjects assigns sequential receive numbers per fiscal year under one advisory lock', async () => {
    txMock.project.findFirst.mockResolvedValue(null);
    txMock.project.count.mockResolvedValue(10);
    mockResponsibleUnit();
    txMock.project.createManyAndReturn.mockResolvedValue([
      { id: 'project-1', receive_no: '2569/00011' },
      { id: 'project-2', receive_no: '2569/00012' },
    ]);

    const result = await importProjects(user, [
      createProjectDto({ title: 'A', pr_no: 'PR-A', less_no: 'LESS-A' }),
      createProjectDto({ title: 'B', pr_no: 'PR-B', less_no: 'LESS-B' }),
    ]);

    expect(result.total).toBe(2);
    expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(txMock.project.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            receive_no: '2569/00011',
            procurement_unit_id: 'unit-proc-1',
          }),
          expect.objectContaining({
            receive_no: '2569/00012',
            procurement_unit_id: 'unit-proc-1',
          }),
        ],
      })
    );
  });

  it('updateProjectData updates project fields and records history', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Old title',
      pr_no: 'OLD-PR',
      less_no: 'OLD-LESS',
    });
    txMock.project.findFirst.mockResolvedValue(null);
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      title: 'New title',
    });

    const result = await updateProjectData(user, {
      id: 'project-1',
      updateData: { title: 'New title', budget_plan_id: ['budget-2'] },
    } as any);

    expect(result.title).toBe('New title');
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: { title: 'New title' },
    });
    expect(txMock.projectHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          old_value: { title: 'Old title' },
          new_value: { title: 'New title' },
          changed_by: user.id,
        }),
      })
    );
  });

  it('updateProjectData supports updating procurement_type, less_no, expected_approval_date, and is_urgent when UNASSIGNED with no submissions', async () => {
    const oldDate = new Date('2026-07-01T00:00:00.000Z');
    const newDate = new Date('2026-08-01T00:00:00.000Z');

    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.UNASSIGNED,
      procurement_type: ProcurementType.LT100K,
      current_workflow_type: UnitResponsibleType.LT100K,
      responsible_unit_id: 'unit-proc-1',
      procurement_unit_id: 'unit-proc-1',
      less_no: 'LESS-OLD',
      expected_approval_date: oldDate,
      is_urgent: UrgentType.NORMAL,
    });
    txMock.projectSubmission.count.mockResolvedValue(0);
    txMock.unit.findMany.mockResolvedValue([
      { id: 'unit-selection-1', type: [UnitResponsibleType.SELECTION] },
    ]);
    txMock.project.findFirst.mockResolvedValue(null);
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.UNASSIGNED,
      procurement_type: ProcurementType.SELECTION,
      current_workflow_type: UnitResponsibleType.SELECTION,
      responsible_unit_id: 'unit-selection-1',
      procurement_unit_id: 'unit-selection-1',
      less_no: 'LESS-NEW',
      expected_approval_date: newDate,
      is_urgent: UrgentType.VERY_URGENT,
    });

    const parsed = UpdateProjectSchema.parse({
      id: '11111111-1111-4111-a111-111111111111',
      updateData: {
        procurement_type: ProcurementType.SELECTION,
        less_no: 'LESS-NEW',
        expected_approval_date: '2026-08-01T00:00:00',
        is_urgent: UrgentType.VERY_URGENT,
      },
    });

    const result = await updateProjectData(user, {
      id: 'project-1',
      updateData: parsed.updateData,
    });

    expect(result.procurement_type).toBe(ProcurementType.SELECTION);
    expect(result.less_no).toBe('LESS-NEW');
    expect(result.is_urgent).toBe(UrgentType.VERY_URGENT);
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: expect.objectContaining({
        expected_approval_date: expect.any(Date),
        procurement_type: ProcurementType.SELECTION,
        responsible_unit_id: 'unit-selection-1',
        procurement_unit_id: 'unit-selection-1',
        current_workflow_type: UnitResponsibleType.SELECTION,
        assignee_procurement: { set: [] },
        status: ProjectStatus.UNASSIGNED,
        less_no: 'LESS-NEW',
        is_urgent: UrgentType.VERY_URGENT,
      }),
    });
    expect(txMock.projectHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          old_value: expect.objectContaining({
            expected_approval_date: expect.any(String),
            procurement_type: ProcurementType.LT100K,
            responsible_unit_id: 'unit-proc-1',
            procurement_unit_id: 'unit-proc-1',
            less_no: 'LESS-OLD',
            is_urgent: UrgentType.NORMAL,
          }),
          new_value: expect.objectContaining({
            expected_approval_date: expect.any(String),
            less_no: 'LESS-NEW',
            is_urgent: UrgentType.VERY_URGENT,
            procurement_type: ProcurementType.SELECTION,
            responsible_unit_id: 'unit-selection-1',
            procurement_unit_id: 'unit-selection-1',
            current_workflow_type: UnitResponsibleType.SELECTION,
            assignee_procurement: [],
            status: ProjectStatus.UNASSIGNED,
          }),
          changed_by: user.id,
        }),
      })
    );
  });

  it('automatically removes assignee_procurement and resets status to UNASSIGNED when procurement_type is updated on an assigned project', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.WAITING_ACCEPT,
      procurement_type: ProcurementType.LT100K,
      current_workflow_type: UnitResponsibleType.LT100K,
      responsible_unit_id: 'unit-proc-1',
      procurement_unit_id: 'unit-proc-1',
      procurement_completed_at: null,
      assignee_procurement: [{ id: 'staff-1', full_name: 'Somchai' }],
    });
    txMock.unit.findMany.mockResolvedValue([
      { id: 'unit-selection-1', type: [UnitResponsibleType.SELECTION] },
    ]);
    txMock.project.findFirst.mockResolvedValue(null);
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.UNASSIGNED,
      procurement_type: ProcurementType.SELECTION,
      current_workflow_type: UnitResponsibleType.SELECTION,
      responsible_unit_id: 'unit-selection-1',
      procurement_unit_id: 'unit-selection-1',
    });

    const result = await updateProjectData(user, {
      id: 'project-1',
      updateData: {
        procurement_type: ProcurementType.SELECTION,
      },
    } as any);

    expect(result.procurement_type).toBe(ProcurementType.SELECTION);
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: expect.objectContaining({
        procurement_type: ProcurementType.SELECTION,
        responsible_unit_id: 'unit-selection-1',
        procurement_unit_id: 'unit-selection-1',
        current_workflow_type: UnitResponsibleType.SELECTION,
        assignee_procurement: { set: [] },
        status: ProjectStatus.UNASSIGNED,
      }),
    });
  });

  it('rejects updating procurement_type when project is in contract phase or closed', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.IN_PROGRESS,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      procurement_type: ProcurementType.LT100K,
      procurement_completed_at: new Date('2026-07-01'),
    });

    await expect(
      updateProjectData(user, {
        id: 'project-1',
        updateData: {
          procurement_type: ProcurementType.SELECTION,
        },
      } as any)
    ).rejects.toThrow(BadRequestError);
  });

  it('allows installment-round updates during CONTRACT before the first export', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.CONTRACT,
      installment_rounds: 1,
    });
    txMock.projectInstallment.count.mockResolvedValue(0);
    txMock.project.findFirst.mockResolvedValue(null);
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      installment_rounds: 2,
    });

    const result = await updateProjectData(user, {
      id: 'project-1',
      updateData: { installment_rounds: 2 },
    } as any);

    expect(result.installment_rounds).toBe(2);
    expect(txMock.projectInstallment.count).toHaveBeenCalledWith({
      where: { project_id: 'project-1' },
    });
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: { installment_rounds: 2 },
    });
  });

  it('rejects installment-round updates before CONTRACT or after an export exists', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.LT100K,
    });

    await expect(
      updateProjectData(user, {
        id: 'project-1',
        updateData: { installment_rounds: 2 },
      } as any)
    ).rejects.toBeInstanceOf(BadRequestError);

    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.CONTRACT,
    });
    txMock.projectInstallment.count.mockResolvedValue(1);

    await expect(
      updateProjectData(user, {
        id: 'project-1',
        updateData: { installment_rounds: 2 },
      } as any)
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('rejects duplicate PR numbers inside one import request with Batch Operation Error', async () => {
    mockResponsibleUnit();
    try {
      await importProjects(user, [
        createProjectDto({ pr_no: 'PR-DUP', less_no: 'L1' }),
        createProjectDto({ pr_no: 'PR-DUP', less_no: 'L2' }),
      ]);
      expect.fail('Expected importProjects to throw BatchOperationError');
    } catch (err: any) {
      expect(err).toBeInstanceOf(BatchOperationError);
      expect(err.statusCode).toBe(400);
      expect(err.message).toBe('Batch Operation Error');
      expect(err.error).toEqual([{ code: 'DUPLICATE_PR_NO', id: ['PR-DUP'] }]);
    }
  });

  it('rejects duplicate PO numbers inside one import request with Batch Operation Error', async () => {
    mockResponsibleUnit();
    try {
      await importProjects(user, [
        createProjectDto({
          pr_no: 'PR-PO-1',
          less_no: 'L-PO-1',
          po_no: 'PO-DUP',
        }),
        createProjectDto({
          pr_no: 'PR-PO-2',
          less_no: 'L-PO-2',
          po_no: 'PO-DUP',
        }),
      ]);
      expect.fail('Expected importProjects to throw BatchOperationError');
    } catch (err: any) {
      expect(err).toBeInstanceOf(BatchOperationError);
      expect(err.statusCode).toBe(400);
      expect(err.message).toBe('Batch Operation Error');
      expect(err.error).toEqual([{ code: 'DUPLICATE_PO_NO', id: ['PO-DUP'] }]);
    }
  });

  it('aggregates multiple batch errors (duplicate PRs, duplicate POs, missing unit) in importProjects', async () => {
    txMock.unit.findMany.mockResolvedValue([]);
    try {
      await importProjects(user, [
        createProjectDto({
          title: 'Project A',
          pr_no: 'PR-DUP-1',
          po_no: 'PO-DUP-1',
        }),
        createProjectDto({
          title: 'Project B',
          pr_no: 'PR-DUP-1',
          po_no: 'PO-DUP-1',
        }),
      ]);
      expect.fail('Expected importProjects to throw BatchOperationError');
    } catch (err: any) {
      expect(err).toBeInstanceOf(BatchOperationError);
      expect(err.statusCode).toBe(400);
      expect(err.message).toBe('Batch Operation Error');
      expect(err.error).toEqual(
        expect.arrayContaining([
          {
            code: 'RESPONSIBLE_UNIT_NOT_FOUND',
            id: ['Project A', 'Project B'],
          },
          { code: 'DUPLICATE_PR_NO', id: ['PR-DUP-1'] },
          { code: 'DUPLICATE_PO_NO', id: ['PO-DUP-1'] },
        ])
      );
    }
  });

  it('rejects an existing PR or LESS conflict from the database', async () => {
    txMock.project.findMany.mockResolvedValue([
      {
        id: 'existing-project',
        pr_no: 'PR-1',
        less_no: null,
        po_no: null,
      },
    ]);

    try {
      await createProject(user, createProjectDto());
      expect.fail('Expected createProject to throw BatchOperationError');
    } catch (err: any) {
      expect(err).toBeInstanceOf(BatchOperationError);
      expect(err.statusCode).toBe(400);
      expect(err.error).toEqual([{ code: 'DUPLICATE_PR_NO', id: ['PR-1'] }]);
    }
  });

  it('rejects an existing PO conflict from the database', async () => {
    txMock.project.findMany.mockResolvedValue([
      {
        id: 'existing-project',
        pr_no: null,
        less_no: null,
        po_no: 'PO-1',
      },
    ]);

    try {
      await createProject(user, createProjectDto({ po_no: 'PO-1' }));
      expect.fail('Expected createProject to throw BatchOperationError');
    } catch (err: any) {
      expect(err).toBeInstanceOf(BatchOperationError);
      expect(err.statusCode).toBe(400);
      expect(err.error).toEqual([{ code: 'DUPLICATE_PO_NO', id: ['PO-1'] }]);
    }
  });

  it('excludes cancelled projects from reference number duplicate validation when creating a project', async () => {
    txMock.project.findMany.mockResolvedValue([]);
    txMock.budgetPlan.findMany.mockResolvedValue([{ id: 'budget-1' }]);
    txMock.project.count.mockResolvedValue(0);
    mockResponsibleUnit();
    txMock.project.create.mockResolvedValue({
      id: 'project-new',
      status: ProjectStatus.UNASSIGNED,
      receive_no: '2569/00001',
      responsible_unit_id: 'unit-proc-1',
    });

    const result = await createProject(
      user,
      createProjectDto({ pr_no: 'CANCELLED-PR', less_no: 'CANCELLED-LESS' })
    );

    expect(result.id).toBe('project-new');
    expect(txMock.project.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { not: ProjectStatus.CANCELLED },
          OR: [
            { pr_no: { in: ['CANCELLED-PR'] } },
            { less_no: { in: ['CANCELLED-LESS'] } },
          ],
        }),
      })
    );
  });

  it('rejects missing budget plans before creating the project', async () => {
    txMock.project.findFirst.mockResolvedValue(null);
    txMock.budgetPlan.findMany.mockResolvedValue([]);

    await expect(
      createProject(user, createProjectDto())
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(txMock.project.create).not.toHaveBeenCalled();
  });

  it('rejects unknown procurement unit mapping', async () => {
    txMock.project.findFirst.mockResolvedValue(null);
    txMock.budgetPlan.findMany.mockResolvedValue([{ id: 'budget-1' }]);
    txMock.project.count.mockResolvedValue(0);
    txMock.unit.findMany.mockResolvedValue([]);

    await expect(
      createProject(user, createProjectDto())
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('rejects empty update payloads before opening a transaction', async () => {
    await expect(
      updateProjectData(user, { id: 'project-1', updateData: {} } as any)
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(txMock.project.findUnique).not.toHaveBeenCalled();
  });

  it('rejects updates when project is in CANCELLED status', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.CANCELLED,
    });

    await expect(
      updateProjectData(user, {
        id: 'project-1',
        updateData: { title: 'New title' },
      })
    ).rejects.toThrow(new BadRequestError('Cannot update a cancelled project'));
  });

  it('generateContractNumber creates a two-digit-year number after the highest department sequence', async () => {
    txMock.project.findUnique.mockResolvedValue({
      requesting_dept_id: 'FAC-SPORTS-SCI',
    });
    txMock.projectContractNumber.findMany.mockResolvedValue([
      { contract_no: '1/69' },
      { contract_no: '42/69' },
      { contract_no: 'invalid/69' },
    ]);
    txMock.projectContractNumber.create.mockResolvedValue({
      id: 'contract-1',
      contract_no: '43/69',
      type: 'SP',
      is_active: true,
      cancellation_reason: null,
    });

    const result = await generateContractNumber(user, 'project-1', 2569);

    expect(result).toEqual({ id: 'contract-1', contract_no: '43/69' });
    expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(txMock.projectContractNumber.findMany).toHaveBeenCalledWith({
      where: { type: 'SP', contract_no: { endsWith: '/69' } },
      select: { contract_no: true },
    });
    expect(txMock.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'CONTRACT_NUMBER',
          event_type: 'CONTRACT_NUMBER_CREATED',
          target_type: 'CONTRACT_NUMBER',
          target_id: 'contract-1',
          actor_id: user.id,
        }),
      })
    );
  });

  it('keeps a four-digit year for allied-health generated contract numbers', async () => {
    txMock.project.findUnique.mockResolvedValue({
      requesting_dept_id: 'FAC-ALLIED-HEALTH',
    });
    txMock.projectContractNumber.findMany.mockResolvedValue([]);
    txMock.projectContractNumber.create.mockResolvedValue({
      id: 'contract-1',
      contract_no: '1/2569',
      type: 'HS',
      is_active: true,
      cancellation_reason: null,
    });

    const result = await generateContractNumber(user, 'project-1', 2569);

    expect(result).toEqual({ id: 'contract-1', contract_no: '1/2569' });
    expect(txMock.$executeRaw.mock.calls[0][1]).toBe('2569:HS');
    expect(txMock.projectContractNumber.findMany).toHaveBeenCalledWith({
      where: { type: 'HS', contract_no: { endsWith: '/2569' } },
      select: { contract_no: true },
    });
  });

  it.each([
    ['OTHER-DEPARTMENT', 'CU', '69'],
    ['FAC-SPORTS-SCI', 'SP', '69'],
    ['FAC-PSYCHOLOGY', 'PSY', '69'],
    ['FAC-NURSING', 'NUR', '69'],
    ['FAC-ALLIED-HEALTH', 'HS', '2569'],
  ])(
    'infers generated type and year format for department %s',
    async (requestingDeptId, expectedType, expectedYear) => {
      txMock.project.findUnique.mockResolvedValue({
        requesting_dept_id: requestingDeptId,
      });
      txMock.projectContractNumber.findMany.mockResolvedValue([]);
      txMock.projectContractNumber.create.mockResolvedValue({
        id: 'contract-1',
        contract_no: `1/${expectedYear}`,
        type: expectedType,
        is_active: true,
        cancellation_reason: null,
      });

      const result = await generateContractNumber(user, 'project-1', 2569);

      expect(result).toEqual({
        id: 'contract-1',
        contract_no: `1/${expectedYear}`,
      });
      expect(txMock.projectContractNumber.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            type: expectedType,
            contract_no: `1/${expectedYear}`,
          },
        })
      );
      expect(txMock.$executeRaw.mock.calls[0][1]).toBe(
        `${expectedYear}:${expectedType}`
      );
    }
  );

  it('generateContractNumber rejects an unknown project', async () => {
    txMock.project.findUnique.mockResolvedValue(null);

    await expect(
      generateContractNumber(user, 'missing-project', 2569)
    ).rejects.toThrow(new NotFoundError('Project not found'));
  });

  it.each([
    ['FAC-SPORTS-SCI', 'SP'],
    ['FAC-NURSING', 'NUR'],
    ['FAC-PSYCHOLOGY', 'PSY'],
    ['FAC-ALLIED-HEALTH', 'HS'],
    ['OTHER-DEPARTMENT', 'CU'],
  ])(
    'createManualContractNumber maps department %s to contract type %s',
    async (requestingDeptId, expectedType) => {
      txMock.project.findUnique.mockResolvedValue({
        requesting_dept_id: requestingDeptId,
      });
      txMock.projectContractNumber.create.mockResolvedValue({
        id: 'contract-1',
        contract_no: '001/69',
        type: expectedType,
        is_active: true,
        cancellation_reason: null,
      });

      const result = await createManualContractNumber(
        user,
        'project-1',
        '001/69'
      );

      expect(result).toEqual({ id: 'contract-1', contract_no: '001/69' });
      expect(txMock.projectContractNumber.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { type: expectedType, contract_no: '001/69' },
        })
      );
      expect(txMock.$executeRaw.mock.calls[0][1]).toBe(`69:${expectedType}`);
    }
  );

  it('createManualContractNumber rejects an unknown project', async () => {
    txMock.project.findUnique.mockResolvedValue(null);

    await expect(
      createManualContractNumber(user, 'missing-project', '1/2569')
    ).rejects.toThrow(new NotFoundError('Project not found'));
  });

  it('accepts trimmed manual contract numbers with two- or four-digit years', () => {
    const project_id = '10000000-0000-4000-8000-000000000001';

    expect(
      GetNewContractNumberSchema.parse({
        project_id,
        contract_no: ' 001/69 ',
      })
    ).toEqual({ project_id, contract_no: '001/69' });
    expect(
      GetNewContractNumberSchema.parse({ project_id, contract_no: '1/2569' })
    ).toEqual({ project_id, contract_no: '1/2569' });
  });

  it.each(['ABC/2569', '1/9', '1/256', '1-2569', ''])(
    'rejects malformed manual contract number %j',
    (contract_no) => {
      expect(() =>
        GetNewContractNumberSchema.parse({
          project_id: '10000000-0000-4000-8000-000000000001',
          contract_no,
        })
      ).toThrow();
    }
  );

  it('rejects payloads that mix generated and manual contract-number fields', () => {
    expect(() =>
      GetNewContractNumberSchema.parse({
        budget_year: 2569,
        project_id: '10000000-0000-4000-8000-000000000001',
        contract_no: '1/2569',
      })
    ).toThrow();
  });

  it('accepts generated requests with a project and four-digit fiscal year', () => {
    const project_id = '10000000-0000-4000-8000-000000000001';

    expect(
      GetNewContractNumberSchema.parse({ project_id, budget_year: 2569 })
    ).toEqual({ project_id, budget_year: 2569 });
    expect(() =>
      GetNewContractNumberSchema.parse({ project_id, budget_year: 69 })
    ).toThrow();
  });

  it('cancelContractNumber deactivates the contract and clears the linked project contract id', async () => {
    txMock.projectContractNumber.findFirst.mockResolvedValue({
      id: 'contract-1',
      contract_no: '3/2569',
      project: { id: 'project-1' },
    });
    txMock.projectContractNumber.update.mockResolvedValue({
      id: 'contract-1',
      contract_no: '3/2569',
      type: 'PO',
      is_active: false,
      cancellation_reason: 'Duplicate',
    });

    const result = await cancelContractNumber(user, 'contract-1', 'Duplicate');

    expect(result.is_active).toBe(false);
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: { contract_no_id: null },
    });
    expect(txMock.projectHistory.create).toHaveBeenCalled();
    expect(txMock.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'CONTRACT_NUMBER',
          event_type: 'CONTRACT_NUMBER_CANCELLED',
          target_type: 'CONTRACT_NUMBER',
          target_id: 'contract-1',
          actor_id: user.id,
          comment: 'Duplicate',
        }),
      })
    );
  });

  it('cancelContractNumber returns already cancelled contract without error if already inactive', async () => {
    txMock.projectContractNumber.findFirst.mockResolvedValue({
      id: 'contract-1',
      contract_no: '3/2569',
      is_active: false,
      cancellation_reason: 'Already cancelled reason',
      project: { id: 'project-1' },
    });

    const result = await cancelContractNumber(user, 'contract-1', 'New reason');

    expect(result).toEqual({
      id: 'contract-1',
      contract_no: '3/2569',
      is_active: false,
      cancellation_reason: 'Already cancelled reason',
    });
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: { contract_no_id: null },
    });
    expect(txMock.projectContractNumber.update).not.toHaveBeenCalled();
  });

  it('cancelContractNumber throws BadRequestError if contract does not exist', async () => {
    txMock.projectContractNumber.findFirst.mockResolvedValue(null);

    await expect(
      cancelContractNumber(user, 'non-existent', 'reason')
    ).rejects.toThrow(new BadRequestError('Active contract number not found'));
  });
});
