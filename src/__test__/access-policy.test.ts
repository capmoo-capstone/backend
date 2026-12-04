import { UserRole } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  Capability,
  hasCapability,
  hasOrganizationWideReadAccess,
  hasSupplyAccess,
} from '../utils/access-policy';
import { OPS_DEPT_ID, REGISTRATION_DEPT_ID } from '../utils/constant';
import { canReadProject, projectReadWhere } from '../utils/project-scope';

const user = (roles: unknown[]) =>
  ({
    id: 'user-1',
    roles,
  }) as any;

describe('access policy', () => {
  it('does not grant broad supply access to an OPS guest', () => {
    const guest = user([
      { role: UserRole.GUEST, dept_id: OPS_DEPT_ID, unit_id: null },
    ]);

    expect(hasSupplyAccess(guest)).toBe(false);
    expect(projectReadWhere(guest)).toEqual({
      requesting_dept_id: { in: [OPS_DEPT_ID] },
    });
  });

  it('uses supply role and department together for capabilities', () => {
    const generalStaff = user([
      {
        role: UserRole.GENERAL_STAFF,
        dept_id: OPS_DEPT_ID,
        unit_id: 'unit-1',
      },
    ]);
    const externalDocumentStaff = user([
      { role: UserRole.DOCUMENT_STAFF, dept_id: 'dept-1', unit_id: null },
    ]);

    expect(hasCapability(generalStaff, Capability.PROJECT_CLAIM)).toBe(true);
    expect(hasCapability(generalStaff, Capability.PROJECT_CLOSE)).toBe(false);
    expect(
      hasCapability(externalDocumentStaff, Capability.PROJECT_CREATE)
    ).toBe(true);
    expect(
      hasCapability(externalDocumentStaff, Capability.PROJECT_IMPORT)
    ).toBe(false);
  });

  it('allows supply heads of unit to create installments', () => {
    const supplyHeadOfUnit = user([
      {
        role: UserRole.HEAD_OF_UNIT,
        dept_id: OPS_DEPT_ID,
        unit_id: 'unit-1',
      },
    ]);
    const externalHeadOfUnit = user([
      {
        role: UserRole.HEAD_OF_UNIT,
        dept_id: 'dept-1',
        unit_id: 'unit-1',
      },
    ]);

    expect(hasCapability(supplyHeadOfUnit, Capability.INSTALLMENT_CREATE)).toBe(
      true
    );
    expect(
      hasCapability(externalHeadOfUnit, Capability.INSTALLMENT_CREATE)
    ).toBe(false);
  });

  it('limits external users to projects requested by their departments', () => {
    const externalUser = user([
      { role: UserRole.REPRESENTATIVE, dept_id: 'dept-1', unit_id: 'unit-1' },
    ]);

    expect(canReadProject(externalUser, { requesting_dept_id: 'dept-1' })).toBe(
      true
    );
    expect(canReadProject(externalUser, { requesting_dept_id: 'dept-2' })).toBe(
      false
    );
  });

  it('grants only DEPT-REG general staff organization-wide read access', () => {
    const registrationGeneralStaff = user([
      {
        role: UserRole.GENERAL_STAFF,
        dept_id: REGISTRATION_DEPT_ID,
        unit_id: 'unit-reg',
      },
    ]);
    const registrationDocumentStaff = user([
      {
        role: UserRole.DOCUMENT_STAFF,
        dept_id: REGISTRATION_DEPT_ID,
        unit_id: 'unit-reg',
      },
    ]);
    const externalGeneralStaff = user([
      {
        role: UserRole.GENERAL_STAFF,
        dept_id: 'dept-1',
        unit_id: 'unit-1',
      },
    ]);

    expect(hasOrganizationWideReadAccess(registrationGeneralStaff)).toBe(true);
    expect(hasSupplyAccess(registrationGeneralStaff)).toBe(false);
    expect(
      hasCapability(registrationGeneralStaff, Capability.PROJECT_CLAIM)
    ).toBe(false);
    expect(projectReadWhere(registrationGeneralStaff)).toEqual({});
    expect(
      canReadProject(registrationGeneralStaff, {
        requesting_dept_id: 'dept-2',
      })
    ).toBe(true);
    expect(hasOrganizationWideReadAccess(registrationDocumentStaff)).toBe(
      false
    );
    expect(hasOrganizationWideReadAccess(externalGeneralStaff)).toBe(false);
  });
});
