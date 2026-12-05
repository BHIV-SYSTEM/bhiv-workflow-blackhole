import React, { useState } from 'react';
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { ThumbsUp, AlertTriangle, Lightbulb, Rocket, CheckCircle, ChevronRight, XCircle } from "lucide-react";
import { formatDateTime } from "@/lib/dateFormat";

const ParikshakReviewCard = ({ submission }) => {
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const details = submission?.aiReviewDetails;

  if (!details || (!details.doneWell && details.score === undefined && !details.result)) return null;

  const isOffline = details.result === 'OFFLINE' || details.isOffline || details.score === null;
  const isPass = !isOffline && details.result === 'PASS';
  const isPartial = !isOffline && details.result === 'PARTIAL';
  const isFail = !isOffline && !isPass && !isPartial;

  const resultColor =
    isOffline || isPartial
      ? 'bg-amber-500/15 text-amber-700 border-amber-500/35 dark:text-amber-300'
      : isPass
        ? 'bg-emerald-500/15 text-emerald-700 border-emerald-500/35 dark:text-emerald-300'
        : 'bg-rose-500/15 text-rose-700 border-rose-500/35 dark:text-rose-300';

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

  const numericScore = details.score !== undefined && details.score !== null ? Number(details.score) : null;

  return (
    <>
      <div className="rounded-xl border border-border/70 bg-muted/25 dark:bg-zinc-950/60 overflow-hidden transition-colors hover:border-border">
        {/* Compact Header */}
        <div className="bg-muted/45 dark:bg-zinc-900/75 px-3 py-2 border-b border-border/60 flex items-center justify-between gap-2 flex-wrap">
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
            {numericScore !== null ? (
              <Badge variant="outline" className={`text-[11px] font-bold px-2 py-0.5 tabular-nums ${scoreColor}`}>
                {numericScore}/100
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30">
                N/A
              </Badge>
            )}
            {submission?.updatedAt && (
              <span className="text-[10px] text-muted-foreground font-medium hidden sm:inline tabular-nums">
                {formatDateTime(submission.updatedAt)}
              </span>
            )}
          </div>
        </div>

        {/* Fixed-height Compact Summary — preserves uniform grid card alignment */}
        <div className="p-2.5">
          {details.doneWell ? (
            <div className="bg-emerald-500/[0.07] rounded-lg p-2.5 border border-emerald-500/20">
              <div className="flex items-center gap-1.5 mb-1 text-emerald-700 dark:text-emerald-300 font-semibold text-[11px]">
                <ThumbsUp className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>What was done well</span>
              </div>
              <p className="text-xs text-foreground/85 leading-relaxed line-clamp-2 min-h-[2.25rem]">
                {details.doneWell}
              </p>
            </div>
          ) : (
            <div className="bg-muted/30 rounded-lg p-2.5 border border-border/50 text-xs text-muted-foreground min-h-[3.75rem] flex items-center">
              AI evaluation recorded. Open full breakdown for details.
            </div>
          )}
        </div>

        {/* Open Full Report Modal Button */}
        <button
          type="button"
          onClick={() => setIsDetailOpen(true)}
          className="w-full flex items-center justify-center gap-1.5 py-2 border-t border-border/50 bg-muted/20 hover:bg-emerald-500/10 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 transition-colors cursor-pointer"
        >
          <span>View Full AI Analysis</span>
          <ChevronRight size={13} />
        </button>
      </div>

      {/* Full AI Analysis Modal — keeps card grid balanced & non-shifting */}
      <Dialog open={isDetailOpen} onOpenChange={setIsDetailOpen}>
        <DialogContent className="sm:max-w-[640px] max-h-[88vh] overflow-hidden bg-card text-card-foreground border border-border/70 rounded-2xl shadow-2xl p-0 flex flex-col gap-0">
          <DialogHeader className="px-6 py-4 border-b border-border/60 bg-muted/35 text-left space-y-1">
            <div className="flex items-center justify-between gap-3 pr-7">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className={`p-2 rounded-xl border shrink-0 ${iconTint}`}>
                  <Rocket className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <DialogTitle className="text-base font-bold tracking-tight">
                      Parikshak AI Analysis
                    </DialogTitle>
                    {details.result && (
                      <Badge variant="outline" className={`text-[10px] font-bold px-2 py-0.5 ${resultColor}`}>
                        {isOffline ? "OFFLINE" : details.result}
                      </Badge>
                    )}
                  </div>
                  <DialogDescription className="text-xs text-muted-foreground">
                    {submission?.updatedAt ? `Evaluated on ${formatDateTime(submission.updatedAt)}` : "Automated engineering evaluation report"}
                  </DialogDescription>
                </div>
              </div>
              {numericScore !== null && (
                <Badge variant="outline" className={`text-sm font-black px-3 py-1 tabular-nums shrink-0 ${scoreColor}`}>
                  {numericScore}/100
                </Badge>
              )}
            </div>
            {numericScore !== null && (
              <div className="pt-2">
                <div className="h-1.5 w-full rounded-full bg-background/80 overflow-hidden border border-border/40">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isPass ? 'bg-emerald-500' : isFail ? 'bg-rose-500' : 'bg-amber-500'
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, numericScore))}%` }}
                  />
                </div>
              </div>
            )}
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-3.5">
            {details.doneWell && (
              <div className="bg-emerald-500/[0.08] rounded-xl p-3.5 border border-emerald-500/25">
                <div className="flex items-center gap-2 mb-1.5 text-emerald-700 dark:text-emerald-300 font-semibold text-xs">
                  <ThumbsUp className="h-4 w-4 shrink-0" />
                  <span>What was done well</span>
                </div>
                <p className="text-xs sm:text-sm text-foreground/90 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {details.doneWell}
                </p>
              </div>
            )}

            {details.missingWork && details.missingWork !== "None" && details.missingWork !== "N/A" && (
              <div className="bg-rose-500/[0.08] rounded-xl p-3.5 border border-rose-500/25">
                <div className="flex items-center gap-2 mb-1.5 text-rose-700 dark:text-rose-300 font-semibold text-xs">
                  {isFail ? <XCircle className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
                  <span>Missing work</span>
                </div>
                <p className="text-xs sm:text-sm text-foreground/90 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {details.missingWork}
                </p>
              </div>
            )}

            {details.recommendations && details.recommendations !== "N/A" && (
              <div className="bg-amber-500/[0.08] rounded-xl p-3.5 border border-amber-500/25">
                <div className="flex items-center gap-2 mb-1.5 text-amber-700 dark:text-amber-300 font-semibold text-xs">
                  <Lightbulb className="h-4 w-4 shrink-0" />
                  <span>Recommendations</span>
                </div>
                <p className="text-xs sm:text-sm text-foreground/90 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {details.recommendations}
                </p>
              </div>
            )}

            {details.readiness && (
              <div className="bg-sky-500/[0.08] rounded-xl p-3.5 border border-sky-500/25">
                <div className="flex items-center gap-2 mb-1.5 text-sky-700 dark:text-sky-300 font-semibold text-xs">
                  <CheckCircle className="h-4 w-4 shrink-0" />
                  <span>Production Readiness</span>
                </div>
                <p className="text-xs sm:text-sm text-foreground/90 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {details.readiness}
                </p>
              </div>
            )}
          </div>

          <div className="px-6 py-3.5 border-t border-border/60 bg-muted/30 flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsDetailOpen(false)}
              className="h-9 px-4 rounded-xl border-border/70 hover:bg-muted hover:scale-100"
            >
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default ParikshakReviewCard;
