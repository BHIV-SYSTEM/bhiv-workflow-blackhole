import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Play, 
  Square, 
  Clock, 
  MapPin, 
  Calendar,
  Target,
  Zap,
  CheckCircle,
  AlertCircle,
  Timer,
  DollarSign,
  TrendingUp,
  Award,
  Activity,
  Smartphone,
  Wifi,
  Battery,
  User,
  Building,
  Star,
  ArrowRight,
  RefreshCw,
  Eye,
  BarChart3,
  FileText,
  Edit3,
  Save,
  X,
  Home,
  MessageCircle,
  AlertTriangle
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Progress } from '../components/ui/progress';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Textarea } from '../components/ui/textarea';
import { Alert, AlertDescription } from '../components/ui/alert';
import { useAuth } from '../context/auth-context';
import EnhancedStartDayDialog from '../components/attendance/EnhancedStartDayDialog';
import EnhancedAimCompletionDialog from '../components/attendance/EnhancedAimCompletionDialog';
import api from '../lib/api';
import { getFreshLocation } from '../lib/geolocation';
import { formatDate } from '../lib/dateFormat';
import { toast } from 'react-hot-toast';

const StartDay = () => {
  const { user } = useAuth();
  const [todayStatus, setTodayStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [locationRetryLoading, setLocationRetryLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [location, setLocation] = useState(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState(null);
  const [attendanceHistory, setAttendanceHistory] = useState([]);
  const [todayProgress, setTodayProgress] = useState(null);
  const [progressDialog, setProgressDialog] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressLoading, setProgressLoading] = useState(false);
  const [salaryData, setSalaryData] = useState(null);
  
  // Enhanced dialog states
  const [startDayDialog, setStartDayDialog] = useState(false);
  const [aimCompletionDialog, setAimCompletionDialog] = useState(false);
  const [todayAim, setTodayAim] = useState(null);
  const [aimLoading, setAimLoading] = useState(false);

  useEffect(() => {
    fetchTodayStatus();
    fetchAttendanceHistory();
    fetchTodayProgress();
    fetchTodayAim();
    fetchSalaryData();
    getDeviceInfo();
    
    // Update current time every second
    const timer = setInterval(() => {
      setCurrentTime(new Date());
      
      // Update current hours if day has started but not ended
      if (todayStatus?.hasStarted && !todayStatus?.hasEnded && todayStatus?.startTime) {
        const now = new Date();
        const startTime = new Date(todayStatus.startTime);
        const currentHours = (now - startTime) / (1000 * 60 * 60);
        setTodayStatus(prev => ({
          ...prev,
          currentHours: Math.max(0, currentHours)
        }));
      }
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // Real-Time Socket.io event listeners (Milestone 3 - F10, F12, F13)
  useEffect(() => {
    const handleAttendanceEvent = (e) => {
      const detail = e.detail;
      if (!detail || (detail.userId && String(detail.userId) !== String(user?.id))) return;
      fetchTodayStatus();
    };

    const handleSessionEvent = (e) => {
      const detail = e.detail;
      if (!detail || (detail.employeeId && String(detail.employeeId) !== String(user?.id))) return;
      setTodayStatus(prev => prev ? ({
        ...prev,
        monitoringStatus: detail.state === 'ACTIVE' ? 'Active' : 'Disconnected / Not Monitored',
        activeSessionId: detail.sessionId || prev.activeSessionId
      }) : prev);
    };

    window.addEventListener('attendance-updated', handleAttendanceEvent);
    window.addEventListener('monitoring-session-state', handleSessionEvent);

    return () => {
      window.removeEventListener('attendance-updated', handleAttendanceEvent);
      window.removeEventListener('monitoring-session-state', handleSessionEvent);
    };
  }, [user?.id]);

  const fetchTodayStatus = async () => {
    try {
      setLoading(true);
      let res = null;
      try {
        res = await api.get('/attendance/status');
      } catch {
        res = await api.get(`/attendance/today/${user.id}`).catch(() => null);
      }

      if (res) {
        const startTime = res.startTime || res.data?.startTime || null;
        const endTime = res.endTime || res.data?.endTime || null;
        const isStarted = Boolean(startTime || res.dayStarted || res.data?.hasStarted);
        const isEnded = Boolean(res.dayEndedToday ?? res.data?.hasEnded ?? false);
        const monitoringStatus = res.monitoringStatus || res.data?.monitoringStatus || 
          (isStarted && !isEnded ? 'Disconnected / Not Monitored' : 'Not Monitored');
        const monitoringConsent = res.monitoringConsent ?? res.data?.monitoringConsent ?? false;
        const activeSessionId = res.activeSessionId || res.data?.activeSessionId || null;

        setTodayStatus({
          hasStarted: isStarted,
          hasEnded: isEnded,
          canStartDay: !isStarted && !isEnded,
          canEndDay: isStarted && !isEnded,
          status: isEnded ? 'Completed' : isStarted ? 'Present' : 'Not Started',
          startTime,
          endTime,
          workLocation: res.workLocation || res.data?.workLocation || 'Office',
          locationVerificationStatus: res.locationVerificationStatus || res.data?.locationVerificationStatus || null,
          startDayLocation: res.startDayLocation || res.location || res.data?.startDayLocation || null,
          endDayLocation: res.endDayLocation || res.data?.endDayLocation || null,
          attendanceId: res.attendanceId || res.data?.attendanceId || null,
          monitoringStatus,
          monitoringConsent,
          activeSessionId,
          totalHours: res.data?.totalHours || 0,
          currentHours: res.data?.currentHours || 0,
          earnedAmount: res.data?.earnedAmount || 0,
          message: isEnded ? 'Workday completed!' : isStarted ? 'You are currently working.' : 'Ready to start your day!'
        });
      }
    } catch (error) {
      console.error('Error fetching today status:', error);
      setTodayStatus({
        hasStarted: false,
        hasEnded: false,
        canStartDay: true,
        canEndDay: false,
        status: 'Not Started',
        message: 'Ready to start your day!',
        monitoringStatus: 'Disconnected / Not Monitored',
        monitoringConsent: false,
        activeSessionId: null,
        currentHours: 0,
        totalHours: 0,
        earnedAmount: 0
      });
    } finally {
      setLoading(false);
    }
  };

  const fetchAttendanceHistory = async () => {
    try {
      const response = await api.get(`/attendance/user/${user.id}?limit=5`);
      if (response.success) {
        setAttendanceHistory(response.data.records || []);
      }
    } catch (error) {
      console.error('Error fetching attendance history:', error);
      // Mock data for demo
      setAttendanceHistory([
        { date: new Date(), hoursWorked: 8.5, statusDisplay: 'Present', isPresent: true },
        { date: new Date(Date.now() - 86400000), hoursWorked: 7.8, statusDisplay: 'Present', isPresent: true },
        { date: new Date(Date.now() - 172800000), hoursWorked: 4.2, statusDisplay: 'Half Day', isPresent: true },
        { date: new Date(Date.now() - 259200000), hoursWorked: 8.0, statusDisplay: 'Present', isPresent: true },
        { date: new Date(Date.now() - 345600000), hoursWorked: 0, statusDisplay: 'Absent', isPresent: false },
      ]);
    }
  };

  const fetchTodayProgress = async () => {
    try {
      const today = new Date().toISOString().split('T')[0];
      const response = await api.get(`/progress/user/${user.id}`);
      
      // Find today's progress
      const todayProgressData = response.find(p => {
        const progressDate = new Date(p.date).toISOString().split('T')[0];
        return progressDate === today;
      });
      
      setTodayProgress(todayProgressData);
      if (todayProgressData) {
        setProgressText(todayProgressData.notes || todayProgressData.achievements || '');
      }
    } catch (error) {
      console.error('Error fetching today progress:', error);
    }
  };

  const fetchTodayAim = async () => {
    try {
      setAimLoading(true);
      const response = await api.get(`/aims/today/${user.id}`);
      setTodayAim(response);
    } catch (error) {
      console.error('Error fetching today aim:', error);
      setTodayAim(null);
    } finally {
      setAimLoading(false);
    }
  };

  const fetchSalaryData = async () => {
    try {
      // This would fetch from the salary management system
      const response = await api.get(`/salary/user/${user.id}`);
      setSalaryData(response);
    } catch (error) {
      console.error('Error fetching salary data:', error);
      // Mock salary data
      setSalaryData({
        monthlyTarget: 8000,
        currentMonth: 6500,
        dailyRate: 258,
        hoursThisMonth: 160,
        daysWorked: 20,
        attendanceRate: 85
      });
    }
  };

  const getDeviceInfo = () => {
    const info = {
      deviceType: /Mobile|Android|iPhone|iPad/.test(navigator.userAgent) ? 'Mobile' : 'Desktop',
      browser: navigator.userAgent.split(' ').pop(),
      online: navigator.onLine,
      battery: null
    };

    // Get battery info if available
    if ('getBattery' in navigator) {
      navigator.getBattery().then(battery => {
        info.battery = Math.round(battery.level * 100);
        setDeviceInfo(info);
      });
    } else {
      setDeviceInfo(info);
    }
  };

  const getCurrentLocation = () => {
    return getFreshLocation({ maxAttempts: 1, timeout: 3000 });
  };

  const handleStartDay = async () => {
    setStartDayDialog(true); // This will show the location popup
  };

  const onStartDaySuccess = async (data) => {
    // Update status based on response
    setTodayStatus({
      ...todayStatus,
      hasStarted: true,
      canStartDay: false,
      canEndDay: true,
      status: 'Present',
      startTime: new Date(),
      message: 'Day started successfully! You are now working.',
      currentHours: 0,
      workLocation: data.workLocationType || data.workLocation || 'Remote',
      locationVerificationStatus: data.locationVerificationStatus || 'Pending'
    });

    // Refresh data
    await fetchTodayStatus();

    if (data?.aimReminder) {
      toast('🎯 Reminder: Your day started! Please set your Aim for today in the Set Aims tab.', {
        duration: 6000,
      });
    } else {
      // Refresh the entire page after successful start day
      setTimeout(() => {
        window.location.reload();
      }, 2000);
    }
  };

  const retryPendingLocationVerification = async (locationType = 'StartDay') => {
    if (!user?.id) return;
    setLocationRetryLoading(true);
    try {
      const currentLocation = await getFreshLocation();
      const response = await api.attendance.retryLocation(user.id, {
        ...currentLocation,
        locationType,
        attendanceId: todayStatus?.attendanceId
      });
      if (response.locationVerificationStatus === 'Pending') {
        toast(response.message || 'Location accuracy is insufficient. Retrying...', { duration: 5000 });
      } else {
        toast.success(response.message || 'Location verified.');
      }
      await fetchTodayStatus();
    } catch (error) {
      const message = error.code === 1
        ? 'Location permission is required for verification.'
        : error.response?.data?.error || error.message || 'Location verification could not be completed.';
      toast.error(message);
    } finally {
      setLocationRetryLoading(false);
    }
  };

  const handleEndDay = async () => {
    let locationToastId;
    try {
      setActionLoading(true);
      
      // Check if user has set progress for today (non-blocking soft reminder only)
      const hasProgressContent = todayProgress && (
        (todayProgress.notes && todayProgress.notes.trim() !== '') ||
        (todayProgress.achievements && todayProgress.achievements.trim() !== '') ||
        (todayProgress.blockers && todayProgress.blockers.trim() !== '')
      );
      
      if (!hasProgressContent) {
        toast("⚠️ Reminder: Today's daily progress was not updated. You will be asked for a reason at tomorrow's Start Day.", {
          duration: 6000,
          style: {
            background: '#fef3c7',
            color: '#92400e',
            border: '1px solid #fde68a',
          },
        });
      }
      
      locationToastId = toast.loading('Detecting your current location...');
      let locationData = {};
      try {
        locationData = await getFreshLocation();
      } catch (locError) {
        console.warn('Could not get location for end day:', locError);
        const message = locError.code === 1
          ? 'Location permission is required for verification. Ending day with location verification pending.'
          : 'Location accuracy is insufficient. Ending day with location verification pending.';
        toast.error(message, { id: locationToastId });
      }
      
      // The V1 employee agent detects the ended workday through the attendance
      // status poll. No V2 agent loopback call is made here.
      const response = await api.attendance.endDay(user.id, locationData);

      const isSuccess = response?.success || response?.data?.success;
      if (isSuccess) {
        const resData = response?.data?.data || response?.data || response;
        const totalHours = resData.hoursWorked || resData.totalHours || (resData.dailyReport?.totalAttendanceHours) || 0;
        const endDayLocation = response?.endDayLocation || resData.endDayLocation || null;
        
        // Update status
        setTodayStatus(prev => ({
          ...prev,
          hasEnded: true,
          canEndDay: false,
          status: 'Completed',
          endTime: resData.endTime || endDayLocation?.endDayTime || new Date(),
          totalHours: totalHours,
          monitoringStatus: 'Disconnected / Not Monitored',
          endDayLocation,
          earnedAmount: resData.earnedAmount || 0,
          message: `Day completed! You worked ${Number(totalHours).toFixed(1)} hours today.`
        }));

        toast.success(`✅ Day ended successfully! You worked ${Number(totalHours).toFixed(1)} hours.`, {
          duration: 4000,
          style: {
            background: '#dcfce7',
            color: '#166534',
            border: '1px solid #bbf7d0',
          },
        });

        // End-of-day summary: total worked, idle time, the payable figure
        // after the daily 1-hour idle concession and whether the day met
        // the 8h target — the same equation the salary report uses.
        const workSummary = response?.workSummary || resData.workSummary || null;
        if (workSummary && Number.isFinite(Number(workSummary.actualHours))) {
          const idleText = workSummary.idleMinutes > 0
            ? `${Math.floor(workSummary.idleMinutes / 60)}h ${Math.round(workSummary.idleMinutes % 60)}m idle (first 1h free${workSummary.countedIdleMinutes > 0 ? `, −${workSummary.idleDeductionHours}h deducted` : ', no deduction'})`
            : 'no idle time recorded';
          const otText = Number.isFinite(Number(workSummary.overtimeHours)) && workSummary.overtimeHours > 0
            ? ` · OT ${workSummary.overtimeHours}h (1.5×)`
            : '';
          const targetText = workSummary.meetsTarget
            ? `✅ ${workSummary.actualHours}h — at/above the 8h target`
            : `⚠️ ${workSummary.actualHours}h — below the 8h target`;
          toast(
            `Summary: worked ${workSummary.workedHours}h · ${idleText} · payable ${workSummary.actualHours}h${otText} · ${targetText}`,
            { duration: 8000 }
          );
        }
        if (endDayLocation?.verificationStatus === 'Pending' ||
            response?.endDayLocationVerificationStatus === 'Pending') {
          toast('Attendance recorded. Location verification pending.', { duration: 5000 });
        } else if (endDayLocation?.classification === 'Office') {
          toast.success('Office location verified — Blackhole Infiverse LLP.');
        } else if (endDayLocation?.classification === 'Remote') {
          toast.success('Remote location verified.');
        }
        
        // Refresh data
        await fetchTodayStatus();
        await fetchSalaryData();
      }
      
    } catch (error) {
      console.error('Error ending day:', error);
      const errorData = error.response?.data;
      
      if (errorData?.code === 'AIM_NOT_SET' || errorData?.code === 'AIM_NOT_COMPLETED' || errorData?.code === 'AIM_COMMENT_MISSING') {
        toast.error('🎯 ' + errorData.message);
        setAimCompletionDialog(true);
      } else if (errorData?.code === 'PROGRESS_NOT_SET') {
        toast.error('📝 ' + errorData.message);
        setProgressDialog(true);
      } else {
        const errorMessage = errorData?.error || error.message || 'Failed to end day';
        toast.error(errorMessage);
      }
    } finally {
      if (locationToastId) toast.dismiss(locationToastId);
      setActionLoading(false);
    }
  };

  const onAimCompleted = async (aimData) => {
    setTodayAim(aimData);
    await fetchTodayAim(); // Refresh aim data
    toast.success('Daily aim updated successfully!');
  };

  const handleSaveProgress = async () => {
    try {
      setProgressLoading(true);
      
      if (!progressText.trim()) {
        toast.error('Please enter your progress description');
        return;
      }

      const progressData = {
        user: user.id,
        // No task field for general daily progress
        progressPercentage: 50, // Default percentage
        notes: progressText,
        date: new Date()
      };

      if (todayProgress) {
        // Update existing progress
        await api.put(`/progress/${todayProgress._id}`, progressData);
        toast.success('Progress updated successfully!');
      } else {
        // Create new progress
        await api.post('/progress', progressData);
        toast.success('Progress saved successfully!');
      }
      
      // Refresh progress data
      await fetchTodayProgress();
      setProgressDialog(false);
      
    } catch (error) {
      console.error('Error saving progress:', error);
      toast.error('Failed to save progress');
    } finally {
      setProgressLoading(false);
    }
  };

  const formatTime = (date) => {
    return new Date(date).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  };

  const formatDuration = (hours) => {
    const h = Math.floor(hours);
    const m = Math.floor((hours % 1) * 60);
    return `${h}h ${m}m`;
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'Present': return 'from-green-500 to-emerald-600';
      case 'Completed': return 'from-blue-500 to-cyan-600';
      case 'Half Day': return 'from-yellow-500 to-orange-500';
      case 'Late': return 'from-orange-500 to-red-500';
      case 'Not Started': return 'from-gray-500 to-slate-600';
      default: return 'from-indigo-500 to-purple-600';
    }
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case 'Present': return Activity;
      case 'Completed': return CheckCircle;
      case 'Half Day': return Clock;
      case 'Late': return AlertCircle;
      case 'Not Started': return Timer;
      default: return Clock;
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="text-center"
        >
          <div className="relative">
            <div className="w-16 h-16 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin mx-auto"></div>
            <div className="absolute inset-0 flex items-center justify-center">
              <Clock className="w-6 h-6 text-blue-600" />
            </div>
          </div>
          <motion.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="mt-6 text-lg text-gray-600 font-medium"
          >
            Loading your workspace...
          </motion.p>
        </motion.div>
      </div>
    );
  }

  const StatusIcon = getStatusIcon(todayStatus?.status);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 p-6">
      <div className="max-w-7xl mx-auto space-y-8">
        
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center"
        >
          <h1 className="text-4xl font-bold bg-gradient-to-r from-blue-600 via-purple-600 to-indigo-600 bg-clip-text text-transparent mb-2">
            Start Day - Integrated Workspace
          </h1>
          <p className="text-gray-600 text-lg">Track attendance, manage progress, and monitor earnings</p>
        </motion.div>

        {/* Current Time Display */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="text-center mb-8"
        >
          <div className="inline-block bg-white rounded-2xl shadow-lg border border-gray-200 p-6">
            <div className="text-5xl font-bold text-gray-900 mb-2 font-mono">
              {currentTime.toLocaleTimeString('en-US', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
              })}
            </div>
            <div className="text-lg text-gray-600">
              {formatDate(currentTime)}
            </div>
          </div>
        </motion.div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Main Status Card */}
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.2 }}
            className="lg:col-span-2"
          >
            <Card className="bg-white shadow-xl border-0 overflow-hidden">
              <div className={`h-2 bg-gradient-to-r ${getStatusColor(todayStatus?.status)}`}></div>
              
              <CardHeader className="pb-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-4">
                    <div className={`p-3 rounded-full bg-gradient-to-r ${getStatusColor(todayStatus?.status)}`}>
                      <StatusIcon className="w-8 h-8 text-white" />
                    </div>
                    <div>
                      <CardTitle className="text-2xl font-bold text-gray-900">
                        Today's Status
                      </CardTitle>
                      <CardDescription className="text-lg text-gray-600">
                        {todayStatus?.message || 'Ready to start your day!'}
                      </CardDescription>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge 
                      className={`px-4 py-2 text-lg font-semibold bg-gradient-to-r ${getStatusColor(todayStatus?.status)} text-white border-0`}
                    >
                      {todayStatus?.status || 'Not Started'}
                    </Badge>

                    {todayStatus?.hasStarted && !todayStatus?.hasEnded && (
                      <Badge
                        variant="outline"
                        className={`px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 ${
                          todayStatus.monitoringStatus === 'Active'
                            ? 'border-emerald-500/50 bg-emerald-50 text-emerald-800'
                            : 'border-amber-500/50 bg-amber-50 text-amber-900 shadow-sm'
                        }`}
                      >
                        {todayStatus.monitoringStatus === 'Active' ? (
                          <>
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                            <span>Monitoring: Active</span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                            <span>Disconnected / Not Monitored</span>
                          </>
                        )}
                      </Badge>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-6">
                {todayStatus?.hasStarted && (
                  <div className={`p-3.5 rounded-xl border text-sm flex items-center justify-between gap-3 ${
                    todayStatus.locationVerificationStatus === 'Pending'
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  }`}>
                    <span>
                      {todayStatus.locationVerificationStatus === 'Pending'
                        ? 'Attendance recorded. Location verification pending.'
                        : todayStatus.locationVerificationStatus === 'Verified' && todayStatus.workLocation === 'Office'
                          ? 'Office location verified — Blackhole Infiverse LLP.'
                          : todayStatus.locationVerificationStatus === 'Verified'
                            ? 'Remote location verified.'
                            : 'Location verification status unavailable.'}
                    </span>
                    {todayStatus.locationVerificationStatus === 'Pending' && !todayStatus.hasEnded && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={retryPendingLocationVerification}
                        disabled={locationRetryLoading}
                      >
                        {locationRetryLoading ? 'Detecting your current location...' : 'Retry verification'}
                      </Button>
                    )}
                  </div>
                )}
                {todayStatus?.hasEnded && todayStatus.endDayLocation?.verificationStatus === 'Pending' && (
                  <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm flex items-center justify-between gap-3">
                    <div>
                      <p>End Day location verification is pending.</p>
                      {todayStatus.endDayLocation.verificationAttempts?.length > 0 && (
                        <p className="mt-1 text-xs">
                          Latest retry captured {formatTime(todayStatus.endDayLocation.verificationAttempts.slice(-1)[0].timestamp)}.
                          Its reading is recorded separately from the original End Day location.
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => retryPendingLocationVerification('EndDay')}
                      disabled={locationRetryLoading}
                    >
                      {locationRetryLoading ? 'Detecting your current location...' : 'Retry End Day verification'}
                    </Button>
                  </div>
                )}
                {/* Decoupled Monitoring Notice (Milestone 3 - F11) */}
                {todayStatus?.hasStarted && !todayStatus?.hasEnded && todayStatus?.monitoringStatus === 'Disconnected / Not Monitored' && (
                  <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-semibold text-amber-900">
                        Attendance Active • Desktop Telemetry Disconnected
                      </p>
                      <p className="text-amber-800 text-[11px] leading-relaxed">
                        Your workday attendance continues to record accurately. The desktop monitoring agent is currently offline or unmonitored. Application metrics are paused until the Niyantran Desktop Agent is connected.
                      </p>
                    </div>
                  </div>
                )}
                {/* Time Information */}
                {todayStatus?.hasStarted && (
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="grid grid-cols-1 md:grid-cols-3 gap-4"
                  >
                    <div className="text-center p-4 bg-gradient-to-br from-blue-50 to-blue-100 rounded-xl border border-blue-200">
                      <Clock className="w-8 h-8 text-blue-600 mx-auto mb-2" />
                      <p className="text-sm text-gray-600 font-medium">Start Time</p>
                      <p className="text-lg font-bold text-gray-900">
                        {formatTime(todayStatus.startTime)}
                      </p>
                    </div>
                    
                    {todayStatus.hasEnded ? (
                      <div className="text-center p-4 bg-gradient-to-br from-green-50 to-green-100 rounded-xl border border-green-200">
                        <CheckCircle className="w-8 h-8 text-green-600 mx-auto mb-2" />
                        <p className="text-sm text-gray-600 font-medium">End Time</p>
                        <p className="text-lg font-bold text-gray-900">
                          {formatTime(todayStatus.endTime)}
                        </p>
                      </div>
                    ) : (
                      <div className="text-center p-4 bg-gradient-to-br from-orange-50 to-orange-100 rounded-xl border border-orange-200">
                        <Timer className="w-8 h-8 text-orange-600 mx-auto mb-2" />
                        <p className="text-sm text-gray-600 font-medium">Current Hours</p>
                        <p className="text-lg font-bold text-gray-900">
                          {formatDuration(todayStatus.currentHours || 0)}
                        </p>
                      </div>
                    )}

                    <div className="text-center p-4 bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl border border-purple-200">
                      <DollarSign className="w-8 h-8 text-purple-600 mx-auto mb-2" />
                      <p className="text-sm text-gray-600 font-medium">Earned Today</p>
                      <p className="text-lg font-bold text-gray-900">
                        ₹{Math.round((todayStatus.earnedAmount || 0) * 100) / 100}
                      </p>
                    </div>
                  </motion.div>
                )}
                {todayStatus?.hasStarted && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm">
                      <p className="font-semibold text-blue-900">Start Day: {formatTime(todayStatus.startTime)}</p>
                      <p className="mt-1 text-blue-800">
                        {todayStatus.workLocation === 'Office'
                          ? 'Blackhole Infiverse LLP (Office)'
                          : todayStatus.locationVerificationStatus === 'Pending'
                            ? 'Location verification pending'
                            : `${todayStatus.startDayLocation?.displayLocation || todayStatus.startDayLocation?.address || 'Remote location'} (WFH/Remote)`}
                      </p>
                    </div>
                    {todayStatus.hasEnded && (
                      <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm">
                        <p className="font-semibold text-green-900">End Day: {formatTime(todayStatus.endTime)}</p>
                        <p className="mt-1 text-green-800">
                          {todayStatus.endDayLocation?.classification === 'Office'
                            ? 'Blackhole Infiverse LLP (Office)'
                            : todayStatus.endDayLocation?.verificationStatus === 'Pending'
                              ? 'Location verification pending'
                              : `${todayStatus.endDayLocation?.displayLocation || todayStatus.endDayLocation?.address || 'Remote location'} (WFH/Remote)`}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Progress Requirement Notice */}
                {todayStatus?.hasStarted && !todayStatus?.hasEnded && (
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 rounded-lg p-4"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-3">
                        <AlertCircle className="w-6 h-6 text-amber-600" />
                        <div>
                          <h4 className="font-semibold text-amber-900">Progress Required</h4>
                          <p className="text-sm text-amber-700">
                            {todayProgress && (
                              (todayProgress.notes && todayProgress.notes.trim()) ||
                              (todayProgress.achievements && todayProgress.achievements.trim()) ||
                              (todayProgress.blockers && todayProgress.blockers.trim())
                            ) ? 'Progress set ✓' : 'You must set your daily progress before ending your work day.'}
                          </p>
                        </div>
                      </div>
                      <Dialog open={progressDialog} onOpenChange={setProgressDialog}>
                        <DialogTrigger asChild>
                          <Button variant="outline" size="sm" className="border-amber-300 text-amber-700 hover:bg-amber-50">
                            <Edit3 className="w-4 h-4 mr-2" />
                            {todayProgress ? 'Edit Progress' : 'Set Progress'}
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="sm:max-w-md">
                          <DialogHeader>
                            <DialogTitle>Daily Progress</DialogTitle>
                            <DialogDescription>
                              Describe what you accomplished or plan to accomplish today.
                            </DialogDescription>
                          </DialogHeader>
                          <div className="space-y-4">
                            <Textarea
                              placeholder="Enter your daily progress, achievements, or tasks completed..."
                              value={progressText}
                              onChange={(e) => setProgressText(e.target.value)}
                              rows={4}
                              className="resize-none"
                            />
                            <div className="flex justify-end space-x-2">
                              <Button
                                variant="outline"
                                onClick={() => setProgressDialog(false)}
                                disabled={progressLoading}
                              >
                                Cancel
                              </Button>
                              <Button
                                onClick={handleSaveProgress}
                                disabled={progressLoading || !progressText.trim()}
                              >
                                {progressLoading ? (
                                  <div className="flex items-center">
                                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin mr-2"></div>
                                    Saving...
                                  </div>
                                ) : (
                                  <div className="flex items-center">
                                    <Save className="w-4 h-4 mr-2" />
                                    Save Progress
                                  </div>
                                )}
                              </Button>
                            </div>
                          </div>
                        </DialogContent>
                      </Dialog>
                    </div>
                  </motion.div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-col sm:flex-row gap-4 justify-center">
                  {todayStatus?.canStartDay && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ delay: 0.3 }}
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                    >
                      <Button
                        onClick={handleStartDay}
                        disabled={actionLoading || locationLoading}
                        className="w-full sm:w-auto px-8 py-4 text-lg font-semibold bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 shadow-lg hover:shadow-xl transition-all duration-300"
                      >
                        {actionLoading || locationLoading ? (
                          <div className="flex items-center">
                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin mr-2"></div>
                            {locationLoading ? 'Getting Location...' : 'Starting Day...'}
                          </div>
                        ) : (
                          <div className="flex items-center">
                            <Play className="w-6 h-6 mr-2" />
                            Start Day
                          </div>
                        )}
                      </Button>
                    </motion.div>
                  )}

                  {todayStatus?.canEndDay && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ delay: 0.4 }}
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                    >
                      <Button
                        onClick={handleEndDay}
                        disabled={actionLoading}
                        className="w-full sm:w-auto px-8 py-4 text-lg font-semibold bg-gradient-to-r from-red-500 to-pink-600 hover:from-red-600 hover:to-pink-700 shadow-lg hover:shadow-xl transition-all duration-300"
                      >
                        {actionLoading ? (
                          <div className="flex items-center">
                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin mr-2"></div>
                            Ending Day...
                          </div>
                        ) : (
                          <div className="flex items-center">
                            <Square className="w-6 h-6 mr-2" />
                            End Day
                          </div>
                        )}
                      </Button>
                    </motion.div>
                  )}
                </div>

                {/* Progress Bar for Working Hours */}
                {todayStatus?.hasStarted && !todayStatus?.hasEnded && (
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.5 }}
                    className="space-y-3"
                  >
                    <div className="flex justify-between text-sm text-gray-600 font-medium">
                      <span>Progress towards 8 hours</span>
                      <span>{formatDuration(todayStatus.currentHours || 0)} / 8h</span>
                    </div>
                    <div className="w-full bg-gray-200 rounded-full h-4 overflow-hidden">
                      <motion.div 
                        initial={{ width: 0 }}
                        animate={{ 
                          width: `${Math.min((todayStatus.currentHours || 0) / 8 * 100, 100)}%` 
                        }}
                        transition={{ duration: 1, ease: "easeOut" }}
                        className="bg-gradient-to-r from-blue-500 to-purple-600 h-4 rounded-full"
                      ></motion.div>
                    </div>
                  </motion.div>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* Side Panel */}
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.3 }}
            className="space-y-6"
          >
            
            {/* Quick Stats */}
            <Card className="bg-white shadow-lg border-0">
              <CardHeader>
                <CardTitle className="flex items-center text-lg">
                  <BarChart3 className="w-5 h-5 mr-2 text-blue-600" />
                  Quick Stats
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between p-3 bg-gradient-to-r from-blue-50 to-blue-100 rounded-lg border border-blue-200">
                  <div className="flex items-center space-x-2">
                    <Activity className="w-5 h-5 text-blue-600" />
                    <span className="text-sm font-medium text-gray-700">Status</span>
                  </div>
                  <Badge variant="outline" className="border-blue-300 text-blue-700">
                    {todayStatus?.status || 'Not Started'}
                  </Badge>
                </div>

                <div className="flex items-center justify-between p-3 bg-gradient-to-r from-slate-50 to-slate-100 rounded-lg border border-slate-200">
                  <div className="flex items-center space-x-2">
                    <Activity className="w-5 h-5 text-indigo-600" />
                    <span className="text-sm font-medium text-gray-700">Telemetry Status</span>
                  </div>
                  <Badge 
                    variant="outline" 
                    className={`text-xs font-medium ${
                      todayStatus?.monitoringStatus === 'Active'
                        ? 'border-emerald-400 text-emerald-700 bg-emerald-50'
                        : 'border-amber-400 text-amber-800 bg-amber-50'
                    }`}
                  >
                    {todayStatus?.monitoringStatus || 'Disconnected / Not Monitored'}
                  </Badge>
                </div>

                <div className="flex items-center justify-between p-3 bg-gradient-to-r from-green-50 to-green-100 rounded-lg border border-green-200">
                  <div className="flex items-center space-x-2">
                    <Clock className="w-5 h-5 text-green-600" />
                    <span className="text-sm font-medium text-gray-700">Hours Today</span>
                  </div>
                  <span className="font-bold text-green-700">
                    {formatDuration(todayStatus?.totalHours || todayStatus?.currentHours || 0)}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 bg-gradient-to-r from-purple-50 to-purple-100 rounded-lg border border-purple-200">
                  <div className="flex items-center space-x-2">
                    <DollarSign className="w-5 h-5 text-purple-600" />
                    <span className="text-sm font-medium text-gray-700">Earnings</span>
                  </div>
                  <span className="font-bold text-purple-700">
                    ₹{Math.round((todayStatus?.earnedAmount || 0) * 100) / 100}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 bg-gradient-to-r from-orange-50 to-orange-100 rounded-lg border border-orange-200">
                  <div className="flex items-center space-x-2">
                    <FileText className="w-5 h-5 text-orange-600" />
                    <span className="text-sm font-medium text-gray-700">Progress</span>
                  </div>
                  <span className="font-bold text-orange-700">
                    {todayProgress && (
                      (todayProgress.notes && todayProgress.notes.trim()) ||
                      (todayProgress.achievements && todayProgress.achievements.trim()) ||
                      (todayProgress.blockers && todayProgress.blockers.trim())
                    ) ? 'Set ✓' : 'Pending'}
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* Salary Overview */}
            {salaryData && (
              <Card className="bg-white shadow-lg border-0">
                <CardHeader>
                  <CardTitle className="flex items-center text-lg">
                    <DollarSign className="w-5 h-5 mr-2 text-green-600" />
                    Salary Overview
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600">Monthly Target</span>
                    <span className="font-medium">₹{salaryData.monthlyTarget?.toLocaleString()}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600">Current Month</span>
                    <span className="font-medium text-green-600">₹{salaryData.currentMonth?.toLocaleString()}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600">Daily Rate</span>
                    <span className="font-medium">₹{salaryData.dailyRate}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600">Attendance Rate</span>
                    <span className="font-medium">{salaryData.attendanceRate}%</span>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Device Info */}
            <Card className="bg-white shadow-lg border-0">
              <CardHeader>
                <CardTitle className="flex items-center text-lg">
                  <Smartphone className="w-5 h-5 mr-2 text-gray-600" />
                  Device Info
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <div className="flex items-center space-x-2">
                    <Smartphone className="w-4 h-4 text-gray-500" />
                    <span className="text-gray-600">Device</span>
                  </div>
                  <span className="font-medium">{deviceInfo?.deviceType || 'Unknown'}</span>
                </div>
                
                <div className="flex items-center justify-between text-sm">
                  <div className="flex items-center space-x-2">
                    <Wifi className={`w-4 h-4 ${deviceInfo?.online ? 'text-green-500' : 'text-red-500'}`} />
                    <span className="text-gray-600">Connection</span>
                  </div>
                  <span className={`font-medium ${deviceInfo?.online ? 'text-green-600' : 'text-red-600'}`}>
                    {deviceInfo?.online ? 'Online' : 'Offline'}
                  </span>
                </div>
                
                {deviceInfo?.battery && (
                  <div className="flex items-center justify-between text-sm">
                    <div className="flex items-center space-x-2">
                      <Battery className="w-4 h-4 text-gray-500" />
                      <span className="text-gray-600">Battery</span>
                    </div>
                    <span className="font-medium">{deviceInfo.battery}%</span>
                  </div>
                )}

                {location && (
                  <div className="flex items-center justify-between text-sm">
                    <div className="flex items-center space-x-2">
                      <MapPin className="w-4 h-4 text-green-500" />
                      <span className="text-gray-600">Location</span>
                    </div>
                    <Badge variant="outline" className="text-xs border-green-300 text-green-700">
                      Verified ±{Math.round(location.accuracy)}m
                    </Badge>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Recent History */}
            <Card className="bg-white shadow-lg border-0">
              <CardHeader>
                <CardTitle className="flex items-center text-lg">
                  <Calendar className="w-5 h-5 mr-2 text-indigo-600" />
                  Recent History
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {attendanceHistory.slice(0, 5).map((record, index) => (
                  <div key={index} className="flex items-center justify-between p-2 rounded-lg bg-gray-50 border border-gray-200">
                    <div className="flex items-center space-x-2">
                      <div className={`w-3 h-3 rounded-full ${
                        record.isPresent ? 'bg-green-500' : 'bg-red-500'
                      }`}></div>
                      <span className="text-sm text-gray-600">
                        {formatDate(record.date)}
                      </span>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-medium text-gray-900">
                        {record.hoursWorked}h
                      </div>
                      <div className="text-xs text-gray-500">
                        {record.statusDisplay}
                      </div>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </motion.div>
        </div>
      </div>

      {/* Enhanced Start Day Dialog */}
      <EnhancedStartDayDialog
        isOpen={startDayDialog}
        onClose={() => setStartDayDialog(false)}
        onSuccess={onStartDaySuccess}
        onStartDay={onStartDaySuccess}
        user={user}
      />

      {/* Enhanced Aim Completion Dialog */}
      <EnhancedAimCompletionDialog
        isOpen={aimCompletionDialog}
        onClose={() => setAimCompletionDialog(false)}
        onAimCompleted={onAimCompleted}
        user={user}
        todayAim={todayAim}
        workLocation={todayStatus?.workLocation || 'Office'}
      />
    </div>
  );
};

export default StartDay;