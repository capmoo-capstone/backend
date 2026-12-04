import {
  ProjectPhaseStatus,
  ProjectStatus,
  UnitResponsibleType,
} from '@prisma/client';
import { ProjectPhaseProgress } from '../services/project/project.type';

export const PRESIGN_UPLOAD_EXPIRES = 5 * 60; // 5 minutes — client must upload within this window
export const PRESIGN_DOWNLOAD_EXPIRES = 15 * 60; // 15 minutes — download link stays valid this long
export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_FISCAL_YEAR_OFFSET = 543;

export const OPS_DEPT_ID = 'DEPT-SUP-OPS';
export const REGISTRATION_DEPT_ID = 'DEPT-REG';
export const PROC1_UNIT_ID = 'UNIT-PROC-1';
export const PROC2_UNIT_ID = 'UNIT-PROC-2';
export const CONTRACT_UNIT_ID = 'UNIT-CONT';
export const SUPPLY_UNIT_ID = 'UNIT-FIN-SUP';

export const WORKFLOW_STEP_ORDERS: Record<UnitResponsibleType, number[]> = {
  [UnitResponsibleType.LT100K]: [0, 1, 2, 3, 4],
  [UnitResponsibleType.LT500K]: [0, 1, 2, 3, 4],
  [UnitResponsibleType.MT500K]: [0, 1, 2, 3, 4, 5, 6],
  [UnitResponsibleType.SELECTION]: [0, 1, 2, 3, 4, 5, 6, 7],
  [UnitResponsibleType.EBIDDING]: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  [UnitResponsibleType.CONTRACT]: [1, 2, 3, 4, 5],
  [UnitResponsibleType.INTERNAL]: [0, 1, 2, 3, 4],
};

export const WORKLOAD_STATUSES = [
  ProjectStatus.WAITING_ACCEPT,
  ProjectStatus.REVIEW_TOR,
  ProjectStatus.IN_PROGRESS,
  ProjectStatus.WAITING_CANCEL,
  ProjectStatus.WAITING_CLOSE,
];

export const IN_PROGRESS_STATUSES: ProjectStatus[] = [
  ProjectStatus.REVIEW_TOR,
  ProjectStatus.IN_PROGRESS,
  ProjectStatus.WAITING_CANCEL,
  ProjectStatus.WAITING_CLOSE,
];

export const IN_PROGRESS_PHASE_STATUSES = [
  ProjectPhaseStatus.IN_PROGRESS,
  ProjectPhaseStatus.WAITING_APPROVAL,
  ProjectPhaseStatus.WAITING_PROPOSAL,
  ProjectPhaseStatus.WAITING_SIGNATURE,
  ProjectPhaseStatus.NOT_EXPORTED,
  ProjectPhaseStatus.REJECTED,
];

export const PROCUREMENT_WORKFLOW_TYPES = [
  UnitResponsibleType.LT100K,
  UnitResponsibleType.LT500K,
  UnitResponsibleType.MT500K,
  UnitResponsibleType.SELECTION,
  UnitResponsibleType.EBIDDING,
  UnitResponsibleType.INTERNAL,
];

export const DEFAULT_PHASE: ProjectPhaseProgress = {
  GENERAL_STAFF: { status: ProjectPhaseStatus.NOT_STARTED, step: null },
  HEAD_OF_UNIT: { status: ProjectPhaseStatus.NOT_STARTED, step: null },
  DOCUMENT_STAFF: { status: ProjectPhaseStatus.NOT_STARTED, step: null },
};

export const COMPLETED_PHASE: ProjectPhaseProgress = {
  GENERAL_STAFF: { status: ProjectPhaseStatus.COMPLETED, step: null },
  HEAD_OF_UNIT: { status: ProjectPhaseStatus.COMPLETED, step: null },
  DOCUMENT_STAFF: { status: ProjectPhaseStatus.COMPLETED, step: null },
};
