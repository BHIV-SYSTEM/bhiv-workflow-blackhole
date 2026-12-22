"use strict";

/**
 * Centralized Role Hierarchy & RBAC Helper (Backend)
 *
 * Hierarchy:
 *   SuperAdmin (5) > Admin (4) > Manager (3) > Floor Manager (2) > User (1)
 * Specialized operational roles:
 *   Tester, Procurement Agent
 */

const ROLES = Object.freeze({
  SUPER_ADMIN: "SuperAdmin",
  ADMIN: "Admin",
  MANAGER: "Manager",
  FLOOR_MANAGER: "Floor Manager",
  USER: "User",
  TESTER: "Tester",
  PROCUREMENT_AGENT: "Procurement Agent",
});

const ALL_ROLES = Object.freeze([
  ROLES.SUPER_ADMIN,
  ROLES.ADMIN,
  ROLES.MANAGER,
  ROLES.FLOOR_MANAGER,
  ROLES.USER,
  ROLES.PROCUREMENT_AGENT,
  ROLES.TESTER,
]);

const ROLE_ALIASES = Object.freeze({
  superadmin: ROLES.SUPER_ADMIN,
  "super admin": ROLES.SUPER_ADMIN,
  super_admin: ROLES.SUPER_ADMIN,
  "super-admin": ROLES.SUPER_ADMIN,
  admin: ROLES.ADMIN,
  manager: ROLES.MANAGER,
  "floor manager": ROLES.FLOOR_MANAGER,
  floormanager: ROLES.FLOOR_MANAGER,
  floor_manager: ROLES.FLOOR_MANAGER,
  "floor-manager": ROLES.FLOOR_MANAGER,
  user: ROLES.USER,
  tester: ROLES.TESTER,
  "procurement agent": ROLES.PROCUREMENT_AGENT,
  procurement_agent: ROLES.PROCUREMENT_AGENT,
});

const ROLE_RANK = Object.freeze({
  [ROLES.SUPER_ADMIN]: 5,
  [ROLES.ADMIN]: 4,
  [ROLES.MANAGER]: 3,
  [ROLES.FLOOR_MANAGER]: 2,
  [ROLES.USER]: 1,
  [ROLES.TESTER]: 1,
  [ROLES.PROCUREMENT_AGENT]: 1,
});

function normalizeRole(role) {
  if (!role) return "";
  const key = String(role).trim().toLowerCase();
  return ROLE_ALIASES[key] || String(role).trim();
}

function roleKey(userOrRole) {
  const raw = typeof userOrRole === "object" && userOrRole !== null ? userOrRole.role : userOrRole;
  return normalizeRole(raw);
}

function getRoleRank(userOrRole) {
  return ROLE_RANK[roleKey(userOrRole)] || 0;
}

function isSuperAdmin(userOrRole) {
  return roleKey(userOrRole) === ROLES.SUPER_ADMIN;
}

function isAdminOrAbove(userOrRole) {
  const r = roleKey(userOrRole);
  return r === ROLES.SUPER_ADMIN || r === ROLES.ADMIN;
}

function isManagerOrAbove(userOrRole) {
  const r = roleKey(userOrRole);
  return r === ROLES.SUPER_ADMIN || r === ROLES.ADMIN || r === ROLES.MANAGER;
}

function isFloorManagerOrAbove(userOrRole) {
  const r = roleKey(userOrRole);
  return (
    r === ROLES.SUPER_ADMIN ||
    r === ROLES.ADMIN ||
    r === ROLES.MANAGER ||
    r === ROLES.FLOOR_MANAGER
  );
}

function isFloorManager(userOrRole) {
  return roleKey(userOrRole) === ROLES.FLOOR_MANAGER;
}

function isElevatedManagerial(userOrRole) {
  return isFloorManagerOrAbove(userOrRole);
}

/**
 * Which roles a given actor is allowed to create.
 * - SuperAdmin: all roles
 * - Admin: Admin, Manager, Floor Manager, User, Tester, Procurement Agent (not SuperAdmin)
 * - Manager: Floor Manager, User
 * - Others: none
 */
function getCreatableRoles(actorUserOrRole) {
  const actor = roleKey(actorUserOrRole);
  if (actor === ROLES.SUPER_ADMIN) {
    return [
      ROLES.SUPER_ADMIN,
      ROLES.ADMIN,
      ROLES.MANAGER,
      ROLES.FLOOR_MANAGER,
      ROLES.USER,
      ROLES.TESTER,
      ROLES.PROCUREMENT_AGENT,
    ];
  }
  if (actor === ROLES.ADMIN) {
    return [
      ROLES.ADMIN,
      ROLES.MANAGER,
      ROLES.FLOOR_MANAGER,
      ROLES.USER,
      ROLES.TESTER,
      ROLES.PROCUREMENT_AGENT,
    ];
  }
  if (actor === ROLES.MANAGER) {
    return [ROLES.FLOOR_MANAGER, ROLES.USER];
  }
  return [];
}

function canCreateRole(actorUserOrRole, targetRole) {
  const normalizedTarget = normalizeRole(targetRole);
  if (!normalizedTarget) return false;
  return getCreatableRoles(actorUserOrRole).includes(normalizedTarget);
}

/**
 * Whether actor can view/edit/change-status of a user with `existingTargetRole`
 * (and optionally reassign them to `nextTargetRole`).
 */
function canManageTargetUser(actorUserOrRole, existingTargetRole, nextTargetRole = null) {
  const actor = roleKey(actorUserOrRole);
  const existing = normalizeRole(existingTargetRole);
  const next = nextTargetRole ? normalizeRole(nextTargetRole) : null;

  if (actor === ROLES.SUPER_ADMIN) {
    return !next || ALL_ROLES.includes(next);
  }
  if (actor === ROLES.ADMIN) {
    if (existing === ROLES.SUPER_ADMIN) return false;
    if (next && !getCreatableRoles(ROLES.ADMIN).includes(next)) return false;
    return true;
  }
  if (actor === ROLES.MANAGER) {
    const manageable = [ROLES.FLOOR_MANAGER, ROLES.USER];
    if (!manageable.includes(existing)) return false;
    if (next && !manageable.includes(next)) return false;
    return true;
  }
  return false;
}

/**
 * Whether actor can permanently delete a user with `targetRole`.
 * SuperAdmin can delete anyone; Admin can delete non-Admin/non-SuperAdmin;
 * Manager can delete Floor Manager or User.
 */
function canDeleteTargetUser(actorUserOrRole, targetRole) {
  const actor = roleKey(actorUserOrRole);
  const target = normalizeRole(targetRole);

  if (actor === ROLES.SUPER_ADMIN) return true;
  if (actor === ROLES.ADMIN) {
    return target !== ROLES.SUPER_ADMIN && target !== ROLES.ADMIN;
  }
  if (actor === ROLES.MANAGER) {
    return target === ROLES.FLOOR_MANAGER || target === ROLES.USER;
  }
  return false;
}

module.exports = {
  ROLES,
  ALL_ROLES,
  ROLE_RANK,
  normalizeRole,
  roleKey,
  getRoleRank,
  isSuperAdmin,
  isAdminOrAbove,
  isManagerOrAbove,
  isFloorManagerOrAbove,
  isFloorManager,
  isElevatedManagerial,
  getCreatableRoles,
  canCreateRole,
  canManageTargetUser,
  canDeleteTargetUser,
};

