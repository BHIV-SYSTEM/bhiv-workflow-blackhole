"use client"

import { useState, useEffect, useMemo } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card"
import { Button } from "../components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/ui/tooltip"
import { Plus, Loader2, FileText, Bell, AlertCircle, ClipboardCheck, BarChart3, CheckCircle2, Clock, Activity, ListTodo, TrendingUp, TrendingDown } from 'lucide-react'
import { CreateTaskDialog } from "../components/tasks/create-task-dialog"
import { DepartmentStats } from "../components/dashboard/department-stats"
import { DepartmentDetails } from "../components/departments/DepartmentDetails"
import { TasksOverview } from "../components/dashboard/tasks-overview"
import { AIInsights } from "../components/dashboard/ai-insights"
import { RecentActivity } from "../components/dashboard/recent-activity"
import { ProcurementAlerts } from "../components/dashboard/procurement-alerts"
import { api } from "../lib/api"
import { useToast } from "../hooks/use-toast"
import { useAuth } from "../context/auth-context"
import { isFloorManagerOrAbove } from "../lib/roles"
import AdminChatbot from "../components/admin/admin-chatbot"
import { AdminReportDialog } from "../components/admin/AdminReportDialog"
import OverdueTasks from "../components/admin/OverdueTasks"
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, Cell, LineChart, Line } from "recharts"



function Dashboard() {
  const { toast } = useToast()
  const { user } = useAuth()
  const [isCreateTaskOpen, setIsCreateTaskOpen] = useState(false)
  const [stats, setStats] = useState({
    totalTasks: 0,
    completedTasks: 0,
    inProgressTasks: 0,
    pendingTasks: 0,
    testerApprovalCount: 0,
    totalTasksChange: 0,
    completedTasksChange: 0,
    inProgressTasksChange: 0,
    pendingTasksChange: 0,
  })
  const [isLoading, setIsLoading] = useState(true)
  const [isSendingReminders, setIsSendingReminders] = useState(false)
  const [isSendingAimReminders, setIsSendingAimReminders] = useState(false)
  const [selectedDepartment, setSelectedDepartment] = useState(null)
  const [showReportDialog, setShowReportDialog] = useState(false)
  const [showOverdueTasksDialog, setShowOverdueTasksDialog] = useState(false)
  const [testedTaskRows, setTestedTaskRows] = useState([])
  const [isFeedLoading, setIsFeedLoading] = useState(true)

  const isAdmin = isFloorManagerOrAbove(user)

  const handleDepartmentSelect = (department) => {
    setSelectedDepartment(department)
  }

  const handleBackToDashboard = () => {
    setSelectedDepartment(null)
  }

  useEffect(() => {
    const fetchDashboardData = async () => {
      try {
        setIsLoading(true)
        const dashboardStats = await api.dashboard.getStats()
        setStats(dashboardStats)
      } catch (error) {
        console.error("Error fetching dashboard stats:", error)
        toast({
          title: "Error",
          description: "Failed to load dashboard statistics",
          variant: "destructive",
        })
      } finally {
        setIsLoading(false)
      }

      // Load tester feed separately — don't block the page
      if (isAdmin) {
        try {
          const testedRows = await api.tester.getTestedTasksFeed()
          setTestedTaskRows(Array.isArray(testedRows) ? testedRows : [])
        } catch (error) {
          console.error("Error fetching tester feed:", error)
        } finally {
          setIsFeedLoading(false)
        }
      } else {
        setIsFeedLoading(false)
      }
    }

    fetchDashboardData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleBroadcastReminders = async () => {
    try {
      setIsSendingReminders(true)
      const result = await api.notifications.broadcastReminders()
      
      // Show detailed success message
      const alertCount = result.alertsCreated || 0
      const userCount = result.usersNotified || 0
      
      toast({
        title: "✅ Broadcast Alerts Sent Successfully!",
        description: `Sent ${alertCount} alert${alertCount !== 1 ? 's' : ''} to ${userCount} user${userCount !== 1 ? 's' : ''}. Users will see alerts in their header notification bell (🔺).`,
        variant: "success",
        duration: 5000,
      })
    } catch (error) {
      console.error("Error sending reminders:", error)
      toast({
        title: "Error",
        description: error.response?.data?.message || "Failed to send reminder alerts",
        variant: "destructive",
      })
    } finally {
      setIsSendingReminders(false)
    }
  }

  const handleGenerateReports = () => {
    setShowReportDialog(true)
  }
  const handleBroadcastAimReminders = async () => {
    try {
      setIsSendingAimReminders(true)
      const result = await api.notifications.broadcastAimReminders()
      
      // Show detailed success message
      const alertCount = result.alertsCreated || 0
      const userCount = result.usersNotified || 0
      
      toast({
        title: "✅ Aim Reminder Alerts Sent Successfully!",
        description: `Sent ${alertCount} alert${alertCount !== 1 ? 's' : ''} to ${userCount} user${userCount !== 1 ? 's' : ''}. Users will see alerts in their header notification bell (🔺) to set their daily aims.`,
        variant: "success",
        duration: 5000,
      })
    } catch (error) {
      console.error("Error sending aim reminders:", error)
      toast({
        title: "Error",
        description: error.response?.data?.message || "Failed to send aim reminder alerts",
        variant: "destructive",
      })
    } finally {
      setIsSendingAimReminders(false)
    }
  }

  const testingTrendData = useMemo(() => {
    const days = 7
    const now = new Date()
    const buckets = []
    for (let i = days - 1; i >= 0; i--) {
      const date = new Date(now)
      date.setDate(now.getDate() - i)
      const key = date.toISOString().slice(0, 10)
      buckets.push({
        key,
        label: date.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit" }),
        tested: 0,
      })
    }

    const map = new Map(buckets.map((b) => [b.key, b]))
    testedTaskRows.forEach((row) => {
      const rawDate = row?.submission?.createdAt || row?.submission?.updatedAt || row?.evaluation?.updatedAt
      if (!rawDate) return
      const key = new Date(rawDate).toISOString().slice(0, 10)
      if (map.has(key)) {
        map.get(key).tested += 1
      }
    })

    return buckets
  }, [testedTaskRows])

  const testingStatusData = useMemo(() => {
    let waiting = 0
    let approved = 0
    let rejected = 0

    testedTaskRows.forEach((row) => {
      const verdict = row?.evaluation?.finalVerdict
      if (!verdict) {
        waiting += 1
        return
      }
      if (verdict === "APPROVED" || verdict === "APPROVED WITH MINOR FIXES") {
        approved += 1
        return
      }
      if (verdict === "REJECTED" || verdict === "REVISION REQUIRED") {
        rejected += 1
        return
      }
      waiting += 1
    })

    return [
      { status: "Waiting", count: waiting, color: "#f59e0b" },
      { status: "Approved", count: approved, color: "#22c55e" },
      { status: "Rejected", count: rejected, color: "#ef4444" },
    ]
  }, [testedTaskRows])
  

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-[80vh]">
        <div className="flex flex-col items-center gap-2">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p>Loading dashboard...</p>
        </div>
      </div>
    )
  }

  // Show department details if a department is selected
  if (selectedDepartment) {
    return (
      <DepartmentDetails 
        department={selectedDepartment} 
        onBack={handleBackToDashboard} 
      />
    )
  }

  return (
    <div className="w-full min-w-0 space-y-6 animate-fade-in">
      {/* Header Section */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Dashboard
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Welcome back! Here&apos;s an overview of your team&apos;s workflow and task health.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full xl:w-auto xl:justify-end">
          <Button
            size="sm"
            onClick={() => setIsCreateTaskOpen(true)}
            className="h-9 gradient-primary text-primary-foreground shadow-sm hover:opacity-95 transition-opacity"
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Create New Task
          </Button>

          {isAdmin && (
            <>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleBroadcastReminders}
                      disabled={isSendingReminders}
                      className="h-9 bg-card border-border/80 hover:bg-muted/60"
                    >
                      {isSendingReminders ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" data-spinner="true" />
                      ) : (
                        <Bell className="mr-1.5 h-4 w-4 text-primary" />
                      )}
                      Task Reminders
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    <p className="font-semibold">Broadcast Task Completion Alerts</p>
                    <p className="text-xs mt-1">Sends alerts to all users with incomplete tasks.</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>

              <Button
                size="sm"
                variant="outline"
                onClick={handleGenerateReports}
                className="h-9 bg-card border-border/80 hover:bg-muted/60"
              >
                <FileText className="mr-1.5 h-4 w-4 text-sky-500" />
                Generate Reports
              </Button>

              <Button
                size="sm"
                onClick={() => setShowOverdueTasksDialog(true)}
                className="h-9 bg-red-600 hover:bg-red-700 text-white shadow-sm"
              >
                <AlertCircle className="mr-1.5 h-4 w-4" />
                Overdue Tasks
              </Button>
            </>
          )}

          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleBroadcastAimReminders}
                  disabled={isSendingAimReminders}
                  className="h-9 bg-card border-border/80 hover:bg-muted/60"
                >
                  {isSendingAimReminders ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" data-spinner="true" />
                  ) : (
                    <Bell className="mr-1.5 h-4 w-4 text-amber-500" />
                  )}
                  Aim Reminders
                </Button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                <p className="font-semibold">Broadcast Daily Aims Reminder</p>
                <p className="text-xs mt-1">Prompts all users to set their daily aims.</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>

      {/* Unified KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        <Card className="bg-card border-border/70 border-l-4 border-l-emerald-500 shadow-sm hover:shadow-md transition-shadow min-w-0">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground truncate">
                Total Tasks
              </span>
              <div className="w-9 h-9 rounded-lg bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
                <ListTodo className="h-4 w-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-foreground mt-2 tabular-nums">
              {stats.totalTasks}
            </div>
            <div className={`mt-1.5 flex items-center gap-1 text-xs font-medium tabular-nums ${
              stats.totalTasksChange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
            }`}>
              {stats.totalTasksChange >= 0 ? <TrendingUp className="h-3.5 w-3.5 shrink-0" /> : <TrendingDown className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">{stats.totalTasksChange >= 0 ? '+' : ''}{stats.totalTasksChange}% vs last month</span>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card border-border/70 border-l-4 border-l-green-500 shadow-sm hover:shadow-md transition-shadow min-w-0">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground truncate">
                Completed
              </span>
              <div className="w-9 h-9 rounded-lg bg-green-500/10 text-green-500 flex items-center justify-center shrink-0">
                <CheckCircle2 className="h-4 w-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-foreground mt-2 tabular-nums">
              {stats.completedTasks}
            </div>
            <div className={`mt-1.5 flex items-center gap-1 text-xs font-medium tabular-nums ${
              stats.completedTasksChange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
            }`}>
              {stats.completedTasksChange >= 0 ? <TrendingUp className="h-3.5 w-3.5 shrink-0" /> : <TrendingDown className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">{stats.completedTasksChange >= 0 ? '+' : ''}{stats.completedTasksChange}% from last month</span>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card border-border/70 border-l-4 border-l-amber-500 shadow-sm hover:shadow-md transition-shadow min-w-0">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground truncate">
                In Progress
              </span>
              <div className="w-9 h-9 rounded-lg bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
                <Clock className="h-4 w-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-foreground mt-2 tabular-nums">
              {stats.inProgressTasks}
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground truncate tabular-nums">
              {stats.inProgressTasksChange > 0 ? '+' : ''}{stats.inProgressTasksChange} tasks since yesterday
            </p>
          </CardContent>
        </Card>

        <Card className="bg-card border-border/70 border-l-4 border-l-sky-500 shadow-sm hover:shadow-md transition-shadow min-w-0">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground truncate">
                Pending Tasks
              </span>
              <div className="w-9 h-9 rounded-lg bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                <Activity className="h-4 w-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-foreground mt-2 tabular-nums">
              {stats.pendingTasks}
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground truncate tabular-nums">
              {stats.pendingTasksChange > 0 ? '+' : ''}{stats.pendingTasksChange} tasks since yesterday
            </p>
          </CardContent>
        </Card>

        <Card className="bg-card border-border/70 border-l-4 border-l-violet-500 shadow-sm hover:shadow-md transition-shadow min-w-0 sm:col-span-2 lg:col-span-1">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground truncate">
                Tested Approved
              </span>
              <div className="w-9 h-9 rounded-lg bg-violet-500/10 text-violet-500 flex items-center justify-center shrink-0">
                <ClipboardCheck className="h-4 w-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-foreground mt-2 tabular-nums">
              {stats.testerApprovalCount || 0}
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground truncate">
              Approved + minor fixes
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Procurement Alerts for Admins */}
      {isAdmin && <ProcurementAlerts />}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        <div className="min-w-0">
          <DepartmentStats onDepartmentSelect={handleDepartmentSelect} />
        </div>
        <div className="min-w-0">
          <TasksOverview />
        </div>
        <div className="min-w-0 md:col-span-2 xl:col-span-1">
          <AIInsights />
        </div>
      </div>

      {isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="bg-card border-border/70 shadow-sm min-w-0">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-primary" />
                Time-wise Testing Trend (Last 7 Days)
              </CardTitle>
            </CardHeader>
            <CardContent>
              {isFeedLoading ? (
                <div className="h-[260px] flex items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" data-spinner="true" />
                </div>
              ) : (
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={testingTrendData} margin={{ top: 10, right: 16, left: -12, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="label" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis allowDecimals={false} stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <RechartsTooltip
                        formatter={(value) => [value, "Tested"]}
                        contentStyle={{
                          backgroundColor: "hsl(var(--popover))",
                          borderColor: "hsl(var(--border))",
                          borderRadius: "0.5rem",
                          color: "hsl(var(--popover-foreground))",
                          fontSize: "12px",
                        }}
                      />
                      <Line type="monotone" dataKey="tested" stroke="#3b82f6" strokeWidth={2.5} dot={{ r: 4, fill: "#3b82f6" }} activeDot={{ r: 6 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="bg-card border-border/70 shadow-sm min-w-0">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-primary" />
                Testing Status (Waiting / Rejected / Approved)
              </CardTitle>
            </CardHeader>
            <CardContent>
              {isFeedLoading ? (
                <div className="h-[260px] flex items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" data-spinner="true" />
                </div>
              ) : (
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={testingStatusData} margin={{ top: 10, right: 16, left: -12, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="status" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis allowDecimals={false} stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <RechartsTooltip
                        formatter={(value) => [value, "Tasks"]}
                        contentStyle={{
                          backgroundColor: "hsl(var(--popover))",
                          borderColor: "hsl(var(--border))",
                          borderRadius: "0.5rem",
                          color: "hsl(var(--popover-foreground))",
                          fontSize: "12px",
                        }}
                      />
                      <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={56}>
                        {testingStatusData.map((entry) => (
                          <Cell key={entry.status} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <CreateTaskDialog open={isCreateTaskOpen} onOpenChange={setIsCreateTaskOpen} />
      
      {/* Admin Report Dialog */}
      {isAdmin && (
        <AdminReportDialog 
          open={showReportDialog} 
          onOpenChange={setShowReportDialog} 
        />
      )}
      
      {/* Admin Chatbot - Available for all users */}
      {isAdmin && <AdminChatbot />}
      
      {/* Overdue Tasks Dialog */}
      {isAdmin && (
        <OverdueTasks 
          open={showOverdueTasksDialog} 
          onOpenChange={setShowOverdueTasksDialog} 
        />
      )}
    </div>
  )
}

export default Dashboard