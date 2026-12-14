import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DollarSign, Clock, AlertTriangle, CheckCircle, History, Users } from 'lucide-react';
import HoursManagement from '@/components/salary/HoursManagement';
import SalaryCalculation from '@/components/salary/SalaryCalculation';
import SpamUsers from '@/components/salary/SpamUsers';
import ConfirmedSalary from '@/components/salary/ConfirmedSalary';
import SalaryHistory from '@/components/salary/SalaryHistory';
import { api } from '@/lib/api';
import { sortBySurname } from '@/utils/nameSorting';

const ALL_EMPLOYEES = 'all';

const NewSalaryManagement = () => {
  const { userId } = useParams();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('hours');

  // Unified employee selector: the chosen employee lives in the route
  // (/new-salary-management/:userId) so every tab, refresh and back-button
  // press sees the same selection. "All employees" is the no-param route.
  const [employees, setEmployees] = useState([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await api.users.getUsers();
        const list = Array.isArray(response) ? response : (response?.users || response?.data || []);
        if (!cancelled) setEmployees(sortBySurname(list));
      } catch (error) {
        console.error('Error loading employees for salary selector:', error);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const selectedUserId = userId || null;
  const selectedEmployee = selectedUserId
    ? employees.find((employee) => String(employee._id) === String(selectedUserId))
    : null;

  const handleEmployeeChange = (value) => {
    navigate(value === ALL_EMPLOYEES ? '/new-salary-management' : `/new-salary-management/${value}`);
  };

  // Lifted state for Salary Calculation - persists across tab changes
  const [salaryCalcState, setSalaryCalcState] = useState({
    startDate: null,
    endDate: null,
    holidays: [],
    userRates: {},
    usersData: []
  });

  // Function to switch to confirm tab (passed to SalaryCalculation)
  const goToConfirmTab = () => {
    setActiveTab('confirm');
  };

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold mb-2">Salary Management</h1>
          <p className="text-muted-foreground">
            Manage working hours and calculate salaries based on hourly rates
          </p>
        </div>

        {/* Page-wide employee selector: one selection drives Hours,
            Calculation and Confirmed together. */}
        <div className="w-full sm:w-[320px]">
          <label className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            <Users className="h-4 w-4" />
            Employee
          </label>
          <Select value={selectedUserId || ALL_EMPLOYEES} onValueChange={handleEmployeeChange}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Select employee" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_EMPLOYEES}>All Employees</SelectItem>
              {employees.map((employee) => (
                <SelectItem key={employee._id} value={String(employee._id)}>
                  {employee.name}{employee.employeeId ? ` (${employee.employeeId})` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {selectedEmployee
              ? `Showing ${selectedEmployee.name} across Hours, Calculation and Confirmed.`
              : 'Showing every employee across all tabs.'}
          </p>
        </div>
      </div>

              <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                <TabsList className="grid w-full grid-cols-5">
                  <TabsTrigger value="hours" className="flex items-center gap-2">
                    <Clock className="h-4 w-4" />
                    Hours
                  </TabsTrigger>
                  <TabsTrigger value="calculation" className="flex items-center gap-2">
                    <DollarSign className="h-4 w-4" />
                    Calculation
                  </TabsTrigger>
                  <TabsTrigger value="confirm" className="flex items-center gap-2">
                    <CheckCircle className="h-4 w-4" />
                    Confirmed
                  </TabsTrigger>
                  <TabsTrigger value="history" className="flex items-center gap-2">
                    <History className="h-4 w-4" />
                    History
                  </TabsTrigger>
                  <TabsTrigger value="spam" className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4" />
                    Spam
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="hours" className="mt-6">
                  <HoursManagement selectedUserId={selectedUserId} />
                </TabsContent>

                <TabsContent value="calculation" className="mt-6">
                  <SalaryCalculation 
                    selectedUserId={selectedUserId}
                    onConfirmSalary={goToConfirmTab}
                    persistedState={salaryCalcState}
                    onStateChange={setSalaryCalcState}
                  />
                </TabsContent>

                <TabsContent value="confirm" className="mt-6">
                  <ConfirmedSalary selectedUserId={selectedUserId} />
                </TabsContent>

                <TabsContent value="history" className="mt-6">
                  <SalaryHistory />
                </TabsContent>

                <TabsContent value="spam" className="mt-6">
                  <SpamUsers />
                </TabsContent>
              </Tabs>
    </div>
  );
};

export default NewSalaryManagement;
