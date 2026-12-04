import { UserRole } from '@prisma/client';
import { AuthPayload } from '../services/auth/auth.type';
import { OPS_DEPT_ID } from './constant';
import {
  hasSupplyAccess,
  isSuperAdmin as hasSuperAdminCapability,
} from './access-policy';

export const haveSupplyPermission = (user: AuthPayload): boolean =>
  hasSupplyAccess(user);

export const isSuperAdmin = (user: AuthPayload): boolean =>
  hasSuperAdminCapability(user);

export const isHeadOfSupplyDept = (user: AuthPayload): boolean =>
  user.roles.some(
    (r) => r.role === UserRole.HEAD_OF_DEPARTMENT && r.dept_id === OPS_DEPT_ID
  );

export const isHeadOfSupplyUnit = (user: AuthPayload): boolean =>
  user.roles.some(
    (r) => r.role === UserRole.HEAD_OF_UNIT && r.dept_id === OPS_DEPT_ID
  );

export const getDeptIdsForUser = (user: AuthPayload): string[] => {
  const deptIds = new Set<string>();
  user.roles.forEach((r) => {
    if (r.dept_id) deptIds.add(r.dept_id);
  });
  return Array.from(deptIds);
};

export const getUnitIdsForUser = (user: AuthPayload): string[] => {
  const unitIds = new Set<string>();
  user.roles.forEach((r) => {
    if (r.unit_id) unitIds.add(r.unit_id);
  });
  return Array.from(unitIds);
};
