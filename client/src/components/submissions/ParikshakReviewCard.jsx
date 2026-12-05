import React, { useState } from 'react';
import { Badge } from "../ui/badge";
import { ThumbsUp, AlertTriangle, Lightbulb, Rocket, CheckCircle, ChevronDown, ChevronUp } from "lucide-react";
import { formatDateTime } from "@/lib/dateFormat";

const ParikshakReviewCard = ({ submission }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const details = submission?.aiReviewDetails;

  if (!details || (!details.doneWell && details.score === undefined && !details.result)) return null;

  const isOffline = details.result === 'OFFLINE' || details.isOffline || details.score === null;

  const isPass = !isOffline && details.result === 'PASS';
  const isPartial = !isOffline && details.result === 'PARTIAL';

  const resultColor =
    isOffline
      ? 'bg-amber-500/15 text-amber-700 border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35'
      : isPass
        ? 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/35'
        : isPartial
          ? 'bg-amber-500/15 text-amber-700 border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35'
          : 'bg-rose-500/15 text-rose-700 border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/35';

  const scoreColor =
    isOffline || isPartial
      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35'
      : isPass
        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35';

  const iconTint =
    isOffline || isPartial
      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
      : isPass
        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
        : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30';

  return (
    <div className="mt-3 rounded-xl border border-border/70 bg-muted/25 dark:bg-zinc-950/55 shadow-sm overflow-hidden transition-all duration-200">
      {/* Compact Header */}
      <div className="bg-muted/40 dark:bg-zinc-900/70 px-3 py-2 border-b border-border/60 flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className={`rounded-md p-1 border flex items-center justify-center shrink-0 ${iconTint}`}>
            <Rocket className="h-3 w-3" />
          </div>
          <span className="font-semibold text-xs text-foreground truncate">
            AI Review
          </span>
          {details.result && (
            <Badge variant="outline" className={`text-[10px] font-bold px-1.5 py-0 rounded ${resultColor}`}>
              {isOffline ? "OFFLINE" : details.result}
            </Badge>
          )}
        </div>
        
        <div className="flex items-center gap-2 shrink-0">
          {details.score !== undefined && details.score !== null ? (
            <Badge variant="outline" className={`text-[11px] font-bold px-2 py-0.5 tabular-nums ${scoreColor}`}>
              Score: {details.score}/100
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30">
              Score: N/A
            </Badge>
          )}
          {submission?.updatedAt && (
            <span className="text-[10px] text-muted-foreground font-medium hidden sm:inline tabular-nums">
              {formatDateTime(submission.updatedAt)}
            </span>
          )}
        </div>
      </div>

      {/* Content Section */}
      <div className="p-2.5 space-y-2">
        {/* Primary summary: What was done well */}
        {details.doneWell && (
          <div className="bg-emerald-500/[0.08] rounded-lg p-2.5 border border-emerald-500/25">
            <div className="flex items-center gap-1.5 mb-1 text-emerald-700 dark:text-emerald-300 font-semibold text-xs">
              <ThumbsUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>What was done well</span>
            </div>
            <p className={`text-xs text-foreground/85 leading-relaxed break-words [overflow-wrap:anywhere] ${isExpanded ? "whitespace-pre-wrap" : "line-clamp-2"}`}>
              {details.doneWell}
            </p>
          </div>
        )}

        {/* Expanded Sections */}
        {isExpanded && (
          <div className="space-y-2 animate-in fade-in duration-200 pt-0.5">
            {/* Missing work */}
            {details.missingWork && details.missingWork !== "None" && details.missingWork !== "N/A" && (
              <div className="bg-rose-500/[0.08] rounded-lg p-2.5 border border-rose-500/25">
                <div className="flex items-center gap-1.5 mb-1 text-rose-700 dark:text-rose-300 font-semibold text-xs">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>Missing work</span>
                </div>
                <p className="text-xs text-foreground/85 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {details.missingWork}
                </p>
              </div>
            )}

            {/* Recommendations */}
            {details.recommendations && details.recommendations !== "N/A" && (
              <div className="bg-amber-500/[0.08] rounded-lg p-2.5 border border-amber-500/25">
                <div className="flex items-center gap-1.5 mb-1 text-amber-700 dark:text-amber-300 font-semibold text-xs">
                  <Lightbulb className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Recommendations</span>
                </div>
                <p className="text-xs text-foreground/85 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {details.recommendations}
                </p>
              </div>
            )}

            {/* Readiness */}
            {details.readiness && (
              <div className="bg-sky-500/[0.08] rounded-lg p-2.5 border border-sky-500/25">
                <div className="flex items-center gap-1.5 mb-1 text-sky-700 dark:text-sky-300 font-semibold text-xs">
                  <CheckCircle className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Production Readiness</span>
                </div>
                <p className="text-xs text-foreground/85 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {details.readiness}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Expand / Collapse Button */}
      <button
        type="button"
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center justify-center gap-1.5 py-2 border-t border-border/50 bg-muted/20 hover:bg-muted/40 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 transition-colors"
      >
        <span>{isExpanded ? "Show Less" : "Show Full AI Analysis"}</span>
        {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>
    </div>
  );
};

export default ParikshakReviewCard;
