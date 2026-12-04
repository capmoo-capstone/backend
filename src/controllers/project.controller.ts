import { Response } from 'express';
import { AuditLogsQuerySchema } from '../schemas/admin.schema';
import {
  AcceptProjectsSchema,
  CancelContractNumberSchema,
  CancelProjectSchema,
  CompleteInstallmentSchema,
  CompleteProcurementPhaseSchema,
  CreateProjectSchema,
  ExportInstallmentSchema,
  GetAssignedProjectsQuerySchema,
  GetInstallmentsQuerySchema,
  GetNewContractNumberSchema,
  GetOwnProjectsQuerySchema,
  GetOwnProjectsTotalQuerySchema,
  GetProjectSummaryQuerySchema,
  GetProjectsQueryByUnitSchema,
  ProjectFilterQuerySchema,
  RequestEditInstallmentSchema,
  SendVendorEmailSchema,
  UpdateProjectSchema,
  UpdateStatusProjectSchema,
  UpdateStatusProjectsSchema,
  VendorEmailPreviewQuerySchema,
} from '../schemas/project.schema';
import * as AuditLogService from '../services/audit-log.service';
import * as ProjectAssignmentService from '../services/project-assignment.service';
import * as ProjectDataService from '../services/project-data.service';
import * as ProjectInstallmentService from '../services/project-installment.service';
import * as ProjectLifecycleService from '../services/project-lifecycle.service';
import * as ProjectQueryService from '../services/project-query.service';
import { AuthenticatedRequest } from '../types/auth.type';
import {
  getVendorEmailPreviewForProject,
  sendVendorEmailForProject,
} from '../services/notification/email/notification-email.service';

export const getAll = async (req: AuthenticatedRequest, res: Response) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const { page, limit } = req.query;
  const { filter } = req.body;
  const payload = req.user!;
  const validatedFilter = ProjectFilterQuerySchema.parse(filter);
  const data = await ProjectQueryService.listProjects(
    payload,
    parseInt(page as string) || 1,
    parseInt(limit as string) || 10,
    validatedFilter
  );
  res.status(200).json(data);
};

export const getById = async (req: AuthenticatedRequest, res: Response) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const projectId = req.params.id as string;
  const payload = req.user!;
  const project = await ProjectQueryService.getById(payload, projectId);
  res.status(200).json(project);
};

export const getProjectHistory = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const { page, limit, q, kind, eventType, actorId, dateFrom, dateTo } =
    req.query;
  const query = AuditLogsQuerySchema.parse({
    q: q as string,
    kind,
    eventType,
    actorId,
    dateFrom,
    dateTo,
  });
  const history = await AuditLogService.listProjectAuditLogs(
    payload,
    projectId,
    parseInt(page as string) || 1,
    parseInt(limit as string) || 10,
    query
  );
  res.status(200).json(history);
};

export const getUnassignedByUnit = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const { unitId } = req.query;
  const payload = req.user!;
  const validated = GetProjectsQueryByUnitSchema.parse({ unitId });
  const projects = await ProjectQueryService.getUnassignedProjectsByUnit(
    payload,
    validated.unitId
  );
  res.status(200).json(projects);
};

export const getAssignedProjects = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const { dateFrom, dateTo } = req.query;
  const validated = GetAssignedProjectsQuerySchema.parse({
    dateFrom,
    dateTo,
  });
  const projects = await ProjectQueryService.getAssignedProjects(
    payload,
    validated.dateFrom,
    validated.dateTo
  );
  res.status(200).json(projects);
};

export const getWaitingCancellation = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const { unitId } = req.query;
  const payload = req.user!;
  const validated = GetProjectsQueryByUnitSchema.parse({ unitId });
  const projects = await ProjectQueryService.getWaitingCancellationProjects(
    payload,
    validated.unitId
  );
  res.status(200).json(projects);
};

export const getOwnProjects = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const { page, limit, tab, dateFrom, dateTo, search } = req.query;
  const payload = req.user!;
  const validated = GetOwnProjectsQuerySchema.parse({
    tab,
    dateFrom,
    dateTo,
    search,
  });
  const projects = await ProjectQueryService.getOwnProjects(
    payload,
    parseInt(page as string) || 1,
    parseInt(limit as string) || 10,
    validated
  );
  res.status(200).json(projects);
};

export const getOwnProjectsTotal = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const { dateFrom, dateTo } = req.query;
  const payload = req.user!;
  const query = GetOwnProjectsTotalQuerySchema.parse({ dateFrom, dateTo });
  const totals = await ProjectQueryService.getOwnProjectsTotal(payload, query);
  res.status(200).json(totals);
};

export const getWorkload = async (req: AuthenticatedRequest, res: Response) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const { unitId } = req.query;
  const workload = await ProjectQueryService.getWorkload(
    payload,
    unitId as string
  );
  res.status(200).json(workload);
};

export const getSummary = async (req: AuthenticatedRequest, res: Response) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const query = GetProjectSummaryQuerySchema.parse(req.query);
  const summary = await ProjectQueryService.getSummaryCards(payload, query);
  res.status(200).json(summary);
};

export const createProject = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  // #swagger.requestBody = { schema: { $ref: '#/definitions/CreateProjectDto' } }
  const payload = req.user!;

  const validatedData = CreateProjectSchema.parse(req.body);
  const project = await ProjectDataService.createProject(
    payload,
    validatedData
  );
  res.status(201).json(project);
};

export const importProjects = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  // #swagger.requestBody = { schema: { $ref: '#/definitions/CreateProjectDtoArray' } }
  const payload = req.user!;
  const validatedData = CreateProjectSchema.array().parse(req.body);
  const result = await ProjectDataService.importProjects(
    payload,
    validatedData
  );
  res.status(201).json(result);
};

export const assignProjects = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  // #swagger.requestBody = { schema: { $ref: '#/definitions/AssignProjectsDto' } }
  const payload = req.user!;

  const validatedData = UpdateStatusProjectsSchema.parse(req.body);
  const project = await ProjectAssignmentService.assignProjectsToUser(
    payload,
    validatedData
  );
  res.status(200).json(project);
};

export const addAssignee = async (req: AuthenticatedRequest, res: Response) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const validatedData = UpdateStatusProjectSchema.parse({
    id: projectId,
    ...req.body,
  });
  const project = await ProjectAssignmentService.addAssignee(
    payload,
    validatedData
  );
  res.status(200).json(project);
};

export const returnProject = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const project = await ProjectAssignmentService.returnProject(
    payload,
    projectId
  );
  res.status(200).json(project);
};

export const changeAssignee = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const validatedData = UpdateStatusProjectSchema.parse({
    id: projectId,
    ...req.body,
  });
  const project = await ProjectAssignmentService.changeAssignee(
    payload,
    validatedData
  );
  res.status(200).json(project);
};

export const acceptProjects = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const data = req.body;
  const validatedData = AcceptProjectsSchema.parse({
    id: data.map((item: any) => item.id),
  });
  const project = await ProjectAssignmentService.acceptProjects(
    payload,
    validatedData
  );
  res.status(200).json(project);
};

export const claimProject = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const project = await ProjectAssignmentService.claimProject(
    payload,
    projectId
  );
  res.status(200).json(project);
};

export const cancelProject = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const validatedData = CancelProjectSchema.parse({
    id: projectId,
    ...req.body,
  });
  const project = await ProjectLifecycleService.cancelProject(
    payload,
    validatedData
  );
  res.status(200).json(project);
};

export const approveCancellation = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;

  const project = await ProjectLifecycleService.approveCancellation(
    payload,
    projectId
  );
  res.status(200).json(project);
};

export const rejectCancellation = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const project = await ProjectLifecycleService.rejectCancellation(
    payload,
    projectId
  );
  res.status(200).json(project);
};

export const completeProcurement = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const validatedData = CompleteProcurementPhaseSchema.parse({
    id: projectId,
    ...req.body,
  });
  const project = await ProjectLifecycleService.completeProcurementPhase(
    payload,
    validatedData
  );
  res.status(200).json(project);
};

export const completeInstallment = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const installmentNo = req.params.installmentNo as string;
  const validatedData = CompleteInstallmentSchema.parse({
    id: projectId,
    installment_no: Number(installmentNo),
  });
  const requests = await ProjectInstallmentService.createInstallment(
    payload,
    validatedData
  );
  res.status(200).json(requests);
};

export const closeProject = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const projectId = req.params.id as string;
  const project = await ProjectLifecycleService.closeProject(
    payload,
    projectId
  );
  res.status(200).json(project);
};

export const requestEditInstallment = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const exportId = req.params.id as string;
  const validatedData = RequestEditInstallmentSchema.parse({
    ...req.body,
    id: exportId,
  });
  const result = await ProjectInstallmentService.requestEditInstallment(
    payload,
    validatedData.id,
    validatedData.reason
  );
  res.status(200).json(result);
};

export const getNewContractNumber = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  // #swagger.requestBody = { schema: { $ref: '#/definitions/GetNewContractNumberDto' } }
  const payload = req.user!;
  const data = GetNewContractNumberSchema.parse(req.body);
  const result =
    'contract_no' in data
      ? await ProjectDataService.createManualContractNumber(
          payload,
          data.project_id,
          data.contract_no
        )
      : await ProjectDataService.generateContractNumber(
          payload,
          data.project_id,
          data.budget_year
        );
  res.status(200).json(result);
};

export const cancelContractNumber = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  // #swagger.requestBody = { schema: { $ref: '#/definitions/CancelContractNumberDto' } }
  const payload = req.user!;
  const { contractId, reason } = CancelContractNumberSchema.parse({
    contractId: req.params.contractId,
    ...req.body,
  });
  const result = await ProjectDataService.cancelContractNumber(
    payload,
    contractId,
    reason
  );
  res.status(200).json(result);
};

export const getInstallments = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const { page, limit } = req.query;
  const query = GetInstallmentsQuerySchema.parse(req.query);

  const result = await ProjectInstallmentService.getInstallments(
    payload,
    parseInt(page as string) || 1,
    parseInt(limit as string) || 10,
    query
  );
  res.status(200).json(result);
};

export const exportInstallments = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const payload = req.user!;
  const validatedData = ExportInstallmentSchema.parse({
    id: req.body.id,
  });
  const result = await ProjectInstallmentService.exportInstallments(
    payload,
    validatedData
  );
  res.status(200).json(result);
};

export const updateProject = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  // #swagger.requestBody = { schema: { $ref: '#/definitions/UpdateProjectDto' } }
  const payload = req.user!;
  const projectId = req.params.id as string;
  const validatedData = UpdateProjectSchema.parse({
    id: projectId,
    ...req.body,
  });
  const updatedProject = await ProjectDataService.updateProjectData(
    payload,
    validatedData
  );
  res.status(200).json(updatedProject);
};

export const removeProject = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const projectId = req.params.id as string;
  const payload = req.user!;
  await ProjectDataService.deleteProject(payload, projectId);
  res.status(204).send();
};

export const getDocumentSummary = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const projectId = req.params.id as string;
  const payload = req.user!;
  const data = await ProjectQueryService.getDocumentSummary(payload, projectId);
  res.status(200).json(data);
};

export const getVendorEmailPreview = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const projectId = req.params.id as string;
  const query = VendorEmailPreviewQuerySchema.parse(req.query);
  const preview = await getVendorEmailPreviewForProject(
    projectId,
    req.user!,
    query
  );
  res.status(200).json(preview);
};

export const sendVendorEmail = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  // #swagger.tags = ['Project']
  // #swagger.security = [{ bearerAuth: [] }]
  const projectId = req.params.id as string;
  const validated = SendVendorEmailSchema.parse(req.body);
  const result = await sendVendorEmailForProject(
    projectId,
    validated,
    req.user!
  );
  res.status(200).json(result);
};
