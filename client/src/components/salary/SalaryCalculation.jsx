import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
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
import { Calculator, CalendarIcon, X, Users, CheckCircle, CheckCheck, ChevronDown, ChevronRight, ListOrdered } from 'lucide-react';
import { format } from 'date-fns';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/auth-context';
import { isFloorManagerOrAbove } from '@/lib/roles';
import { compareBySurname, sortBySurname } from '@/utils/nameSorting';
import { priceEmployeeRange } from '@/lib/salaryMath';
import { getCachedSalaryHours, setCachedSalaryHours, clearSalaryHoursCache } from '@/lib/salaryHoursCache';

const toNumber = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const getDefaultLastMonthRange = () => {
  const today = new Date();
  return {
    start: new Date(today.getFullYear(), today.getMonth() - 1, 1),
    end: new Date(today.getFullYear(), today.getMonth(), 0),
  };
};

const SalaryCalculation = ({ selectedUserId, onConfirmSalary, persistedState, onStateChange }) => {
  const { user } = useAuth();
  // Salary endpoints allow Floor Manager and above, including legacy
  // lowercase "admin" accounts. Normalizing avoids an empty page for them.
  const isAdmin = isFloorManagerOrAbove(user);
  
  // Use persisted state if available, otherwise default to last month (matching
  // HoursManagement) so switching to Calculation displays cached data immediately.
  const defaultRange = useMemo(() => getDefaultLastMonthRange(), []);
  const [startDate, setStartDate] = useState(persistedState?.startDate || defaultRange.start);
  const [endDate, setEndDate] = useState(persistedState?.endDate || defaultRange.end);
  const [holidays, setHolidays] = useState(persistedState?.holidays || []);
  const [usersData, setUsersData] = useState(() => {
    if (persistedState?.usersData?.length) return persistedState.usersData;
    const initStart = persistedState?.startDate || defaultRange.start;
    const initEnd = persistedState?.endDate || defaultRange.end;
    const cached = getCachedSalaryHours(format(initStart, 'yyyy-MM-dd'), format(initEnd, 'yyyy-MM-dd'), selectedUserId);
    return cached || [];
  });
  const [userRates, setUserRates] = useState(persistedState?.userRates || {}); // userId -> perHourRate
  const [holidayHours, setHolidayHours] = useState((persistedState?.holidays?.length || 0) * 8);
  const [statusTab, setStatusTab] = useState('active');
  const [expandedUserId, setExpandedUserId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [selectedUserForConfirm, setSelectedUserForConfirm] = useState(null);
  const [confirmSalaryValue, setConfirmSalaryValue] = useState('');
  const [confirmNotes, setConfirmNotes] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [idlePending, setIdlePending] = useState(false);
  const requestSeqRef = useRef(0);
  const idlePollTimerRef = useRef(null);
  const { toast } = useToast();

  // Persist state changes to parent component
  const persistState = useCallback(() => {
    if (onStateChange) {
      onStateChange({
        startDate,
        endDate,
        holidays,
        userRates,
        usersData
      });
    }
  }, [startDate, endDate, holidays, userRates, usersData, onStateChange]);

  // Save state whenever it changes
  useEffect(() => {
    persistState();
  }, [startDate, endDate, holidays, userRates, persistState]);

  // Fetch users with their hours when date range or selected employee changes
  useEffect(() => {
    if (idlePollTimerRef.current) {
      clearTimeout(idlePollTimerRef.current);
      idlePollTimerRef.current = null;
    }
    if (startDate && endDate && isAdmin) {
      fetchAllUsersHours(false);
    }
    return () => {
      if (idlePollTimerRef.current) {
        clearTimeout(idlePollTimerRef.current);
        idlePollTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate, selectedUserId, isAdmin]);

  // Calculate holiday hours when holidays change
  useEffect(() => {
    setHolidayHours(holidays.length * 8);
  }, [holidays]);

  // Preview each employee's salary as the admin types a rate. Derived from
  // the CURRENT hours, rate and holidays on every render instead of being
  // written back into usersData, so the figure can only ever be a function
  // of the hours and rate shown beside it — it can never go stale when new
  // hours arrive or a rate is edited (the cause of rows showing a salary
  // that matched neither the hours nor the rate in that row).
  // Uses the same 8h regular / 1.5x overtime split the server applies on
  // save, so the number in the table matches the number that gets confirmed.
  const pricedUsers = useMemo(
    () => usersData.map(userData => {
      const perHourRate = toNumber(userRates[userData.userId]);
      const priced = priceEmployeeRange(userData, holidayHours, perHourRate);

      return {
        ...userData,
        perHourRate,
        totalCumulativeHours: priced.totalCumulativeHours,
        regularHours: priced.regularHours,
        overtimeHours: priced.overtimeHours,
        regularEarnings: priced.regularEarnings,
        overtimeEarnings: priced.overtimeEarnings,
        calculatedSalary: priced.totalEarnings
      };
    }),
    [usersData, userRates, holidayHours]
  );

  // Employees with worked hours — only these take part in bulk calculate/confirm.
  const usersWithWorkingHours = useMemo(
    () => pricedUsers.filter(u => toNumber(u.cumulativeHours) > 0),
    [pricedUsers]
  );
  // Page-wide employee selection: the table and its status counts follow the
  // chosen employee. Bulk calculate/confirm still operates on the FULL list,
  // so a filter can never make anyone silently skip a save.
  const employeeScopedData = useMemo(
    () => (selectedUserId
      ? pricedUsers.filter(u => String(u.userId) === String(selectedUserId))
      : pricedUsers),
    [pricedUsers, selectedUserId]
  );
  // The table itself lists EVERY employee (0 hours and already-confirmed ones
  // included) so nobody silently disappears from the page.
  const activeUsersCount = employeeScopedData.filter(u => u.stillExist === undefined || u.stillExist === 1).length;
  const exitedUsersCount = employeeScopedData.filter(u => u.stillExist === 0).length;
  const filteredUsersData = useMemo(() => {
    const filtered = employeeScopedData.filter(u => {
      if (statusTab === 'active') return u.stillExist === undefined || u.stillExist === 1;
      if (statusTab === 'exited') return u.stillExist === 0;
      return true;
    });
    return sortBySurname(filtered);
  }, [employeeScopedData, statusTab]);

  const fetchAllUsersHours = async (forceRefresh = false, pollAttempt = 0) => {
    if (!startDate || !endDate) return;

    if (idlePollTimerRef.current) {
      clearTimeout(idlePollTimerRef.current);
      idlePollTimerRef.current = null;
    }

    const fromStr = format(startDate, 'yyyy-MM-dd');
    const toStr = format(endDate, 'yyyy-MM-dd');

    const applyUsers = (users) => {
      setUsersData(users);
      setUserRates((prev) => {
        const next = { ...prev };
        users.forEach((u) => {
          if (next[u.userId] === undefined) next[u.userId] = '';
        });
        return next;
      });
    };

    if (!forceRefresh && pollAttempt === 0) {
      const cachedUsers = getCachedSalaryHours(fromStr, toStr, selectedUserId);
      if (cachedUsers) {
        applyUsers(cachedUsers);
        setIdlePending(false);
        setLoading(false);
        return;
      }
    }

    const reqId = ++requestSeqRef.current;
    // Background idle polls never hide visible rows behind a spinner.
    if (pollAttempt === 0) setLoading(true);
    try {
      const response = await api.get('/new-salary/hours/all', {
        params: {
          fromDate: fromStr,
          toDate: toStr,
          ...(selectedUserId ? { userId: selectedUserId } : {}),
          ...(forceRefresh ? { refresh: '1' } : {})
        }
      });
      if (reqId !== requestSeqRef.current) return;

      if (response.success) {
        const users = sortBySurname(response.data.users || []);
        const pending = response.data?.idlePending === true;
        setIdlePending(pending);
        if (!pending) {
          setCachedSalaryHours(fromStr, toStr, selectedUserId, users);
        } else if (pollAttempt < 4) {
          idlePollTimerRef.current = setTimeout(() => {
            if (reqId === requestSeqRef.current) {
              fetchAllUsersHours(false, pollAttempt + 1);
            }
          }, 4000);
        }
        applyUsers(users);
      }
    } catch (error) {
      if (reqId !== requestSeqRef.current) return;
      if (pollAttempt === 0) {
        console.error('Error fetching users hours:', error);
        toast({
          title: 'Error',
          description: error.response?.data?.error || error.message || 'Failed to fetch users hours',
          variant: 'destructive'
        });
      }
    } finally {
      if (reqId === requestSeqRef.current && pollAttempt === 0) {
        setLoading(false);
      }
    }
  };

  const handleAddHoliday = (date) => {
    if (!date) return;
    
    const dateStr = format(date, 'yyyy-MM-dd');
    if (!holidays.includes(dateStr)) {
      setHolidays([...holidays, dateStr]);
    }
  };

  const handleRemoveHoliday = (dateStr) => {
    setHolidays(holidays.filter(h => h !== dateStr));
  };

  const handleRateChange = (userId, value) => {
    setUserRates(prev => ({
      ...prev,
      [userId]: value
    }));
  };

  const handleCalculateAllSalaries = async () => {
    if (!startDate || !endDate) {
      toast({
        title: 'Validation Error',
        description: 'Please select date range',
        variant: 'destructive'
      });
      return;
    }

    // Validate that all users with hours have rates
    const usersWithHours = usersWithWorkingHours;
    const usersWithoutRates = usersWithHours.filter(u => !userRates[u.userId] || parseFloat(userRates[u.userId]) <= 0);

    if (usersWithoutRates.length > 0) {
      toast({
        title: 'Validation Error',
        description: `Please enter per hour rate for: ${usersWithoutRates.map(u => u.name).join(', ')}`,
        variant: 'destructive'
      });
      return;
    }

    setCalculating(true);
    try {
      // Only send what the server needs — it computes hours and pay itself
      // using the same rules as the table above.
      const calculations = usersWithHours.map(userData => ({
        userId: userData.userId,
        startDate: format(startDate, 'yyyy-MM-dd'),
        endDate: format(endDate, 'yyyy-MM-dd'),
        holidays: holidays,
        perHourRate: parseFloat(userRates[userData.userId])
      }));

      // Save all calculations
      const savePromises = calculations.map(calc => 
        api.post('/new-salary/calculate', calc)
      );

      await Promise.all(savePromises);

      toast({
        title: 'Success',
        description: `Salary calculated and saved for ${calculations.length} employees`,
      });
      
      // Refresh data immediately with bypassed cache
      clearSalaryHoursCache();
      fetchAllUsersHours(true);
    } catch (error) {
      console.error('Error calculating salaries:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to calculate salaries',
        variant: 'destructive'
      });
    } finally {
      setCalculating(false);
    }
  };

  // Open confirm dialog for a specific user
  const handleOpenConfirmDialog = (userData) => {
    if (!userData.calculatedSalary || userData.calculatedSalary <= 0) {
      toast({
        title: 'Cannot Confirm',
        description: 'Please enter rate and calculate salary first',
        variant: 'destructive'
      });
      return;
    }

    // First save the calculation, then open confirm dialog
    handleSaveAndConfirm(userData);
  };

  // Save calculation and then confirm
  const handleSaveAndConfirm = async (userData) => {
    if (!startDate || !endDate) {
      toast({
        title: 'Validation Error',
        description: 'Please select date range',
        variant: 'destructive'
      });
      return;
    }

    const perHourRate = parseFloat(userRates[userData.userId]);
    if (!perHourRate || perHourRate <= 0) {
      toast({
        title: 'Validation Error',
        description: 'Please enter a valid per hour rate',
        variant: 'destructive'
      });
      return;
    }

    setCalculating(true);
    try {
      // The server is the single source of truth for hours and pay: it applies
      // the same 8h regular / 1.5x overtime split as the rest of the workflow
      // and reads the same attendance records shown in the table above. Any
      // figure computed here would risk disagreeing with what gets saved.
      const calcResponse = await api.post('/new-salary/calculate', {
        userId: userData.userId,
        startDate: format(startDate, 'yyyy-MM-dd'),
        endDate: format(endDate, 'yyyy-MM-dd'),
        holidays: holidays,
        perHourRate: perHourRate
      });

      if (calcResponse.success) {
        const saved = calcResponse.data.salaryRecord;
        // Now open confirm dialog with the record ID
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
          overtimeRate: saved.overtimeRate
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
        variant: 'destructive'
      });
    } finally {
      setCalculating(false);
    }
  };

  // Confirm the salary
  const handleConfirmSalary = async () => {
    if (!selectedUserForConfirm || !selectedUserForConfirm.recordId) {
      toast({
        title: 'Error',
        description: 'No salary record to confirm',
        variant: 'destructive'
      });
      return;
    }

    setConfirming(true);
    try {
      const response = await api.put(`/new-salary/confirm/${selectedUserForConfirm.recordId}`, {
        confirmedSalary: parseFloat(confirmSalaryValue),
        confirmationNotes: confirmNotes
      });

      if (response.success) {
        toast({
          title: 'Salary Confirmed',
          description: `Salary confirmed for ${selectedUserForConfirm.name}`,
        });
        
        // Remove the confirmed user from the list
        const confirmedUserId = selectedUserForConfirm.userId;
        setUsersData(prevUsers => prevUsers.filter(u => u.userId !== confirmedUserId));
        
        // Also remove from userRates
        setUserRates(prevRates => {
          const newRates = { ...prevRates };
          delete newRates[confirmedUserId];
          return newRates;
        });
        
        setConfirmDialogOpen(false);
        setSelectedUserForConfirm(null);
        
        // Navigate to confirm tab
        if (onConfirmSalary) {
          onConfirmSalary();
        }
      }
    } catch (error) {
      console.error('Error confirming salary:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to confirm salary',
        variant: 'destructive'
      });
    } finally {
      setConfirming(false);
    }
  };

  // Confirm all users with rates entered
  const handleConfirmAll = async () => {
    if (!startDate || !endDate) {
      toast({
        title: 'Validation Error',
        description: 'Please select date range',
        variant: 'destructive'
      });
      return;
    }

    // Get users who have rates entered and have working hours
    const usersToConfirm = usersWithWorkingHours.filter(u => {
      const rate = toNumber(userRates[u.userId]);
      return rate > 0 && toNumber(u.cumulativeHours) > 0;
    });

    if (usersToConfirm.length === 0) {
      toast({
        title: 'No Users to Confirm',
        description: 'Please enter rates for users first',
        variant: 'destructive'
      });
      return;
    }

    setConfirmingAll(true);
    let confirmedCount = 0;
    const confirmedUserIds = [];

    try {
      const startStr = format(startDate, 'yyyy-MM-dd');
      const endStr = format(endDate, 'yyyy-MM-dd');
      const BATCH_SIZE = 4;

      for (let i = 0; i < usersToConfirm.length; i += BATCH_SIZE) {
        const batch = usersToConfirm.slice(i, i + BATCH_SIZE);
        const results = await Promise.all(
          batch.map(async (userData) => {
            const perHourRate = toNumber(userRates[userData.userId]);
            const calcResponse = await api.post('/new-salary/calculate', {
              userId: userData.userId,
              startDate: startStr,
              endDate: endStr,
              holidays,
              perHourRate
            });

            if (calcResponse.success) {
              const saved = calcResponse.data.salaryRecord;
              const confirmResponse = await api.put(`/new-salary/confirm/${saved._id}`, {
                confirmedSalary: saved.calculatedSalary,
                confirmationNotes: 'Bulk confirmed'
              });
              if (confirmResponse.success) return userData.userId;
            }
            return null;
          })
        );
        results.forEach((id) => {
          if (id) {
            confirmedCount++;
            confirmedUserIds.push(id);
          }
        });
      }

      if (confirmedCount > 0) {
        toast({
          title: 'Success',
          description: `Successfully confirmed salary for ${confirmedCount} employee(s)`,
        });

        // Remove confirmed users from the list
        setUsersData(prevUsers => prevUsers.filter(u => !confirmedUserIds.includes(u.userId)));
        
        // Also remove from userRates
        setUserRates(prevRates => {
          const newRates = { ...prevRates };
          confirmedUserIds.forEach(id => delete newRates[id]);
          return newRates;
        });

        // Navigate to confirm tab
        if (onConfirmSalary) {
          onConfirmSalary();
        }
      }
    } catch (error) {
      console.error('Error confirming salaries:', error);
      toast({
        title: 'Error',
        description: error.response?.data?.error || 'Failed to confirm some salaries',
        variant: 'destructive'
      });
    } finally {
      setConfirmingAll(false);
    }
  };

  // Get count of users ready to confirm (have rate entered)
  const usersReadyToConfirm = usersWithWorkingHours.filter(u => {
    const rate = toNumber(userRates[u.userId]);
    return rate > 0 && toNumber(u.cumulativeHours) > 0;
  });

  return (
    <Card className="neo-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Calculator className="h-5 w-5 text-primary" />
          Salary Calculation
        </CardTitle>
        <CardDescription>
          Calculate salary based on working hours, holidays, and hourly rate
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Date Range Selection */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="startDate">Start Date *</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  id="startDate"
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    !startDate && "text-muted-foreground"
                  )}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {startDate ? format(startDate, "PPP") : "Pick a date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0">
                <Calendar
                  mode="single"
                  selected={startDate}
                  onSelect={setStartDate}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>
          <div className="space-y-2">
            <Label htmlFor="endDate">End Date *</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  id="endDate"
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    !endDate && "text-muted-foreground"
                  )}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {endDate ? format(endDate, "PPP") : "Pick a date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0">
                <Calendar
                  mode="single"
                  selected={endDate}
                  onSelect={setEndDate}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* Holiday Selection */}
        <div className="space-y-2">
          <Label>Holidays (Each = 8 hours)</Label>
          <div className="flex gap-2 flex-wrap">
            {holidays.map((holiday, index) => (
              <Badge key={index} variant="secondary" className="px-3 py-1">
                {format(new Date(holiday), 'dd MMM yyyy')}
                <button
                  onClick={() => handleRemoveHoliday(holiday)}
                  className="ml-2 hover:text-destructive"
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))}
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  <CalendarIcon className="h-4 w-4 mr-2" />
                  Add Holiday
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0">
                <Calendar
                  mode="single"
                  onSelect={handleAddHoliday}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>
          <p className="text-xs text-muted-foreground">
            Selected holidays: {holidays.length} ({holidays.length * 8} hours)
          </p>
        </div>

        {/* Holiday Hours Summary */}
        <Card className="bg-muted/50">
          <CardContent className="pt-6">
            <div className="flex justify-between items-center">
              <span className="text-sm text-muted-foreground">Holiday Hours (All Users):</span>
              <span className="font-semibold">{holidayHours} hrs</span>
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              Selected holidays: {holidays.length} (Each = 8 hours)
            </p>
          </CardContent>
        </Card>

        {/* Users Table with Per Hour Rate */}
        {loading ? (
          <div className="text-center py-8 text-muted-foreground">
            Loading users data...
          </div>
        ) : usersData.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <Users className="h-12 w-12 mx-auto mb-4 opacity-50" />
            <p>No users found for the selected date range</p>
          </div>
        ) : (
          <Card>
            <CardHeader className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <CardTitle className="text-lg">Employees Salary Calculation</CardTitle>
                <CardDescription>
                  Enter per hour rate for each employee to calculate their salary. Ordered alphabetically by surname (last name).
                  {idlePending && (
                    <span className="ml-2 text-amber-600 dark:text-amber-400">
                      (syncing idle deductions…)
                    </span>
                  )}
                </CardDescription>
              </div>
              <Tabs value={statusTab} onValueChange={setStatusTab}>
                <TabsList className="p-1 border border-border/40 text-xs">
                  <TabsTrigger
                    value="active"
                    className="px-2 py-1 text-xs data-[state=active]:bg-emerald-600 data-[state=active]:text-white dark:data-[state=active]:bg-emerald-500 dark:data-[state=active]:text-zinc-950 font-semibold transition-colors"
                  >
                    Active ({activeUsersCount})
                  </TabsTrigger>
                  <TabsTrigger
                    value="exited"
                    className="px-2 py-1 text-xs data-[state=active]:bg-red-600 data-[state=active]:text-white dark:data-[state=active]:bg-red-500 dark:data-[state=active]:text-zinc-950 font-semibold transition-colors"
                  >
                    Exited ({exitedUsersCount})
                  </TabsTrigger>
                  <TabsTrigger
                    value="all"
                    className="px-2 py-1 text-xs data-[state=active]:bg-blue-600 data-[state=active]:text-white dark:data-[state=active]:bg-blue-500 dark:data-[state=active]:text-zinc-950 font-semibold transition-colors"
                  >
                    All ({employeeScopedData.length})
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="min-w-[280px]">
                            <div className="flex items-center gap-1.5">
                              <span>Employee Name & Per Hour Rate</span>
                              <Badge variant="outline" className="text-[10px] font-normal py-0 px-1.5 text-muted-foreground border-muted-foreground/30">
                                Surname A-Z
                              </Badge>
                            </div>
                          </TableHead>
                          <TableHead className="min-w-[150px]">Department</TableHead>
                          <TableHead className="text-right min-w-[120px]">Working Hours</TableHead>
                          <TableHead className="text-right min-w-[150px]">
                            Actual Working Hours
                            <span className="block text-[10px] font-normal normal-case tracking-normal text-muted-foreground">
                              1h idle free · beyond that deducted
                            </span>
                          </TableHead>
                          <TableHead className="text-right min-w-[120px]">Holiday Hours</TableHead>
                          <TableHead className="text-right min-w-[120px]">Total Hours</TableHead>
                          <TableHead className="text-right min-w-[150px]">Calculated Salary</TableHead>
                          <TableHead className="text-center min-w-[130px]">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredUsersData.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={8} className="text-center py-6 text-muted-foreground">
                              No employees found matching this status tab.
                            </TableCell>
                          </TableRow>
                        ) : (
                          filteredUsersData.map((userData) => {
                            // Payable hours after the daily 1-hour idle grace.
                            // Every figure in this row — Actual, Total and the
                            // salary — is derived from the SAME payable base,
                            // so the columns can never disagree with each other.
                            const actualHours = Number.isFinite(Number(userData.actualHours))
                              ? Number(userData.actualHours)
                              : toNumber(userData.cumulativeHours);
                            // The priced total follows the payable hours the
                            // server will save (payable + holidays); fall back
                            // to payable + holidays for payloads without it —
                            // never gross + holidays, which would show more
                            // hours than the salary was priced on.
                            const totalHours = Number.isFinite(Number(userData.totalCumulativeHours))
                              ? Number(userData.totalCumulativeHours)
                              : actualHours + holidayHours;
                            const salary = toNumber(userData.calculatedSalary);
                            const days = Array.isArray(userData.days) ? userData.days : [];
                            const isExpanded = expandedUserId === userData.userId;

                            return (
                              <React.Fragment key={userData.userId}>
                              <TableRow>
                                <TableCell className="align-middle">
                                  <div className="flex items-center gap-3">
                                    <button
                                      type="button"
                                      onClick={() => setExpandedUserId(isExpanded ? null : userData.userId)}
                                      className="inline-flex items-center justify-center h-6 w-6 shrink-0 rounded border border-border/60 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                                      title={isExpanded ? 'Hide day-wise breakdown' : 'Show day-wise breakdown'}
                                      aria-label={isExpanded ? 'Hide day-wise breakdown' : 'Show day-wise breakdown'}
                                    >
                                      {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                    </button>
                                    <div className="flex items-center gap-2 min-w-[140px]">
                                      <span className="font-medium">{userData.name}</span>
                                      {userData.stillExist === 0 && (
                                        <Badge variant="outline" className="text-[10px] px-1 py-0 bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-400">
                                          Exited
                                        </Badge>
                                      )}
                                      {userData.confirmedForRange && (
                                        <Badge variant="outline" className="text-[10px] px-1 py-0 bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400">
                                          Confirmed
                                        </Badge>
                                      )}
                                    </div>
                                    <div className="relative flex-1 max-w-[140px]">
                                      <span className="absolute left-2 top-2.5 text-muted-foreground font-medium">₹</span>
                                      <Input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        placeholder="Rate"
                                        value={userRates[userData.userId] || ''}
                                        onChange={(e) => handleRateChange(userData.userId, e.target.value)}
                                        className="pl-7 h-9"
                                      />
                                    </div>
                                  </div>
                                </TableCell>
                                <TableCell className="text-muted-foreground align-middle">
                                  {userData.department || '-'}
                                </TableCell>
                                <TableCell className="text-right align-middle">
                                  <div>{toNumber(userData.cumulativeHours).toFixed(2)} hrs</div>
                                  {toNumber(userData.overtimeHours) > 0 && (
                                    <div className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                                      incl. {toNumber(userData.overtimeHours).toFixed(2)} OT
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell className="text-right align-middle">
                                  <div className="font-semibold text-teal-600 dark:text-teal-400">
                                    {actualHours.toFixed(2)} hrs
                                  </div>
                                  {toNumber(userData.idleDeductionHours) > 0 && (
                                    <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                                      −{toNumber(userData.idleDeductionHours).toFixed(2)}h after 1h idle free
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell className="text-right align-middle">
                                  {holidayHours} hrs
                                </TableCell>
                                <TableCell className="text-right font-semibold align-middle">
                                  {totalHours.toFixed(2)} hrs
                                </TableCell>
                                <TableCell className="text-right align-middle">
                                  {salary > 0 ? (
                                    <span className="font-bold text-primary">
                                      ₹{salary.toFixed(2)}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground text-sm">-</span>
                                  )}
                                </TableCell>
                                <TableCell className="text-center align-middle">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleOpenConfirmDialog(userData)}
                                    disabled={!salary || salary <= 0 || calculating}
                                    className="bg-green-500/10 hover:bg-green-500/20 text-green-600 border-green-500/30"
                                  >
                                    <CheckCircle className="h-4 w-4 mr-1" />
                                    Confirm
                                  </Button>
                                </TableCell>
                              </TableRow>
                              {isExpanded && (
                                <TableRow>
                                  <TableCell colSpan={8} className="bg-muted/30 px-6 py-4">
                                    <div className="flex items-center gap-2 mb-2">
                                      <ListOrdered className="h-4 w-4 text-muted-foreground" />
                                      <span className="text-sm font-semibold">
                                        Day-wise breakdown — {userData.name}
                                      </span>
                                      <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">
                                        {(userData.totalDays || days.length)} working day{(userData.totalDays || days.length) === 1 ? '' : 's'}
                                      </Badge>
                                    </div>
                                    {days.length === 0 ? (
                                      <p className="text-sm text-muted-foreground">
                                        No recorded work days in this range. Hours come from the monitoring system.
                                      </p>
                                    ) : (
                                      <div className="rounded-md border border-border/60 overflow-hidden">
                                        <div className="grid grid-cols-7 gap-2 px-3 py-2 bg-muted/60 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                          <span>Date</span>
                                          <span className="text-right">Hours</span>
                                          <span className="text-right">Actual</span>
                                          <span className="text-right">Regular</span>
                                          <span className="text-right">OT</span>
                                          <span className="text-right">Cumulative</span>
                                          <span className="text-right">Idle / Active</span>
                                        </div>
                                        {days.map((day) => {
                                          const idleH = toNumber(day.idleMinutes) / 60;
                                          const activeH = toNumber(day.activeMinutes) / 60;
                                          const dayActual = Number.isFinite(Number(day.actualHours)) ? Number(day.actualHours) : toNumber(day.hours);
                                          const dayHours = toNumber(day.hours);
                                          const dayIdleDeduction = toNumber(day.idleDeductionHours);
                                          const dayRegular = toNumber(day.regularHours);
                                          const dayOvertime = toNumber(day.overtimeHours);
                                          const dayCumulative = toNumber(day.cumulativeHours);
                                          return (
                                            <div
                                              key={day.date}
                                              className="grid grid-cols-7 gap-2 px-3 py-1.5 text-sm border-t border-border/40 odd:bg-background even:bg-muted/20"
                                            >
                                              <span>{day.date}</span>
                                              <span className="text-right font-medium">{dayHours.toFixed(2)}</span>
                                              <span
                                                className="text-right font-semibold text-teal-600 dark:text-teal-400"
                                                title={dayIdleDeduction > 0
                                                  ? `${toNumber(day.countedIdleMinutes)} idle min beyond the 1h free grace → −${dayIdleDeduction}h`
                                                  : 'After the daily 1-hour idle concession'}
                                              >
                                                {dayActual.toFixed(2)}
                                                {dayIdleDeduction > 0 && (
                                                  <span className="ml-1 text-[10px] font-normal text-rose-600 dark:text-rose-400">
                                                    −{dayIdleDeduction.toFixed(2)}
                                                  </span>
                                                )}
                                              </span>
                                              <span className="text-right">{dayRegular.toFixed(2)}</span>
                                              <span className={`text-right ${dayOvertime > 0 ? 'text-amber-600 dark:text-amber-400 font-semibold' : 'text-muted-foreground'}`}>
                                                {dayOvertime > 0 ? `+${dayOvertime.toFixed(2)}` : '0.00'}
                                              </span>
                                              <span className="text-right text-muted-foreground">{dayCumulative.toFixed(2)}</span>
                                              <span className="text-right text-muted-foreground">
                                                {idleH.toFixed(1)}h / {activeH.toFixed(1)}h
                                              </span>
                                            </div>
                                          );
                                        })}
                                        <div className="grid grid-cols-7 gap-2 px-3 py-2 bg-muted/60 text-sm font-semibold border-t border-border/60">
                                          <span>Total</span>
                                          <span className="text-right">{toNumber(userData.cumulativeHours).toFixed(2)}</span>
                                          <span className="text-right text-teal-600 dark:text-teal-400">{actualHours.toFixed(2)}</span>
                                          <span className="text-right">
                                            {toNumber(userData.regularHours).toFixed(2)}
                                            {holidayHours > 0 && (
                                              <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                                                incl. {holidayHours} holiday
                                              </span>
                                            )}
                                          </span>
                                          <span className="text-right text-amber-600 dark:text-amber-400">{toNumber(userData.overtimeHours).toFixed(2)}</span>
                                          <span className="text-right text-muted-foreground font-normal">—</span>
                                          <span className="text-right text-muted-foreground font-normal">
                                            {((days.reduce((s, d) => s + (Number(d.countedIdleMinutes) || Number(d.idleMinutes) || 0), 0)) / 60).toFixed(1)}h idle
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
                </CardContent>
              </Card>
            )}

        {/* Action Buttons */}
        {usersWithWorkingHours.length > 0 && (
          <div className="flex flex-col sm:flex-row gap-3">
            <Button
              onClick={handleCalculateAllSalaries}
              disabled={calculating || confirmingAll || !startDate || !endDate || usersWithWorkingHours.length === 0}
              className="flex-1"
              size="lg"
            >
              <Calculator className="h-4 w-4 mr-2" />
              {calculating ? 'Calculating & Saving...' : `Calculate & Save All (${usersWithWorkingHours.length})`}
            </Button>
            
            {/* Confirm All Button */}
            <Button
              onClick={handleConfirmAll}
              disabled={confirmingAll || calculating || usersReadyToConfirm.length === 0}
              className="flex-1 bg-green-600 hover:bg-green-700"
              size="lg"
            >
              <CheckCheck className="h-4 w-4 mr-2" />
              {confirmingAll ? 'Confirming All...' : `Confirm All (${usersReadyToConfirm.length})`}
            </Button>
          </div>
        )}

        {/* Confirm Salary Dialog */}
        <Dialog open={confirmDialogOpen} onOpenChange={setConfirmDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle className="h-5 w-5 text-green-500" />
                Confirm Salary
              </DialogTitle>
              <DialogDescription>
                Review and confirm the salary for {selectedUserForConfirm?.name}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              {/* Summary Info */}
              <div className="grid grid-cols-2 gap-4 p-4 bg-muted/50 rounded-lg">
                <div>
                  <p className="text-sm text-muted-foreground">Working Hours (payable)</p>
                  <p className="font-semibold">
                    {toNumber(selectedUserForConfirm?.workingHours ?? selectedUserForConfirm?.cumulativeHours).toFixed(2)} hrs
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Holiday Hours</p>
                  <p className="font-semibold">{holidayHours} hrs</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Actual Working Hours</p>
                  <p className="font-semibold text-teal-600 dark:text-teal-400">
                    {toNumber(selectedUserForConfirm?.actualHours
                      ?? selectedUserForConfirm?.workingHours
                      ?? selectedUserForConfirm?.cumulativeHours).toFixed(2)} hrs
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Gross Worked Hours</p>
                  <p className="font-semibold">
                    {toNumber(selectedUserForConfirm?.grossWorkingHours
                      ?? selectedUserForConfirm?.cumulativeHours).toFixed(2)} hrs
                    {toNumber(selectedUserForConfirm?.idleDeductionHours) > 0 && (
                      <span className="ml-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        −{toNumber(selectedUserForConfirm.idleDeductionHours).toFixed(2)}h idle (1h free)
                      </span>
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Total Hours</p>
                  <p className="font-semibold">{toNumber(selectedUserForConfirm?.totalCumulativeHours).toFixed(2)} hrs</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Rate (₹/hr)</p>
                  <p className="font-semibold">₹{toNumber(selectedUserForConfirm?.perHourRate)}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">
                    Regular Hrs
                    <span className="block text-[11px] normal-case text-muted-foreground/80">
                      incl. {holidayHours} holiday
                    </span>
                  </p>
                  <p className="font-semibold">
                    {toNumber(selectedUserForConfirm?.regularHours).toFixed(2)} hrs
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">OT Hrs (1.5×)</p>
                  <p className={`font-semibold ${toNumber(selectedUserForConfirm?.overtimeHours) > 0 ? 'text-amber-600 dark:text-amber-400' : ''}`}>
                    {toNumber(selectedUserForConfirm?.overtimeHours).toFixed(2)} hrs
                  </p>
                </div>
              </div>

              {/* Calculated Salary */}
              <div className="p-4 bg-blue-500/10 border border-blue-500/20 rounded-lg">
                <p className="text-sm text-muted-foreground">Calculated Salary</p>
                <p className="text-2xl font-bold text-blue-600">
                  ₹{toNumber(selectedUserForConfirm?.calculatedSalary).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  ₹{toNumber(selectedUserForConfirm?.regularEarnings).toFixed(2)} regular + ₹
                  {toNumber(selectedUserForConfirm?.overtimeEarnings).toFixed(2)} OT
                </p>
              </div>

              {/* Confirm Salary Input */}
              <div className="space-y-2">
                <Label htmlFor="confirmSalary">Confirm Salary (You can adjust if needed)</Label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-muted-foreground font-medium">₹</span>
                  <Input
                    id="confirmSalary"
                    type="number"
                    step="0.01"
                    min="0"
                    value={confirmSalaryValue}
                    onChange={(e) => setConfirmSalaryValue(e.target.value)}
                    className="pl-8 text-lg font-semibold"
                  />
                </div>
              </div>

              {/* Notes */}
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
                className="bg-green-600 hover:bg-green-700"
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

