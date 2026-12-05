module.exports = (req, res, next) => {
    // Check if user exists and is admin or manager. Role names are compared
    // case-insensitively: seeded accounts store "admin"/"manager" while the
    // registration form writes "Admin"/"Manager" — both are the same role.
    const role = String(req.user?.role || "").toLowerCase();
    if (!req.user || (role !== "admin" && role !== "manager")) {
      return res.status(403).json({ error: "Access denied. Admin or Manager only." })
    }

    next()
  }
  