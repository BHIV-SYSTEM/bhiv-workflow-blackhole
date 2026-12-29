"use client"

import { useState, useEffect } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card"
import { Button } from "../ui/button"
import { Badge } from "../ui/badge"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu"
import {
  Users,
  UserCheck,
  UserX,
  UserPlus,
  Search,
  MoreHorizontal,
  Eye,
  EyeOff,
  Edit,
  Trash,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Loader2,
  UserCog,
  Building2,
  Mail,
  Calendar,
  ShieldCheck,
  Crown,
  ArrowUpCircle,
  ArrowDownCircle,
  ArrowRight,
  Lock,
  User,
  Briefcase,
  X,
  Filter
} from 'lucide-react'
import { useToast } from "../../hooks/use-toast"
import { api } from "../../lib/api"
import { format } from "date-fns"
import { formatEmployeeId } from "../../lib/employeeId"
import { useAuth } from "../../context/auth-context"
import {
  ROLES,
  normalizeRole,
  getRoleMeta,
  getCreatableRoleOptions,
  canManageTargetUser,
  canDeleteTargetUser,
  isSuperAdmin,
  getNextPromotionRole,
  getNextDemotionRole,
} from "../../lib/roles"

export function UserManagement() {
  const { toast } = useToast()
  const { user: currentUser } = useAuth()
  const creatableRoles = getCreatableRoleOptions(currentUser)
  const currentUserRoleMeta = getRoleMeta(currentUser?.role)
  const currentActorRole = normalizeRole(currentUser?.role)
  const actorIsSuperAdmin = isSuperAdmin(currentUser)
  const [users, setUsers] = useState([])
  const [filteredUsers, setFilteredUsers] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState("")
  const [roleFilter, setRoleFilter] = useState("all")
  const [selectedUsers, setSelectedUsers] = useState([])
  const [showConfirmDialog, setShowConfirmDialog] = useState(false)
  const [actionType, setActionType] = useState("") // "exit" or "reactivate"
  const [isUpdating, setIsUpdating] = useState(false)
  const [activeTab, setActiveTab] = useState("active")
  const [singleUserAction, setSingleUserAction] = useState(null) // { userId, stillExist, userName }

  // View and Edit states
  const [viewingUser, setViewingUser] = useState(null)
  const [editingUser, setEditingUser] = useState(null)
  const [showViewDialog, setShowViewDialog] = useState(false)
  const [showEditDialog, setShowEditDialog] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [changeEditPassword, setChangeEditPassword] = useState(false)

  // Delete user states
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [userToDelete, setUserToDelete] = useState(null)
  const [isDeleting, setIsDeleting] = useState(false)

  // SuperAdmin quick Promote / Demote states
  const [roleChangeTarget, setRoleChangeTarget] = useState(null) // { user, fromRole, toRole, direction }
  const [isChangingRole, setIsChangingRole] = useState(false)

  // Create user states
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [showCreatePassword, setShowCreatePassword] = useState(false)
  const [departmentsList, setDepartmentsList] = useState([])
  const [createFormData, setCreateFormData] = useState({
    name: "",
    email: "",
    password: "",
    role: "User",
    department: "",
    branch: "blackhole_mumbai"
  })

  // Fetch all users including exited ones
  useEffect(() => {
    fetchUsers()
    api.admin.getDepartments()
      .then(deps => setDepartmentsList(Array.isArray(deps) ? deps : []))
      .catch(() => { })
  }, [])

  const handleCreateUser = async (e) => {
    if (e && e.preventDefault) e.preventDefault()
    if (!createFormData.name || !createFormData.email || !createFormData.password) {
      toast({
        title: "Missing Fields",
        description: "Name, email, and password are required",
        variant: "destructive"
      })
      return
    }
    try {
      setIsCreating(true)
      await api.admin.createUser(createFormData)
      toast({
        title: "Employee Created",
        description: `Successfully registered ${createFormData.name}`,
      })
      setShowCreateDialog(false)
      setCreateFormData({
        name: "",
        email: "",
        password: "",
        role: "User",
        department: "",
        branch: "blackhole_mumbai"
      })
      fetchUsers()
    } catch (err) {
      console.error("Create user failed:", err)
      toast({
        title: "Registration Failed",
        description: err.message || "Failed to create user",
        variant: "destructive"
      })
    } finally {
      setIsCreating(false)
    }
  }

  const handleConfirmRoleChange = async () => {
    if (!roleChangeTarget) return
    const { user, toRole, direction } = roleChangeTarget
    try {
      setIsChangingRole(true)
      await api.admin.updateUser(user._id, { role: toRole })
      setUsers((prev) =>
        prev.map((u) => (u._id === user._id ? { ...u, role: toRole } : u))
      )
      const toLabel = getRoleMeta(toRole).label
      toast({
        title: direction === "promote" ? "User Promoted" : "User Demoted",
        description: `${user.name} is now ${toLabel}.`,
      })
      setRoleChangeTarget(null)
      fetchUsers()
    } catch (error) {
      console.error("Error updating user role:", error)
      toast({
        title: "Role Update Failed",
        description: error?.message || "Could not update user role",
        variant: "destructive",
      })
    } finally {
      setIsChangingRole(false)
    }
  }

  // Filter users based on search query and active tab
  useEffect(() => {
    let filtered = users

    // Filter by status based on active tab
    if (activeTab === "active") {
      filtered = filtered.filter(user => user.stillExist === 1)
    } else if (activeTab === "exited") {
      filtered = filtered.filter(user => user.stillExist === 0)
    }

    // Filter by role pill/dropdown
    if (roleFilter !== "all") {
      filtered = filtered.filter(user => normalizeRole(user.role) === roleFilter)
    }

    // Filter by search query
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase()
      filtered = filtered.filter(user => {
        const empId = (user.employeeId || formatEmployeeId(user.email) || "").toLowerCase()
        return (
          user.name.toLowerCase().includes(query) ||
          user.email.toLowerCase().includes(query) ||
          user.role.toLowerCase().includes(query) ||
          user.department?.name?.toLowerCase().includes(query) ||
          empId.includes(query)
        )
      })
    }

    setFilteredUsers(filtered)
  }, [users, searchQuery, activeTab, roleFilter])

  const fetchUsers = async () => {
    try {
      setIsLoading(true)
      const data = await api.admin.getAllUsers()
      setUsers(data)
    } catch (error) {
      console.error("Error fetching users:", error)
      toast({
        title: "Error",
        description: "Failed to load users",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  const handleUserSelect = (userId, checked) => {
    if (checked) {
      setSelectedUsers(prev => [...prev, userId])
    } else {
      setSelectedUsers(prev => prev.filter(id => id !== userId))
    }
  }

  const handleSelectAll = (checked) => {
    if (checked) {
      setSelectedUsers(filteredUsers.map(user => user._id))
    } else {
      setSelectedUsers([])
    }
  }

  const handleBulkAction = (action) => {
    if (selectedUsers.length === 0) {
      toast({
        title: "No users selected",
        description: "Please select users to perform this action",
        variant: "destructive",
      })
      return
    }

    setActionType(action)
    setShowConfirmDialog(true)
  }

  const confirmBulkAction = async () => {
    try {
      setIsUpdating(true)
      const stillExist = actionType === "reactivate" ? 1 : 0

      // Update each selected user
      const promises = selectedUsers.map(userId =>
        api.admin.updateUserStatus(userId, stillExist)
      )

      await Promise.all(promises)

      // Update local state
      setUsers(prev => prev.map(user =>
        selectedUsers.includes(user._id)
          ? { ...user, stillExist }
          : user
      ))

      setSelectedUsers([])
      setShowConfirmDialog(false)
      setSingleUserAction(null)

      toast({
        title: "Success",
        description: `${selectedUsers.length} user(s) ${actionType === "reactivate" ? "reactivated" : "marked as exited"} successfully`,
      })
    } catch (error) {
      console.error("Error updating users:", error)
      toast({
        title: "Error",
        description: "Failed to update user status",
        variant: "destructive",
      })
    } finally {
      setIsUpdating(false)
    }
  }

  const handleConfirmAction = () => {
    if (singleUserAction) {
      confirmSingleUserAction()
    } else {
      confirmBulkAction()
    }
  }

  const handleSingleUserAction = (userId, stillExist, userName) => {
    // Show confirmation dialog first
    setSingleUserAction({ userId, stillExist, userName })
    setActionType(stillExist === 1 ? "reactivate" : "exit")
    setShowConfirmDialog(true)
  }

  const confirmSingleUserAction = async () => {
    if (!singleUserAction) return

    try {
      setIsUpdating(true)
      await api.admin.updateUserStatus(singleUserAction.userId, singleUserAction.stillExist)

      // Update local state
      setUsers(prev => prev.map(user =>
        user._id === singleUserAction.userId
          ? { ...user, stillExist: singleUserAction.stillExist }
          : user
      ))

      setShowConfirmDialog(false)
      setSingleUserAction(null)

      toast({
        title: "Success",
        description: `User ${singleUserAction.stillExist === 1 ? "reactivated" : "marked as exited"} successfully`,
      })
    } catch (error) {
      console.error("Error updating user:", error)
      toast({
        title: "Error",
        description: "Failed to update user status",
        variant: "destructive",
      })
    } finally {
      setIsUpdating(false)
    }
  }

  // Delete user handler
  const handleDeleteUser = (user) => {
    setUserToDelete(user)
    setShowDeleteDialog(true)
  }

  const confirmDeleteUser = async () => {
    if (!userToDelete) return

    try {
      setIsDeleting(true)
      await api.admin.deleteUser(userToDelete._id)

      // Remove user from local state
      setUsers(prev => prev.filter(user => user._id !== userToDelete._id))

      setShowDeleteDialog(false)
      setUserToDelete(null)

      toast({
        title: "Success",
        description: `User "${userToDelete.name}" has been permanently deleted`,
      })
    } catch (error) {
      console.error("Error deleting user:", error)
      const errorMessage = error.message || "Failed to delete user"
      toast({
        title: "Error",
        description: errorMessage.includes("assigned tasks")
          ? "Cannot delete user with assigned tasks. Consider marking as exited instead."
          : errorMessage,
        variant: "destructive",
      })
    } finally {
      setIsDeleting(false)
    }
  }

  const handleUpdateUser = async () => {
    if (!editingUser || !editingUser.name || !editingUser.email) {
      toast({
        title: "Validation Error",
        description: "Name and email are required",
        variant: "destructive",
      })
      return
    }

    try {
      setIsUpdating(true)
      const userToUpdate = { ...editingUser }
      if (!changeEditPassword || !userToUpdate.password) {
        delete userToUpdate.password
      } else if (userToUpdate.password.length < 6) {
        toast({
          title: "Validation Error",
          description: "Password must be at least 6 characters long",
          variant: "destructive",
        })
        return
      }

      await api.admin.updateUser(editingUser._id, userToUpdate)

      // Update local state
      setUsers(prev => prev.map(user =>
        user._id === editingUser._id ? editingUser : user
      ))

      setShowEditDialog(false)
      setEditingUser(null)
      setShowPassword(false)
      setChangeEditPassword(false)

      toast({
        title: "Success",
        description: "User updated successfully",
      })

      fetchUsers()
    } catch (error) {
      console.error("Error updating user:", error)
      toast({
        title: "Error",
        description: error.response?.data?.error || "Failed to update user",
        variant: "destructive",
      })
    } finally {
      setIsUpdating(false)
    }
  }

  const getStatusBadge = (stillExist) => {
    if (stillExist === 1) {
      return (
        <Badge
          variant="outline"
          className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
        >
          <UserCheck className="h-3 w-3" />
          Active
        </Badge>
      )
    } else {
      return (
        <Badge
          variant="outline"
          className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30"
        >
          <UserX className="h-3 w-3" />
          Exited
        </Badge>
      )
    }
  }

  const activeUsers = users.filter(user => user.stillExist === 1)
  const exitedUsers = users.filter(user => user.stillExist === 0)
  const leadershipCount = activeUsers.filter((u) =>
    [ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.MANAGER, ROLES.FLOOR_MANAGER].includes(normalizeRole(u.role))
  ).length
  const activeRate = users.length > 0 ? Math.round((activeUsers.length / users.length) * 100) : 0
  const availableRoleTabs = Array.from(new Set(users.map((u) => normalizeRole(u.role)).filter(Boolean)))

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Card className="border-border/70 bg-card/80 backdrop-blur-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-5 w-5 text-primary" />
              User Management
            </CardTitle>
            <CardDescription>Loading organization directory...</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center items-center py-16">
            <div className="flex flex-col items-center gap-3">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <p className="text-sm text-muted-foreground">Fetching team accounts...</p>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="relative overflow-hidden border-border/70 bg-gradient-to-br from-primary/[0.07] via-card to-card shadow-lg">
        <div className="h-1 w-full gradient-primary" />
        <CardHeader className="pb-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl gradient-primary flex items-center justify-center text-primary-foreground shadow-glow-primary shrink-0">
                <Users className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <CardTitle className="text-2xl font-heading font-bold tracking-tight text-foreground">
                    User Management
                  </CardTitle>
                  <div className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${currentUserRoleMeta.badgeClass}`}>
                    {currentActorRole === ROLES.SUPER_ADMIN ? (
                      <Crown className="h-3 w-3" />
                    ) : (
                      <ShieldCheck className="h-3 w-3" />
                    )}
                    <span>{currentUserRoleMeta.label}</span>
                  </div>
                </div>
                <CardDescription className="mt-1 text-sm">
                  {currentActorRole === ROLES.MANAGER
                    ? "Create and manage Floor Manager and Employee (User) accounts for your team."
                    : currentActorRole === ROLES.SUPER_ADMIN
                    ? "Full organization authority: manage Admins, Managers, Floor Managers, and Employees."
                    : "Manage team accounts, roles, and access status across your organization."}
                </CardDescription>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {creatableRoles.length > 0 && (
                <Button
                  id="btn-add-employee"
                  onClick={() => setShowCreateDialog(true)}
                  className="gradient-primary text-primary-foreground font-semibold flex items-center gap-2 shadow-glow-primary rounded-xl h-10 px-5"
                >
                  <UserPlus className="h-4 w-4" />
                  Add Account
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-0 space-y-4">
          <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
            {/* Search */}
            <div className="relative flex-1 max-w-xl">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground h-4 w-4 pointer-events-none" />
              <Input
                placeholder="Search by name, email, employee ID, role, or department..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10 pr-9 h-10 rounded-xl bg-background/70 border-border/70 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 rounded"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Bulk Actions */}
            {selectedUsers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-primary/10 border border-primary/25">
                <span className="text-xs font-semibold text-foreground mr-1">
                  {selectedUsers.length} selected
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleBulkAction("exit")}
                  className="h-8 text-rose-600 dark:text-rose-400 border-rose-500/30 hover:bg-rose-500/10"
                >
                  <UserX className="h-3.5 w-3.5 mr-1.5" />
                  Mark Exited
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleBulkAction("reactivate")}
                  className="h-8 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/10"
                >
                  <UserCheck className="h-3.5 w-3.5 mr-1.5" />
                  Reactivate
                </Button>
              </div>
            )}
          </div>

          {/* Role Quick-Filter Chips */}
          {availableRoleTabs.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-xs font-medium text-muted-foreground flex items-center gap-1 mr-1">
                <Filter className="h-3 w-3" />
                Role:
              </span>
              <button
                type="button"
                onClick={() => setRoleFilter("all")}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all border ${
                  roleFilter === "all"
                    ? "bg-primary/15 text-primary border-primary/40 shadow-sm"
                    : "bg-background/50 text-muted-foreground border-border/60 hover:text-foreground hover:border-border"
                }`}
              >
                All ({users.length})
              </button>
              {availableRoleTabs.map((roleKey) => {
                const meta = getRoleMeta(roleKey)
                const count = users.filter((u) => normalizeRole(u.role) === roleKey).length
                const isSelected = roleFilter === roleKey
                return (
                  <button
                    key={roleKey}
                    type="button"
                    onClick={() => setRoleFilter(isSelected ? "all" : roleKey)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all border ${
                      isSelected
                        ? `${meta.badgeClass} shadow-sm`
                        : "bg-background/50 text-muted-foreground border-border/60 hover:text-foreground hover:border-border"
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${meta.dotColor}`} />
                    <span>{meta.label}</span>
                    <span className="opacity-70">({count})</span>
                  </button>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Statistics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="relative overflow-hidden border-border/70 bg-card/90 hover:border-primary/40 transition-all duration-200 shadow-sm">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Total Accounts
              </p>
              <div className="text-3xl font-heading font-bold tabular-nums mt-1.5 text-foreground">
                {users.length}
              </div>
              <p className="text-xs text-muted-foreground mt-1">In your visible scope</p>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-primary/12 text-primary flex items-center justify-center border border-primary/20">
              <Users className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="relative overflow-hidden border-border/70 bg-card/90 hover:border-emerald-500/40 transition-all duration-200 shadow-sm">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Active Members
              </p>
              <div className="text-3xl font-heading font-bold tabular-nums mt-1.5 text-emerald-600 dark:text-emerald-400">
                {activeUsers.length}
              </div>
              <p className="text-xs text-muted-foreground mt-1">{activeRate}% active workforce</p>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/20">
              <UserCheck className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="relative overflow-hidden border-border/70 bg-card/90 hover:border-rose-500/40 transition-all duration-200 shadow-sm">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Exited Accounts
              </p>
              <div className="text-3xl font-heading font-bold tabular-nums mt-1.5 text-rose-600 dark:text-rose-400">
                {exitedUsers.length}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Deactivated / archived</p>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center border border-rose-500/20">
              <UserX className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="relative overflow-hidden border-border/70 bg-card/90 hover:border-blue-500/40 transition-all duration-200 shadow-sm">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Supervisors & Leads
              </p>
              <div className="text-3xl font-heading font-bold tabular-nums mt-1.5 text-blue-600 dark:text-blue-400">
                {leadershipCount}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Active Floor & Management</p>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-blue-500/12 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-500/20">
              <ShieldCheck className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Users Table */}
      <Card className="border-border/70 bg-card/90 shadow-lg overflow-hidden">
        <CardHeader className="border-b border-border/60 bg-muted/20 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="p-1 border border-border/50 bg-background/70 rounded-xl">
                <TabsTrigger
                  value="active"
                  className="rounded-lg data-[state=active]:bg-emerald-600 data-[state=active]:text-white dark:data-[state=active]:bg-emerald-500 dark:data-[state=active]:text-zinc-950 font-semibold transition-colors"
                >
                  Active Users ({activeUsers.length})
                </TabsTrigger>
                <TabsTrigger
                  value="exited"
                  className="rounded-lg data-[state=active]:bg-rose-600 data-[state=active]:text-white dark:data-[state=active]:bg-rose-500 dark:data-[state=active]:text-zinc-950 font-semibold transition-colors"
                >
                  Exited Users ({exitedUsers.length})
                </TabsTrigger>
                <TabsTrigger
                  value="all"
                  className="rounded-lg data-[state=active]:bg-blue-600 data-[state=active]:text-white dark:data-[state=active]:bg-blue-500 dark:data-[state=active]:text-zinc-950 font-semibold transition-colors"
                >
                  All Users ({users.length})
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="text-xs font-medium text-muted-foreground">
              Showing <span className="font-semibold text-foreground">{filteredUsers.length}</span> account{filteredUsers.length === 1 ? "" : "s"}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {filteredUsers.length === 0 ? (
            <div className="text-center py-14 text-muted-foreground">
              <Users className="mx-auto h-10 w-10 text-muted-foreground/50 mb-3" />
              <p className="font-medium text-foreground">No accounts found</p>
              <p className="text-xs mt-1">Try adjusting your search query, status tab, or role filter.</p>
            </div>
          ) : (
            <Table className="w-full min-w-[820px] lg:min-w-0 lg:table-fixed">
              <TableHeader>
                <TableRow className="bg-muted/30 hover:bg-muted/30 border-b border-border/60">
                  <TableHead className="w-[4%] pl-3 pr-1">
                    <input
                      type="checkbox"
                      checked={selectedUsers.length === filteredUsers.length && filteredUsers.length > 0}
                      onChange={(e) => handleSelectAll(e.target.checked)}
                      className="h-4 w-4 rounded border-border accent-emerald-500 cursor-pointer"
                    />
                  </TableHead>
                  <TableHead className="w-[8%] px-2 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Emp ID</TableHead>
                  <TableHead className="w-[16%] px-2 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Member</TableHead>
                  <TableHead className="w-[22%] px-2 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Email</TableHead>
                  <TableHead className="w-[14%] px-2 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Role</TableHead>
                  <TableHead className="w-[12%] px-2 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Department</TableHead>
                  <TableHead className="w-[9%] px-2 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Status</TableHead>
                  <TableHead className="w-[10%] px-2 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Joined</TableHead>
                  <TableHead className="w-[5%] text-right pl-1 pr-3 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsers.map((user) => {
                  const roleMeta = getRoleMeta(user.role)
                  const canManage = canManageTargetUser(currentUser, user.role)
                  const canDelete = canDeleteTargetUser(currentUser, user.role) && user._id !== currentUser?.id
                  const nextPromoRole = actorIsSuperAdmin ? getNextPromotionRole(user.role) : null
                  const nextDemoRole = actorIsSuperAdmin ? getNextDemotionRole(user.role) : null
                  const initials = (user.name || "U")
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .toUpperCase()
                    .slice(0, 2)
                  const displayEmpId = user.employeeId || formatEmployeeId(user.email)
                  return (
                  <TableRow
                    key={user._id}
                    className="hover:bg-primary/[0.04] transition-colors border-b border-border/50"
                  >
                    <TableCell className="pl-3 pr-1">
                      <input
                        type="checkbox"
                        checked={selectedUsers.includes(user._id)}
                        disabled={!canManage}
                        onChange={(e) => handleUserSelect(user._id, e.target.checked)}
                        className="h-4 w-4 rounded border-border accent-emerald-500 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                      />
                    </TableCell>
                    <TableCell className="px-2 font-mono font-bold text-xs text-primary">
                      <span className="block truncate" title={displayEmpId}>
                        {displayEmpId}
                      </span>
                    </TableCell>
                    <TableCell className="px-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-7 h-7 rounded-full bg-primary/12 border border-primary/25 text-primary flex items-center justify-center text-[11px] font-bold shrink-0">
                          {initials}
                        </div>
                        <span className="font-semibold text-foreground text-sm truncate" title={user.name}>
                          {user.name}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="px-2 text-muted-foreground text-xs xl:text-sm">
                      <span className="block truncate" title={user.email}>
                        {user.email}
                      </span>
                    </TableCell>
                    <TableCell className="px-2">
                      <Badge variant="outline" className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold border whitespace-nowrap ${roleMeta.badgeClass}`}>
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${roleMeta.dotColor}`} />
                        {roleMeta.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-2">
                      {user.department?.name ? (
                        <span
                          className="inline-block max-w-full truncate px-2 py-0.5 rounded-full text-[11px] font-medium bg-muted/60 text-foreground border border-border/60 align-middle"
                          title={user.department.name}
                        >
                          {user.department.name}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground/80 block truncate" title="No Department">
                          No Department
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="px-2 whitespace-nowrap">{getStatusBadge(user.stillExist)}</TableCell>
                    <TableCell className="px-2 text-xs text-muted-foreground whitespace-nowrap">
                      {format(new Date(user.createdAt), "MMM d, yyyy")}
                    </TableCell>
                    <TableCell className="text-right pl-1 pr-3">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" className="h-8 w-8 p-0">
                              <span className="sr-only">Open menu</span>
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuLabel>Actions</DropdownMenuLabel>
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.preventDefault()
                                e.stopPropagation()
                                setViewingUser(user)
                                setShowViewDialog(true)
                              }}
                              className="cursor-pointer"
                            >
                              <Eye className="mr-2 h-4 w-4" />
                              View Details
                            </DropdownMenuItem>
                            {canManage && (
                              <>
                                <DropdownMenuItem
                                  onClick={(e) => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    setEditingUser({ ...user, password: "", role: normalizeRole(user.role) })
                                    setShowEditDialog(true)
                                    setShowPassword(false)
                                    setChangeEditPassword(false)
                                  }}
                                  className="cursor-pointer"
                                >
                                  <Edit className="mr-2 h-4 w-4" />
                                  Edit User
                                </DropdownMenuItem>
                                {actorIsSuperAdmin && (nextPromoRole || nextDemoRole) && (
                                  <>
                                    <DropdownMenuSeparator />
                                    {nextPromoRole && (
                                      <DropdownMenuItem
                                        className="text-emerald-600 dark:text-emerald-400 focus:text-emerald-700 dark:focus:text-emerald-300 cursor-pointer font-medium"
                                        onClick={(e) => {
                                          e.preventDefault()
                                          e.stopPropagation()
                                          setRoleChangeTarget({
                                            user,
                                            fromRole: normalizeRole(user.role),
                                            toRole: nextPromoRole,
                                            direction: "promote",
                                          })
                                        }}
                                      >
                                        <ArrowUpCircle className="mr-2 h-4 w-4" />
                                        Promote to {getRoleMeta(nextPromoRole).label}
                                      </DropdownMenuItem>
                                    )}
                                    {nextDemoRole && (
                                      <DropdownMenuItem
                                        className="text-amber-600 dark:text-amber-400 focus:text-amber-700 dark:focus:text-amber-300 cursor-pointer font-medium"
                                        onClick={(e) => {
                                          e.preventDefault()
                                          e.stopPropagation()
                                          setRoleChangeTarget({
                                            user,
                                            fromRole: normalizeRole(user.role),
                                            toRole: nextDemoRole,
                                            direction: "demote",
                                          })
                                        }}
                                      >
                                        <ArrowDownCircle className="mr-2 h-4 w-4" />
                                        Demote to {getRoleMeta(nextDemoRole).label}
                                      </DropdownMenuItem>
                                    )}
                                  </>
                                )}
                                <DropdownMenuSeparator />
                                {user.stillExist === 1 ? (
                                  <DropdownMenuItem
                                    className="text-red-600 cursor-pointer"
                                    onClick={(e) => {
                                      e.preventDefault()
                                      e.stopPropagation()
                                      handleSingleUserAction(user._id, 0, user.name)
                                    }}
                                  >
                                    <UserX className="mr-2 h-4 w-4" />
                                    Mark as Exited
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem
                                    className="text-green-600 cursor-pointer"
                                    onClick={(e) => {
                                      e.preventDefault()
                                      e.stopPropagation()
                                      handleSingleUserAction(user._id, 1, user.name)
                                    }}
                                  >
                                    <UserCheck className="mr-2 h-4 w-4" />
                                    Reactivate User
                                  </DropdownMenuItem>
                                )}
                              </>
                            )}
                            {canDelete && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="text-red-600 bg-red-50 hover:bg-red-100 hover:text-red-700 dark:bg-red-950/50 dark:hover:bg-red-900/50 cursor-pointer font-semibold"
                                  onClick={(e) => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    handleDeleteUser(user)
                                  }}
                                >
                                  <Trash className="mr-2 h-4 w-4" />
                                  Delete User Permanently
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
          )}
        </CardContent>
      </Card>

      {/* Confirmation Dialog */}
      <Dialog open={showConfirmDialog} onOpenChange={(open) => {
        setShowConfirmDialog(open)
        if (!open) {
          setSingleUserAction(null)
        }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Confirm Action
            </DialogTitle>
            <DialogDescription>
              {singleUserAction ? (
                <>
                  Are you sure you want to {actionType === "reactivate" ? "reactivate" : "mark as exited"} <strong>{singleUserAction.userName}</strong>?
                  {actionType === "reactivate" && (
                    <div className="mt-2 p-3 bg-green-50 border border-green-200 rounded-md">
                      <p className="text-sm text-green-800">
                        <strong>Note:</strong> This user will regain access to the system and will appear in active user lists.
                      </p>
                    </div>
                  )}
                  {actionType === "exit" && (
                    <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-md">
                      <p className="text-sm text-amber-800">
                        <strong>Note:</strong> This user will no longer appear in most lists and won't be able to access the system.
                        They can be reactivated later if needed.
                      </p>
                    </div>
                  )}
                </>
              ) : (
                <>
                  Are you sure you want to {actionType === "reactivate" ? "reactivate" : "mark as exited"} {selectedUsers.length} user(s)?
                  {actionType === "exit" && (
                    <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-md">
                      <p className="text-sm text-amber-800">
                        <strong>Note:</strong> Exited users will no longer appear in most lists and won't be able to access the system.
                        They can be reactivated later if needed.
                      </p>
                    </div>
                  )}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowConfirmDialog(false)
                setSingleUserAction(null)
              }}
              disabled={isUpdating}
            >
              Cancel
            </Button>
            <Button
              onClick={handleConfirmAction}
              disabled={isUpdating}
              className={actionType === "reactivate" ? "bg-green-600 hover:bg-green-700" : "bg-red-600 hover:bg-red-700"}
            >
              {isUpdating ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : actionType === "reactivate" ? (
                <CheckCircle className="mr-2 h-4 w-4" />
              ) : (
                <XCircle className="mr-2 h-4 w-4" />
              )}
              {singleUserAction
                ? (actionType === "reactivate" ? "Reactivate User" : "Mark as Exited")
                : (actionType === "reactivate" ? "Reactivate Users" : "Mark as Exited")
              }
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View Details Dialog */}
      <Dialog open={showViewDialog} onOpenChange={setShowViewDialog}>
        <DialogContent className="sm:max-w-[650px] border-l-4 border-l-purple-600 dark:border-l-purple-400 shadow-2xl">
          <DialogHeader className="pb-5 border-b border-purple-500/20 bg-purple-500/10 -mx-6 -mt-6 px-6 pt-6 mb-4 rounded-t-lg">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-full bg-purple-600 shadow-md">
                <Eye className="h-5 w-5 text-white" />
              </div>
              <div>
                <DialogTitle className="text-2xl font-heading font-bold text-foreground">
                  User Details
                </DialogTitle>
                <DialogDescription className="text-sm sm:text-base mt-0.5 text-muted-foreground">
                  Complete information about this user
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {viewingUser && (
            <div className="space-y-6 py-4">
              {/* User Header Card */}
              <div className="p-5 rounded-xl bg-purple-500/10 border border-purple-500/25 shadow-sm">
                <div className="flex items-center gap-4">
                  <div className="h-14 w-14 rounded-full bg-purple-600 flex items-center justify-center text-xl font-bold text-white shadow-md ring-2 ring-purple-500/30">
                    {viewingUser.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-xl font-bold text-foreground truncate">{viewingUser.name}</h3>
                    <p className="text-sm text-muted-foreground flex items-center gap-1 mt-1 truncate">
                      <Mail className="h-3.5 w-3.5 shrink-0" />
                      {viewingUser.email}
                    </p>
                  </div>
                  {getStatusBadge(viewingUser.stillExist)}
                </div>
              </div>

              {/* Information Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Role Card */}
                <div className="p-4 rounded-xl border border-blue-500/25 bg-blue-500/10">
                  <Label className="text-xs font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider flex items-center gap-1">
                    <UserCog className="h-4 w-4" />
                    Role
                  </Label>
                  <div className="mt-3">
                    <Badge variant="outline" className={`inline-flex items-center gap-1.5 text-sm font-bold px-3 py-1 border ${getRoleMeta(viewingUser.role).badgeClass}`}>
                      <span className={`w-2 h-2 rounded-full ${getRoleMeta(viewingUser.role).dotColor}`} />
                      {getRoleMeta(viewingUser.role).label}
                    </Badge>
                  </div>
                </div>

                {/* Department Card */}
                <div className="p-4 rounded-xl border border-emerald-500/25 bg-emerald-500/10">
                  <Label className="text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-1">
                    <Building2 className="h-4 w-4" />
                    Department
                  </Label>
                  <div className="mt-3">
                    <span className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                      {viewingUser.department?.name || "No Department"}
                    </span>
                  </div>
                </div>

                {/* Joined Date Card */}
                <div className="p-4 rounded-xl border border-amber-500/25 bg-amber-500/10 sm:col-span-2">
                  <Label className="text-xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1">
                    <Calendar className="h-4 w-4" />
                    Joined Date
                  </Label>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-amber-700 dark:text-amber-300">
                      {format(new Date(viewingUser.createdAt), "MMMM d, yyyy")}
                    </span>
                    <span className="text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-500/15 px-2 py-1 rounded">
                      {format(new Date(viewingUser.createdAt), "EEEE")}
                    </span>
                  </div>
                </div>
              </div>

              {/* Additional Info */}
              <div className="p-4 rounded-xl bg-muted/40 border border-border/60">
                <div className="flex justify-between items-center gap-2">
                  <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">User ID</span>
                  <code className="text-xs font-mono bg-background px-3 py-1.5 rounded-lg border border-border/70 text-foreground font-semibold">
                    {viewingUser._id}
                  </code>
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="pt-5 border-t border-border/60 gap-2 bg-muted/30 -mx-6 -mb-6 px-6 pb-6 mt-6 rounded-b-lg">
            <Button
              variant="outline"
              onClick={() => setShowViewDialog(false)}
              className="rounded-xl font-semibold"
            >
              Close
            </Button>
            <Button
              onClick={() => {
                setShowViewDialog(false)
                setEditingUser({ ...viewingUser, password: "" })
                setShowEditDialog(true)
                setShowPassword(false)
                setChangeEditPassword(false)
              }}
              className="gradient-primary text-primary-foreground shadow-sm font-semibold rounded-xl"
            >
              <Edit className="mr-2 h-4 w-4" />
              Edit User
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog
        open={showEditDialog}
        onOpenChange={(open) => {
          setShowEditDialog(open)
          if (!open) {
            setEditingUser(null)
            setShowPassword(false)
            setChangeEditPassword(false)
          }
        }}
      >
        <DialogContent className="sm:max-w-[550px] border-l-4 border-l-primary shadow-2xl">
          <DialogHeader className="pb-5 border-b border-primary/20 bg-primary/10 -mx-6 -mt-6 px-6 pt-6 mb-4 rounded-t-lg">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-full bg-primary text-primary-foreground shadow-md">
                <Edit className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-2xl font-heading font-bold text-foreground">
                  Edit User
                </DialogTitle>
                <DialogDescription className="text-sm sm:text-base mt-0.5 text-muted-foreground">
                  Make changes to the user details
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {editingUser && (
            <div className="grid gap-5 py-4">
              {/* Full Name */}
              <div className="space-y-2">
                <Label htmlFor="edit-name" className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <UserCog className="h-4 w-4 text-primary" />
                  Full Name
                </Label>
                <Input
                  id="edit-name"
                  name="edit_user_name"
                  autoComplete="off"
                  value={editingUser.name}
                  onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
                  className="bg-background border-border/70 h-11 font-medium text-foreground rounded-xl"
                  placeholder="Enter full name"
                />
              </div>

              {/* Email */}
              <div className="space-y-2">
                <Label htmlFor="edit-email" className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Mail className="h-4 w-4 text-primary" />
                  Email Address
                </Label>
                <Input
                  id="edit-email"
                  name="edit_user_email"
                  type="email"
                  autoComplete="off"
                  value={editingUser.email}
                  onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                  className="bg-background border-border/70 h-11 font-medium text-foreground rounded-xl"
                  placeholder="Enter email address"
                />
              </div>

              {/* Password (opt-in only to prevent browser password-manager autofill overwrites) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="edit-password-toggle" className="text-sm font-semibold text-foreground flex items-center gap-2">
                    <svg className="h-4 w-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                    </svg>
                    Password
                  </Label>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground cursor-pointer select-none">
                    <input
                      id="edit-password-toggle"
                      type="checkbox"
                      checked={changeEditPassword}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setChangeEditPassword(checked)
                        if (!checked) {
                          setEditingUser({ ...editingUser, password: "" })
                          setShowPassword(false)
                        }
                      }}
                      className="rounded border-border"
                    />
                    Change password
                  </label>
                </div>
                {changeEditPassword ? (
                  <div className="relative">
                    <Input
                      id="edit-password"
                      name="edit_user_new_password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="Enter new password (min 6 characters)"
                      value={editingUser.password || ""}
                      onChange={(e) => setEditingUser({ ...editingUser, password: e.target.value })}
                      className="bg-background border-border/70 pr-10 h-11 font-medium text-foreground rounded-xl"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors p-1 hover:bg-muted rounded"
                      tabIndex={-1}
                    >
                      {showPassword ? (
                        <EyeOff className="h-5 w-5" />
                      ) : (
                        <Eye className="h-5 w-5" />
                      )}
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground bg-muted/40 border border-border/50 rounded-xl px-3 py-2.5">
                    Existing password will remain unchanged. Enable &ldquo;Change password&rdquo; above only if you want to set a new password.
                  </p>
                )}
              </div>

              {/* Role */}
              <div className="space-y-2">
                <Label htmlFor="edit-role" className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <UserCog className="h-4 w-4 text-primary" />
                  Role
                </Label>
                <Select
                  value={editingUser.role}
                  onValueChange={(value) => setEditingUser({ ...editingUser, role: value })}
                >
                  <SelectTrigger id="edit-role" className="bg-background border-border/70 h-11 font-medium rounded-xl">
                    <SelectValue placeholder="Select a role" />
                  </SelectTrigger>
                  <SelectContent>
                    {creatableRoles.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <div className="flex items-center gap-2 font-medium">
                          <div className={`h-2.5 w-2.5 rounded-full ${opt.dotColor}`}></div>
                          {opt.label}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {editingUser.role && (
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {getRoleMeta(editingUser.role).description}
                  </p>
                )}
              </div>

              {/* Info Alert */}
              <div className="p-4 rounded-xl bg-blue-500/10 border border-blue-500/25">
                <p className="text-sm text-blue-700 dark:text-blue-300 flex items-center gap-2 font-medium">
                  <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                  Changes will be saved immediately and the user will be notified.
                </p>
              </div>
            </div>
          )}

          <DialogFooter className="pt-5 border-t border-border/60 gap-2 bg-muted/30 -mx-6 -mb-6 px-6 pb-6 mt-6 rounded-b-lg">
            <Button
              variant="outline"
              onClick={() => {
                setShowEditDialog(false)
                setEditingUser(null)
                setShowPassword(false)
                setChangeEditPassword(false)
              }}
              disabled={isUpdating}
              className="rounded-xl font-semibold"
            >
              Cancel
            </Button>
            <Button
              onClick={handleUpdateUser}
              disabled={isUpdating}
              className="bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 dark:from-blue-500 dark:to-blue-600 dark:hover:from-blue-600 dark:hover:to-blue-700 min-w-[140px] shadow-lg font-semibold"
            >
              {isUpdating ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <CheckCircle className="mr-2 h-4 w-4" />
                  Save Changes
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete User Confirmation Dialog */}
      <Dialog open={showDeleteDialog} onOpenChange={(open) => {
        setShowDeleteDialog(open)
        if (!open) {
          setUserToDelete(null)
        }
      }}>
        <DialogContent className="sm:max-w-[450px] border-l-4 border-l-red-600">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <Trash className="h-5 w-5" />
              Delete User Permanently
            </DialogTitle>
            <DialogDescription className="text-base pt-2">
              {userToDelete && (
                <div className="space-y-4">
                  <p>
                    Are you sure you want to <span className="font-semibold text-red-600">permanently delete</span> the user <strong>"{userToDelete.name}"</strong>?
                  </p>
                  <div className="p-3 bg-red-50 border border-red-200 rounded-md dark:bg-red-950/30 dark:border-red-800">
                    <p className="text-sm text-red-800 dark:text-red-300">
                      <strong>⚠️ Warning:</strong> This action cannot be undone. The user and all their associated data will be permanently removed from the system.
                    </p>
                  </div>
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-md dark:bg-amber-950/30 dark:border-amber-800">
                    <p className="text-sm text-amber-800 dark:text-amber-300">
                      <strong>Tip:</strong> If you want to keep user history, consider using "Mark as Exited" instead.
                    </p>
                  </div>
                </div>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 pt-4">
            <Button
              variant="outline"
              onClick={() => {
                setShowDeleteDialog(false)
                setUserToDelete(null)
              }}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDeleteUser}
              disabled={isDeleting}
              className="bg-red-600 hover:bg-red-700"
            >
              {isDeleting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash className="mr-2 h-4 w-4" />
                  Delete Permanently
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create New Account Dialog */}
      <Dialog
        open={showCreateDialog}
        onOpenChange={(open) => {
          setShowCreateDialog(open)
          if (!open) setShowCreatePassword(false)
        }}
      >
        <DialogContent className="sm:max-w-[520px] border-l-4 border-l-primary shadow-2xl overflow-hidden">
          <DialogHeader className="pb-5 border-b border-primary/20 bg-primary/10 -mx-6 -mt-6 px-6 pt-6 mb-2 rounded-t-lg">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-full bg-primary text-primary-foreground shadow-md">
                <UserPlus className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-xl font-heading font-bold text-foreground">
                  Create Account
                </DialogTitle>
                <DialogDescription className="text-sm mt-0.5 text-muted-foreground">
                  Add an authorized member to your organization.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <form onSubmit={handleCreateUser} autoComplete="off" className="space-y-4 pt-2">
            <div className="space-y-2">
              <Label htmlFor="create-name" className="text-sm font-semibold text-foreground flex items-center gap-2">
                <User className="h-4 w-4 text-primary" />
                Full Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id="create-name"
                name="create_full_name"
                autoComplete="off"
                placeholder="Enter full name"
                value={createFormData.name}
                onChange={(e) => setCreateFormData({ ...createFormData, name: e.target.value })}
                className="h-11 rounded-xl bg-background border-border/70 font-medium text-foreground focus-visible:ring-2 focus-visible:ring-primary/25"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="create-email" className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Mail className="h-4 w-4 text-primary" />
                Corporate Email Address <span className="text-destructive">*</span>
              </Label>
              <Input
                id="create-email"
                name="create_org_email"
                type="email"
                autoComplete="off"
                placeholder="name.bhiv@gmail.com"
                value={createFormData.email}
                onChange={(e) => setCreateFormData({ ...createFormData, email: e.target.value })}
                className="h-11 rounded-xl bg-background border-border/70 font-medium text-foreground focus-visible:ring-2 focus-visible:ring-primary/25"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="create-password" className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Lock className="h-4 w-4 text-primary" />
                Password <span className="text-destructive">*</span>
              </Label>
              <div className="relative">
                <Input
                  id="create-password"
                  name="create_user_password"
                  type={showCreatePassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Enter password"
                  value={createFormData.password}
                  onChange={(e) => setCreateFormData({ ...createFormData, password: e.target.value })}
                  className="h-11 rounded-xl bg-background border-border/70 pr-11 font-medium text-foreground focus-visible:ring-2 focus-visible:ring-primary/25"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCreatePassword((prev) => !prev)}
                  aria-label={showCreatePassword ? "Hide password" : "Show password"}
                  title={showCreatePassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors p-1.5 hover:bg-muted rounded-lg"
                >
                  {showCreatePassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-2">
                <Label htmlFor="create-role" className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <UserCog className="h-4 w-4 text-primary" />
                  Role
                </Label>
                <Select
                  value={createFormData.role}
                  onValueChange={(val) => setCreateFormData({ ...createFormData, role: val })}
                >
                  <SelectTrigger id="create-role" className="h-11 rounded-xl bg-background border-border/70 font-medium">
                    <SelectValue placeholder="Select role" />
                  </SelectTrigger>
                  <SelectContent>
                    {creatableRoles.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <div className="flex items-center gap-2 font-medium">
                          <span className={`h-2 w-2 rounded-full ${opt.dotColor}`} />
                          <span>{opt.label}</span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="create-dept" className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Briefcase className="h-4 w-4 text-primary" />
                  Department
                </Label>
                <Select
                  value={createFormData.department}
                  onValueChange={(val) => setCreateFormData({ ...createFormData, department: val })}
                >
                  <SelectTrigger id="create-dept" className="h-11 rounded-xl bg-background border-border/70 font-medium">
                    <SelectValue placeholder="Select department" />
                  </SelectTrigger>
                  <SelectContent>
                    {departmentsList.map((dept) => (
                      <SelectItem key={dept._id || dept.id} value={dept._id || dept.id}>
                        {dept.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {createFormData.role && (
              <div className="rounded-xl border border-border/70 bg-muted/40 p-3 flex items-start gap-2.5">
                <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${getRoleMeta(createFormData.role).dotColor}`} />
                <div className="text-xs text-muted-foreground leading-relaxed">
                  <span className="font-semibold text-foreground">{getRoleMeta(createFormData.role).label}: </span>
                  {getRoleMeta(createFormData.role).description}
                </div>
              </div>
            )}

            <DialogFooter className="pt-4 border-t border-border/60 gap-2 bg-muted/20 -mx-6 -mb-6 px-6 pb-6 mt-4 rounded-b-lg">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setShowCreateDialog(false)
                  setShowCreatePassword(false)
                }}
                disabled={isCreating}
                className="rounded-xl font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                id="btn-submit-create-employee"
                disabled={isCreating}
                className="gradient-primary text-primary-foreground font-semibold rounded-xl shadow-sm min-w-[150px]"
              >
                {isCreating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Creating...
                  </>
                ) : (
                  <>
                    <CheckCircle className="mr-2 h-4 w-4" />
                    Create Account
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* SuperAdmin Promote / Demote Role Confirmation Dialog */}
      <Dialog
        open={Boolean(roleChangeTarget)}
        onOpenChange={(open) => {
          if (!open && !isChangingRole) setRoleChangeTarget(null)
        }}
      >
        <DialogContent className={`sm:max-w-[460px] border-l-4 shadow-2xl ${
          roleChangeTarget?.direction === "promote"
            ? "border-l-emerald-500"
            : "border-l-amber-500"
        }`}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-bold">
              {roleChangeTarget?.direction === "promote" ? (
                <ArrowUpCircle className="h-5 w-5 text-emerald-500" />
              ) : (
                <ArrowDownCircle className="h-5 w-5 text-amber-500" />
              )}
              {roleChangeTarget?.direction === "promote" ? "Confirm Role Promotion" : "Confirm Role Demotion"}
            </DialogTitle>
            <DialogDescription>
              Adjust access level for{" "}
              <span className="font-semibold text-foreground">{roleChangeTarget?.user?.name}</span>{" "}
              ({roleChangeTarget?.user?.email}).
            </DialogDescription>
          </DialogHeader>

          {roleChangeTarget && (
            <div className="space-y-4 py-2">
              <div className="flex items-center justify-center gap-3 p-4 rounded-xl bg-muted/40 border border-border/70">
                <Badge
                  variant="outline"
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold border ${getRoleMeta(roleChangeTarget.fromRole).badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${getRoleMeta(roleChangeTarget.fromRole).dotColor}`} />
                  {getRoleMeta(roleChangeTarget.fromRole).label}
                </Badge>

                <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />

                <Badge
                  variant="outline"
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold border ${getRoleMeta(roleChangeTarget.toRole).badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${getRoleMeta(roleChangeTarget.toRole).dotColor}`} />
                  {getRoleMeta(roleChangeTarget.toRole).label}
                </Badge>
              </div>

              <div className="rounded-xl border border-border/70 bg-background/60 p-3 text-xs text-muted-foreground leading-relaxed">
                <span className="font-semibold text-foreground">
                  New Access ({getRoleMeta(roleChangeTarget.toRole).label}):{" "}
                </span>
                {getRoleMeta(roleChangeTarget.toRole).description}
              </div>

              {roleChangeTarget.user._id === currentUser?.id && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    You are changing your own account role. Sign out and sign back in after confirming for the updated permissions to take effect.
                  </span>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setRoleChangeTarget(null)}
              disabled={isChangingRole}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleConfirmRoleChange}
              disabled={isChangingRole}
              className={
                roleChangeTarget?.direction === "promote"
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  : "bg-amber-600 hover:bg-amber-700 text-white font-semibold"
              }
            >
              {isChangingRole ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Updating...
                </>
              ) : roleChangeTarget?.direction === "promote" ? (
                <>
                  <ArrowUpCircle className="mr-2 h-4 w-4" />
                  Promote Now
                </>
              ) : (
                <>
                  <ArrowDownCircle className="mr-2 h-4 w-4" />
                  Demote Now
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}