import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import {
  History,
  RefreshCw,
  Calendar,
  Users,
  IndianRupee,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  Trash2,
} from 'lucide-react';
import { format } from 'date-fns';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { sortBySurname } from '@/utils/nameSorting';

const SalaryHistory = ({ selectedUserId, refreshTrigger = 0 }) => {
  const [buckets, setBuckets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [expandedBuckets, setExpandedBuckets] = useState(new Set());
  const [bucketDetailsMap, setBucketDetailsMap] = useState({});
  const [detailsLoadingMap, setDetailsLoadingMap] = useState({});
  const [deletingBucket, setDeletingBucket] = useState(null);
  const { toast } = useToast();

  const fetchSalaryBuckets = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/new-salary/history/buckets');
      if (response.success) {
        setBuckets(response.data || []);
      }
    } catch (error) {
      console.error('Error fetching salary buckets:', error);
      toast({
        title: 'Error',
        description: 'Failed to fetch salary history',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchSalaryBuckets();
  }, [fetchSalaryBuckets, refreshTrigger]);

  const toggleBucket = async (bucket) => {
    const bucketKey = `${bucket.startDate}_${bucket.endDate}`;
    const isExpanded = expandedBuckets.has(bucketKey);

    if (isExpanded) {
      const newExpanded = new Set(expandedBuckets);
      newExpanded.delete(bucketKey);
      setExpandedBuckets(newExpanded);
    } else {
      const newExpanded = new Set(expandedBuckets);
      newExpanded.add(bucketKey);
      setExpandedBuckets(newExpanded);

      if (!bucketDetailsMap[bucketKey]) {
        setDetailsLoadingMap((prev) => ({ ...prev, [bucketKey]: true }));
        try {
          const response = await api.get('/new-salary/history/bucket-details', {
            params: {
              startDate: bucket.startDate,
              endDate: bucket.endDate,
            },
          });
          if (response.success) {
            setBucketDetailsMap((prev) => ({
              ...prev,
              [bucketKey]: sortBySurname(response.data || []),
            }));
          }
        } catch (error) {
          console.error('Error fetching bucket details:', error);
          toast({
            title: 'Error',
            description: 'Failed to fetch bucket details',
            variant: 'destructive',
          });
        } finally {
          setDetailsLoadingMap((prev) => ({ ...prev, [bucketKey]: false }));
        }
      }
    }
  };

  const getTotalSalary = () => buckets.reduce((sum, bucket) => sum + (bucket.totalSalary || 0), 0);
  const getTotalEmployees = () => buckets.reduce((sum, bucket) => sum + (bucket.employeeCount || 0), 0);

  const handleDeleteBucket = async (e, bucket) => {
    e?.stopPropagation?.();

    if (
      !confirm(
        `Are you sure you want to delete this bucket?\n\nPeriod: ${format(new Date(bucket.startDate), 'dd MMM yyyy')} - ${format(new Date(bucket.endDate), 'dd MMM yyyy')}\nEmployees: ${bucket.employeeCount}\nTotal Salary: ₹${bucket.totalSalary?.toLocaleString('en-IN')}\n\nThis will permanently delete all salary records in this bucket.`
      )
    ) {
      return;
    }

    setDeletingBucket(bucket);
    try {
      const response = await api.delete('/new-salary/history/delete-bucket', {
        params: {
          startDate: bucket.startDate,
          endDate: bucket.endDate,
        },
      });

      if (response.success) {
        toast({
          title: 'Bucket Deleted',
          description: `Successfully deleted ${response.data?.deletedCount || bucket.employeeCount} salary record(s)`,
        });
        fetchSalaryBuckets();
      }
    } catch (error) {
      console.error('Error deleting bucket:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to delete bucket',
        variant: 'destructive',
      });
    } finally {
      setDeletingBucket(null);
    }
  };

  const handleDownloadBucketPDF = (bucket, records) => {
    const printWindow = window.open('', '_blank');

    const htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Salary Report - ${format(new Date(bucket.startDate), 'MMM yyyy')}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; color: #333; }
          .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #10b981; padding-bottom: 20px; }
          .header h1 { color: #059669; margin: 0; font-size: 24px; }
          .header p { color: #666; margin: 5px 0 0; font-size: 14px; }
          .period { background: #ecfdf5; padding: 15px 20px; border-radius: 8px; margin-bottom: 20px; border: 1px solid #10b981; text-align: center; }
          .period-label { font-size: 12px; color: #666; }
          .period-value { font-size: 18px; font-weight: bold; color: #059669; }
          .summary { display: flex; justify-content: space-between; margin-bottom: 20px; }
          .summary-item { text-align: center; padding: 15px; background: #f9fafb; border-radius: 8px; flex: 1; margin: 0 5px; }
          .summary-label { font-size: 12px; color: #666; }
          .summary-value { font-size: 20px; font-weight: bold; color: #059669; }
          table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 12px; }
          th, td { border: 1px solid #ddd; padding: 10px 8px; text-align: left; }
          th { background-color: #059669; color: white; font-weight: 600; }
          tr:nth-child(even) { background-color: #f9f9f9; }
          .text-right { text-align: right; }
          .confirmed-amount { font-weight: bold; color: #059669; }
          .footer { margin-top: 30px; text-align: center; font-size: 11px; color: #666; border-top: 1px solid #ddd; padding-top: 15px; }
          @media print { body { padding: 0; } }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>Monthly Salary Report</h1>
          <p>Generated on ${format(new Date(), 'dd MMMM yyyy, h:mm a')}</p>
        </div>
        <div class="period">
          <div class="period-label">Salary Period</div>
          <div class="period-value">${format(new Date(bucket.startDate), 'dd MMM yyyy')} - ${format(new Date(bucket.endDate), 'dd MMM yyyy')}</div>
        </div>
        <div class="summary">
          <div class="summary-item">
            <div class="summary-label">Total Employees</div>
            <div class="summary-value">${records.length}</div>
          </div>
          <div class="summary-item">
            <div class="summary-label">Total Hours</div>
            <div class="summary-value">${records.reduce((sum, r) => sum + (r.totalCumulativeHours || 0), 0).toFixed(2)}</div>
          </div>
          <div class="summary-item">
            <div class="summary-label">Total Salary</div>
            <div class="summary-value">₹${records.reduce((sum, r) => sum + (r.confirmedSalary || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Employee Name</th>
              <th>Department</th>
              <th class="text-right">Regular Hrs</th>
              <th class="text-right">OT Hrs</th>
              <th class="text-right">Actual Hrs</th>
              <th class="text-right">Holiday Hrs</th>
              <th class="text-right">Total Hrs</th>
              <th class="text-right">Rate (₹/hr)</th>
              <th class="text-right">Confirmed Salary</th>
            </tr>
          </thead>
          <tbody>
            ${records
              .map(
                (record, index) => `
              <tr>
                <td>${index + 1}</td>
                <td>${record.user?.name || 'Unknown'}</td>
                <td>${record.user?.department?.name || '-'}</td>
                <td class="text-right">${(record.regularHours ?? 0).toFixed(2)}</td>
                <td class="text-right">${(record.overtimeHours ?? 0).toFixed(2)}</td>
                <td class="text-right">${(record.workingHours ?? record.totalCumulativeHours ?? 0).toFixed(2)}</td>
                <td class="text-right">${record.holidayHours || 0}</td>
                <td class="text-right">${record.totalCumulativeHours?.toFixed(2) || 0}</td>
                <td class="text-right">₹${record.perHourRate || 0}</td>
                <td class="text-right confirmed-amount">₹${record.confirmedSalary?.toLocaleString('en-IN', { minimumFractionDigits: 2 }) || '0.00'}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
          <tfoot>
            <tr style="background-color: #059669; color: white; font-weight: bold;">
              <td colspan="9" class="text-right">Grand Total:</td>
              <td class="text-right">₹${records.reduce((sum, r) => sum + (r.confirmedSalary || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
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
      <CardHeader className="flex flex-col gap-4 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2.5 text-xl">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <History className="h-4 w-4" />
            </span>
            Salary History
          </CardTitle>
          <CardDescription className="mt-1">
            Archived payroll periods organized into monthly buckets
          </CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={fetchSalaryBuckets}
          disabled={loading}
          className="self-start sm:self-auto rounded-lg border-border/70"
        >
          <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Archived Periods</span>
              <FolderOpen className="h-4 w-4 text-sky-500" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums">{buckets.length}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Bucketed payroll cycles</p>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <span>Total Disbursed</span>
              <IndianRupee className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              ₹{getTotalSalary().toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">Cumulative confirmed payouts</p>
          </div>

          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Total Records</span>
              <Users className="h-4 w-4 text-muted-foreground/70" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums">{getTotalEmployees()}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Employee salary slips stored</p>
          </div>
        </div>

        {/* Buckets List */}
        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 rounded-xl border border-border/60 bg-muted/30 animate-pulse" />
            ))}
          </div>
        ) : buckets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/15 text-center py-12 text-muted-foreground">
            <History className="h-10 w-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm font-medium text-foreground">No salary history found</p>
            <p className="text-xs mt-1">Create a bucket from the Confirmed tab to archive completed payroll cycles.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {buckets.map((bucket, index) => {
              const bucketKey = `${bucket.startDate}_${bucket.endDate}`;
              const isExpanded = expandedBuckets.has(bucketKey);
              const rawDetails = bucketDetailsMap[bucketKey] || [];
              const bucketDetails = selectedUserId
                ? rawDetails.filter((r) => String(r.user?._id) === String(selectedUserId))
                : rawDetails;
              const isLoading = detailsLoadingMap[bucketKey];

              return (
                <div
                  key={index}
                  className="rounded-xl border border-border/60 border-l-4 border-l-emerald-500 bg-background/50 overflow-hidden"
                >
                  <div
                    className="py-4 px-4 hover:bg-muted/30 transition-colors cursor-pointer"
                    onClick={() => toggleBucket(bucket)}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3.5">
                        <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                          <Calendar className="h-5 w-5 text-emerald-500" />
                        </div>
                        <div>
                          <h3 className="font-semibold text-base sm:text-lg text-foreground">
                            {format(new Date(bucket.startDate), 'dd MMM')} – {format(new Date(bucket.endDate), 'dd MMM yyyy')}
                          </h3>
                          <div className="flex flex-wrap items-center gap-2.5 mt-1">
                            <Badge variant="outline" className="gap-1 border-border/60 bg-muted/40 text-xs">
                              <Users className="h-3 w-3 text-emerald-500" />
                              {bucket.employeeCount} employees
                            </Badge>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {bucket.totalHours?.toFixed(2)} total hours
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3">
                        <div className="text-left sm:text-right">
                          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Total Salary</p>
                          <p className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                            ₹{bucket.totalSalary?.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 w-8 p-0 text-rose-500 hover:text-rose-400 hover:bg-rose-500/10 border-border/60"
                          onClick={(e) => handleDeleteBucket(e, bucket)}
                          disabled={deletingBucket === bucket}
                          title="Delete bucket"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                        {isExpanded ? (
                          <ChevronUp className="h-5 w-5 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="h-5 w-5 text-muted-foreground" />
                        )}
                      </div>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-border/60 p-4 space-y-4 bg-muted/20">
                      {isLoading ? (
                        <div className="text-center py-8 text-sm text-muted-foreground">Loading bucket details...</div>
                      ) : (
                        <>
                          <div className="grid grid-cols-3 gap-3 p-3.5 bg-background/70 border border-border/60 rounded-xl">
                            <div className="text-center">
                              <p className="text-xs text-muted-foreground">Employees</p>
                              <p className="text-lg font-bold tabular-nums">{bucketDetails.length}</p>
                            </div>
                            <div className="text-center">
                              <p className="text-xs text-muted-foreground">Total Hours</p>
                              <p className="text-lg font-bold tabular-nums">
                                {bucketDetails.reduce((sum, r) => sum + (r.totalCumulativeHours || 0), 0).toFixed(2)}
                              </p>
                            </div>
                            <div className="text-center">
                              <p className="text-xs text-muted-foreground">Total Salary</p>
                              <p className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                                ₹
                                {bucketDetails
                                  .reduce((sum, r) => sum + (r.confirmedSalary || 0), 0)
                                  .toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                              </p>
                            </div>
                          </div>

                          <div className="flex justify-end gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={(e) => handleDeleteBucket(e, bucket)}
                              disabled={deletingBucket === bucket}
                              className="rounded-lg text-rose-500 hover:text-rose-400 hover:bg-rose-500/10 border-rose-500/30"
                            >
                              <Trash2 className="h-4 w-4 mr-1.5" />
                              Delete Bucket
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDownloadBucketPDF(bucket, bucketDetails);
                              }}
                              className="rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                            >
                              <Download className="h-4 w-4 mr-1.5" />
                              Download PDF
                            </Button>
                          </div>

                          <div className="rounded-xl border border-border/60 overflow-x-auto bg-background/60">
                            <Table>
                              <TableHeader>
                                <TableRow className="bg-muted/40 hover:bg-muted/40 border-border/60">
                                  <TableHead className="text-xs uppercase tracking-wider">#</TableHead>
                                  <TableHead className="text-xs uppercase tracking-wider">
                                    <div className="flex items-center gap-1.5">
                                      <span>Employee</span>
                                      <Badge variant="outline" className="text-[10px] font-normal py-0 px-1.5 text-muted-foreground border-border/60">
                                        Surname A–Z
                                      </Badge>
                                    </div>
                                  </TableHead>
                                  <TableHead className="text-right text-xs uppercase tracking-wider">Regular</TableHead>
                                  <TableHead className="text-right text-xs uppercase tracking-wider">OT</TableHead>
                                  <TableHead className="text-right text-xs uppercase tracking-wider">
                                    Actual
                                    <span className="block text-[10px] font-normal normal-case tracking-normal text-muted-foreground">
                                      1h idle free
                                    </span>
                                  </TableHead>
                                  <TableHead className="text-right text-xs uppercase tracking-wider">Holiday</TableHead>
                                  <TableHead className="text-right text-xs uppercase tracking-wider">Total Hrs</TableHead>
                                  <TableHead className="text-right text-xs uppercase tracking-wider">Rate</TableHead>
                                  <TableHead className="text-right text-xs uppercase tracking-wider">Salary</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {bucketDetails.map((record, idx) => (
                                  <TableRow key={record._id} className="border-border/50">
                                    <TableCell className="tabular-nums text-muted-foreground">{idx + 1}</TableCell>
                                    <TableCell>
                                      <div>
                                        <p className="font-medium text-foreground">{record.user?.name || 'Unknown'}</p>
                                        <p className="text-xs text-muted-foreground">{record.user?.department?.name || '-'}</p>
                                      </div>
                                    </TableCell>
                                    <TableCell className="text-right tabular-nums">
                                      {(record.regularHours ?? 0).toFixed(2)} hrs
                                    </TableCell>
                                    <TableCell className="text-right tabular-nums">
                                      {(record.overtimeHours ?? 0).toFixed(2)} hrs
                                    </TableCell>
                                    <TableCell className="text-right tabular-nums">
                                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                        {(record.workingHours ?? record.totalCumulativeHours ?? 0).toFixed(2)} hrs
                                      </span>
                                      {(record.idleDeductionHours || 0) > 0 && (
                                        <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                          −{record.idleDeductionHours.toFixed(2)}h idle
                                        </div>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-right tabular-nums">{record.holidayHours || 0} hrs</TableCell>
                                    <TableCell className="text-right font-medium tabular-nums">
                                      {record.totalCumulativeHours?.toFixed(2)} hrs
                                    </TableCell>
                                    <TableCell className="text-right tabular-nums">₹{record.perHourRate}</TableCell>
                                    <TableCell className="text-right tabular-nums">
                                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                        ₹{record.confirmedSalary?.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                      </span>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default SalaryHistory;
