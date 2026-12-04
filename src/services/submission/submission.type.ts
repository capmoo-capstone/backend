import {
  SubmissionStatus,
  SubmissionType,
  UnitResponsibleType,
} from '@prisma/client';
import { PaginatedResponse } from '../common.type';

export interface ProjectDocument {
  field_key: string;
  file_name: string;
  file_path: string;
  download_url: string;
}

export interface SubmissionActionResponse {
  id: string;
  project_id: string;
  workflow_type: UnitResponsibleType;
  step_order: number;
  submission_round: number;
  installment_no: number | null;
  status: SubmissionStatus;
}

export interface GetSubmissionRoundDto {
  project_id: string;
  type: SubmissionType;
  step_order: number;
  workflow_type: UnitResponsibleType;
  installment_no?: number | null;
}

export interface RejectedSubmissionResponse extends SubmissionActionResponse {
  comment: string | null;
  approved_at: Date | null;
  approved_by: string | null;
}

export interface ApprovedSubmissionResponse extends SubmissionActionResponse {
  approved_at: Date | null;
  approved_by: string | null;
  completed_at: Date | null;
  completed_by: string | null;
}

export interface ProposedSubmissionResponse extends SubmissionActionResponse {
  proposing_at: Date | null;
  proposing_by: string | null;
}

export interface CompletedSubmissionResponse extends SubmissionActionResponse {
  completed_at: Date | null;
  completed_by: string | null;
  signed_at: Date | null;
}

export interface SubmissionDetailResponse {
  id: string;
  project_id: string;
  workflow_type: UnitResponsibleType;
  step_order: number;
  submission_round: number;
  installment_no: number | null;
  submission_type: SubmissionType;
  status: SubmissionStatus;
  meta_data: unknown;
  comment: string | null;
  submitted_at: Date;
  approved_at: Date | null;
  proposing_at: Date | null;
  completed_at: Date | null;
  signed_at: Date | null;
  submitted_by: string | null;
  approved_by: string | null;
  proposing_by: string | null;
  completed_by: string | null;
  documents: ProjectDocument[];
}

export interface StepGroup {
  step_order: number;
  step_status: SubmissionStatus | 'NOT_STARTED';
  data: SubmissionDetailResponse[];
}

export interface ProjectSubmissionsResponse {
  procurement: StepGroup[];
  contract: Array<{
    installment_no: number;
    steps: StepGroup[];
  }>;
}

export interface VendorSubmissionDetailResponse {
  id: string;
  project_id: string;
  title: string;
  receive_no: string;
  po_no: string;
  installment_no: number | null;
  vendor_name: string;
  requester: {
    dept_id: string;
    dept_name: string;
  };
  submitted_at: Date;
  documents: ProjectDocument[];
}

export type VendorSubmissionsResponse =
  PaginatedResponse<VendorSubmissionDetailResponse>;
