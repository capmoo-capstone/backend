import {
  Prisma,
  Project,
  ProjectActionType,
  ProjectStatus,
  SubmissionStatus,
  SubmissionType,
  UnitResponsibleType,
  UserRole,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import { WORKFLOW_STEP_ORDERS } from '../../utils/constant';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  SubmissionEmailFailureError,
} from '../../utils/errors';
import { syncProjectPhases } from '../../utils/phase-status';
import {
  ApproveSubmissionDto,
  CompleteSubmissionDto,
  CreateStaffSubmissionDto,
  CreateVendorSubmissionDto,
  RejectSubmissionDto,
  UpdateProjectForSubmissionSchema,
  VendorSubmissionFilterQuery,
} from './submission.schema';
import { AuthPayload } from '../auth/auth.type';
import {
  ApprovedSubmissionResponse,
  CompletedSubmissionResponse,
  GetSubmissionRoundDto,
  ProjectSubmissionsResponse,
  ProposedSubmissionResponse,
  RejectedSubmissionResponse,
  SubmissionActionResponse,
  VendorSubmissionsResponse,
} from './submission.type';
import { PersistedNotificationResult } from '../notification/notification.type';
import { createProjectHistoryAndAuditEvent } from '../admin/audit-log.service';
import { checkRefNumberDuplication } from '../project/project-data.service';
import {
  notifyApprovalRequired,
  publishPersistedNotifications,
  notifySubmissionRejected,
  notifySignatureRequired,
  notifyVendorSubmissionReceived,
  notifyWorkflowStepApproved,
} from '../notification/notification.service';

import { generatePresignedDownloadUrl } from '../storage/storage.service';
import { bangkokDayEndUtc, bangkokDayStartUtc, nowUtc } from '../../utils/date';
import { assertInstallmentRoundsCanBeUpdated } from '../../utils/project-installment';
import {
  Capability,
  assertCapability,
  hasRole,
  isSuperAdmin,
} from '../../utils/access-policy';
import { assertCanReadProject, projectReadWhere } from '../../utils/project-scope';
import { isHeadOfSupplyUnit } from '../../utils/permissions';
import { sendVendorEmailForProject } from '../email/email.service';
import { rejectCompletedSubmissionForEmailFailure } from './submission-email-failure.service';

const getSubmissionRound = async (
  tx: Prisma.TransactionClient,
  data: GetSubmissionRoundDto
) => {
  const installmentKey = data.installment_no ?? 'none';
  const lockKey = `${data.project_id}:${data.workflow_type}:${installmentKey}:${data.step_order}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

  const lastSubmission = await tx.projectSubmission
    .findFirst({
      where: {
        project_id: data.project_id,
        step_order: data.step_order,
        workflow_type: data.workflow_type,
        installment_no: data.installment_no ?? null,
      },
      orderBy: { submission_round: 'desc' },
      select: { submission_round: true },
    })
    .then((s) => s?.submission_round ?? 0);

  return lastSubmission + 1;
};

const validateInstallmentNo = (
  workflowType: UnitResponsibleType,
  installmentNo: number | undefined,
  installmentRounds: number
) => {
  if (workflowType !== UnitResponsibleType.CONTRACT) {
    if (installmentNo !== undefined) {
      throw new BadRequestError(
        'Installment number is only allowed for CONTRACT workflow'
      );
    }
    return null;
  }

  if (installmentNo === undefined) {
    throw new BadRequestError(
      'Installment number is required for CONTRACT workflow'
    );
  }

  if (installmentNo < 1 || installmentNo > installmentRounds) {
    throw new BadRequestError(
      `Installment number must be between 1 and ${installmentRounds}`
    );
  }

  return installmentNo;
};

type ProjectForUpdate = Pick<
  Project,
  | 'id'
  | 'actual_cost'
  | 'pr_no'
  | 'po_no'
  | 'less_no'
  | 'asset_code'
  | 'vendor_name'
  | 'vendor_email'
  | 'contract_no_id'
  | 'installment_rounds'
  | 'installment_amounts'
>;

const updateProjectForSubmission = async (
  tx: Prisma.TransactionClient,
  project: ProjectForUpdate,
  meta_data: any[],
  userId: string,
  installmentNo?: number | null
) => {
  const dataToUpdate = {};
  meta_data.forEach((item) => {
    if (item.field_key && item.value !== undefined && item.value !== null) {
      dataToUpdate[item.field_key] = item.value;
    }
  });

  const validated = UpdateProjectForSubmissionSchema.safeParse(dataToUpdate);
  if (!validated.success) {
    throw new BadRequestError(
      'Meta data contains invalid fields for project update'
    );
  }

  if (validated.data.installment_rounds !== undefined) {
    await assertInstallmentRoundsCanBeUpdated(tx, project.id);
  }

  const { installment_amount, ...directProjectData } = validated.data;
  const projectUpdateData: Prisma.ProjectUpdateInput = { ...directProjectData };
  const historyNewValue: Record<string, any> = { ...directProjectData };
  const historyOldValue: Record<string, any> = {};

  Object.keys(directProjectData).forEach((key) => {
    historyOldValue[key] = project[key];
  });

  if (installment_amount !== undefined) {
    if (!installmentNo) {
      throw new BadRequestError(
        'Installment number is required to update installment amount'
      );
    }
    if (installmentNo > project.installment_rounds) {
      throw new BadRequestError(
        `Installment number must be between 1 and ${project.installment_rounds}`
      );
    }
    const currentAmounts =
      project.installment_amounts &&
      typeof project.installment_amounts === 'object' &&
      !Array.isArray(project.installment_amounts)
        ? { ...(project.installment_amounts as Record<string, number>) }
        : {};
    const updatedAmounts = {
      ...currentAmounts,
      [installmentNo.toString()]: installment_amount,
    };
    projectUpdateData.installment_amounts = updatedAmounts;
    historyOldValue.installment_amounts = project.installment_amounts;
    historyNewValue.installment_amounts = updatedAmounts;
  }

  if (Object.keys(projectUpdateData).length > 0) {
    await tx.project.update({
      where: { id: project.id },
      data: projectUpdateData,
    });

    await createProjectHistoryAndAuditEvent(tx, {
      projectId: project.id,
      action: ProjectActionType.INFORMATION_UPDATE,
      oldValue: historyOldValue,
      newValue: historyNewValue,
      changedBy: userId,
    });
  }
};

export const getProjectSubmissions = async (
  user: AuthPayload,
  projectId: string
): Promise<ProjectSubmissionsResponse> => {
  const project = await prisma.project
    .findUniqueOrThrow({
      where: { id: projectId },
      select: {
        procurement_type: true,
        installment_rounds: true,
        requesting_dept_id: true,
      },
    })
    .catch(() => {
      throw new NotFoundError('Project not found');
    });
  assertCanReadProject(user, project);

  const submissionData = await prisma.projectSubmission.findMany({
    where: { project_id: projectId },
    orderBy: [{ step_order: 'asc' }, { submission_round: 'desc' }],
    include: {
      documents: true,
      submitter: { select: { full_name: true } },
      approver: { select: { full_name: true } },
      proposer: { select: { full_name: true } },
      completer: { select: { full_name: true } },
    },
  });

  const formattedSubmissions = await Promise.all(
    submissionData.map(async (submission) => ({
      ...submission,
      submitted_by:
        submission.submission_type === SubmissionType.VENDOR
          ? 'ผู้ค้า'
          : (submission.submitter?.full_name ?? null),
      approved_by: submission.approver?.full_name ?? null,
      proposing_by: submission.proposer?.full_name ?? null,
      completed_by: submission.completer?.full_name ?? null,
      documents: await Promise.all(
        submission.documents.map(async (doc) => ({
          field_key: doc.field_key,
          file_name: doc.file_name,
          file_path: doc.file_path,
          download_url: await generatePresignedDownloadUrl(doc.file_path),
        }))
      ),
      submitter: undefined,
      approver: undefined,
      proposer: undefined,
      completer: undefined,
    }))
  );

  const groupByStepOrder = (
    submissions: typeof formattedSubmissions,
    workflowType: UnitResponsibleType
  ) => {
    const map = new Map<
      number,
      {
        step_order: number;
        step_status: SubmissionStatus | 'NOT_STARTED';
        data: typeof formattedSubmissions;
      }
    >();

    for (const stepOrder of WORKFLOW_STEP_ORDERS[workflowType]) {
      map.set(stepOrder, {
        step_order: stepOrder,
        step_status: 'NOT_STARTED',
        data: [],
      });
    }

    for (const submission of submissions) {
      const existing = map.get(submission.step_order);
      if (!existing) continue;
      if (existing.step_status === 'NOT_STARTED') {
        existing.step_status = submission.status;
      }
      existing.data.push(submission);
    }

    return Array.from(map.values()).sort((a, b) => a.step_order - b.step_order);
  };

  const procurementWorkflow =
    project.procurement_type as unknown as UnitResponsibleType;

  const procurementSubmissions = formattedSubmissions.filter(
    (s) => s.workflow_type === procurementWorkflow
  );
  const contractSubmissions = formattedSubmissions.filter(
    (s) => s.workflow_type === UnitResponsibleType.CONTRACT
  );
  const contractByInstallment = Array.from(
    { length: project.installment_rounds },
    (_, index) => {
      const installmentNo = index + 1;
      return {
        installment_no: installmentNo,
        steps: groupByStepOrder(
          contractSubmissions.filter(
            (s) => (s.installment_no ?? 1) === installmentNo
          ),
          UnitResponsibleType.CONTRACT
        ),
      };
    }
  );

  return {
    procurement: groupByStepOrder(procurementSubmissions, procurementWorkflow),
    contract: contractByInstallment,
  };
};

export const getVendorSubmissions = async (
  user: AuthPayload,
  page: number,
  limit: number,
  filter?: VendorSubmissionFilterQuery
): Promise<VendorSubmissionsResponse> => {
  const and: Prisma.ProjectSubmissionWhereInput[] = [
    { submission_type: SubmissionType.VENDOR },
    { workflow_type: UnitResponsibleType.CONTRACT },
    {
      project: {
        status: { not: ProjectStatus.CANCELLED },
      },
    },
  ];
  const projectScope = projectReadWhere(user);
  if (Object.keys(projectScope).length > 0) {
    and.push({ project: projectScope });
  }

  if (filter?.receiveNo?.trim()) {
    const term = filter.receiveNo.trim();
    and.push({
      project: {
        receive_no: {
          contains: term,
          mode: Prisma.QueryMode.insensitive,
        },
      },
    });
  }

  if (filter?.poNo?.trim()) {
    const term = filter.poNo.trim();
    and.push({
      OR: [
        {
          po_no: {
            contains: term,
            mode: Prisma.QueryMode.insensitive,
          },
        },
        {
          project: {
            po_no: {
              contains: term,
              mode: Prisma.QueryMode.insensitive,
            },
          },
        },
      ],
    });
  }

  if (filter?.vendorName?.trim()) {
    const term = filter.vendorName.trim();
    and.push({
      project: {
        vendor_name: {
          contains: term,
          mode: Prisma.QueryMode.insensitive,
        },
      },
    });
  }

  if (filter?.dateFrom || filter?.dateTo) {
    const dateFilter: Prisma.DateTimeFilter = {};
    if (filter.dateFrom) {
      dateFilter.gte = bangkokDayStartUtc(filter.dateFrom);
    }
    if (filter.dateTo) {
      dateFilter.lte = bangkokDayEndUtc(filter.dateTo);
    }
    and.push({ submitted_at: dateFilter });
  }

  const where: Prisma.ProjectSubmissionWhereInput = { AND: and };
  const skip = (page - 1) * limit;

  const [submissions, total] = await prisma.$transaction([
    prisma.projectSubmission.findMany({
      where,
      orderBy: { submitted_at: 'desc' },
      skip,
      take: limit,
      select: {
        id: true,
        po_no: true,
        installment_no: true,
        submitted_at: true,
        documents: true,
        project: {
          select: {
            id: true,
            receive_no: true,
            title: true,
            po_no: true,
            vendor_name: true,
            requesting_dept: { select: { id: true, name: true } },
          },
        },
      },
    }),
    prisma.projectSubmission.count({ where }),
  ]);

  const formattedSubmissions = await Promise.all(
    submissions.map(async (submission) => ({
      ...submission,
      project_id: submission.project.id,
      title: submission.project.title,
      receive_no: submission.project.receive_no,
      po_no: submission.po_no || submission.project.po_no || '',
      vendor_name: submission.project.vendor_name || '',
      requester: {
        dept_id: submission.project.requesting_dept.id,
        dept_name: submission.project.requesting_dept.name,
      },
      documents: await Promise.all(
        submission.documents.map(async (doc) => ({
          field_key: doc.field_key,
          file_name: doc.file_name,
          file_path: doc.file_path,
          download_url: await generatePresignedDownloadUrl(doc.file_path),
        }))
      ),
      project: undefined,
    }))
  );

  return {
    total,
    page,
    pageSize: limit,
    totalPages: Math.ceil(total / limit),
    data: formattedSubmissions,
  };
};

export const createStaffSubmissionsProject = async (
  user: AuthPayload,
  data: CreateStaffSubmissionDto
): Promise<SubmissionActionResponse> => {
  assertCapability(user, Capability.SUBMISSION_CREATE);
  const transactionResult = await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({
      where: { id: data.project_id },
      select: {
        id: true,
        status: true,
        current_workflow_type: true,
        actual_cost: true,
        pr_no: true,
        po_no: true,
        less_no: true,
        contract_no_id: true,
        installment_rounds: true,
        installment_amounts: true,
        asset_code: true,
        vendor_name: true,
        vendor_email: true,
      },
    });
    if (!project) {
      throw new NotFoundError('Project not found');
    }
    if (project.status === ProjectStatus.CANCELLED) {
      throw new BadRequestError(
        'Cannot submit workflow step for a cancelled project'
      );
    }
    if (project.current_workflow_type !== data.workflow_type) {
      throw new BadRequestError(
        'Workflow type does not match project current workflow'
      );
    }

    const metaDataMap: Record<string, any> = {};
    if (data.meta_data && Array.isArray(data.meta_data)) {
      data.meta_data.forEach((item) => {
        if (item.field_key && item.value !== undefined && item.value !== null) {
          metaDataMap[item.field_key] = item.value;
        }
      });
    }
    const validatedMeta =
      UpdateProjectForSubmissionSchema.safeParse(metaDataMap);
    if (!validatedMeta.success && data.required_updating) {
      throw new BadRequestError(
        'Meta data contains invalid fields for project update'
      );
    }
    if (validatedMeta.success) {
      if (
        validatedMeta.data.pr_no ||
        validatedMeta.data.less_no ||
        validatedMeta.data.po_no
      ) {
        await checkRefNumberDuplication(
          tx,
          validatedMeta.data.pr_no ? [validatedMeta.data.pr_no] : [],
          validatedMeta.data.less_no ? [validatedMeta.data.less_no] : [],
          validatedMeta.data.po_no ? [validatedMeta.data.po_no] : [],
          project.id
        );
      }
      if (validatedMeta.data.installment_rounds !== undefined) {
        await assertInstallmentRoundsCanBeUpdated(tx, project.id);
      }
      if (
        validatedMeta.data.installment_amount !== undefined &&
        !data.installment_no
      ) {
        throw new BadRequestError(
          'Installment number is required to update installment amount'
        );
      }
    }

    const installmentNo = validateInstallmentNo(
      data.workflow_type,
      data.installment_no,
      project.installment_rounds
    );

    const submission_round = await getSubmissionRound(tx, {
      project_id: data.project_id,
      type: data.type,
      step_order: data.step_order,
      workflow_type: data.workflow_type,
      installment_no: installmentNo,
    });

    const nextStatus: SubmissionStatus = data.vendor_email
      ? SubmissionStatus.COMPLETED
      : data.required_approval && !isHeadOfSupplyUnit(user)
        ? SubmissionStatus.WAITING_APPROVAL
        : data.required_signature
          ? SubmissionStatus.WAITING_PROPOSAL
          : SubmissionStatus.COMPLETED;

    const submission = await tx.projectSubmission.create({
      data: {
        project_id: data.project_id,
        submitted_by: user.id,
        step_order: data.step_order,
        workflow_type: data.workflow_type,
        installment_no: installmentNo,
        submission_round,
        submission_type: SubmissionType.STAFF,
        status: nextStatus,
        ...(nextStatus === SubmissionStatus.COMPLETED
          ? { completed_at: nowUtc(), completed_by: user.id }
          : {}),
        staff_remark: data.staff_remark,
        meta_data: data.meta_data,
        documents: {
          create: data.files?.map((file) => ({
            field_key: file.field_key,
            file_name: file.file_name,
            file_path: file.file_path,
          })),
        },
      },
      select: {
        id: true,
        project_id: true,
        workflow_type: true,
        step_order: true,
        submission_round: true,
        installment_no: true,
        status: true,
        staff_remark: true,
      },
    });

    await syncProjectPhases(
      tx,
      submission.workflow_type,
      submission.project_id
    );

    if (nextStatus === SubmissionStatus.COMPLETED && data.required_updating) {
      await updateProjectForSubmission(
        tx,
        project,
        data.meta_data,
        user.id,
        installmentNo
      );
    }
    let notificationResults: PersistedNotificationResult[] = [];
    if (nextStatus === SubmissionStatus.WAITING_APPROVAL) {
      notificationResults = await notifyApprovalRequired(tx, {
        project_id: submission.project_id,
        actor_id: user.id,
        step_order: submission.step_order,
      });
    } else if (nextStatus === SubmissionStatus.WAITING_PROPOSAL) {
      notificationResults = await notifySignatureRequired(tx, {
        project_id: submission.project_id,
        actor_id: user.id,
        step_order: submission.step_order,
      });
    }

    return { submission, notificationResults };
  });

  await publishPersistedNotifications(transactionResult.notificationResults);

  if (
    data.vendor_email &&
    transactionResult.submission.status === SubmissionStatus.COMPLETED
  ) {
    try {
      await sendVendorEmailForProject(
        transactionResult.submission.project_id,
        data.vendor_email,
        undefined,
        { submissionId: transactionResult.submission.id }
      );
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : 'Unknown email sending failure';
      await rejectCompletedSubmissionForEmailFailure({
        submissionId: transactionResult.submission.id,
        reason,
        occurredAt: nowUtc(),
      });
      throw new SubmissionEmailFailureError(reason);
    }
  }

  return transactionResult.submission;
};

export const createVendorSubmissionsProject = async (
  data: CreateVendorSubmissionDto
): Promise<SubmissionActionResponse> => {
  const transactionResult = await prisma.$transaction(async (tx) => {
    const project = await tx.project
      .findFirstOrThrow({
        where: { po_no: data.po_no },
        select: {
          id: true,
          status: true,
          current_workflow_type: true,
          installment_rounds: true,
        },
      })
      .catch(() => {
        throw new NotFoundError('Project not found');
      });

    if (project.status === ProjectStatus.CANCELLED) {
      throw new BadRequestError(
        'Cannot submit vendor submission for a cancelled project'
      );
    }

    if (project.current_workflow_type !== data.workflow_type) {
      throw new BadRequestError(
        'Workflow type does not match project current workflow'
      );
    }
    const installmentNo = validateInstallmentNo(
      data.workflow_type,
      data.installment_no,
      project.installment_rounds
    );

    const submission_round = await getSubmissionRound(tx, {
      project_id: project.id,
      type: data.type,
      step_order: data.step_order,
      workflow_type: data.workflow_type,
      installment_no: installmentNo,
    });

    const submission = await tx.projectSubmission.create({
      data: {
        project_id: project.id,
        submitted_by: null,
        step_order: data.step_order,
        workflow_type: data.workflow_type,
        installment_no: installmentNo,
        submission_round,
        submission_type: SubmissionType.VENDOR,
        status: SubmissionStatus.WAITING_APPROVAL,
        po_no: data.po_no,
        meta_data: [{ field_key: 'installment_no', value: installmentNo }],
        documents: {
          create: data.files?.map((file) => ({
            field_key: file.field_key,
            file_name: file.file_name,
            file_path: file.file_path,
          })),
        },
      },
      select: {
        id: true,
        project_id: true,
        workflow_type: true,
        step_order: true,
        submission_round: true,
        installment_no: true,
        status: true,
      },
    });
    await syncProjectPhases(
      tx,
      submission.workflow_type,
      submission.project_id
    );
    const notificationResults = await notifyVendorSubmissionReceived(tx, {
      project_id: submission.project_id,
      submission_id: submission.id,
    });
    return { submission, notificationResults };
  });

  await publishPersistedNotifications(transactionResult.notificationResults);

  return transactionResult.submission;
};

const completeStep0ProjectTransition = async (
  tx: Prisma.TransactionClient,
  projectId: string,
  stepOrder: number,
  user: AuthPayload
) => {
  if (stepOrder !== 0) return;
  const project = await tx.project.findUnique({
    where: { id: projectId },
    select: { status: true, procurement_started_at: true },
  });
  if (project && project.status === ProjectStatus.REVIEW_TOR) {
    await tx.project.update({
      where: { id: projectId },
      data: {
        status: ProjectStatus.IN_PROGRESS,
        ...(!project.procurement_started_at
          ? { procurement_started_at: nowUtc() }
          : {}),
      },
    });
    await createProjectHistoryAndAuditEvent(tx, {
      projectId,
      action: ProjectActionType.STATUS_UPDATE,
      oldValue: { status: ProjectStatus.REVIEW_TOR },
      newValue: { status: ProjectStatus.IN_PROGRESS },
      changedBy: user,
    });
  }
};

export const rejectSubmission = async (
  user: AuthPayload,
  data: RejectSubmissionDto
): Promise<RejectedSubmissionResponse> => {
  assertCapability(user, Capability.SUBMISSION_APPROVE);

  if (
    !data.required_staff_approval &&
    !hasRole(user, UserRole.HEAD_OF_UNIT) &&
    !isSuperAdmin(user)
  ) {
    throw new ForbiddenError('General staff cannot approve this submission');
  }

  const transactionResult = await prisma.$transaction(async (tx) => {
    const updated = await tx.projectSubmission.update({
      where: { id: data.id },
      data: {
        status: SubmissionStatus.REJECTED,
        comment: data.comment,
        approved_by: user.id,
        approved_at: nowUtc(),
      },
      select: {
        id: true,
        project_id: true,
        workflow_type: true,
        step_order: true,
        submission_round: true,
        installment_no: true,
        submitted_by: true,
        status: true,
        comment: true,
        approved_by: true,
        approved_at: true,
      },
    });

    if (updated.step_order === 0) {
      await tx.projectSubmission.create({
        data: {
          project_id: updated.project_id,
          workflow_type: updated.workflow_type,
          step_order: 0,
          submission_round: updated.submission_round + 1,
          submission_type: SubmissionType.STAFF,
          status: SubmissionStatus.WAITING_APPROVAL,
          submitted_by: user.id,
        },
      });
    }

    await syncProjectPhases(tx, updated.workflow_type, updated.project_id);
    const notificationResults = await notifySubmissionRejected(tx, {
      project_id: updated.project_id,
      actor_id: user.id,
      submitter_id: updated.submitted_by,
      step_order: updated.step_order,
      reason: updated.comment,
    });
    return { updated, notificationResults };
  });

  await publishPersistedNotifications(transactionResult.notificationResults);

  return transactionResult.updated;
};

export const approveSubmission = async (
  user: AuthPayload,
  data: ApproveSubmissionDto
): Promise<ApprovedSubmissionResponse> => {
  assertCapability(user, Capability.SUBMISSION_APPROVE);

  if (
    !data.required_staff_approval &&
    !hasRole(user, UserRole.HEAD_OF_UNIT) &&
    !isSuperAdmin(user)
  ) {
    throw new ForbiddenError('General staff cannot approve this submission');
  }

  const transactionResult = await prisma.$transaction(async (tx) => {
    const submission = await tx.projectSubmission.findUnique({
      where: { id: data.id },
      select: { status: true, submitted_by: true, meta_data: true },
    });

    if (!submission) {
      throw new NotFoundError('Submission not found');
    }

    if (submission.status !== SubmissionStatus.WAITING_APPROVAL) {
      throw new BadRequestError(
        'Only submissions with WAITING_APPROVAL status can be approved'
      );
    }

    const updated = await tx.projectSubmission.update({
      where: { id: data.id },
      data: {
        status: data.required_signature
          ? SubmissionStatus.WAITING_PROPOSAL
          : SubmissionStatus.COMPLETED,
        approved_at: nowUtc(),
        approved_by: user.id,
        completed_at: data.required_signature ? null : nowUtc(),
        completed_by: data.required_signature ? null : user.id,
      },
      select: {
        id: true,
        project_id: true,
        workflow_type: true,
        step_order: true,
        submission_round: true,
        installment_no: true,
        status: true,
        approved_at: data.required_signature ? true : false,
        approved_by: data.required_signature ? true : false,
        completed_at: data.required_signature ? false : true,
        completed_by: data.required_signature ? false : true,
      },
    });

    if (updated.status === SubmissionStatus.COMPLETED) {
      await completeStep0ProjectTransition(
        tx,
        updated.project_id,
        updated.step_order,
        user
      );
    }

    await syncProjectPhases(tx, updated.workflow_type, updated.project_id);
    const notificationResults = data.required_signature
      ? await notifySignatureRequired(tx, {
          project_id: updated.project_id,
          actor_id: user.id,
          step_order: updated.step_order,
        })
      : await notifyWorkflowStepApproved(tx, {
          project_id: updated.project_id,
          actor_id: user.id,
          submitter_id: submission.submitted_by,
          step_order: updated.step_order,
        });

    return { updated, notificationResults };
  });

  await publishPersistedNotifications(transactionResult.notificationResults);

  return transactionResult.updated;
};

export const proposeSubmission = async (
  user: AuthPayload,
  id: string
): Promise<ProposedSubmissionResponse> => {
  assertCapability(user, Capability.SUBMISSION_PROPOSE);
  return await prisma.$transaction(async (tx) => {
    const submission = await tx.projectSubmission.findUnique({
      where: { id },
      select: { status: true },
    });

    if (!submission) {
      throw new NotFoundError('Submission not found');
    }

    if (submission.status !== SubmissionStatus.WAITING_PROPOSAL) {
      throw new BadRequestError(
        'Only submissions with WAITING_PROPOSAL status can be signed and completed'
      );
    }

    const updated = await tx.projectSubmission.update({
      where: { id },
      data: {
        status: SubmissionStatus.WAITING_SIGNATURE,
        proposing_at: nowUtc(),
        proposing_by: user.id,
      },
      select: {
        id: true,
        project_id: true,
        workflow_type: true,
        step_order: true,
        submission_round: true,
        installment_no: true,
        status: true,
        proposing_at: true,
        proposing_by: true,
      },
    });
    await syncProjectPhases(tx, updated.workflow_type, updated.project_id);
    return updated;
  });
};

export const signAndCompleteSubmission = async (
  user: AuthPayload,
  data: CompleteSubmissionDto
): Promise<CompletedSubmissionResponse> => {
  assertCapability(user, Capability.SUBMISSION_SIGN);
  const transactionResult = await prisma.$transaction(async (tx) => {
    const submission = await tx.projectSubmission.findUnique({
      where: { id: data.id },
      select: {
        status: true,
        submitted_by: true,
        meta_data: true,
        installment_no: true,
      },
    });

    if (!submission) {
      throw new NotFoundError('Submission not found');
    }
    if (submission.status !== SubmissionStatus.WAITING_SIGNATURE) {
      throw new BadRequestError(
        'Only submissions with WAITING_SIGNATURE status can be completed'
      );
    }

    const updated = await tx.projectSubmission.update({
      where: { id: data.id },
      data: {
        status: SubmissionStatus.COMPLETED,
        completed_at: nowUtc(),
        completed_by: user.id,
        signed_at: data.signed_at ?? nowUtc(),
      },
      select: {
        id: true,
        project_id: true,
        workflow_type: true,
        step_order: true,
        submission_round: true,
        installment_no: true,
        status: true,
        completed_at: true,
        completed_by: true,
        signed_at: true,
      },
    });

    if (data.files && data.files.length > 0) {
      await tx.projectDocument.createMany({
        data: data.files.map((file) => ({
          submission_id: data.id,
          field_key: file.field_key ?? null,
          file_name: file.file_name,
          file_path: file.file_path,
        })),
      });
    }
    await syncProjectPhases(tx, updated.workflow_type, updated.project_id);
    if (data.required_updating) {
      const project = await tx.project.findUnique({
        where: { id: updated.project_id },
        select: {
          id: true,
          actual_cost: true,
          pr_no: true,
          po_no: true,
          less_no: true,
          contract_no_id: true,
          asset_code: true,
          vendor_name: true,
          vendor_email: true,
          installment_rounds: true,
          installment_amounts: true,
          current_workflow_type: true,
        },
      });
      await updateProjectForSubmission(
        tx,
        project,
        submission.meta_data,
        user.id,
        submission.installment_no
      );
    }
    const notificationResults = await notifyWorkflowStepApproved(tx, {
      project_id: updated.project_id,
      actor_id: user.id,
      submitter_id: submission.submitted_by,
      step_order: updated.step_order,
    });
    return { updated, notificationResults };
  });

  await publishPersistedNotifications(transactionResult.notificationResults);

  return transactionResult.updated;
};
