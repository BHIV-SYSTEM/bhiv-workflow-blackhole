"use client"

import { useState, useEffect } from "react"
import { useNavigate } from "react-router-dom"
import {
  FolderKanban,
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Users,
  Calendar,
  Target,
  Building2,
  CheckCircle2,
  Clock,
  AlertCircle,
  Search,
  Filter,
  Layers,
  UserCheck,
  Wrench,
  X,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card"
import { Button } from "../components/ui/button"
import { Input } from "../components/ui/input"
import { Label } from "../components/ui/label"
import { Badge } from "../components/ui/badge"
import { Progress } from "../components/ui/progress"
import { useToast } from "../hooks/use-toast"
import { api } from "../lib/api"
import { formatDate } from "../lib/dateFormat"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../components/ui/tooltip"
import { Avatar, AvatarFallback, AvatarImage } from "../components/ui/avatar"
import { Checkbox } from "../components/ui/checkbox"
import { ScrollArea } from "../components/ui/scroll-area"
import HackaverseProjectsPanel from "../components/HackaverseProjectsPanel"
import { STANDARD_TASK_PRODUCTS } from "../lib/taskProducts"

const statusOptions = [
  { value: "Planning", label: "Planning", color: "bg-muted text-muted-foreground border border-border" },
  { value: "In Progress", label: "In Progress", color: "bg-sky-500/15 text-sky-400 border border-sky-500/30" },
  { value: "On Hold", label: "On Hold", color: "bg-amber-500/15 text-amber-400 border border-amber-500/30" },
  { value: "Completed", label: "Completed", color: "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30" },
  { value: "Cancelled", label: "Cancelled", color: "bg-rose-500/15 text-rose-400 border border-rose-500/30" },
]

const priorityOptions = [
  { value: "Low", label: "Low", color: "bg-muted text-muted-foreground border border-border" },
  { value: "Medium", label: "Medium", color: "bg-sky-500/15 text-sky-400 border border-sky-500/30" },
  { value: "High", label: "High", color: "bg-amber-500/15 text-amber-400 border border-amber-500/30" },
  { value: "Critical", label: "Critical", color: "bg-rose-500/15 text-rose-400 border border-rose-500/30" },
]

export default function ProjectManagement() {
  const { toast } = useToast()
  const navigate = useNavigate()
  const [projects, setProjects] = useState([])
  const [departments, setDepartments] = useState([])
  const [users, setUsers] = useState([])
  const [hackaverseProducts, setHackaverseProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [searchTerm, setSearchTerm] = useState("")
  const [filterDepartment, setFilterDepartment] = useState("all")
  const [filterStatus, setFilterStatus] = useState("all")
  const [filterProduct, setFilterProduct] = useState("all")
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const [selectedProject, setSelectedProject] = useState(null)
  const [formData, setFormData] = useState({
    name: "",
    description: "",
    department: "",
    product_key: "",
    lead: "",
    teamMembers: [],
    status: "Planning",
    priority: "Medium",
    startDate: "",
    dueDate: "",
  })
  const [leadSearch, setLeadSearch] = useState("")
  const [teamSearch, setTeamSearch] = useState("")

  // Normalize IDs to strings so populated objects and raw ObjectId strings always match
  const toId = (value) => {
    if (!value) return ""
    if (typeof value === "object") return value._id ? String(value._id) : ""
    return String(value)
  }

  // Filter users by selected department
  const departmentUsers = formData.department
    ? (users || []).filter((user) => user && user._id && toId(user.department) === String(formData.department))
    : (users || []).filter((user) => user && user._id)

  // Filter users for lead dropdown based on search
  const filteredLeadUsers = (departmentUsers || []).filter((user) => {
    const q = leadSearch.toLowerCase()
    if (!q) return true
    return (
      user.name?.toLowerCase().includes(q) ||
      user.employeeId?.toLowerCase().includes(q) ||
      user.email?.toLowerCase().includes(q)
    )
  })

  // Filter users for team members based on search
  const filteredTeamUsers = (departmentUsers || []).filter((user) => {
    const q = teamSearch.toLowerCase()
    if (!q) return true
    return (
      user.name?.toLowerCase().includes(q) ||
      user.employeeId?.toLowerCase().includes(q) ||
      user.email?.toLowerCase().includes(q)
    )
  })

  // Fetch projects
  const fetchProjects = async () => {
    try {
      setLoading(true)
      const response = await api.projects.getAll()
      const data = response.success ? response.data : response
      setProjects(Array.isArray(data) ? data : [])
    } catch (error) {
      console.error("Error fetching projects:", error)
      toast({
        title: "Error",
        description: "Failed to fetch projects",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  // Fetch departments
  const fetchDepartments = async () => {
    try {
      const response = await api.departments.getDepartments()
      const data = response.success ? response.data : response
      setDepartments(Array.isArray(data) ? data : [])
    } catch (error) {
      console.error("Error fetching departments:", error)
    }
  }

  // Fetch users
  const fetchUsers = async () => {
    try {
      const response = await api.users.getUsers()
      const data = response.success ? response.data : response
      setUsers(Array.isArray(data) ? data : [])
    } catch (error) {
      console.error("Error fetching users:", error)
    }
  }

  useEffect(() => {
    fetchProjects()
    fetchDepartments()
    fetchUsers()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Reset form
  const resetForm = () => {
    setFormData({
      name: "",
      description: "",
      department: "",
      product_key: "",
      lead: "",
      teamMembers: [],
      status: "Planning",
      priority: "Medium",
      startDate: "",
      dueDate: "",
    })
    setSelectedProject(null)
    setLeadSearch("")
    setTeamSearch("")
  }

  // Handle team member toggle (string-normalized, deduplicated)
  const handleTeamMemberToggle = (userId) => {
    const targetId = toId(userId)
    if (!targetId) return
    setFormData((prev) => {
      const currentMembers = (prev.teamMembers || []).map(toId).filter(Boolean)
      const exists = currentMembers.includes(targetId)
      return {
        ...prev,
        teamMembers: exists
          ? currentMembers.filter((id) => id !== targetId)
          : [...currentMembers, targetId],
      }
    })
  }

  // Handle select all team members
  const handleSelectAllTeamMembers = () => {
    const deptUserIds = (departmentUsers || []).map((u) => toId(u._id)).filter(Boolean)
    const currentMembers = (formData.teamMembers || []).map(toId).filter(Boolean)
    if (deptUserIds.length > 0 && deptUserIds.every((id) => currentMembers.includes(id))) {
      setFormData((prev) => ({ ...prev, teamMembers: [] }))
    } else {
      setFormData((prev) => ({
        ...prev,
        teamMembers: Array.from(new Set(deptUserIds)),
      }))
    }
  }

  // Open dialog for create
  const handleCreate = () => {
    resetForm()
    setIsDialogOpen(true)
  }

  // Open dialog for edit
  const handleEdit = (project) => {
    setSelectedProject(project)
    setFormData({
      name: project.name || "",
      description: project.description || "",
      department: toId(project.department),
      product_key: project.product_key || "",
      lead: toId(project.lead),
      teamMembers: Array.from(new Set((project.teamMembers || []).map(toId).filter(Boolean))),
      status: project.status || "Planning",
      priority: project.priority || "Medium",
      startDate: project.startDate ? String(project.startDate).split("T")[0] : "",
      dueDate: project.dueDate ? String(project.dueDate).split("T")[0] : "",
    })
    setLeadSearch("")
    setTeamSearch("")
    setIsDialogOpen(true)
  }

  // Submit form
  const handleSubmit = async (e) => {
    e.preventDefault()

    if (!formData.name.trim()) {
      toast({
        title: "Validation Error",
        description: "Project name is required",
        variant: "destructive",
      })
      return
    }

    if (!formData.department) {
      toast({
        title: "Validation Error",
        description: "Department is required",
        variant: "destructive",
      })
      return
    }

    try {
      setSaving(true)
      const normalizedTeam = Array.from(
        new Set((formData.teamMembers || []).map(toId).filter(Boolean))
      )
      const payload = {
        ...formData,
        name: formData.name.trim(),
        department: toId(formData.department),
        product_key: formData.product_key && formData.product_key !== "none" ? formData.product_key : null,
        lead: formData.lead === "none" ? null : toId(formData.lead) || null,
        teamMembers: normalizedTeam,
        startDate: formData.startDate || undefined,
        dueDate: formData.dueDate || undefined,
      }

      if (selectedProject) {
        await api.projects.update(selectedProject._id, payload)
        toast({
          title: "Success",
          description: "Project updated successfully",
        })
      } else {
        await api.projects.create(payload)
        toast({
          title: "Success",
          description: "Project created successfully",
        })
      }

      setIsDialogOpen(false)
      resetForm()
      fetchProjects()
    } catch (error) {
      console.error("Error saving project:", error)
      toast({
        title: "Error",
        description: error.message || "Failed to save project",
        variant: "destructive",
      })
    } finally {
      setSaving(false)
    }
  }

  // Delete project
  const handleDelete = async () => {
    if (!selectedProject) return

    try {
      setSaving(true)
      await api.projects.delete(selectedProject._id)
      toast({
        title: "Success",
        description: "Project deleted successfully",
      })
      setIsDeleteDialogOpen(false)
      setSelectedProject(null)
      fetchProjects()
    } catch (error) {
      console.error("Error deleting project:", error)
      toast({
        title: "Error",
        description: error.message || "Failed to delete project",
        variant: "destructive",
      })
    } finally {
      setSaving(false)
    }
  }

  // Filter projects
  const filteredProjects = (projects || []).filter((project) => {
    const matchesSearch =
      project.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      project.description?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      project.product_key?.toLowerCase().includes(searchTerm.toLowerCase())
    const matchesDepartment =
      filterDepartment === "all" || project.department?._id === filterDepartment
    const matchesStatus = filterStatus === "all" || project.status === filterStatus
    const matchesProduct =
      filterProduct === "all" ||
      (filterProduct === "unlinked"
        ? !project.product_key
        : project.product_key === filterProduct)
    return matchesSearch && matchesDepartment && matchesStatus && matchesProduct
  })

  const projectStats = {
    total: (projects || []).length,
    inProgress: (projects || []).filter((p) => p.status === "In Progress").length,
    completed: (projects || []).filter((p) => p.status === "Completed").length,
    linked: (projects || []).filter((p) => Boolean(p.product_key)).length,
  }

  const productOptions = (() => {
    const byKey = new Map()
    for (const p of hackaverseProducts || []) {
      const k = String(p?.key || "").trim().toLowerCase()
      if (k) byKey.set(k, p)
    }
    for (const std of STANDARD_TASK_PRODUCTS) {
      const k = String(std.id || "").trim().toLowerCase()
      if (k && !byKey.has(k)) {
        byKey.set(k, { key: k, name: std.name, product_owner: null, build_owner: null })
      }
    }
    return Array.from(byKey.values()).sort((a, b) => String(a.name).localeCompare(String(b.name)))
  })()

  const productByKey = new Map(productOptions.map((p) => [p.key, p]))

  // Get status badge style
  const getStatusBadge = (status) => {
    const option = statusOptions.find((o) => o.value === status)
    return option?.color || "bg-gray-100 text-gray-700"
  }

  // Get priority badge style
  const getPriorityBadge = (priority) => {
    const option = priorityOptions.find((o) => o.value === priority)
    return option?.color || "bg-gray-100 text-gray-700"
  }

  // Navigate to project details
  const handleProjectClick = (project) => {
    navigate(`/projects/${project._id}`)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/25 text-primary text-xs font-medium">
            <Layers className="h-3.5 w-3.5" />
            <span>Niyantran × HackaVerse</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-3">
            <FolderKanban className="h-8 w-8 text-primary" />
            Project Management
          </h1>
          <p className="text-muted-foreground text-sm sm:text-base">
            Create department builds, link them to HackaVerse products, and track Product &amp; Build Owners
          </p>
        </div>
        <Button onClick={handleCreate} className="gap-2 shadow-sm shrink-0">
          <Plus className="h-4 w-4" />
          Create Project
        </Button>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-border/70 bg-card/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground">Total Projects</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{projectStats.total}</p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-primary/15 border border-primary/25 flex items-center justify-center text-primary">
              <FolderKanban className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/70 bg-card/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground">In Progress</p>
              <p className="text-2xl font-bold text-sky-400 mt-1 tabular-nums">{projectStats.inProgress}</p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/25 flex items-center justify-center text-sky-400">
              <Clock className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/70 bg-card/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground">Completed</p>
              <p className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">{projectStats.completed}</p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center text-emerald-400">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/70 bg-card/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground">Linked to Products</p>
              <p className="text-2xl font-bold text-primary mt-1 tabular-nums">
                {projectStats.linked}
                <span className="text-sm font-normal text-muted-foreground">/{projectStats.total}</span>
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/25 flex items-center justify-center text-violet-400">
              <Layers className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card className="border-border/70 bg-card/80">
        <CardContent className="p-4">
          <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <Input
                placeholder="Search projects or product keys..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-9 pr-8"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <Select value={filterDepartment} onValueChange={setFilterDepartment}>
              <SelectTrigger className="w-full lg:w-[190px]">
                <Building2 className="h-4 w-4 mr-2 shrink-0" />
                <SelectValue placeholder="Department" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Departments</SelectItem>
                {(departments || []).map((dept) => (
                  <SelectItem key={dept._id} value={dept._id}>
                    {dept.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filterProduct} onValueChange={setFilterProduct}>
              <SelectTrigger className="w-full lg:w-[200px]">
                <Layers className="h-4 w-4 mr-2 shrink-0" />
                <SelectValue placeholder="Product" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Products</SelectItem>
                <SelectItem value="unlinked">Unlinked Projects</SelectItem>
                {productOptions.map((prod) => (
                  <SelectItem key={prod.key} value={prod.key}>
                    {prod.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filterStatus} onValueChange={setFilterStatus}>
              <SelectTrigger className="w-full lg:w-[165px]">
                <Filter className="h-4 w-4 mr-2 shrink-0" />
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                {statusOptions.map((status) => (
                  <SelectItem key={status.value} value={status.value}>
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {(searchTerm || filterDepartment !== "all" || filterStatus !== "all" || filterProduct !== "all") && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearchTerm("")
                  setFilterDepartment("all")
                  setFilterStatus("all")
                  setFilterProduct("all")
                }}
                className="text-primary shrink-0"
              >
                Reset
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Projects Grid */}
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : filteredProjects.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <FolderKanban className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium">No projects found</h3>
            <p className="text-muted-foreground mt-1">
              {searchTerm || filterDepartment !== "all" || filterStatus !== "all"
                ? "Try adjusting your filters"
                : "Create your first project to get started"}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredProjects.map((project) => (
            <Card
              key={project._id}
              className="border-border/70 bg-card/80 hover:border-primary/50 hover:-translate-y-0.5 hover:shadow-lg transition-all duration-200 cursor-pointer group flex flex-col"
              onClick={() => handleProjectClick(project)}
            >
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <FolderKanban className="h-5 w-5 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <CardTitle className="text-lg truncate group-hover:text-primary transition-colors">
                        {project.name}
                      </CardTitle>
                      <CardDescription className="flex items-center gap-1 mt-0.5">
                        <Building2 className="h-3 w-3" />
                        {project.department?.name || "No Department"}
                      </CardDescription>
                    </div>
                  </div>
                  <div
                    className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => handleEdit(project)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Edit</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            onClick={() => {
                              setSelectedProject(project)
                              setIsDeleteDialogOpen(true)
                            }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Delete</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {project.description && (
                  <p className="text-sm text-muted-foreground line-clamp-2">
                    {project.description}
                  </p>
                )}

                {/* Progress */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Progress</span>
                    <span className="font-medium">{project.progress || 0}%</span>
                  </div>
                  <Progress value={project.progress || 0} className="h-2" />
                </div>

                {/* Status & Priority */}
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge className={getStatusBadge(project.status)}>
                    {project.status}
                  </Badge>
                  <Badge className={getPriorityBadge(project.priority)}>
                    {project.priority}
                  </Badge>
                  {project.product_key && (
                    <Badge variant="outline" className="font-mono text-xs">
                      {productByKey.get(project.product_key)?.name || project.product_key}
                    </Badge>
                  )}
                </div>

                {project.product_key && productByKey.get(project.product_key) && (
                  <div className="text-xs text-muted-foreground space-y-1.5 rounded-lg bg-muted/35 border border-border/50 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5">
                        <UserCheck className="h-3.5 w-3.5 text-primary/80" />
                        Product Owner
                      </span>
                      <span className="font-medium text-foreground">
                        {productByKey.get(project.product_key).product_owner || "Unassigned"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5">
                        <Wrench className="h-3.5 w-3.5 text-sky-400/80" />
                        Build Owner
                      </span>
                      <span className="font-medium text-foreground">
                        {productByKey.get(project.product_key).build_owner || "Unassigned"}
                      </span>
                    </div>
                  </div>
                )}

                {/* Project Lead */}
                {project.lead && (
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground">Lead:</span>
                    <div className="flex items-center gap-1.5">
                      <Avatar className="h-5 w-5">
                        <AvatarImage src={project.lead.profileImage} alt={project.lead.name} />
                        <AvatarFallback className="text-xs">
                          {project.lead.name?.charAt(0)?.toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <span className="font-medium">{project.lead.name}</span>
                    </div>
                  </div>
                )}

                {/* Meta info */}
                <div className="flex items-center justify-between text-sm text-muted-foreground">
                  <div className="flex items-center gap-1">
                    <Users className="h-4 w-4" />
                    <span>{project.teamMembers?.length || 0} members</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Target className="h-4 w-4" />
                    <span>{project.tasks?.length || 0} tasks</span>
                  </div>
                </div>

                {/* Due date */}
                {project.dueDate && (
                  <div className="flex items-center gap-1 text-sm">
                    <Calendar className="h-4 w-4 text-muted-foreground" />
                    <span
                      className={
                        new Date(project.dueDate) < new Date() &&
                        project.status !== "Completed"
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }
                    >
                      Due: {formatDate(project.dueDate)}
                    </span>
                  </div>
                )}

                {/* Team avatars */}
                {project.teamMembers?.length > 0 && (
                  <div className="flex items-center gap-1">
                    <div className="flex -space-x-2">
                      {project.teamMembers.slice(0, 4).map((member) => (
                        <Avatar key={member._id} className="h-7 w-7 border-2 border-background">
                          <AvatarImage src={member.profileImage} alt={member.name} />
                          <AvatarFallback className="text-xs">
                            {member.name?.charAt(0)?.toUpperCase() || "?"}
                          </AvatarFallback>
                        </Avatar>
                      ))}
                      {project.teamMembers.length > 4 && (
                        <div className="h-7 w-7 rounded-full bg-muted border-2 border-background flex items-center justify-center text-xs font-medium">
                          +{project.teamMembers.length - 4}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* HackaVerse internal project register & product owners (read-only bridge) */}
      <HackaverseProjectsPanel
        niyantranProjects={projects}
        onProductsLoaded={setHackaverseProducts}
      />

      {/* Create/Edit Dialog */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderKanban className="h-5 w-5 text-primary" />
              {selectedProject ? "Edit Project" : "Create Project"}
            </DialogTitle>
            <DialogDescription>
              {selectedProject
                ? "Update project details"
                : "Create a new department-wise project"}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2 space-y-2">
                <Label htmlFor="name">
                  Project Name <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Enter project name"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="department">
                  Department <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={formData.department}
                  onValueChange={(value) => {
                    setFormData({ ...formData, department: value, lead: "", teamMembers: [] })
                    setLeadSearch("")
                    setTeamSearch("")
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select department" />
                  </SelectTrigger>
                  <SelectContent>
                    {(departments || []).map((dept) => (
                      <SelectItem key={dept._id} value={dept._id}>
                        {dept.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="sm:col-span-2 space-y-2">
                <Label htmlFor="product_key">HackaVerse Product</Label>
                <Select
                  value={formData.product_key || "none"}
                  onValueChange={(value) =>
                    setFormData({ ...formData, product_key: value === "none" ? "" : value })
                  }
                >
                  <SelectTrigger id="product_key">
                    <SelectValue placeholder="Link to a HackaVerse product (optional)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No linked product</SelectItem>
                    {productOptions.map((prod) => (
                      <SelectItem key={prod.key} value={prod.key}>
                        {prod.name} ({prod.key})
                        {prod.product_owner ? ` — PO: ${prod.product_owner}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="lead">Project Lead</Label>
                <Select
                  value={formData.lead}
                  onValueChange={(value) => setFormData({ ...formData, lead: value })}
                  disabled={!formData.department}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={formData.department ? "Select lead" : "Select department first"} />
                  </SelectTrigger>
                  <SelectContent>
                    <div className="px-2 pb-2">
                      <Input
                        placeholder="Search by name or ID..."
                        value={leadSearch}
                        onChange={(e) => setLeadSearch(e.target.value)}
                        className="h-8"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      />
                    </div>
                    <SelectItem value="none">No Lead</SelectItem>
                    {filteredLeadUsers.length === 0 ? (
                      <div className="px-2 py-1.5 text-sm text-muted-foreground">No users found</div>
                    ) : (
                      filteredLeadUsers.map((user) => (
                        <SelectItem key={toId(user._id)} value={toId(user._id)}>
                          {user.name} {user.employeeId ? `(${user.employeeId})` : ""}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>

              <div className="sm:col-span-2 space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="teamMembers">
                    Team Members {(formData.teamMembers || []).length > 0 && `(${(formData.teamMembers || []).length} selected)`}
                  </Label>
                  {formData.department && (departmentUsers || []).length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 text-xs"
                      onClick={handleSelectAllTeamMembers}
                    >
                      {(formData.teamMembers || []).length === (departmentUsers || []).length ? "Deselect All" : "Select All"}
                    </Button>
                  )}
                </div>
                {!formData.department ? (
                  <div className="text-sm text-muted-foreground p-3 border rounded-md bg-muted/50">
                    Select a department first to choose team members
                  </div>
                ) : (departmentUsers || []).length === 0 ? (
                  <div className="text-sm text-muted-foreground p-3 border rounded-md bg-muted/50">
                    No employees found in this department
                  </div>
                ) : (
                  <div className="border rounded-md">
                    <div className="p-2 border-b">
                      <div className="relative">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          placeholder="Search team members..."
                          value={teamSearch}
                          onChange={(e) => setTeamSearch(e.target.value)}
                          className="h-8 pl-8"
                        />
                      </div>
                    </div>
                    <ScrollArea className="h-[150px] p-3">
                      <div className="space-y-2">
                        {filteredTeamUsers.length === 0 ? (
                          <div className="text-sm text-muted-foreground text-center py-4">
                            No matching team members found
                          </div>
                        ) : (
                          filteredTeamUsers.map((user) => {
                            const memberId = toId(user._id)
                            const isChecked = (formData.teamMembers || []).map(toId).includes(memberId)
                            return (
                              <div
                                key={memberId}
                                role="button"
                                tabIndex={0}
                                className="flex items-center gap-3 p-2 rounded-md hover:bg-muted cursor-pointer"
                                onClick={() => handleTeamMemberToggle(memberId)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault()
                                    handleTeamMemberToggle(memberId)
                                  }
                                }}
                              >
                                <Checkbox
                                  checked={isChecked}
                                  onClick={(e) => e.stopPropagation()}
                                  onCheckedChange={() => handleTeamMemberToggle(memberId)}
                                />
                                <Avatar className="h-7 w-7">
                                  <AvatarImage src={user.profileImage} alt={user.name} />
                                  <AvatarFallback className="text-xs">
                                    {user.name?.charAt(0)?.toUpperCase() || "?"}
                                  </AvatarFallback>
                                </Avatar>
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm font-medium truncate">{user.name || "Unnamed"}</p>
                                  <p className="text-xs text-muted-foreground truncate">
                                    {user.employeeId || user.email || ""}
                                  </p>
                                </div>
                                {toId(formData.lead) === memberId && (
                                  <Badge variant="secondary" className="text-xs">Lead</Badge>
                                )}
                              </div>
                            )
                          })
                        )}
                      </div>
                    </ScrollArea>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="startDate">Start Date</Label>
                <Input
                  id="startDate"
                  type="date"
                  value={formData.startDate}
                  onChange={(e) =>
                    setFormData({ ...formData, startDate: e.target.value })
                  }
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    Saving...
                  </>
                ) : selectedProject ? (
                  "Update Project"
                ) : (
                  "Create Project"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertCircle className="h-5 w-5" />
              Delete Project
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete "{selectedProject?.name}"? This action
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDeleteDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Deleting...
                </>
              ) : (
                "Delete"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
