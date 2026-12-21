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

export default function LiveLocationPanel({ selectedEmployeeId = '', isActive = true }) {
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
    if (!isActive) return undefined;
    loadLocations();
    let interval = null;
    const start = () => {
      if (!interval) interval = window.setInterval(() => loadLocations({ silent: true }), 30000);
    };
    const stop = () => {
      if (interval) {
        window.clearInterval(interval);
        interval = null;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') start();
      else stop();
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadLocations, isActive]);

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
            <RefreshCw data-spinner="true" className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {error && <p className="m-4 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}

        {/* Desktop & Tablet: full-width table without horizontal scroll */}
        <div className="hidden md:block">
          <table className="w-full table-fixed text-xs lg:text-sm">
            <thead className="bg-muted/50 text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border/60">
              <tr>
                <th className="w-[21%] px-3 py-3 font-semibold">Name</th>
                <th className="w-[18%] px-3 py-3 font-semibold">Current location</th>
                <th className="w-[13%] px-3 py-3 font-semibold">Start day</th>
                <th className="w-[12%] px-3 py-3 font-semibold">End day</th>
                <th className="w-[9%] px-3 py-3 font-semibold" title="Distance from office">Distance</th>
                <th className="w-[10%] px-3 py-3 font-semibold">Work mode</th>
                <th className="w-[9%] px-3 py-3 font-semibold">Current IP</th>
                <th className="w-[8%] px-3 py-3 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {!loading && visibleRecords.length === 0 && (
                <tr><td colSpan="8" className="px-4 py-12 text-center text-muted-foreground"><Users className="mx-auto mb-3 h-8 w-8 opacity-50" />No employees found.</td></tr>
              )}
              {visibleRecords.map((record) => {
                const location = record.currentLocation;
                const hasLocation = Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude);
                const mapUrl = record.currentLocationUrl
                  || (hasLocation ? `https://www.google.com/maps?q=${location.latitude},${location.longitude}` : null);
                const locationLabel = record.currentLocationLabel || 'Location not shared';
                const workMode = record.workLocationType || 'Not started';
                const startLocation = record.startDayLocationLabel;
                const endLocation = record.endDayLocationLabel;
                const attStatus = record.status || 'absent';
                const isPresent = attStatus === 'present' || attStatus === 'late';
                return (
                  <tr key={record.user?._id || record._id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-3 py-3 min-w-0">
                      <p className="font-semibold text-foreground truncate" title={record.user?.name || ''}>{record.user?.name || 'Unknown employee'}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground truncate" title={record.user?.email || ''}>{record.user?.email || ''}</p>
                    </td>
                    <td className="px-3 py-3 min-w-0">
                      {mapUrl ? (
                        <a className="inline-flex max-w-full items-center gap-1.5 text-primary hover:underline" href={mapUrl} target="_blank" rel="noreferrer" title={locationLabel}>
                          <Navigation className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{locationLabel}</span>
                        </a>
                      ) : (
                        <span className="block truncate text-muted-foreground" title={locationLabel}>{locationLabel}</span>
                      )}
                    </td>
                    <td className="px-3 py-3 min-w-0">
                      <p className="tabular-nums text-foreground font-medium">{formatTime(record.startDayTime)}</p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={startLocation || ''}>{startLocation || 'Not shared'}</p>
                    </td>
                    <td className="px-3 py-3 min-w-0">
                      <p className="tabular-nums text-foreground font-medium">{record.endDayTime ? formatTime(record.endDayTime) : '—'}</p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={endLocation || ''}>{record.endDayTime ? (endLocation || 'Not shared') : '—'}</p>
                    </td>
                    <td className="px-3 py-3 tabular-nums whitespace-nowrap text-foreground">{formatDistance(record.distanceFromOffice)}</td>
                    <td className="px-3 py-3">
                      <Badge
                        variant="outline"
                        className={`text-[11px] whitespace-nowrap ${
                          workMode === 'Office'
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : workMode === 'Not started'
                            ? 'border-border bg-muted/50 text-muted-foreground'
                            : 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                        }`}
                      >
                        {workMode}
                      </Badge>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-muted-foreground truncate" title={record.currentIpAddress || ''}>
                      {record.currentIpAddress || '—'}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <Badge
                        variant="outline"
                        className={`text-[11px] capitalize whitespace-nowrap ${
                          isPresent
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'border-border bg-muted/60 text-muted-foreground'
                        }`}
                      >
                        {attStatus}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile: stacked cards without horizontal overflow */}
        <div className="md:hidden divide-y divide-border/60">
          {!loading && visibleRecords.length === 0 && (
            <div className="px-4 py-10 text-center text-muted-foreground text-sm">
              <Users className="mx-auto mb-3 h-8 w-8 opacity-50" />No employees found.
            </div>
          )}
          {visibleRecords.map((record) => {
            const location = record.currentLocation;
            const hasLocation = Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude);
            const mapUrl = record.currentLocationUrl
              || (hasLocation ? `https://www.google.com/maps?q=${location.latitude},${location.longitude}` : null);
            const locationLabel = record.currentLocationLabel || 'Location not shared';
            const workMode = record.workLocationType || 'Not started';
            const attStatus = record.status || 'absent';
            return (
              <div key={record.user?._id || record._id} className="p-4 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-foreground truncate">{record.user?.name || 'Unknown employee'}</p>
                    <p className="text-muted-foreground truncate">{record.user?.email || ''}</p>
                  </div>
                  <Badge variant="outline" className="capitalize shrink-0">{attStatus}</Badge>
                </div>
                <div className="text-muted-foreground truncate">
                  {mapUrl ? (
                    <a className="inline-flex items-center gap-1 text-primary hover:underline" href={mapUrl} target="_blank" rel="noreferrer">
                      <Navigation className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{locationLabel}</span>
                    </a>
                  ) : locationLabel}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-muted-foreground">
                  <span>Start: <strong className="text-foreground">{formatTime(record.startDayTime)}</strong></span>
                  <span>End: <strong className="text-foreground">{record.endDayTime ? formatTime(record.endDayTime) : '—'}</strong></span>
                  <span>{formatDistance(record.distanceFromOffice)}</span>
                  <Badge variant="outline" className="text-[10px]">{workMode}</Badge>
                </div>
              </div>
            );
          })}
        </div>
        {updatedAt && <p className="border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">Last updated {updatedAt.toLocaleTimeString()}</p>}
      </CardContent>
    </Card>
  );
}
