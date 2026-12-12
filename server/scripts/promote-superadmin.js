"use strict";

/**
 * Promote or demote an existing Niyantran user account's role.
 *
 * Usage (from server/ directory):
 *   node scripts/promote-superadmin.js --list
 *   node scripts/promote-superadmin.js <email>                  # promotes to SuperAdmin
 *   node scripts/promote-superadmin.js <email> --demote         # demotes to Admin
 *   node scripts/promote-superadmin.js <email> --role <Role>    # sets any valid role
 */

const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const mongoose = require("mongoose");
const User = require("../models/User");
const { ROLES, ALL_ROLES, normalizeRole } = require("../utils/roles");

function parseArgs(argv) {
  const args = argv.slice(2);
  let email = null;
  let targetRole = ROLES.SUPER_ADMIN;
  let listOnly = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--list" || arg === "-l") {
      listOnly = true;
    } else if (arg === "--demote" || arg === "-d") {
      targetRole = ROLES.ADMIN;
    } else if (arg === "--role" || arg === "-r") {
      const next = args[i + 1];
      if (!next) {
        throw new Error("--role requires a value (e.g. --role Admin)");
      }
      targetRole = normalizeRole(next);
      i += 1;
    } else if (!arg.startsWith("-") && !email) {
      email = arg;
    }
  }

  return { email, targetRole, listOnly };
}

async function main() {
  const { email: rawEmail, targetRole, listOnly } = parseArgs(process.argv);
  const mongoUri = process.env.MONGODB_URI;

  if (!mongoUri) {
    console.error("ERROR: MONGODB_URI is not set in environment variables.");
    process.exit(1);
  }

  if (!ALL_ROLES.includes(targetRole)) {
    console.error(`ERROR: Invalid role "${targetRole}". Valid roles: ${ALL_ROLES.join(", ")}`);
    process.exit(1);
  }

  await mongoose.connect(mongoUri);

  try {
    if (listOnly || !rawEmail) {
      const privileged = await User.find({
        role: { $in: ["SuperAdmin", "Admin", "admin", "Manager", "manager", "Floor Manager"] },
      })
        .select("name email role stillExist branch")
        .sort({ role: 1, name: 1 })
        .lean();

      console.log("\nExisting privileged accounts:");
      if (privileged.length === 0) {
        console.log("  (none found)");
      } else {
        for (const u of privileged) {
          console.log(
            `  - ${u.email} | ${u.name} | role=${u.role} | active=${u.stillExist === 1}`
          );
        }
      }
      console.log("\nUsage:");
      console.log("  node scripts/promote-superadmin.js <email>                # Promote to SuperAdmin");
      console.log("  node scripts/promote-superadmin.js <email> --demote       # Demote back to Admin");
      console.log("  node scripts/promote-superadmin.js <email> --role <Role>  # Set specific role\n");
      return;
    }

    const email = String(rawEmail).trim().toLowerCase();
    const user = await User.findOne({ email });
    if (!user) {
      console.error(`User not found for email: ${email}`);
      process.exitCode = 1;
      return;
    }

    const previousRole = user.role;
    user.role = targetRole;
    if (user.stillExist === 0) {
      user.stillExist = 1;
    }
    await user.save();

    console.log(
      `SUCCESS: ${user.name} (${user.email}) role updated from "${previousRole}" to "${user.role}".`
    );
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error("Failed to update user role:", err.message || err);
  process.exit(1);
});
