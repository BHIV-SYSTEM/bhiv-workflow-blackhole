import React, { useState, useEffect } from 'react';
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { 
  Sparkles, 
  Cpu, 
  CheckCircle, 
  XCircle, 
  AlertTriangle, 
  ThumbsUp, 
  Lightbulb, 
  Rocket, 
  X, 
  ShieldCheck,
  RefreshCw,
  Edit3,
  Loader2,
  User
} from "lucide-react";

const cleanHeadingText = (text = "") =>
  String(text || "")
    .replace(/\*\*/g, "")
    .replace(/^#+\s*/, "")
    .trim();

const renderInlineTokens = (text = "") => {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-muted/80 border border-border/60 font-mono text-[11px] text-foreground"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
};

const FormattedBrief = ({ text }) => {
  if (!text) return null;
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");

  return (
    <div className="space-y-1.5 text-xs text-foreground/90 leading-relaxed break-words [overflow-wrap:anywhere]">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }
        if (/^[-*_]{3,}$/.test(line)) {
          return <hr key={idx} className="border-border/60 my-2" />;
        }
        if (/^#{1,3}\s+/.test(line)) {
          const heading = line.replace(/^#{1,3}\s+/, "");
          return (
            <h4
              key={idx}
              className="text-xs font-bold text-foreground pt-1 flex items-center gap-1.5"
            >
              {renderInlineTokens(heading)}
            </h4>
          );
        }
        if (/^[-*•]\s+/.test(line)) {
          const itemText = line.replace(/^[-*•]\s+/, "");
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-emerald-500/80 shrink-0" />
              <span className="flex-1">{renderInlineTokens(itemText)}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineTokens(line)}</p>;
      })}
    </div>
  );
};

const ParikshakModal = ({ 
  isOpen, 
  onClose, 
  loading, 
  error = null,
  evaluationData, 
  onApproveAndAssign, 
  onReject,
  onManualReview
}) => {
  const [nextTitle, setNextTitle] = useState("");
  const [nextDesc, setNextDesc] = useState("");
  const [priority, setPriority] = useState("Medium");
  const [isEditingTask, setIsEditingTask] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!isOpen || !loading) {
      setElapsedSeconds(0);
      return;
    }
    const timer = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen, loading]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (evaluationData?.nextTask) {
      setNextTitle(cleanHeadingText(evaluationData.nextTask.title || ""));
      setNextDesc(evaluationData.nextTask.description || "");
      setPriority(evaluationData.nextTask.priority || "Medium");
      setIsEditingTask(false);
    }
  }, [evaluationData]);

  if (!isOpen) return null;

  const isOffline = evaluationData?.isOffline || evaluationData?.result === "OFFLINE";
  const hasError = Boolean(error && !evaluationData);
  const isPass = !isOffline && (evaluationData?.result === "PASS" || evaluationData?.status === "PASS");
  const score = evaluationData?.score !== undefined && evaluationData?.score !== null ? evaluationData.score : null;
  const assigneeLabel = evaluationData?.assigneeName || "Employee";
  const loadingStage =
    elapsedSeconds < 5
      ? "Connecting to Parikshak Engine..."
      : elapsedSeconds < 18
        ? "Analyzing deliverables & product context..."
        : elapsedSeconds < 40
          ? "Running deterministic code & test checks..."
          : "Finalizing evaluation verdict & next task proposal...";

  const handleConfirmApproval = async () => {
    setSubmitting(true);
    try {
      await onApproveAndAssign({
        evaluationData,
        customNextTask: {
          title: nextTitle,
          description: nextDesc,
          masterPrompt: evaluationData?.nextTask?.masterPrompt || evaluationData?.nextTask?.notes || "",
          notes: evaluationData?.nextTask?.notes || evaluationData?.nextTask?.masterPrompt || "",
          deliverables: evaluationData?.nextTask?.deliverables || [],
          acceptanceCriteria: evaluationData?.nextTask?.acceptanceCriteria || [],
          priority: priority
        }
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
      <div
        className="bg-card text-foreground w-full max-w-3xl rounded-2xl shadow-xl overflow-hidden border border-border/70 max-h-[90vh] flex flex-col transform-gpu"
        style={{ contain: "layout paint" }}
      >
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-border/60 flex justify-between items-center gap-3 bg-muted/35 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 rounded-xl shrink-0">
              <Cpu size={20} className={loading ? "animate-pulse" : ""} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-foreground truncate">Parikshak Evaluation & Next Task</h2>
                <Badge
                  variant="outline"
                  className={`text-[10px] uppercase font-bold px-2 py-0.5 ${
                    hasError
                      ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35'
                      : isOffline
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                  }`}
                >
                  {hasError ? 'Error' : isOffline ? 'Service Offline' : 'AI Review'}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground truncate">
                {hasError
                  ? 'Evaluation request encountered an error. You can retry or review manually.'
                  : isOffline
                    ? 'Parikshak AI service is offline. Please review candidate submission manually.'
                    : 'Evaluation results & proposed follow-up task assignment for candidate'}
              </p>
            </div>
          </div>
          <button 
            type="button"
            onClick={onClose}
            disabled={submitting}
            title={loading ? "Close modal" : "Close"}
            className="text-muted-foreground hover:text-foreground p-1.5 rounded-lg hover:bg-muted transition-colors disabled:opacity-50 shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body Content */}
        <div className="p-5 sm:p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0 custom-scrollbar">

          {/* Loading State */}
          {loading ? (
            <div className="py-12 px-4 text-center space-y-5">
              <div className="inline-flex items-center justify-center relative p-3.5 bg-emerald-500/12 rounded-full border border-emerald-500/30 shadow-inner">
                <Loader2
                  data-spinner="true"
                  className="h-12 w-12 text-emerald-500 animate-spin"
                />
                <Sparkles className="absolute inset-0 m-auto text-emerald-400" size={18} />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-extrabold text-foreground">Running Parikshak Evaluation Engine...</h3>
                <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  {loadingStage}
                </p>
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  Elapsed: {elapsedSeconds}s (repo clone & deterministic checks may take up to 1–2 min)
                </p>
              </div>
              <div className="max-w-xs mx-auto h-1.5 rounded-full bg-muted overflow-hidden border border-border/50">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-500 rounded-full transition-all duration-700"
                  style={{ width: `${Math.min(92, Math.max(12, elapsedSeconds * 2.5))}%` }}
                />
              </div>
            </div>
          ) : hasError ? (
            <div className="py-8 px-6 bg-rose-500/[0.06] rounded-2xl border border-rose-500/30 text-center space-y-4 shadow-sm">
              <div className="inline-flex items-center justify-center p-3 bg-rose-500/15 rounded-2xl border border-rose-500/30 text-rose-500">
                <XCircle size={30} />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="text-base font-bold text-foreground">Parikshak Evaluation Failed</h3>
                <p className="text-xs text-muted-foreground leading-relaxed break-words">
                  {error}
                </p>
              </div>
            </div>
          ) : isOffline ? (
            /* Clean Offline State - ONLY Show Alert Warning */
            <div className="py-8 px-6 bg-muted/40 rounded-2xl border border-amber-500/30 text-center space-y-4 shadow-sm">
              <div className="inline-flex items-center justify-center p-3 bg-amber-500/15 rounded-2xl border border-amber-500/30 text-amber-500">
                <AlertTriangle size={32} />
              </div>
              <div className="space-y-2 max-w-md mx-auto">
                <h3 className="text-lg font-bold text-foreground">Parikshak AI Review Engine is Offline</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  The automated evaluation service is currently unreachable. AI scoring, failure reasons, recommendations, and next-task proposals are unavailable.
                </p>
                <div className="p-3 bg-amber-500/10 rounded-xl border border-amber-500/30 text-amber-700 dark:text-amber-200 text-xs font-medium">
                  Candidate: <strong className="text-foreground">{assigneeLabel}</strong> • Manual admin review is required.
                </div>
              </div>
            </div>
          ) : evaluationData ? (
            /* Online State - Show All AI Evaluation Details */
            <>
              {/* Evaluation Header Stats */}
              <div className="p-4 bg-muted/35 rounded-xl border border-border/60 space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`p-2.5 rounded-xl border shrink-0 ${
                      isPass ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' :
                      evaluationData.result === 'FAIL' ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30' :
                      'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                    }`}>
                      {isPass ? <CheckCircle size={20} /> : evaluationData.result === 'FAIL' ? <XCircle size={20} /> : <AlertTriangle size={20} />}
                    </div>
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Evaluation Verdict</span>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`font-black text-sm uppercase ${
                          isPass ? 'text-emerald-600 dark:text-emerald-400' :
                          evaluationData.result === 'FAIL' ? 'text-rose-600 dark:text-rose-400' :
                          'text-amber-600 dark:text-amber-400'
                        }`}>
                          {evaluationData.result || "PASS"}
                        </span>
                        <span className="text-xs text-muted-foreground">• Candidate: <strong className="text-foreground">{assigneeLabel}</strong></span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Deterministic Score</span>
                    <span className={`text-xl font-black tabular-nums ${
                      isPass ? 'text-emerald-600 dark:text-emerald-400' :
                      evaluationData.result === 'FAIL' ? 'text-rose-600 dark:text-rose-400' :
                      'text-amber-600 dark:text-amber-400'
                    }`}>
                      {score !== null ? `${score}/100` : "N/A"}
                    </span>
                  </div>
                </div>
                {score !== null && (
                  <div className="h-1.5 w-full rounded-full bg-background/70 overflow-hidden border border-border/40">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        isPass ? 'bg-emerald-500' : evaluationData.result === 'FAIL' ? 'bg-rose-500' : 'bg-amber-500'
                      }`}
                      style={{ width: `${Math.max(4, Math.min(100, Number(score) || 0))}%` }}
                    />
                  </div>
                )}
              </div>

              {/* What was done well */}
              {evaluationData.doneWell && (
                <div className="bg-emerald-500/[0.08] rounded-xl p-3.5 border border-emerald-500/25">
                  <div className="flex items-center gap-2 mb-1.5 text-emerald-600 dark:text-emerald-400 font-semibold text-xs">
                    <ThumbsUp className="h-4 w-4 shrink-0" />
                    <span>What was done well</span>
                  </div>
                  <FormattedBrief text={evaluationData.doneWell} />
                </div>
              )}

              {/* Missing work / Feedback */}
              {evaluationData.missingWork && evaluationData.missingWork !== "None" && (
                <div className={`rounded-xl p-3.5 border ${
                  evaluationData.result === 'FAIL'
                    ? 'bg-rose-500/[0.08] border-rose-500/25'
                    : 'bg-amber-500/[0.08] border-amber-500/25'
                }`}>
                  <div className={`flex items-center gap-2 mb-1.5 font-semibold text-xs ${
                    evaluationData.result === 'FAIL'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}>
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>Missing Work / Feedback</span>
                  </div>
                  <FormattedBrief text={evaluationData.missingWork} />
                </div>
              )}

              {evaluationData.recommendations && (
                <div className="bg-sky-500/[0.08] rounded-xl p-3.5 border border-sky-500/25">
                  <div className="flex items-center gap-2 mb-1.5 text-sky-600 dark:text-sky-400 font-semibold text-xs">
                    <Lightbulb className="h-4 w-4 shrink-0" />
                    <span>Recommendations & Readiness</span>
                  </div>
                  <FormattedBrief text={evaluationData.recommendations} />
                </div>
              )}

              <hr className="border-border/60 my-1" />

              {/* Proposed Next Task Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Rocket className="h-4 w-4 text-emerald-500 shrink-0" />
                    <span className="text-xs font-bold text-foreground uppercase tracking-wider">Proposed Next Task</span>
                  </div>
                  <button 
                    type="button"
                    onClick={() => setIsEditingTask(!isEditingTask)}
                    className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 font-medium transition-colors"
                  >
                    <Edit3 size={13} />
                    {isEditingTask ? "Done Editing" : "Edit Next Task"}
                  </button>
                </div>

                <div className="p-4 bg-emerald-500/[0.04] rounded-xl border border-emerald-500/25 space-y-3">
                  {isEditingTask ? (
                    <div className="space-y-3">
                      <div>
                        <label className="text-[11px] font-semibold text-muted-foreground block mb-1">Task Title</label>
                        <input 
                          type="text" 
                          value={nextTitle}
                          onChange={(e) => setNextTitle(e.target.value)}
                          className="w-full bg-background/70 border border-border/70 rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-muted-foreground block mb-1">Description & Requirements</label>
                        <textarea 
                          rows={5}
                          value={nextDesc}
                          onChange={(e) => setNextDesc(e.target.value)}
                          className="w-full bg-background/70 border border-border/70 rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-muted-foreground block mb-1">Priority</label>
                        <select
                          value={priority}
                          onChange={(e) => setPriority(e.target.value)}
                          className="bg-background/70 border border-border/70 rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
                        >
                          <option value="Low">Low</option>
                          <option value="Medium">Medium</option>
                          <option value="High">High</option>
                          <option value="Urgent">Urgent</option>
                        </select>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/50">
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[11px] font-semibold">
                          <User className="h-3.5 w-3.5 shrink-0" />
                          <span>Assignee: {assigneeLabel}</span>
                        </div>
                        <Badge variant="outline" className="text-[11px] border-border/70 bg-muted/40 text-foreground shrink-0">
                          Priority: {priority}
                        </Badge>
                      </div>
                      <h3 className="text-sm font-bold text-foreground leading-snug">
                        {cleanHeadingText(nextTitle) || "Phase 2 Next Task"}
                      </h3>
                      <div className="bg-card p-3.5 rounded-lg border border-border/60">
                        <FormattedBrief text={nextDesc} />
                      </div>
                    </>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-border/60 bg-muted/40 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {isOffline || hasError ? (
            <div className="w-full flex flex-wrap items-center justify-end gap-2">
              {onManualReview && (
                <Button
                  type="button"
                  onClick={onManualReview}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 rounded-xl"
                >
                  Switch to Manual Review
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="border-border/70 text-foreground hover:bg-muted text-xs font-semibold px-5 rounded-xl"
              >
                Close
              </Button>
            </div>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={onReject}
                disabled={loading || submitting || !evaluationData}
                className="border-border/70 text-muted-foreground hover:bg-destructive/10 hover:text-destructive hover:border-destructive/40 text-xs font-bold rounded-xl"
              >
                Reject Submission
              </Button>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  disabled={submitting}
                  className="border-border/70 text-muted-foreground hover:text-foreground text-xs font-medium rounded-xl"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={handleConfirmApproval}
                  disabled={loading || submitting || !evaluationData}
                  className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-emerald-600/20 flex items-center gap-1.5 px-5"
                >
                  {submitting ? (
                    <RefreshCw data-spinner="true" size={14} className="animate-spin" />
                  ) : (
                    <ShieldCheck size={16} />
                  )}
                  Approve & Confirm Next Task
                </Button>
              </div>
            </>
          )}
        </div>

      </div>
    </div>
  );
};

export default ParikshakModal;
