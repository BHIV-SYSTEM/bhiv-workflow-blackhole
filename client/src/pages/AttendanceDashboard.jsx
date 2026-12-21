import React, { useState, useEffect, useCallback } from 'react';
import {
  Users, UserCheck, UserX, Clock, Activity, MapPin, Upload,
  Search, BarChart3, Timer, Building, Wifi, Target, FileDown, User, History, RefreshCw
} from 'lucide-react';
import { Card, CardContent } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { useAuth } from '../context/auth-context';
import { isFloorManagerOrAbove } from '../lib/roles';
import AttendanceGrid from '../components/attendance/AttendanceGrid';
import BiometricUpload from '../components/attendance/BiometricUpload';
import AttendanceStats from '../components/attendance/AttendanceStats';
import LiveAttendanceMap from '../components/attendance/LiveAttendanceMap';
import LocationVerificationReview from '../components/attendance/LocationVerificationReview';
import EmployeeAttendanceHistory from '../components/attendance/EmployeeAttendanceHistory';
import api from '../lib/api';

const AttendanceDashboard = () => {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('live');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [viewMode, setViewMode] = useState('real-time');
  const [showUpload, setShowUpload] = useState(false);
  const [liveAttendance, setLiveAttendance] = useState([]);
  const [attendanceStats, setAttendanceStats] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [startTimeSummary, setStartTimeSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedUserAvg, setSelectedUserAvg] = useState(null);
  const [showHistoryDialog, setShowHistoryDialog] = useState(false);
  const [selectedEmployeeForHistory, setSelectedEmployeeForHistory] = useState(null);

  // The Data View dropdown and the Status dropdown must never disagree:
  // Present/Absent Data View drives the status used for fetching and filtering.
  const effectiveStatus = viewMode === 'present' || viewMode === 'absent' ? viewMode : statusFilter;

  const fetchDepartments = async () => {
    try {
      const response = await api.get('/attendance-dashboard/departments');
      if (response.data.success) {
        setDepartments(response.data.data);
      }
    } catch (err) {
      console.error('Error fetching departments:', err);
    }
  };

  const refreshDashboardData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      // Always use locations endpoint for real-time AIMS-integrated data
      let endpoint = '/attendance-dashboard/locations';
      
      switch (viewMode) {
        case 'real-time':
        case 'locations':
        case 'present':
        case 'absent':
          endpoint = '/attendance-dashboard/locations';
          break;
        case 'start-time':
          endpoint = '/attendance-dashboard/start-time-summary';
          break;
        case 'department-wise':
          endpoint = '/attendance-dashboard/locations';
          break;
        default:
          endpoint = '/attendance-dashboard/locations';
      }

      const params = {};
      if (departmentFilter && departmentFilter !== 'all') {
        params.department = departmentFilter;
      }
      // Always honor the Status dropdown; if view mode is present/absent, it will match.
      if (effectiveStatus && effectiveStatus !== 'all') {
        params.status = effectiveStatus;
      }
      if (selectedDate) {
        params.date = selectedDate;
      }

      const response = await api.get(endpoint, { params });

      if (response.data && (response.data.employees || response.data.success)) {
        // Handle direct response format (no nested 'data' property)
        const data = response.data.data || response.data;
        
        if (viewMode === 'start-time' && data.tableData) {
          setStartTimeSummary(data);
          setAttendanceStats({
            totalEmployees: data.summary.totalStarted,
            presentToday: data.summary.totalStarted,
            absentToday: 0,
            earliestStart: data.summary.earliestStart,
            latestStart: data.summary.latestStart,
            byDepartment: data.byDepartment,
            byHour: data.byHour,
            dayProductivity: data.dayProductivity || { score: 0, zone: 'none' }
          });
          setLiveAttendance(data.tableData.map(item => ({
            _id: item.employeeId,
            user: {
              name: item.name,
              email: item.email || 'N/A',
              department: { name: item.department, color: item.departmentColor }
            },
            startDayTime: item.startTime,
            endDayTime: item.endTime,
            workLocationType: item.workLocationType,
            locationVerificationStatus: item.locationVerificationStatus,
            startDayLocation: { address: item.location },
            endDayWorkLocationType: item.endDayWorkLocationType,
            endDayLocationVerificationStatus: item.endDayLocationVerificationStatus,
            endDayLocation: item.endDayLocation,
            status: 'Present'
          })));
        } else if (data && Array.isArray(data.employees)) {
          setLiveAttendance(data.employees.map(emp => ({
            _id: emp.userId,
            user: {
              _id: emp.userId,
              name: emp.name,
              email: emp.email,
              avatar: emp.avatar,
              department: emp.department
            },
            status: emp.status,
            startDayTime: emp.startTime,
            startTime: emp.startTime,
            endDayTime: emp.endTime,
            totalHoursWorked: emp.hoursWorked,
            workLocationType: emp.workLocationType,
            locationVerificationStatus: emp.locationVerificationStatus,
            endDayWorkLocationType: emp.endDayWorkLocationType,
            endDayLocationVerificationStatus: emp.endDayLocationVerificationStatus,
            workStatus: emp.workStatus,
            startDayLocation: emp.location,
            endDayLocation: emp.endDayLocation,
            location: emp.location,
            isPresent: emp.isPresent,
            hasLocation: emp.hasLocation,
            hasAim: emp.hasAim || false,
            aimDetails: emp.aimDetails || null
          })));
          
          setAttendanceStats({
            totalEmployees: data.stats.total,
            presentToday: data.stats.present,
            absentToday: data.stats.absent,
            working: data.stats.working,
            offline: data.stats.offline,
            withLocation: data.stats.withLocation,
            withAims: data.stats.withAims || 0,
            presentPercentage: data.stats.presentPercentage,
            absentPercentage: data.stats.absentPercentage,
            avgHoursToday: data.stats.avgHours,
            totalHoursToday: data.stats.totalHours,
            earliestStart: data.stats.earliestStart,
            latestStart: data.stats.latestStart,
            departmentStats: data.departmentStats,
            dayProductivity: data.dayProductivity || { score: 0, zone: 'none' }
          });
        } else {
          setLiveAttendance([]);
          setAttendanceStats({
            totalEmployees: 0,
            presentToday: 0,
            absentToday: 0,
            presentPercentage: 0,
            absentPercentage: 0,
            avgHoursToday: 0,
            totalHoursToday: 0,
            withAims: 0,
            dayProductivity: { score: 0, zone: 'none' }
          });
        }
      } else {
        console.warn('No data in response');
        setLiveAttendance([]);
        setAttendanceStats({
          totalEmployees: 0,
          presentToday: 0,
          absentToday: 0,
          presentPercentage: 0,
          absentPercentage: 0,
          avgHoursToday: 0,
          totalHoursToday: 0,
          withAims: 0,
          dayProductivity: { score: 0, zone: 'none' }
        });
      }
    } catch (err) {
      console.error('Error fetching dashboard data:', err);
      setError(err.message);
      setLiveAttendance([]);
      setAttendanceStats({
        totalEmployees: 0,
        presentToday: 0,
        absentToday: 0,
        presentPercentage: 0,
        absentPercentage: 0,
        avgHoursToday: 0,
        totalHoursToday: 0,
        dayProductivity: { score: 0, zone: 'none' }
      });
    } finally {
      setLoading(false);
    }
  }, [viewMode, departmentFilter, selectedDate, statusFilter, effectiveStatus]);

  const exportStartTimes = async () => {
    try {
      const params = {};
      if (departmentFilter && departmentFilter !== 'all') {
        params.department = departmentFilter;
      }
      
      const response = await api.get('/attendance-dashboard/export/start-times', {
        params,
        responseType: 'blob'
      });
      
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `start-times-${new Date().toISOString().split('T')[0]}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      console.error('Error exporting data:', err);
    }
  };

  const uploadBiometricData = async (file) => {
    return { success: true, message: 'Upload functionality will be implemented' };
  };

  useEffect(() => {
    fetchDepartments();
  }, []);

  useEffect(() => {
    refreshDashboardData();
    const interval = setInterval(refreshDashboardData, 30000);
    return () => clearInterval(interval);
  }, [refreshDashboardData]);

  const isAdmin = isFloorManagerOrAbove(user);

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 dark:from-slate-950 dark:via-blue-950/20 dark:to-indigo-950/20 p-6">
        <div className="max-w-2xl mx-auto">
          <Card className="text-center p-8">
            <CardContent>
              <div className="w-16 h-16 bg-red-100 dark:bg-red-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
                <UserCheck className="w-8 h-8 text-red-600" />
              </div>
              <h2 className="text-xl font-semibold text-foreground mb-2">Access Restricted</h2>
              <p className="text-muted-foreground">
                You need administrator privileges to access attendance dashboard.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const handleUploadSuccess = (result) => {
    refreshDashboardData();
    setShowUpload(false);
  };

  // Keep the Status dropdown in step with the Data View so the two never
  // produce contradictory results.
  const handleViewModeChange = (value) => {
    setViewMode(value);
    if (value === 'present' || value === 'absent') {
      setStatusFilter(value);
    } else if (statusFilter === 'present' || statusFilter === 'absent') {
      setStatusFilter('all');
    }
  };

  const handleStatusFilterChange = (value) => {
    setStatusFilter(value);
    if (viewMode === 'real-time' || viewMode === 'present' || viewMode === 'absent') {
      if (value === 'present' || value === 'absent') {
        setViewMode(value);
      } else if (viewMode !== 'real-time') {
        setViewMode('real-time');
      }
    }
  };

  const filteredAttendance = liveAttendance?.filter(record => {
    const userName = record.user?.name || '';
    const userEmail = record.user?.email || '';
    const deptName = typeof record.user?.department === 'string' ? record.user.department : record.user?.department?.name || '';
    const matchesSearch = userName.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         userEmail.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = effectiveStatus === 'all' || !effectiveStatus || record.status?.toLowerCase() === effectiveStatus;
    const matchesDepartment = departmentFilter === 'all' || 
                              (typeof record.user?.department === 'object' && record.user?.department?._id === departmentFilter) ||
                              deptName === departmentFilter;
    
    return matchesSearch && matchesStatus && matchesDepartment;
  }) || [];

  const fetchUserAverage = async (userId) => {
    try {
      if (!userId) return;
      const today = new Date();
      const from = new Date();
      from.setDate(today.getDate() - 30); // last 30 days
      const response = await api.get('/attendance-dashboard/user-average', {
        params: { userId, from: from.toISOString(), to: today.toISOString() }
      });
      if (response.data.success) {
        setSelectedUserAvg(response.data.data);
      }
    } catch (e) {
      console.error('Failed to fetch user average:', e);
      setSelectedUserAvg(null);
    }
  };

  const handleShowEmployeeHistory = (employee) => {
    setSelectedEmployeeForHistory(employee);
    setShowHistoryDialog(true);
  };

  const formatTime = (value) => {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  };

  const departmentNameOf = (record) => {
    const dept = record?.user?.department;
    if (dept && typeof dept === 'object' && dept.name) return dept.name;
    if (typeof dept === 'string' && dept) return dept;
    return 'No Department';
  };

  const groupedByDepartment = () => {
    const groups = {};
    filteredAttendance.forEach((rec) => {
      const key = departmentNameOf(rec);
      if (!groups[key]) groups[key] = [];
      groups[key].push(rec);
    });
    return Object.keys(groups)
      .sort()
      .map((name) => ({ name, records: groups[name] }));
  };

  // 🏢 Department-wise Summary — one card per department with its people
  const renderDepartmentWise = () => {
    const groups = groupedByDepartment();
    if (groups.length === 0) return null;
    return (
      <div className="space-y-4">
        {groups.map((group) => (
          <Card key={group.name} className="border border-border rounded-2xl shadow-sm bg-card">
            <CardContent className="p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-bold flex items-center gap-2 text-foreground">
                  <Building className="w-4 h-4 text-primary" />
                  {group.name}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary/10 text-primary border border-primary/20">
                  {group.records.length} {group.records.length === 1 ? 'Employee' : 'Employees'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {group.records.map((rec) => {
                  const isPresent = rec.status?.toLowerCase() === 'present';
                  return (
                    <div
                      key={rec._id || rec.user?._id || rec.user?.name}
                      className="flex items-center gap-3 p-3 rounded-xl border border-border/80 bg-muted/20 hover:bg-muted/40 transition-colors"
                    >
                      <span
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-full shrink-0 ${
                          isPresent ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        <User className="h-4 w-4" />
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-semibold text-sm text-foreground truncate">{rec.user?.name || 'Unknown'}</p>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0 ${
                              isPresent
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                            }`}
                          >
                            {rec.status || 'Unknown'}
                          </span>
                        </div>
                        {rec.user?.email && (
                          <p className="text-xs text-muted-foreground truncate">{rec.user.email}</p>
                        )}
                        {rec.startTime && (
                          <p className="text-[11px] text-muted-foreground mt-0.5">Started: {formatTime(rec.startTime)}</p>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleShowEmployeeHistory({
                            userId: rec.user?._id || rec._id,
                            userName: rec.user?.name || 'Unknown'
                          });
                        }}
                        title="View attendance history"
                      >
                        <History className="w-4 h-4" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    );
  };

  // ⏰ Start Time Summary — every clock-in of the day, earliest first
  const renderStartTimeTable = () => {
    const term = (searchTerm || '').trim().toLowerCase();
    const rows = ((startTimeSummary && startTimeSummary.tableData) || []).filter((item) => {
      if (!term) return true;
      return (
        (item.name || '').toLowerCase().includes(term) ||
        (item.department || '').toLowerCase().includes(term) ||
        (item.employeeId || '').toLowerCase().includes(term)
      );
    });
    const summary = (startTimeSummary && startTimeSummary.summary) || {};

    if (rows.length === 0) {
      return (
        <Card className="border border-border rounded-2xl">
          <CardContent className="p-8 text-center">
            <Clock className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">
              No start-day records found for the selected date or search.
            </p>
          </CardContent>
        </Card>
      );
    }

    return (
      <Card className="border border-border rounded-2xl shadow-sm overflow-hidden">
        <CardContent className="p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
            <h3 className="text-base font-bold flex items-center gap-2 text-foreground">
              <Clock className="w-4 h-4 text-purple-600 dark:text-purple-400" />
              Start Time Summary
            </h3>
            <p className="text-xs text-muted-foreground">
              {rows.length} clocked in · earliest {formatTime(summary.earliestStart)} · latest{' '}
              {formatTime(summary.latestStart)}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground bg-muted/40">
                  <th className="py-2.5 px-3 font-semibold">Employee</th>
                  <th className="py-2.5 px-3 font-semibold">Department</th>
                  <th className="py-2.5 px-3 font-semibold">Start Time</th>
                  <th className="py-2.5 px-3 font-semibold">End Time</th>
                  <th className="py-2.5 px-3 font-semibold">Work Location</th>
                  <th className="py-2.5 px-3 font-semibold">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {rows.map((item, idx) => (
                  <tr
                    key={`${item.employeeId || 'row'}-${idx}`}
                    className="hover:bg-muted/30 transition-colors"
                  >
                    <td className="py-2.5 px-3">
                      <p className="font-semibold text-foreground">{item.name}</p>
                      <p className="text-xs text-muted-foreground">{item.employeeId}</p>
                    </td>
                    <td className="py-2.5 px-3 text-muted-foreground">{item.department}</td>
                    <td className="py-2.5 px-3 font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">{formatTime(item.startTime)}</td>
                    <td className="py-2.5 px-3 tabular-nums text-foreground">{formatTime(item.endTime)}</td>
                    <td className="py-2.5 px-3 text-muted-foreground">
                      {item.workLocationType || 'Office'}
                      {item.location && item.location !== 'N/A' ? ` · ${item.location}` : ''}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-muted border border-border text-foreground">
                        {item.source || 'Start Day'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="min-h-screen bg-background space-y-6 pb-8">
      <div className="w-full space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-5">
          <div className="flex items-center gap-3.5">
            <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-primary to-primary/80 flex items-center justify-center text-primary-foreground shadow-lg shadow-primary/20 shrink-0">
              <Activity className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
                Live Attendance Dashboard
              </h1>
              <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
                Real-time employee attendance monitoring, shift timelines, and location analytics
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              onClick={() => setShowUpload(true)}
              size="sm"
              className="h-9 px-3.5 flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold shadow-sm"
            >
              <Upload className="w-4 h-4" />
              Upload Biometric Data
            </Button>

            <Button
              onClick={refreshDashboardData}
              variant="outline"
              size="sm"
              className="h-9 px-3.5 flex items-center gap-2 rounded-xl font-semibold"
            >
              <RefreshCw data-spinner="true" className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>

            {viewMode === 'start-time' && (
              <Button
                onClick={exportStartTimes}
                variant="outline"
                size="sm"
                className="h-9 px-3.5 flex items-center gap-2 rounded-xl font-semibold"
              >
                <FileDown className="w-4 h-4" />
                Export CSV
              </Button>
            )}
          </div>
        </div>

        {/* AIMS Integration Info Banner */}
        {attendanceStats && attendanceStats.withAims > 0 && (
          <Card className="border-l-4 border-l-blue-500 bg-blue-500/5 border-border shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-500/15 flex items-center justify-center shrink-0">
                  <Target className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    AIMS Integration Active
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {attendanceStats.withAims} employee{attendanceStats.withAims !== 1 ? 's' : ''} marked present via AIMS. Employees are automatically marked present when they set their daily AIMS.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Quick Stats KPI Banner */}
        {attendanceStats && viewMode !== 'start-time' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="border-l-4 border-l-emerald-500 bg-card border-border shadow-sm">
              <CardContent className="p-4 sm:p-5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider whitespace-nowrap">Present Today</p>
                  <p className="text-2xl sm:text-3xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                    {attendanceStats.presentToday || 0}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 whitespace-nowrap">
                    {(attendanceStats.presentPercentage ?? 0).toFixed(1)}% of total
                  </p>
                </div>
                <div className="h-11 w-11 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                  <UserCheck className="w-5 h-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-rose-500 bg-card border-border shadow-sm">
              <CardContent className="p-4 sm:p-5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider whitespace-nowrap">Absent Today</p>
                  <p className="text-2xl sm:text-3xl font-extrabold text-rose-600 dark:text-rose-400 mt-1 tabular-nums">
                    {attendanceStats.absentToday || 0}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 whitespace-nowrap">
                    {(attendanceStats.absentPercentage ?? 0).toFixed(1)}% of total
                  </p>
                </div>
                <div className="h-11 w-11 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                  <UserX className="w-5 h-5" />
                </div>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-blue-500 bg-card border-border shadow-sm">
              <CardContent className="p-4 sm:p-5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                    {viewMode === 'locations' ? 'Working Now' : 'Avg Hours'}
                  </p>
                  <p className="text-2xl sm:text-3xl font-extrabold text-blue-600 dark:text-blue-400 mt-1 tabular-nums">
                    {viewMode === 'locations'
                      ? (attendanceStats.working || 0)
                      : `${attendanceStats.avgHoursToday?.toFixed(1) || '0.0'}h`}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 whitespace-nowrap">
                    {viewMode === 'locations' ? 'Active employees' : 'Per employee today'}
                  </p>
                </div>
                <div className="h-11 w-11 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                  {viewMode === 'locations' ? <Wifi className="w-5 h-5" /> : <Clock className="w-5 h-5" />}
                </div>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-purple-500 bg-card border-border shadow-sm">
              <CardContent className="p-4 sm:p-5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                    {viewMode === 'locations' ? 'With Location' : 'Total Hours'}
                  </p>
                  <p className="text-2xl sm:text-3xl font-extrabold text-purple-600 dark:text-purple-400 mt-1 tabular-nums">
                    {viewMode === 'locations'
                      ? (attendanceStats.withLocation || 0)
                      : `${attendanceStats.totalHoursToday?.toFixed(1) || '0.0'}h`}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 whitespace-nowrap">
                    {viewMode === 'locations' ? 'Tracked employees' : 'Total worked today'}
                  </p>
                </div>
                <div className="h-11 w-11 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-600 dark:text-purple-400 shrink-0">
                  {viewMode === 'locations' ? <MapPin className="w-5 h-5" /> : <Timer className="w-5 h-5" />}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Compact Unified Filter Toolbar */}
        <div className="bg-card p-3.5 sm:p-4 rounded-2xl border border-border shadow-sm">
          <div className="flex flex-col xl:flex-row items-stretch xl:items-center gap-3">
            {/* Search Box */}
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground w-4 h-4 pointer-events-none" />
              <Input
                type="text"
                role="searchbox"
                name="attendance-employee-filter"
                autoComplete="off"
                placeholder="Search employees..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-9 pr-8 h-9 text-xs sm:text-sm bg-background border-border rounded-xl focus-visible:ring-2 focus-visible:ring-primary"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground font-bold p-1"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Compact Select Controls */}
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5">
              <Select value={viewMode} onValueChange={handleViewModeChange}>
                <SelectTrigger className="w-full sm:w-52 h-9 text-xs sm:text-sm bg-background border-border rounded-xl font-medium">
                  <SelectValue placeholder="Select view mode" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="real-time">Real-time Working Data</SelectItem>
                  <SelectItem value="present">Present Employees</SelectItem>
                  <SelectItem value="absent">Absent Employees</SelectItem>
                  <SelectItem value="department-wise">Department-wise Summary</SelectItem>
                  <SelectItem value="start-time">Start Time Summary</SelectItem>
                  <SelectItem value="locations">Location Map View</SelectItem>
                </SelectContent>
              </Select>

              <Input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full sm:w-40 h-9 text-xs sm:text-sm bg-background border-border rounded-xl"
              />

              <Select value={statusFilter} onValueChange={handleStatusFilterChange}>
                <SelectTrigger className="w-full sm:w-36 h-9 text-xs sm:text-sm bg-background border-border rounded-xl">
                  <SelectValue placeholder="All Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="present">Present</SelectItem>
                  <SelectItem value="absent">Absent</SelectItem>
                  <SelectItem value="late">Late</SelectItem>
                  <SelectItem value="on-leave">On Leave</SelectItem>
                </SelectContent>
              </Select>

              <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                <SelectTrigger className="w-full sm:w-44 h-9 text-xs sm:text-sm bg-background border-border rounded-xl">
                  <SelectValue placeholder="All Departments" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Departments</SelectItem>
                  {departments.map((dept) => (
                    <SelectItem key={dept._id} value={dept._id}>
                      <div className="flex items-center gap-2">
                        <div className={`w-2.5 h-2.5 rounded-full ${dept.color || 'bg-primary'}`}></div>
                        {dept.name}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        {/* Main Content Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
          <TabsList className="w-full justify-start h-auto p-1.5 bg-card dark:bg-zinc-950/90 border border-border dark:border-zinc-800 flex flex-wrap gap-1.5 rounded-2xl shadow-sm">
            {[
              { value: 'live', label: 'Live View', icon: Activity },
              { value: 'analytics', label: 'Analytics', icon: BarChart3 },
              { value: 'map', label: 'Location Map', icon: MapPin },
              { value: 'location-review', label: 'Location Review', icon: Clock },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all text-muted-foreground hover:text-foreground hover:bg-muted/70 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-900/60 bg-transparent border border-transparent data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:font-bold data-[state=active]:shadow-md data-[state=active]:border-emerald-500"
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </TabsTrigger>
              );
            })}
          </TabsList>

          <TabsContent value="live" className="space-y-6">
            {viewMode === 'department-wise' ? (
              renderDepartmentWise()
            ) : viewMode === 'start-time' ? (
              renderStartTimeTable()
            ) : (
              <>
                {viewMode === 'locations' && !loading && (
                  <Card className="border border-border rounded-2xl shadow-sm">
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-base font-bold flex items-center gap-2">
                          <MapPin className="w-4 h-4 text-primary" />
                          Location Map View
                        </h3>
                        <span className="text-xs text-muted-foreground">
                          {filteredAttendance.filter((a) => a.hasLocation).length} of{' '}
                          {filteredAttendance.length} with location
                        </span>
                      </div>
                      <LiveAttendanceMap attendance={filteredAttendance.filter((a) => a.hasLocation)} />
                    </CardContent>
                  </Card>
                )}
                <AttendanceGrid
                  attendance={filteredAttendance}
                  loading={loading}
                  onRefresh={refreshDashboardData}
                  onRowClick={(rec) => fetchUserAverage(rec.user?._id || rec._id)}
                  onHistoryClick={(rec) => handleShowEmployeeHistory({
                    userId: rec.user?._id || rec._id,
                    userName: rec.user?.name || 'Unknown'
                  })}
                />
              </>
            )}

            {/* Employee Names List - Filtered by Status */}
            {!loading && (effectiveStatus === 'present' || effectiveStatus === 'absent') && (
              <Card className="border border-border rounded-2xl shadow-sm">
                <CardContent className="p-5">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-base font-bold flex items-center gap-2 text-foreground">
                      {effectiveStatus === 'present' ? (
                        <>
                          <UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          <span>Present Employees</span>
                        </>
                      ) : (
                        <>
                          <UserX className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                          <span>Absent Employees</span>
                        </>
                      )}
                    </h3>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                      effectiveStatus === 'present'
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                        : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
                    }`}>
                      {filteredAttendance.length} {filteredAttendance.length === 1 ? 'Employee' : 'Employees'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {filteredAttendance.map((rec) => (
                      <div
                        key={rec._id}
                        className="flex items-center gap-3 p-3 rounded-xl border border-border/80 bg-muted/20 hover:bg-muted/40 transition-colors"
                      >
                        <span className={`inline-flex h-8 w-8 items-center justify-center rounded-full shrink-0 ${
                          effectiveStatus === 'present'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}>
                          <User className="h-4 w-4" />
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="font-semibold text-sm text-foreground truncate">{rec.user?.name || 'Unknown'}</p>
                            {rec.hasAim && effectiveStatus === 'present' && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20" title="Present via AIMS">
                                AIMS
                              </span>
                            )}
                          </div>
                          {rec.user?.department?.name && (
                            <p className="text-xs text-muted-foreground truncate">{rec.user.department.name}</p>
                          )}
                          {rec.user?.email && (
                            <p className="text-xs text-muted-foreground truncate">{rec.user.email}</p>
                          )}
                          {rec.startTime && effectiveStatus === 'present' && (
                            <p className="text-[11px] text-muted-foreground mt-0.5">
                              Started: {new Date(rec.startTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                            </p>
                          )}
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleShowEmployeeHistory({
                              userId: rec.user?._id || rec._id,
                              userName: rec.user?.name || 'Unknown'
                            });
                          }}
                          className="ml-1 shrink-0"
                          title="View attendance history"
                        >
                          <History className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
            {!loading && viewMode !== 'start-time' && filteredAttendance.length === 0 && (
              <Card className="border border-dashed border-border rounded-2xl">
                <CardContent className="p-8 text-center">
                  <Users className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground max-w-lg mx-auto">
                    No attendance records found for the selected filters.
                    Try switching Data View to Real-time or Start-time, clearing Status/Department, or changing Date.
                  </p>
                </CardContent>
              </Card>
            )}
            {selectedUserAvg && (
              <Card className="border border-border rounded-2xl shadow-sm">
                <CardContent className="p-5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">Average working hours (30 days)</p>
                      <p className="text-2xl font-extrabold text-foreground mt-1">{selectedUserAvg.averageHours} h</p>
                      <p className="text-xs text-muted-foreground mt-0.5">Total: {selectedUserAvg.totalHours} h across {selectedUserAvg.daysCount} days</p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold text-foreground">{selectedUserAvg.user?.name}</p>
                      <p className="text-xs text-muted-foreground">{selectedUserAvg.user?.employeeId || '—'}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="analytics" className="space-y-6">
            <AttendanceStats data={attendanceStats} />
          </TabsContent>

          <TabsContent value="map" className="space-y-6">
            {viewMode !== 'locations' && (
              <Card className="mb-4 border-l-4 border-l-blue-500">
                <CardContent className="p-4">
                  <p className="text-sm text-muted-foreground">
                    Tip: Switch to "Location Map View" in the Data View dropdown above to see real-time employee locations
                  </p>
                </CardContent>
              </Card>
            )}
            <div id="live-map">
              <LiveAttendanceMap attendance={filteredAttendance.filter(a => a.hasLocation)} />
            </div>
          </TabsContent>

          <TabsContent value="location-review" className="space-y-6">
            <LocationVerificationReview />
          </TabsContent>
        </Tabs>

        {/* Biometric Upload Modal */}
        <BiometricUpload
          isOpen={showUpload}
          onClose={() => setShowUpload(false)}
          onSuccess={handleUploadSuccess}
        />

        {/* Employee History Dialog */}
        <Dialog open={showHistoryDialog} onOpenChange={setShowHistoryDialog}>
          <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <History className="w-5 h-5" />
                Employee Attendance History
              </DialogTitle>
            </DialogHeader>
            {selectedEmployeeForHistory && (
              <EmployeeAttendanceHistory
                userId={selectedEmployeeForHistory.userId}
                userName={selectedEmployeeForHistory.userName}
                onClose={() => setShowHistoryDialog(false)}
              />
            )}
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
};

export default AttendanceDashboard;
