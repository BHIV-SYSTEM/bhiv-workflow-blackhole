import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  CheckCircle,
  Edit2,
  Trash2,
  RefreshCw,
  IndianRupee,
  Download,
  FolderPlus,
  Search,
  Users,
  Clock,
} from 'lucide-react';
import { format } from 'date-fns';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { sortBySurname } from '@/utils/nameSorting';
import { priceEmployeeRange } from '@/lib/salaryMath';

const ConfirmedSalary = ({ selectedUserId, refreshTrigger = 0, onBucketCreated, onRecordChanged }) => {
  const [confirmedRecords, setConfirmedRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'confirmed' | 'pending'
  const [searchQuery, setSearchQuery] = useState('');
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [editRate, setEditRate] = useState('');
  const [editSalary, setEditSalary] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [creatingBucket, setCreatingBucket] = useState(false);
  const { toast } = useToast();

  const fetchConfirmedSalaries = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/new-salary/confirmed');
      if (response.success) {
        const payload = response.data;
        const records = Array.isArray(payload) ? payload : payload?.records || [];
        const allUsers = Array.isArray(payload) ? [] : payload?.allUsers || [];
        const confirmedIds = new Set(
          records.map((r) => String(r.user?._id)).filter((id) => id !== 'undefined')
        );

        const placeholders = allUsers
          .filter((u) => !confirmedIds.has(String(u._id)))
          .map((u) => ({
            _id: `unconfirmed-${u._id}`,
            user: { _id: u._id, name: u.name, email: u.email, employeeId: u.employeeId },
            isConfirmed: false,
            startDate: null,
            endDate: null,
          }));

        setConfirmedRecords(sortBySurname([...records, ...placeholders]));
      }
    } catch (error) {
      console.error('Error fetching confirmed salaries:', error);
      toast({
        title: 'Error',
        description: 'Failed to fetch confirmed salaries',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchConfirmedSalaries();
  }, [fetchConfirmedSalaries, refreshTrigger]);

  const handleEdit = (record) => {
    setSelectedRecord(record);
    setEditRate(record.perHourRate?.toString() || '');
    setEditSalary(record.confirmedSalary?.toString() || record.calculatedSalary?.toString() || '');
    setEditNotes(record.confirmationNotes || '');
    setEditDialogOpen(true);
  };

  const handleRateChange = (newRate) => {
    setEditRate(newRate);
    if (selectedRecord && newRate) {
      const rate = parseFloat(newRate);
      if (rate > 0) {
        const hours = {
          cumulativeHours: selectedRecord.totalCumulativeHours || 0,
          regularHours: selectedRecord.regularHours || 0,
          overtimeHours: selectedRecord.overtimeHours || 0,
        };
        const priced = priceEmployeeRange(hours, 0, rate);
        setEditSalary(priced.totalEarnings.toFixed(2));
      } else {
        setEditSalary('');
      }
    } else {
      setEditSalary('');
    }
  };

  const handleSaveEdit = async () => {
    if (!selectedRecord) return;

    setSaving(true);
    try {
      const response = await api.put(`/new-salary/confirmed/${selectedRecord._id}`, {
        perHourRate: parseFloat(editRate),
        confirmedSalary: parseFloat(editSalary),
        confirmationNotes: editNotes,
      });

      if (response.success) {
        toast({
          title: 'Success',
          description: 'Confirmed salary updated successfully',
        });
        setEditDialogOpen(false);
        onRecordChanged?.();
        fetchConfirmedSalaries();
      }
    } catch (error) {
      console.error('Error updating confirmed salary:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to update confirmed salary',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveConfirmation = async (recordId) => {
    if (!confirm('Are you sure you want to remove this salary confirmation?')) return;

    try {
      const response = await api.delete(`/new-salary/confirmed/${recordId}`);
      if (response.success) {
        toast({
          title: 'Success',
          description: 'Salary confirmation removed successfully',
        });
        onRecordChanged?.();
        fetchConfirmedSalaries();
      }
    } catch (error) {
      console.error('Error removing confirmation:', error);
      toast({
        title: 'Error',
        description: 'Failed to remove confirmation',
        variant: 'destructive',
      });
    }
  };

  const scopedRecords = useMemo(
    () =>
      selectedUserId
        ? confirmedRecords.filter((r) => String(r.user?._id) === String(selectedUserId))
        : confirmedRecords,
    [confirmedRecords, selectedUserId]
  );

  const confirmedOnly = useMemo(
    () => scopedRecords.filter((r) => r.isConfirmed !== false),
    [scopedRecords]
  );
  const pendingOnlyCount = scopedRecords.length - confirmedOnly.length;

  const visibleRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedRecords.filter((r) => {
      if (statusFilter === 'confirmed' && r.isConfirmed === false) return false;
      if (statusFilter === 'pending' && r.isConfirmed !== false) return false;
      if (!q) return true;
      return (
        r.user?.name?.toLowerCase().includes(q) ||
        r.user?.email?.toLowerCase().includes(q) ||
        String(r.user?.employeeId || '').toLowerCase().includes(q)
      );
    });
  }, [scopedRecords, statusFilter, searchQuery]);

  const getTotalConfirmedSalary = () =>
    confirmedOnly.reduce((sum, record) => sum + (record.confirmedSalary || 0), 0);

  const handleCreateBucket = async () => {
    if (confirmedOnly.length === 0) {
      toast({
        title: 'No Records',
        description: 'No confirmed salaries to create bucket',
        variant: 'destructive',
      });
      return;
    }

    if (
      !confirm(
        `Are you sure you want to create a bucket with ${confirmedOnly.length} salary record(s)?\n\nThis will move all confirmed salaries to History and clear this list.`
      )
    ) {
      return;
    }

    setCreatingBucket(true);
    try {
      const response = await api.post('/new-salary/history/create-bucket', {
        recordIds: confirmedOnly.map((r) => r._id),
      });

      if (response.success) {
        toast({
          title: 'Bucket Created',
          description: `Successfully created bucket with ${confirmedOnly.length} salary record(s). View in History tab.`,
        });
        setConfirmedRecords(confirmedRecords.filter((r) => r.isConfirmed === false));
        onBucketCreated?.();
      }
    } catch (error) {
      console.error('Error creating bucket:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to create bucket',
        variant: 'destructive',
      });
    } finally {
      setCreatingBucket(false);
    }
  };

  const handleDownloadPDF = () => {
    if (confirmedOnly.length === 0) {
      toast({
        title: 'No Data',
        description: 'No confirmed salaries to download',
        variant: 'destructive',
      });
      return;
    }

    const printWindow = window.open('', '_blank');
    const totalSalary = getTotalConfirmedSalary();

    const htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Confirmed Salaries Report</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; color: #333; }
          .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #10b981; padding-bottom: 20px; }
          .header h1 { color: #059669; margin: 0; font-size: 24px; }
          .header p { color: #666; margin: 5px 0 0; font-size: 14px; }
          .summary { display: flex; justify-content: space-between; background: #ecfdf5; padding: 15px 20px; border-radius: 8px; margin-bottom: 20px; border: 1px solid #10b981; }
          .summary-item { text-align: center; }
          .summary-label { font-size: 12px; color: #666; }
          .summary-value { font-size: 20px; font-weight: bold; color: #059669; }
          table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 12px; }
          th, td { border: 1px solid #ddd; padding: 10px 8px; text-align: left; }
          th { background-color: #059669; color: white; font-weight: 600; }
          tr:nth-child(even) { background-color: #f9f9f9; }
          .text-right { text-align: right; }
          .text-center { text-align: center; }
          .confirmed-amount { font-weight: bold; color: #059669; }
          .footer { margin-top: 30px; text-align: center; font-size: 11px; color: #666; border-top: 1px solid #ddd; padding-top: 15px; }
          @media print { body { padding: 0; } .no-print { display: none; } }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>Confirmed Salaries Report</h1>
          <p>Generated on ${format(new Date(), 'dd MMMM yyyy, h:mm a')}</p>
        </div>
        <div class="summary">
          <div class="summary-item">
            <div class="summary-label">Total Employees</div>
            <div class="summary-value">${confirmedOnly.length}</div>
          </div>
          <div class="summary-item">
            <div class="summary-label">Total Confirmed Salary</div>
            <div class="summary-value">₹${totalSalary.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Employee Name</th>
              <th>Period</th>
              <th class="text-right">Regular Hrs</th>
              <th class="text-right">OT Hrs</th>
              <th class="text-right">Holiday Hrs</th>
              <th class="text-right">Actual Hrs</th>
              <th class="text-right">Total Hrs</th>
              <th class="text-right">Rate (₹/hr)</th>
              <th class="text-right">Calculated</th>
              <th class="text-right">Confirmed</th>
              <th>Confirmed By</th>
            </tr>
          </thead>
          <tbody>
            ${confirmedOnly
              .map(
                (record, index) => `
              <tr>
                <td class="text-center">${index + 1}</td>
                <td>${record.user?.name || 'Unknown'}</td>
                <td>${format(new Date(record.startDate), 'dd MMM')} - ${format(new Date(record.endDate), 'dd MMM yyyy')}</td>
                <td class="text-right">${record.regularHours?.toFixed(2) || 0}</td>
                <td class="text-right">${record.overtimeHours?.toFixed(2) || 0}</td>
                <td class="text-right">${record.holidayHours || 0}</td>
                <td class="text-right">${(record.workingHours ?? record.totalCumulativeHours ?? 0).toFixed(2)}</td>
                <td class="text-right">${record.totalCumulativeHours?.toFixed(2) || 0}</td>
                <td class="text-right">₹${record.perHourRate || 0}</td>
                <td class="text-right">₹${record.calculatedSalary?.toLocaleString('en-IN', { minimumFractionDigits: 2 }) || '0.00'}</td>
                <td class="text-right confirmed-amount">₹${record.confirmedSalary?.toLocaleString('en-IN', { minimumFractionDigits: 2 }) || '0.00'}</td>
                <td>${record.confirmedBy?.name || 'Admin'}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
          <tfoot>
            <tr style="background-color: #059669; color: white; font-weight: bold;">
              <td colspan="10" class="text-right">Grand Total:</td>
              <td class="text-right">₹${totalSalary.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
        <div class="footer"><p>This is a system generated salary report.</p></div>
        <script>window.onload = function() { window.print(); }</script>
      </body>
      </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  return (
    <Card className="neo-card border-border/60">
      <CardHeader className="flex flex-col gap-4 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2.5 text-xl">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <CheckCircle className="h-4 w-4" />
            </span>
            Confirmed Salaries
          </CardTitle>
          <CardDescription className="mt-1">
            Review confirmed payroll records, adjust amounts, export PDF, or archive into a History bucket
          </CardDescription>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleCreateBucket}
            disabled={confirmedOnly.length === 0 || creatingBucket}
            className="rounded-lg border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20"
          >
            <FolderPlus className="h-4 w-4 mr-1.5" />
            {creatingBucket ? 'Creating...' : 'Create Bucket'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadPDF}
            disabled={confirmedOnly.length === 0}
            className="rounded-lg border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
          >
            <Download className="h-4 w-4 mr-1.5" />
            Download PDF
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchConfirmedSalaries}
            disabled={loading}
            className="rounded-lg border-border/70"
          >
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* 3-Card KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <span>Total Confirmed Payroll</span>
              <IndianRupee className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              ₹{getTotalConfirmedSalary().toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">Ready for disbursement or bucketing</p>
          </div>

          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Confirmed Records</span>
              <CheckCircle className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums">{confirmedOnly.length}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Finalized for current cycle</p>
          </div>

          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Awaiting Confirmation</span>
              <Clock className="h-4 w-4 text-amber-500" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums">{pendingOnlyCount}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Confirm from the Calculation tab</p>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Search employee name, email, ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-9 pl-9 rounded-lg bg-background/80 border-border/70"
            />
          </div>

          <Tabs value={statusFilter} onValueChange={setStatusFilter}>
            <TabsList className="p-1 border border-border/60 bg-muted/50 rounded-xl text-xs">
              <TabsTrigger
                value="all"
                className="px-3 py-1 text-xs rounded-lg data-[state=active]:bg-emerald-500 data-[state=active]:text-zinc-950 font-semibold"
              >
                All ({scopedRecords.length})
              </TabsTrigger>
              <TabsTrigger
                value="confirmed"
                className="px-3 py-1 text-xs rounded-lg data-[state=active]:bg-emerald-500 data-[state=active]:text-zinc-950 font-semibold"
              >
                Confirmed ({confirmedOnly.length})
              </TabsTrigger>
              <TabsTrigger
                value="pending"
                className="px-3 py-1 text-xs rounded-lg data-[state=active]:bg-amber-500 data-[state=active]:text-zinc-950 font-semibold"
              >
                Unconfirmed ({pendingOnlyCount})
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {/* Confirmed Salaries Table */}
        {loading ? (
          <div className="rounded-xl border border-border/60 overflow-hidden">
            <div className="divide-y divide-border/40">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="grid grid-cols-6 gap-4 px-4 py-4 animate-pulse">
                  <div className="h-4 w-36 rounded bg-muted/70" />
                  <div className="h-4 w-28 rounded bg-muted/50" />
                  <div className="h-4 w-16 rounded bg-muted/50 ml-auto" />
                  <div className="h-4 w-16 rounded bg-muted/50 ml-auto" />
                  <div className="h-4 w-20 rounded bg-emerald-500/20 ml-auto" />
                  <div className="h-7 w-16 rounded bg-muted/50 ml-auto" />
                </div>
              ))}
            </div>
          </div>
        ) : visibleRecords.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/15 text-center py-12 text-muted-foreground">
            <Users className="h-10 w-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm font-medium text-foreground">No records match the current view</p>
            <p className="text-xs mt-1">Confirm salaries from the Calculation tab or adjust your filter.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-border/60 overflow-x-auto bg-background/40">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40 border-border/60">
                  <TableHead className="text-xs uppercase tracking-wider">
                    <div className="flex items-center gap-1.5">
                      <span>Employee</span>
                      <Badge variant="outline" className="text-[10px] font-normal py-0 px-1.5 text-muted-foreground border-border/60">
                        Surname A–Z
                      </Badge>
                    </div>
                  </TableHead>
                  <TableHead className="text-xs uppercase tracking-wider">Period</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">Regular</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">OT</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">Holiday</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">
                    Actual
                    <span className="block text-[10px] font-normal normal-case tracking-normal text-muted-foreground">
                      1h idle free
                    </span>
                  </TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">Total Hrs</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">Rate</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">Calculated</TableHead>
                  <TableHead className="text-right text-xs uppercase tracking-wider">Confirmed</TableHead>
                  <TableHead className="text-xs uppercase tracking-wider">Confirmed By</TableHead>
                  <TableHead className="text-xs uppercase tracking-wider">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRecords.map((record) => (
                  <TableRow
                    key={record._id}
                    className="border-border/50 hover:bg-emerald-500/[0.04] transition-colors"
                  >
                    <TableCell>
                      <div>
                        <p className="font-medium text-foreground">{record.user?.name || 'Unknown'}</p>
                        <p className="text-xs text-muted-foreground">{record.user?.email}</p>
                      </div>
                    </TableCell>
                    <TableCell>
                      {record.startDate ? (
                        <div className="text-xs">
                          <p className="font-medium">{format(new Date(record.startDate), 'dd MMM yyyy')}</p>
                          <p className="text-muted-foreground">to {format(new Date(record.endDate), 'dd MMM yyyy')}</p>
                        </div>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-muted-foreground border-dashed">
                          No period yet
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{record.regularHours?.toFixed(2) || 0} hrs</TableCell>
                    <TableCell className="text-right tabular-nums">{record.overtimeHours?.toFixed(2) || 0} hrs</TableCell>
                    <TableCell className="text-right tabular-nums">{record.holidayHours || 0} hrs</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        {(record.workingHours ?? record.totalCumulativeHours ?? 0).toFixed(2)} hrs
                      </span>
                      {(record.idleDeductionHours || 0) > 0 && (
                        <div className="text-[11px] text-rose-600 dark:text-rose-400">
                          gross {record.grossWorkingHours?.toFixed(2)} · −{record.idleDeductionHours.toFixed(2)}h idle
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {record.totalCumulativeHours?.toFixed(2) || 0} hrs
                    </TableCell>
                    <TableCell className="text-right tabular-nums">₹{record.perHourRate || '-'}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span className="text-muted-foreground">
                        ₹{record.calculatedSalary?.toLocaleString('en-IN', { minimumFractionDigits: 2 }) || '0.00'}
                      </span>
                      <div className="text-[11px] text-muted-foreground">
                        ({record.regularEarnings?.toFixed(0) || 0} reg + {record.overtimeEarnings?.toFixed(0) || 0} OT)
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {record.isConfirmed === false ? (
                        <Badge
                          variant="outline"
                          className="text-[10px] text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10"
                        >
                          Not confirmed
                        </Badge>
                      ) : (
                        <>
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">
                            ₹{record.confirmedSalary?.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </span>
                          {record.confirmedSalary !== record.calculatedSalary && (
                            <Badge variant="outline" className="ml-1.5 text-[10px]">
                              Adjusted
                            </Badge>
                          )}
                        </>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="text-xs">
                        <p className="font-medium">{record.confirmedBy?.name || (record.isConfirmed === false ? '—' : 'Admin')}</p>
                        <p className="text-muted-foreground">
                          {record.confirmedAt && format(new Date(record.confirmedAt), 'dd MMM yyyy, h:mm a')}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell>
                      {record.isConfirmed === false ? (
                        <span className="text-xs text-muted-foreground">Confirm in Calculation</span>
                      ) : (
                        <div className="flex gap-1.5">
                          <Button variant="outline" size="sm" onClick={() => handleEdit(record)} className="h-8 w-8 p-0">
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 w-8 p-0 text-rose-500 hover:text-rose-400 hover:bg-rose-500/10"
                            onClick={() => handleRemoveConfirmation(record._id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {/* Edit Dialog */}
        <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Edit Confirmed Salary</DialogTitle>
              <DialogDescription>
                Update the hourly rate and salary for {selectedRecord?.user?.name}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="grid grid-cols-4 gap-3 p-3 bg-muted/40 border border-border/60 rounded-xl">
                <div className="text-center">
                  <p className="text-xs text-muted-foreground">Regular</p>
                  <p className="font-semibold tabular-nums">{selectedRecord?.regularHours?.toFixed(2) || 0}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs text-muted-foreground">OT Hrs</p>
                  <p className="font-semibold tabular-nums">{selectedRecord?.overtimeHours?.toFixed(2) || 0}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs text-muted-foreground">Holiday</p>
                  <p className="font-semibold tabular-nums">{selectedRecord?.holidayHours || 0}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs text-muted-foreground">Total Hrs</p>
                  <p className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {selectedRecord?.totalCumulativeHours?.toFixed(2) || 0}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl">
                <div>
                  <p className="text-xs text-muted-foreground">Regular Rate</p>
                  <p className="font-medium tabular-nums">₹{selectedRecord?.perHourRate || 0}/hr</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Overtime Rate (1.5×)</p>
                  <p className="font-medium tabular-nums">
                    ₹
                    {selectedRecord?.overtimeRate?.toFixed(2) ||
                      (selectedRecord?.perHourRate ? (selectedRecord.perHourRate * 1.5).toFixed(2) : '0')}
                    /hr
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="editRate">Per Hour Rate (₹)</Label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-muted-foreground">₹</span>
                  <Input
                    id="editRate"
                    type="number"
                    step="0.01"
                    min="0"
                    value={editRate}
                    onChange={(e) => handleRateChange(e.target.value)}
                    className="pl-8 tabular-nums"
                    placeholder="Enter hourly rate"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  8h/day regular + 1.5× OT: {selectedRecord?.regularHours?.toFixed(2) || 0} reg +{' '}
                  {selectedRecord?.overtimeHours?.toFixed(2) || 0} OT @ ₹{editRate || 0} = ₹{editSalary || '0.00'}
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="editSalary">Confirmed Salary (₹)</Label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-muted-foreground">₹</span>
                  <Input
                    id="editSalary"
                    type="number"
                    step="0.01"
                    min="0"
                    value={editSalary}
                    onChange={(e) => setEditSalary(e.target.value)}
                    className="pl-8 text-lg font-semibold tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="editNotes">Notes (Optional)</Label>
                <Textarea
                  id="editNotes"
                  placeholder="Add any notes about this salary update..."
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  rows={2}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleSaveEdit}
                disabled={saving || !editSalary || !editRate}
                className="bg-emerald-500 text-zinc-950 hover:bg-emerald-400 font-semibold"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
};

export default ConfirmedSalary;
