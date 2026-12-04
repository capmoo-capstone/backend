import { prisma } from '../../config/prisma';
import { ForbiddenError, NotFoundError } from '../../utils/errors';
import { projectReadWhere } from '../../utils/project-scope';
import { AuthPayload } from '../auth/auth.type';
import { EmailKind } from './email-delivery.type';
import { sendBusinessEmail } from './email-shared';
import {
  renderVendorPoEmailContent,
  renderVendorPoEmailPreview,
  VendorPoEmailData,
  VendorPoEmailPreview,
} from './templates/vendor-po-email.template';
import {
  renderVendorRequestEditEmailContent,
  renderVendorRequestEditEmailPreview,
  VendorRequestEditEmailPreview,
} from './templates/vendor-request-edit-email.template';

const assertProjectAccess = async (projectId: string, user?: AuthPayload) => {
  if (!user) return;
  const projectScope = projectReadWhere(user);
  const hasAccess =
    Object.keys(projectScope).length === 0 ||
    (await prisma.project.count({
      where: { AND: [{ id: projectId }, projectScope] },
    })) > 0;

  if (!hasAccess) {
    throw new ForbiddenError('You do not have access to this project');
  }
};

export const getVendorEmailPreviewForProject = async (
  projectId: string,
  user?: AuthPayload,
  query?: {
    poNumber?: string;
    vendorName?: string;
    templateId?: 'VENDOR_PO_REQUEST' | 'VENDOR_REQUEST_EDIT';
    installmentNo?: number;
    reason?: string;
  }
): Promise<
  (VendorPoEmailPreview | VendorRequestEditEmailPreview) & {
    recipientEmail: string;
  }
> => {
  await assertProjectAccess(projectId, user);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      po_no: true,
      vendor_email: true,
      vendor_name: true,
    },
  });

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  const resolvedPo = query?.poNumber?.trim() || project.po_no?.trim() || '';
  const resolvedName =
    query?.vendorName?.trim() || project.vendor_name?.trim() || '';
  const recipientEmail = project.vendor_email?.trim() || '';

  const preview =
    query?.templateId === 'VENDOR_REQUEST_EDIT'
      ? renderVendorRequestEditEmailPreview({
          poNumber: resolvedPo,
          vendorName: resolvedName,
          installmentNo: query.installmentNo,
          reason: query.reason,
        })
      : renderVendorPoEmailPreview({
          poNumber: resolvedPo,
          vendorName: resolvedName,
        });

  return {
    ...preview,
    recipientEmail,
  };
};

export const sendVendorEmailForProject = async (
  projectId: string,
  input: {
    recipient: string;
    templateId: 'VENDOR_PO_REQUEST' | 'VENDOR_REQUEST_EDIT';
    data: VendorPoEmailData & {
      installmentNo?: number | null;
      reason?: string | null;
    };
  },
  user?: AuthPayload,
  options?: { submissionId?: string | null }
) => {
  await assertProjectAccess(projectId, user);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true },
  });

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  const content =
    input.templateId === 'VENDOR_REQUEST_EDIT'
      ? renderVendorRequestEditEmailContent(input.data)
      : renderVendorPoEmailContent(input.data);

  await sendBusinessEmail(input.recipient, content, {
    kind:
      input.templateId === 'VENDOR_REQUEST_EDIT'
        ? EmailKind.VENDOR_REQUEST_EDIT
        : EmailKind.VENDOR_PO,
    dedupeKey: options?.submissionId
      ? `vendor-submission:${options.submissionId}`
      : `vendor-${project.id}-${input.templateId}-${Date.now()}`,
    submissionId: options?.submissionId,
  });

  return {
    projectId: project.id,
    recipientEmail: input.recipient,
    subject: content.subject,
  };
};
