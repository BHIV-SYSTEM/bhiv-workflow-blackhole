import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { MapPin, Navigation, RefreshCw, Users } from 'lucide-react';
import { API_URL, getAuthToken } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const formatDistance = (distance) => {
  if (!Number.isFinite(distance)) return '—';
  return distance >= 1000 ? `${(distance / 1000).toFixed(1)} km` : `${Math.round(distance)} m`;
};

const formatTime = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export default function LiveLocationPanel({ selectedEmployeeId = '' }) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState(null);

  // Page-wide employee filter (EmployeeMonitoring's dropdown): scope this
  // panel to the chosen employee. Empty ("all") keeps everyone visible.
  const visibleRecords = selectedEmployeeId
    ? records.filter((record) => String(record.user?._id) === String(selectedEmployeeId))
    : records;

  const loadLocations = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const token = getAuthToken();
      const branch = localStorage.getItem('selectedBranch') || localStorage.getItem('branch');
      const response = await axios.get(`${API_URL}/attendance/live`, {
        headers: {
          'x-auth-token': token,
          Authorization: `Bearer ${token}`,
          ...(branch && branch !== 'all' ? { 'x-branch': branch } : {})
        }
      });
      const payload = response.data || {};
      if (!payload.success) throw new Error(payload.message || payload.error || 'Unable to load live locations');
      setRecords(payload.data?.attendance || []);
      setUpdatedAt(new Date());
      setError('');
    } catch (loadError) {
      setError(loadError?.response?.data?.message || loadError?.message || 'Unable to load live locations');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLocations();
    const interval = window.setInterval(() => loadLocations({ silent: true }), 30000);
    return () => window.clearInterval(interval);
  }, [loadLocations]);

  return (
    <Card className="border-border/70 overflow-hidden">
      <CardHeader className="border-b border-border/60">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-foreground">
              <MapPin className="h-5 w-5 text-primary" />
              Live location
            </CardTitle>
            <CardDescription className="mt-2">
              Current location, start-day and end-day place come from the same shared location source as the Live Attendance tab. Data refreshes every 30 seconds.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => loadLocations()} disabled={loading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {error && <p className="m-4 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1240px] text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-semibold">Name</th>
                <th className="px-5 py-3 font-semibold">Current location</th>
                <th className="px-5 py-3 font-semibold">Start day</th>
                <th className="px-5 py-3 font-semibold">End day</th>
                <th className="px-5 py-3 font-semibold">Distance from office</th>
                <th className="px-5 py-3 font-semibold">Work mode</th>
                <th className="px-5 py-3 font-semibold">Current IP</th>
                <th className="px-5 py-3 font-semibold">Attendance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {!loading && visibleRecords.length === 0 && (
                <tr><td colSpan="8" className="px-5 py-12 text-center text-muted-foreground"><Users className="mx-auto mb-3 h-8 w-8 opacity-50" />No employees found.</td></tr>
              )}
              {visibleRecords.map((record) => {
                // The server resolves location and work mode once for every
                // view, so this table always matches the Live Attendance tab.
                const location = record.currentLocation;
                const hasLocation = Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude);
                const mapUrl = record.currentLocationUrl
                  || (hasLocation ? `https://www.google.com/maps?q=${location.latitude},${location.longitude}` : null);
                const locationLabel = record.currentLocationLabel || 'Location not shared';
                const workMode = record.workLocationType || 'Not started';
                const startLocation = record.startDayLocationLabel;
                const endLocation = record.endDayLocationLabel;
                return (
                  <tr key={record.user?._id || record._id} className="hover:bg-muted/30">
                    <td className="px-5 py-4"><p className="font-medium text-foreground">{record.user?.name || 'Unknown employee'}</p><p className="mt-0.5 text-xs text-muted-foreground">{record.user?.email || ''}</p></td>
                    <td className="px-5 py-4">
                      {mapUrl ? <a className="inline-flex max-w-[260px] items-center gap-1.5 text-primary hover:underline" href={mapUrl} target="_blank" rel="noreferrer"><Navigation className="h-4 w-4 shrink-0" /><span className="truncate">{locationLabel}</span></a> : <span className="text-muted-foreground">{locationLabel}</span>}
                    </td>
                    <td className="px-5 py-4">
                      <p className="tabular-nums text-foreground">{formatTime(record.startDayTime)}</p>
                      <p className="mt-0.5 max-w-[200px] truncate text-xs text-muted-foreground" title={startLocation || ''}>{startLocation || 'Not shared'}</p>
                    </td>
                    <td className="px-5 py-4">
                      <p className="tabular-nums text-foreground">{record.endDayTime ? formatTime(record.endDayTime) : '—'}</p>
                      <p className="mt-0.5 max-w-[200px] truncate text-xs text-muted-foreground" title={endLocation || ''}>{record.endDayTime ? (endLocation || 'Not shared') : '—'}</p>
                    </td>
                    <td className="px-5 py-4 tabular-nums">{formatDistance(record.distanceFromOffice)}</td>
                    <td className="px-5 py-4"><Badge variant="outline" className={workMode === 'Office' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300'}>{workMode}</Badge></td>
                    <td className="px-5 py-4 font-mono text-xs text-muted-foreground">{record.currentIpAddress || '—'}</td>
                    <td className="px-5 py-4"><Badge variant={record.status === 'present' || record.status === 'late' ? 'default' : 'secondary'}>{record.status || 'absent'}</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {updatedAt && <p className="border-t border-border/60 px-5 py-3 text-xs text-muted-foreground">Last updated {updatedAt.toLocaleTimeString()}</p>}
      </CardContent>
    </Card>
  );
}
