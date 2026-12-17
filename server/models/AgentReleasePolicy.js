const mongoose = require('mongoose');

/**
 * Agent release policy — the server-side source of truth for which desktop
 * agent versions are allowed to run.
 *
 * - `minimum_supported_version`: agents below this version are refused
 *   monitoring (activity ingest, screenshot ingest, start-day) and are told
 *   through the heartbeat to update before doing any work.
 * - `release_notes`: optional message shown alongside the update prompt.
 *
 * The *latest* version is never stored here: it is derived from the actual
 * installer artifact served by /api/agent/installer (filename = source of
 * truth), so the advertised version can never drift from the delivered one.
 */
const agentReleasePolicySchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'global',
      unique: true,
      index: true
    },
    minimum_supported_version: {
      type: String,
      default: '1.2.1',
      trim: true
    },
    release_notes: {
      type: String,
      default: '',
      maxlength: 2000
    },
    updated_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    }
  },
  {
    timestamps: true,
    collection: 'agent_release_policies'
  }
);

function defaults() {
  const doc = new this({ key: 'global' });
  return {
    minimum_supported_version: doc.minimum_supported_version,
    release_notes: doc.release_notes
  };
}

/**
 * Read the effective policy. Never writes — an untouched environment stays
 * empty and falls back to schema defaults.
 */
agentReleasePolicySchema.statics.getPolicy = async function () {
  const base = defaults.call(this);
  const stored = await this.findOne({ key: 'global' }).lean();
  if (!stored) {
    return { ...base, source: 'defaults', updated_at: null, updated_by: null };
  }
  return {
    minimum_supported_version: stored.minimum_supported_version || base.minimum_supported_version,
    release_notes: typeof stored.release_notes === 'string' ? stored.release_notes : base.release_notes,
    source: 'database',
    updated_at: stored.updatedAt || null,
    updated_by: stored.updated_by || null
  };
};

/**
 * Validate and persist a partial update. Version strings must look like
 * "1.2" / "1.2.1" / "2.0.0-beta.1" so a typo cannot lock every agent out.
 */
agentReleasePolicySchema.statics.updatePolicy = async function (patch = {}, updatedBy) {
  const allowed = {};
  if (typeof patch.minimum_supported_version === 'string') {
    const value = patch.minimum_supported_version.trim();
    if (!/^\d+(?:\.\d+)*(?:[-+][\w.-]+)?$/.test(value)) {
      throw new Error('minimum_supported_version must be a version like 1.2.1');
    }
    allowed.minimum_supported_version = value;
  }
  if (typeof patch.release_notes === 'string') {
    allowed.release_notes = patch.release_notes.slice(0, 2000);
  }

  const doc = await this.findOneAndUpdate(
    { key: 'global' },
    { $set: { ...allowed, updated_by: updatedBy || null } },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  ).lean();

  return {
    minimum_supported_version: doc.minimum_supported_version,
    release_notes: doc.release_notes || '',
    source: 'database',
    updated_at: doc.updatedAt || null,
    updated_by: doc.updated_by || null
  };
};

module.exports = mongoose.model('AgentReleasePolicy', agentReleasePolicySchema);
