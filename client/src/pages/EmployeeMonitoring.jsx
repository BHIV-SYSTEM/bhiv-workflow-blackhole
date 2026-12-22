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
  const [viewMode, setViewMode] = useState('live'); // 'live' | 'daily' | 'monthly' | 'legacy' | ...
  const [visitedTabs, setVisitedTabs] = useState(() => new Set(['live']));
  const [searchQuery, setSearchQuery] = useState('');
  const [filterDepartment, setFilterDepartment] = useState('all');
  const [departments, setDepartments] = useState([]);

  const handleTabChange = useCallback((nextTab) => {
    setViewMode(nextTab);
    setVisitedTabs((prev) => {
      if (prev.has(nextTab)) return prev;
      const next = new Set(prev);
      next.add(nextTab);
      return next;
    });
  }, []);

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
  const [loadingTeamSummary, setLoadingTeamSummary] = useState(() => !(teamSummaryData.employees && teamSummaryData.employees.length > 0));
  const [summaryError, setSummaryError] = useState(null);
  const [reloadSummaryKey, setReloadSummaryKey] = useState(0);

  // Identity-only fallback list. The team-summary request computes a full day
  // score for every employee and can time out; this lightweight list keeps the
  // employee selector and status tab counts populated immediately.
  const [employeeList, setEmployeeList] = useState([]);
  const [employeeListCounts, setEmployeeListCounts] = useState(() => {
    try {
      const cached = sessionStorage.getItem('niyantran_monitoring_counts');
      if (cached) return JSON.parse(cached);
    } catch (e) {}
    return null;
  });

  const summaryControllerRef = useRef(null);
  const summaryInFlightRef = useRef(false);
  const summaryCacheByFilterRef = useRef(new Map());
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

    // Warm up the most frequently opened lazy tab chunks in the background
    // so switching to Daily View, Monthly View, or Reports never blocks on chunk fetch.
    const prefetch = () => {
      import('@/components/monitoring/DailyMonitoringView');
      import('@/components/monitoring/MonthlyMonitoringView');
      import('@/components/monitoring/ReportsGenerator');
      import('@/components/attendance/LiveLocationPanel');
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(prefetch, { timeout: 2500 });
      return () => window.cancelIdleCallback(idleId);
    }
    const timer = setTimeout(prefetch, 1200);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const filterKey = `${statusTab}|${filterDepartment}`;
    const cached = summaryCacheByFilterRef.current.get(filterKey);
    if (cached) {
      setTeamSummaryData(cached);
      setLoadingTeamSummary(false);
      fetchTeamSummary(true);
      return;
    }

    // Derive Exited and All tab payloads client-side in 0ms whenever possible
    // so switching Active <-> Exited <-> All never blocks on a slow network trip.
    const deptFilteredList = employeeList.filter(
      (emp) => filterDepartment === 'all' || String(emp.departmentId || '') === String(filterDepartment)
    );
    const toExitedRow = (emp) => ({
      _id: emp._id,
      name: emp.name,
      email: emp.email,
      department: emp.department || 'General',
      stillExist: 0,
      currentStatus: 'Exited',
      hasStartedDay: false,
      startDayTime: null,
      productivityScore: 0,
      dayProductivity: { score: 0, zone: 'none' },
      activeHours: '0h 0m',
      activeSeconds: 0,
      idleTime: '0m',
      idleSeconds: 0,
      keystrokesToday: 0,
      mouseActivity: 0,
      currentActivity: {
        appName: 'Account Inactive (Exited)',
        windowTitle: 'Exited'
      },
      productivityEfficiency: 'Exited',
      lastActiveTimestamp: null
    });

    if (statusTab === 'exited' && deptFilteredList.length > 0 && reloadSummaryKey === 0) {
      const exitedRows = deptFilteredList.filter((e) => e.stillExist === 0).map(toExitedRow);
      const derivedPayload = {
        counts: employeeListCounts || teamSummaryData.counts || {},
        summary: {
          totalEmployees: exitedRows.length,
          activeCount: 0,
          idleCount: 0,
          disconnectedCount: 0,
          awayCount: exitedRows.length,
          avgTeamProductivity: 0,
          avgDayProductivity: 0
        },
        employees: exitedRows
      };
      summaryCacheByFilterRef.current.set(filterKey, derivedPayload);
      setTeamSummaryData(derivedPayload);
      setLoadingTeamSummary(false);
      return;
    }

    if (statusTab === 'all' && reloadSummaryKey === 0) {
      const activeCached = summaryCacheByFilterRef.current.get(`active|${filterDepartment}`);
      if (activeCached && deptFilteredList.length > 0) {
        const exitedRows = deptFilteredList.filter((e) => e.stillExist === 0).map(toExitedRow);
        const activeEmps = activeCached.employees || [];
        const combinedEmps = [...activeEmps, ...exitedRows];
        const activeSummary = activeCached.summary || {};
        const derivedPayload = {
          counts: activeCached.counts || employeeListCounts || {},
          summary: {
            ...activeSummary,
            totalEmployees: combinedEmps.length,
            awayCount: (activeSummary.awayCount || 0) + exitedRows.length
          },
          employees: combinedEmps
        };
        summaryCacheByFilterRef.current.set(filterKey, derivedPayload);
        setTeamSummaryData(derivedPayload);
        setLoadingTeamSummary(false);
        return;
      }
    }

    if (statusTab === 'active' && reloadSummaryKey === 0) {
      const allCached = summaryCacheByFilterRef.current.get(`all|${filterDepartment}`);
      if (allCached && Array.isArray(allCached.employees)) {
        const activeRows = allCached.employees.filter((e) => e.stillExist !== 0);
        const derivedPayload = {
          counts: allCached.counts || employeeListCounts || {},
          summary: {
            ...(allCached.summary || {}),
            totalEmployees: activeRows.length
          },
          employees: activeRows
        };
        summaryCacheByFilterRef.current.set(filterKey, derivedPayload);
        setTeamSummaryData(derivedPayload);
        setLoadingTeamSummary(false);
        fetchTeamSummary(true);
        return;
      }
    }

    fetchTeamSummary(false);
  }, [statusTab, filterDepartment, reloadSummaryKey]);

  useEffect(() => {
    // Auto-refresh real-time summary every 15 seconds when on live view mode.
    // Paused while the window is hidden (no requests, no renders, no battery
    // burn for a background tab) and resumed on refocus; an in-flight request
    // also skips overlapping background refreshes inside fetchTeamSummary.
    if (viewMode !== 'live') return undefined;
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
  }, [viewMode, statusTab, filterDepartment]);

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
        if (response.data.counts) {
          setEmployeeListCounts(response.data.counts);
          try {
            sessionStorage.setItem('niyantran_monitoring_counts', JSON.stringify(response.data.counts));
          } catch (e) {}
        }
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

    if (!isBackgroundRefresh && teamSummaryData.employees.length === 0) {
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
      const url = `${API_URL}/monitoring/team-summary?statusTab=${statusTab}&department=${filterDepartment}`;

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

        const nextSummaryPayload = {
          counts,
          summary: response.data.summary || {},
          employees: fetchedEmployees
        };
        summaryCacheByFilterRef.current.set(`${statusTab}|${filterDepartment}`, nextSummaryPayload);
        setTeamSummaryData(nextSummaryPayload);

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
  // employee list scoped to statusTab & department so counts/dropdowns are never wrong.
  const filteredEmployeesList = useMemo(() => {
    const q = searchQuery.toLowerCase();
    const fallbackList = employeeList.filter((emp) => {
      if (statusTab === 'active' && emp.stillExist !== 1) return false;
      if (statusTab === 'exited' && emp.stillExist !== 0) return false;
      if (filterDepartment !== 'all' && String(emp.departmentId || '') !== String(filterDepartment)) return false;
      return true;
    });
    const source = teamSummaryData.employees.length > 0
      ? teamSummaryData.employees
      : fallbackList;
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
  }, [teamSummaryData.employees, employeeList, searchQuery, statusTab, filterDepartment]);

  // Filter counts from global backend counts if available
  const visibleTeamEmployees = useMemo(() => {
    if (selectedEmployeeFilter === 'all') return filteredEmployeesList;
    const match = filteredEmployeesList.filter(
      (emp) => String(emp._id || emp.employeeId) === String(selectedEmployeeFilter)
    );
    return match.length > 0 ? match : filteredEmployeesList;
  }, [filteredEmployeesList, selectedEmployeeFilter]);

  const deptScopedList = useMemo(() => {
    if (filterDepartment === 'all') return employeeList;
    return employeeList.filter((e) => String(e.departmentId || '') === String(filterDepartment));
  }, [employeeList, filterDepartment]);

  const activeCount = teamSummaryData.counts?.activeCount
    ?? (filterDepartment === 'all' ? employeeListCounts?.activeCount : undefined)
    ?? (deptScopedList.length > 0 ? deptScopedList.filter((e) => e.stillExist === 1).length : null)
    ?? (teamSummaryData.employees.length > 0 ? teamSummaryData.employees.filter((e) => e.stillExist === 1).length : null);
  const exitedCount = teamSummaryData.counts?.exitedCount
    ?? (filterDepartment === 'all' ? employeeListCounts?.exitedCount : undefined)
    ?? (deptScopedList.length > 0 ? deptScopedList.filter((e) => e.stillExist === 0).length : null)
    ?? (teamSummaryData.employees.length > 0 ? teamSummaryData.employees.filter((e) => e.stillExist === 0).length : null);
  const totalCount = teamSummaryData.counts?.totalEmployees
    ?? (filterDepartment === 'all' ? employeeListCounts?.totalEmployees : undefined)
    ?? (deptScopedList.length > 0 ? deptScopedList.length : null)
    ?? (teamSummaryData.employees.length > 0 ? teamSummaryData.employees.length : null);

  return (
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
            <RefreshCw data-spinner="true" className={`h-4 w-4 ${loadingTeamSummary ? 'animate-spin' : ''}`} />
            Refresh Telemetry
          </Button>
        </div>
      </div>

      {/* ========== SECTION 1: USER STATUS FILTER TABS & SEARCH BAR ========== */}
      <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3.5 bg-card p-4 rounded-2xl border border-border shadow-sm">
        {/* User Status Tabs: Active | Exited | All */}
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="ghost"
            onClick={() => setStatusTab('active')}
            className={`font-bold text-xs sm:text-sm rounded-xl transition-all h-9 px-3.5 flex items-center gap-2 whitespace-nowrap ${
              statusTab === 'active'
                ? 'bg-emerald-600 text-white font-bold shadow-md shadow-emerald-600/20 ring-2 ring-emerald-500/30 border border-emerald-500 hover:bg-emerald-600 hover:text-white'
                : 'bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 hover:text-emerald-800 border border-emerald-500/25 dark:bg-zinc-900/80 dark:text-emerald-400 dark:hover:bg-emerald-950/60 dark:border-emerald-900/50'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse"></span>
            Active Users {activeCount !== null ? `(${activeCount})` : (loadingTeamSummary ? '(...)' : '(0)')}
          </Button>

          <Button
            variant="ghost"
            onClick={() => setStatusTab('exited')}
            className={`font-bold text-xs sm:text-sm rounded-xl transition-all h-9 px-3.5 flex items-center gap-2 whitespace-nowrap ${
              statusTab === 'exited'
                ? 'bg-rose-600 text-white font-bold shadow-md shadow-rose-600/20 ring-2 ring-rose-500/30 border border-rose-500 hover:bg-rose-600 hover:text-white'
                : 'bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 hover:text-rose-800 border border-rose-500/25 dark:bg-zinc-900/80 dark:text-rose-400 dark:hover:bg-rose-950/60 dark:border-rose-900/50'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-rose-500"></span>
            Exited Users {exitedCount !== null ? `(${exitedCount})` : (loadingTeamSummary ? '(...)' : '(0)')}
          </Button>

          <Button
            variant="ghost"
            onClick={() => setStatusTab('all')}
            className={`font-bold text-xs sm:text-sm rounded-xl transition-all h-9 px-3.5 flex items-center gap-2 whitespace-nowrap ${
              statusTab === 'all'
                ? 'bg-blue-600 text-white font-bold shadow-md shadow-blue-600/20 ring-2 ring-blue-500/30 border border-blue-500 hover:bg-blue-600 hover:text-white'
                : 'bg-blue-500/10 text-blue-700 hover:bg-blue-500/20 hover:text-blue-800 border border-blue-500/25 dark:bg-zinc-900/80 dark:text-blue-400 dark:hover:bg-blue-950/60 dark:border-blue-900/50'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-blue-500"></span>
            All Users {totalCount !== null ? `(${totalCount})` : (loadingTeamSummary ? '(...)' : '(0)')}
          </Button>
        </div>

        {/* Filters: Search Input, Department Dropdown & Employee Selector */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full 2xl:w-auto">
          {/* Search Box (autofill-suppressed so browser doesn't pop saved emails over filters) */}
          <div className="relative flex-1 2xl:w-72 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              type="text"
              role="searchbox"
              name="monitoring-employee-filter"
              autoComplete="off"
              aria-autocomplete="none"
              data-lpignore="true"
              data-1p-ignore="true"
              data-form-type="other"
              readOnly
              onFocus={(e) => {
                e.currentTarget.readOnly = false;
              }}
              onBlur={(e) => {
                if (!e.currentTarget.value) {
                  e.currentTarget.readOnly = true;
                }
              }}
              placeholder="Filter employees by name or contact..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-8 h-9 text-xs sm:text-sm bg-background border-border rounded-xl focus-visible:ring-2 focus-visible:ring-primary"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 transform -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground font-bold p-1"
              >
                ✕
              </button>
            )}
          </div>

          {/* Department Filter */}
          <Select value={filterDepartment} onValueChange={setFilterDepartment}>
            <SelectTrigger className="w-full sm:w-44 h-9 text-xs sm:text-sm bg-background border-border rounded-xl shrink-0">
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
            <SelectTrigger className="w-full sm:w-52 h-9 text-xs sm:text-sm bg-background border-border rounded-xl font-medium shrink-0">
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

      <Tabs value={viewMode} onValueChange={handleTabChange} className="w-full">
        <TabsList className="w-full justify-start h-auto p-1.5 bg-card dark:bg-zinc-950/90 border border-border dark:border-zinc-800 flex flex-wrap gap-1.5 rounded-2xl shadow-sm">
          {[
            { value: 'live', label: 'Live Team Overview', icon: LayoutDashboard, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'live-location', label: 'Live Location', icon: MapPin, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'daily', label: 'Daily View', icon: CalendarIcon, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'monthly', label: 'Monthly View', icon: TrendingUp, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'legacy', label: 'Single Dashboard View', icon: Activity, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'alerts', label: 'Alerts', icon: AlertTriangle, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'missed-progress', label: 'Missed Progress', icon: Clock, activeClass: 'data-[state=active]:bg-amber-600 data-[state=active]:shadow-amber-600/25 data-[state=active]:border-amber-500' },
            { value: 'ai-insights', label: 'AI Insights', icon: Brain, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'production', label: 'Production', icon: Zap, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'trinetra', label: 'TRINETRA AI', icon: Eye, activeClass: 'data-[state=active]:bg-indigo-600 data-[state=active]:shadow-indigo-600/25 data-[state=active]:border-indigo-500' },
            { value: 'reports', label: 'Reports', icon: Download, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'whitelist', label: 'Whitelist', icon: Globe, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
            { value: 'bulk', label: 'Bulk', icon: Users, activeClass: 'data-[state=active]:bg-blue-600 data-[state=active]:shadow-blue-600/25 data-[state=active]:border-blue-500' },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all text-muted-foreground hover:text-foreground hover:bg-muted/70 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-900/60 bg-transparent border border-transparent data-[state=active]:text-white data-[state=active]:font-bold data-[state=active]:shadow-md ${tab.activeClass}`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </TabsTrigger>
            );
          })}
        </TabsList>

        {/* ========== VIEW CONTENT CONTAINERS ========== */}
        {/* Keep Suspense scoped to tab panels (never wrapping the page header/tabs)
            and keep visited tabs mounted so switching views is instantaneous. */}
        <React.Suspense
          fallback={
            <div className="mt-6 flex items-center justify-center gap-3 py-16 rounded-2xl border border-border bg-card text-sm text-muted-foreground">
              <RefreshCw data-spinner="true" className="h-4 w-4 animate-spin" />
              Loading panel…
            </div>
          }
        >
          {/* 1. LIVE TEAM OVERVIEW GRID */}
          {visitedTabs.has('live') && (
            <div role="tabpanel" className={viewMode === 'live' ? 'mt-6' : 'hidden'}>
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
            </div>
          )}

          {visitedTabs.has('live-location') && (
            <div role="tabpanel" className={viewMode === 'live-location' ? 'mt-6' : 'hidden'}>
              <LiveLocationPanel
                selectedEmployeeId={selectedEmployeeFilter === 'all' ? '' : selectedEmployeeFilter}
                isActive={viewMode === 'live-location'}
              />
            </div>
          )}

          {/* 2. DAILY VIEW */}
          {visitedTabs.has('daily') && (
            <div role="tabpanel" className={viewMode === 'daily' ? 'mt-6' : 'hidden'}>
              <DailyMonitoringView
                onSelectEmployee={handleSelectDetailEmployee}
                departmentFilter={filterDepartment}
                statusTab={statusTab}
                searchQuery={searchQuery}
                selectedEmployeeId={selectedEmployeeFilter === 'all' ? '' : selectedEmployeeFilter}
                hideLocalSearch={true}
              />
            </div>
          )}

          {/* 3. MONTHLY VIEW */}
          {visitedTabs.has('monthly') && (
            <div role="tabpanel" className={viewMode === 'monthly' ? 'mt-6' : 'hidden'}>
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
            </div>
          )}

          {/* 4. SINGLE DASHBOARD VIEW */}
          {visitedTabs.has('legacy') && (
            <div role="tabpanel" className={viewMode === 'legacy' ? 'mt-6' : 'hidden'}>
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
                      isActive={viewMode === 'legacy'}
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
            </div>
          )}

          {/* OTHER SUB-TABS */}
          {visitedTabs.has('alerts') && (
            <div role="tabpanel" className={viewMode === 'alerts' ? 'mt-6' : 'hidden'}>
              <AlertsPanel employee={selectedEmployee || filteredEmployeesList[0]} />
            </div>
          )}

          {visitedTabs.has('missed-progress') && (
            <div role="tabpanel" className={viewMode === 'missed-progress' ? 'mt-6' : 'hidden'}>
              <MissedProgressReasonsPanel
                selectedEmployeeId={selectedEmployeeFilter === 'all' ? '' : selectedEmployeeFilter}
                searchQuery={searchQuery}
                departmentFilter={filterDepartment}
                statusTab={statusTab}
              />
            </div>
          )}

          {visitedTabs.has('activity') && (
            <div role="tabpanel" className={viewMode === 'activity' ? 'mt-6' : 'hidden'}>
              <ActivityChart employee={selectedEmployee || filteredEmployeesList[0]} />
            </div>
          )}

          {visitedTabs.has('ai-insights') && (
            <div role="tabpanel" className={viewMode === 'ai-insights' ? 'mt-6' : 'hidden'}>
              <AIInsightsPanel
                employee={selectedEmployee || filteredEmployeesList[0]}
                allEmployees={filteredEmployeesList}
                onSelectEmployee={selectUnifiedEmployee}
              />
            </div>
          )}

          {visitedTabs.has('production') && (
            <div role="tabpanel" className={viewMode === 'production' ? 'mt-6' : 'hidden'}>
              <ProductionDashboard employee={selectedEmployee || filteredEmployeesList[0]} />
            </div>
          )}

          {visitedTabs.has('trinetra') && (
            <div role="tabpanel" className={viewMode === 'trinetra' ? 'mt-6' : 'hidden'}>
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
                isActive={viewMode === 'trinetra'}
              />
            </div>
          )}

          {visitedTabs.has('reports') && (
            <div role="tabpanel" className={viewMode === 'reports' ? 'mt-6' : 'hidden'}>
              <ReportsGenerator
                employee={selectedEmployee || filteredEmployeesList[0]}
                employees={filteredEmployeesList}
                onSelectEmployee={selectUnifiedEmployee}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                departments={departments}
                hideEmployeeSelector={true}
              />
            </div>
          )}

          {visitedTabs.has('whitelist') && (
            <div role="tabpanel" className={viewMode === 'whitelist' ? 'mt-6' : 'hidden'}>
              <WhitelistManager />
            </div>
          )}

          {visitedTabs.has('bulk') && (
            <div role="tabpanel" className={viewMode === 'bulk' ? 'mt-6' : 'hidden'}>
              <BulkMonitoringControls departments={departments} />
            </div>
          )}
        </React.Suspense>
      </Tabs>

      {/* ========== SECTION 3: 1-CLICK EMPLOYEE DETAILED VIEW MODAL ========== */}
      {detailEmployee && (
        <React.Suspense fallback={null}>
          <EmployeeDetailModal
            employee={detailEmployee}
            onClose={() => setDetailEmployee(null)}
          />
        </React.Suspense>
      )}

      <Toaster />
    </div>
  );
}
