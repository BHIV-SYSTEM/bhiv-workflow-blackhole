const { isFloorManagerOrAbove, normalizeRole, ROLES } = require("../utils/roles");

module.exports = (req, res, next) => {
  if (!req.user || (!isFloorManagerOrAbove(req.user) && normalizeRole(req.user.role) !== ROLES.TESTER)) {
    return res.status(403).json({ error: "Access denied. Tester, Floor Manager, Manager, Admin or SuperAdmin only." });
  }
  next();
};
