/**
 * Centralized Role Hierarchy & RBAC Helper (Frontend)
 *
 * Hierarchy:
 *   SuperAdmin (5) > Admin (4) > Manager (3) > Floor Manager (2) > User (1)
 */

export const ROLES = {
  SUPER_ADMIN: "SuperAdmin",
  ADMIN: "Admin",
  MANAGER: "Manager",
  FLOOR_MANAGER: "Floor Manager",
  USER: "User",
  TESTER: "Tester",
  PROCUREMENT_AGENT: "Procurement Agent",
};

const ROLE_ALIASES = {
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
};

export const ROLE_META = {
  [ROLES.SUPER_ADMIN]: {
    label: "Super Admin",
    shortLabel: "Super Admin",
    description: "Full platform authority: branches, admins, users, salary, monitoring, and system settings.",
    dotColor: "bg-amber-500",
    badgeClass:
      "bg-gradient-to-r from-amber-500/15 to-rose-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40",
  },
  [ROLES.ADMIN]: {
    label: "Admin",
    shortLabel: "Admin",
    description: "Organization management: create admins/managers/users, monitoring, salary, EMS, and operations.",
    dotColor: "bg-rose-500",
    badgeClass:
      "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/35",
  },
  [ROLES.MANAGER]: {
    label: "Manager",
    shortLabel: "Manager",
    description: "Department & team management: manage Floor Managers & Users, departments, tasks, monitoring, and salary.",
    dotColor: "bg-blue-500",
    badgeClass:
      "bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/35",
  },
  [ROLES.FLOOR_MANAGER]: {
    label: "Floor Manager",
    shortLabel: "Floor Manager",
    description: "Floor operations: oversee tasks, aims, live attendance, employee monitoring, and salary management.",
    dotColor: "bg-teal-500",
    badgeClass:
      "bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/35",
  },
  [ROLES.USER]: {
    label: "User",
    shortLabel: "Employee (User)",
    description: "Receive assigned tasks, update daily aims and progress, and log work sessions.",
    dotColor: "bg-emerald-500",
    badgeClass:
      "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35",
  },
  [ROLES.TESTER]: {
    label: "Tester",
    shortLabel: "Tester",
    description: "Verify completed tasks, run quality checks, and report evaluation feedback.",
    dotColor: "bg-purple-500",
    badgeClass:
      "bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/35",
  },
  [ROLES.PROCUREMENT_AGENT]: {
    label: "Procurement Agent",
    shortLabel: "Procurement Agent",
    description: "Manage procurement workflows, vendor requests, and task coordination.",
    dotColor: "bg-orange-500",
    badgeClass:
      "bg-orange-500/12 text-orange-700 dark:text-orange-300 border-orange-500/35",
  },
};

export function normalizeRole(role) {
  if (!role) return "";
  const key = String(role).trim().toLowerCase();
  return ROLE_ALIASES[key] || String(role).trim();
}

export function getRoleMeta(role) {
  const normalized = normalizeRole(role);
  return (
    ROLE_META[normalized] || {
      label: normalized || "User",
      shortLabel: normalized || "User",
      description: "",
      dotColor: "bg-slate-500",
      badgeClass: "bg-muted text-foreground border-border",
    }
  );
}

export function getRoleLabel(role) {
  return getRoleMeta(role).label;
}

export function isSuperAdmin(userOrRole) {
  const raw = typeof userOrRole === "object" && userOrRole !== null ? userOrRole.role : userOrRole;
  return normalizeRole(raw) === ROLES.SUPER_ADMIN;
}

export function isAdminOrAbove(userOrRole) {
  const raw = typeof userOrRole === "object" && userOrRole !== null ? userOrRole.role : userOrRole;
  const r = normalizeRole(raw);
  return r === ROLES.SUPER_ADMIN || r === ROLES.ADMIN;
}

export function isManagerOrAbove(userOrRole) {
  const raw = typeof userOrRole === "object" && userOrRole !== null ? userOrRole.role : userOrRole;
  const r = normalizeRole(raw);
  return r === ROLES.SUPER_ADMIN || r === ROLES.ADMIN || r === ROLES.MANAGER;
}

export function isFloorManagerOrAbove(userOrRole) {
  const raw = typeof userOrRole === "object" && userOrRole !== null ? userOrRole.role : userOrRole;
  const r = normalizeRole(raw);
  return (
    r === ROLES.SUPER_ADMIN ||
    r === ROLES.ADMIN ||
    r === ROLES.MANAGER ||
    r === ROLES.FLOOR_MANAGER
  );
}

export function getCreatableRoleOptions(actorUserOrRole) {
  const raw = typeof actorUserOrRole === "object" && actorUserOrRole !== null ? actorUserOrRole.role : actorUserOrRole;
  const actor = normalizeRole(raw);

  let values = [];
  if (actor === ROLES.SUPER_ADMIN) {
    values = [
      ROLES.USER,
      ROLES.FLOOR_MANAGER,
      ROLES.MANAGER,
      ROLES.TESTER,
      ROLES.PROCUREMENT_AGENT,
      ROLES.ADMIN,
      ROLES.SUPER_ADMIN,
    ];
  } else if (actor === ROLES.ADMIN) {
    values = [
      ROLES.USER,
      ROLES.FLOOR_MANAGER,
      ROLES.MANAGER,
      ROLES.TESTER,
      ROLES.PROCUREMENT_AGENT,
      ROLES.ADMIN,
    ];
  } else if (actor === ROLES.MANAGER) {
    values = [ROLES.FLOOR_MANAGER, ROLES.USER];
  }

  return values.map((value) => ({
    value,
    ...getRoleMeta(value),
  }));
}

export function canManageTargetUser(actorUserOrRole, targetRole) {
  const raw = typeof actorUserOrRole === "object" && actorUserOrRole !== null ? actorUserOrRole.role : actorUserOrRole;
  const actor = normalizeRole(raw);
  const target = normalizeRole(targetRole);

  if (actor === ROLES.SUPER_ADMIN) return true;
  if (actor === ROLES.ADMIN) return target !== ROLES.SUPER_ADMIN;
  if (actor === ROLES.MANAGER) return target === ROLES.FLOOR_MANAGER || target === ROLES.USER;
  return false;
}

export function canDeleteTargetUser(actorUserOrRole, targetRole) {
  const raw = typeof actorUserOrRole === "object" && actorUserOrRole !== null ? actorUserOrRole.role : actorUserOrRole;
  const actor = normalizeRole(raw);
  const target = normalizeRole(targetRole);

  if (actor === ROLES.SUPER_ADMIN) return true;
  if (actor === ROLES.ADMIN) return target !== ROLES.SUPER_ADMIN && target !== ROLES.ADMIN;
  if (actor === ROLES.MANAGER) return target === ROLES.FLOOR_MANAGER || target === ROLES.USER;
  return false;
}

export const ROLE_LADDER = [
  ROLES.USER,
  ROLES.FLOOR_MANAGER,
  ROLES.MANAGER,
  ROLES.ADMIN,
  ROLES.SUPER_ADMIN,
];

export function getNextPromotionRole(currentRole) {
  const normalized = normalizeRole(currentRole);
  if (normalized === ROLES.TESTER || normalized === ROLES.PROCUREMENT_AGENT) {
    return ROLES.FLOOR_MANAGER;
  }
  const idx = ROLE_LADDER.indexOf(normalized);
  if (idx === -1 || idx >= ROLE_LADDER.length - 1) return null;
  return ROLE_LADDER[idx + 1];
}

export function getNextDemotionRole(currentRole) {
  const normalized = normalizeRole(currentRole);
  if (normalized === ROLES.TESTER || normalized === ROLES.PROCUREMENT_AGENT) {
    return ROLES.USER;
  }
  const idx = ROLE_LADDER.indexOf(normalized);
  if (idx <= 0) return null;
  return ROLE_LADDER[idx - 1];
}


