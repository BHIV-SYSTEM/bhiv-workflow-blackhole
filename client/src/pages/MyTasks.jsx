"use client"

import { useState, useEffect, useMemo, useCallback } from "react"
import { useNavigate } from "react-router-dom"
import { Card, CardContent } from "../components/ui/card"
import { Button } from "../components/ui/button"
import { Badge } from "../components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs"
import { Progress } from "../components/ui/progress"
import { Input } from "../components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select"
import { getTaskStatusBadgeClass, getTaskStatusLabel, isTaskClosedOrCompleted } from "../lib/taskStatus"
import {
  Loader2,
  CheckCircle,
  Calendar,
  Github,
  ExternalLink,
  Search,
  RefreshCw,
  Eye,
  ListTodo,
  CheckSquare,
  Timer,
  MessageSquarePlus,
  ShieldCheck,
  Lock,
  PlayCircle,
  AlertTriangle,
  MessageSquare,
  TrendingUp,
  Pencil,
  X,
  Package,
} from "lucide-react"
import { useToast } from "../hooks/use-toast"
import { useAuth } from "../context/auth-context"
import { API_URL, getAuthToken } from "@/lib/api"
import { formatDate } from "@/lib/dateFormat"
import axios from "axios"
import { TaskSubmissionDialog } from "../components/tasks/task-submission-dialog"
import { TaskIntakeDialog } from "../components/tasks/TaskIntakeDialog"
import { TaskProgressDialog } from "../components/tasks/TaskProgressDialog"
import { EditTaskProductDialog } from "../components/tasks/EditTaskProductDialog"
import ParikshakReviewCard from "../components/submissions/ParikshakReviewCard"

const PAGE_SIZE = 15

function MyTasks() {
  const navigate = useNavigate()
  const { toast } = useToast()
  useAuth()

  const [tasks, setTasks] = useState([])
  const [submissions, setSubmissions] = useState({})
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [activeTab, setActiveTab] = useState("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [productFilter, setProductFilter] = useState("all")
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)

  const [selectedTask, setSelectedTask] = useState(null)
  const [isSubmissionDialogOpen, setIsSubmissionDialogOpen] = useState(false)
  const [isIntakeOpen, setIsIntakeOpen] = useState(false)
  const [actionLoadingId, setActionLoadingId] = useState(null)
  const [isProgressDialogOpen, setIsProgressDialogOpen] = useState(false)
  const [progressTask, setProgressTask] = useState(null)
  const [isProductDialogOpen, setIsProductDialogOpen] = useState(false)
  const [productEditTask, setProductEditTask] = useState(null)

  const openProgressDialog = (task) => {
    setProgressTask(task)
    setIsProgressDialogOpen(true)
  }

  const openProductDialog = (task) => {
    setProductEditTask(task)
    setIsProductDialogOpen(true)
  }

  const fetchMyTasks = useCallback(async ({ silent = false } = {}) => {
    const storedUser = JSON.parse(localStorage.getItem("WorkflowUser") || "null")
    if (!storedUser?.id) {
      setIsLoading(false)
      setIsRefreshing(false)
      return
    }

    try {
      if (silent) setIsRefreshing(true)
      else setIsLoading(true)

      const token = getAuthToken()
      const tasksResponse = await axios.get(`${API_URL}/users/${storedUser.id}/tasks`, {
        headers: { "x-auth-token": token },
      })

      const userTasks = Array.isArray(tasksResponse.data) ? tasksResponse.data : []
      setTasks(userTasks)

      // Use embedded submission from batched API when present; fall back in parallel only if missing
      const submissionsMap = {}
      const missingSubTasks = []
      for (const task of userTasks) {
        if (Object.prototype.hasOwnProperty.call(task, "submission")) {
          if (task.submission) submissionsMap[task._id] = task.submission
        } else {
          missingSubTasks.push(task)
        }
      }

      if (missingSubTasks.length > 0) {
        await Promise.all(
          missingSubTasks.map(async (task) => {
            try {
              const res = await axios.get(`${API_URL}/submissions/task/${task._id}`, {
                headers: { "x-auth-token": token },
              })
              if (res.data) submissionsMap[task._id] = res.data
            } catch {
              // No submission for this task
            }
          })
        )
      }

      setSubmissions(submissionsMap)
    } catch (error) {
      console.error("Error fetching tasks:", error)
      toast({
        title: "Error",
        description: "Failed to load your tasks",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
      setIsRefreshing(false)
    }
  }, [toast])

  useEffect(() => {
    fetchMyTasks()
  }, [fetchMyTasks])

  // Reset pagination slice when switching tabs or filters
  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
  }, [activeTab, searchQuery, productFilter])

  const getStatusColor = (status) => `${getTaskStatusBadgeClass(status)} border`

  const getPriorityColor = (priority) => {
    switch (priority) {
      case "High":
      case "Urgent":
        return "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/25"
      case "Medium":
        return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25"
      case "Low":
        return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25"
      default:
        return "bg-muted text-muted-foreground border border-border/60"
    }
  }

  const getDaysRemaining = (dueDate) => {
    if (!dueDate) return null
    const today = new Date()
    const due = new Date(dueDate)
    return Math.ceil((due - today) / (1000 * 60 * 60 * 24))
  }

  const handleStartExecution = async (task) => {
    try {
      setActionLoadingId(task._id)
      const token = getAuthToken()
      await axios.put(
        `${API_URL}/tasks/${task._id}`,
        { status: "In Progress" },
        { headers: { "x-auth-token": token } }
      )
      toast({
        title: "Execution Started",
        description: `Task '${task.title}' is now In Progress. Execution Gate unlocked.`,
      })
      fetchMyTasks({ silent: true })
    } catch (error) {
      console.error("Error starting execution:", error)
      const msg = error.response?.data?.message || error.response?.data?.error || "Failed to start execution"
      toast({
        title: "Execution Gate Locked",
        description: msg,
        variant: "destructive",
      })
    } finally {
      setActionLoadingId(null)
    }
  }

  const handleMarkComplete = async (task) => {
    try {
      setActionLoadingId(task._id)
      const token = getAuthToken()
      await axios.put(
        `${API_URL}/tasks/${task._id}`,
        { status: "Completed", progress: 100 },
        { headers: { "x-auth-token": token } }
      )
      toast({
        title: "Task Completed",
        description: `Task '${task.title}' has been marked as Completed.`,
      })
      fetchMyTasks({ silent: true })
    } catch (error) {
      console.error("Error completing task:", error)
      const msg = error.response?.data?.message || error.response?.data?.error || "Failed to mark task complete"
      toast({
        title: "Update Failed",
        description: msg,
        variant: "destructive",
      })
    } finally {
      setActionLoadingId(null)
    }
  }

  const handleSubmitTask = async (submissionData) => {
    try {
      const token = getAuthToken()
      const config = {
        headers: {
          "x-auth-token": token,
          "Content-Type": "multipart/form-data",
        },
      }
      const taskMongoId = submissionData.get("taskId") || submissionData.get("task") || selectedTask?._id
      if (taskMongoId && !submissionData.get("task")) {
        submissionData.append("task", taskMongoId)
      }
      if (taskMongoId && !submissionData.get("taskId")) {
        submissionData.append("taskId", taskMongoId)
      }
      const existingSubmission = taskMongoId ? submissions[taskMongoId] : null

      if (existingSubmission) {
        await axios.put(`${API_URL}/submissions/${existingSubmission._id}`, submissionData, config)
        toast({
          title: "Success",
          description: "Your submission has been updated and resubmitted to Parikshak / Lead for review",
        })
      } else {
        await axios.post(`${API_URL}/submissions`, submissionData, config)
        toast({
          title: "Success",
          description: "Your task has been submitted for review. Parikshak review initiated.",
        })
      }

      setIsSubmissionDialogOpen(false)
      fetchMyTasks({ silent: true })
    } catch (error) {
      console.error("Error submitting task:", error)
      toast({
        title: "Error",
        description: error?.response?.data?.error || "Failed to submit task",
        variant: "destructive",
      })
      throw error
    }
  }

  const openSubmissionDialog = (task) => {
    setSelectedTask(task)
    setIsSubmissionDialogOpen(true)
  }

  // Task state classifiers
  const isValidationTask = useCallback(
    (task) => task.status === "Pending Validation" || task.status === "Returned" || task.status === "Submitted",
    []
  )

  const isClosedTask = useCallback((task) => isTaskClosedOrCompleted(task), [])

  const isReviewTask = useCallback(
    (task) => {
      const sub = submissions[task._id]
      return (
        !isClosedTask(task) &&
        !isValidationTask(task) &&
        task.status !== "In Progress" &&
        (task.status === "Submitted for Review" || (Boolean(sub) && sub.status === "Pending"))
      )
    },
    [submissions, isClosedTask, isValidationTask]
  )

  const isApprovedTask = useCallback(
    (task) =>
      !isClosedTask(task) &&
      !isReviewTask(task) &&
      (task.status === "Approved" || task.status === "Pending"),
    [isClosedTask, isReviewTask]
  )

  const isInProgressTask = useCallback(
    (task) => !isClosedTask(task) && !isReviewTask(task) && task.status === "In Progress",
    [isClosedTask, isReviewTask]
  )

  const distinctProducts = useMemo(() => {
    const set = new Set()
    for (const t of tasks) {
      set.add((t.product || "BHIV").toString().trim().toUpperCase())
    }
    return Array.from(set).sort()
  }, [tasks])

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return tasks.filter((task) => {
      const prod = (task.product || "BHIV").toString().trim().toUpperCase()
      if (productFilter !== "all" && prod !== productFilter) return false

      if (q) {
        const matchesSearch =
          task.title?.toLowerCase().includes(q) ||
          task.description?.toLowerCase().includes(q) ||
          task.task_id?.toLowerCase().includes(q) ||
          task.originatingPerson?.toLowerCase().includes(q) ||
          prod.toLowerCase().includes(q)
        if (!matchesSearch) return false
      }

      switch (activeTab) {
        case "validation":
          return isValidationTask(task)
        case "approved":
          return isApprovedTask(task)
        case "inprogress":
          return isInProgressTask(task)
        case "submitted":
          return isReviewTask(task)
        case "completed":
          return isClosedTask(task)
        default:
          return true
      }
    })
  }, [
    tasks,
    productFilter,
    searchQuery,
    activeTab,
    isValidationTask,
    isApprovedTask,
    isInProgressTask,
    isReviewTask,
    isClosedTask,
  ])

  const visibleTasks = useMemo(() => filteredTasks.slice(0, visibleCount), [filteredTasks, visibleCount])

  const stats = useMemo(
    () => ({
      total: tasks.length,
      validation: tasks.filter(isValidationTask).length,
      approved: tasks.filter(isApprovedTask).length,
      inProgress: tasks.filter(isInProgressTask).length,
      submitted: tasks.filter(isReviewTask).length,
      completed: tasks.filter(isClosedTask).length,
    }),
    [tasks, isValidationTask, isApprovedTask, isInProgressTask, isReviewTask, isClosedTask]
  )

  const getCardAccentClass = (task, isReview, isClosed) => {
    if (task.status === "Returned") return "bg-rose-500"
    if (task.status === "Pending Validation" || task.status === "Submitted") return "bg-amber-500"
    if (isClosed) return "bg-emerald-500"
    if (isReview) return "bg-purple-500"
    if (task.status === "In Progress") return "bg-blue-500"
    if (task.status === "Approved" || task.status === "Pending") return "bg-cyan-500"
    return "bg-border"
  }

  if (isLoading) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 animate-pulse">
        <div className="h-24 rounded-2xl bg-card/60 border border-border/60" />
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          {[...Array(6)].map((_, idx) => (
            <div key={idx} className="h-20 rounded-xl bg-card/60 border border-border/60" />
          ))}
        </div>
        <div className="h-12 rounded-xl bg-card/60 border border-border/60" />
        <div className="space-y-4">
          {[...Array(3)].map((_, idx) => (
            <div key={idx} className="h-44 rounded-2xl bg-card/60 border border-border/60" />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* ========== HEADER ========== */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-border/50">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="h-11 w-11 rounded-2xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <ListTodo className="h-5 w-5 text-emerald-500" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                  My Tasks
                </h1>
                <Badge variant="outline" className="border-emerald-500/35 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 text-xs font-semibold">
                  Intake & Execution Gate
                </Badge>
                <Badge variant="outline" className="text-xs font-semibold tabular-nums bg-muted/50 border-border/70 text-muted-foreground">
                  {stats.total} assigned
                </Badge>
              </div>
              <p className="text-muted-foreground mt-0.5 text-xs sm:text-sm">
                Register WhatsApp/Lead instructions, assign product context, execute, and submit for Parikshak review.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Button
              variant="outline"
              onClick={() => setIsIntakeOpen(true)}
              className="h-10 rounded-xl px-4 text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white hover:text-white border border-emerald-500/70 shadow-sm gap-2 hover:scale-100"
            >
              <MessageSquarePlus className="h-4 w-4" />
              Register Task Intake
            </Button>
            <Button
              variant="outline"
              onClick={() => fetchMyTasks({ silent: true })}
              disabled={isRefreshing}
              className="h-10 rounded-xl px-3.5 text-xs sm:text-sm font-medium border border-border/70 bg-card/80 hover:bg-muted text-foreground hover:scale-100 gap-2"
            >
              <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin text-emerald-500" : ""}`} />
              <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
            </Button>
          </div>
        </div>

        {/* ========== KPI FILTER CARDS ========== */}
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { key: "all", label: "All Tasks", count: stats.total, icon: ListTodo, color: "text-foreground", iconBg: "bg-emerald-500/12 text-emerald-500 border-emerald-500/25", active: "border-emerald-500/60 bg-emerald-500/[0.08] ring-1 ring-emerald-500/25" },
            { key: "validation", label: "Gate Pending", count: stats.validation, icon: Lock, color: "text-amber-500", iconBg: "bg-amber-500/12 text-amber-500 border-amber-500/25", active: "border-amber-500/60 bg-amber-500/[0.08] ring-1 ring-amber-500/25" },
            { key: "approved", label: "Approved", count: stats.approved, icon: ShieldCheck, color: "text-cyan-500", iconBg: "bg-cyan-500/12 text-cyan-500 border-cyan-500/25", active: "border-cyan-500/60 bg-cyan-500/[0.08] ring-1 ring-cyan-500/25" },
            { key: "inprogress", label: "In Progress", count: stats.inProgress, icon: Timer, color: "text-blue-500", iconBg: "bg-blue-500/12 text-blue-500 border-blue-500/25", active: "border-blue-500/60 bg-blue-500/[0.08] ring-1 ring-blue-500/25" },
            { key: "submitted", label: "In Review", count: stats.submitted, icon: CheckSquare, color: "text-purple-500", iconBg: "bg-purple-500/12 text-purple-500 border-purple-500/25", active: "border-purple-500/60 bg-purple-500/[0.08] ring-1 ring-purple-500/25" },
            { key: "completed", label: "Completed", count: stats.completed, icon: CheckCircle, color: "text-emerald-500", iconBg: "bg-emerald-500/12 text-emerald-500 border-emerald-500/25", active: "border-emerald-500/60 bg-emerald-500/[0.08] ring-1 ring-emerald-500/25" },
          ].map((stat) => {
            const Icon = stat.icon
            const isSelected = activeTab === stat.key
            return (
              <button
                type="button"
                key={stat.key}
                onClick={() => setActiveTab(stat.key)}
                className={`text-left rounded-2xl border p-3.5 lg:p-3 xl:p-3.5 flex flex-col justify-between gap-2.5 transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 overflow-hidden ${
                  isSelected
                    ? `${stat.active} shadow-sm`
                    : "border-border/70 bg-card/85 hover:border-border hover:bg-card"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
                  <span className="text-[10px] xl:text-[11px] font-semibold uppercase tracking-normal xl:tracking-wide text-muted-foreground whitespace-nowrap">
                    {stat.label}
                  </span>
                  <div className={`h-6 w-6 xl:h-7 xl:w-7 rounded-lg border flex items-center justify-center shrink-0 ${stat.iconBg}`}>
                    <Icon className="h-3 w-3 xl:h-3.5 xl:w-3.5" />
                  </div>
                </div>
                <p className={`text-2xl font-bold tabular-nums leading-none ${stat.color}`}>
                  {stat.count}
                </p>
              </button>
            )
          })}
        </div>

        {/* ========== SEARCH & PRODUCT FILTER BAR ========== */}
        <div className="rounded-2xl border border-border/70 bg-card/85 backdrop-blur-sm p-3.5 shadow-sm flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search by task ID, title, product, or originator (e.g. WhatsApp, T-WHT-...)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10 pr-9 h-10 rounded-xl border-border/70 bg-background/60"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Select value={productFilter} onValueChange={setProductFilter}>
              <SelectTrigger className="w-full sm:w-[190px] h-10 rounded-xl bg-background/60 border-border/70 text-xs sm:text-sm">
                <div className="flex items-center gap-1.5 truncate">
                  <Package className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                  <SelectValue placeholder="All Products" />
                </div>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Products</SelectItem>
                {distinctProducts.map((prod) => (
                  <SelectItem key={prod} value={prod}>
                    {prod}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* ========== STATUS TABS & TASK LIST ========== */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
          <TabsList className="h-auto p-1 bg-muted/40 border border-border/60 rounded-xl flex overflow-x-auto no-scrollbar gap-1 w-full lg:w-fit">
            <TabsTrigger value="all" className="rounded-lg text-xs font-medium shrink-0 px-3.5 py-2 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
              All ({stats.total})
            </TabsTrigger>
            <TabsTrigger value="validation" className="rounded-lg text-xs font-medium shrink-0 px-3.5 py-2 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
              Gate Pending ({stats.validation})
            </TabsTrigger>
            <TabsTrigger value="approved" className="rounded-lg text-xs font-medium shrink-0 px-3.5 py-2 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
              Approved ({stats.approved})
            </TabsTrigger>
            <TabsTrigger value="inprogress" className="rounded-lg text-xs font-medium shrink-0 px-3.5 py-2 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
              In Progress ({stats.inProgress})
            </TabsTrigger>
            <TabsTrigger value="submitted" className="rounded-lg text-xs font-medium shrink-0 px-3.5 py-2 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
              In Review ({stats.submitted})
            </TabsTrigger>
            <TabsTrigger value="completed" className="rounded-lg text-xs font-medium shrink-0 px-3.5 py-2 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
              Completed ({stats.completed})
            </TabsTrigger>
          </TabsList>

          <TabsContent value={activeTab} className="mt-0 space-y-4">
            {filteredTasks.length === 0 ? (
              <Card className="border border-dashed border-border/70 bg-muted/20 rounded-2xl">
                <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                  <div className="p-3.5 rounded-2xl bg-background border border-border/70 mb-3">
                    <ListTodo className="h-7 w-7 text-muted-foreground/70" />
                  </div>
                  <p className="text-base font-semibold text-foreground">No matching tasks found</p>
                  <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-md">
                    Try clearing your search or product filter, or click Register Task Intake to add a new task.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <>
                <div className="grid gap-4">
                  {visibleTasks.map((task) => {
                    const submission = submissions[task._id]
                    const daysRemaining = getDaysRemaining(task.dueDate)
                    const isValidationPending = task.status === "Pending Validation" || task.status === "Submitted"
                    const isReturned = task.status === "Returned"
                    const isApproved = task.status === "Approved"
                    const isPending = task.status === "Pending"
                    const isClosed = isClosedTask(task)
                    const isReview = isReviewTask(task)
                    const isInProgress = isInProgressTask(task)

                    return (
                      <Card
                        key={task._id}
                        className="rounded-2xl border border-border/70 bg-card/90 backdrop-blur-sm hover:border-emerald-500/40 hover:shadow-lg transition-all duration-200 overflow-hidden"
                      >
                        <div className={`h-1 w-full ${getCardAccentClass(task, isReview, isClosed)}`} />
                        <CardContent className="p-4 sm:p-5">
                          <div className="flex flex-col lg:flex-row lg:items-stretch gap-5">
                            {/* Main Task Content */}
                            <div className="flex-1 min-w-0 space-y-3.5">
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                                <div className="min-w-0 space-y-1.5">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <Badge variant="outline" className="font-mono text-[11px] border-primary/30 text-primary bg-primary/5">
                                      {task.task_id || `ID: ${task._id.slice(-6).toUpperCase()}`}
                                    </Badge>
                                    <button
                                      type="button"
                                      onClick={() => openProductDialog(task)}
                                      title="Click to change product context"
                                      className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400 transition-colors cursor-pointer"
                                    >
                                      <span>📦 {task.product || "BHIV"}</span>
                                      <Pencil className="h-2.5 w-2.5 opacity-80" />
                                    </button>
                                    {task.sourceType && (
                                      <Badge variant="secondary" className="text-[11px] font-normal gap-1">
                                        <MessageSquare className="h-3 w-3 text-emerald-500" />
                                        {task.sourceType}
                                        {task.originatingPerson && ` by ${task.originatingPerson}`}
                                      </Badge>
                                    )}
                                  </div>
                                  <h3 className="font-semibold text-base sm:text-lg text-foreground leading-snug break-words [overflow-wrap:anywhere]">
                                    {task.title}
                                  </h3>
                                  {task.description && (
                                    <p className="text-xs sm:text-sm text-muted-foreground line-clamp-2 break-words [overflow-wrap:anywhere] leading-relaxed">
                                      {task.description}
                                    </p>
                                  )}
                                </div>

                                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 shrink-0">
                                  <Badge className={getStatusColor(task.status)}>{getTaskStatusLabel(task.status)}</Badge>
                                  <Badge className={getPriorityColor(task.priority)}>{task.priority}</Badge>
                                </div>
                              </div>

                              {/* Gate Status Banners */}
                              {isValidationPending && (
                                <div className="p-3 rounded-xl bg-amber-500/[0.08] border border-amber-500/30 flex items-center justify-between gap-3 text-xs text-amber-700 dark:text-amber-300">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Lock className="h-4 w-4 text-amber-500 shrink-0" />
                                    <span>
                                      <strong>Authorisation Gate Active:</strong> Task is pending Lead approval before execution can start.
                                    </span>
                                  </div>
                                  <Badge variant="outline" className="border-amber-500/40 text-amber-600 dark:text-amber-300 bg-amber-500/10 text-[10px] shrink-0">
                                    Gate Locked
                                  </Badge>
                                </div>
                              )}

                              {isReturned && (
                                <div className="p-3 rounded-xl bg-rose-500/[0.08] border border-rose-500/30 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
                                  <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
                                  <div className="break-words [overflow-wrap:anywhere]">
                                    <strong>Task Returned by Lead:</strong> {task.returnedFeedback || "Clarification needed before authorization."}
                                  </div>
                                </div>
                              )}

                              {(isApproved || isPending) && (
                                <div className="p-3 rounded-xl bg-cyan-500/[0.08] border border-cyan-500/30 flex items-center justify-between gap-3 text-xs text-cyan-700 dark:text-cyan-300">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <ShieldCheck className="h-4 w-4 text-cyan-500 shrink-0" />
                                    <span>
                                      <strong>{isApproved ? "Gate Passed:" : "Task Assigned:"}</strong>{" "}
                                      {isApproved
                                        ? "Task authorized by Lead. You can start execution."
                                        : "Ready to execute. Click Start Execution to begin."}
                                    </span>
                                  </div>
                                  <Badge variant="outline" className="border-cyan-500/40 text-cyan-600 dark:text-cyan-300 bg-cyan-500/10 text-[10px] shrink-0">
                                    Ready
                                  </Badge>
                                </div>
                              )}

                              {/* Progress & Metadata */}
                              <div className="grid sm:grid-cols-2 gap-3 items-center pt-1">
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="text-muted-foreground font-medium">Progress</span>
                                    <span className="font-semibold tabular-nums text-foreground">{task.progress || 0}%</span>
                                  </div>
                                  <Progress value={task.progress || 0} className="h-2" />
                                </div>

                                <div className="flex flex-wrap items-center sm:justify-end gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                                  {task.dueDate && (
                                    <div className="flex items-center gap-1.5 tabular-nums">
                                      <Calendar className="h-3.5 w-3.5" />
                                      <span>Due {formatDate(task.dueDate)}</span>
                                      {daysRemaining !== null && daysRemaining <= 2 && daysRemaining >= 0 && (
                                        <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                                          {daysRemaining === 0 ? "Today" : `${daysRemaining}d left`}
                                        </Badge>
                                      )}
                                      {daysRemaining !== null && daysRemaining < 0 && (
                                        <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Overdue</Badge>
                                      )}
                                    </div>
                                  )}
                                  {task.department && <span>Dept: {task.department.name}</span>}
                                  {task.sourceReference && (
                                    <span className="truncate max-w-[180px]" title={task.sourceReference}>
                                      Ref: {task.sourceReference}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Submission Info */}
                              {submission && (
                                <div className="p-3 bg-emerald-500/[0.06] rounded-xl border border-emerald-500/20 space-y-2">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <div className="p-1 rounded-md bg-emerald-500/15">
                                      <CheckSquare className="h-3.5 w-3.5 text-emerald-500" />
                                    </div>
                                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                                      Parikshak Review Packet Submitted
                                    </span>
                                    {submission.githubLink && (
                                      <a
                                        href={submission.githubLink}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 text-[11px] font-medium transition-colors"
                                      >
                                        <Github className="h-3 w-3" />
                                        Repository / PR
                                        <ExternalLink className="h-2.5 w-2.5" />
                                      </a>
                                    )}
                                    {submission.status && (
                                      <Badge variant="outline" className={`ml-auto text-[10px] font-semibold ${
                                        submission.status === "Approved"
                                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35"
                                          : submission.status === "Rejected"
                                          ? "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35"
                                          : "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/35"
                                      }`}>
                                        {submission.status}
                                      </Badge>
                                    )}
                                  </div>
                                  <ParikshakReviewCard submission={submission} />
                                  {submission.feedback && (!submission.aiReviewDetails || (!submission.aiReviewDetails.doneWell && !submission.aiReviewDetails.missingWork)) && (
                                    <div className="p-2.5 bg-background/70 rounded-xl border border-border/60 text-xs">
                                      <span className="font-semibold text-foreground block mb-1">Review Feedback:</span>
                                      <p className="text-muted-foreground whitespace-pre-line break-words [overflow-wrap:anywhere] leading-relaxed">
                                        {submission.feedback}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Actions Column */}
                            <div className="flex flex-wrap lg:flex-col gap-2 lg:w-52 shrink-0 border-t lg:border-t-0 lg:border-l border-border/50 pt-3.5 lg:pt-0 lg:pl-5">
                              <Button
                                variant="outline"
                                size="sm"
                                className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl border border-border/80 bg-background/70 hover:bg-muted text-foreground text-xs font-medium hover:scale-100 justify-center"
                                onClick={() => navigate(`/tasks/${task._id}`)}
                              >
                                <Eye className="h-3.5 w-3.5 mr-1.5" />
                                View Details
                              </Button>

                              <Button
                                variant="outline"
                                size="sm"
                                className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 text-xs font-medium hover:scale-100 justify-center"
                                onClick={() => openProductDialog(task)}
                              >
                                <Pencil className="h-3.5 w-3.5 mr-1.5" />
                                Edit Product
                              </Button>

                              {isValidationPending && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled
                                  className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl border border-amber-500/30 bg-amber-500/5 text-amber-500 cursor-not-allowed opacity-85 font-medium text-xs hover:scale-100"
                                  title="Authorisation Gate: Awaiting Lead approval"
                                >
                                  <Lock className="h-3.5 w-3.5 mr-1.5" />
                                  Gate Locked
                                </Button>
                              )}

                              {isReturned && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => navigate(`/tasks/${task._id}`)}
                                  className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-500 hover:bg-rose-500/20 text-xs font-medium hover:scale-100"
                                >
                                  <AlertTriangle className="h-3.5 w-3.5 mr-1.5" />
                                  See Lead Feedback
                                </Button>
                              )}

                              {(isApproved || isPending) && (
                                <>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={actionLoadingId === task._id}
                                    className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl font-semibold bg-emerald-600 hover:bg-emerald-500 text-white hover:text-white border border-emerald-500/70 text-xs gap-1.5 hover:scale-100"
                                    onClick={() => handleStartExecution(task)}
                                  >
                                    {actionLoadingId === task._id ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <PlayCircle className="h-3.5 w-3.5" />
                                    )}
                                    Start Execution
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl font-medium border border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/20 text-xs gap-1.5 hover:scale-100"
                                    onClick={() => openProgressDialog(task)}
                                  >
                                    <TrendingUp className="h-3.5 w-3.5" />
                                    Update Progress
                                  </Button>
                                </>
                              )}

                              {isInProgress && (
                                <>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl font-semibold bg-blue-600 hover:bg-blue-500 text-white hover:text-white border border-blue-500/70 text-xs gap-1.5 hover:scale-100"
                                    onClick={() => openSubmissionDialog(task)}
                                  >
                                    <CheckSquare className="h-3.5 w-3.5" />
                                    {submission?.status === "Rejected" ? "Resubmit Work" : "Submit Work"}
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl font-medium border border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/20 text-xs gap-1.5 hover:scale-100"
                                    onClick={() => openProgressDialog(task)}
                                  >
                                    <TrendingUp className="h-3.5 w-3.5" />
                                    Update Progress
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={actionLoadingId === task._id}
                                    className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl font-medium border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 text-xs gap-1.5 hover:scale-100"
                                    onClick={() => handleMarkComplete(task)}
                                  >
                                    {actionLoadingId === task._id ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <CheckCircle className="h-3.5 w-3.5" />
                                    )}
                                    Mark Complete
                                  </Button>
                                </>
                              )}

                              {isReview && (
                                <>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl border border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-400 hover:bg-purple-500/20 text-xs font-medium gap-1.5 hover:scale-100"
                                    onClick={() => openSubmissionDialog(task)}
                                  >
                                    <RefreshCw className="h-3.5 w-3.5" />
                                    Update Submission
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl font-medium border border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/20 text-xs gap-1.5 hover:scale-100"
                                    onClick={() => openProgressDialog(task)}
                                  >
                                    <TrendingUp className="h-3.5 w-3.5" />
                                    Update Progress
                                  </Button>
                                </>
                              )}

                              {isClosed && (
                                <>
                                  <div className="h-9 px-3 flex items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 font-semibold text-xs gap-1.5 flex-1 lg:w-full lg:flex-none">
                                    <CheckCircle className="h-3.5 w-3.5" />
                                    {task.status === "Closed" || submission?.status === "Approved" ? "Completed & Verified" : "Completed"}
                                  </div>
                                  {submission && submission.status === "Pending" && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="flex-1 lg:w-full lg:flex-none h-9 rounded-xl border border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-400 hover:bg-purple-500/20 text-xs font-medium gap-1.5 hover:scale-100"
                                      onClick={() => openSubmissionDialog(task)}
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" />
                                      Update Submission
                                    </Button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    )
                  })}
                </div>

                {/* Progressive Load More */}
                {filteredTasks.length > visibleCount && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                    <p className="text-xs text-muted-foreground tabular-nums">
                      Showing {visibleTasks.length} of {filteredTasks.length} tasks
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                      className="rounded-xl px-5 h-9 text-xs font-semibold border border-border/80 hover:bg-muted hover:scale-100"
                    >
                      Show {Math.min(PAGE_SIZE, filteredTasks.length - visibleCount)} More Tasks
                    </Button>
                  </div>
                )}
              </>
            )}
          </TabsContent>
        </Tabs>

        {/* Task Intake Dialog */}
        <TaskIntakeDialog
          open={isIntakeOpen}
          onOpenChange={setIsIntakeOpen}
          onTaskRegistered={() => fetchMyTasks({ silent: true })}
        />

        {/* Submission Dialog */}
        {selectedTask && (
          <TaskSubmissionDialog
            open={isSubmissionDialogOpen}
            onOpenChange={setIsSubmissionDialogOpen}
            onSubmit={handleSubmitTask}
            existingSubmission={submissions[selectedTask._id]}
            task={selectedTask}
          />
        )}

        {/* Daily Progress Update Dialog */}
        {progressTask && (
          <TaskProgressDialog
            open={isProgressDialogOpen}
            onOpenChange={setIsProgressDialogOpen}
            task={progressTask}
            onProgressSaved={(updated) => {
              setTasks((prev) =>
                prev.map((t) =>
                  t._id === updated._id ? { ...t, progress: updated.progress, status: updated.status } : t
                )
              )
              fetchMyTasks({ silent: true })
            }}
          />
        )}

        {/* Edit Task Product Context Dialog */}
        <EditTaskProductDialog
          open={isProductDialogOpen}
          onOpenChange={setIsProductDialogOpen}
          task={productEditTask}
          onProductUpdated={(updatedTask) => {
            const nextProduct = updatedTask?.product || productEditTask?.product
            const targetId = updatedTask?._id || productEditTask?._id
            setTasks((prev) =>
              prev.map((t) => (t._id === targetId ? { ...t, product: nextProduct } : t))
            )
          }}
        />
      </div>
    </div>
  )
}

export default MyTasks
