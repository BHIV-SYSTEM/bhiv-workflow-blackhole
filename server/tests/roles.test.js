"use strict";

// Jest provides the global `test`; requiring node:test here would register
// the cases outside Jest and they would never run (or fail silently).
const assert = require("node:assert/strict");

const {
  ROLES,
  normalizeRole,
  getRoleRank,
  isSuperAdmin,
  isAdminOrAbove,
  isManagerOrAbove,
  isFloorManagerOrAbove,
  getCreatableRoles,
  canCreateRole,
  canManageTargetUser,
  canDeleteTargetUser,
} = require("../utils/roles");

test("normalizeRole normalizes case and spacing variants", () => {
  assert.equal(normalizeRole("superadmin"), ROLES.SUPER_ADMIN);
  assert.equal(normalizeRole("Super Admin"), ROLES.SUPER_ADMIN);
  assert.equal(normalizeRole("super_admin"), ROLES.SUPER_ADMIN);
  assert.equal(normalizeRole("admin"), ROLES.ADMIN);
  assert.equal(normalizeRole("manager"), ROLES.MANAGER);
  assert.equal(normalizeRole("floor manager"), ROLES.FLOOR_MANAGER);
  assert.equal(normalizeRole("FloorManager"), ROLES.FLOOR_MANAGER);
  assert.equal(normalizeRole("user"), ROLES.USER);
});

test("role hierarchy ranks SuperAdmin > Admin > Manager > Floor Manager > User", () => {
  assert.ok(getRoleRank(ROLES.SUPER_ADMIN) > getRoleRank(ROLES.ADMIN));
  assert.ok(getRoleRank(ROLES.ADMIN) > getRoleRank(ROLES.MANAGER));
  assert.ok(getRoleRank(ROLES.MANAGER) > getRoleRank(ROLES.FLOOR_MANAGER));
  assert.ok(getRoleRank(ROLES.FLOOR_MANAGER) > getRoleRank(ROLES.USER));
});

test("privilege predicates match expected hierarchy", () => {
  assert.equal(isSuperAdmin({ role: "SuperAdmin" }), true);
  assert.equal(isSuperAdmin({ role: "Admin" }), false);

  assert.equal(isAdminOrAbove({ role: "SuperAdmin" }), true);
  assert.equal(isAdminOrAbove({ role: "Admin" }), true);
  assert.equal(isAdminOrAbove({ role: "Manager" }), false);

  assert.equal(isManagerOrAbove({ role: "Manager" }), true);
  assert.equal(isManagerOrAbove({ role: "Floor Manager" }), false);

  assert.equal(isFloorManagerOrAbove({ role: "Floor Manager" }), true);
  assert.equal(isFloorManagerOrAbove({ role: "User" }), false);
});

test("role creation permissions enforce SuperAdmin / Admin / Manager rules", () => {
  assert.equal(canCreateRole(ROLES.SUPER_ADMIN, ROLES.SUPER_ADMIN), true);
  assert.equal(canCreateRole(ROLES.SUPER_ADMIN, ROLES.ADMIN), true);
  assert.equal(canCreateRole(ROLES.SUPER_ADMIN, ROLES.FLOOR_MANAGER), true);

  assert.equal(canCreateRole(ROLES.ADMIN, ROLES.SUPER_ADMIN), false);
  assert.equal(canCreateRole(ROLES.ADMIN, ROLES.ADMIN), true);
  assert.equal(canCreateRole(ROLES.ADMIN, ROLES.MANAGER), true);
  assert.equal(canCreateRole(ROLES.ADMIN, ROLES.FLOOR_MANAGER), true);
  assert.equal(canCreateRole(ROLES.ADMIN, ROLES.USER), true);

  assert.deepEqual(getCreatableRoles(ROLES.MANAGER), [ROLES.FLOOR_MANAGER, ROLES.USER]);
  assert.equal(canCreateRole(ROLES.MANAGER, ROLES.ADMIN), false);
  assert.equal(canCreateRole(ROLES.MANAGER, ROLES.MANAGER), false);
  assert.equal(canCreateRole(ROLES.MANAGER, ROLES.FLOOR_MANAGER), true);
  assert.equal(canCreateRole(ROLES.MANAGER, ROLES.USER), true);

  assert.deepEqual(getCreatableRoles(ROLES.FLOOR_MANAGER), []);
  assert.deepEqual(getCreatableRoles(ROLES.USER), []);
});

test("user management & deletion rules enforce SuperAdmin deletes anyone, Manager only Floor Manager/User", () => {
  assert.equal(canDeleteTargetUser(ROLES.SUPER_ADMIN, ROLES.ADMIN), true);
  assert.equal(canDeleteTargetUser(ROLES.SUPER_ADMIN, ROLES.SUPER_ADMIN), true);

  assert.equal(canDeleteTargetUser(ROLES.ADMIN, ROLES.SUPER_ADMIN), false);
  assert.equal(canDeleteTargetUser(ROLES.ADMIN, ROLES.ADMIN), false);
  assert.equal(canDeleteTargetUser(ROLES.ADMIN, ROLES.MANAGER), true);
  assert.equal(canDeleteTargetUser(ROLES.ADMIN, ROLES.FLOOR_MANAGER), true);

  assert.equal(canManageTargetUser(ROLES.MANAGER, ROLES.ADMIN), false);
  assert.equal(canManageTargetUser(ROLES.MANAGER, ROLES.MANAGER), false);
  assert.equal(canManageTargetUser(ROLES.MANAGER, ROLES.FLOOR_MANAGER, ROLES.USER), true);
  assert.equal(canManageTargetUser(ROLES.MANAGER, ROLES.USER, ROLES.ADMIN), false);
  assert.equal(canDeleteTargetUser(ROLES.MANAGER, ROLES.FLOOR_MANAGER), true);
  assert.equal(canDeleteTargetUser(ROLES.MANAGER, ROLES.USER), true);
  assert.equal(canDeleteTargetUser(ROLES.MANAGER, ROLES.ADMIN), false);
});

