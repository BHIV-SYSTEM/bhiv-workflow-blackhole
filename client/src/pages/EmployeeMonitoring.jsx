import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  Monitor,
  Activity,
  AlertTriangle,
  Users,
  Eye,
  Clock,
  TrendingUp,
  Shield,
  Globe,
  Play,
  Square,
  Search,
  Filter,
  Download,
  Brain,
  Zap,
  LayoutDashboard,
  Calendar as CalendarIcon,
  RefreshCw,
  MapPin
} from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import axios from 'axios';
import { api, API_URL, getAuthToken } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { Toaster } from '@/components/ui/toaster';

// Import monitoring components — lazy-loaded per tab so the initial bundle
// does not carry all 15 panels (charts, reports, TRINETRA console …). Each
// chunk is fetched the first time its tab is opened.
const TeamOverviewGrid = React.lazy(() => import('@/components/monitoring/TeamOverviewGrid').then((m) => ({ default: m.TeamOverviewGrid })));
const EmployeeDetailModal = React.lazy(() => import('@/components/monitoring/EmployeeDetailModal').then((m) => ({ default: m.EmployeeDetailModal })));
const DailyMonitoringView = React.lazy(() => import('@/components/monitoring/DailyMonitoringView').then((m) => ({ default: m.DailyMonitoringView })));
const MonthlyMonitoringView = React.lazy(() => import('@/components/monitoring/MonthlyMonitoringView').then((m) => ({ default: m.MonthlyMonitoringView })));
const MonitoringDashboard = React.lazy(() => import('@/components/monitoring/MonitoringDashboard').then((m) => ({ default: m.MonitoringDashboard })));
const ActivityChart = React.lazy(() => import('@/components/monitoring/ActivityChart').then((m) => ({ default: m.ActivityChart })));
const AlertsPanel = React.lazy(() => import('@/components/monitoring/AlertsPanel').then((m) => ({ default: m.AlertsPanel })));
const ReportsGenerator = React.lazy(() => import('@/components/monitoring/ReportsGenerator').then((m) => ({ default: m.ReportsGenerator })));
const BulkMonitoringControls = React.lazy(() => import('@/components/monitoring/BulkMonitoringControls').then((m) => ({ default: m.BulkMonitoringControls })));
const AIInsightsPanel = React.lazy(() => import('@/components/monitoring/AIInsightsPanel').then((m) => ({ default: m.AIInsightsPanel })));
const WhitelistManager = React.lazy(() => import('@/components/monitoring/WhitelistManager').then((m) => ({ default: m.WhitelistManager })));
const ProductionDashboard = React.lazy(() => import('@/components/monitoring/ProductionDashboard').then((m) => ({ default: m.ProductionDashboard })));
const TrinetraConsole = React.lazy(() => import('@/components/monitoring/TrinetraConsole').then((m) => ({ default: m.TrinetraConsole })));
const MissedProgressReasonsPanel = React.lazy(() => import('@/components/monitoring/MissedProgressReasonsPanel').then((m) => ({ default: m.MissedProgressReasonsPanel })));
const LiveLocationPanel = React.lazy(() => import('@/components/attendance/LiveLocationPanel'));
import { getIstDateKey } from '@/lib/dayProductivity';

export function EmployeeMonitoring() {
  const { user } = useAuth();
  const { toast } = useToast();

  // Navigation & Filter States
  const [statusTab, setStatusTab] = useState('active'); // 'active' | 'exited' | 'all'
  const [viewMode, setViewMode] = useState('live'); // 'live' | 'daily' | 'monthly' | 'legacy' | 'screenshots' | ...
  const [searchQuery, setSearchQuery] = useState('');
  const [filterDepartment, setFilterDepartment] = useState('all');
  const [departments, setDepartments] = useState([]);

  // Live Summary State with cached counts/employees so the dropdown is never
  // blank while the first (slow) team-summary request is in flight or fails.
  const [teamSummaryData, setTeamSummaryData] = useState(() => {
    try {
      const cached = sessionStorage.getItem('niyantran_monitoring_counts');
      const cachedEmployees = sessionStorage.getItem('niyantran_monitoring_employees');
      const cachedDay = sessionStorage.getItem('niyantran_monitoring_day');
      let employees = cachedEmployees ? JSON.parse(cachedEmployees) : [];
      // A new IST day starts at zero. Keep the cached names for the dropdown,
      // but never show yesterday's relative progress as today's.
      if (cachedDay && cachedDay !== getIstDateKey() && Array.isArray(employees)) {
        employees = employees.map((emp) => ({ ...emp, dayProgress: 0 }));
      }
      if (cached) {
        const parsed = JSON.parse(cached);
        return {
          counts: parsed,
          summary: { totalEmployees: parsed.totalEmployees || 0, activeCount: parsed.activeCount || 0, idleCount: 0, awayCount: 0, avgTeamProductivity: 0 },
          employees: Array.isArray(employees) ? employees : []
        };
      }
      if (Array.isArray(employees) && employees.length > 0) {
        return {
          counts: {},
          summary: { totalEmployees: employees.length, activeCount: 0, idleCount: 0, awayCount: 0, avgTeamProductivity: 0 },
          employees
        };
      }
    } catch (e) {}
    return {
      summary: { totalEmployees: 0, activeCount: 0, idleCount: 0, awayCount: 0, avgTeamProductivity: 0 },
      employees: []
    };
  });
  const [loadingTeamSummary, setLoadingTeamSummary] = useState(true);
  const [summaryError, setSummaryError] = useState(null);
  const [reloadSummaryKey, setReloadSummaryKey] = useState(0);

  // Identity-only fallback list. The team-summary request computes a full day
  // score for every employee and can time out; this lightweight list keeps the
  // employee selector populated even when that happens.
  const [employeeList, setEmployeeList] = useState([]);

  // Debounce search so typing doesn't fire a team-summary request per keystroke
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const summaryControllerRef = useRef(null);
  const summaryInFlightRef = useRef(false);
  // sessionStorage mirror of the summary — written at most once a minute (and
  // always on user-driven loads) instead of on every 15 s background tick.
  // The cache only serves first paint after navigation; React state is the
  // live source of truth while the page stays open.
  const summaryCacheWriteRef = useRef({ at: 0, counts: null, employees: null, day: null });

  // Employee Selection for 1-Click Detail View Modal
  const [detailEmployee, setDetailEmployee] = useState(null);

  // Unified Selected Employee & Monitoring Control States
  const [selectedEmployeeFilter, setSelectedEmployeeFilter] = useState('all'); // 'all' | employeeId
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [monitoringStatus, setMonitoringStatus] = useState({});
  const [intelligentMode, setIntelligentMode] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);

  const selectUnifiedEmployee = (emp) => {
    if (!emp) {
      setSelectedEmployeeFilter('all');
      return;
    }
    const id = String(emp._id || emp.employeeId || '');
    setSelectedEmployee(emp);
    if (id) setSelectedEmployeeFilter(id);
  };

  // Stable handler so React.memo'd panels (TeamOverviewGrid,
  // DailyMonitoringView) can skip re-renders when only unrelated parent
  // state changed (the 15 s summary tick re-renders this page constantly).
  const handleSelectDetailEmployee = useCallback((emp) => setDetailEmployee(emp), []);

  useEffect(() => {
    fetchDepartments();
    fetchEmployeeList();
  }, []);

  useEffect(() => {
    fetchTeamSummary();
  }, [statusTab, filterDepartment, debouncedSearch, reloadSummaryKey]);

  useEffect(() => {
    // Auto-refresh real-time summary every 15 seconds when on live view mode.
    // Paused while the window is hidden (no requests, no renders, no battery
    // burn for a background tab) and resumed on refocus; an in-flight request
    // also skips overlapping background refreshes inside fetchTeamSummary.
    if (viewMode !== 'live' || debouncedSearch) return undefined;
    let interval = null;
    const start = () => {
      if (!interval) interval = setInterval(() => fetchTeamSummary(true), 15000);
    };
    const stop = () => {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') start();
      else stop();
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, statusTab, filterDepartment, debouncedSearch]);

  const fetchEmployeeList = async () => {
    try {
      const token = getAuthToken();
      const response = await axios.get(`${API_URL}/monitoring/employee-list`, {
        headers: {
          'x-auth-token': token,
          Authorization: `Bearer ${token}`
        },
        timeout: 20000
      });
      if (response.data?.success && Array.isArray(response.data.employees)) {
        setEmployeeList(response.data.employees);
      }
    } catch (error) {
      console.error('Error fetching monitoring employee list:', error);
    }
  };

  const fetchTeamSummary = async (isBackgroundRefresh = false) => {
    // A 15-second background refresh must not cancel a slower first load;
    // otherwise every request is aborted before it can return, leaving the
    // employee dropdown permanently at zero. Hidden tabs skip entirely.
    if (summaryInFlightRef.current && isBackgroundRefresh) return;
    if (isBackgroundRefresh && document.visibilityState === 'hidden') return;

    if (!isBackgroundRefresh) {
      setLoadingTeamSummary(true);
    }
    // Only a user-driven change supersedes an in-flight request.
    if (summaryControllerRef.current) {
      summaryControllerRef.current.abort();
    }
    const controller = new AbortController();
    summaryControllerRef.current = controller;
    summaryInFlightRef.current = true;

    try {
      const token = getAuthToken();
      const selectedBranch = localStorage.getItem('selectedBranch') || localStorage.getItem('branch');
      const requestConfig = {
        headers: {
          'x-auth-token': token,
          Authorization: `Bearer ${token}`,
          ...(selectedBranch && selectedBranch !== 'all' ? { 'x-branch': selectedBranch } : {})
        },
        signal: controller.signal,
        timeout: 60000
      };
      const url = `${API_URL}/monitoring/team-summary?statusTab=${statusTab}&department=${filterDepartment}&search=${encodeURIComponent(debouncedSearch)}`;

      let response;
      try {
        response = await axios.get(url, requestConfig);
      } catch (requestError) {
        // One automatic retry for dropped connections / cold-start timeouts
        const retryable = !requestError.response
          && (requestError.code === 'ECONNABORTED' || requestError.code === 'ERR_NETWORK' || requestError.message === 'Network Error');
        if (!retryable || controller.signal.aborted) throw requestError;
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (controller.signal.aborted) throw requestError;
        response = await axios.get(url, requestConfig);
      }

      if (response.data.success) {
        setSummaryError(null);
        const fetchedEmployees = response.data.employees || [];
        const counts = response.data.counts || {};
        try {
          const now = Date.now();
          const cacheRef = summaryCacheWriteRef.current;
          // User-driven loads always mirror; background ticks at most 1/min.
          const due = !isBackgroundRefresh || now - cacheRef.at >= 60000;
          if (due) {
            const countsStr = JSON.stringify(counts);
            const employeesStr = JSON.stringify(fetchedEmployees);
            const dayStr = getIstDateKey();
            const changed = cacheRef.counts !== countsStr
              || cacheRef.employees !== employeesStr
              || cacheRef.day !== dayStr;
            if (changed) {
              if (counts && typeof counts.activeCount === 'number') {
                sessionStorage.setItem('niyantran_monitoring_counts', countsStr);
              }
              sessionStorage.setItem('niyantran_monitoring_employees', employeesStr);
              sessionStorage.setItem('niyantran_monitoring_day', dayStr);
              summaryCacheWriteRef.current = { at: now, counts: countsStr, employees: employeesStr, day: dayStr };
            } else {
              cacheRef.at = now; // unchanged — just re-arm the throttle timer
            }
          }
        } catch (e) {}

        setTeamSummaryData({
          counts,
          summary: response.data.summary || {},
          employees: fetchedEmployees
        });

        // Keep unified selected employee synced with fetched list
        if (fetchedEmployees.length > 0) {
          if (selectedEmployeeFilter !== 'all') {
            const matched = fetchedEmployees.find(
              (e) => String(e._id || e.employeeId) === String(selectedEmployeeFilter)
            );
            if (matched) {
              setSelectedEmployee(matched);
            } else if (searchQuery.trim() !== '') {
              setSelectedEmployee(fetchedEmployees[0]);
            }
          } else if (searchQuery.trim() !== '') {
            setSelectedEmployee(fetchedEmployees[0]);
          } else if (!selectedEmployee) {
            setSelectedEmployee(fetchedEmployees[0]);
          } else {
            const exists = fetchedEmployees.find(
              (e) => (e._id || e.employeeId) === (selectedEmployee._id || selectedEmployee.employeeId)
            );
            if (!exists) {
              setSelectedEmployee(fetchedEmployees[0]);
            }
          }
        }
      }
    } catch (error) {
      if (controller.signal.aborted || error.code === 'ERR_CANCELED') return;
      console.error('Error fetching team monitoring summary:', error);
      setSummaryError(
        error.response?.data?.error
        || 'Could not load monitoring data. Please try again.'
      );
    } finally {
      // An aborted request must not clear the in-flight flag of the newer one.
      if (summaryControllerRef.current === controller) {
        summaryInFlightRef.current = false;
        if (!controller.signal.aborted) {
          setLoadingTeamSummary(false);
        }
      }
    }
  };

  const fetchDepartments = async () => {
    try {
      const token = getAuthToken();
      const selectedBranch = localStorage.getItem('selectedBranch') || localStorage.getItem('branch');
      const response = await axios.get(`${API_URL}/departments`, {
        headers: {
          'x-auth-token': token,
          Authorization: `Bearer ${token}`,
          ...(selectedBranch && selectedBranch !== 'all' ? { 'x-branch': selectedBranch } : {})
        }
      });

      if (response.data.success && response.data.data) {
        setDepartments(response.data.data);
      } else if (Array.isArray(response.data)) {
        setDepartments(response.data);
      }
    } catch (error) {
      console.error('Error fetching departments:', error);
    }
  };

  const handleStartMonitoring = async () => {
    if (!selectedEmployee) return;
    setActionLoading(true);
    try {
      const token = getAuthToken();
      await axios.post(
        `${API_URL}/monitoring/start/${selectedEmployee._id || selectedEmployee.employeeId}`,
        { intelligentMode },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      toast({
        title: 'Success',
        description: `Monitoring started for ${selectedEmployee.name}`
      });
      fetchTeamSummary(true);
    } catch (error) {
      toast({
        title: 'Error',
        description: 'Failed to start monitoring',
        type: 'destructive'
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleStopMonitoring = async () => {
    if (!selectedEmployee) return;
    setActionLoading(true);
    try {
      const token = getAuthToken();
      await axios.post(
        `${API_URL}/monitoring/stop/${selectedEmployee._id || selectedEmployee.employeeId}`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );
      toast({
        title: 'Success',
        description: `Monitoring stopped for ${selectedEmployee.name}`
      });
      fetchTeamSummary(true);
    } catch (error) {
      toast({
        title: 'Error',
        description: 'Failed to stop monitoring',
        type: 'destructive'
      });
    } finally {
      setActionLoading(false);
    }
  };

  // Filter and sort employees client-side for unified search & selector.
  // When team-summary fails or is still loading, fall back to the lightweight
  // employee list so the dropdown is never empty just because telemetry is slow.
  const filteredEmployeesList = useMemo(() => {
    const q = searchQuery.toLowerCase();
    const source = teamSummaryData.employees.length > 0
      ? teamSummaryData.employees
      : employeeList;
    const list = source.filter((emp) => {
      const matchesSearch =
        (emp.name || '').toLowerCase().includes(q) ||
        (emp.email || '').toLowerCase().includes(q);
      return matchesSearch;
    });

    return list.sort((a, b) => {
      const aExited = a.stillExist === 0 || a.currentStatus === 'Exited';
      const bExited = b.stillExist === 0 || b.currentStatus === 'Exited';
      if (aExited !== bExited) return aExited ? 1 : -1;

      const aStarted = (a.hasStartedDay || a.currentStatus === 'Active' || a.currentStatus === 'Idle' || a.activeSeconds > 0) ? 1 : 0;
      const bStarted = (b.hasStartedDay || b.currentStatus === 'Active' || b.currentStatus === 'Idle' || b.activeSeconds > 0) ? 1 : 0;
      if (aStarted !== bStarted) return bStarted - aStarted;

      return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
    });
  }, [teamSummaryData.employees, employeeList, searchQuery]);

  // Filter counts from global backend counts if available
  const visibleTeamEmployees = useMemo(() => {
    if (selectedEmployeeFilter === 'all') return filteredEmployeesList;
    const match = filteredEmployeesList.filter(
      (emp) => String(emp._id || emp.employeeId) === String(selectedEmployeeFilter)
    );
    return match.length > 0 ? match : filteredEmployeesList;
  }, [filteredEmployeesList, selectedEmployeeFilter]);

  const hasLoadedCounts = teamSummaryData.counts && typeof teamSummaryData.counts.activeCount === 'number';
  const activeCount = teamSummaryData.counts?.activeCount ?? (teamSummaryData.employees.length > 0 ? teamSummaryData.employees.filter((e) => e.stillExist === 1).length : null);
  const exitedCount = teamSummaryData.counts?.exitedCount ?? (teamSummaryData.employees.length > 0 ? teamSummaryData.employees.filter((e) => e.stillExist === 0).length : null);
  const totalCount = teamSummaryData.counts?.totalEmployees ?? (teamSummaryData.employees.length > 0 ? teamSummaryData.employees.length : null);

  return (
    <React.Suspense
      fallback={
        <div className="min-h-screen bg-background p-4 sm:p-6">
          <div className="flex items-center justify-center gap-3 py-24 text-sm text-muted-foreground">
            <RefreshCw className="h-4 w-4 animate-spin" />
            Loading view…
          </div>
        </div>
      }
    >
    <div className="min-h-screen bg-background p-4 sm:p-6 space-y-6">
      {/* ========== PAGE HEADER ========== */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-6">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-primary to-primary/80 flex items-center justify-center text-primary-foreground shadow-lg shadow-primary/20">
            <Monitor className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight">Employee Monitoring Dashboard</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Comprehensive real-time activity tracking, daily performance, and monthly analytics
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchTeamSummary()}
            className="flex items-center gap-2 font-semibold"
          >
            <RefreshCw className={`h-4 w-4 ${loadingTeamSummary ? 'animate-spin' : ''}`} />
            Refresh Telemetry
          </Button>
        </div>
      </div>

      {/* ========== SECTION 1: USER STATUS FILTER TABS & SEARCH BAR ========== */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-card p-4 rounded-2xl border border-border shadow-sm">
        {/* User Status Tabs: Active | Exited | All */}
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="ghost"
            onClick={() => setStatusTab('active')}
            className={`font-bold text-xs sm:text-sm rounded-xl transition-all h-10 px-4 flex items-center gap-2 ${
              statusTab === 'active'
                ? 'bg-emerald-600 text-white font-extrabold shadow-lg shadow-emerald-950/50 ring-2 ring-emerald-400 border border-emerald-400'
                : 'bg-zinc-900/80 text-emerald-400 hover:bg-emerald-950/60 border border-emerald-900/50'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse"></span>
            Active Users {activeCount !== null ? `(${activeCount})` : (loadingTeamSummary ? '(...)' : '(0)')}
          </Button>

          <Button
            variant="ghost"
            onClick={() => setStatusTab('exited')}
            className={`font-bold text-xs sm:text-sm rounded-xl transition-all h-10 px-4 flex items-center gap-2 ${
              statusTab === 'exited'
                ? 'bg-rose-600 text-white font-extrabold shadow-lg shadow-rose-950/50 ring-2 ring-rose-400 border border-rose-400'
                : 'bg-zinc-900/80 text-rose-400 hover:bg-rose-950/60 border border-rose-900/50'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-rose-400"></span>
            Exited Users {exitedCount !== null ? `(${exitedCount})` : (loadingTeamSummary ? '(...)' : '(0)')}
          </Button>

          <Button
            variant="ghost"
            onClick={() => setStatusTab('all')}
            className={`font-bold text-xs sm:text-sm rounded-xl transition-all h-10 px-4 flex items-center gap-2 ${
              statusTab === 'all'
                ? 'bg-blue-600 text-white font-extrabold shadow-lg shadow-blue-950/50 ring-2 ring-blue-400 border border-blue-400'
                : 'bg-zinc-900/80 text-blue-400 hover:bg-blue-950/60 border border-blue-900/50'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-blue-400"></span>
            All Users {totalCount !== null ? `(${totalCount})` : (loadingTeamSummary ? '(...)' : '(0)')}
          </Button>
        </div>

        {/* Filters: Prominent Search Input & Department Dropdown */}
        <div className="flex items-center gap-3 flex-wrap w-full lg:w-auto">
          {/* Search Box */}
          <div className="relative flex-1 sm:w-72 min-w-[240px]">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search by employee name or email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-8 h-10 text-xs sm:text-sm bg-background border-border rounded-xl focus-visible:ring-2 focus-visible:ring-primary"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 transform -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground font-bold p-1"
              >
                ✕
              </button>
            )}
          </div>

          {/* Department Filter */}
          <Select value={filterDepartment} onValueChange={setFilterDepartment}>
            <SelectTrigger className="w-full sm:w-44 h-10 text-xs sm:text-sm bg-background border-border rounded-xl">
              <SelectValue placeholder="All Departments" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Departments</SelectItem>
              {Array.isArray(departments) &&
                departments.map((dept) => (
                  <SelectItem key={dept._id} value={dept._id}>
                    {dept.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>

          {/* Single Unified Employee Selector (Synced Across All Monitoring Tabs) */}
          <Select
            value={selectedEmployeeFilter}
            onValueChange={(val) => {
              setSelectedEmployeeFilter(val);
              if (val !== 'all') {
                const found = filteredEmployeesList.find(
                  (e) => String(e._id || e.employeeId) === String(val)
                );
                if (found) setSelectedEmployee(found);
              }
            }}
          >
            <SelectTrigger className="w-full sm:w-56 h-10 text-xs sm:text-sm bg-background border-border rounded-xl font-medium">
              <SelectValue placeholder={loadingTeamSummary && filteredEmployeesList.length === 0 ? 'Loading employees…' : 'All Employees'} />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              <SelectItem value="all">
                {loadingTeamSummary && filteredEmployeesList.length === 0
                  ? 'Loading employees…'
                  : `All Employees (${filteredEmployeesList.length})`}
              </SelectItem>
              {filteredEmployeesList.map((emp) => {
                const id = String(emp._id || emp.employeeId);
                return (
                  <SelectItem key={id} value={id}>
                    {emp.name}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* ========== SECTION 2: VIEW MODE TABS NAVIGATION ========== */}
      {summaryError && !loadingTeamSummary && teamSummaryData.employees.length === 0 && employeeList.length === 0 && (
        <div className="mb-4 p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-sm flex items-center justify-between gap-3">
          <span>{summaryError}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setReloadSummaryKey((key) => key + 1)}
          >
            Try Again
          </Button>
        </div>
      )}

      <Tabs value={viewMode} onValueChange={setViewMode} className="w-full">
        <TabsList className="h-auto p-1.5 bg-zinc-950/90 border border-zinc-800 flex flex-wrap gap-1.5 rounded-2xl shadow-inner">
          <TabsTrigger
            value="live"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <LayoutDashboard className="h-4 w-4" />
            Live Team Overview
          </TabsTrigger>

          <TabsTrigger
            value="live-location"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <MapPin className="h-4 w-4" />
            Live Location
          </TabsTrigger>

          <TabsTrigger
            value="daily"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <CalendarIcon className="h-4 w-4" />
            Daily View
          </TabsTrigger>

          <TabsTrigger
            value="monthly"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <TrendingUp className="h-4 w-4" />
            Monthly View
          </TabsTrigger>

          <TabsTrigger
            value="legacy"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <Activity className="h-4 w-4" />
            Single Dashboard View
          </TabsTrigger>

          <TabsTrigger
            value="alerts"
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Alerts
          </TabsTrigger>

          <TabsTrigger
            value="missed-progress"
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-amber-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-amber-900/40 data-[state=active]:border data-[state=active]:border-amber-400 ring-2 ring-transparent data-[state=active]:ring-amber-500/30"
          >
            <Clock className="h-3.5 w-3.5" />
            Missed Progress
          </TabsTrigger>

          <TabsTrigger
            value="ai-insights"
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <Brain className="h-3.5 w-3.5" />
            AI Insights
          </TabsTrigger>

          <TabsTrigger
            value="production"
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <Zap className="h-3.5 w-3.5" />
            Production
          </TabsTrigger>

          <TabsTrigger
            value="trinetra"
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-indigo-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-indigo-900/40 data-[state=active]:border data-[state=active]:border-indigo-400 ring-2 ring-transparent data-[state=active]:ring-indigo-500/30"
          >
            <Eye className="h-3.5 w-3.5" />
            TRINETRA AI
          </TabsTrigger>

          <TabsTrigger
            value="reports"
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <Download className="h-3.5 w-3.5" />
            Reports
          </TabsTrigger>

          <TabsTrigger
            value="whitelist"
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <Globe className="h-3.5 w-3.5" />
            Whitelist
          </TabsTrigger>

          <TabsTrigger
            value="bulk"
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all text-zinc-400 hover:text-white bg-transparent data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:shadow-blue-900/40 data-[state=active]:border data-[state=active]:border-blue-400 ring-2 ring-transparent data-[state=active]:ring-blue-500/30"
          >
            <Users className="h-3.5 w-3.5" />
            Bulk
          </TabsTrigger>
        </TabsList>

        {/* ========== VIEW CONTENT CONTAINERS ========== */}

        {/* 1. LIVE TEAM OVERVIEW GRID (EVERY EMPLOYEE TOGETHER ON A SINGLE DASHBOARD) */}
        <TabsContent value="live" className="mt-6">
          <TeamOverviewGrid
            employees={visibleTeamEmployees}
            summary={teamSummaryData.summary}
            loading={loadingTeamSummary}
            onSelectEmployee={handleSelectDetailEmployee}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            departmentFilter={filterDepartment}
            onDepartmentChange={setFilterDepartment}
            departments={departments}
          />
        </TabsContent>

        <TabsContent value="live-location" className="mt-6">
          <LiveLocationPanel selectedEmployeeId={selectedEmployeeFilter === 'all' ? '' : selectedEmployeeFilter} />
        </TabsContent>

        {/* 2. DAILY VIEW */}
        <TabsContent value="daily" className="mt-6">
          <DailyMonitoringView
            onSelectEmployee={handleSelectDetailEmployee}
            departmentFilter={filterDepartment}
            statusTab={statusTab}
            searchQuery={searchQuery}
            selectedEmployeeId={selectedEmployeeFilter === 'all' ? '' : selectedEmployeeFilter}
            hideLocalSearch={true}
          />
        </TabsContent>

        {/* 3. MONTHLY VIEW */}
        <TabsContent value="monthly" className="mt-6">
          <MonthlyMonitoringView
            onSelectEmployee={(emp) => {
              selectUnifiedEmployee(emp);
              setDetailEmployee(emp);
            }}
            departmentFilter={filterDepartment}
            statusTab={statusTab}
            searchQuery={searchQuery}
            selectedEmployee={selectedEmployee || filteredEmployeesList[0]}
            employees={filteredEmployeesList}
            hideLocalEmployeePicker={true}
          />
        </TabsContent>

        {/* 4. SINGLE DASHBOARD VIEW */}
        <TabsContent value="legacy" className="mt-6">
          <div className="flex flex-col lg:flex-row gap-6 items-start">
            <div className="w-full lg:w-72 flex-shrink-0 space-y-4">
              {/* Start/Stop Monitoring Controls for Selected Employee */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base font-bold">
                    {selectedEmployee ? `Monitoring · ${selectedEmployee.name}` : 'Monitoring Control'}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-center justify-between p-2 rounded-lg bg-muted/50">
                    <span className="text-xs font-medium">Intelligent Mode</span>
                    <Switch checked={intelligentMode} onCheckedChange={setIntelligentMode} />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      onClick={handleStartMonitoring}
                      disabled={actionLoading || !selectedEmployee}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs"
                    >
                      <Play className="h-3.5 w-3.5 mr-1" /> Start
                    </Button>
                    <Button
                      onClick={handleStopMonitoring}
                      disabled={actionLoading || !selectedEmployee}
                      variant="destructive"
                      className="flex-1 font-semibold text-xs"
                    >
                      <Square className="h-3.5 w-3.5 mr-1" /> Stop
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="flex-1 min-w-0 w-full">
              {(selectedEmployee || filteredEmployeesList[0]) ? (
                <MonitoringDashboard
                  employee={selectedEmployee || filteredEmployeesList[0]}
                  monitoringStatus={monitoringStatus}
                />
              ) : (
                <Card className="p-12 text-center">
                  <p className="text-muted-foreground">
                    {loadingTeamSummary ? 'Loading employees...' : 'No employees found. Select an employee from the top bar above.'}
                  </p>
                </Card>
              )}
            </div>
          </div>
        </TabsContent>

        {/* OTHER SUB-TABS */}
        <TabsContent value="alerts" className="mt-6">
          <AlertsPanel employee={selectedEmployee || filteredEmployeesList[0]} />
        </TabsContent>

        <TabsContent value="missed-progress" className="mt-6">
          <MissedProgressReasonsPanel
            selectedEmployeeId={selectedEmployeeFilter === 'all' ? '' : selectedEmployeeFilter}
            searchQuery={searchQuery}
            departmentFilter={filterDepartment}
            statusTab={statusTab}
          />
        </TabsContent>

        <TabsContent value="activity" className="mt-6">
          <ActivityChart employee={selectedEmployee || filteredEmployeesList[0]} />
        </TabsContent>

        <TabsContent value="ai-insights" className="mt-6">
          <AIInsightsPanel
            employee={selectedEmployee || filteredEmployeesList[0]}
            allEmployees={filteredEmployeesList}
            onSelectEmployee={selectUnifiedEmployee}
          />
        </TabsContent>

        <TabsContent value="production" className="mt-6">
          <ProductionDashboard employee={selectedEmployee || filteredEmployeesList[0]} />
        </TabsContent>

        <TabsContent value="trinetra" className="mt-6">
          <TrinetraConsole
            selectedEmployeeId={selectedEmployeeFilter === 'all' ? '' : selectedEmployeeFilter}
            onSelectEmployeeId={(id) => {
              if (!id) {
                setSelectedEmployeeFilter('all');
              } else {
                setSelectedEmployeeFilter(id);
                const found = filteredEmployeesList.find((e) => String(e._id || e.employeeId) === String(id));
                if (found) setSelectedEmployee(found);
              }
            }}
            searchQuery={searchQuery}
            hideEmployeeSelector={true}
          />
        </TabsContent>

        <TabsContent value="reports" className="mt-6">
          <ReportsGenerator
            employee={selectedEmployee || filteredEmployeesList[0]}
            employees={filteredEmployeesList}
            onSelectEmployee={selectUnifiedEmployee}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            departments={departments}
            hideEmployeeSelector={true}
          />
        </TabsContent>

        <TabsContent value="whitelist" className="mt-6">
          <WhitelistManager />
        </TabsContent>

        <TabsContent value="bulk" className="mt-6">
          <BulkMonitoringControls departments={departments} />
        </TabsContent>
      </Tabs>

      {/* ========== SECTION 3: 1-CLICK EMPLOYEE DETAILED VIEW MODAL ========== */}
      {detailEmployee && (
        <EmployeeDetailModal
          employee={detailEmployee}
          onClose={() => setDetailEmployee(null)}
        />
      )}

      <Toaster />
    </div>
    </React.Suspense>
  );
}
