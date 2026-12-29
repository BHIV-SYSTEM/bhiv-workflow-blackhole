import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import {
  Calculator,
  CalendarIcon,
  X,
  Users,
  CheckCircle,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ListOrdered,
  Search,
  RefreshCw,
  IndianRupee,
  Clock,
  Sparkles,
} from 'lucide-react';
import { format } from 'date-fns';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/auth-context';
import { isFloorManagerOrAbove } from '@/lib/roles';
import { sortBySurname } from '@/utils/nameSorting';
import { priceEmployeeRange } from '@/lib/salaryMath';

const SalaryCalculation = ({
  selectedUserId,
  onConfirmSalary,
  onSalaryMutated,
  persistedState,
  onStateChange,
  sharedHoursState,
  onFetchHours,
}) => {
  const { user } = useAuth();
  const canManageSalary = isFloorManagerOrAbove(user);

  const [startDate, setStartDate] = useState(persistedState?.startDate || null);
  const [endDate, setEndDate] = useState(persistedState?.endDate || null);
  const [holidays, setHolidays] = useState(persistedState?.holidays || []);
  const [usersData, setUsersData] = useState(persistedState?.usersData || []);
  const [userRates, setUserRates] = useState(persistedState?.userRates || {});
  const [holidayHours, setHolidayHours] = useState((persistedState?.holidays?.length || 0) * 8);
  const [statusTab, setStatusTab] = useState('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [bulkRateInput, setBulkRateInput] = useState('');
  const [expandedUserId, setExpandedUserId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [selectedUserForConfirm, setSelectedUserForConfirm] = useState(null);
  const [confirmSalaryValue, setConfirmSalaryValue] = useState('');
  const [confirmNotes, setConfirmNotes] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const { toast } = useToast();

  // Persist state changes to parent component
  const persistState = useCallback(() => {
    if (onStateChange) {
      onStateChange({
        startDate,
        endDate,
        holidays,
        userRates,
        usersData,
      });
    }
  }, [startDate, endDate, holidays, userRates, usersData, onStateChange]);

  useEffect(() => {
    persistState();
  }, [startDate, endDate, holidays, userRates, persistState]);

  useEffect(() => {
    setHolidayHours(holidays.length * 8);
  }, [holidays]);

  const formattedStart = startDate ? format(startDate, 'yyyy-MM-dd') : null;
  const formattedEnd = endDate ? format(endDate, 'yyyy-MM-dd') : null;

  const fetchAllUsersHours = useCallback(
    async (force = false) => {
      if (!formattedStart || !formattedEnd || !canManageSalary) return;

      setLoading(true);
      try {
        let users = [];
        if (onFetchHours) {
          users = await onFetchHours(formattedStart, formattedEnd, { force });
        } else {
          const response = await api.get('/new-salary/hours/all', {
            params: {
              fromDate: formattedStart,
              toDate: formattedEnd,
              ...(force ? { refresh: 'true' } : {}),
            },
          });
          if (response.success) {
            users = sortBySurname(response.data.users || []);
          }
        }

        const sorted = sortBySurname(users || []);
        setUsersData(sorted);
        setUserRates((prev) => {
          const next = { ...prev };
          sorted.forEach((u) => {
            if (next[u.userId] === undefined) next[u.userId] = '';
          });
          return next;
        });
      } catch (error) {
        console.error('Error fetching users hours:', error);
        toast({
          title: 'Error',
          description: 'Failed to fetch users hours',
          variant: 'destructive',
        });
      } finally {
        setLoading(false);
      }
    },
    [formattedStart, formattedEnd, canManageSalary, onFetchHours, toast]
  );

  // Sync directly from sharedHoursState whenever the selected dates match the
  // parent Hours cache — 0ms instant without firing another network request!
  useEffect(() => {
    if (!formattedStart || !formattedEnd || !canManageSalary) return;

    const matchesShared =
      sharedHoursState &&
      sharedHoursState.fromDate === formattedStart &&
      sharedHoursState.toDate === formattedEnd;

    if (matchesShared) {
      if (sharedHoursState.users.length > 0) {
        setUsersData(sharedHoursState.users);
        setUserRates((prev) => {
          const next = { ...prev };
          sharedHoursState.users.forEach((u) => {
            if (next[u.userId] === undefined) next[u.userId] = '';
          });
          return next;
        });
        setLoading(false);
        return;
      }
      if (sharedHoursState.loading) {
        setLoading(true);
        return;
      }
    }

    fetchAllUsersHours(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formattedStart, formattedEnd, canManageSalary, sharedHoursState?.users, sharedHoursState?.fromDate, sharedHoursState?.toDate, sharedHoursState?.loading]);

  // Preview each employee's salary as the admin types a rate. Derived from
  // the CURRENT hours, rate and holidays on every render.
  const pricedUsers = useMemo(
    () =>
      usersData.map((userData) => {
        const perHourRate = parseFloat(userRates[userData.userId] || 0);
        const priced = priceEmployeeRange(userData, holidayHours, perHourRate);

        return {
          ...userData,
          perHourRate,
          totalCumulativeHours: priced.totalCumulativeHours,
          regularHours: priced.regularHours,
          overtimeHours: priced.overtimeHours,
          regularEarnings: priced.regularEarnings,
          overtimeEarnings: priced.overtimeEarnings,
          calculatedSalary: priced.totalEarnings,
        };
      }),
    [usersData, userRates, holidayHours]
  );

  const usersWithWorkingHours = useMemo(
    () => pricedUsers.filter((u) => Number.isFinite(u.cumulativeHours) && u.cumulativeHours > 0),
    [pricedUsers]
  );

  const employeeScopedData = useMemo(
    () =>
      selectedUserId
        ? pricedUsers.filter((u) => String(u.userId) === String(selectedUserId))
        : pricedUsers,
    [pricedUsers, selectedUserId]
  );

  const activeUsersCount = useMemo(
    () => employeeScopedData.filter((u) => u.stillExist === undefined || u.stillExist === 1).length,
    [employeeScopedData]
  );
  const exitedUsersCount = useMemo(
    () => employeeScopedData.filter((u) => u.stillExist === 0).length,
    [employeeScopedData]
  );

  const filteredUsersData = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employeeScopedData.filter((u) => {
      if (statusTab === 'active' && !(u.stillExist === undefined || u.stillExist === 1)) return false;
      if (statusTab === 'exited' && u.stillExist !== 0) return false;
      if (!q) return true;
      return (
        u.name?.toLowerCase().includes(q) ||
        u.department?.toLowerCase().includes(q) ||
        String(u.employeeId || '').toLowerCase().includes(q)
      );
    });
  }, [employeeScopedData, statusTab, searchQuery]);

  const summaryKpis = useMemo(() => {
    let totalPayableHours = 0;
    let totalEstimatedPayroll = 0;
    let ratedCount = 0;
    for (const u of filteredUsersData) {
      totalPayableHours += Number(u.totalCumulativeHours) || 0;
      if ((u.calculatedSalary || 0) > 0) {
        totalEstimatedPayroll += u.calculatedSalary;
        ratedCount += 1;
      }
    }
    return { totalPayableHours, totalEstimatedPayroll, ratedCount };
  }, [filteredUsersData]);

  const handleAddHoliday = (date) => {
    if (!date) return;
    const dateStr = format(date, 'yyyy-MM-dd');
    if (!holidays.includes(dateStr)) {
      setHolidays([...holidays, dateStr]);
    }
  };

  const handleRemoveHoliday = (dateStr) => {
    setHolidays(holidays.filter((h) => h !== dateStr));
  };

  const handleRateChange = (userId, value) => {
    setUserRates((prev) => ({
      ...prev,
      [userId]: value,
    }));
  };

  const handleApplyBulkRate = () => {
    const rate = parseFloat(bulkRateInput);
    if (!Number.isFinite(rate) || rate <= 0) {
      toast({
        title: 'Invalid Rate',
        description: 'Enter a positive hourly rate to apply.',
        variant: 'destructive',
      });
      return;
    }
    const targetUsers = filteredUsersData.filter((u) => (Number(u.cumulativeHours) || 0) > 0);
    if (targetUsers.length === 0) return;

    setUserRates((prev) => {
      const next = { ...prev };
      targetUsers.forEach((u) => {
        next[u.userId] = String(rate);
      });
      return next;
    });
    toast({
      title: 'Rate Applied',
      description: `Applied ₹${rate}/hr to ${targetUsers.length} employee(s) with logged hours.`,
    });
  };

  const handleCalculateAllSalaries = async () => {
    if (!formattedStart || !formattedEnd) {
      toast({
        title: 'Validation Error',
        description: 'Please select date range',
        variant: 'destructive',
      });
      return;
    }

    const usersWithHours = usersWithWorkingHours;
    const usersWithoutRates = usersWithHours.filter(
      (u) => !userRates[u.userId] || parseFloat(userRates[u.userId]) <= 0
    );

    if (usersWithoutRates.length > 0) {
      toast({
        title: 'Validation Error',
        description: `Please enter per hour rate for: ${usersWithoutRates.map((u) => u.name).join(', ')}`,
        variant: 'destructive',
      });
      return;
    }

    setCalculating(true);
    try {
      const items = usersWithHours.map((userData) => ({
        userId: userData.userId,
        perHourRate: parseFloat(userRates[userData.userId]),
      }));

      await api.post('/new-salary/calculate-bulk', {
        startDate: formattedStart,
        endDate: formattedEnd,
        holidays,
        items,
        confirm: false,
      });

      toast({
        title: 'Success',
        description: `Salary calculated and saved for ${items.length} employees`,
      });

      onSalaryMutated?.();
      fetchAllUsersHours(true);
    } catch (error) {
      console.error('Error calculating salaries:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to calculate salaries',
        variant: 'destructive',
      });
    } finally {
      setCalculating(false);
    }
  };

  const handleOpenConfirmDialog = (userData) => {
    if (!userData.calculatedSalary || userData.calculatedSalary <= 0) {
      toast({
        title: 'Cannot Confirm',
        description: 'Please enter rate and calculate salary first',
        variant: 'destructive',
      });
      return;
    }
    handleSaveAndConfirm(userData);
  };

  const handleSaveAndConfirm = async (userData) => {
    if (!formattedStart || !formattedEnd) {
      toast({
        title: 'Validation Error',
        description: 'Please select date range',
        variant: 'destructive',
      });
      return;
    }

    const perHourRate = parseFloat(userRates[userData.userId]);
    if (!perHourRate || perHourRate <= 0) {
      toast({
        title: 'Validation Error',
        description: 'Please enter a valid per hour rate',
        variant: 'destructive',
      });
      return;
    }

    setCalculating(true);
    try {
      const calcResponse = await api.post('/new-salary/calculate', {
        userId: userData.userId,
        startDate: formattedStart,
        endDate: formattedEnd,
        holidays,
        perHourRate,
      });

      if (calcResponse.success) {
        const saved = calcResponse.data.salaryRecord;
        setSelectedUserForConfirm({
          ...userData,
          recordId: saved._id,
          calculatedSalary: saved.calculatedSalary,
          perHourRate: saved.perHourRate,
          totalCumulativeHours: saved.totalCumulativeHours,
          workingHours: saved.workingHours,
          grossWorkingHours: saved.grossWorkingHours,
          idleDeductionHours: saved.idleDeductionHours,
          regularHours: saved.regularHours,
          overtimeHours: saved.overtimeHours,
          regularEarnings: saved.regularEarnings,
          overtimeEarnings: saved.overtimeEarnings,
          overtimeRate: saved.overtimeRate,
        });
        setConfirmSalaryValue(Number(saved.calculatedSalary).toFixed(2));
        setConfirmNotes('');
        setConfirmDialogOpen(true);
      }
    } catch (error) {
      console.error('Error saving calculation:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to save calculation',
        variant: 'destructive',
      });
    } finally {
      setCalculating(false);
    }
  };

  const handleConfirmSalary = async () => {
    if (!selectedUserForConfirm || !selectedUserForConfirm.recordId) {
      toast({
        title: 'Error',
        description: 'No salary record to confirm',
        variant: 'destructive',
      });
      return;
    }

    setConfirming(true);
    try {
      const response = await api.put(`/new-salary/confirm/${selectedUserForConfirm.recordId}`, {
        confirmedSalary: parseFloat(confirmSalaryValue),
        confirmationNotes: confirmNotes,
      });

      if (response.success) {
        toast({
          title: 'Salary Confirmed',
          description: `Salary confirmed for ${selectedUserForConfirm.name}`,
        });

        const confirmedUserId = selectedUserForConfirm.userId;
        setUsersData((prevUsers) => prevUsers.filter((u) => u.userId !== confirmedUserId));
        setUserRates((prevRates) => {
          const newRates = { ...prevRates };
          delete newRates[confirmedUserId];
          return newRates;
        });

        setConfirmDialogOpen(false);
        setSelectedUserForConfirm(null);
        onSalaryMutated?.();
        if (onConfirmSalary) onConfirmSalary();
      }
    } catch (error) {
      console.error('Error confirming salary:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to confirm salary',
        variant: 'destructive',
      });
    } finally {
      setConfirming(false);
    }
  };

  const handleConfirmAll = async () => {
    if (!formattedStart || !formattedEnd) {
      toast({
        title: 'Validation Error',
        description: 'Please select date range',
        variant: 'destructive',
      });
      return;
    }

    const usersToConfirm = usersWithWorkingHours.filter((u) => {
      const rate = parseFloat(userRates[u.userId] || 0);
      return rate > 0 && u.cumulativeHours > 0;
    });

    if (usersToConfirm.length === 0) {
      toast({
        title: 'No Users to Confirm',
        description: 'Please enter rates for users first',
        variant: 'destructive',
      });
      return;
    }

    setConfirmingAll(true);
    try {
      const items = usersToConfirm.map((userData) => ({
        userId: userData.userId,
        perHourRate: parseFloat(userRates[userData.userId]),
      }));

      const res = await api.post('/new-salary/calculate-bulk', {
        startDate: formattedStart,
        endDate: formattedEnd,
        holidays,
        items,
        confirm: true,
        confirmationNotes: 'Bulk confirmed',
      });

      if (res.success) {
        const confirmedUserIds = usersToConfirm.map((u) => u.userId);
        toast({
          title: 'Success',
          description: `Successfully confirmed salary for ${confirmedUserIds.length} employee(s)`,
        });

        setUsersData((prevUsers) => prevUsers.filter((u) => !confirmedUserIds.includes(u.userId)));
        setUserRates((prevRates) => {
          const newRates = { ...prevRates };
          confirmedUserIds.forEach((id) => delete newRates[id]);
          return newRates;
        });

        onSalaryMutated?.();
        if (onConfirmSalary) onConfirmSalary();
      }
    } catch (error) {
      console.error('Error confirming salaries:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to confirm salaries',
        variant: 'destructive',
      });
    } finally {
      setConfirmingAll(false);
    }
  };

  const usersReadyToConfirm = usersWithWorkingHours.filter((u) => {
    const rate = parseFloat(userRates[u.userId] || 0);
    return rate > 0 && u.cumulativeHours > 0;
  });

  return (
    <Card className="neo-card border-border/60">
      <CardHeader className="flex flex-col gap-4 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2.5 text-xl">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Calculator className="h-4 w-4" />
            </span>
            Salary Calculation
          </CardTitle>
          <CardDescription className="mt-1">
            Apply hourly rates, holiday credits (8h/day), and 1.5× overtime rules
          </CardDescription>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fetchAllUsersHours(true)}
          disabled={loading || !formattedStart || !formattedEnd || !canManageSalary}
          className="self-start lg:self-auto rounded-lg border-border/70"
        >
          <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Hours
        </Button>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Controls Panel */}
        <div className="rounded-xl border border-border/60 bg-muted/25 p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="startDate" className="text-xs text-muted-foreground">
                Start Date *
              </Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    id="startDate"
                    variant="outline"
                    className={cn(
                      'w-full h-10 justify-start text-left font-normal rounded-lg bg-background/80 border-border/70',
                      !startDate && 'text-muted-foreground'
                    )}
                  >
                    <CalendarIcon className="mr-2 h-4 w-4 text-emerald-500" />
                    {startDate ? format(startDate, 'dd MMM yyyy') : 'Pick start date'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                  <Calendar mode="single" selected={startDate} onSelect={setStartDate} initialFocus />
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="endDate" className="text-xs text-muted-foreground">
                End Date *
              </Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    id="endDate"
                    variant="outline"
                    className={cn(
                      'w-full h-10 justify-start text-left font-normal rounded-lg bg-background/80 border-border/70',
                      !endDate && 'text-muted-foreground'
                    )}
                  >
                    <CalendarIcon className="mr-2 h-4 w-4 text-emerald-500" />
                    {endDate ? format(endDate, 'dd MMM yyyy') : 'Pick end date'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                  <Calendar mode="single" selected={endDate} onSelect={setEndDate} initialFocus />
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="calcSearch" className="text-xs text-muted-foreground">
                Filter Employees
              </Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="calcSearch"
                  type="text"
                  placeholder="Name, ID, department..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-10 pl-9 rounded-lg bg-background/80 border-border/70"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bulkRate" className="text-xs text-muted-foreground">
                Quick Fill Rate (Visible Staff)
              </Label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">₹</span>
                  <Input
                    id="bulkRate"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="e.g. 250"
                    value={bulkRateInput}
                    onChange={(e) => setBulkRateInput(e.target.value)}
                    className="h-10 pl-7 rounded-lg bg-background/80 border-border/70"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleApplyBulkRate}
                  className="h-10 px-3 rounded-lg border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                >
                  Apply
                </Button>
              </div>
            </div>
          </div>

          {/* Holiday Selection Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-border/50">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mr-1">
                Holidays ({holidays.length} × 8h = {holidayHours}h):
              </span>
              {holidays.map((holiday, index) => (
                <Badge
                  key={index}
                  variant="outline"
                  className="px-2.5 py-1 gap-1.5 border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                >
                  {format(new Date(holiday), 'dd MMM yyyy')}
                  <button
                    type="button"
                    onClick={() => handleRemoveHoliday(holiday)}
                    className="hover:text-rose-500 transition-colors"
                    aria-label="Remove holiday"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7 px-2.5 text-xs rounded-lg border-dashed border-border/80">
                    <CalendarIcon className="h-3.5 w-3.5 mr-1.5 text-emerald-500" />
                    Add Holiday
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                  <Calendar mode="single" onSelect={handleAddHoliday} initialFocus />
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </div>

        {/* 4-Card KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Employees in Scope</span>
              <Users className="h-4 w-4 text-muted-foreground/70" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums">{filteredUsersData.length}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {usersWithWorkingHours.length} total with worked hours
            </p>
          </div>

          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Payable + Holiday Hrs</span>
              <Clock className="h-4 w-4 text-muted-foreground/70" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-teal-600 dark:text-teal-400">
              {summaryKpis.totalPayableHours.toFixed(2)} <span className="text-sm font-medium">hrs</span>
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Includes {holidayHours}h holiday credit per staff
            </p>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <span>Estimated Payroll</span>
              <IndianRupee className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              ₹{summaryKpis.totalEstimatedPayroll.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Live preview from entered hourly rates
            </p>
          </div>

          <div className="rounded-xl border border-border/60 bg-background/60 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Ready to Confirm</span>
              <Sparkles className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums">{usersReadyToConfirm.length}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Employees with hours &amp; rate &gt; ₹0
            </p>
          </div>
        </div>

        {/* Users Table */}
        {!canManageSalary ? (
          <div className="rounded-xl border border-border/60 bg-muted/20 text-center py-12 text-muted-foreground">
            <p className="text-base font-semibold text-foreground">Access Restricted</p>
            <p className="text-sm mt-1">Only Floor Managers, Managers, Admins, and Super Admins can calculate salaries.</p>
          </div>
        ) : loading ? (
          <div className="rounded-xl border border-border/60 overflow-hidden">
            <div className="bg-muted/40 px-4 py-3 text-xs font-medium text-muted-foreground flex items-center justify-between">
              <span>Loading calculation workspace...</span>
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-500" />
            </div>
            <div className="divide-y divide-border/40">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="grid grid-cols-7 gap-4 px-4 py-4 animate-pulse">
                  <div className="h-4 w-36 rounded bg-muted/70 col-span-2" />
                  <div className="h-4 w-20 rounded bg-muted/50" />
                  <div className="h-4 w-16 rounded bg-muted/50 ml-auto" />
                  <div className="h-4 w-16 rounded bg-emerald-500/20 ml-auto" />
                  <div className="h-4 w-20 rounded bg-muted/60 ml-auto" />
                  <div className="h-8 w-20 rounded bg-muted/50 mx-auto" />
                </div>
              ))}
            </div>
          </div>
        ) : usersData.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/15 text-center py-12 text-muted-foreground">
            <Users className="h-10 w-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm font-medium text-foreground">No users found for the selected date range</p>
            <p className="text-xs mt-1">Choose a valid start and end date above to load working hours.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-border/60 overflow-hidden bg-background/40">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 border-b border-border/60 bg-muted/25">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Employees Salary Calculation</h3>
                <p className="text-xs text-muted-foreground">
                  Enter hourly rates to preview regular + 1.5× overtime pay. Expand any row for day-wise breakdown.
                </p>
              </div>
              <Tabs value={statusTab} onValueChange={setStatusTab}>
                <TabsList className="p-1 border border-border/60 bg-background/60 rounded-xl text-xs">
                  <TabsTrigger
                    value="active"
                    className="px-2.5 py-1 text-xs rounded-lg data-[state=active]:bg-emerald-500 data-[state=active]:text-zinc-950 font-semibold transition-colors"
                  >
                    Active ({activeUsersCount})
                  </TabsTrigger>
                  <TabsTrigger
                    value="exited"
                    className="px-2.5 py-1 text-xs rounded-lg data-[state=active]:bg-rose-500 data-[state=active]:text-white font-semibold transition-colors"
                  >
                    Exited ({exitedUsersCount})
                  </TabsTrigger>
                  <TabsTrigger
                    value="all"
                    className="px-2.5 py-1 text-xs rounded-lg data-[state=active]:bg-sky-500 data-[state=active]:text-zinc-950 font-semibold transition-colors"
                  >
                    All ({employeeScopedData.length})
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40 border-border/60">
                    <TableHead className="min-w-[300px] text-xs uppercase tracking-wider">
                      <div className="flex items-center gap-1.5">
                        <span>Employee &amp; Hourly Rate</span>
                        <Badge variant="outline" className="text-[10px] font-normal py-0 px-1.5 text-muted-foreground border-border/60">
                          Surname A–Z
                        </Badge>
                      </div>
                    </TableHead>
                    <TableHead className="min-w-[140px] text-xs uppercase tracking-wider">Department</TableHead>
                    <TableHead className="text-right min-w-[115px] text-xs uppercase tracking-wider">Worked</TableHead>
                    <TableHead className="text-right min-w-[150px] text-xs uppercase tracking-wider">
                      Actual Payable
                      <span className="block text-[10px] font-normal normal-case tracking-normal text-muted-foreground">
                        1h idle free
                      </span>
                    </TableHead>
                    <TableHead className="text-right min-w-[100px] text-xs uppercase tracking-wider">Holiday</TableHead>
                    <TableHead className="text-right min-w-[110px] text-xs uppercase tracking-wider">Total Hrs</TableHead>
                    <TableHead className="text-right min-w-[140px] text-xs uppercase tracking-wider">Calculated</TableHead>
                    <TableHead className="text-center min-w-[120px] text-xs uppercase tracking-wider">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredUsersData.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                        No employees found matching this filter.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredUsersData.map((userData) => {
                      const actualHours = Number.isFinite(userData.actualHours)
                        ? userData.actualHours
                        : userData.cumulativeHours || 0;
                      const totalHours = Number.isFinite(userData.totalCumulativeHours)
                        ? userData.totalCumulativeHours
                        : actualHours + holidayHours;
                      const salary = userData.calculatedSalary || 0;
                      const days = Array.isArray(userData.days) ? userData.days : [];
                      const isExpanded = expandedUserId === userData.userId;

                      return (
                        <React.Fragment key={userData.userId}>
                          <TableRow className="border-border/50 hover:bg-emerald-500/[0.04] transition-colors">
                            <TableCell className="align-middle">
                              <div className="flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={() => setExpandedUserId(isExpanded ? null : userData.userId)}
                                  className="inline-flex items-center justify-center h-7 w-7 shrink-0 rounded-lg border border-border/60 text-muted-foreground hover:text-emerald-500 hover:border-emerald-500/40 hover:bg-emerald-500/10 transition-colors"
                                  title={isExpanded ? 'Hide day-wise breakdown' : 'Show day-wise breakdown'}
                                  aria-label={isExpanded ? 'Hide day-wise breakdown' : 'Show day-wise breakdown'}
                                >
                                  {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                </button>
                                <div className="flex items-center gap-2 min-w-[150px] flex-wrap">
                                  <span className="font-medium text-foreground">{userData.name}</span>
                                  {userData.stillExist === 0 && (
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] px-1.5 py-0 bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                                    >
                                      Exited
                                    </Badge>
                                  )}
                                  {userData.confirmedForRange && (
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] px-1.5 py-0 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                                    >
                                      Confirmed
                                    </Badge>
                                  )}
                                </div>
                                <div className="relative flex-1 max-w-[125px] ml-auto">
                                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium">
                                    ₹
                                  </span>
                                  <Input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    placeholder="Rate/hr"
                                    value={userRates[userData.userId] || ''}
                                    onChange={(e) => handleRateChange(userData.userId, e.target.value)}
                                    className="pl-6 h-9 rounded-lg bg-background/80 border-border/70 tabular-nums"
                                  />
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="text-muted-foreground align-middle">
                              <Badge variant="outline" className="border-border/60 bg-muted/40 font-normal">
                                {userData.department || '-'}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right align-middle tabular-nums">
                              <div>{(userData.cumulativeHours || 0).toFixed(2)} hrs</div>
                              {(userData.overtimeHours || 0) > 0 && (
                                <div className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                                  incl. {(userData.overtimeHours || 0).toFixed(2)} OT
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-right align-middle tabular-nums">
                              <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                                {actualHours.toFixed(2)} hrs
                              </div>
                              {(userData.idleDeductionHours || 0) > 0 && (
                                <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                                  −{userData.idleDeductionHours.toFixed(2)}h idle
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-right align-middle tabular-nums text-muted-foreground">
                              {holidayHours} hrs
                            </TableCell>
                            <TableCell className="text-right font-semibold align-middle tabular-nums">
                              {totalHours.toFixed(2)} hrs
                            </TableCell>
                            <TableCell className="text-right align-middle tabular-nums">
                              {salary > 0 ? (
                                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                  ₹{salary.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                              ) : (
                                <span className="text-muted-foreground text-sm">—</span>
                              )}
                            </TableCell>
                            <TableCell className="text-center align-middle">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleOpenConfirmDialog(userData)}
                                disabled={!salary || salary <= 0 || calculating}
                                className="rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                              >
                                <CheckCircle className="h-3.5 w-3.5 mr-1.5" />
                                Confirm
                              </Button>
                            </TableCell>
                          </TableRow>
                          {isExpanded && (
                            <TableRow>
                              <TableCell colSpan={8} className="bg-muted/20 px-6 py-4">
                                <div className="flex items-center gap-2 mb-2.5">
                                  <ListOrdered className="h-4 w-4 text-emerald-500" />
                                  <span className="text-sm font-semibold">Day-wise breakdown — {userData.name}</span>
                                  <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">
                                    {userData.totalDays || days.length} working day{(userData.totalDays || days.length) === 1 ? '' : 's'}
                                  </Badge>
                                </div>
                                {days.length === 0 ? (
                                  <p className="text-sm text-muted-foreground">
                                    No recorded work days in this range.
                                  </p>
                                ) : (
                                  <div className="rounded-lg border border-border/60 overflow-hidden bg-background/60">
                                    <div className="grid grid-cols-7 gap-2 px-3 py-2 bg-muted/50 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                      <span>Date</span>
                                      <span className="text-right">Hours</span>
                                      <span className="text-right">Actual</span>
                                      <span className="text-right">Regular</span>
                                      <span className="text-right">OT</span>
                                      <span className="text-right">Cumulative</span>
                                      <span className="text-right">Idle / Active</span>
                                    </div>
                                    {days.map((day) => {
                                      const idleH = (day.idleMinutes || 0) / 60;
                                      const activeH = (day.activeMinutes || 0) / 60;
                                      const dayActual = Number.isFinite(day.actualHours) ? day.actualHours : day.hours || 0;
                                      return (
                                        <div
                                          key={day.date}
                                          className="grid grid-cols-7 gap-2 px-3 py-1.5 text-sm border-t border-border/40 tabular-nums"
                                        >
                                          <span>{day.date}</span>
                                          <span className="text-right font-medium">{(day.hours || 0).toFixed(2)}</span>
                                          <span
                                            className="text-right font-semibold text-emerald-600 dark:text-emerald-400"
                                            title={
                                              (day.idleDeductionHours || 0) > 0
                                                ? `${day.countedIdleMinutes} idle min beyond 1h free grace → −${day.idleDeductionHours}h`
                                                : 'After the daily 1-hour idle concession'
                                            }
                                          >
                                            {dayActual.toFixed(2)}
                                            {(day.idleDeductionHours || 0) > 0 && (
                                              <span className="ml-1 text-[10px] font-normal text-rose-600 dark:text-rose-400">
                                                −{day.idleDeductionHours.toFixed(2)}
                                              </span>
                                            )}
                                          </span>
                                          <span className="text-right">{(day.regularHours || 0).toFixed(2)}</span>
                                          <span
                                            className={`text-right ${
                                              (day.overtimeHours || 0) > 0
                                                ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                                : 'text-muted-foreground'
                                            }`}
                                          >
                                            {(day.overtimeHours || 0) > 0 ? `+${(day.overtimeHours || 0).toFixed(2)}` : '0.00'}
                                          </span>
                                          <span className="text-right text-muted-foreground">
                                            {(day.cumulativeHours || 0).toFixed(2)}
                                          </span>
                                          <span className="text-right text-muted-foreground">
                                            {idleH.toFixed(1)}h / {activeH.toFixed(1)}h
                                          </span>
                                        </div>
                                      );
                                    })}
                                    <div className="grid grid-cols-7 gap-2 px-3 py-2 bg-muted/50 text-sm font-semibold border-t border-border/60 tabular-nums">
                                      <span>Total</span>
                                      <span className="text-right">{(userData.cumulativeHours || 0).toFixed(2)}</span>
                                      <span className="text-right text-emerald-600 dark:text-emerald-400">
                                        {actualHours.toFixed(2)}
                                      </span>
                                      <span className="text-right">
                                        {(userData.regularHours || 0).toFixed(2)}
                                        {holidayHours > 0 && (
                                          <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                                            +{holidayHours}h hol
                                          </span>
                                        )}
                                      </span>
                                      <span className="text-right text-amber-600 dark:text-amber-400">
                                        {(userData.overtimeHours || 0).toFixed(2)}
                                      </span>
                                      <span className="text-right text-muted-foreground font-normal">—</span>
                                      <span className="text-right text-muted-foreground font-normal">
                                        {(
                                          days.reduce(
                                            (s, d) => s + (Number(d.countedIdleMinutes) || Number(d.idleMinutes) || 0),
                                            0
                                          ) / 60
                                        ).toFixed(1)}
                                        h idle
                                      </span>
                                    </div>
                                  </div>
                                )}
                              </TableCell>
                            </TableRow>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        {/* Action Buttons */}
        {usersWithWorkingHours.length > 0 && (
          <div className="flex flex-col sm:flex-row gap-3">
            <Button
              onClick={handleCalculateAllSalaries}
              disabled={calculating || confirmingAll || !startDate || !endDate || usersWithWorkingHours.length === 0}
              variant="outline"
              className="flex-1 h-11 rounded-xl border-border/70 hover:border-emerald-500/40"
              size="lg"
            >
              <Calculator className="h-4 w-4 mr-2" />
              {calculating ? 'Calculating & Saving...' : `Calculate & Save All (${usersWithWorkingHours.length})`}
            </Button>

            <Button
              onClick={handleConfirmAll}
              disabled={confirmingAll || calculating || usersReadyToConfirm.length === 0}
              className="flex-1 h-11 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 font-semibold shadow-sm"
              size="lg"
            >
              <CheckCheck className="h-4 w-4 mr-2" />
              {confirmingAll ? 'Confirming All...' : `Confirm All Ready (${usersReadyToConfirm.length})`}
            </Button>
          </div>
        )}

        {/* Confirm Salary Dialog */}
        <Dialog open={confirmDialogOpen} onOpenChange={setConfirmDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle className="h-5 w-5 text-emerald-500" />
                Confirm Salary
              </DialogTitle>
              <DialogDescription>
                Review and confirm the salary for {selectedUserForConfirm?.name}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="grid grid-cols-2 gap-4 p-4 bg-muted/40 border border-border/60 rounded-xl">
                <div>
                  <p className="text-xs text-muted-foreground">Working Hours (payable)</p>
                  <p className="font-semibold tabular-nums">
                    {(selectedUserForConfirm?.workingHours ?? selectedUserForConfirm?.cumulativeHours ?? 0).toFixed(2)} hrs
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Holiday Hours</p>
                  <p className="font-semibold tabular-nums">{holidayHours} hrs</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Actual Working Hours</p>
                  <p className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {(
                      selectedUserForConfirm?.actualHours ??
                      selectedUserForConfirm?.workingHours ??
                      selectedUserForConfirm?.cumulativeHours ??
                      0
                    ).toFixed(2)}{' '}
                    hrs
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Gross Worked Hours</p>
                  <p className="font-semibold tabular-nums">
                    {(selectedUserForConfirm?.grossWorkingHours ?? selectedUserForConfirm?.cumulativeHours ?? 0).toFixed(2)} hrs
                    {(selectedUserForConfirm?.idleDeductionHours || 0) > 0 && (
                      <span className="ml-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        −{selectedUserForConfirm.idleDeductionHours.toFixed(2)}h idle
                      </span>
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Total Hours</p>
                  <p className="font-semibold tabular-nums">
                    {selectedUserForConfirm?.totalCumulativeHours?.toFixed(2) || 0} hrs
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Rate (₹/hr)</p>
                  <p className="font-semibold tabular-nums">₹{selectedUserForConfirm?.perHourRate || 0}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    Regular Hrs
                    <span className="block text-[10px] text-muted-foreground/80">incl. {holidayHours} holiday</span>
                  </p>
                  <p className="font-semibold tabular-nums">
                    {(selectedUserForConfirm?.regularHours ?? 0).toFixed(2)} hrs
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">OT Hrs (1.5×)</p>
                  <p
                    className={`font-semibold tabular-nums ${
                      (selectedUserForConfirm?.overtimeHours || 0) > 0 ? 'text-amber-600 dark:text-amber-400' : ''
                    }`}
                  >
                    {(selectedUserForConfirm?.overtimeHours ?? 0).toFixed(2)} hrs
                  </p>
                </div>
              </div>

              <div className="p-4 bg-emerald-500/10 border border-emerald-500/25 rounded-xl">
                <p className="text-xs text-muted-foreground">Calculated Salary</p>
                <p className="text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  ₹{selectedUserForConfirm?.calculatedSalary?.toLocaleString('en-IN', { minimumFractionDigits: 2 }) || '0.00'}
                </p>
                <p className="text-xs text-muted-foreground mt-1 tabular-nums">
                  ₹{(selectedUserForConfirm?.regularEarnings || 0).toFixed(2)} regular + ₹
                  {(selectedUserForConfirm?.overtimeEarnings || 0).toFixed(2)} OT
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmSalary">Confirm Salary (Adjust if needed)</Label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-muted-foreground font-medium">₹</span>
                  <Input
                    id="confirmSalary"
                    type="number"
                    step="0.01"
                    min="0"
                    value={confirmSalaryValue}
                    onChange={(e) => setConfirmSalaryValue(e.target.value)}
                    className="pl-8 text-lg font-semibold tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmNotes">Notes (Optional)</Label>
                <Textarea
                  id="confirmNotes"
                  placeholder="Add any notes about this salary confirmation..."
                  value={confirmNotes}
                  onChange={(e) => setConfirmNotes(e.target.value)}
                  rows={2}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleConfirmSalary}
                disabled={confirming || !confirmSalaryValue}
                className="bg-emerald-500 text-zinc-950 hover:bg-emerald-400 font-semibold"
              >
                <CheckCircle className="h-4 w-4 mr-2" />
                {confirming ? 'Confirming...' : 'Confirm Salary'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
};

export default SalaryCalculation;
