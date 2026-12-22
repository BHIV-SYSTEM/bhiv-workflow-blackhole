import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Mail,
  Calendar,
  MapPin,
  Phone,
  CheckCircle,
  Clock,
  AlertCircle,
  TrendingUp,
  Award,
  Activity,
  Briefcase,
  Sparkles,
  CheckSquare
} from 'lucide-react';
import { getUserDetails, getUserTasks, getUserPerformance } from '@/lib/user-api';
import { formatDate } from '@/lib/dateFormat';

export function UserDetailsModal({ user, isOpen, onClose }) {
  const [userDetails, setUserDetails] = useState(null);
  const [userTasks, setUserTasks] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen && user) {
      fetchUserDetails();
    }
  }, [isOpen, user]);

  const fetchUserDetails = async () => {
    setLoading(true);
    try {
      const [details, tasks, performance] = await Promise.all([
        getUserDetails(user._id || user.id),
        getUserTasks(user._id || user.id),
        getUserPerformance(user._id || user.id)
      ]);

      // The search result is always a usable fallback: if GET /users/:id fails
      // (401/404/network) we still render real fields instead of crashing on
      // an empty object. No mock values are ever injected here.
      const base = details || user || {};

      const enhancedDetails = {
        ...base,
        ...performance,
        name: base.name || user?.name || 'Unknown User',
        email: base.email || user?.email || null,
        role: base.role || user?.role || null,
        department: base.department || user?.department || null,
        avatar: base.avatar || user?.avatar || null,
        joinDate: base.joinDate || base.createdAt || user?.joinDate || user?.createdAt || null,
        completionRate: Number.isFinite(performance?.completionRate)
          ? performance.completionRate
          : (Number.isFinite(user?.completionRate) ? user.completionRate : 0)
      };

      setUserDetails(enhancedDetails);
      setUserTasks(Array.isArray(tasks) ? tasks : []);
    } catch (error) {
      console.error('Error fetching user details:', error);
      // Never fall back to invented data — show what we actually know.
      setUserDetails({
        ...(user || {}),
        name: user?.name || 'Unknown User',
        completionRate: Number.isFinite(user?.completionRate) ? user.completionRate : 0
      });
      setUserTasks([]);
    } finally {
      setLoading(false);
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'completed':
        return { label: 'Completed', className: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30', dot: 'bg-emerald-500' };
      case 'in-progress':
        return { label: 'In Progress', className: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30', dot: 'bg-blue-500' };
      case 'pending':
        return { label: 'Pending', className: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30', dot: 'bg-amber-500' };
      case 'overdue':
        return { label: 'Overdue', className: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30', dot: 'bg-rose-500' };
      default:
        return { label: status || 'Open', className: 'bg-muted text-muted-foreground border-border', dot: 'bg-slate-400' };
    }
  };

  const getPriorityColor = (priority) => {
    switch (priority) {
      case 'high': return 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/25';
      case 'medium': return 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/25';
      case 'low': return 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25';
      default: return 'text-muted-foreground bg-muted border-border';
    }
  };

  if (!user) return null;

  const deptLabel = typeof userDetails?.department === 'object'
    ? userDetails?.department?.name
    : userDetails?.department;

  const validTasks = userTasks.filter(task => task && task.title);

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-3xl p-0 overflow-hidden border border-border bg-card text-card-foreground shadow-2xl rounded-2xl gap-0">
        {/* Top Accent Strip */}
        <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-primary to-violet-500" />

        <DialogHeader className="px-6 pt-5 pb-4 border-b border-border/70 bg-muted/20">
          <DialogTitle className="text-lg font-extrabold tracking-tight text-foreground flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-primary" />
            User Details
          </DialogTitle>
        </DialogHeader>

        <div className="max-h-[calc(90vh-5rem)] overflow-y-auto custom-scrollbar p-6">
          {loading ? (
            <div className="space-y-5 animate-pulse">
              <div className="flex items-center gap-4 p-5 rounded-2xl border border-border bg-muted/20">
                <div className="h-16 w-16 rounded-full bg-muted shrink-0" />
                <div className="space-y-2.5 flex-1">
                  <div className="h-5 w-48 rounded bg-muted" />
                  <div className="h-4 w-72 rounded bg-muted/70" />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="h-24 rounded-xl bg-muted/40 border border-border/60" />
                ))}
              </div>
              <div className="h-28 rounded-xl bg-muted/30 border border-border/60" />
            </div>
          ) : userDetails ? (
            <div className="space-y-5">
              {/* User Hero Profile Card */}
              <div className="rounded-2xl border border-border bg-gradient-to-br from-primary/5 via-card to-card p-5 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
                  <Avatar className="h-16 w-16 sm:h-20 sm:w-20 ring-4 ring-primary/20 shadow-lg shrink-0">
                    <AvatarImage src={userDetails.avatar} alt={userDetails.name} />
                    <AvatarFallback className="bg-gradient-primary text-primary-foreground text-xl font-extrabold">
                      {String(userDetails.name || '')
                        .split(' ')
                        .map(n => n[0])
                        .filter(Boolean)
                        .slice(0, 2)
                        .join('')
                        .toUpperCase() || '?'}
                    </AvatarFallback>
                  </Avatar>

                  <div className="flex-1 min-w-0 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-foreground">
                        {userDetails.name}
                      </h2>
                      {userDetails.role && (
                        <Badge className="gradient-primary text-primary-foreground font-semibold text-xs px-2.5 py-0.5 capitalize whitespace-nowrap shadow-sm">
                          {userDetails.role}
                        </Badge>
                      )}
                      {deptLabel && (
                        <Badge variant="outline" className="text-xs font-medium px-2.5 py-0.5 bg-muted/50 border-border whitespace-nowrap">
                          <Briefcase className="h-3 w-3 mr-1 text-primary" />
                          {deptLabel}
                        </Badge>
                      )}
                    </div>

                    {userDetails.bio && (
                      <p className="text-sm text-muted-foreground leading-relaxed">{userDetails.bio}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm text-muted-foreground pt-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Mail className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span className="truncate">{userDetails.email || '—'}</span>
                      </div>
                      {userDetails.phone && (
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          <Phone className="h-3.5 w-3.5 text-primary shrink-0" />
                          <span>{userDetails.phone}</span>
                        </div>
                      )}
                      {userDetails.location && (
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          <MapPin className="h-3.5 w-3.5 text-primary shrink-0" />
                          <span>{userDetails.location}</span>
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <Calendar className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span>Joined {formatDate(userDetails.joinDate || userDetails.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Stats KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                <Card className="border-emerald-500/25 bg-emerald-500/5 shadow-none">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-1.5">
                    <div className="h-9 w-9 rounded-xl bg-emerald-500/15 flex items-center justify-center">
                      <CheckCircle className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                    </div>
                    <div className="text-2xl font-extrabold text-foreground tabular-nums">{userDetails.completed ?? 0}</div>
                    <div className="text-xs font-semibold text-muted-foreground whitespace-nowrap">Completed</div>
                  </CardContent>
                </Card>

                <Card className="border-blue-500/25 bg-blue-500/5 shadow-none">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-1.5">
                    <div className="h-9 w-9 rounded-xl bg-blue-500/15 flex items-center justify-center">
                      <Clock className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                    </div>
                    <div className="text-2xl font-extrabold text-foreground tabular-nums">{userDetails.inProgress ?? 0}</div>
                    <div className="text-xs font-semibold text-muted-foreground whitespace-nowrap">In Progress</div>
                  </CardContent>
                </Card>

                <Card className="border-amber-500/25 bg-amber-500/5 shadow-none">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-1.5">
                    <div className="h-9 w-9 rounded-xl bg-amber-500/15 flex items-center justify-center">
                      <AlertCircle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                    </div>
                    <div className="text-2xl font-extrabold text-foreground tabular-nums">{userDetails.overdue ?? 0}</div>
                    <div className="text-xs font-semibold text-muted-foreground whitespace-nowrap">Overdue</div>
                  </CardContent>
                </Card>

                <Card className="border-purple-500/25 bg-purple-500/5 shadow-none">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-1.5">
                    <div className="h-9 w-9 rounded-xl bg-purple-500/15 flex items-center justify-center">
                      <Award className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                    </div>
                    <div className="text-2xl font-extrabold text-foreground tabular-nums">
                      {Number.isFinite(userDetails.performanceScore) ? userDetails.performanceScore : '—'}
                    </div>
                    <div className="text-xs font-semibold text-muted-foreground whitespace-nowrap">Performance</div>
                  </CardContent>
                </Card>
              </div>

              {/* Completion Rate */}
              <Card className="border-border bg-card shadow-sm">
                <CardHeader className="pb-2 pt-4 px-5">
                  <CardTitle className="text-sm font-bold flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <TrendingUp className="h-4 w-4 text-primary" />
                      Completion Rate
                    </span>
                    <Badge variant="outline" className="text-xs font-bold border-primary/30 bg-primary/10 text-primary">
                      {userDetails.completionRate}%
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="px-5 pb-4 pt-1 space-y-2.5">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Overall Progress</span>
                    <span>Avg completion time: <strong className="text-foreground">{userDetails.avgCompletionTime || userDetails.averageCompletionTime || 'N/A'}</strong></span>
                  </div>
                  <Progress value={userDetails.completionRate} className="h-2.5" />
                </CardContent>
              </Card>

              {/* Tabs for detailed information */}
              <Tabs defaultValue="tasks" className="w-full">
                <TabsList className="grid w-full grid-cols-3 h-auto p-1 bg-muted/70 dark:bg-zinc-900/80 border border-border rounded-xl">
                  <TabsTrigger
                    value="tasks"
                    className="rounded-lg py-2 text-xs font-semibold text-muted-foreground data-[state=active]:bg-background dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-foreground data-[state=active]:shadow-sm"
                  >
                    Tasks ({validTasks.length})
                  </TabsTrigger>
                  <TabsTrigger
                    value="skills"
                    className="rounded-lg py-2 text-xs font-semibold text-muted-foreground data-[state=active]:bg-background dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-foreground data-[state=active]:shadow-sm"
                  >
                    Skills ({(userDetails.skills || []).length})
                  </TabsTrigger>
                  <TabsTrigger
                    value="activity"
                    className="rounded-lg py-2 text-xs font-semibold text-muted-foreground data-[state=active]:bg-background dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-foreground data-[state=active]:shadow-sm"
                  >
                    Activity
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="tasks" className="space-y-3 mt-4">
                  {validTasks.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border p-8 text-center">
                      <CheckSquare className="h-8 w-8 text-muted-foreground/50 mx-auto mb-2" />
                      <p className="text-sm font-medium text-muted-foreground">No tasks assigned to this user yet.</p>
                    </div>
                  ) : (
                    validTasks.map((task) => {
                      const statusMeta = getStatusBadge(task.status);
                      return (
                        <Card key={task._id || task.id} className="border-border/70 bg-card hover:border-primary/30 transition-colors shadow-none">
                          <CardContent className="p-4">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex-1 min-w-0">
                                <h4 className="font-semibold text-sm text-foreground mb-2 truncate">{task.title}</h4>
                                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                  <Badge variant="outline" className={`text-[11px] capitalize ${getPriorityColor(task.priority)}`}>
                                    {task.priority || 'normal'}
                                  </Badge>
                                  <Badge variant="outline" className={`text-[11px] flex items-center gap-1 ${statusMeta.className}`}>
                                    <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
                                    {statusMeta.label}
                                  </Badge>
                                  <span>Due: {formatDate(task.dueDate)}</span>
                                  <span>• {task.department?.name || task.department || 'No Department'}</span>
                                </div>
                                {typeof task.progress === 'number' && task.progress > 0 && (
                                  <div className="mt-2.5 flex items-center gap-2">
                                    <Progress value={task.progress} className="h-1.5 flex-1" />
                                    <span className="text-[11px] font-medium text-muted-foreground tabular-nums">{task.progress}%</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })
                  )}
                </TabsContent>

                <TabsContent value="skills" className="space-y-3 mt-4">
                  {(userDetails.skills || []).length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border p-8 text-center">
                      <Sparkles className="h-8 w-8 text-muted-foreground/50 mx-auto mb-2" />
                      <p className="text-sm font-medium text-muted-foreground">No skills on file for this user.</p>
                    </div>
                  ) : (
                    <Card className="border-border/70 shadow-none">
                      <CardContent className="p-4">
                        <div className="flex flex-wrap gap-2">
                          {(userDetails.skills || []).map((skill, index) => (
                            <Badge key={index} variant="secondary" className="px-3 py-1 text-xs font-medium">
                              {skill}
                            </Badge>
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </TabsContent>

                <TabsContent value="activity" className="space-y-3 mt-4">
                  {(userDetails.recentActivity || []).length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border p-8 text-center">
                      <Activity className="h-8 w-8 text-muted-foreground/50 mx-auto mb-2" />
                      <p className="text-sm font-medium text-muted-foreground">No recent activity recorded for this user.</p>
                    </div>
                  ) : (
                    (userDetails.recentActivity || []).map((activity, index) => (
                      <Card key={index} className="border-border/70 shadow-none">
                        <CardContent className="p-4">
                          <div className="flex items-center gap-3">
                            <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                              <Activity className="h-4 w-4 text-primary" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-foreground truncate">{activity.action}</p>
                              <p className="text-xs text-muted-foreground">
                                {formatDate(activity.date)}
                              </p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))
                  )}
                </TabsContent>
              </Tabs>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
