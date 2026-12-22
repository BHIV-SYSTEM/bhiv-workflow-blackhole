import React, { useState, useMemo, useEffect, useDeferredValue } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { dayScore, dayZoneStyle, dayEfficiencyLabel, displayWindowTitle, workProgress, workProgressStyle } from '@/lib/dayProductivity';
import {
  Users,
  Activity,
  Clock,
  Keyboard,
  Mouse,
  TrendingUp,
  Monitor,
  Eye,
  CheckCircle2,
  AlertCircle,
  Clock3,
  Sparkles,
  ArrowUpRight,
  Info
} from 'lucide-react';

const TeamOverviewGrid = React.memo(function TeamOverviewGrid({
  employees = [],
  summary = {},
  loading = false,
  onSelectEmployee,
  searchQuery = '',
  onSearchChange,
  departmentFilter = 'all',
  onDepartmentChange,
  departments = []
}) {
  const teamDayScore = dayScore({
    dayProductivity: { score: summary.avgDayProductivity },
  });
  const teamDayStyle = dayZoneStyle(
    teamDayScore,
    summary?.dayProductivity?.zone || summary?.zone || (teamDayScore === 0 ? 'none' : null)
  );

  const deferredEmployees = useDeferredValue(employees);

  const sortedEmployees = useMemo(() => {
    return [...deferredEmployees].sort((a, b) => {
      const aExited = a.stillExist === 0 || a.currentStatus === 'Exited';
      const bExited = b.stillExist === 0 || b.currentStatus === 'Exited';
      if (aExited !== bExited) return aExited ? 1 : -1;

      const aStarted = (a.hasStartedDay || a.currentStatus === 'Active' || a.currentStatus === 'Idle' || a.activeSeconds > 0 || a.keystrokesToday > 0) ? 1 : 0;
      const bStarted = (b.hasStartedDay || b.currentStatus === 'Active' || b.currentStatus === 'Idle' || b.activeSeconds > 0 || b.keystrokesToday > 0) ? 1 : 0;
      if (aStarted !== bStarted) return bStarted - aStarted;

      return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
    });
  }, [deferredEmployees]);

  // Progressive chunked rendering: render the first 24 visible cards immediately
  // and mount the rest across animation frames so switching 176 <-> 82 <-> 258
  // never stalls the browser main thread.
  const [renderLimit, setRenderLimit] = useState(24);
  useEffect(() => {
    const total = sortedEmployees.length;
    if (total <= 24) {
      setRenderLimit(total);
      return undefined;
    }
    setRenderLimit(24);
    let rafId = null;
    const step = () => {
      setRenderLimit((prev) => {
        const next = Math.min(total, prev + 48);
        if (next < total) {
          rafId = window.requestAnimationFrame(step);
        }
        return next;
      });
    };
    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [sortedEmployees]);

  const renderedEmployees = useMemo(
    () => sortedEmployees.slice(0, renderLimit),
    [sortedEmployees, renderLimit]
  );
  const getStatusBadge = (status) => {
    switch (status) {
      case 'Active':
        return (
          <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 flex items-center gap-1.5 px-2.5 py-1 font-semibold text-xs whitespace-nowrap flex-shrink-0">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            Active
          </Badge>
        );
      case 'Idle':
        return (
          <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 flex items-center gap-1.5 px-2.5 py-1 font-semibold text-xs whitespace-nowrap flex-shrink-0">
            <span className="h-2 w-2 rounded-full bg-amber-500"></span>
            Idle
          </Badge>
        );
      case 'Exited':
        return (
          <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/30 flex items-center gap-1.5 px-2.5 py-1 font-semibold text-xs whitespace-nowrap flex-shrink-0">
            <span className="h-2 w-2 rounded-full bg-rose-500"></span>
            Exited
          </Badge>
        );
      default:
        return (
          <Badge variant="outline" className="text-muted-foreground border-border bg-muted/60 dark:text-zinc-400 dark:border-zinc-700 dark:bg-zinc-900/60 flex items-center gap-1.5 px-2.5 py-1 font-semibold text-xs whitespace-nowrap flex-shrink-0">
            <span className="h-2 w-2 rounded-full bg-zinc-400 dark:bg-zinc-500"></span>
            Away / Offline
          </Badge>
        );
    }
  };

  const getEfficiencyBadge = (emp) => {
    if (emp.stillExist === 0 || emp.currentStatus === 'Exited') {
      return (
        <Badge variant="outline" className="text-rose-600 dark:text-rose-400 border-rose-500/30 bg-rose-500/10 font-semibold text-[11px] px-2 py-0.5 shadow-sm">
          Account Exited
        </Badge>
      );
    }

    // If employee is Away or has 0 active seconds and 0 keystrokes today
    if (
      emp.productivityEfficiency === 'No Activity' ||
      emp.productivityEfficiency === 'No Logs Today' ||
      emp.productivityEfficiency === 'No Logs Recorded' ||
      ((!emp.activeSeconds || emp.activeSeconds === 0) && (!emp.keystrokesToday || emp.keystrokesToday === 0)) ||
      dayScore(emp) === 0
    ) {
      return (
        <Badge className="bg-muted text-muted-foreground border border-border dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700 font-medium text-[11px] px-2 py-0.5 shadow-sm">
          ⏸️ No Logs Today
        </Badge>
      );
    }

    const label = dayEfficiencyLabel(dayScore(emp), emp?.dayProductivity?.zone || emp?.zone);
    if (label === 'High Efficiency') {
      return (
        <Badge className="bg-emerald-600 text-white font-bold text-[11px] px-2 py-0.5 shadow-sm border border-emerald-400/30">
          ⚡ High Efficiency
        </Badge>
      );
    } else if (label === 'Moderate Efficiency') {
      return (
        <Badge className="bg-amber-600 text-white font-bold text-[11px] px-2 py-0.5 shadow-sm border border-amber-400/30">
          ⚖️ Moderate Efficiency
        </Badge>
      );
    }
    return (
      <Badge className="bg-rose-600 text-white font-bold text-[11px] px-2 py-0.5 shadow-sm border border-rose-400/30">
        🔻 Low Efficiency
      </Badge>
    );
  };

  if (loading && employees.length === 0) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Card key={i} className="animate-pulse h-24 bg-muted/40 dark:bg-zinc-900/40 border-border dark:border-zinc-800" />
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {[...Array(6)].map((_, i) => (
            <Card key={i} className="animate-pulse h-64 bg-muted/40 dark:bg-zinc-900/40 border-border dark:border-zinc-800" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Aggregated Summary Banner (No text selection artifacts) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 select-none">
        <Card className="border-l-4 border-l-emerald-500 bg-card dark:bg-zinc-950/90 border-border dark:border-zinc-800 shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Total Team</p>
              <h3 className="text-2xl font-extrabold text-foreground mt-1">{summary.totalEmployees ?? employees.length}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">Monitored Accounts</p>
            </div>
            <div className="h-12 w-12 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shadow-inner">
              <Users className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-blue-500 bg-card dark:bg-zinc-950/90 border-border dark:border-zinc-800 shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Currently Active</p>
              <h3 className="text-2xl font-extrabold text-blue-600 dark:text-blue-400 mt-1">{summary.activeCount || 0}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">Real-time Working</p>
            </div>
            <div className="h-12 w-12 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-600 dark:text-blue-400 shadow-inner">
              <Activity className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-amber-500 bg-card dark:bg-zinc-950/90 border-border dark:border-zinc-800 shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Idle / Away</p>
              <h3 className="text-2xl font-extrabold text-amber-600 dark:text-amber-400 mt-1">
                {(summary.idleCount || 0) + (summary.awayCount || 0)}
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">Inactive or On Break</p>
            </div>
            <div className="h-12 w-12 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-600 dark:text-amber-400 shadow-inner">
              <Clock3 className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-purple-500 bg-card dark:bg-zinc-950/90 border-border dark:border-zinc-800 shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Team Avg Score</p>
              <h3 className={`text-2xl font-extrabold mt-1 ${teamDayStyle.text}`}>{teamDayScore}%</h3>
              <div className="flex items-center gap-1.5 mt-0.5 text-xs text-muted-foreground">
                <span className={`h-2 w-2 rounded-full ${teamDayStyle.dot}`} />
                <span>{teamDayStyle.label}</span>
              </div>
            </div>
            <div className="h-12 w-12 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-600 dark:text-purple-400 shadow-inner">
              <TrendingUp className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Grid, Skeleton, or Empty State */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {[...Array(6)].map((_, i) => (
            <Card key={i} className="border-border dark:border-zinc-800 bg-card dark:bg-zinc-950/80 animate-pulse overflow-hidden">
              <div className="h-1.5 w-full bg-muted dark:bg-zinc-800" />
              <CardHeader className="pb-3 pt-4 px-5 border-b border-border/70 dark:border-zinc-900">
                <div className="flex items-center gap-3">
                  <div className="h-11 w-11 rounded-full bg-muted dark:bg-zinc-800/80 flex-shrink-0" />
                  <div className="space-y-2 flex-1">
                    <div className="h-4 bg-muted dark:bg-zinc-800/80 rounded w-3/4" />
                    <div className="h-3 bg-muted/60 dark:bg-zinc-800/50 rounded w-1/2" />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 px-5 pt-4 pb-4">
                <div className="h-14 bg-muted/60 dark:bg-zinc-900/60 rounded-xl" />
                <div className="grid grid-cols-2 gap-2">
                  <div className="h-12 bg-muted/40 dark:bg-zinc-900/40 rounded-lg" />
                  <div className="h-12 bg-muted/40 dark:bg-zinc-900/40 rounded-lg" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : employees.length === 0 ? (
        <Card className="p-12 text-center border-dashed bg-card dark:bg-zinc-950/80 border-border dark:border-zinc-800">
          <CardContent className="flex flex-col items-center justify-center space-y-3">
            <Users className="h-12 w-12 text-muted-foreground/60" />
            <h3 className="font-bold text-lg text-foreground">No employees found</h3>
            <p className="text-sm text-muted-foreground max-w-sm">
              No matching employees found for the selected tab or search query.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {renderedEmployees.map((emp) => (
            <Card
              key={emp._id}
              style={{ contentVisibility: 'auto', containIntrinsicSize: '0 380px' }}
              className="group hover:shadow-xl transition-[border-color,box-shadow] duration-200 border-border dark:border-zinc-800 hover:border-emerald-500/60 relative overflow-hidden bg-card dark:bg-zinc-950/90 flex flex-col justify-between shadow-sm"
            >
              {/* Top Accent Line */}
              <div
                className={`h-1.5 w-full ${
                  emp.currentStatus === 'Active'
                    ? 'bg-emerald-500'
                    : emp.currentStatus === 'Idle'
                    ? 'bg-amber-500'
                    : emp.currentStatus === 'Exited'
                    ? 'bg-rose-500'
                    : 'bg-zinc-400 dark:bg-zinc-600'
                }`}
              />

              <div>
                {/* Header: Employee Name & Status (No clipping) */}
                <CardHeader className="pb-3 pt-4 px-5 border-b border-border/70 dark:border-zinc-900">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="h-11 w-11 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center font-extrabold text-emerald-600 dark:text-emerald-400 text-lg shadow-inner flex-shrink-0">
                        {emp.name ? emp.name.charAt(0).toUpperCase() : 'E'}
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="font-extrabold text-base leading-tight text-foreground group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors truncate">
                          {emp.name}
                        </h4>
                        <p className="text-xs text-muted-foreground truncate mt-0.5">{emp.email}</p>
                        <Badge variant="secondary" className="text-[10px] mt-1 font-semibold px-2 py-0.5 bg-muted text-muted-foreground border border-border dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-800">
                          {emp.department || 'General'}
                        </Badge>
                      </div>
                    </div>
                    {getStatusBadge(emp.currentStatus)}
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 px-5 pt-4 pb-4 text-sm">
                  {/* Daily Progress Bar — canonical server day score */}
                  <div className="space-y-2 bg-muted/50 dark:bg-zinc-900/60 p-3 rounded-xl border border-border/80 dark:border-zinc-800">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-foreground/80 dark:text-zinc-300 flex items-center gap-1.5">
                        <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        Daily Progress
                      </span>
                      <span className={`font-extrabold text-sm flex items-center gap-1.5 ${workProgressStyle(emp).text}`}>
                        {workProgress(emp)}%
                        <span className={`h-2 w-2 rounded-full ${workProgressStyle(emp).dot}`} />
                        <span className="font-semibold text-[10px]">{workProgressStyle(emp).label}</span>
                      </span>
                    </div>
                    <Progress value={workProgress(emp)} className={`h-2 bg-muted dark:bg-zinc-800 ${workProgressStyle(emp).bar}`} />
                    <div className="flex items-center justify-between pt-1">
                      {getEfficiencyBadge(emp)}
                      <span className="text-[11px] text-muted-foreground font-medium">
                        Keystrokes: {emp.keystrokesToday ? emp.keystrokesToday.toLocaleString() : 0}
                      </span>
                    </div>
                  </div>

                  {/* Telemetry Metrics Grid */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="bg-muted/40 dark:bg-zinc-900/50 p-2.5 rounded-xl border border-border/70 dark:border-zinc-800/80">
                      <p className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                        <Clock className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                        Active Hours
                      </p>
                      <p className="font-extrabold text-sm mt-0.5 text-foreground">{emp.activeHours || '0h 0m'}</p>
                    </div>

                    <div className="bg-muted/40 dark:bg-zinc-900/50 p-2.5 rounded-xl border border-border/70 dark:border-zinc-800/80">
                      <p className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                        <Clock3 className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                        Idle Time
                      </p>
                      <p className="font-extrabold text-sm mt-0.5 text-foreground">{emp.idleTime || '0m'}</p>
                    </div>

                    <div className="bg-muted/40 dark:bg-zinc-900/50 p-2.5 rounded-xl border border-border/70 dark:border-zinc-800/80">
                      <p className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                        <Keyboard className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                        Keystrokes Today
                      </p>
                      <p className="font-extrabold text-sm mt-0.5 text-foreground">
                        {emp.keystrokesToday ? emp.keystrokesToday.toLocaleString() : 0}
                      </p>
                    </div>

                    <div className="bg-muted/40 dark:bg-zinc-900/50 p-2.5 rounded-xl border border-border/70 dark:border-zinc-800/80">
                      <p className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                        <Mouse className="h-3 w-3 text-purple-600 dark:text-purple-400" />
                        Mouse Activity
                      </p>
                      <p className="font-extrabold text-sm mt-0.5 text-foreground">{emp.mouseActivity || 0}%</p>
                    </div>
                  </div>

                  {/* Current Activity Card */}
                  <div className="bg-muted/60 dark:bg-zinc-900/80 p-3 rounded-xl border border-border/80 dark:border-zinc-800">
                    <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                      <Monitor className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Current Activity
                    </p>
                    <p className="font-bold text-sm text-foreground truncate mt-1">
                      {emp.currentActivity?.appName || (emp.stillExist === 1 ? 'Active Workspace' : 'System Exited')}
                    </p>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {displayWindowTitle(emp.currentActivity?.appName, emp.currentActivity?.windowTitle)}
                    </p>
                  </div>
                </CardContent>
              </div>

              {/* Card Footer Action Button */}
              <div className="px-5 py-3.5 bg-muted/40 dark:bg-zinc-900/60 border-t border-border/70 dark:border-zinc-900">
                <Button
                  onClick={() => onSelectEmployee(emp)}
                  className="w-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 h-11 rounded-xl shadow-lg shadow-emerald-950/40 border border-emerald-400 transition-all duration-200 cursor-pointer"
                >
                  <Eye className="h-4 w-4 stroke-[2.5]" />
                  View Detailed Activity
                  <ArrowUpRight className="h-4 w-4 stroke-[2.5]" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
});

export { TeamOverviewGrid };
