import {
  ProcurementType,
  ProjectActionType,
  ProjectStatus,
  SubmissionStatus,
  SubmissionType,
  UnitResponsibleType,
  UserRole,
} from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  SubmissionEmailFailureError,
} from '../../utils/errors';
import { syncProjectPhases } from '../../utils/phase-status';
import { txMock, prismaMock } from '../../test/prisma-mock';
import { generatePresignedDownloadUrl } from '../storage/storage.service';
import {
  approveSubmission,
  createStaffSubmissionsProject,
  createVendorSubmissionsProject,
  getProjectSubmissions,
  getVendorSubmissions,
  proposeSubmission,
  rejectSubmission,
  signAndCompleteSubmission,
} from '../submission/submission.service';
import { CreateStaffSubmissionSchema } from '../submission/submission.schema';
import { OPS_DEPT_ID } from '../../utils/constant';
import * as NotificationEmailService from '../email/email.service';
import * as SubmissionEmailFailureService from '../submission/submission-email-failure.service';

vi.mock('../../utils/phase-status', () => ({
  syncProjectPhases: vi.fn().mockResolvedValue({ id: 'project-1' }),
}));

vi.mock('../storage/storage.service', () => ({
  generatePresignedDownloadUrl: vi.fn(
    async (key: string) => `https://files.test/${key}`
  ),
}));

vi.mock('../notification/realtime/notification-realtime.service', () => ({
  publishNotificationRealtimeEvent: vi.fn().mockResolvedValue(undefined),
}));

const mockedSyncProjectPhases = vi.mocked(syncProjectPhases);
const mockedDownloadUrl = vi.mocked(generatePresignedDownloadUrl);

const user = {
  id: 'user-1',
  full_name: 'Staff User',
  roles: [{ role: 'SUPER_ADMIN' }],
} as any;

const staffSubmissionDto = (overrides = {}) =>
  ({
    project_id: 'project-1',
    type: SubmissionType.STAFF,
    step_order: 1,
    workflow_type: UnitResponsibleType.LT100K,
    required_approval: true,
    required_updating: false,
    meta_data: [],
    files: [
      { field_key: 'proposal', file_name: 'proposal.pdf', file_path: 'p.pdf' },
    ],
    ...overrides,
  }) as any;

describe('submission.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
  });

  it('getProjectSubmissions groups procurement and contract submissions and signs document URLs', async () => {
    prismaMock.project.findUniqueOrThrow.mockResolvedValue({
      procurement_type: ProcurementType.LT100K,
      installment_rounds: 2,
    });
    prismaMock.projectSubmission.findMany.mockResolvedValue([
      {
        id: 'submission-1',
        project_id: 'project-1',
        workflow_type: UnitResponsibleType.LT100K,
        step_order: 1,
        status: SubmissionStatus.COMPLETED,
        documents: [
          { field_key: 'proposal', file_name: 'a.pdf', file_path: 'a.pdf' },
        ],
        submitter: { full_name: 'Staff' },
        approver: null,
        proposer: null,
        completer: null,
      },
      {
        id: 'submission-2',
        project_id: 'project-1',
        workflow_type: UnitResponsibleType.CONTRACT,
        installment_no: 1,
        step_order: 2,
        status: SubmissionStatus.WAITING_SIGNATURE,
        documents: [
          { field_key: 'contract', file_name: 'b.pdf', file_path: 'b.pdf' },
        ],
        submitter: null,
        approver: null,
        proposer: { full_name: 'Document Staff' },
        completer: null,
      },
    ]);

    const result = await getProjectSubmissions(user, 'project-1');

    expect(result.procurement[0]).toMatchObject({
      step_order: 0,
      step_status: 'NOT_STARTED',
    });
    expect(result.procurement[1]).toMatchObject({
      step_order: 1,
      step_status: SubmissionStatus.COMPLETED,
    });
    expect(result.contract).toHaveLength(2);
    expect(result.contract[0].steps[1]).toMatchObject({
      step_order: 2,
      step_status: SubmissionStatus.WAITING_SIGNATURE,
    });
    expect(mockedDownloadUrl).toHaveBeenCalledWith('a.pdf');
    expect(result.procurement[1].data[0].documents[0].download_url).toBe(
      'https://files.test/a.pdf'
    );
  });

  it('getVendorSubmissions returns paginated vendor submissions with flattened project fields', async () => {
    prismaMock.projectSubmission.findMany.mockResolvedValue([
      {
        id: 'submission-1',
        po_no: 'PO-1',
        submitted_at: new Date('2026-06-01T00:00:00.000Z'),
        documents: [
          {
            field_key: 'invoice',
            file_name: 'invoice.pdf',
            file_path: 'invoice.pdf',
          },
        ],
        project: {
          id: 'project-1',
          receive_no: '2569/00001',
          title: 'Contract work',
          vendor_name: 'Vendor Co',
          requesting_dept: { id: 'dept-1', name: 'Requester Dept' },
        },
      },
    ]);
    prismaMock.projectSubmission.count.mockResolvedValue(1);

    const result = await getVendorSubmissions(user, 1, 10, {
      search: 'Vendor',
      dateFrom: new Date('2026-06-01'),
      dateTo: new Date('2026-06-01'),
    } as any);

    expect(result.total).toBe(1);
    expect(result.data[0]).toMatchObject({
      project_id: 'project-1',
      title: 'Contract work',
      receive_no: '2569/00001',
      vendor_name: 'Vendor Co',
      requester: { dept_id: 'dept-1', dept_name: 'Requester Dept' },
    });
    expect(prismaMock.projectSubmission.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 0,
        take: 10,
        orderBy: { submitted_at: 'desc' },
      })
    );
  });

  it('getVendorSubmissions filters by receiveNo, poNo, and vendorName', async () => {
    prismaMock.projectSubmission.findMany.mockResolvedValue([]);
    prismaMock.projectSubmission.count.mockResolvedValue(0);

    await getVendorSubmissions(user, 1, 10, {
      receiveNo: '2569/00001',
      poNo: '1234567890',
      vendorName: 'Acme',
    });

    const findManyCall =
      prismaMock.projectSubmission.findMany.mock.calls.at(-1)?.[0];
    expect(findManyCall?.where).toEqual({
      AND: [
        { submission_type: 'VENDOR' },
        { workflow_type: 'CONTRACT' },
        {
          project: {
            status: { not: 'CANCELLED' },
          },
        },
        {
          project: {
            receive_no: { contains: '2569/00001', mode: 'insensitive' },
          },
        },
        {
          OR: [
            { po_no: { contains: '1234567890', mode: 'insensitive' } },
            {
              project: {
                po_no: { contains: '1234567890', mode: 'insensitive' },
              },
            },
          ],
        },
        { project: { vendor_name: { contains: 'Acme', mode: 'insensitive' } } },
      ],
    });
  });

  it('createStaffSubmissionsProject creates a waiting-approval submission under an advisory lock and syncs phases', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.LT100K,
      installment_rounds: 1,
      budget: 1000,
    });
    txMock.projectSubmission.findFirst.mockResolvedValue(null);
    txMock.projectSubmission.create.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.WAITING_APPROVAL,
    });

    const result = await createStaffSubmissionsProject(
      user,
      staffSubmissionDto()
    );

    expect(result.status).toBe(SubmissionStatus.WAITING_APPROVAL);
    expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(txMock.projectSubmission.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          submission_round: 1,
          status: SubmissionStatus.WAITING_APPROVAL,
          submission_type: SubmissionType.STAFF,
        }),
      })
    );
    expect(mockedSyncProjectPhases).toHaveBeenCalledWith(
      txMock,
      UnitResponsibleType.LT100K,
      'project-1'
    );
  });

  it('createStaffSubmissionsProject creates a completed submission when approval is not required', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.LT100K,
      installment_rounds: 1,
      budget: 1000,
    });
    txMock.projectSubmission.findFirst.mockResolvedValue({
      submission_round: 2,
    });
    txMock.projectSubmission.create.mockResolvedValue({
      id: 'submission-3',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 3,
      status: SubmissionStatus.COMPLETED,
    });

    const result = await createStaffSubmissionsProject(
      user,
      staffSubmissionDto({
        required_approval: false,
        required_updating: true,
        meta_data: [{ field_key: 'actual_cost', value: 1250.5 }],
      })
    );

    expect(result.status).toBe(SubmissionStatus.COMPLETED);
    expect(txMock.projectSubmission.create.mock.calls[0][0].data.status).toBe(
      SubmissionStatus.COMPLETED
    );
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: { actual_cost: 1250.5 },
    });
  });

  it('completes an email-enabled submission before sending and links the email to it', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.LT100K,
      installment_rounds: 1,
    });
    txMock.projectSubmission.findFirst.mockResolvedValue(null);
    txMock.projectSubmission.create.mockResolvedValue({
      id: 'submission-email-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.COMPLETED,
    });
    const sendSpy = vi
      .spyOn(NotificationEmailService, 'sendVendorEmailForProject')
      .mockResolvedValue({
        projectId: 'project-1',
        recipientEmail: 'vendor@example.com',
        subject: 'PO',
      });

    const result = await createStaffSubmissionsProject(
      user,
      staffSubmissionDto({
        required_approval: true,
        required_signature: true,
        vendor_email: {
          recipient: 'vendor@example.com',
          templateId: 'VENDOR_PO_REQUEST',
          data: { poNumber: 'PO-1', vendorName: 'Vendor' },
        },
      })
    );

    expect(result.status).toBe(SubmissionStatus.COMPLETED);
    expect(txMock.projectSubmission.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: SubmissionStatus.COMPLETED,
          completed_by: user.id,
          completed_at: expect.any(Date),
        }),
      })
    );
    expect(sendSpy).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({ recipient: 'vendor@example.com' }),
      undefined,
      { submissionId: 'submission-email-1' }
    );
  });

  it('rejects a completed email-enabled submission when the initial send fails', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.LT100K,
      installment_rounds: 1,
    });
    txMock.projectSubmission.findFirst.mockResolvedValue(null);
    txMock.projectSubmission.create.mockResolvedValue({
      id: 'submission-email-2',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.COMPLETED,
    });
    vi.spyOn(
      NotificationEmailService,
      'sendVendorEmailForProject'
    ).mockRejectedValue(new Error('Domain not verified'));
    const rejectSpy = vi
      .spyOn(
        SubmissionEmailFailureService,
        'rejectCompletedSubmissionForEmailFailure'
      )
      .mockResolvedValue(true);

    await expect(
      createStaffSubmissionsProject(
        user,
        staffSubmissionDto({
          vendor_email: {
            recipient: 'bad@example.com',
            templateId: 'VENDOR_PO_REQUEST',
            data: { poNumber: 'PO-1' },
          },
        })
      )
    ).rejects.toMatchObject({
      code: 'submission_email_failed',
      message: 'Domain not verified',
    } satisfies Partial<SubmissionEmailFailureError>);

    expect(rejectSpy).toHaveBeenCalledWith({
      submissionId: 'submission-email-2',
      reason: 'Domain not verified',
      occurredAt: expect.any(Date),
    });
  });

  it('CreateStaffSubmissionSchema parses require_signature correctly', () => {
    const rawWithRequireSig = {
      project_id: '11111111-1111-4111-a111-111111111111',
      type: SubmissionType.STAFF,
      step_order: 1,
      workflow_type: UnitResponsibleType.LT100K,
      required_approval: true,
      required_signature: true,
      required_updating: false,
    };
    const parsed = CreateStaffSubmissionSchema.parse(rawWithRequireSig);
    expect(parsed.required_signature).toBe(true);
  });

  it('createStaffSubmissionsProject creates WAITING_PROPOSAL for Head of Unit when require_signature is true', async () => {
    const headOfUnitUser = {
      id: 'hou-1',
      full_name: 'Head of Unit',
      roles: [
        {
          role: UserRole.HEAD_OF_UNIT,
          dept_id: OPS_DEPT_ID,
          unit_id: 'unit-1',
        },
      ],
    } as any;

    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      current_workflow_type: UnitResponsibleType.LT100K,
      installment_rounds: 1,
    });
    txMock.projectSubmission.findFirst.mockResolvedValue(null);
    txMock.projectSubmission.create.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.WAITING_PROPOSAL,
    });
    txMock.userOrganizationRole.findMany.mockResolvedValue([]);
    txMock.userDelegation.findMany.mockResolvedValue([]);
    txMock.user.findMany.mockResolvedValue([]);

    const result = await createStaffSubmissionsProject(
      headOfUnitUser,
      staffSubmissionDto({
        required_approval: true,
        required_signature: true,
      })
    );

    expect(result.status).toBe(SubmissionStatus.WAITING_PROPOSAL);
    expect(txMock.projectSubmission.create.mock.calls[0][0].data.status).toBe(
      SubmissionStatus.WAITING_PROPOSAL
    );
  });

  it('createStaffSubmissionsProject creates COMPLETED for Head of Unit when require_signature is false', async () => {
    const headOfUnitUser = {
      id: 'hou-1',
      full_name: 'Head of Unit',
      roles: [
        {
          role: UserRole.HEAD_OF_UNIT,
          dept_id: OPS_DEPT_ID,
          unit_id: 'unit-1',
        },
      ],
    } as any;

    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      current_workflow_type: UnitResponsibleType.LT100K,
      installment_rounds: 1,
    });
    txMock.projectSubmission.findFirst.mockResolvedValue(null);
    txMock.projectSubmission.create.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.COMPLETED,
    });

    const result = await createStaffSubmissionsProject(
      headOfUnitUser,
      staffSubmissionDto({
        required_approval: true,
        require_signature: false,
      })
    );

    expect(result.status).toBe(SubmissionStatus.COMPLETED);
    expect(txMock.projectSubmission.create.mock.calls[0][0].data.status).toBe(
      SubmissionStatus.COMPLETED
    );
  });

  it('createStaffSubmissionsProject rejects workflow mismatches before creating a submission', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.CONTRACT,
      installment_rounds: 1,
    });

    await expect(
      createStaffSubmissionsProject(user, staffSubmissionDto())
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(txMock.projectSubmission.create).not.toHaveBeenCalled();
  });

  it('createStaffSubmissionsProject rejects submissions for cancelled projects', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.CANCELLED,
      current_workflow_type: UnitResponsibleType.LT100K,
      installment_rounds: 1,
    });

    await expect(
      createStaffSubmissionsProject(user, staffSubmissionDto())
    ).rejects.toThrow(
      new BadRequestError('Cannot submit workflow step for a cancelled project')
    );
    expect(txMock.projectSubmission.create).not.toHaveBeenCalled();
  });

  it('createVendorSubmissionsProject rejects submissions for cancelled projects', async () => {
    txMock.project.findFirstOrThrow.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.CANCELLED,
      current_workflow_type: UnitResponsibleType.CONTRACT,
      installment_rounds: 2,
    });

    await expect(
      createVendorSubmissionsProject({
        po_no: 'PO-123',
        workflow_type: UnitResponsibleType.CONTRACT,
        step_order: 1,
        installment_no: 1,
      } as any)
    ).rejects.toThrow(
      new BadRequestError(
        'Cannot submit vendor submission for a cancelled project'
      )
    );
  });

  it('createVendorSubmissionsProject resolves project by PO, locks the round, and syncs phases', async () => {
    txMock.project.findFirstOrThrow.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.CONTRACT,
      installment_rounds: 2,
    });
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      responsible_unit_id: 'unit-1',
      created_by: 'user-1',
      assignee_procurement: [],
      assignee_contract: [
        { id: 'contract-1', full_name: 'Contract One', email: null },
      ],
      creator: { id: 'user-1', full_name: 'User One', email: null },
    });
    txMock.userOrganizationRole.findMany.mockResolvedValue([
      {
        user: { id: 'finance-1', full_name: 'Finance One', email: null },
      },
    ]);
    txMock.userDelegation.findMany.mockResolvedValue([]);
    txMock.user.findMany.mockImplementation(async (args: any) => {
      const ids = args?.where?.id?.in ?? [];
      return ids.map((id: string) => ({ id }));
    });
    txMock.notification.findFirst.mockResolvedValue(null);
    txMock.notification.create
      .mockResolvedValueOnce({
        id: 'notification-contract-1',
        user_id: 'contract-1',
        project_id: 'project-1',
        category: 'VENDOR_SUBMISSIONS',
        priority: 'HIGH',
        title: 'ผู้ค้าส่งเอกสารแล้ว',
        body: 'ผู้ค้าได้ส่งเอกสารสำหรับโครงการ "Project 1" แล้ว',
        target_path: '/app/vendor-response',
        action_label: 'เปิดรายการ',
        requires_action: true,
        is_read: false,
        read_at: null,
        created_at: new Date('2026-06-01T00:00:00.000Z'),
        metadata: { notification_kind: 'ASSIGNED_DOCUMENT' },
      })
      .mockResolvedValueOnce({
        id: 'notification-finance-1',
        user_id: 'finance-1',
        project_id: 'project-1',
        category: 'FINANCE_HANDOFFS',
        priority: 'MEDIUM',
        title: 'มีงานพร้อมส่งต่อการเงิน',
        body: 'โครงการ "Project 1" มีเอกสารจากผู้ค้าพร้อมสำหรับขั้นตอนการเงิน',
        target_path: '/app/projects/project-1',
        action_label: 'เปิดโครงการ',
        requires_action: false,
        is_read: false,
        read_at: null,
        created_at: new Date('2026-06-01T00:00:00.000Z'),
        metadata: { notification_kind: 'FINANCE_SUBMIT' },
      });
    txMock.notification.groupBy.mockResolvedValue([
      { user_id: 'contract-1', _count: { _all: 1 } },
      { user_id: 'finance-1', _count: { _all: 1 } },
    ]);
    txMock.projectSubmission.findFirst.mockResolvedValue(null);
    txMock.projectSubmission.create.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.CONTRACT,
      step_order: 2,
      submission_round: 1,
      installment_no: 1,
      status: SubmissionStatus.WAITING_APPROVAL,
    });

    const result = await createVendorSubmissionsProject({
      type: SubmissionType.VENDOR,
      workflow_type: UnitResponsibleType.CONTRACT,
      step_order: 2,
      po_no: 'PO-1',
      installment_no: 1,
      files: [
        {
          field_key: 'invoice',
          file_name: 'invoice.pdf',
          file_path: 'invoice.pdf',
        },
      ],
    });

    expect(result.status).toBe(SubmissionStatus.WAITING_APPROVAL);
    expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(mockedSyncProjectPhases).toHaveBeenCalledWith(
      txMock,
      UnitResponsibleType.CONTRACT,
      'project-1'
    );
    expect(txMock.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user_id: 'contract-1',
          category: 'VENDOR_SUBMISSIONS',
          dedupe_key: 'vendor-submission:submission-1',
          metadata: expect.objectContaining({
            notification_kind: 'ASSIGNED_DOCUMENT',
          }),
        }),
      })
    );
    expect(txMock.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user_id: 'finance-1',
          category: 'FINANCE_HANDOFFS',
          dedupe_key: 'finance-handoff:submission-1',
          metadata: expect.objectContaining({
            notification_kind: 'FINANCE_SUBMIT',
          }),
        }),
      })
    );
    expect(txMock.notification.create).toHaveBeenCalledTimes(2);
  });

  it('createStaffSubmissionsProject requires installment number for contract workflow', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.CONTRACT,
      installment_rounds: 2,
    });

    await expect(
      createStaffSubmissionsProject(
        user,
        staffSubmissionDto({
          workflow_type: UnitResponsibleType.CONTRACT,
        })
      )
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(txMock.projectSubmission.create).not.toHaveBeenCalled();
  });

  it('createVendorSubmissionsProject rejects installment numbers outside project range', async () => {
    txMock.project.findFirstOrThrow.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.CONTRACT,
      installment_rounds: 2,
    });

    await expect(
      createVendorSubmissionsProject({
        type: SubmissionType.VENDOR,
        workflow_type: UnitResponsibleType.CONTRACT,
        step_order: 2,
        po_no: 'PO-1',
        installment_no: 3,
        files: [],
      })
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(txMock.projectSubmission.create).not.toHaveBeenCalled();
  });

  it('createStaffSubmissionsProject increments submission rounds independently per installment', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.CONTRACT,
      installment_rounds: 2,
    });
    txMock.projectSubmission.findFirst.mockResolvedValue({
      submission_round: 1,
    });
    txMock.projectSubmission.create.mockResolvedValue({
      id: 'submission-2',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.CONTRACT,
      step_order: 1,
      submission_round: 2,
      installment_no: 2,
      status: SubmissionStatus.COMPLETED,
    });

    const result = await createStaffSubmissionsProject(
      user,
      staffSubmissionDto({
        workflow_type: UnitResponsibleType.CONTRACT,
        installment_no: 2,
        required_approval: false,
      })
    );

    expect(result.submission_round).toBe(2);
    expect(txMock.projectSubmission.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          installment_no: 2,
        }),
      })
    );
  });

  it('createVendorSubmissionsProject maps missing PO projects to NotFoundError', async () => {
    txMock.project.findFirstOrThrow.mockRejectedValue(new Error('missing'));

    await expect(
      createVendorSubmissionsProject({
        type: SubmissionType.VENDOR,
        workflow_type: UnitResponsibleType.CONTRACT,
        step_order: 2,
        po_no: 'PO-404',
        installment_no: 1,
        files: [],
      })
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('approveSubmission moves waiting-approval submissions to completed when no signature is required', async () => {
    txMock.projectSubmission.findUnique.mockResolvedValue({
      status: SubmissionStatus.WAITING_APPROVAL,
      submitted_by: 'submitter-1',
    });
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      responsible_unit_id: 'unit-1',
      created_by: 'user-1',
      assignee_procurement: [],
      assignee_contract: [],
      creator: { id: 'user-1', full_name: 'User One', email: null },
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.COMPLETED,
      completed_by: user.id,
    });

    const result = await approveSubmission(user, {
      id: 'submission-1',
      required_signature: false,
    } as any);

    expect(result.status).toBe(SubmissionStatus.COMPLETED);
    expect(txMock.projectSubmission.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: SubmissionStatus.COMPLETED,
          completed_by: user.id,
        }),
      })
    );
    expect(mockedSyncProjectPhases).toHaveBeenCalledWith(
      txMock,
      UnitResponsibleType.LT100K,
      'project-1'
    );
  });

  it('approveSubmission rejects submissions that are not waiting approval', async () => {
    txMock.projectSubmission.findUnique.mockResolvedValue({
      status: SubmissionStatus.COMPLETED,
      submitted_by: 'submitter-1',
    });

    await expect(
      approveSubmission(user, {
        id: 'submission-1',
        required_signature: true,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('approveSubmission throws ForbiddenError when general staff attempts to approve without required_staff_approval', async () => {
    const generalStaffUser = {
      id: 'staff-1',
      full_name: 'General Staff',
      roles: [{ role: UserRole.GENERAL_STAFF, dept_id: 'DEPT-SUP-OPS' }],
    } as any;

    await expect(
      approveSubmission(generalStaffUser, {
        id: 'submission-1',
        required_signature: false,
        required_staff_approval: false,
      })
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('approveSubmission allows general staff when required_staff_approval is true', async () => {
    const generalStaffUser = {
      id: 'staff-1',
      full_name: 'General Staff',
      roles: [{ role: UserRole.GENERAL_STAFF, dept_id: 'DEPT-SUP-OPS' }],
    } as any;

    txMock.projectSubmission.findUnique.mockResolvedValue({
      status: SubmissionStatus.WAITING_APPROVAL,
      submitted_by: 'submitter-1',
    });
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      responsible_unit_id: 'unit-1',
      created_by: 'user-1',
      assignee_procurement: [],
      assignee_contract: [],
      creator: { id: 'user-1', full_name: 'User One', email: null },
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.COMPLETED,
      completed_by: generalStaffUser.id,
    });

    const result = await approveSubmission(generalStaffUser, {
      id: 'submission-1',
      required_signature: false,
      required_staff_approval: true,
    });

    expect(result.status).toBe(SubmissionStatus.COMPLETED);
  });

  it('approveSubmission allows head of unit when required_staff_approval is false', async () => {
    const headOfUnitUser = {
      id: 'head-1',
      full_name: 'Head of Unit',
      roles: [{ role: UserRole.HEAD_OF_UNIT, dept_id: 'DEPT-SUP-OPS' }],
    } as any;

    txMock.projectSubmission.findUnique.mockResolvedValue({
      status: SubmissionStatus.WAITING_APPROVAL,
      submitted_by: 'submitter-1',
    });
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      responsible_unit_id: 'unit-1',
      created_by: 'user-1',
      assignee_procurement: [],
      assignee_contract: [],
      creator: { id: 'user-1', full_name: 'User One', email: null },
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.COMPLETED,
      completed_by: headOfUnitUser.id,
    });

    const result = await approveSubmission(headOfUnitUser, {
      id: 'submission-1',
      required_signature: false,
      required_staff_approval: false,
    });

    expect(result.status).toBe(SubmissionStatus.COMPLETED);
  });

  it('proposeSubmission moves waiting-proposal submissions to waiting signature', async () => {
    txMock.projectSubmission.findUnique.mockResolvedValue({
      status: SubmissionStatus.WAITING_PROPOSAL,
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.WAITING_SIGNATURE,
    });

    const result = await proposeSubmission(user, 'submission-1');

    expect(result.status).toBe(SubmissionStatus.WAITING_SIGNATURE);
    expect(mockedSyncProjectPhases).toHaveBeenCalled();
  });

  it('signAndCompleteSubmission completes the submission and updates project fields when required', async () => {
    txMock.projectSubmission.findUnique.mockResolvedValue({
      status: SubmissionStatus.WAITING_SIGNATURE,
      submitted_by: 'submitter-1',
      meta_data: [
        { field_key: 'po_no', value: 'PO-2' },
        { field_key: 'actual_cost', value: 1250.5 },
      ],
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.CONTRACT,
      step_order: 2,
      submission_round: 1,
      status: SubmissionStatus.COMPLETED,
    });
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      actual_cost: 1000,
      po_no: 'PO-1',
      pr_no: null,
      less_no: null,
      contract_no_id: null,
      asset_code: null,
      vendor_name: null,
      vendor_email: null,
      current_workflow_type: UnitResponsibleType.CONTRACT,
    });

    const result = await signAndCompleteSubmission(user, {
      id: 'submission-1',
      required_updating: true,
    } as any);

    expect(result.status).toBe(SubmissionStatus.COMPLETED);
    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: { po_no: 'PO-2', actual_cost: 1250.5 },
    });
    expect(txMock.projectHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          old_value: { po_no: 'PO-1', actual_cost: 1000 },
          new_value: { po_no: 'PO-2', actual_cost: 1250.5 },
        }),
      })
    );
  });

  it('signAndCompleteSubmission saves provided signed_at and creates document records when files are provided', async () => {
    const customSignDate = new Date('2026-08-20T10:00:00.000Z');
    txMock.projectSubmission.findUnique.mockResolvedValue({
      status: SubmissionStatus.WAITING_SIGNATURE,
      submitted_by: 'submitter-1',
      meta_data: [],
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.CONTRACT,
      step_order: 2,
      submission_round: 1,
      status: SubmissionStatus.COMPLETED,
      completed_at: customSignDate,
      completed_by: user.id,
      signed_at: customSignDate,
    });
    txMock.projectDocument.createMany.mockResolvedValue({ count: 1 });
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      requesting_dept_id: 'dept-1',
    });

    const result = await signAndCompleteSubmission(user, {
      id: 'submission-1',
      required_updating: false,
      signed_at: customSignDate,
      files: [
        {
          field_key: 'signed_doc',
          file_name: 'contract_signed.pdf',
          file_path: 'projects/1/contract_signed.pdf',
        },
      ],
    } as any);

    expect(result.status).toBe(SubmissionStatus.COMPLETED);
    expect(txMock.projectSubmission.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'submission-1' },
        data: expect.objectContaining({
          signed_at: customSignDate,
          status: SubmissionStatus.COMPLETED,
        }),
      })
    );
    expect(txMock.projectDocument.createMany).toHaveBeenCalledWith({
      data: [
        {
          submission_id: 'submission-1',
          field_key: 'signed_doc',
          file_name: 'contract_signed.pdf',
          file_path: 'projects/1/contract_signed.pdf',
        },
      ],
    });
  });

  it('signAndCompleteSubmission rejects submissions that are not waiting signature', async () => {
    txMock.projectSubmission.findUnique.mockResolvedValue({
      status: SubmissionStatus.WAITING_PROPOSAL,
      submitted_by: 'submitter-1',
      meta_data: [],
    });

    await expect(
      signAndCompleteSubmission(user, {
        id: 'submission-1',
        required_updating: false,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('rejects installment-round changes from submission metadata outside CONTRACT workflow', async () => {
    txMock.projectSubmission.findUnique.mockResolvedValue({
      status: SubmissionStatus.WAITING_SIGNATURE,
      submitted_by: 'submitter-1',
      meta_data: [{ field_key: 'installment_rounds', value: 2 }],
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      status: SubmissionStatus.COMPLETED,
    });
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      pr_no: null,
      po_no: null,
      less_no: null,
      contract_no_id: null,
      asset_code: null,
      vendor_name: null,
      vendor_email: null,
      installment_rounds: 1,
      current_workflow_type: UnitResponsibleType.LT100K,
    });

    await expect(
      signAndCompleteSubmission(user, {
        id: 'submission-1',
        required_updating: true,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('updates installment_amounts map when staff submission contains installment_amount', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.CONTRACT,
      actual_cost: null,
      pr_no: null,
      po_no: null,
      less_no: null,
      contract_no_id: null,
      installment_rounds: 3,
      installment_amounts: { '1': 10000 },
      asset_code: null,
      vendor_name: null,
      vendor_email: null,
    });
    txMock.projectSubmission.findFirst.mockResolvedValue(null);
    txMock.projectSubmission.create.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.CONTRACT,
      step_order: 1,
      submission_round: 1,
      installment_no: 2,
      status: SubmissionStatus.COMPLETED,
      staff_remark: null,
    });

    await createStaffSubmissionsProject(
      user,
      staffSubmissionDto({
        workflow_type: UnitResponsibleType.CONTRACT,
        installment_no: 2,
        required_approval: false,
        required_updating: true,
        meta_data: [{ field_key: 'installment_amount', value: 25000 }],
      })
    );

    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: {
        installment_amounts: {
          '1': 10000,
          '2': 25000,
        },
      },
    });
  });

  it('rejects staff submission when installment_amount is supplied without installment_no', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.LT100K,
      actual_cost: null,
      pr_no: null,
      po_no: null,
      less_no: null,
      contract_no_id: null,
      installment_rounds: 1,
      installment_amounts: {},
      asset_code: null,
      vendor_name: null,
      vendor_email: null,
    });

    await expect(
      createStaffSubmissionsProject(
        user,
        staffSubmissionDto({
          workflow_type: UnitResponsibleType.LT100K,
          required_approval: false,
          required_updating: true,
          meta_data: [{ field_key: 'installment_amount', value: 5000 }],
        })
      )
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('rejects staff submission when installment_amount is negative', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      current_workflow_type: UnitResponsibleType.CONTRACT,
      actual_cost: null,
      pr_no: null,
      po_no: null,
      less_no: null,
      contract_no_id: null,
      installment_rounds: 2,
      installment_amounts: {},
      asset_code: null,
      vendor_name: null,
      vendor_email: null,
    });

    await expect(
      createStaffSubmissionsProject(
        user,
        staffSubmissionDto({
          workflow_type: UnitResponsibleType.CONTRACT,
          installment_no: 1,
          required_approval: false,
          required_updating: true,
          meta_data: [{ field_key: 'installment_amount', value: -100 }],
        })
      )
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('signAndCompleteSubmission updates installment_amounts when completing submission with required_updating', async () => {
    txMock.projectSubmission.findUnique.mockResolvedValue({
      id: 'submission-1',
      status: SubmissionStatus.WAITING_SIGNATURE,
      submitted_by: 'submitter-1',
      installment_no: 1,
      meta_data: [{ field_key: 'installment_amount', value: 50000 }],
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.CONTRACT,
      step_order: 1,
      submission_round: 1,
      installment_no: 1,
      status: SubmissionStatus.COMPLETED,
    });
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      pr_no: null,
      po_no: null,
      less_no: null,
      contract_no_id: null,
      asset_code: null,
      vendor_name: null,
      vendor_email: null,
      installment_rounds: 2,
      installment_amounts: {},
      current_workflow_type: UnitResponsibleType.CONTRACT,
    });

    await signAndCompleteSubmission(user, {
      id: 'submission-1',
      required_updating: true,
    } as any);

    expect(txMock.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: {
        installment_amounts: {
          '1': 50000,
        },
      },
    });
  });

  it('rejectSubmission stores the comment, syncs phases, and notifies the submitter', async () => {
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      responsible_unit_id: 'unit-1',
      created_by: 'user-1',
      assignee_procurement: [],
      assignee_contract: [],
      creator: { id: 'user-1', full_name: 'User One', email: null },
    });
    txMock.user.findMany.mockResolvedValue([{ id: 'submitter-1' }]);
    txMock.notification.findFirst.mockResolvedValue(null);
    txMock.notification.create.mockResolvedValue({
      id: 'notification-1',
      user_id: 'submitter-1',
      project_id: 'project-1',
      category: 'WORKFLOW_UPDATES',
      priority: 'HIGH',
      title: 'ขั้นตอนถูกตีกลับ',
      body: 'ขั้นตอนที่ 1 ของโครงการ "Project 1" ถูกตีกลับ: Please revise',
      target_path: '/app/projects/project-1',
      action_label: 'เปิดโครงการ',
      requires_action: true,
      is_read: false,
      read_at: null,
      created_at: new Date('2026-06-01T00:00:00.000Z'),
      metadata: { notification_kind: 'SUBMISSION_REJECTED' },
    });
    txMock.notification.groupBy.mockResolvedValue([
      { user_id: 'submitter-1', _count: { _all: 1 } },
    ]);
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'submission-1',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 1,
      submission_round: 1,
      submitted_by: 'submitter-1',
      status: SubmissionStatus.REJECTED,
      comment: 'Please revise',
    });

    const result = await rejectSubmission(user, {
      id: 'submission-1',
      comment: 'Please revise',
    } as any);

    expect(result.status).toBe(SubmissionStatus.REJECTED);
    expect(txMock.projectSubmission.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: SubmissionStatus.REJECTED,
          comment: 'Please revise',
          approved_by: user.id,
        }),
      })
    );
    expect(mockedSyncProjectPhases).toHaveBeenCalledWith(
      txMock,
      UnitResponsibleType.LT100K,
      'project-1'
    );
    expect(txMock.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user_id: 'submitter-1',
          project_id: 'project-1',
          requires_action: true,
          title: 'ขั้นตอนถูกตีกลับ',
          metadata: expect.objectContaining({
            notification_kind: 'SUBMISSION_REJECTED',
          }),
        }),
      })
    );
  });

  it('approveSubmission completes Step 0 and transitions project from REVIEW_TOR to IN_PROGRESS', async () => {
    txMock.notification.create.mockResolvedValue({
      id: 'notification-1',
      user_id: 'submitter-1',
      created_at: new Date('2026-06-01T00:00:00.000Z'),
      metadata: { notification_kind: 'WORKFLOW_STEP_APPROVED' },
    });
    txMock.notification.groupBy.mockResolvedValue([
      { user_id: 'submitter-1', _count: { _all: 1 } },
    ]);
    txMock.projectSubmission.findUnique.mockResolvedValue({
      id: 'step-0-sub',
      status: SubmissionStatus.WAITING_APPROVAL,
      submitted_by: 'submitter-1',
      meta_data: [],
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'step-0-sub',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 0,
      submission_round: 1,
      installment_no: null,
      status: SubmissionStatus.COMPLETED,
    });
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.REVIEW_TOR,
      procurement_started_at: null,
    });

    const result = await approveSubmission(user, {
      id: 'step-0-sub',
      required_signature: false,
    });

    expect(result.status).toBe(SubmissionStatus.COMPLETED);
    expect(txMock.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'project-1' },
        data: expect.objectContaining({
          status: ProjectStatus.IN_PROGRESS,
          procurement_started_at: expect.any(Date),
        }),
      })
    );
    expect(txMock.projectHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          project_id: 'project-1',
          action: ProjectActionType.STATUS_UPDATE,
          old_value: { status: ProjectStatus.REVIEW_TOR },
          new_value: { status: ProjectStatus.IN_PROGRESS },
        }),
      })
    );
  });

  it('rejectSubmission on Step 0 marks current round REJECTED and auto-creates next round in WAITING_APPROVAL', async () => {
    txMock.notification.create.mockResolvedValue({
      id: 'notification-1',
      user_id: 'submitter-1',
      created_at: new Date('2026-06-01T00:00:00.000Z'),
      metadata: { notification_kind: 'SUBMISSION_REJECTED' },
    });
    txMock.notification.groupBy.mockResolvedValue([
      { user_id: 'submitter-1', _count: { _all: 1 } },
    ]);
    txMock.project.findUnique.mockResolvedValue({
      id: 'project-1',
      title: 'Project 1',
      responsible_unit_id: 'unit-1',
      current_workflow_type: UnitResponsibleType.LT100K,
      created_by: 'submitter-1',
      creator: { id: 'submitter-1', full_name: 'Submitter', email: null },
      assignee_procurement: [],
      assignee_contract: [],
    });
    txMock.projectSubmission.update.mockResolvedValue({
      id: 'step-0-sub',
      project_id: 'project-1',
      workflow_type: UnitResponsibleType.LT100K,
      step_order: 0,
      submission_round: 1,
      submitted_by: 'submitter-1',
      status: SubmissionStatus.REJECTED,
      comment: 'TOR specification is incomplete',
    });

    const result = await rejectSubmission(user, {
      id: 'step-0-sub',
      comment: 'TOR specification is incomplete',
    } as any);

    expect(result.status).toBe(SubmissionStatus.REJECTED);
    expect(txMock.projectSubmission.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        project_id: 'project-1',
        workflow_type: UnitResponsibleType.LT100K,
        step_order: 0,
        submission_round: 2,
        submission_type: SubmissionType.STAFF,
        status: SubmissionStatus.WAITING_APPROVAL,
      }),
    });
  });
});
