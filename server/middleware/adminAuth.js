const {
  isSuperAdmin,
  isAdminOrAbove,
  isManagerOrAbove,
  isFloorManagerOrAbove,
} = require("../utils/roles");

/**
 * Default middleware (adminAuth): SuperAdmin, Admin, or Manager.
 * Preserves existing adminAuth semantics while adding SuperAdmin support.
 */
function managerOrAboveAuth(req, res, next) {
  if (!req.user || !isManagerOrAbove(req.user)) {
    return res.status(403).json({ error: "Access denied. Admin or Manager only." });
  }
  return next();
}

function superAdminAuth(req, res, next) {
  if (!req.user || !isSuperAdmin(req.user)) {
    return res.status(403).json({ error: "Access denied. SuperAdmin only." });
  }
  return next();
}

function adminOnlyAuth(req, res, next) {
  if (!req.user || !isAdminOrAbove(req.user)) {
    return res.status(403).json({ error: "Access denied. Admin or SuperAdmin only." });
  }
  return next();
}

function floorManagerOrAboveAuth(req, res, next) {
  if (!req.user || !isFloorManagerOrAbove(req.user)) {
    return res.status(403).json({ error: "Access denied. Management privileges required." });
  }
  return next();
}

module.exports = managerOrAboveAuth;
module.exports.managerOrAboveAuth = managerOrAboveAuth;
module.exports.superAdminAuth = superAdminAuth;
module.exports.adminOnlyAuth = adminOnlyAuth;
module.exports.floorManagerOrAboveAuth = floorManagerOrAboveAuth;
