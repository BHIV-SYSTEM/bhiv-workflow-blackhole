const mongoose = require("mongoose");

const workflowIssueSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    date: {
      type: String, // Canonical IST date string: YYYY-MM-DD
      required: true,
      index: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    category: {
      type: String,
      enum: ["attendance", "task_blocker", "parikshak_doubt", "progress_issue", "general"],
      default: "general",
      index: true,
    },
    title: {
      type: String,
      trim: true,
      maxlength: 200,
      default: "",
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    task: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Task",
      default: null,
    },
    status: {
      type: String,
      enum: ["open", "reviewed", "resolved"],
      default: "open",
      index: true,
    },
    source: {
      type: String,
      enum: ["mitra", "web"],
      default: "mitra",
    },
    resolutionNotes: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

workflowIssueSchema.index({ user: 1, date: -1 });

module.exports = mongoose.model("WorkflowIssue", workflowIssueSchema);
