import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Clock, Calendar, RefreshCw, Search, Users, Timer, ShieldCheck } from 'lucide-react';
import { format } from 'date-fns';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/context/auth-context';
import { isFloorManagerOrAbove } from '@/lib/roles';
import { sortBySurname } from '@/utils/nameSorting';

const getPresetDates = (preset) => {
  const today = new Date();
  if (preset === 'lastMonth') {
    const start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const end = new Date(today.getFullYear(), today.getMonth(), 0);
    return { from: format(start, 'yyyy-MM-dd'), to: format(end, 'yyyy-MM-dd') };
  }
  if (preset === 'thisMonth') {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    return { from: format(start, 'yyyy-MM-dd'), to: format(today, 'yyyy-MM-dd') };
  }
  if (preset === 'last15') {
    const start = new Date(today);
    start.setDate(today.getDate() - 14);
    return { from: format(start, 'yyyy-MM-dd'), to: format(today, 'yyyy-MM-dd') };
  }
  const start = new Date(today);
  start.setDate(today.getDate() - 29);
  return { from: format(start, 'yyyy-MM-dd'), to: format(today, 'yyyy-MM-dd') };
};

const HoursManagement = ({
  selectedUserId,
  sharedFromDate,
  sharedToDate,
  onDateRangeChange,
  sharedHoursState,
  onFetchHours,
}) => {
  const { user } = useAuth();
  const canManageSalary = isFloorManagerOrAbove(user);

  const [localFromDate, setLocalFromDate] = useState(() => sharedFromDate || getPresetDates('lastMonth').from);
  const [localToDate, setLocalToDate] = useState(() => sharedToDate || getPresetDates('lastMonth').to);
  const [localUsersHours, setLocalUsersHours] = useState([]);
  const [localLoading, setLocalLoading] = useState(false);

  const [statusTab, setStatusTab] = useState('active');
  const [searchQuery, setSearchQuery] = useState('');
  const { toast } = useToast();

  // Keep local inputs synced with shared range when parent updates
  useEffect(() => {
    if (sharedFromDate) setLocalFromDate(sharedFromDate);
  }, [sharedFromDate]);

  useEffect(() => {
    if (sharedToDate) setLocalToDate(sharedToDate);
  }, [sharedToDate]);

  const useShared = Boolean(sharedHoursState && onFetchHours);
  const allUsersHours = useShared ? sharedHoursState.users : localUsersHours;
  const loading = useShared ? sharedHoursState.loading : localLoading;
  const refreshing = useShared ? sharedHoursState.refreshing : false;
  const idlePending = useShared ? Boolean(sharedHoursState.idlePending) : false;

  // Standalone fallback if rendered outside NewSalaryManagement
  const fetchStandaloneHours = async (from = localFromDate, to = localToDate, force = false) => {
    if (!from || !to || !canManageSalary) return;
    setLocalLoading(true);
    try {
      const response = await api.get('/new-salary/hours/all', {
        params: { fromDate: from, toDate: to, ...(force ? { refresh: 'true' } : {}) },
      });
      if (response.success) {
        const users = sortBySurname(response.data?.users || []);
        setLocalUsersHours(users);
      } else {
        throw new Error(response.error || 'Failed to fetch users hours');
      }
    } catch (error) {
      toast({
        title: 'Error',
        description: error.response?.data?.error || error.message || 'Failed to fetch users hours data',
        variant: 'destructive',
      });
      setLocalUsersHours([]);
    } finally {
      setLocalLoading(false);
    }
  };

  useEffect(() => {
    if (!useShared && localFromDate && localToDate && canManageSalary) {
      fetchStandaloneHours(localFromDate, localToDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useShared, canManageSalary]);

  const handleApplyFilter = async (force = false, overrideFrom, overrideTo) => {
    const nextFrom = overrideFrom ?? localFromDate;
    const nextTo = overrideTo ?? localToDate;
    if (!nextFrom || !nextTo || !canManageSalary) return;

    if (nextFrom > nextTo) {
      toast({
        title: 'Invalid Date Range',
        description: 'From Date must be on or before To Date.',
        variant: 'destructive',
      });
      return;
    }

    if (onDateRangeChange && (nextFrom !== sharedFromDate || nextTo !== sharedToDate)) {
      onDateRangeChange(nextFrom, nextTo);
    }

    try {
      if (useShared) {
        await onFetchHours(nextFrom, nextTo, { force });
      } else {
        await fetchStandaloneHours(nextFrom, nextTo, force);
      }
    } catch (error) {
      toast({
        title: 'Error',
        description: error?.response?.data?.error || error?.message || 'Failed to fetch users hours data',
        variant: 'destructive',
      });
    }
  };

  const applyPreset = (preset) => {
    const { from, to } = getPresetDates(preset);
    setLocalFromDate(from);
    setLocalToDate(to);
    handleApplyFilter(false, from, to);
  };

  // Scope every count, total and row to the page-wide employee selector
  const employeeScopedHours = useMemo(
    () =>
      selectedUserId
        ? allUsersHours.filter((u) => String(u.userId) === String(selectedUserId))
        : allUsersHours,
    [allUsersHours, selectedUserId]
  );

  const activeCount = useMemo(
    () => employeeScopedHours.filter((u) => u.stillExist === undefined || u.stillExist === 1).length,
    [employeeScopedHours]
  );
  const exitedCount = useMemo(
    () => employeeScopedHours.filter((u) => u.stillExist === 0).length,
    [employeeScopedHours]
  );

  const filteredUsersHours = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employeeScopedHours.filter((u) => {
      if (statusTab === 'active' && !(u.stillExist === undefined || u.stillExist === 1)) return false;
      if (statusTab === 'exited' && u.stillExist !== 0) return false;
      if (!q) return true;
      return (
        u.name?.toLowerCase().includes(q) ||
        u.department?.toLowerCase().includes(q) ||
        String(u.employeeId || '').toLowerCase().includes(q)
      );
    });
  }, [employeeScopedHours, statusTab, searchQuery]);

  const kpis = useMemo(() => {
    let grossHours = 0;
    let payableHours = 0;
    let idleDeduction = 0;
    let totalDays = 0;
    let usersWithHours = 0;

    for (const u of filteredUsersHours) {
      const cum = Number(u.cumulativeHours) || 0;
      const act = Number(u.actualHours) || 0;
      const ded = Number(u.idleDeductionHours) || 0;
      const days = Number(u.totalDays) || 0;
      grossHours += cum;
      payableHours += act;
      idleDeduction += ded;
      totalDays += days;
      if (cum > 0) usersWithHours += 1;
    }

    const avgHours = usersWithHours > 0 ? payableHours / usersWithHours : 0;
    return { grossHours, payableHours, idleDeduction, totalDays, usersWithHours, avgHours };
  }, [filteredUsersHours]);

  const activePreset = useMemo(() => {
    for (const key of ['lastMonth', 'thisMonth', 'last15', 'last30']) {
      const p = getPresetDates(key);
      if (p.from === localFromDate && p.to === localToDate) return key;
    }
    return null;
  }, [localFromDate, localToDate]);

  return (
    <Card className="neo-card border-border/60">
      <CardHeader className="flex flex-col gap-4 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2.5 text-xl">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Clock className="h-4 w-4" />
            </span>
            Hours Management
          </CardTitle>
          <CardDescription className="mt-1">
            Date-wise worked hours, 1h daily idle grace deduction, and payable totals
          </CardDescription>
        </div>

        {/* High-Contrast Status Filter Pills */}
        <Tabs value={statusTab} onValueChange={setStatusTab}>
          <TabsList className="p-1 border border-border/60 bg-muted/50 rounded-xl text-xs">
            <TabsTrigger
              value="active"
              className="px-3 py-1.5 text-xs rounded-lg data-[state=active]:bg-emerald-500 data-[state=active]:text-zinc-950 font-semibold transition-colors"
            >
              Active ({activeCount})
            </TabsTrigger>
            <TabsTrigger
              value="exited"
              className="px-3 py-1.5 text-xs rounded-lg data-[state=active]:bg-rose-500 data-[state=active]:text-white font-semibold transition-colors"
            >
              Exited ({exitedCount})
            </TabsTrigger>
            <TabsTrigger
              value="all"
              className="px-3 py-1.5 text-xs rounded-lg data-[state=active]:bg-sky-500 data-[state=active]:text-zinc-950 font-semibold transition-colors"
            >
              All ({employeeScopedHours.length})
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Quick Date Presets + Date Picker + Search Toolbar */}
        <div className="rounded-xl border border-border/60 bg-muted/25 p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Quick Range
            </span>
            <div className="flex flex-wrap gap-1.5">
              {[
                { key: 'lastMonth', label: 'Last Month' },
                { key: 'thisMonth', label: 'This Month' },
                { key: 'last15', label: 'Last 15 Days' },
                { key: 'last30', label: 'Last 30 Days' },
              ].map((p) => (
                <Button
                  key={p.key}
                  type="button"
                  size="sm"
                  variant={activePreset === p.key ? 'default' : 'outline'}
                  onClick={() => applyPreset(p.key)}
                  disabled={loading || !canManageSalary}
                  className={
                    activePreset === p.key
                      ? 'h-7 px-3 text-xs bg-emerald-500 text-zinc-950 hover:bg-emerald-400 font-semibold'
                      : 'h-7 px-3 text-xs border-border/60 hover:border-emerald-500/40 hover:text-emerald-500'
                  }
                >
                  {p.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
            <div className="lg:col-span-3 space-y-1.5">
              <Label htmlFor="fromDate" className="text-xs text-muted-foreground">
                From Date
              </Label>
              <Input
                id="fromDate"
                type="date"
                value={localFromDate}
                onChange={(e) => setLocalFromDate(e.target.value)}
                className="h-10 rounded-lg bg-background/80 border-border/70 dark:[color-scheme:dark]"
              />
            </div>

            <div className="lg:col-span-3 space-y-1.5">
              <Label htmlFor="toDate" className="text-xs text-muted-foreground">
                To Date
              </Label>
              <Input
                id="toDate"
                type="date"
                value={localToDate}
                onChange={(e) => setLocalToDate(e.target.value)}
                className="h-10 rounded-lg bg-background/80 border-border/70 dark:[color-scheme:dark]"
              />
            </div>

            <div className="lg:col-span-4 space-y-1.5">
              <Label htmlFor="hoursSearch" className="text-xs text-muted-foreground">
                Filter Employees
              </Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="hoursSearch"
                  type="text"
                  placeholder="Name, ID, or department..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-10 pl-9 rounded-lg bg-background/80 border-border/70"
                />
              </div>
            </div>

            <div className="lg:col-span-2 flex gap-2">
              <Button
                type="button"
                onClick={() => handleApplyFilter(false)}
                disabled={loading || !localFromDate || !localToDate || !canManageSalary}
                className="flex-1 h-10 rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 font-semibold shadow-sm"
              >
                <Calendar className="h-4 w-4 mr-1.5" />
                Apply
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => handleApplyFilter(true)}
                disabled={loading || refreshing || !localFromDate || !localToDate || !canManageSalary}
                title="Force refresh from server"
                className="h-10 w-10 shrink-0 rounded-lg border-border/70"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing || loading ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>
        </div>

        {/* 4-Card KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Gross Worked Hours</span>
              <Clock className="h-4 w-4 text-muted-foreground/70" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-foreground">
              {kpis.grossHours.toFixed(2)} <span className="text-sm font-medium text-muted-foreground">hrs</span>
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {kpis.totalDays} total logged workdays
            </p>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <span>Payable Hours (Net)</span>
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-emerald-600 dark:text-emerald-400">
              {kpis.payableHours.toFixed(2)} <span className="text-sm font-medium">hrs</span>
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              1h idle free/day{kpis.idleDeduction > 0 ? ` · −${kpis.idleDeduction.toFixed(2)}h deducted` : ''}
              {idlePending && (
                <span className="ml-1.5 text-amber-600 dark:text-amber-400">(syncing idle…)</span>
              )}
            </p>
          </div>

          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Staff in View</span>
              <Users className="h-4 w-4 text-muted-foreground/70" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-foreground">
              {filteredUsersHours.length}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {kpis.usersWithHours} with recorded attendance
            </p>
          </div>

          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Avg Payable / Active Staff</span>
              <Timer className="h-4 w-4 text-muted-foreground/70" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-foreground">
              {kpis.avgHours.toFixed(2)} <span className="text-sm font-medium text-muted-foreground">hrs</span>
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Across employees with &gt; 0 hrs
            </p>
          </div>
        </div>

        {/* Table / Access / Skeleton States */}
        {!canManageSalary ? (
          <div className="rounded-xl border border-border/60 bg-muted/20 text-center py-12 text-muted-foreground">
            <p className="text-base font-semibold text-foreground">Access Restricted</p>
            <p className="text-sm mt-1">Only Floor Managers, Managers, Admins, and Super Admins can view hours management.</p>
          </div>
        ) : loading ? (
          <div className="rounded-xl border border-border/60 overflow-hidden">
            <div className="bg-muted/40 px-4 py-3 text-xs font-medium text-muted-foreground flex items-center justify-between">
              <span>Loading attendance &amp; telemetry hours...</span>
              <span className="inline-flex items-center gap-1.5 text-emerald-500">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Fetching
              </span>
            </div>
            <div className="divide-y divide-border/40">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div key={idx} className="grid grid-cols-6 gap-4 px-4 py-3.5 animate-pulse">
                  <div className="h-4 w-32 rounded bg-muted/70" />
                  <div className="h-4 w-24 rounded bg-muted/50" />
                  <div className="h-4 w-16 rounded bg-muted/50" />
                  <div className="h-4 w-10 rounded bg-muted/50 ml-auto" />
                  <div className="h-4 w-16 rounded bg-muted/60 ml-auto" />
                  <div className="h-4 w-16 rounded bg-emerald-500/20 ml-auto" />
                </div>
              ))}
            </div>
          </div>
        ) : filteredUsersHours.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/15 text-center py-12 text-muted-foreground">
            <Clock className="h-10 w-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm font-medium text-foreground">No matching employee hours found</p>
            <p className="text-xs mt-1">Try adjusting the date range, status tab, or search filter.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-border/60 overflow-hidden bg-background/40">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40 border-border/60">
                  <TableHead className="text-xs uppercase tracking-wider">
                    <div className="flex items-center gap-1.5">
                      <span>Employee Name</span>
                      <Badge variant="outline" className="text-[10px] font-normal py-0 px-1.5 text-muted-foreground border-border/60">
                        Surname A–Z
                      </Badge>
                    </div>
                  </TableHead>
                  <TableHead className="text-xs uppercase tracking-wider">Department</TableHead>
                  <TableHead className="text-xs uppercase tracking-wider">Employee ID</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">Days</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">Cumulative Hours</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">
                    Actual Working Hours
                    <span className="block text-[10px] font-normal normal-case tracking-normal text-muted-foreground">
                      1h idle free · excess deducted
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsersHours.map((u, index) => (
                  <TableRow
                    key={u.userId || index}
                    className="border-border/50 hover:bg-emerald-500/[0.04] transition-colors"
                  >
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-foreground">{u.name}</span>
                        {u.stillExist === 0 && (
                          <Badge
                            variant="outline"
                            className="text-[10px] px-1.5 py-0 bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                          >
                            Exited
                          </Badge>
                        )}
                        {u.confirmedForRange && (
                          <Badge
                            variant="outline"
                            className="text-[10px] px-1.5 py-0 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                          >
                            Confirmed
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="border-border/60 bg-muted/40 font-normal">
                        {u.department}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">
                      {u.employeeId || 'N/A'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-foreground">
                      {u.totalDays}
                    </TableCell>
                    <TableCell className="text-right tabular-nums font-semibold text-foreground">
                      {(Number(u.cumulativeHours) || 0).toFixed(2)} hrs
                    </TableCell>
                    <TableCell className="text-right tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                      {(Number(u.actualHours) || 0).toFixed(2)} hrs
                      {(u.idleDeductionHours || 0) > 0 && (
                        <div className="text-[11px] font-normal text-rose-600 dark:text-rose-400">
                          −{u.idleDeductionHours.toFixed(2)}h idle
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default HoursManagement;
