import React from 'react';
import {
  BarChart3,
  PieChart,
  TrendingUp,
  Users,
  Clock,
  Target,
  Award,
  AlertTriangle
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Progress } from '../ui/progress';
import { Badge } from '../ui/badge';
import { dayScore, dayZoneStyle } from '../../lib/dayProductivity';

const AttendanceStats = ({ data }) => {
  if (!data) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {Array.from({ length: 6 }).map((_, index) => (
          <Card key={index} className="animate-pulse">
            <CardContent className="p-5">
              <div className="h-4 bg-muted rounded mb-4 w-1/2" />
              <div className="h-8 bg-muted rounded mb-2 w-1/3" />
              <div className="h-3 bg-muted rounded w-2/3" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  const totalEmp = data.totalEmployees || 0;
  const pct = (val) => (totalEmp > 0 ? ((val || 0) / totalEmp) * 100 : 0);

  const progress = dayScore(data);
  const progressStyle = dayZoneStyle(progress, data.dayProductivity?.zone);

  const colorMap = {
    blue: {
      border: 'border-l-blue-500',
      label: 'text-blue-600 dark:text-blue-400',
      iconBg: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    },
    emerald: {
      border: 'border-l-emerald-500',
      label: 'text-emerald-600 dark:text-emerald-400',
      iconBg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
    purple: {
      border: 'border-l-purple-500',
      label: 'text-purple-600 dark:text-purple-400',
      iconBg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
    },
    amber: {
      border: 'border-l-amber-500',
      label: 'text-amber-600 dark:text-amber-400',
      iconBg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
    red: {
      border: 'border-l-red-500',
      label: 'text-red-600 dark:text-red-400',
      iconBg: 'bg-red-500/10 text-red-600 dark:text-red-400',
    },
    orange: {
      border: 'border-l-orange-500',
      label: 'text-orange-600 dark:text-orange-400',
      iconBg: 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
    },
  };

  const statsCards = [
    {
      title: 'Total Employees',
      value: totalEmp,
      icon: Users,
      color: 'blue',
      description: 'Active employees in system',
    },
    {
      title: 'Present Today',
      value: data.presentToday || 0,
      icon: Target,
      color: 'emerald',
      description: `${pct(data.presentToday).toFixed(1)}% attendance rate`,
    },
    {
      title: 'Average Hours',
      value: `${(data.avgHoursToday || 0).toFixed(1)}h`,
      icon: Clock,
      color: 'purple',
      description: 'Per employee today',
    },
    {
      title: 'On Time Rate',
      value: `${(data.onTimePercentage || 0).toFixed(1)}%`,
      icon: Award,
      color: 'amber',
      description: 'Punctuality score',
    },
    {
      title: 'Overtime Hours',
      value: `${(data.totalOvertimeHours || 0).toFixed(1)}h`,
      icon: TrendingUp,
      color: 'red',
      description: 'Total overtime today',
    },
    {
      title: 'Late Arrivals',
      value: data.lateToday || 0,
      icon: AlertTriangle,
      color: 'orange',
      description: 'Employees late today',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {statsCards.map((stat) => {
          const theme = colorMap[stat.color] || colorMap.blue;
          return (
            <Card key={stat.title} className={`border-l-4 ${theme.border} shadow-sm hover:shadow-md transition-shadow`}>
              <CardContent className="p-5">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className={`text-xs font-semibold uppercase tracking-wider ${theme.label}`}>
                      {stat.title}
                    </p>
                    <p className="text-2xl font-bold text-foreground mt-1 tabular-nums">
                      {stat.value}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {stat.description}
                    </p>
                  </div>
                  <div className={`p-3 rounded-xl shrink-0 ${theme.iconBg}`}>
                    <stat.icon className="w-5 h-5" />
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Detailed Analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Attendance Breakdown */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <PieChart className="w-4 h-4 text-primary" />
              Attendance Breakdown
            </CardTitle>
            <CardDescription>Today's attendance distribution</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-foreground">Present</span>
                <span className="text-sm text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">
                  {data.presentToday || 0} ({pct(data.presentToday).toFixed(1)}%)
                </span>
              </div>
              <Progress value={pct(data.presentToday)} className="h-2" />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-foreground">Absent</span>
                <span className="text-sm text-red-600 dark:text-red-400 font-semibold tabular-nums">
                  {data.absentToday || 0} ({pct(data.absentToday).toFixed(1)}%)
                </span>
              </div>
              <Progress value={pct(data.absentToday)} className="h-2" />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-foreground">Late</span>
                <span className="text-sm text-amber-600 dark:text-amber-400 font-semibold tabular-nums">
                  {data.lateToday || 0} ({pct(data.lateToday).toFixed(1)}%)
                </span>
              </div>
              <Progress value={pct(data.lateToday)} className="h-2" />
            </div>
          </CardContent>
        </Card>

        {/* Performance Metrics */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="w-4 h-4 text-primary" />
              Performance Metrics
            </CardTitle>
            <CardDescription>Key performance indicators</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-4">
              <div className="text-center p-4 rounded-xl border border-blue-500/20 bg-blue-500/10">
                <div className="text-2xl font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                  {(data.avgHoursToday || 0).toFixed(1)}h
                </div>
                <div className="text-xs font-medium text-muted-foreground mt-1">Avg Hours</div>
              </div>

              <div className="text-center p-4 rounded-xl border border-emerald-500/20 bg-emerald-500/10">
                <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {(data.onTimePercentage || 0).toFixed(1)}%
                </div>
                <div className="text-xs font-medium text-muted-foreground mt-1">On Time</div>
              </div>

              <div className="text-center p-4 rounded-xl border border-purple-500/20 bg-purple-500/10">
                <div className="text-2xl font-bold text-purple-600 dark:text-purple-400 tabular-nums">
                  {(data.totalOvertimeHours || 0).toFixed(1)}h
                </div>
                <div className="text-xs font-medium text-muted-foreground mt-1">Overtime</div>
              </div>

              <div className="text-center p-4 rounded-xl border border-amber-500/20 bg-amber-500/10">
                <div className={`text-2xl font-bold ${progressStyle.text} tabular-nums`}>
                  {progress}%
                  <span className={`ml-1.5 inline-block h-2 w-2 rounded-full ${progressStyle.dot}`} />
                </div>
                <div className={`text-xs font-medium ${progressStyle.text} mt-1`}>{progressStyle.label}</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Department Breakdown */}
      {data.departmentStats && data.departmentStats.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Department Breakdown</CardTitle>
            <CardDescription>Attendance by department</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {data.departmentStats.map((dept) => {
                const deptPct = dept.total > 0 ? ((dept.present || 0) / dept.total) * 100 : 0;
                return (
                  <div key={dept.name} className="p-4 border border-border rounded-xl bg-muted/20">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h4 className="font-medium text-sm text-foreground truncate">{dept.name}</h4>
                      <Badge variant="outline" className="shrink-0 tabular-nums">
                        {dept.present}/{dept.total}
                      </Badge>
                    </div>
                    <Progress value={deptPct} className="h-2" />
                    <p className="text-xs text-muted-foreground mt-1.5 tabular-nums">
                      {deptPct.toFixed(1)}% present
                    </p>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default AttendanceStats;
