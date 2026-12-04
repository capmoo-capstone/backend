import {
  ProjectStatus,
  SubmissionStatus,
  UnitResponsibleType,
} from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestError, BatchOperationError } from '../../utils/errors';
import { syncProjectPhases } from '../../utils/phase-status';
import { txMock } from '../../test/prisma-mock';
import {
  acceptProjects,
  addAssignee,
  assignProjectsToUser,
  changeAssignee,
  claimProject,
  returnProject,
} from '../project/project-assignment.service';

vi.mock('../../utils/phase-status', () => ({
  syncProjectPhases: vi.fn().mockResolvedValue({ id: 'project-1' }),
}));

const mockedSyncProjectPhases = vi.mocked(syncProjectPhases);

const user = {
  id: 'staff-1',
  full_name: 'Staff One',
  roles: [{ role: 'SUPER_ADMIN' }],
} as any;

describe('project-assignment.service', () => {
  beforeEach(() => {
    mockedSyncProjectPhases.mockReset();
    mockedSyncProjectPhases.mockResolvedValue({ id: 'project-1' } as any);
    txMock.notification.create.mockResolvedValue({
      id: 'notification-1',
      user_id: 'staff-2',
      category: 'ASSIGNMENTS',
      priority: 'HIGH',
      title: 'Assignment',
      body: 'Assignment body',
      target_path: '/app/projects/project-1',
      action_label: 'Open',
      requires_action: true,
      is_read: false,
      read_at: null,
      created_at: new Date('2026-06-01T00:00:00.000Z'),
      updated_at: new Date('2026-06-01T00:00:00.000Z'),
      dedupe_key: 'assignment:project-1:staff-2',
      metadata: { notification_kind: 'ASSIGNED_PROJECTS' },
      actor_id: user.id,
      project_id: 'project-1',
    } as any);
    txMock.notification.groupBy.mockResolvedValue([
      { user_id: 'staff-2', _count: { _all: 1 } },
    ]);
  });

  it('assignProjectsToUser assigns unassigned projects and records history', async () => {
    txMock.project.findMany.mockResolvedValue([
      {
        id: 'project-1',
        status: ProjectStatus.UNASSIGNED,
        current_workflow_type: UnitResponsibleType.LT100K,
        procurement_started_at: null,
        assignee_procurement: [],
        assignee_contract: [],
      },
    ]);
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      responsible_unit_id: 'unit-1',
      created_by: 'user-1',
      assignee_procurement: [],
      assignee_contract: [],
      creator: { id: 'user-1', full_name: 'User One', email: null },
    });
    txMock.user.findMany.mockResolvedValue([
      { id: 'staff-2', full_name: 'Staff Two' },
    ]);
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.WAITING_ACCEPT,
      assignee_procurement: [{ id: 'staff-2' }],
    });

    const result = await assignProjectsToUser(user, [
      { id: 'project-1', userId: 'staff-2' },
    ] as any);

    expect(result).toHaveLength(1);
    expect(txMock.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'project-1',
          status: ProjectStatus.UNASSIGNED,
          assignee_procurement: { none: {} },
        },
        data: expect.objectContaining({
          status: ProjectStatus.WAITING_ACCEPT,
          assignee_procurement: { connect: { id: 'staff-2' } },
        }),
      })
    );
    expect(txMock.projectHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          new_value: {
            status: ProjectStatus.WAITING_ACCEPT,
            assignee_procurement: ['Staff Two'],
          },
        }),
      })
    );
  });

  it('changeAssignee replaces the waiting-accept assignee', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      status: ProjectStatus.WAITING_ACCEPT,
      current_workflow_type: UnitResponsibleType.LT100K,
      responsible_unit_id: 'unit-1',
      created_by: 'user-1',
      assignee_procurement: [{ id: 'staff-1', full_name: 'Staff One' }],
      assignee_contract: [],
      creator: { id: 'user-1', full_name: 'User One', email: null },
    });
    txMock.user.findUnique.mockResolvedValue({
      id: 'staff-2',
      full_name: 'Staff Two',
      is_active: true,
    } as any);
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.WAITING_ACCEPT,
      assignee_procurement: [{ id: 'staff-2' }],
    });

    const result = await changeAssignee(user, {
      id: 'project-1',
      userId: 'staff-2',
    });

    expect(result.id).toBe('project-1');
    expect(txMock.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'project-1',
        },
        data: expect.objectContaining({
          assignee_procurement: {
            disconnect: { id: 'staff-1' },
            connect: { id: 'staff-2' },
          },
        }),
      })
    );
  });

  it('claimProject self-assigns an unassigned project and syncs phases', async () => {
    txMock.project.findUnique.mockResolvedValue({
      status: ProjectStatus.UNASSIGNED,
      current_workflow_type: UnitResponsibleType.LT100K,
      procurement_started_at: null,
    });
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.REVIEW_TOR,
      assignee_procurement: [{ id: user.id }],
    });

    const result = await claimProject(user, 'project-1');

    expect(result.status).toBe(ProjectStatus.REVIEW_TOR);
    expect(txMock.projectSubmission.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        project_id: 'project-1',
        workflow_type: UnitResponsibleType.LT100K,
        step_order: 0,
        submission_round: 1,
        status: SubmissionStatus.WAITING_APPROVAL,
      }),
    });
    expect(mockedSyncProjectPhases).toHaveBeenCalledWith(
      txMock,
      UnitResponsibleType.LT100K,
      'project-1'
    );
    expect(txMock.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ProjectStatus.REVIEW_TOR,
        }),
      })
    );
  });

  it('assignProjectsToUser assigns contract phase projects to WAITING_ACCEPT without setting contract_started_at', async () => {
    txMock.project.findMany.mockResolvedValue([
      {
        id: 'project-2',
        status: ProjectStatus.UNASSIGNED,
        current_workflow_type: UnitResponsibleType.CONTRACT,
        procurement_started_at: new Date(),
        contract_started_at: null,
        assignee_procurement: [],
        assignee_contract: [],
      },
    ]);
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-2',
      title: 'Project 2',
      responsible_unit_id: 'unit-contract',
      created_by: 'user-1',
      assignee_procurement: [],
      assignee_contract: [],
      creator: { id: 'user-1', full_name: 'User One', email: null },
    });
    txMock.user.findMany.mockResolvedValue([
      { id: 'staff-2', full_name: 'Staff Two' },
    ]);
    txMock.project.update.mockResolvedValue({
      id: 'project-2',
      status: ProjectStatus.WAITING_ACCEPT,
      assignee_contract: [{ id: 'staff-2' }],
    });

    await assignProjectsToUser(user, [
      { id: 'project-2', userId: 'staff-2' },
    ] as any);

    expect(txMock.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ProjectStatus.WAITING_ACCEPT,
        }),
      })
    );
    const updateCall = txMock.project.update.mock.calls[0][0];
    expect(updateCall.data.contract_started_at).toBeUndefined();
  });

  it('claimProject sets contract_started_at for contract phase projects', async () => {
    txMock.project.findUnique.mockResolvedValue({
      status: ProjectStatus.UNASSIGNED,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      procurement_started_at: new Date(),
      contract_started_at: null,
    });
    txMock.project.update.mockResolvedValue({
      id: 'project-2',
      status: ProjectStatus.IN_PROGRESS,
      assignee_contract: [{ id: user.id }],
    });

    await claimProject(user, 'project-2');

    expect(txMock.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          contract_started_at: expect.any(Date),
        }),
      })
    );
  });

  it('acceptProjects moves waiting-accept procurement projects to REVIEW_TOR and creates step 0 submission', async () => {
    txMock.project.findMany.mockResolvedValue([
      {
        id: 'project-1',
        status: ProjectStatus.WAITING_ACCEPT,
        current_workflow_type: UnitResponsibleType.LT100K,
        assignee_procurement: [{ id: user.id }],
        assignee_contract: [],
      },
    ]);
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.REVIEW_TOR,
    });

    const result = await acceptProjects(user, { id: ['project-1'] } as any);

    expect(result).toEqual([
      { id: 'project-1', status: ProjectStatus.REVIEW_TOR },
    ]);
    expect(txMock.projectSubmission.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        project_id: 'project-1',
        workflow_type: UnitResponsibleType.LT100K,
        step_order: 0,
        submission_round: 1,
        status: SubmissionStatus.WAITING_APPROVAL,
      }),
    });
    expect(mockedSyncProjectPhases).toHaveBeenCalledWith(
      txMock,
      UnitResponsibleType.LT100K,
      'project-1'
    );
  });

  it('acceptProjects moves waiting-accept contract projects to IN_PROGRESS and sets contract_started_at', async () => {
    txMock.project.findMany.mockResolvedValue([
      {
        id: 'project-contract-1',
        status: ProjectStatus.WAITING_ACCEPT,
        current_workflow_type: UnitResponsibleType.CONTRACT,
        assignee_procurement: [],
        assignee_contract: [{ id: user.id }],
      },
    ]);
    txMock.project.update.mockResolvedValue({
      id: 'project-contract-1',
      status: ProjectStatus.IN_PROGRESS,
    });

    const result = await acceptProjects(user, {
      id: ['project-contract-1'],
    } as any);

    expect(result).toEqual([
      { id: 'project-contract-1', status: ProjectStatus.IN_PROGRESS },
    ]);
    expect(txMock.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'project-contract-1',
          status: ProjectStatus.WAITING_ACCEPT,
        },
        data: expect.objectContaining({
          status: ProjectStatus.IN_PROGRESS,
          contract_started_at: expect.any(Date),
        }),
      })
    );
  });

  it('addAssignee adds a second assignee to an in-progress project', async () => {
    txMock.project.findUnique.mockResolvedValue({
      status: ProjectStatus.IN_PROGRESS,
      current_workflow_type: UnitResponsibleType.LT100K,
      assignee_procurement: [{ id: 'staff-1', full_name: 'Staff One' }],
      assignee_contract: [],
      _count: { assignee_procurement: 1, assignee_contract: 0 },
    });
    txMock.user.findUnique.mockResolvedValue({
      id: 'staff-2',
      full_name: 'Staff Two',
    });
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.IN_PROGRESS,
      assignee_procurement: [
        { id: 'staff-1', full_name: 'Staff One' },
        { id: 'staff-2', full_name: 'Staff Two' },
      ],
    });

    const result = await addAssignee(user, {
      id: 'project-1',
      userId: 'staff-2',
    } as any);

    expect(result.assignee_procurement).toHaveLength(2);
    expect(txMock.projectHistory.create).toHaveBeenCalled();
  });

  it('rejects addAssignee when the project is not in progress', async () => {
    txMock.project.findUnique.mockResolvedValue({
      status: ProjectStatus.UNASSIGNED,
      current_workflow_type: UnitResponsibleType.LT100K,
      assignee_procurement: [],
      assignee_contract: [],
      _count: { assignee_procurement: 0, assignee_contract: 0 },
    });
    txMock.user.findUnique.mockResolvedValue({
      id: 'staff-2',
      full_name: 'Staff Two',
    });
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.UNASSIGNED,
      assignee_procurement: [{ id: 'staff-2', full_name: 'Staff Two' }],
    });

    await expect(
      addAssignee(user, { id: 'project-1', userId: 'staff-2' } as any)
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('returnProject removes the assignee and syncs phases when there are no submissions in current workflow', async () => {
    txMock.project.findUnique.mockResolvedValue({
      status: ProjectStatus.IN_PROGRESS,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      assignee_procurement: [],
      assignee_contract: [{ id: user.id, full_name: user.full_name }],
    });
    txMock.projectSubmission.count.mockResolvedValue(0);
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.UNASSIGNED,
    });

    const result = await returnProject(user, 'project-1');

    expect(result.status).toBe(ProjectStatus.UNASSIGNED);
    expect(txMock.projectSubmission.count).toHaveBeenCalledWith({
      where: {
        project_id: 'project-1',
        workflow_type: UnitResponsibleType.CONTRACT,
      },
    });
    expect(mockedSyncProjectPhases).toHaveBeenCalledWith(
      txMock,
      UnitResponsibleType.CONTRACT,
      'project-1'
    );
  });

  it('returnProject keeps the project in progress when another contract assignee remains', async () => {
    txMock.project.findUnique.mockResolvedValue({
      status: ProjectStatus.IN_PROGRESS,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      assignee_procurement: [],
      assignee_contract: [
        { id: user.id, full_name: user.full_name },
        { id: 'staff-2', full_name: 'Staff Two' },
      ],
    });
    txMock.projectSubmission.count.mockResolvedValue(0);
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.IN_PROGRESS,
    });

    const result = await returnProject(user, 'project-1');

    expect(result.status).toBe(ProjectStatus.IN_PROGRESS);
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: {
        id: 'project-1',
        status: ProjectStatus.IN_PROGRESS,
        assignee_contract: { some: { id: user.id } },
      },
      data: {
        assignee_contract: { disconnect: { id: user.id } },
      },
      select: { id: true, status: true },
    });
    expect(txMock.projectHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          old_value: {
            status: ProjectStatus.IN_PROGRESS,
            assignee_contract: [user.full_name, 'Staff Two'],
          },
          new_value: {
            status: ProjectStatus.IN_PROGRESS,
            assignee_contract: ['Staff Two'],
          },
        }),
      })
    );
  });

  it('returnProject throws error when submissions exist in current workflow', async () => {
    txMock.project.findUnique.mockResolvedValue({
      status: ProjectStatus.IN_PROGRESS,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      assignee_procurement: [],
      assignee_contract: [{ id: user.id, full_name: user.full_name }],
    });
    txMock.projectSubmission.count.mockResolvedValue(1);

    await expect(returnProject(user, 'project-1')).rejects.toBeInstanceOf(
      BadRequestError
    );
  });

  it('assignProjectsToUser aggregates all project errors and rolls back without mutations', async () => {
    txMock.project.findMany.mockResolvedValue([
      {
        id: 'proj-valid',
        status: ProjectStatus.UNASSIGNED,
        current_workflow_type: UnitResponsibleType.LT100K,
        procurement_started_at: null,
        contract_started_at: null,
        assignee_procurement: [],
        assignee_contract: [],
      },
      {
        id: 'proj-not-unassigned',
        status: ProjectStatus.IN_PROGRESS,
        current_workflow_type: UnitResponsibleType.LT100K,
        procurement_started_at: null,
        contract_started_at: null,
        assignee_procurement: [],
        assignee_contract: [],
      },
      {
        id: 'proj-bad-user',
        status: ProjectStatus.UNASSIGNED,
        current_workflow_type: UnitResponsibleType.LT100K,
        procurement_started_at: null,
        contract_started_at: null,
        assignee_procurement: [],
        assignee_contract: [],
      },
      {
        id: 'proj-already-assigned',
        status: ProjectStatus.UNASSIGNED,
        current_workflow_type: UnitResponsibleType.LT100K,
        procurement_started_at: null,
        contract_started_at: null,
        assignee_procurement: [{ id: 'staff-old' }],
        assignee_contract: [],
      },
    ]);
    txMock.user.findMany.mockResolvedValue([
      { id: 'staff-valid', full_name: 'Staff Valid' },
    ]);

    try {
      await assignProjectsToUser(user, [
        { id: 'proj-valid', userId: 'staff-valid' },
        { id: 'proj-not-found-1', userId: 'staff-valid' },
        { id: 'proj-not-found-2', userId: 'staff-valid' },
        { id: 'proj-bad-user', userId: 'staff-nonexistent' },
        { id: 'proj-not-unassigned', userId: 'staff-valid' },
        { id: 'proj-already-assigned', userId: 'staff-valid' },
      ] as any);
      expect.fail('Expected assignProjectsToUser to throw BatchOperationError');
    } catch (err: any) {
      expect(err).toBeInstanceOf(BatchOperationError);
      expect(err.statusCode).toBe(400);
      expect(err.message).toBe('Batch Operation Error');
      expect(err.error).toEqual(
        expect.arrayContaining([
          {
            code: 'PROJECT_NOT_FOUND',
            id: ['proj-not-found-1', 'proj-not-found-2'],
          },
          {
            code: 'ASSIGNEE_NOT_FOUND',
            id: ['proj-bad-user'],
          },
          {
            code: 'PROJECT_NOT_UNASSIGNED',
            id: ['proj-not-unassigned'],
          },
          {
            code: 'ALREADY_ASSIGNED',
            id: ['proj-already-assigned'],
          },
        ])
      );
      expect(txMock.project.update).not.toHaveBeenCalled();
      expect(txMock.projectHistory.create).toHaveBeenCalledTimes(0);
      expect(txMock.notification.create).not.toHaveBeenCalled();
    }
  });

  it('returnProject returns a procurement project in REVIEW_TOR status and deletes step 0 submissions', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.REVIEW_TOR,
      current_workflow_type: UnitResponsibleType.LT100K,
      assignee_procurement: [{ id: user.id, full_name: user.full_name }],
      assignee_contract: [],
    });
    txMock.projectSubmission.count.mockResolvedValue(0);
    txMock.projectSubmission.deleteMany.mockResolvedValue({ count: 1 });
    txMock.project.update.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.UNASSIGNED,
    });

    const result = await returnProject(user, 'project-1');

    expect(result.status).toBe(ProjectStatus.UNASSIGNED);
    expect(txMock.projectSubmission.count).toHaveBeenCalledWith({
      where: {
        project_id: 'project-1',
        workflow_type: UnitResponsibleType.LT100K,
        step_order: { gt: 0 },
      },
    });
    expect(txMock.projectSubmission.deleteMany).toHaveBeenCalledWith({
      where: {
        project_id: 'project-1',
        workflow_type: UnitResponsibleType.LT100K,
      },
    });
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: {
        id: 'project-1',
        status: ProjectStatus.REVIEW_TOR,
        assignee_procurement: { some: { id: user.id } },
      },
      data: {
        status: ProjectStatus.UNASSIGNED,
        assignee_procurement: { disconnect: { id: user.id } },
        procurement_started_at: null,
      },
      select: { id: true, status: true },
    });
    expect(mockedSyncProjectPhases).toHaveBeenCalledWith(
      expect.anything(),
      UnitResponsibleType.LT100K,
      'project-1'
    );
  });

  it('returnProject rejects returning a procurement project when not in REVIEW_TOR status', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.IN_PROGRESS,
      current_workflow_type: UnitResponsibleType.LT100K,
      assignee_procurement: [{ id: user.id, full_name: user.full_name }],
      assignee_contract: [],
    });

    await expect(returnProject(user, 'project-1')).rejects.toThrow(
      'Procurement projects can only be returned in REVIEW_TOR status'
    );
  });

  it('returnProject rejects returning a procurement project when submissions beyond step 0 exist', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.REVIEW_TOR,
      current_workflow_type: UnitResponsibleType.LT100K,
      assignee_procurement: [{ id: user.id, full_name: user.full_name }],
      assignee_contract: [],
    });
    txMock.projectSubmission.count.mockResolvedValue(1);

    await expect(returnProject(user, 'project-1')).rejects.toThrow(
      'Cannot return project with existing submissions'
    );
  });

  it('returnProject returns a contract project in IN_PROGRESS status and resets contract_started_at', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-contract',
      status: ProjectStatus.IN_PROGRESS,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      assignee_procurement: [],
      assignee_contract: [{ id: user.id, full_name: user.full_name }],
    });
    txMock.projectSubmission.count.mockResolvedValue(0);
    txMock.project.update.mockResolvedValue({
      id: 'project-contract',
      status: ProjectStatus.UNASSIGNED,
    });

    const result = await returnProject(user, 'project-contract');

    expect(result.status).toBe(ProjectStatus.UNASSIGNED);
    expect(txMock.projectSubmission.count).toHaveBeenCalledWith({
      where: {
        project_id: 'project-contract',
        workflow_type: UnitResponsibleType.CONTRACT,
      },
    });
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: {
        id: 'project-contract',
        status: ProjectStatus.IN_PROGRESS,
        assignee_contract: { some: { id: user.id } },
      },
      data: {
        status: ProjectStatus.UNASSIGNED,
        assignee_contract: { disconnect: { id: user.id } },
        contract_started_at: null,
      },
      select: { id: true, status: true },
    });
  });

  it('returnProject rejects returning a contract project when not in IN_PROGRESS status or when submissions exist', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-contract',
      status: ProjectStatus.WAITING_ACCEPT,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      assignee_procurement: [],
      assignee_contract: [{ id: user.id, full_name: user.full_name }],
    });

    await expect(returnProject(user, 'project-contract')).rejects.toThrow(
      'Contract projects can only be returned in IN_PROGRESS status'
    );

    txMock.project.findUnique.mockResolvedValue({
      id: 'project-contract',
      status: ProjectStatus.IN_PROGRESS,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      assignee_procurement: [],
      assignee_contract: [{ id: user.id, full_name: user.full_name }],
    });
    txMock.projectSubmission.count.mockResolvedValue(1);

    await expect(returnProject(user, 'project-contract')).rejects.toThrow(
      'Cannot return project with existing submissions'
    );
  });
});
