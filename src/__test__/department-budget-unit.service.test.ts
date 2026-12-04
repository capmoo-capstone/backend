import { UnitResponsibleType, UserRole } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { OPS_DEPT_ID, REGISTRATION_DEPT_ID } from '../utils/constant';
import { BadRequestError } from '../utils/errors';
import { prismaMock, txMock } from '../test/prisma-mock';
import {
  createDepartment,
  getById as getDepartmentById,
  listDepartments,
  updateDepartment,
} from '../services/department/department.service';
import {
  deleteBudgetPlan,
  importBudgetPlan,
  listBudgetPlans,
  updateProjectIdPlan,
} from '../services/budget-plan/budget-plan.service';
import {
  createUnit,
  getRepresentative,
  listUnits,
  updateRepresentative,
  updateUnit,
  updateUnitUsers,
} from '../services/unit/unit.service';

const user = {
  id: 'user-1',
  roles: [{ role: UserRole.ADMIN, dept_id: OPS_DEPT_ID }],
} as any;

describe('department.service', () => {
  it('listDepartments returns all departments with units included', async () => {
    prismaMock.department.findMany.mockResolvedValue([
      {
        id: 'dept-1',
        name: 'Dept One',
        units: [
          {
            id: 'unit-1',
            dept_id: 'dept-1',
            name: 'Unit One',
            type: [UnitResponsibleType.LT100K],
            organization_roles: [
              { user: { id: 'rep-1', full_name: 'Rep One' } },
            ],
          },
        ],
      },
    ]);
    prismaMock.department.count.mockResolvedValue(1);

    const result = await listDepartments({
      excludeDeptIds: [],
      withUnit: true,
    });

    expect(result.total).toBe(1);
    expect(result.data[0].units?.[0].id).toBe('unit-1');
  });

  it('getById returns a department with units', async () => {
    prismaMock.department.findUnique.mockResolvedValue({
      id: 'dept-1',
      name: 'Dept One',
      units: [{ id: 'unit-1', name: 'Unit One' }],
    });

    const result = await getDepartmentById('dept-1');

    expect(result.id).toBe('dept-1');
  });

  it('createDepartment creates a new department', async () => {
    prismaMock.department.create.mockResolvedValue({
      id: 'dept-1',
      name: 'Dept One',
    });

    const result = await createDepartment({ id: 'dept-1', name: 'Dept One' });

    expect(result.name).toBe('Dept One');
    expect(prismaMock.department.create).toHaveBeenCalledWith({
      data: { id: 'dept-1', name: 'Dept One' },
    });
  });

  it('updateDepartment updates department name', async () => {
    prismaMock.department.findUnique.mockResolvedValue({
      id: 'dept-1',
      name: 'Old Dept',
      units: [],
    });
    prismaMock.department.update.mockResolvedValue({
      id: 'dept-1',
      name: 'New Dept',
    });

    const result = await updateDepartment({ id: 'dept-1', name: 'New Dept' });

    expect(result.name).toBe('New Dept');
  });
});

describe('budget-plan.service', () => {
  it('listBudgetPlans returns paginated plans filtered by unitId', async () => {
    prismaMock.budgetPlan.findMany.mockResolvedValue([
      {
        id: 'budget-1',
        budget_name: 'Budget One',
        unit: { name: 'Unit One', department: { name: 'Dept One' } },
      },
    ]);
    prismaMock.budgetPlan.count.mockResolvedValue(1);

    const result = await listBudgetPlans(user, 1, 10, {
      units: ['unit-1'],
      available: true,
    });

    expect(result).toMatchObject({
      total: 1,
      page: 1,
      data: [{ id: 'budget-1', unit_name: 'Unit One', dept_name: 'Dept One' }],
    });
    expect(prismaMock.budgetPlan.findMany.mock.calls[0][0].where).toEqual({
      AND: [{ unit_id: { in: ['unit-1'] } }, { project_id: null }],
    });
  });

  it('listBudgetPlans enforces department protection for non-supply user', async () => {
    const nonSupplyUser = {
      id: 'user-2',
      roles: [{ dept_id: 'dept-user-1' }],
    } as any;

    prismaMock.budgetPlan.findMany.mockResolvedValue([
      {
        id: 'budget-2',
        budget_name: 'Budget Two',
        unit: { name: 'Unit Two', department: { name: 'Dept User 1' } },
      },
    ]);
    prismaMock.budgetPlan.count.mockResolvedValue(1);

    const result = await listBudgetPlans(nonSupplyUser, 1, 10, {
      search: 'test',
      available: true,
    });

    expect(result.total).toBe(1);
    expect(prismaMock.budgetPlan.findMany.mock.calls[0][0].where).toEqual({
      AND: [
        { unit: { dept_id: { in: ['dept-user-1'] } } },
        { project_id: null },
        {
          OR: [
            {
              activity_type_name: {
                contains: 'test',
                mode: 'insensitive',
              },
            },
            {
              description: {
                contains: 'test',
                mode: 'insensitive',
              },
            },
            {
              budget_name: {
                contains: 'test',
                mode: 'insensitive',
              },
            },
            {
              unit: {
                name: {
                  contains: 'test',
                  mode: 'insensitive',
                },
              },
            },
            {
              unit: {
                department: {
                  name: {
                    contains: 'test',
                    mode: 'insensitive',
                  },
                },
              },
            },
          ],
        },
      ],
    });
  });

  it('lists budget plans across departments for DEPT-REG general staff', async () => {
    const registrationGeneralStaff = {
      id: 'registration-staff-1',
      roles: [
        {
          role: UserRole.GENERAL_STAFF,
          dept_id: REGISTRATION_DEPT_ID,
        },
      ],
    } as any;

    prismaMock.budgetPlan.findMany.mockResolvedValue([]);
    prismaMock.budgetPlan.count.mockResolvedValue(0);

    await listBudgetPlans(registrationGeneralStaff, 1, 10, {
      departments: ['dept-2'],
      units: ['unit-2'],
      available: true,
    });

    expect(prismaMock.budgetPlan.findMany.mock.calls[0][0].where).toEqual({
      AND: [
        { unit: { dept_id: { in: ['dept-2'] } } },
        { unit_id: { in: ['unit-2'] } },
        { project_id: null },
      ],
    });
  });

  it('importBudgetPlan bulk creates plans and returns count', async () => {
    prismaMock.budgetPlan.createManyAndReturn.mockResolvedValue([
      { id: 'budget-1', budget_name: 'Budget One' },
    ]);

    const result = await importBudgetPlan(user, [
      { budget_name: 'Budget One', budget_amount: 1000 },
    ] as any);

    expect(result.total).toBe(1);
    expect(
      prismaMock.budgetPlan.createManyAndReturn.mock.calls[0][0].data[0]
    ).toMatchObject({
      created_by: user.id,
    });
  });

  it('updateProjectIdPlan links a budget plan to a project', async () => {
    prismaMock.budgetPlan.update.mockResolvedValue({
      id: 'budget-1',
      project_id: 'project-1',
    });

    const result = await updateProjectIdPlan(user, 'budget-1', 'project-1');

    expect(result.project_id).toBe('project-1');
  });

  it('deleteBudgetPlan deletes a budget plan by id', async () => {
    prismaMock.budgetPlan.delete.mockResolvedValue({ id: 'budget-1' });

    await deleteBudgetPlan(user, 'budget-1');

    expect(prismaMock.budgetPlan.delete).toHaveBeenCalledWith({
      where: { id: 'budget-1' },
    });
  });
});

describe('unit.service', () => {
  it('listUnits returns paginated units with no options', async () => {
    prismaMock.unit.findMany.mockResolvedValue([
      { id: 'unit-1', name: 'Unit One', dept_id: 'dept-1', type: [] },
    ]);
    prismaMock.unit.count.mockResolvedValue(1);

    const result = await listUnits(1, 10);

    expect(result.total).toBe(1);
    expect(result.data[0].id).toBe('unit-1');
  });

  it('listUnits returns only delegations matching the head-of-unit scope', async () => {
    prismaMock.unit.findMany.mockResolvedValue([
      {
        id: 'unit-1',
        name: 'Unit One',
        dept_id: OPS_DEPT_ID,
        type: [],
        organization_roles: [
          {
            role: UserRole.HEAD_OF_UNIT,
            user: {
              id: 'head-1',
              full_name: 'Head One',
              delegations_given: [
                {
                  id: 'other-unit-delegation',
                  role: UserRole.HEAD_OF_UNIT,
                  unit_id: 'unit-2',
                  start_date: new Date('2026-06-01T00:00:00.000Z'),
                  end_date: null,
                  delegator: { id: 'head-1', full_name: 'Head One' },
                  delegatee: {
                    id: 'delegatee-2',
                    full_name: 'Delegatee Two',
                  },
                },
                {
                  id: 'matching-delegation',
                  role: UserRole.HEAD_OF_UNIT,
                  unit_id: 'unit-1',
                  start_date: new Date('2026-06-01T00:00:00.000Z'),
                  end_date: null,
                  delegator: { id: 'head-1', full_name: 'Head One' },
                  delegatee: {
                    id: 'delegatee-1',
                    full_name: 'Delegatee One',
                  },
                },
              ],
            },
          },
        ],
      },
    ]);
    prismaMock.unit.count.mockResolvedValue(1);

    const result = await listUnits(1, 10, { withDelegations: true });

    expect(result.data[0].delegations).toEqual([
      expect.objectContaining({
        id: 'matching-delegation',
        role: UserRole.HEAD_OF_UNIT,
        unit_id: 'unit-1',
      }),
    ]);
  });

  it('createUnit creates a unit with a unique type', async () => {
    prismaMock.unit.findFirst.mockResolvedValue(null);
    prismaMock.unit.create.mockResolvedValue({
      id: 'unit-1',
      name: 'Unit One',
      type: [UnitResponsibleType.LT100K],
    });

    const result = await createUnit({
      id: 'unit-1',
      name: 'Unit One',
      dept_id: OPS_DEPT_ID,
      type: [UnitResponsibleType.LT100K],
    });

    expect(result.id).toBe('unit-1');
  });

  it('updateUnit updates unit name', async () => {
    prismaMock.unit.findUnique.mockResolvedValue({
      id: 'unit-1',
      name: 'Old Unit',
    });
    prismaMock.unit.findFirst.mockResolvedValue(null);
    prismaMock.unit.update.mockResolvedValue({
      id: 'unit-1',
      name: 'New Unit',
    });

    const result = await updateUnit({ id: 'unit-1', name: 'New Unit' } as any);

    expect(result.name).toBe('New Unit');
  });

  it('getRepresentative returns an array of representative users for a unit', async () => {
    prismaMock.unit.findUnique.mockResolvedValue({ id: 'unit-1' });
    prismaMock.userOrganizationRole.findMany.mockResolvedValue([
      {
        user: { id: 'rep-1', full_name: 'Rep One' },
      },
    ]);

    const result = await getRepresentative('unit-1');

    expect(result).toEqual([
      {
        id: 'rep-1',
        full_name: 'Rep One',
        unit_id: 'unit-1',
      },
    ]);
  });

  it('getRepresentative returns an empty array when no representatives exist', async () => {
    prismaMock.unit.findUnique.mockResolvedValue({ id: 'unit-1' });
    prismaMock.userOrganizationRole.findMany.mockResolvedValue([]);

    const result = await getRepresentative('unit-1');

    expect(result).toEqual([]);
  });

  it('updateUnitUsers adds general staff users to a supply unit', async () => {
    txMock.unit.findUnique.mockResolvedValue({
      id: 'unit-1',
      dept_id: OPS_DEPT_ID,
    });
    txMock.user.count.mockResolvedValue(1);
    txMock.userOrganizationRole.findFirst.mockResolvedValue(null);
    txMock.userOrganizationRole.findMany.mockResolvedValue([
      {
        id: 'ops-role',
        user_id: 'user-1',
        role: UserRole.GENERAL_STAFF,
        dept_id: OPS_DEPT_ID,
        unit_id: 'another-unit',
      },
    ]);
    txMock.userOrganizationRole.create.mockResolvedValue({
      id: 'role-1',
      role: UserRole.GENERAL_STAFF,
    });

    const result = await updateUnitUsers(user, {
      unit_id: 'unit-1',
      new_users: ['user-1'],
      remove_users: [],
    });

    expect(result).toEqual({ added: 1, removed: 0 });
    expect(txMock.userOrganizationRole.create).toHaveBeenCalledWith({
      data: {
        user_id: 'user-1',
        role: UserRole.GENERAL_STAFF,
        dept_id: OPS_DEPT_ID,
        unit_id: 'unit-1',
      },
    });
    expect(txMock.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'USER_MANAGEMENT',
          event_type: 'UNIT_STAFF_ADDED',
          target_type: 'USER',
          actor_id: user.id,
        }),
      })
    );
  });

  it('updateUnitUsers does not replace a non-staff role in a unit', async () => {
    txMock.unit.findUnique.mockResolvedValue({
      id: 'unit-1',
      dept_id: OPS_DEPT_ID,
    });
    txMock.user.count.mockResolvedValue(1);
    txMock.userOrganizationRole.findMany.mockResolvedValue([
      {
        id: 'role-1',
        user_id: 'user-1',
        role: UserRole.HEAD_OF_UNIT,
        dept_id: OPS_DEPT_ID,
        unit_id: 'unit-1',
      },
    ]);

    await expect(
      updateUnitUsers(user, {
        unit_id: 'unit-1',
        new_users: ['user-1'],
        remove_users: [],
      })
    ).rejects.toBeInstanceOf(BadRequestError);

    expect(txMock.userOrganizationRole.update).not.toHaveBeenCalled();
    expect(txMock.auditEvent.create).not.toHaveBeenCalled();
  });

  it('updateUnitUsers records a staff removal audit event', async () => {
    txMock.unit.findUnique.mockResolvedValue({
      id: 'unit-1',
      dept_id: OPS_DEPT_ID,
    });
    txMock.user.count.mockResolvedValue(1);
    txMock.userOrganizationRole.findFirst.mockResolvedValue({
      id: 'role-1',
      user_id: 'user-1',
      role: UserRole.GENERAL_STAFF,
      dept_id: OPS_DEPT_ID,
      unit_id: 'unit-1',
    });
    txMock.userOrganizationRole.count.mockResolvedValue(1);

    const result = await updateUnitUsers(user, {
      unit_id: 'unit-1',
      new_users: [],
      remove_users: ['user-1'],
    });

    expect(result).toEqual({ added: 0, removed: 1 });
    expect(txMock.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          event_type: 'UNIT_STAFF_REMOVED',
          metadata: expect.objectContaining({
            userId: 'user-1',
            role: UserRole.GENERAL_STAFF,
            departmentId: OPS_DEPT_ID,
            unitId: 'unit-1',
          }),
        }),
      })
    );
  });

  it('updateRepresentative sets a representative for a non-supply unit', async () => {
    txMock.unit.findUnique.mockResolvedValue({
      id: 'unit-1',
      department: { id: 'dept-1' },
    });
    txMock.user.count.mockResolvedValue(1);
    txMock.userOrganizationRole.findFirst.mockResolvedValue(null);
    txMock.userOrganizationRole.findMany.mockResolvedValue([]);
    txMock.userOrganizationRole.create.mockResolvedValue({
      id: 'role-1',
      role: UserRole.REPRESENTATIVE,
    });

    const result = await updateRepresentative({
      unit_id: 'unit-1',
      new_users: ['rep-1'],
      remove_users: [],
    });

    expect(result).toEqual({ added: 1, removed: 0 });
    expect(txMock.userOrganizationRole.create).toHaveBeenCalledWith({
      data: {
        user_id: 'rep-1',
        role: UserRole.REPRESENTATIVE,
        dept_id: 'dept-1',
        unit_id: 'unit-1',
      },
    });
  });

  it('updateRepresentative allows multiple representatives to be added to a unit', async () => {
    txMock.unit.findUnique.mockResolvedValue({
      id: 'unit-1',
      department: { id: 'dept-1' },
    });
    txMock.user.count.mockResolvedValue(2);
    txMock.userOrganizationRole.findFirst.mockResolvedValue(null);
    txMock.userOrganizationRole.findMany.mockResolvedValue([]);
    txMock.userOrganizationRole.create.mockResolvedValue({
      id: 'role-created',
      role: UserRole.REPRESENTATIVE,
    });

    const result = await updateRepresentative({
      unit_id: 'unit-1',
      new_users: ['rep-1', 'rep-2'],
      remove_users: [],
    });

    expect(result).toEqual({ added: 2, removed: 0 });
    expect(txMock.userOrganizationRole.create).toHaveBeenCalledTimes(2);
  });

  it('updateRepresentative changes removed reps to GUEST without clearing unit_id', async () => {
    txMock.unit.findUnique.mockResolvedValue({
      id: 'unit-1',
      department: { id: 'dept-1' },
    });
    txMock.user.count.mockResolvedValue(1);
    txMock.userOrganizationRole.findFirst.mockResolvedValue({
      id: 'rep-role-1',
      user_id: 'rep-1',
      role: UserRole.REPRESENTATIVE,
      dept_id: 'dept-1',
      unit_id: 'unit-1',
    });

    const result = await updateRepresentative({
      unit_id: 'unit-1',
      new_users: [],
      remove_users: ['rep-1'],
    });

    expect(result).toEqual({ added: 0, removed: 1 });
    expect(txMock.userOrganizationRole.update).toHaveBeenCalledWith({
      where: { id: 'rep-role-1' },
      data: { role: UserRole.GUEST },
    });
    expect(txMock.user.update).toHaveBeenCalledWith({
      where: { id: 'rep-1' },
      data: { role_updated_at: expect.any(Date) },
    });
  });
});
