import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { AlertTriangle, CheckCircle, XCircle, Filter, AlertCircle, Search, Users, Clock } from 'lucide-react';
import { format } from 'date-fns';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { sortBySurname } from '@/utils/nameSorting';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';

const SpamUsers = ({ selectedUserId, onRecordsValidated }) => {
  const [spamUsers, setSpamUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fromDate, setFromDate] = useState(() => {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    return format(thirtyDaysAgo, 'yyyy-MM-dd');
  });
  const [toDate, setToDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [actionDialogOpen, setActionDialogOpen] = useState(false);
  const [actionType, setActionType] = useState('validate');
  const [reason, setReason] = useState('');
  const { toast } = useToast();

  const fetchSpamUsers = useCallback(async () => {
    if (!fromDate || !toDate) return;

    setLoading(true);
    try {
      const response = await api.get('/new-salary/spam-users', {
        params: { fromDate, toDate },
      });

      if (response.success) {
        setSpamUsers(sortBySurname(response.data?.spamUsers || []));
      } else {
        throw new Error(response.error || 'Failed to fetch spam users');
      }
    } catch (error) {
      console.error('Error fetching spam users:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || error.message || 'Failed to fetch spam users data',
        variant: 'destructive',
      });
      setSpamUsers([]);
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, toast]);

  useEffect(() => {
    if (fromDate && toDate) {
      fetchSpamUsers();
    }
  }, [fromDate, toDate, fetchSpamUsers]);

  const handleValidateRecord = async (recordId, action) => {
    try {
      const response = await api.post('/new-salary/spam-users/validate', {
        recordId,
        action,
        reason: reason || (action === 'validate' ? 'Validated by admin' : 'Marked as spam by admin'),
      });

      if (response.success) {
        toast({
          title: 'Success',
          description: response.message,
        });
        setActionDialogOpen(false);
        setReason('');
        setSelectedRecord(null);
        fetchSpamUsers();
        onRecordsValidated?.();
      } else {
        throw new Error(response.error || 'Failed to validate record');
      }
    } catch (error) {
      console.error('Error validating record:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || error.message || 'Failed to validate record',
        variant: 'destructive',
      });
    }
  };

  const handleBulkAction = async (recordIds, action) => {
    if (!recordIds || recordIds.length === 0) {
      toast({
        title: 'No Records Selected',
        description: 'Please select at least one record to perform bulk action.',
      });
      return;
    }

    try {
      const response = await api.post('/new-salary/spam-users/bulk-validate', {
        recordIds,
        action,
        reason: reason || (action === 'validate' ? 'Bulk validated by admin' : 'Bulk marked as spam by admin'),
      });

      if (response.success) {
        toast({
          title: 'Success',
          description: response.message,
        });
        setActionDialogOpen(false);
        setReason('');
        setSelectedRecord(null);
        fetchSpamUsers();
        onRecordsValidated?.();
      } else {
        throw new Error(response.error || 'Failed to perform bulk action');
      }
    } catch (error) {
      console.error('Error performing bulk action:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || error.message || 'Failed to perform bulk action',
        variant: 'destructive',
      });
    }
  };

  const filteredSpamUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return spamUsers.filter((u) => {
      if (selectedUserId && String(u.userId) !== String(selectedUserId)) return false;
      if (!q) return true;
      return (
        u.userName?.toLowerCase().includes(q) ||
        u.userEmail?.toLowerCase().includes(q) ||
        u.department?.toLowerCase().includes(q)
      );
    });
  }, [spamUsers, selectedUserId, searchQuery]);

  const getStatusBadge = (status) => {
    const statusConfig = {
      Valid: {
        className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
        icon: CheckCircle,
      },
      Spam: {
        className: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
        icon: XCircle,
      },
      'Pending Review': {
        className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
        icon: AlertTriangle,
      },
      Suspicious: {
        className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
        icon: AlertCircle,
      },
    };

    const config = statusConfig[status] || statusConfig['Pending Review'];
    const Icon = config.icon;

    return (
      <Badge variant="outline" className={config.className}>
        <Icon className="h-3 w-3 mr-1" />
        {status || 'Pending Review'}
      </Badge>
    );
  };

  const formatTime = (dateString) => (dateString ? format(new Date(dateString), 'HH:mm:ss') : 'N/A');
  const formatDate = (dateString) => (dateString ? format(new Date(dateString), 'dd MMM yyyy') : 'N/A');

  const totalPending = filteredSpamUsers.reduce((sum, u) => sum + (u.pendingReview || 0), 0);
  const totalFlaggedHours = filteredSpamUsers.reduce((sum, u) => sum + (u.totalSpamHours || 0), 0);

  return (
    <Card className="neo-card border-border/60">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2.5 text-xl">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-4 w-4" />
          </span>
          Spam &amp; Auto-Ended Attendance
        </CardTitle>
        <CardDescription className="mt-1">
          Review auto-ended workdays and validate legitimate sessions or permanently exclude spam
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Date Range & Search Bar */}
        <div className="rounded-xl border border-border/60 bg-muted/25 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-3 space-y-1.5">
            <Label htmlFor="spamFromDate" className="text-xs text-muted-foreground">
              From Date
            </Label>
            <Input
              id="spamFromDate"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-10 rounded-lg bg-background/80 border-border/70 dark:[color-scheme:dark]"
            />
          </div>
          <div className="lg:col-span-3 space-y-1.5">
            <Label htmlFor="spamToDate" className="text-xs text-muted-foreground">
              To Date
            </Label>
            <Input
              id="spamToDate"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-10 rounded-lg bg-background/80 border-border/70 dark:[color-scheme:dark]"
            />
          </div>
          <div className="lg:col-span-4 space-y-1.5">
            <Label htmlFor="spamSearch" className="text-xs text-muted-foreground">
              Filter Employees
            </Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="spamSearch"
                type="text"
                placeholder="Name, email, or department..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-10 pl-9 rounded-lg bg-background/80 border-border/70"
              />
            </div>
          </div>
          <div className="lg:col-span-2">
            <Button
              onClick={fetchSpamUsers}
              disabled={loading || !fromDate || !toDate}
              className="w-full h-10 rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 font-semibold"
            >
              <Filter className="h-4 w-4 mr-1.5" />
              Apply Filter
            </Button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Employees Flagged</span>
              <Users className="h-4 w-4 text-muted-foreground/70" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums">{filteredSpamUsers.length}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">With auto-ended records</p>
          </div>

          <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-amber-700 dark:text-amber-300">
              <span>Pending Review</span>
              <AlertTriangle className="h-4 w-4 text-amber-500" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">{totalPending}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Records awaiting decision</p>
          </div>

          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Flagged Hours</span>
              <Clock className="h-4 w-4 text-muted-foreground/70" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums">{totalFlaggedHours.toFixed(2)} hrs</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Excluded until validated</p>
          </div>
        </div>

        {/* Spam Users List */}
        {loading ? (
          <div className="space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className="h-36 rounded-xl border border-border/60 bg-muted/30 animate-pulse" />
            ))}
          </div>
        ) : filteredSpamUsers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/15 text-center py-12 text-muted-foreground">
            <CheckCircle className="h-10 w-10 mx-auto mb-3 text-emerald-500/70" />
            <p className="text-sm font-medium text-foreground">No Auto-Ended Records Found</p>
            <p className="text-xs mt-1">All attendance records are valid for the selected date range.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredSpamUsers.map((spamUser) => {
              const pendingIds = spamUser.records
                .filter((r) => !r.spamStatus || r.spamStatus === 'Pending Review' || r.spamStatus === 'Suspicious')
                .map((r) => r._id);

              return (
                <div
                  key={spamUser.userId}
                  className="rounded-xl border border-border/60 border-l-4 border-l-amber-500 bg-background/50 overflow-hidden"
                >
                  <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/50 bg-muted/20">
                    <div>
                      <h3 className="font-semibold text-base text-foreground">{spamUser.userName}</h3>
                      <p className="text-xs text-muted-foreground">
                        {spamUser.userEmail} • {spamUser.department}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-4">
                      <div className="flex gap-3 text-xs">
                        <span className="text-amber-600 dark:text-amber-400 font-semibold">
                          {spamUser.pendingReview} Pending
                        </span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                          {spamUser.validated} Validated
                        </span>
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">
                          {spamUser.markedAsSpam} Spam
                        </span>
                      </div>
                      <div className="text-right">
                        <p className="text-base font-bold tabular-nums text-amber-600 dark:text-amber-400">
                          {spamUser.totalSpamHours.toFixed(2)} hrs
                        </p>
                        <p className="text-[11px] text-muted-foreground">{spamUser.totalSpamDays} days</p>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 space-y-3">
                    <div className="rounded-lg border border-border/60 overflow-x-auto bg-background/50">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/40 hover:bg-muted/40 border-border/60">
                            <TableHead className="text-xs uppercase tracking-wider">Date</TableHead>
                            <TableHead className="text-xs uppercase tracking-wider">Start Time</TableHead>
                            <TableHead className="text-xs uppercase tracking-wider">End Time</TableHead>
                            <TableHead className="text-right text-xs uppercase tracking-wider">Hours</TableHead>
                            <TableHead className="text-xs uppercase tracking-wider">Status</TableHead>
                            <TableHead className="text-right text-xs uppercase tracking-wider">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {spamUser.records.map((record) => (
                            <TableRow key={record._id} className="border-border/50">
                              <TableCell className="font-medium">{formatDate(record.date)}</TableCell>
                              <TableCell className="tabular-nums">{formatTime(record.startDayTime)}</TableCell>
                              <TableCell className="tabular-nums">{formatTime(record.endDayTime)}</TableCell>
                              <TableCell className="text-right font-semibold tabular-nums">
                                {record.totalHoursWorked.toFixed(2)} hrs
                              </TableCell>
                              <TableCell>{getStatusBadge(record.spamStatus)}</TableCell>
                              <TableCell className="text-right">
                                {(!record.spamStatus ||
                                  record.spamStatus === 'Pending Review' ||
                                  record.spamStatus === 'Suspicious') && (
                                  <div className="flex gap-2 justify-end">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-8 rounded-lg text-emerald-600 dark:text-emerald-400 border-emerald-500/35 hover:bg-emerald-500/10"
                                      onClick={() => {
                                        setSelectedRecord(record);
                                        setActionType('validate');
                                        setActionDialogOpen(true);
                                      }}
                                    >
                                      <CheckCircle className="h-3.5 w-3.5 mr-1" />
                                      Validate
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-8 rounded-lg text-rose-600 dark:text-rose-400 border-rose-500/35 hover:bg-rose-500/10"
                                      onClick={() => {
                                        setSelectedRecord(record);
                                        setActionType('spam');
                                        setActionDialogOpen(true);
                                      }}
                                    >
                                      <XCircle className="h-3.5 w-3.5 mr-1" />
                                      Mark Spam
                                    </Button>
                                  </div>
                                )}
                                {record.spamStatus === 'Valid' && (
                                  <span className="text-xs text-emerald-600 dark:text-emerald-400">
                                    Hours included in payroll
                                  </span>
                                )}
                                {record.spamStatus === 'Spam' && (
                                  <span className="text-xs text-rose-600 dark:text-rose-400">Excluded from payroll</span>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>

                    {pendingIds.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-2 border-t border-border/50">
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-lg text-emerald-600 dark:text-emerald-400 border-emerald-500/35 hover:bg-emerald-500/10"
                          onClick={() => {
                            setActionType('validate');
                            setActionDialogOpen(true);
                            setSelectedRecord({ _id: pendingIds, isBulk: true });
                          }}
                        >
                          <CheckCircle className="h-3.5 w-3.5 mr-1.5" />
                          Validate All Pending ({pendingIds.length})
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-lg text-rose-600 dark:text-rose-400 border-rose-500/35 hover:bg-rose-500/10"
                          onClick={() => {
                            setActionType('spam');
                            setActionDialogOpen(true);
                            setSelectedRecord({ _id: pendingIds, isBulk: true });
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5 mr-1.5" />
                          Mark All as Spam ({pendingIds.length})
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Action Dialog */}
        <Dialog open={actionDialogOpen} onOpenChange={setActionDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {actionType === 'validate' ? 'Validate Attendance Record' : 'Mark as Spam'}
              </DialogTitle>
              <DialogDescription>
                {selectedRecord?.isBulk
                  ? `This will ${actionType === 'validate' ? 'validate' : 'mark as spam'} ${selectedRecord._id.length} record(s).`
                  : `Are you sure you want to ${actionType === 'validate' ? 'validate' : 'mark as spam'} this attendance record?`}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="reason">Reason (Optional)</Label>
                <Textarea
                  id="reason"
                  placeholder={`Enter reason for ${actionType === 'validate' ? 'validation' : 'marking as spam'}...`}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setActionDialogOpen(false);
                  setReason('');
                  setSelectedRecord(null);
                }}
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  if (selectedRecord?.isBulk) {
                    handleBulkAction(selectedRecord._id, actionType);
                  } else {
                    handleValidateRecord(selectedRecord._id, actionType);
                  }
                }}
                className={
                  actionType === 'validate'
                    ? 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400 font-semibold'
                    : 'bg-rose-600 text-white hover:bg-rose-700 font-semibold'
                }
              >
                {actionType === 'validate' ? 'Validate' : 'Mark as Spam'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
};

export default SpamUsers;
