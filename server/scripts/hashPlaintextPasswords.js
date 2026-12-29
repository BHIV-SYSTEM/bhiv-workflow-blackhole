/**
 * One-time migration script to hash all legacy plaintext user passwords with bcrypt.
 * Safe and idempotent: skips records already starting with `$2a$`, `$2b$`, or `$2y$`.
 * Uses updateOne() so `updatedAt` timestamps on existing accounts are preserved.
 *
 * Usage:
 *   node scripts/hashPlaintextPasswords.js [--dry-run]
 */

const mongoose = require("mongoose");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const User = require("../models/User");
const { isPasswordHashed, hashPassword } = require("../utils/password");

async function hashPlaintextPasswords() {
  const isDryRun = process.argv.includes("--dry-run");
  const mongoUri =
    process.env.MONGODB_URI ||
    process.env.MONGO_URI ||
    "mongodb://localhost:27017/workflow-blackhole";

  try {
    console.log(
      `Connecting to MongoDB (${isDryRun ? "DRY-RUN MODE" : "LIVE UPDATE"})...`
    );
    await mongoose.connect(mongoUri);
    console.log("Connected to MongoDB");

    const users = await User.find({}).select("_id email role password");
    console.log(`Found ${users.length} total users in database.`);

    let migratedCount = 0;
    let alreadyHashedCount = 0;
    let skippedEmptyCount = 0;

    for (const user of users) {
      const stored = typeof user.password === "string" ? user.password : "";
      if (!stored) {
        skippedEmptyCount++;
        continue;
      }
      if (isPasswordHashed(stored)) {
        alreadyHashedCount++;
        continue;
      }

      if (!isDryRun) {
        const hashed = await hashPassword(stored);
        await User.updateOne(
          { _id: user._id },
          { $set: { password: hashed } }
        );
      }
      migratedCount++;
      console.log(
        `[${isDryRun ? "WOULD HASH" : "HASHED"}] ${user.email} (${user.role})`
      );
    }

    console.log("\n--- Password Migration Summary ---");
    console.log(`Total checked: ${users.length}`);
    console.log(`Already bcrypt-hashed: ${alreadyHashedCount}`);
    console.log(
      `${isDryRun ? "Plaintext to migrate" : "Migrated to bcrypt"}: ${migratedCount}`
    );
    console.log(`Skipped (empty password): ${skippedEmptyCount}`);
    if (isDryRun) {
      console.log("Dry run completed. No database writes were made.");
    }
  } catch (error) {
    console.error("Error migrating plaintext passwords:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");
  }
}

hashPlaintextPasswords();

