import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { format } from 'date-fns';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DollarSign,
  Clock,
  AlertTriangle,
  CheckCircle,
  History,
  Users,
  X,
  Building2,
  Sparkles,
} from 'lucide-react';
import HoursManagement from '@/components/salary/HoursManagement';
const SalaryCalculation = lazy(() => import('@/components/salary/SalaryCalculation'));
const SpamUsers = lazy(() => import('@/components/salary/SpamUsers'));
const ConfirmedSalary = lazy(() => import('@/components/salary/ConfirmedSalary'));
const SalaryHistory = lazy(() => import('@/components/salary/SalaryHistory'));
import { api } from '@/lib/api';
import { useAuth } from '@/context/auth-context';
import { useBranch } from '@/context/branch-context';
import { isFloorManagerOrAbove } from '@/lib/roles';
import { sortBySurname } from '@/utils/nameSorting';

const ALL_EMPLOYEES = 'all';
const HOURS_CACHE_TTL_MS = 60 * 1000;
const SESSION_CACHE_PREFIX = 'infiverse_salary_hours_v1:';

function getDefaultDateRange() {
  const today = new Date();
  const firstOfLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const lastOfLastMonth = new Date(today.getFullYear(), today.getMonth(), 0);
  return {
    fromDate: format(firstOfLastMonth, 'yyyy-MM-dd'),
    toDate: format(lastOfLastMonth, 'yyyy-MM-dd'),
  };
}

const TAB_ITEMS = [
  { value: 'hours', label: 'Hours', icon: Clock },
  { value: 'calculation', label: 'Calculation', icon: DollarSign },
  { value: 'confirm', label: 'Confirmed', icon: CheckCircle },
  { value: 'history', label: 'History', icon: History },
  { value: 'spam', label: 'Spam', icon: AlertTriangle },
];

const NewSalaryManagement = () => {
  const { userId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { selectedBranch, currentBranch } = useBranch();
  const canManageSalary = isFloorManagerOrAbove(user);

  const [activeTab, setActiveTab] = useState('hours');
  const [visitedTabs, setVisitedTabs] = useState(() => new Set(['hours']));

  // Shared default range across Hours and Calculation so switching tabs
  // immediately reuses the already-fetched payroll dataset.
  const defaultRange = useMemo(() => getDefaultDateRange(), []);
  const [sharedFromDate, setSharedFromDate] = useState(defaultRange.fromDate);
  const [sharedToDate, setSharedToDate] = useState(defaultRange.toDate);

  // Shared hours cache + active state
  const hoursCacheRef = useRef(new Map());
  const inFlightRequestsRef = useRef(new Map());
  const idlePollTimerRef = useRef(null);
  const fetchSeqRef = useRef(0);
  const [hoursState, setHoursState] = useState(() => {
    try {
      const key = `${SESSION_CACHE_PREFIX}${selectedBranch}|${defaultRange.fromDate}|${defaultRange.toDate}`;
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.users)) {
          return {
            users: parsed.users,
            loading: false,
            refreshing: true,
            idlePending: false,
            error: null,
            fromDate: defaultRange.fromDate,
            toDate: defaultRange.toDate,
            lastUpdated: parsed.ts || null,
          };
        }
      }
    } catch {
      // ignore storage errors
    }
    return {
      users: [],
      loading: false,
      refreshing: false,
      idlePending: false,
      error: null,
      fromDate: defaultRange.fromDate,
      toDate: defaultRange.toDate,
      lastUpdated: null,
    };
  });

  // Refresh signals for lazy-cached tabs after mutations
  const [confirmedRefreshToken, setConfirmedRefreshToken] = useState(0);
  const [historyRefreshToken, setHistoryRefreshToken] = useState(0);

  // Unified employee selector list
  const [employees, setEmployees] = useState([]);

  useEffect(() => {
    if (canManageSalary) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await api.users.getUsers();
        const list = Array.isArray(response) ? response : (response?.users || response?.data || []);
        if (!cancelled) setEmployees(sortBySurname(list));
      } catch (error) {
        console.error('Error loading employees for salary selector:', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canManageSalary]);

  // Seed selector options directly from /hours/all when available, avoiding a
  // duplicate /users round-trip on initial load.
  useEffect(() => {
    if (hoursState.users.length > 0) {
      setEmployees(
        hoursState.users.map((u) => ({
          _id: u.userId,
          name: u.name,
          employeeId: u.employeeId,
          stillExist: u.stillExist,
        }))
      );
    }
  }, [hoursState.users]);

  const fetchSharedHours = useCallback(
    async (fromDate, toDate, { force = false, signal, pollAttempt = 0 } = {}) => {
      if (!fromDate || !toDate || !canManageSalary) return [];
      if (idlePollTimerRef.current) {
        clearTimeout(idlePollTimerRef.current);
        idlePollTimerRef.current = null;
      }

      const cacheKey = `${selectedBranch}|${fromDate}|${toDate}`;
      const cached = hoursCacheRef.current.get(cacheKey);
      const isFresh = cached && Date.now() - cached.ts < HOURS_CACHE_TTL_MS;

      if (!force && pollAttempt === 0 && isFresh) {
        setHoursState({
          users: cached.users,
          loading: false,
          refreshing: false,
          idlePending: false,
          error: null,
          fromDate,
          toDate,
          lastUpdated: cached.ts,
        });
        return cached.users;
      }

      const reqSeq = pollAttempt === 0 ? ++fetchSeqRef.current : fetchSeqRef.current;

      if (pollAttempt === 0) {
        if (cached) {
          setHoursState((prev) => ({
            ...prev,
            users: cached.users,
            loading: false,
            refreshing: true,
            error: null,
            fromDate,
            toDate,
          }));
        } else {
          setHoursState((prev) => ({
            ...prev,
            loading: prev.users.length === 0 || prev.fromDate !== fromDate || prev.toDate !== toDate,
            refreshing: prev.users.length > 0 && prev.fromDate === fromDate && prev.toDate === toDate,
            error: null,
            fromDate,
            toDate,
          }));
        }
      }

      // Deduplicate concurrent requests for the exact same branch & date range
      if (!force && pollAttempt === 0 && inFlightRequestsRef.current.has(cacheKey)) {
        return inFlightRequestsRef.current.get(cacheKey);
      }

      const requestPromise = (async () => {
        try {
          const response = await api.get('/new-salary/hours/all', {
            params: {
              fromDate,
              toDate,
              ...(force ? { refresh: 'true' } : {}),
            },
            signal,
          });

          if (!response?.success) {
            throw new Error(response?.error || 'Failed to fetch users hours');
          }

          const users = sortBySurname(response.data?.users || []);
          const idlePending = response.data?.idlePending === true;
          const ts = Date.now();

          if (!idlePending) {
            hoursCacheRef.current.set(cacheKey, { users, ts });
            try {
              sessionStorage.setItem(
                `${SESSION_CACHE_PREFIX}${cacheKey}`,
                JSON.stringify({ users, ts })
              );
            } catch {
              // ignore quota errors
            }
          } else if (pollAttempt < 4) {
            idlePollTimerRef.current = setTimeout(() => {
              if (reqSeq === fetchSeqRef.current) {
                fetchSharedHours(fromDate, toDate, { pollAttempt: pollAttempt + 1 }).catch(() => {});
              }
            }, 4000);
          }

          setHoursState({
            users,
            loading: false,
            refreshing: false,
            idlePending,
            error: null,
            fromDate,
            toDate,
            lastUpdated: ts,
          });
          return users;
        } catch (error) {
          if (error?.name === 'AbortError') return [];
          if (pollAttempt > 0) return [];
          const message = error.response?.data?.error || error.message || 'Failed to fetch users hours data';
          setHoursState((prev) => ({
            ...prev,
            loading: false,
            refreshing: false,
            error: message,
          }));
          throw error;
        } finally {
          inFlightRequestsRef.current.delete(cacheKey);
        }
      })();

      if (pollAttempt === 0) {
        inFlightRequestsRef.current.set(cacheKey, requestPromise);
      }
      return requestPromise;
    },
    [canManageSalary, selectedBranch]
  );

  // Initial load + branch change refresh
  useEffect(() => {
    if (!canManageSalary) return;
    const controller = new AbortController();
    fetchSharedHours(sharedFromDate, sharedToDate, { signal: controller.signal }).catch(() => {});
    return () => {
      controller.abort();
      if (idlePollTimerRef.current) {
        clearTimeout(idlePollTimerRef.current);
        idlePollTimerRef.current = null;
      }
    };
  }, [canManageSalary, selectedBranch, fetchSharedHours, sharedFromDate, sharedToDate]);

  // Warm up secondary tab chunks during idle time so switching tabs is instant
  useEffect(() => {
    const prefetch = () => {
      import('@/components/salary/SalaryCalculation');
      import('@/components/salary/ConfirmedSalary');
      import('@/components/salary/SalaryHistory');
      import('@/components/salary/SpamUsers');
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetch, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(prefetch, 1200);
    return () => clearTimeout(timer);
  }, []);

  const invalidateAllCaches = useCallback(() => {
    hoursCacheRef.current.clear();
    try {
      Object.keys(sessionStorage).forEach((key) => {
        if (key.startsWith(SESSION_CACHE_PREFIX)) sessionStorage.removeItem(key);
      });
    } catch {
      // ignore
    }
  }, []);

  const handleTabChange = useCallback((nextTab) => {
    setActiveTab(nextTab);
    setVisitedTabs((prev) => {
      if (prev.has(nextTab)) return prev;
      const next = new Set(prev);
      next.add(nextTab);
      return next;
    });
  }, []);

  const selectedUserId = userId || null;
  const selectedEmployee = selectedUserId
    ? employees.find((employee) => String(employee._id) === String(selectedUserId))
    : null;

  const handleEmployeeChange = (value) => {
    navigate(value === ALL_EMPLOYEES ? '/new-salary-management' : `/new-salary-management/${value}`);
  };

  // Lifted state for Salary Calculation - persists across tab changes
  const [salaryCalcState, setSalaryCalcState] = useState(() => ({
    startDate: new Date(`${defaultRange.fromDate}T00:00:00`),
    endDate: new Date(`${defaultRange.toDate}T00:00:00`),
    holidays: [],
    userRates: {},
    usersData: [],
  }));

  const goToConfirmTab = useCallback(() => {
    setConfirmedRefreshToken((t) => t + 1);
    handleTabChange('confirm');
  }, [handleTabChange]);

  const handleSalaryMutated = useCallback(() => {
    invalidateAllCaches();
    setConfirmedRefreshToken((t) => t + 1);
    setHistoryRefreshToken((t) => t + 1);
  }, [invalidateAllCaches]);

  const handleBucketCreated = useCallback(() => {
    invalidateAllCaches();
    setHistoryRefreshToken((t) => t + 1);
    fetchSharedHours(sharedFromDate, sharedToDate, { force: true }).catch(() => {});
  }, [invalidateAllCaches, fetchSharedHours, sharedFromDate, sharedToDate]);

  const handleSpamValidated = useCallback(() => {
    invalidateAllCaches();
    fetchSharedHours(sharedFromDate, sharedToDate, { force: true }).catch(() => {});
  }, [invalidateAllCaches, fetchSharedHours, sharedFromDate, sharedToDate]);

  const branchLabel = currentBranch?.name || selectedBranch || 'All Branches';

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 space-y-5">
      {/* Cohesive Hero Header */}
      <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-card/90 p-5 sm:p-6 shadow-sm">
        <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 text-zinc-950 shadow-[0_0_24px_-4px_hsl(160_84%_45%/0.55)]">
              <DollarSign className="h-6 w-6 stroke-[2.25]" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                  Salary Management
                </h1>
                <Badge
                  variant="outline"
                  className="gap-1.5 border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-medium"
                >
                  <Building2 className="h-3 w-3" />
                  {branchLabel}
                </Badge>
                {hoursState.refreshing && (
                  <Badge
                    variant="outline"
                    className="gap-1.5 border-border/60 bg-muted/50 text-muted-foreground text-xs font-normal animate-pulse"
                  >
                    <Sparkles className="h-3 w-3 text-emerald-500" />
                    Syncing latest...
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                Track worked &amp; payable hours, apply holiday rules, and confirm payroll with 1h daily idle grace.
              </p>
            </div>
          </div>

          {/* Page-wide Employee Filter */}
          <div className="w-full lg:w-[340px] shrink-0">
            <div className="flex items-center justify-between mb-1.5">
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Users className="h-3.5 w-3.5 text-emerald-500" />
                Employee Scope
              </label>
              {selectedUserId && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleEmployeeChange(ALL_EMPLOYEES)}
                  className="h-6 px-2 text-xs text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                >
                  <X className="h-3 w-3 mr-1" />
                  Show All
                </Button>
              )}
            </div>
            <Select value={selectedUserId || ALL_EMPLOYEES} onValueChange={handleEmployeeChange}>
              <SelectTrigger className="w-full h-10 rounded-xl bg-background/80 border-border/70 focus:ring-emerald-500/40">
                <SelectValue placeholder="Select employee" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_EMPLOYEES}>All Employees ({employees.length})</SelectItem>
                {employees.map((employee) => (
                  <SelectItem key={employee._id} value={String(employee._id)}>
                    {employee.name}
                    {employee.employeeId ? ` (${employee.employeeId})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {selectedEmployee
                ? `Scoped to ${selectedEmployee.name} across tabs.`
                : 'Showing every employee across Hours, Calculation and Confirmed.'}
            </p>
          </div>
        </div>
      </div>

      {/* Cohesive Segmented Navigation Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full space-y-5">
        <TabsList className="grid w-full grid-cols-2 sm:grid-cols-5 gap-1.5 rounded-xl border border-border/60 bg-card/70 p-1.5 h-auto">
          {TAB_ITEMS.map(({ value, label, icon: Icon }) => (
            <TabsTrigger
              key={value}
              value={value}
              className="flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs sm:text-sm font-medium text-muted-foreground transition-all hover:text-foreground data-[state=active]:bg-emerald-500 data-[state=active]:text-zinc-950 data-[state=active]:font-semibold data-[state=active]:shadow-[0_0_20px_-4px_hsl(160_84%_45%/0.5)] dark:data-[state=active]:bg-emerald-500 dark:data-[state=active]:text-zinc-950"
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Visited tabs remain mounted (hidden when inactive) so switching tabs is 0ms instant */}
        <TabsContent value="hours" forceMount className={activeTab === 'hours' ? 'mt-0' : 'hidden'}>
          <HoursManagement
            selectedUserId={selectedUserId}
            sharedFromDate={sharedFromDate}
            sharedToDate={sharedToDate}
            onDateRangeChange={(from, to) => {
              setSharedFromDate(from);
              setSharedToDate(to);
            }}
            sharedHoursState={hoursState}
            onFetchHours={fetchSharedHours}
          />
        </TabsContent>

        <TabsContent value="calculation" forceMount className={activeTab === 'calculation' ? 'mt-0' : 'hidden'}>
          {visitedTabs.has('calculation') && (
            <Suspense fallback={<div className="h-72 rounded-2xl border border-border/60 bg-card/70 animate-pulse" />}>
              <SalaryCalculation
                selectedUserId={selectedUserId}
                onConfirmSalary={goToConfirmTab}
                onSalaryMutated={handleSalaryMutated}
                persistedState={salaryCalcState}
                onStateChange={setSalaryCalcState}
                sharedHoursState={hoursState}
                onFetchHours={fetchSharedHours}
              />
            </Suspense>
          )}
        </TabsContent>

        <TabsContent value="confirm" forceMount className={activeTab === 'confirm' ? 'mt-0' : 'hidden'}>
          {visitedTabs.has('confirm') && (
            <Suspense fallback={<div className="h-72 rounded-2xl border border-border/60 bg-card/70 animate-pulse" />}>
              <ConfirmedSalary
                selectedUserId={selectedUserId}
                refreshTrigger={confirmedRefreshToken}
                onBucketCreated={handleBucketCreated}
                onRecordChanged={handleSalaryMutated}
              />
            </Suspense>
          )}
        </TabsContent>

        <TabsContent value="history" forceMount className={activeTab === 'history' ? 'mt-0' : 'hidden'}>
          {visitedTabs.has('history') && (
            <Suspense fallback={<div className="h-72 rounded-2xl border border-border/60 bg-card/70 animate-pulse" />}>
              <SalaryHistory
                selectedUserId={selectedUserId}
                refreshTrigger={historyRefreshToken}
              />
            </Suspense>
          )}
        </TabsContent>

        <TabsContent value="spam" forceMount className={activeTab === 'spam' ? 'mt-0' : 'hidden'}>
          {visitedTabs.has('spam') && (
            <Suspense fallback={<div className="h-72 rounded-2xl border border-border/60 bg-card/70 animate-pulse" />}>
              <SpamUsers
                selectedUserId={selectedUserId}
                onRecordsValidated={handleSpamValidated}
              />
            </Suspense>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default NewSalaryManagement;
