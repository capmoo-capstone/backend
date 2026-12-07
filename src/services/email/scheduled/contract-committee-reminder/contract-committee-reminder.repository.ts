import {
  ProjectStatus,
  SubmissionStatus,
  SubmissionType,
  UnitResponsibleType,
} from '@prisma/client';
import { prisma } from '../../../../config/prisma';

export const loadCandidateSubmissions = async () => {
  return prisma.projectSubmission.findMany({
    where: {
      workflow_type: UnitResponsibleType.CONTRACT,
      step_order: 1,
      submission_type: SubmissionType.STAFF,
      status: SubmissionStatus.COMPLETED,
      project: {
        status: { not: ProjectStatus.CANCELLED },
      },
    },
    orderBy: [
      { project_id: 'asc' },
      { installment_no: 'asc' },
      { submission_round: 'desc' },
      { completed_at: 'desc' },
      { submitted_at: 'desc' },
    ],
    select: {
      id: true,
      project_id: true,
      installment_no: true,
      submission_round: true,
      meta_data: true,
      project: {
        select: {
          id: true,
          title: true,
          created_by: true,
          assignee_contract: {
            select: {
              id: true,
              email: true,
              full_name: true,
            },
          },
        },
      },
    },
  });
};
