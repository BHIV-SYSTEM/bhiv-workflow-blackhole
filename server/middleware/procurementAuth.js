const { isAdminOrAbove, normalizeRole, ROLES } = require("../utils/roles");

module.exports = (req, res, next) => {
  // Check if user is SuperAdmin, Admin, or Procurement Agent
  if (!req.user || (!isAdminOrAbove(req.user) && normalizeRole(req.user.role) !== ROLES.PROCUREMENT_AGENT)) {
    return res.status(403).json({ error: "Access denied. Admin, SuperAdmin, or Procurement Agent only." });
  }

  next();
};
