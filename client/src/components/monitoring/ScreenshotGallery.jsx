import React, { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Camera, Loader2, ShieldCheck, X } from 'lucide-react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { API_URL, getAuthToken } from '@/lib/api';

/**
 * Resolve a server-provided asset path against API_URL without doubling the
 * `/api` prefix: API_URL already ends in `/api` (e.g. https://host/api) and
 * screenshot urls are absolute API paths (`/api/trinetra/screenshots/:id`),
 * so a naive join produced `/api/api/...` → 404 → every tile "unavailable".
 */
function resolveAssetUrl(url) {
  if (!url) return url;
  if (/^https?:\/\//i.test(url)) return url;
  const base = API_URL.replace(/\/api\/?$/, '');
  return `${base}${url.startsWith('/') ? url : `/${url}`}`;
}

/**
 * ScreenshotGallery
 * Periodic screen snapshots for one employee/day, served by
 * GET /api/trinetra/screenshots (RBAC-guarded) and rendered from authenticated
 * blob fetches — the image endpoint requires the session token, so plain
 * <img src> would 401.
 *
 * Privacy invariant: privacy windows (WhatsApp, Telegram, mail, photos,
 * drives) are never captured — the agent blocks them at capture time and the
 * server re-checks at ingest — so nothing private can appear here.
 */
export function ScreenshotGallery({ employeeId, date, limit = 24 }) {
  const [shots, setShots] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  // Track object URLs so they can be revoked on refresh/unmount (no leaks).
  const urlsRef = useRef([]);
  // Monotonic fetch generation: only the latest request may apply its results.
  const genRef = useRef(0);

  const authHeaders = useCallback(() => {
    const token = getAuthToken();
    const branch = localStorage.getItem('selectedBranch') || localStorage.getItem('branch');
    return {
      ...(token && { 'x-auth-token': token, Authorization: `Bearer ${token}` }),
      ...(branch && branch !== 'all' ? { 'x-branch': branch } : {})
    };
  }, []);

  const revokeAll = useCallback(() => {
    urlsRef.current.forEach((u) => {
      try { URL.revokeObjectURL(u); } catch { /* ignore */ }
    });
    urlsRef.current = [];
  }, []);

  const fetchScreenshots = useCallback(async () => {
    if (!employeeId) {
      setShots([]);
      return;
    }
    const gen = ++genRef.current;
    setLoading(true);
    setError(null);
    try {
      const listResp = await axios.get(`${API_URL}/trinetra/screenshots`, {
        headers: authHeaders(),
        params: { employeeId, date, type: 'periodic', limit }
      });
      if (gen !== genRef.current) return; // superseded by a newer fetch
      const list = listResp.data?.screenshots || [];

      // Drop the previous batch's object URLs before creating new ones.
      revokeAll();

      // Fetch each image with the session token, then render from a blob URL.
      const withUrls = await Promise.all(
        list.map(async (shot) => {
          try {
            const imgResp = await axios.get(resolveAssetUrl(shot.url), {
              headers: authHeaders(),
              responseType: 'blob'
            });
            const objectUrl = URL.createObjectURL(imgResp.data);
            if (gen !== genRef.current) {
              // This batch is stale (employee/date changed or unmounted):
              // never register or render its URL.
              URL.revokeObjectURL(objectUrl);
              return { ...shot, objectUrl: null };
            }
            urlsRef.current.push(objectUrl);
            return { ...shot, objectUrl };
          } catch {
            return { ...shot, objectUrl: null };
          }
        })
      );

      if (gen !== genRef.current) return; // superseded while images loaded
      setShots(withUrls);
    } catch (err) {
      if (gen !== genRef.current) return;
      setError(err.response?.data?.error || 'Failed to load screenshots');
      setShots([]);
    } finally {
      if (gen === genRef.current) setLoading(false);
    }
  }, [employeeId, date, limit, authHeaders, revokeAll]);

  useEffect(() => {
    fetchScreenshots();
    return () => {
      genRef.current += 1; // invalidate any in-flight fetch
      revokeAll();
    };
  }, [fetchScreenshots]);

  const formatTime = (value) => {
    if (!value) return '';
    try {
      return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-bold flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <Camera className="h-4 w-4" /> Screenshots
          </span>
          <span className="text-[11px] font-medium text-muted-foreground">
            {loading ? 'loading…' : `${shots.length} captured`}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          Privacy apps (WhatsApp, Telegram, mail, photos, drives) are never captured.
        </p>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading snapshots…
          </div>
        ) : error ? (
          <p className="text-xs text-rose-400 py-4 text-center">{error}</p>
        ) : shots.length === 0 ? (
          <p className="text-xs text-muted-foreground py-4 text-center">
            No snapshots for this day. Captures run periodically while the workday is open.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {shots.map((shot) => (
              <button
                key={shot.id}
                type="button"
                onClick={() => shot.objectUrl && setSelected(shot)}
                className="group relative aspect-video overflow-hidden rounded-lg border border-border bg-muted/40 text-left"
                title={`${formatTime(shot.timestamp)} · ${shot.app || 'Unknown'}`}
              >
                {shot.objectUrl ? (
                  <img
                    src={shot.objectUrl}
                    alt={`Snapshot ${formatTime(shot.timestamp)}`}
                    className="h-full w-full object-cover transition group-hover:scale-105"
                    loading="lazy"
                  />
                ) : (
                  <span className="flex h-full items-center justify-center text-[10px] text-muted-foreground">
                    unavailable
                  </span>
                )}
                <span className="absolute inset-x-0 bottom-0 bg-black/60 px-1.5 py-0.5 text-[9px] text-white truncate">
                  {formatTime(shot.timestamp)}{shot.app ? ` · ${shot.app}` : ''}
                </span>
              </button>
            ))}
          </div>
        )}
      </CardContent>

      {/* Lightbox */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setSelected(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="relative max-h-full max-w-4xl overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="absolute right-2 top-2 z-10 rounded-full bg-black/60 p-1.5 text-white hover:bg-black/80"
              onClick={() => setSelected(null)}
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
            {selected.objectUrl && (
              <img
                src={selected.objectUrl}
                alt={`Snapshot ${formatTime(selected.timestamp)}`}
                className="max-h-[80vh] w-auto"
              />
            )}
            <div className="space-y-0.5 border-t border-border p-3 text-xs">
              <p className="font-semibold">{selected.app || 'Unknown application'}</p>
              {selected.title && <p className="text-muted-foreground truncate">{selected.title}</p>}
              <p className="text-[11px] text-muted-foreground">
                {selected.timestamp ? new Date(selected.timestamp).toLocaleString() : ''}
                {selected.monitor_label ? ` · ${selected.monitor_label}` : ''}
              </p>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

export default ScreenshotGallery;
