import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Clock, Calendar } from 'lucide-react';
import { format } from 'date-fns';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/context/auth-context';
import { isFloorManagerOrAbove } from '@/lib/roles';
import { compareBySurname, sortBySurname } from '@/utils/nameSorting';
import { getCachedSalaryHours, setCachedSalaryHours } from '@/lib/salaryHoursCache';

const HoursManagement = ({ selectedUserId }) => {
  const { user } = useAuth();
  // The salary APIs require Floor Manager or above (see floorManagerOrAboveAuth
  // on the server), and legacy accounts may store the role as lowercase
  // "admin"; use the shared role helper instead of an exact 'Admin' match.
  const isAdmin = isFloorManagerOrAbove(user);
  
  const [allUsersHours, setAllUsersHours] = useState([]);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [statusTab, setStatusTab] = useState('active');
  const [loading, setLoading] = useState(false);
  const [idlePending, setIdlePending] = useState(false);
  const requestSeqRef = useRef(0);
  const idlePollTimerRef = useRef(null);
  const { toast } = useToast();

  // Set default date range (last month)
  useEffect(() => {
    const today = new Date();
    const lastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1); // First day of last month
    const lastDayOfLastMonth = new Date(today.getFullYear(), today.getMonth(), 0); // Last day of last month
    
    setFromDate(format(lastMonth, 'yyyy-MM-dd'));
    setToDate(format(lastDayOfLastMonth, 'yyyy-MM-dd'));
  }, []);

  // Check if dates are in the future
  useEffect(() => {
    if (fromDate && toDate) {
      const from = new Date(fromDate);
      const to = new Date(toDate);
      const today = new Date();
      
      if (from > today || to > today) {
        console.warn('⚠️ Warning: Selected dates are in the future. Make sure you meant to query future dates.');
      }
    }
  }, [fromDate, toDate]);

  // Fetch hours data when dates or selected employee change
  useEffect(() => {
    if (idlePollTimerRef.current) {
      clearTimeout(idlePollTimerRef.current);
      idlePollTimerRef.current = null;
    }
    if (fromDate && toDate && isAdmin) {
      fetchAllUsersHours(false);
    }
    return () => {
      if (idlePollTimerRef.current) {
        clearTimeout(idlePollTimerRef.current);
        idlePollTimerRef.current = null;
      }
    };
  }, [fromDate, toDate, selectedUserId, isAdmin]);

  const fetchAllUsersHours = async (forceRefresh = false, pollAttempt = 0) => {
    if (!fromDate || !toDate) return;

    if (idlePollTimerRef.current) {
      clearTimeout(idlePollTimerRef.current);
      idlePollTimerRef.current = null;
    }

    if (!forceRefresh && pollAttempt === 0) {
      const cachedUsers = getCachedSalaryHours(fromDate, toDate, selectedUserId);
      if (cachedUsers) {
        setAllUsersHours(cachedUsers);
        setIdlePending(false);
        setLoading(false);
        return;
      }
    }

    const reqId = ++requestSeqRef.current;
    // Background idle polls must never flash a loading spinner over visible rows.
    if (pollAttempt === 0) setLoading(true);
    try {
      const params = {
        fromDate,
        toDate,
        ...(selectedUserId ? { userId: selectedUserId } : {}),
        ...(forceRefresh ? { refresh: '1' } : {})
      };

      const response = await api.get('/new-salary/hours/all', { params });
      if (reqId !== requestSeqRef.current) return;

      if (response.success) {
        const users = response.data?.users || [];
        const pending = response.data?.idlePending === true;
        const sortedUsers = sortBySurname(users);
        setIdlePending(pending);
        if (!pending) {
          setCachedSalaryHours(fromDate, toDate, selectedUserId, sortedUsers);
        } else if (pollAttempt < 4) {
          idlePollTimerRef.current = setTimeout(() => {
            if (reqId === requestSeqRef.current) {
              fetchAllUsersHours(false, pollAttempt + 1);
            }
          }, 4000);
        }
        setAllUsersHours(sortedUsers);
        
        if (users.length === 0 && pollAttempt === 0) {
          toast({
            title: 'No Data Found',
            description: `No AIMS records found for ${fromDate} to ${toDate}.`,
            variant: 'default'
          });
        }
      } else {
        throw new Error(response.error || 'Failed to fetch users hours');
      }
    } catch (error) {
      if (reqId !== requestSeqRef.current) return;
      if (pollAttempt === 0) {
        console.error('Error fetching all users hours:', error);
        const errorMessage = error.response?.data?.error || error.message || 'Failed to fetch users hours data';
        toast({
          title: 'Error',
          description: errorMessage,
          variant: 'destructive'
        });
        setAllUsersHours([]);
      }
    } finally {
      if (reqId === requestSeqRef.current && pollAttempt === 0) {
        setLoading(false);
      }
    }
  };

  // Page-wide employee selection: scope every count, total and row to the
  // chosen employee. No selection ("All Employees") keeps everyone visible.
  const employeeScopedHours = useMemo(
    () => (selectedUserId
      ? allUsersHours.filter(u => String(u.userId) === String(selectedUserId))
      : allUsersHours),
    [allUsersHours, selectedUserId]
  );

  const activeCount = employeeScopedHours.filter(u => u.stillExist === undefined || u.stillExist === 1).length;
  const exitedCount = employeeScopedHours.filter(u => u.stillExist === 0).length;
  const filteredUsersHours = useMemo(() => {
    const filtered = employeeScopedHours.filter(u => {
      if (statusTab === 'active') return u.stillExist === undefined || u.stillExist === 1;
      if (statusTab === 'exited') return u.stillExist === 0;
      return true;
    });
    return sortBySurname(filtered);
  }, [employeeScopedHours, statusTab]);

  return (
    <Card className="neo-card">
      <CardHeader className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-primary" />
            Hours Management
          </CardTitle>
          <CardDescription>
            View date-wise working hours and cumulative total
          </CardDescription>
        </div>

        {/* High-Contrast Status Tabs */}
        <Tabs value={statusTab} onValueChange={setStatusTab}>
          <TabsList className="p-1 border border-border/40 text-xs">
            <TabsTrigger
              value="active"
              className="px-2 py-1 text-xs data-[state=active]:bg-emerald-600 data-[state=active]:text-white dark:data-[state=active]:bg-emerald-500 dark:data-[state=active]:text-zinc-950 font-semibold transition-colors"
            >
              Active ({activeCount})
            </TabsTrigger>
            <TabsTrigger
              value="exited"
              className="px-2 py-1 text-xs data-[state=active]:bg-red-600 data-[state=active]:text-white dark:data-[state=active]:bg-red-500 dark:data-[state=active]:text-zinc-950 font-semibold transition-colors"
            >
              Exited ({exitedCount})
            </TabsTrigger>
            <TabsTrigger
              value="all"
              className="px-2 py-1 text-xs data-[state=active]:bg-blue-600 data-[state=active]:text-white dark:data-[state=active]:bg-blue-500 dark:data-[state=active]:text-zinc-950 font-semibold transition-colors"
            >
              All ({employeeScopedHours.length})
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Date Range Filter */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-2">
            <Label htmlFor="fromDate">From Date</Label>
            <Input
              id="fromDate"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="toDate">To Date</Label>
            <Input
              id="toDate"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
          <div className="flex items-end">
            <Button 
              onClick={() => {
                if (isAdmin) {
                  fetchAllUsersHours(true);
                }
              }} 
              disabled={loading || !fromDate || !toDate || !isAdmin}
              className="w-full"
            >
              <Calendar className="h-4 w-4 mr-2" />
              Apply Filter
            </Button>
          </div>
        </div>

        {/* Summary Card */}
        <Card className="bg-primary/5 border-primary/20">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">
                  Total Cumulative Hours ({statusTab === 'active' ? 'Active Users' : statusTab === 'exited' ? 'Exited Users' : 'All Users'})
                </p>
                <p className="text-3xl font-bold text-foreground mt-1">
                  {filteredUsersHours.reduce((sum, u) => sum + (Number(u.cumulativeHours) || 0), 0).toFixed(2)} hrs
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Payable after 1h idle free/day:{' '}
                  <span className="font-semibold text-teal-600 dark:text-teal-400">
                    {filteredUsersHours.reduce((sum, u) => sum + (Number(u.actualHours) || 0), 0).toFixed(2)} hrs
                  </span>
                  {idlePending && (
                    <span className="ml-2 text-[11px] text-amber-600 dark:text-amber-400">
                      (syncing idle…)
                    </span>
                  )}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm text-muted-foreground">
                  Total Users
                </p>
                <p className="text-2xl font-semibold text-foreground mt-1">
                  {filteredUsersHours.length}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* All Users Hours Table */}
        {!isAdmin ? (
          <div className="text-center py-8 text-muted-foreground">
            <p className="text-lg font-medium">Access Restricted</p>
            <p className="text-sm">Only Floor Managers and above can view hours management.</p>
          </div>
        ) : loading ? (
          <div className="text-center py-8 text-muted-foreground">
            Loading users hours data...
          </div>
        ) : filteredUsersHours.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            No users found matching this status tab for the selected date range
          </div>
        ) : (
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <div className="flex items-center gap-1.5">
                      <span>Employee Name</span>
                      <Badge variant="outline" className="text-[10px] font-normal py-0 px-1.5 text-muted-foreground border-muted-foreground/30">
                        Surname A-Z
                      </Badge>
                    </div>
                  </TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Employee ID</TableHead>
                  <TableHead className="text-right">Total Days</TableHead>
                  <TableHead className="text-right">Cumulative Hours</TableHead>
                  <TableHead className="text-right">
                    Actual Working Hours
                    <span className="block text-[10px] font-normal normal-case tracking-normal text-muted-foreground">
                      1h idle free · beyond that deducted
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsersHours.map((user, index) => (
                  <TableRow key={user.userId || index}>
                    <TableCell className="font-medium flex items-center gap-2">
                      <span>{user.name}</span>
                      {user.stillExist === 0 && (
                        <Badge variant="outline" className="text-[10px] px-1 py-0 bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-400">
                          Exited
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {user.department}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {user.employeeId || 'N/A'}
                    </TableCell>
                    <TableCell className="text-right">
                      {user.totalDays}
                    </TableCell>
                    <TableCell className="text-right font-semibold text-primary">
                      {(Number(user.cumulativeHours) || 0).toFixed(2)} hrs
                    </TableCell>
                    <TableCell className="text-right font-semibold text-teal-600 dark:text-teal-400">
                      {(Number(user.actualHours) || 0).toFixed(2)} hrs
                      {(Number(user.idleDeductionHours) || 0) > 0 && (
                        <div className="text-[11px] font-normal text-rose-600 dark:text-rose-400">
                          −{(Number(user.idleDeductionHours) || 0).toFixed(2)}h idle
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default HoursManagement;

