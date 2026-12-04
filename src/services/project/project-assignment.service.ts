import {
  UnitResponsibleType,
  ProjectStatus,
  ProjectActionType,
  SubmissionStatus,
  SubmissionType,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import {
  NotFoundError,
  BadRequestError,
  BatchErrorEntry,
  groupBatchErrors,
  BatchOperationError,
} from '../../utils/errors';
import { syncProjectPhases } from '../../utils/phase-status';
import { AuthPayload } from '../auth/auth.type';
import { PersistedNotificationResult } from '../notification/notification.type';
import {
  UpdateStatusProjectsDto,
  UpdateStatusProjectDto,
  AcceptProjectsDto,
} from './project.schema';
import {
  ProjectAssigneeListResponse,
  ProjectAssigneeResponse,
  ProjectIdStatusResponse,
} from './project.type';
import { createProjectHistoryAndAuditEvent } from '../admin/audit-log.service';
import { nowUtc } from '../../utils/date';
import { activeUserWhere } from '../../utils/active-state';
import { Capability, assertCapability } from '../../utils/access-policy';
import {
  notifyProjectAssigned,
  publishPersistedNotifications,
  notifyResponsibleAdded,
  notifyResponsibleRemoved,
} from '../notification/notification.service';

const collectNotificationResults = (
  ...batches: PersistedNotificationResult[][]
) => batches.flat();

const resolveAssigneeField = (workflowType: UnitResponsibleType) =>
  workflowType === UnitResponsibleType.CONTRACT
    ? 'assignee_contract'
    : 'assignee_procurement';

export const assignProjectsToUser = async (
  user: AuthPayload,
  data: UpdateStatusProjectsDto
): Promise<ProjectAssigneeListResponse> => {
  assertCapability(user, Capability.PROJECT_ASSIGN);
  const transactionResult = await prisma.$transaction(async (tx) => {
    const projectIds = data.map((d) => d.id);
    const assigneeIds = [...new Set(data.map((d) => d.userId))];

    const projects = await tx.project.findMany({
      where: { id: { in: projectIds } },
      select: {
        id: true,
        title: true,
        status: true,
        current_workflow_type: true,
        procurement_started_at: true,
        contract_started_at: true,
        assignee_contract: true,
        assignee_procurement: true,
      },
    });

    const assignees = await tx.user.findMany({
      where: { id: { in: assigneeIds }, ...activeUserWhere() },
      select: { id: true, full_name: true },
    });

    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const assigneeMap = new Map(assignees.map((a) => [a.id, a]));

    const errors: BatchErrorEntry[] = [];

    for (const item of data) {
      const { id, userId: assigneeId } = item;
      const project = projectMap.get(id);
      const assignee = assigneeMap.get(assigneeId);

      if (!project) {
        errors.push({
          code: 'PROJECT_NOT_FOUND',
          id,
        });
        continue;
      }
      if (!assignee) {
        errors.push({
          code: 'ASSIGNEE_NOT_FOUND',
          id,
        });
        continue;
      }
      if (project.status !== ProjectStatus.UNASSIGNED) {
        errors.push({
          code: 'PROJECT_NOT_UNASSIGNED',
          id,
        });
        continue;
      }

      const assigneeField = resolveAssigneeField(project.current_workflow_type);

      if ((project as any)[assigneeField].length > 0) {
        errors.push({
          code: 'ALREADY_ASSIGNED',
          id,
        });
        continue;
      }
    }

    if (errors.length > 0) {
      throw new BatchOperationError(
        'Batch Operation Error',
        groupBatchErrors(errors),
        400
      );
    }

    const updatePromises = [];
    const historyPromises = [];
    const notificationPromises: Promise<PersistedNotificationResult[]>[] = [];

    for (const item of data) {
      const { id, userId: assigneeId } = item;
      const project = projectMap.get(id)!;
      const assignee = assigneeMap.get(assigneeId)!;
      const assigneeField = resolveAssigneeField(project.current_workflow_type);

      updatePromises.push(
        tx.project.update({
          where: {
            id,
            status: ProjectStatus.UNASSIGNED,
            [assigneeField]: { none: {} },
          },
          data: {
            status: ProjectStatus.WAITING_ACCEPT,
            [assigneeField]: { connect: { id: assigneeId } },
          },
          select: { id: true, status: true, [assigneeField]: true },
        })
      );

      historyPromises.push(
        createProjectHistoryAndAuditEvent(tx, {
          projectId: id,
          action: ProjectActionType.ASSIGNEE_UPDATE,
          oldValue: { status: project.status, [assigneeField]: [] },
          newValue: {
            status: ProjectStatus.WAITING_ACCEPT,
            [assigneeField]: [assignee.full_name],
          },
          changedBy: user,
        })
      );
      notificationPromises.push(
        notifyProjectAssigned(tx, {
          project_id: id,
          assignee_ids: [assigneeId],
          actor_id: user.id,
        })
      );
    }

    const updatedProjects = await Promise.all(updatePromises);
    await Promise.all(historyPromises);
    const notificationResults = collectNotificationResults(
      ...(await Promise.all(notificationPromises))
    );

    return {
      updatedProjects:
        updatedProjects as unknown as ProjectAssigneeListResponse,
      notificationResults,
    };
  });

  await publishPersistedNotifications(transactionResult.notificationResults);

  return transactionResult.updatedProjects;
};

export const changeAssignee = async (
  user: AuthPayload,
  data: UpdateStatusProjectDto
): Promise<ProjectAssigneeResponse> => {
  assertCapability(user, Capability.PROJECT_CHANGE_ASSIGNEE);
  const { id, userId: newAssigneeId } = data;
  const transactionResult = await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({
      where: { id },
      select: {
        status: true,
        current_workflow_type: true,
        assignee_contract: true,
        assignee_procurement: true,
      },
    });
    if (!project) {
      throw new NotFoundError('Project not found');
    }

    if (project.status !== ProjectStatus.WAITING_ACCEPT) {
      throw new BadRequestError(
        'Assignee can only be changed when project is in WAITING_ACCEPT status'
      );
    }
    const assigneeField = resolveAssigneeField(project.current_workflow_type);

    const oldAssigneeId = (project as any)[assigneeField]?.[0]?.id;
    const newAssignee = await tx.user.findUnique({
      where: { id: newAssigneeId },
      select: { id: true, full_name: true, is_active: true },
    });
    if (!newAssignee || newAssignee.is_active === false) {
      throw new NotFoundError(`New assignee ${newAssigneeId} not found`);
    }

    const updated = await tx.project.update({
      where: { id },
      data: {
        [assigneeField]: {
          disconnect: { id: oldAssigneeId },
          connect: { id: newAssigneeId },
        },
      },
      select: { id: true, status: true, [assigneeField]: true },
    });
    await createProjectHistoryAndAuditEvent(tx, {
      projectId: id,
      action: ProjectActionType.ASSIGNEE_UPDATE,
      oldValue: {
        [assigneeField]: [project[assigneeField]?.[0]?.full_name ?? null],
      },
      newValue: { [assigneeField]: [newAssignee.full_name] },
      changedBy: user,
    });
    const notificationResults: PersistedNotificationResult[] = [];
    if (oldAssigneeId) {
      notificationResults.push(
        ...(await notifyResponsibleRemoved(tx, {
          project_id: id,
          removed_user_id: oldAssigneeId,
          actor_id: user.id,
        }))
      );
    }
    notificationResults.push(
      ...(await notifyProjectAssigned(tx, {
        project_id: id,
        assignee_ids: [newAssigneeId],
        actor_id: user.id,
      }))
    );
    return {
      updated: updated as unknown as ProjectAssigneeResponse,
      notificationResults,
    };
  });

  await publishPersistedNotifications(transactionResult.notificationResults);

  return transactionResult.updated;
};

export const claimProject = async (
  user: AuthPayload,
  projectId: string
): Promise<ProjectAssigneeResponse> => {
  assertCapability(user, Capability.PROJECT_CLAIM);
  return await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({
      where: { id: projectId },
      select: {
        status: true,
        current_workflow_type: true,
        procurement_started_at: true,
        contract_started_at: true,
      },
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }
    const assigneeField = resolveAssigneeField(project.current_workflow_type);

    if (project.status !== ProjectStatus.UNASSIGNED) {
      throw new BadRequestError('This project cannot be claimed');
    }

    const isProcurement =
      project.current_workflow_type !== UnitResponsibleType.CONTRACT;
    const targetStatus = isProcurement
      ? ProjectStatus.REVIEW_TOR
      : ProjectStatus.IN_PROGRESS;

    const shouldStartContract =
      !isProcurement && !project.contract_started_at;

    const updated = await tx.project.update({
      where: {
        id: projectId,
        status: ProjectStatus.UNASSIGNED,
        [assigneeField]: { none: {} },
      },
      data: {
        status: targetStatus,
        [assigneeField]: { connect: { id: user.id } },
        ...(shouldStartContract ? { contract_started_at: nowUtc() } : {}),
      },
      select: { id: true, status: true, [assigneeField]: true },
    });

    if (isProcurement) {
      await tx.projectSubmission.create({
        data: {
          project_id: projectId,
          workflow_type: project.current_workflow_type,
          step_order: 0,
          submission_round: 1,
          submission_type: SubmissionType.STAFF,
          status: SubmissionStatus.WAITING_APPROVAL,
          submitted_by: user.id,
        },
      });
    }

    await syncProjectPhases(tx, project.current_workflow_type, projectId);

    await createProjectHistoryAndAuditEvent(tx, {
      projectId,
      action: ProjectActionType.ASSIGNEE_UPDATE,
      oldValue: { status: project.status, [assigneeField]: [] },
      newValue: {
        status: updated.status,
        [assigneeField]: [user.full_name],
      },
      changedBy: user,
    });

    return updated as unknown as ProjectAssigneeResponse;
  });
};

export const acceptProjects = async (
  user: AuthPayload,
  data: AcceptProjectsDto
): Promise<ProjectIdStatusResponse[]> => {
  assertCapability(user, Capability.PROJECT_ACCEPT);
  return await prisma.$transaction(async (tx) => {
    const projects = await tx.project.findMany({
      where: { id: { in: data.id } },
      select: {
        id: true,
        status: true,
        assignee_procurement: true,
        assignee_contract: true,
        current_workflow_type: true,
      },
    });

    if (projects.length !== data.id.length) {
      throw new NotFoundError('One or more projects not found');
    }

    const updatePromises = [];
    const historyPromises = [];
    const step0Promises = [];

    for (const project of projects) {
      const assigneeField = resolveAssigneeField(project.current_workflow_type);

      if (project[assigneeField]?.some((u) => u.id === user.id) === false) {
        throw new BadRequestError(
          `You are not the assignee of project ${project.id}`
        );
      }

      if (project.status !== ProjectStatus.WAITING_ACCEPT) {
        throw new BadRequestError(
          `Project ${project.id} is not in WAITING_ACCEPT status`
        );
      }

      const isProcurement =
        project.current_workflow_type !== UnitResponsibleType.CONTRACT;
      const targetStatus = isProcurement
        ? ProjectStatus.REVIEW_TOR
        : ProjectStatus.IN_PROGRESS;

      updatePromises.push(
        tx.project.update({
          where: { id: project.id, status: ProjectStatus.WAITING_ACCEPT },
          data: {
            status: targetStatus,
            ...(!isProcurement ? { contract_started_at: nowUtc() } : {}),
          },
          select: { id: true, status: true },
        })
      );

      if (isProcurement) {
        step0Promises.push(
          tx.projectSubmission.create({
            data: {
              project_id: project.id,
              workflow_type: project.current_workflow_type,
              step_order: 0,
              submission_round: 1,
              submission_type: SubmissionType.STAFF,
              status: SubmissionStatus.WAITING_APPROVAL,
              submitted_by: user.id,
            },
          })
        );
      }

      historyPromises.push(
        syncProjectPhases(tx, project.current_workflow_type, project.id),
        createProjectHistoryAndAuditEvent(tx, {
          projectId: project.id,
          action: ProjectActionType.STATUS_UPDATE,
          oldValue: { status: ProjectStatus.WAITING_ACCEPT },
          newValue: { status: targetStatus },
          changedBy: user,
        })
      );
    }

    await Promise.all(step0Promises);
    const updatedProjects = await Promise.all(updatePromises);
    await Promise.all(historyPromises);

    return updatedProjects;
  });
};

export const addAssignee = async (
  user: AuthPayload,
  data: UpdateStatusProjectDto
): Promise<ProjectAssigneeResponse> => {
  assertCapability(user, Capability.PROJECT_ADD_ASSIGNEE);
  const transactionResult = await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({
      where: { id: data.id },
      select: {
        status: true,
        assignee_contract: true,
        assignee_procurement: true,
        current_workflow_type: true,
        _count: {
          select: { assignee_contract: true, assignee_procurement: true },
        },
      },
    });
    if (!project) {
      throw new NotFoundError('Project not found');
    }

    const forbiddenStatuses: ProjectStatus[] = [
      ProjectStatus.UNASSIGNED,
      ProjectStatus.WAITING_ACCEPT,
      ProjectStatus.CANCELLED,
      ProjectStatus.CLOSED,
    ];

    if (forbiddenStatuses.includes(project.status)) {
      throw new BadRequestError(
        'Cannot add assignee to project that is not in progress'
      );
    }
    const assigneeField = resolveAssigneeField(project.current_workflow_type);

    if (project._count[assigneeField] >= 2) {
      throw new BadRequestError(
        'Maximum number of assignees reached for this project'
      );
    }

    if (project[assigneeField].some((u) => u.id === data.userId)) {
      throw new BadRequestError('User is already an assignee of this project');
    }
    const assignee = await tx.user.findUnique({
      where: { id: data.userId },
      select: { id: true, full_name: true, is_active: true },
    });
    if (!assignee || assignee.is_active === false) {
      throw new NotFoundError(`Assignee ${data.userId} not found`);
    }

    const updated = await tx.project.update({
      where: { id: data.id, [assigneeField]: { none: { id: data.userId } } },
      data: {
        [assigneeField]: {
          connect: { id: data.userId },
        },
      },
      select: { id: true, status: true, [assigneeField]: true },
    });
    await createProjectHistoryAndAuditEvent(tx, {
      projectId: data.id,
      action: ProjectActionType.ASSIGNEE_UPDATE,
      oldValue: {
        [assigneeField]: project[assigneeField].map((u) => u.full_name),
      },
      newValue: {
        [assigneeField]: updated[assigneeField].map((u) => u.full_name),
      },
      changedBy: user,
    });
    const notificationResults = await notifyResponsibleAdded(tx, {
      project_id: data.id,
      added_user_id: data.userId,
      actor_id: user.id,
    });
    return {
      updated: updated as unknown as ProjectAssigneeResponse,
      notificationResults,
    };
  });

  await publishPersistedNotifications(transactionResult.notificationResults);

  return transactionResult.updated;
};

export const returnProject = async (
  user: AuthPayload,
  projectId: string
): Promise<ProjectIdStatusResponse> => {
  assertCapability(user, Capability.PROJECT_RETURN);
  const transactionResult = await prisma.$transaction(async (tx) => {
    const lockKey = `project-assignment:${projectId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    const project = await tx.project.findUnique({
      where: { id: projectId },
      select: {
        status: true,
        current_workflow_type: true,
        assignee_contract: {
          select: { id: true, full_name: true },
        },
        assignee_procurement: {
          select: { id: true, full_name: true },
        },
      },
    });
    if (!project) {
      throw new NotFoundError('Project not found');
    }

    const isProcurement =
      project.current_workflow_type !== UnitResponsibleType.CONTRACT;

    if (isProcurement) {
      if (project.status !== ProjectStatus.REVIEW_TOR) {
        throw new BadRequestError(
          'Procurement projects can only be returned in REVIEW_TOR status'
        );
      }
      const subsequentSubmissionsCount = await tx.projectSubmission.count({
        where: {
          project_id: projectId,
          workflow_type: project.current_workflow_type,
          step_order: { gt: 0 },
        },
      });
      if (subsequentSubmissionsCount > 0) {
        throw new BadRequestError(
          'Cannot return project with existing submissions'
        );
      }
      await tx.projectSubmission.deleteMany({
        where: {
          project_id: projectId,
          workflow_type: project.current_workflow_type,
        },
      });
    } else {
      if (project.status !== ProjectStatus.IN_PROGRESS) {
        throw new BadRequestError(
          'Contract projects can only be returned in IN_PROGRESS status'
        );
      }
      const currentWorkflowSubmissionsCount = await tx.projectSubmission.count({
        where: {
          project_id: projectId,
          workflow_type: project.current_workflow_type,
        },
      });
      if (currentWorkflowSubmissionsCount > 0) {
        throw new BadRequestError(
          'Cannot return project with existing submissions'
        );
      }
    }

    const assigneeField = resolveAssigneeField(project.current_workflow_type);
    const currentAssignees = project[assigneeField];
    const remainingAssignees = currentAssignees.filter(
      (assignee) => assignee.id !== user.id
    );
    const isLastAssignee = remainingAssignees.length === 0;
    const statusResetData = isLastAssignee
      ? {
          status: ProjectStatus.UNASSIGNED,
          ...(isProcurement
            ? { procurement_started_at: null }
            : { contract_started_at: null }),
        }
      : {};

    const updated = await tx.project.update({
      where: {
        id: projectId,
        status: isProcurement
          ? ProjectStatus.REVIEW_TOR
          : ProjectStatus.IN_PROGRESS,
        [assigneeField]: { some: { id: user.id } },
      },
      data: {
        ...statusResetData,
        [assigneeField]: {
          disconnect: { id: user.id },
        },
      },
      select: { id: true, status: true },
    });

    await syncProjectPhases(tx, project.current_workflow_type, updated.id);

    await createProjectHistoryAndAuditEvent(tx, {
      projectId,
      action: ProjectActionType.ASSIGNEE_UPDATE,
      oldValue: {
        status: project.status,
        [assigneeField]: currentAssignees.map((assignee) => assignee.full_name),
      },
      newValue: {
        status: updated.status,
        [assigneeField]: remainingAssignees.map(
          (assignee) => assignee.full_name
        ),
      },
      changedBy: user,
    });
    const notificationResults = await notifyResponsibleRemoved(tx, {
      project_id: projectId,
      removed_user_id: user.id,
      actor_id: user.id,
    });
    return { updated, notificationResults };
  });

  await publishPersistedNotifications(transactionResult.notificationResults);

  return transactionResult.updated;
};
