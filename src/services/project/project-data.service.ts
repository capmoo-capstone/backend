import {
  Prisma,
  ProjectStatus,
  ProjectActionType,
  AuditLogType,
  AuditEventType,
  AuditTargetType,
  UnitResponsibleType,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import {
  NotFoundError,
  BadRequestError,
  BatchErrorEntry,
  groupBatchErrors,
  BatchOperationError,
} from '../../utils/errors';
import { getProcurementTypeToUnitIdMap } from '../../utils/unit-type';
import { AuthPayload } from '../auth/auth.type';
import { CreateProjectDto, UpdateProjectDto } from './project.schema';
import {
  CreateProjectResponse,
  ProjectsListResponse,
  UpdateProjectDataResponse,
} from './project.type';
import {
  createProjectHistoryAndAuditEvent,
  recordAuditEvent,
  buildContractNumberTargetSnapshot,
} from '../admin/audit-log.service';
import { nowUtc, toBangkokParts } from '../../utils/date';
import { assertInstallmentRoundsCanBeUpdated } from '../../utils/project-installment';
import { Capability, assertCapability } from '../../utils/access-policy';
import { assertProjectCanBeDeleted } from '../../utils/deletion-policy';

const currentBangkokBudgetYear = (): number => {
  const parts = toBangkokParts(nowUtc());
  const buddhistYear = parts.year + 543;
  return parts.month >= 10 ? buddhistYear + 1 : buddhistYear;
};

const acquireProjectCreationLock = async (tx: Prisma.TransactionClient) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('project_creation_lock'))`;
};

const getReceiveNumberSync = async (
  tx: Prisma.TransactionClient,
  budget_year?: number,
  buffer = 0
): Promise<string> => {
  if (!budget_year) {
    budget_year = currentBangkokBudgetYear();
  }
  const count = await tx.project.count({
    where: {
      receive_no: {
        startsWith: budget_year.toString(),
      },
    },
  });

  return budget_year
    .toString()
    .concat('/')
    .concat((count + 1 + buffer).toString().padStart(5, '0'));
};

export const checkRefNumberDuplication = async (
  tx: Prisma.TransactionClient,
  pr_no: string[] = [],
  less_no: string[] = [],
  po_no: string[] = [],
  excludeProjectId?: string
): Promise<BatchErrorEntry[]> => {
  if (
    pr_no.length === 0 &&
    less_no.length === 0 &&
    po_no.length === 0
  )
    return [];

  const errors: BatchErrorEntry[] = [];

  const findDuplicates = (arr: string[]) => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const item of arr) {
      if (seen.has(item)) duplicates.add(item);
      seen.add(item);
    }
    return Array.from(duplicates);
  };

  for (const dup of findDuplicates(pr_no)) {
    errors.push({ code: 'DUPLICATE_PR_NO', id: dup });
  }
  for (const dup of findDuplicates(less_no)) {
    errors.push({ code: 'DUPLICATE_LESS_NO', id: dup });
  }
  for (const dup of findDuplicates(po_no)) {
    errors.push({ code: 'DUPLICATE_PO_NO', id: dup });
  }

  const whereClause: Prisma.ProjectWhereInput = {
    status: { not: ProjectStatus.CANCELLED },
    OR: [],
  };
  if (pr_no.length > 0) {
    whereClause.OR!.push({ pr_no: { in: pr_no } });
  }
  if (less_no.length > 0) {
    whereClause.OR!.push({ less_no: { in: less_no } });
  }
  if (po_no.length > 0) {
    whereClause.OR!.push({ po_no: { in: po_no } });
  }
  if (excludeProjectId) {
    whereClause.NOT = { id: excludeProjectId };
  }

  if (whereClause.OR && whereClause.OR.length > 0) {
    const existingList =
      (await tx.project.findMany({
        where: whereClause,
        select: {
          id: true,
          pr_no: true,
          less_no: true,
          po_no: true,
        },
      })) ?? [];

    for (const existing of existingList) {
      if (existing.pr_no && pr_no.includes(existing.pr_no)) {
        errors.push({ code: 'DUPLICATE_PR_NO', id: existing.pr_no });
      }
      if (existing.less_no && less_no.includes(existing.less_no)) {
        errors.push({ code: 'DUPLICATE_LESS_NO', id: existing.less_no });
      }
      if (existing.po_no && po_no.includes(existing.po_no)) {
        errors.push({ code: 'DUPLICATE_PO_NO', id: existing.po_no });
      }
    }
  }

  return errors;
};

export const createProject = async (
  user: AuthPayload,
  data: CreateProjectDto
): Promise<CreateProjectResponse> => {
  assertCapability(user, Capability.PROJECT_CREATE);
  return await prisma.$transaction(async (tx) => {
    await acquireProjectCreationLock(tx);

    const refErrors = await checkRefNumberDuplication(
      tx,
      data.pr_no ? [data.pr_no] : [],
      data.less_no ? [data.less_no] : [],
      data.po_no ? [data.po_no] : []
    );

    if (refErrors.length > 0) {
      throw new BatchOperationError(
        'Batch Operation Error',
        groupBatchErrors(refErrors),
        400
      );
    }

    if (data.budget_plan_id && data.budget_plan_id.length > 0) {
      const budgetPlans = await tx.budgetPlan.findMany({
        where: { id: { in: data.budget_plan_id } },
        select: { id: true },
      });
      if (budgetPlans.length !== data.budget_plan_id.length) {
        throw new NotFoundError('One or more budget plans not found');
      }
    }

    const receiveNumber = await getReceiveNumberSync(tx, data.budget_year);

    const unitType = await getProcurementTypeToUnitIdMap(tx);
    if (unitType.get(data.procurement_type) == null) {
      throw new NotFoundError(
        `Responsible unit not found for procurement type ${data.procurement_type}`
      );
    }

    const { budget_plan_id, budget_year, ...projectData } = data;
    void budget_plan_id;
    void budget_year;
    const project = await tx.project.create({
      data: {
        ...projectData,
        status: ProjectStatus.UNASSIGNED,
        current_workflow_type: data.procurement_type,
        responsible_unit_id: unitType.get(data.procurement_type),
        procurement_unit_id: unitType.get(data.procurement_type),
        receive_no: receiveNumber,
        created_by: user.id,
      },
    });

    if (data.budget_plan_id && data.budget_plan_id.length > 0) {
      await tx.budgetPlan.updateMany({
        where: { id: { in: data.budget_plan_id } },
        data: { project_id: project.id },
      });
    }

    return project;
  });
};

export const importProjects = async (
  user: AuthPayload,
  data: CreateProjectDto[]
): Promise<ProjectsListResponse> => {
  assertCapability(user, Capability.PROJECT_IMPORT);
  return await prisma.$transaction(async (tx) => {
    await acquireProjectCreationLock(tx);

    const unitType = await getProcurementTypeToUnitIdMap(tx);
    const errors: BatchErrorEntry[] = [];

    for (let i = 0; i < data.length; i++) {
      const d = data[i]!;
      if (unitType.get(d.procurement_type) == null) {
        errors.push({
          code: 'RESPONSIBLE_UNIT_NOT_FOUND',
          id: d.title || String(i),
        });
      }
    }

    const refErrors = await checkRefNumberDuplication(
      tx,
      data.map((d) => d.pr_no).filter((n): n is string => !!n),
      data.map((d) => d.less_no).filter((n): n is string => !!n),
      data.map((d) => d.po_no).filter((n): n is string => !!n)
    );

    errors.push(...refErrors);

    if (errors.length > 0) {
      throw new BatchOperationError(
        'Batch Operation Error',
        groupBatchErrors(errors),
        400
      );
    }

    // Track per-year offsets to avoid gaps when multiple budget_year values are present
    const bufferByYear = new Map<number, number>();

    const receiveNumbers = await Promise.all(
      data.map((d) => {
        const year = d.budget_year || currentBangkokBudgetYear();

        const currentBuffer = bufferByYear.get(year) ?? 0;

        bufferByYear.set(year, currentBuffer + 1);

        return getReceiveNumberSync(tx, d.budget_year, currentBuffer);
      })
    );

    const createdProjects = await tx.project.createManyAndReturn({
      data: data.map((d, i) => {
        const { budget_plan_id, budget_year, ...projectData } = d;
        void budget_plan_id;
        void budget_year;
        return {
          ...projectData,
          status: ProjectStatus.UNASSIGNED,
          current_workflow_type: d.procurement_type,
          responsible_unit_id: unitType.get(d.procurement_type)!,
          procurement_unit_id: unitType.get(d.procurement_type)!,
          receive_no: receiveNumbers[i],
          created_by: user.id,
        };
      }),
    });

    return {
      total: createdProjects.length,
      data: createdProjects,
    };
  });
};

export const updateProjectData = async (
  user: AuthPayload,
  data: UpdateProjectDto
): Promise<UpdateProjectDataResponse> => {
  assertCapability(user, Capability.PROJECT_UPDATE);
  if (!data || !data.updateData || Object.keys(data.updateData).length === 0) {
    throw new BadRequestError('No data provided for update');
  }
  return await prisma.$transaction(async (tx) => {
    const current = await tx.project.findUnique({
      where: { id: data.id },
      include: {
        assignee_procurement: { select: { id: true, full_name: true } },
      },
    });
    if (!current) {
      throw new NotFoundError('Project not found');
    }

    if (current.status === ProjectStatus.CANCELLED) {
      throw new BadRequestError('Cannot update a cancelled project');
    }

    if (data.updateData.installment_rounds !== undefined) {
      await assertInstallmentRoundsCanBeUpdated(tx, current.id);
    }

    const refErrors = await checkRefNumberDuplication(
      tx,
      data.updateData.pr_no ? [data.updateData.pr_no] : [],
      data.updateData.less_no ? [data.updateData.less_no] : [],
      data.updateData.po_no ? [data.updateData.po_no] : [],
      current.id
    );

    if (refErrors.length > 0) {
      throw new BatchOperationError(
        'Batch Operation Error',
        groupBatchErrors(refErrors),
        400
      );
    }

    const { budget_plan_id, ...projectData }: Record<string, any> =
      data.updateData;

    if (data.updateData.procurement_type !== undefined) {
      if (
        current.current_workflow_type === UnitResponsibleType.CONTRACT ||
        Boolean(current.procurement_completed_at) ||
        current.status === ProjectStatus.CLOSED
      ) {
        throw new BadRequestError(
          'Procurement type can only be updated when project is in procurement phase'
        );
      }

      const isProjectHasAnySubmission = await tx.projectSubmission.findFirst({
        where: {
          project_id: data.id,
          step_order: { gte: 1 },
        },
      });
      if (isProjectHasAnySubmission) {
        throw new BadRequestError(
          'Procurement type can only be updated if project has not been submitted to any process'
        );
      }

      const unitType = await getProcurementTypeToUnitIdMap(tx);
      const targetUnitId = unitType.get(data.updateData.procurement_type);
      if (targetUnitId == null) {
        throw new NotFoundError(
          `Responsible unit not found for procurement type ${data.updateData.procurement_type}`
        );
      }
      projectData.responsible_unit_id = targetUnitId;
      projectData.procurement_unit_id = targetUnitId;
      projectData.current_workflow_type = data.updateData.procurement_type;
      projectData.assignee_procurement = { set: [] };
      projectData.status = ProjectStatus.UNASSIGNED;
    }

    const oldValue: Record<string, any> = {};
    Object.keys(projectData).forEach((key) => {
      if (key === 'assignee_procurement') {
        oldValue[key] =
          current.assignee_procurement?.map((a) => a.full_name) ?? [];
      } else {
        oldValue[key] = (current as any)[key];
      }
    });

    const updated = await tx.project.update({
      where: { id: data.id },
      data: { ...projectData },
    });

    if (budget_plan_id && budget_plan_id.length > 0) {
      await tx.budgetPlan.updateMany({
        where: { id: { in: budget_plan_id } },
        data: { project_id: data.id },
      });
    }

    const historyNewValue: Record<string, any> = { ...projectData };
    if (historyNewValue.assignee_procurement) {
      historyNewValue.assignee_procurement = [];
    }

    await createProjectHistoryAndAuditEvent(tx, {
      projectId: data.id,
      action: ProjectActionType.INFORMATION_UPDATE,
      oldValue: { ...oldValue },
      newValue: historyNewValue,
      changedBy: user,
    });

    return updated;
  });
};

type ContractNumberType = 'CU' | 'SP' | 'PSY' | 'NUR' | 'HS';

const CONTRACT_TYPE_BY_DEPARTMENT_ID: Partial<
  Record<string, ContractNumberType>
> = {
  'FAC-SPORTS-SCI': 'SP',
  'FAC-NURSING': 'NUR',
  'FAC-PSYCHOLOGY': 'PSY',
  'FAC-ALLIED-HEALTH': 'HS',
};

const getContractNumberType = (requestingDepartmentId: string) =>
  CONTRACT_TYPE_BY_DEPARTMENT_ID[requestingDepartmentId] ?? 'CU';

const formatGeneratedContractYear = (
  type: ContractNumberType,
  budgetYear: number
) => (type === 'HS' ? String(budgetYear) : String(budgetYear).slice(-2));

const acquireContractNumberLock = async (
  tx: Prisma.TransactionClient,
  type: string,
  year: string | number
) => {
  const lockKey = `${year}:${type}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
};

const createContractNumberRecord = async (
  tx: Prisma.TransactionClient,
  user: AuthPayload,
  type: string,
  contractNo: string
): Promise<{ id: string; contract_no: string }> => {
  const newContract = await tx.projectContractNumber.create({
    data: {
      type,
      contract_no: contractNo,
    },
    select: {
      id: true,
      contract_no: true,
      type: true,
      is_active: true,
      cancellation_reason: true,
    },
  });

  await recordAuditEvent(tx, {
    kind: AuditLogType.CONTRACT_NUMBER,
    eventType: AuditEventType.CONTRACT_NUMBER_CREATED,
    targetType: AuditTargetType.CONTRACT_NUMBER,
    targetId: newContract.id,
    actor: user,
    actorId: user.id,
    targetSnapshot: await buildContractNumberTargetSnapshot(tx, newContract),
    sourceTable: 'project_contract_numbers',
    sourceId: newContract.id,
  });

  return { id: newContract.id, contract_no: newContract.contract_no };
};

export const generateContractNumber = async (
  user: AuthPayload,
  projectId: string,
  budget_year: number
): Promise<{ id: string; contract_no: string }> => {
  assertCapability(user, Capability.CONTRACT_MANAGE);
  return await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({
      where: { id: projectId },
      select: { requesting_dept_id: true },
    });
    if (!project) {
      throw new NotFoundError('Project not found');
    }

    const type = getContractNumberType(project.requesting_dept_id);
    const contractYear = formatGeneratedContractYear(type, budget_year);
    await acquireContractNumberLock(tx, type, contractYear);

    const existingContractNumbers = await tx.projectContractNumber.findMany({
      where: {
        type,
        contract_no: {
          endsWith: `/${contractYear}`,
        },
      },
      select: { contract_no: true },
    });
    const contractNumberPattern = new RegExp(`^(\\d+)\\/${contractYear}$`);
    const highestSequence = existingContractNumbers.reduce(
      (highest, { contract_no }) => {
        const match = contractNumberPattern.exec(contract_no);
        return match ? Math.max(highest, Number(match[1])) : highest;
      },
      0
    );
    const newContractNo = `${highestSequence + 1}/${contractYear}`;

    return createContractNumberRecord(tx, user, type, newContractNo);
  });
};

export const createManualContractNumber = async (
  user: AuthPayload,
  projectId: string,
  contractNo: string
): Promise<{ id: string; contract_no: string }> => {
  assertCapability(user, Capability.CONTRACT_MANAGE);
  return await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({
      where: { id: projectId },
      select: { requesting_dept_id: true },
    });
    if (!project) {
      throw new NotFoundError('Project not found');
    }

    const type = getContractNumberType(project.requesting_dept_id);
    const year = contractNo.slice(contractNo.lastIndexOf('/') + 1);
    await acquireContractNumberLock(tx, type, year);

    return createContractNumberRecord(tx, user, type, contractNo);
  });
};

export const cancelContractNumber = async (
  user: AuthPayload,
  contractId: string,
  reason: string
): Promise<{
  id: string;
  contract_no: string;
  is_active: boolean;
  cancellation_reason: string;
}> => {
  assertCapability(user, Capability.CONTRACT_MANAGE);
  return await prisma.$transaction(async (tx) => {
    const contract = await tx.projectContractNumber.findFirst({
      where: { id: contractId },
      select: {
        id: true,
        contract_no: true,
        is_active: true,
        cancellation_reason: true,
        project: { select: { id: true } },
      },
    });
    if (!contract) {
      throw new BadRequestError('Active contract number not found');
    }

    if (contract.project) {
      await tx.project.update({
        where: { id: contract.project.id },
        data: { contract_no_id: null },
      });
      await createProjectHistoryAndAuditEvent(tx, {
        projectId: contract.project.id,
        action: ProjectActionType.INFORMATION_UPDATE,
        oldValue: { contract_no: contract.contract_no },
        newValue: { contract_no: null },
        changedBy: user,
      });
    }

    if (contract.is_active === false) {
      return {
        id: contract.id,
        contract_no: contract.contract_no,
        is_active: false,
        cancellation_reason: contract.cancellation_reason ?? reason,
      };
    }

    const updated = await tx.projectContractNumber.update({
      where: { id: contractId },
      data: { is_active: false, cancellation_reason: reason },
      select: {
        id: true,
        contract_no: true,
        type: true,
        is_active: true,
        cancellation_reason: true,
      },
    });

    await recordAuditEvent(tx, {
      kind: AuditLogType.CONTRACT_NUMBER,
      eventType: AuditEventType.CONTRACT_NUMBER_CANCELLED,
      targetType: AuditTargetType.CONTRACT_NUMBER,
      targetId: updated.id,
      actor: user,
      actorId: user.id,
      targetSnapshot: await buildContractNumberTargetSnapshot(tx, updated),
      comment: reason,
      sourceTable: 'project_contract_numbers',
      sourceId: updated.id,
    });

    return {
      id: updated.id,
      contract_no: updated.contract_no,
      is_active: updated.is_active,
      cancellation_reason: updated.cancellation_reason!,
    };
  });
};

export const deleteProject = async (
  user: AuthPayload,
  id: string
): Promise<void> => {
  assertCapability(user, Capability.PROJECT_DELETE);
  await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!project) throw new NotFoundError('Project not found');
    await assertProjectCanBeDeleted(tx, id);
    await tx.project.delete({ where: { id } });
  });
};
