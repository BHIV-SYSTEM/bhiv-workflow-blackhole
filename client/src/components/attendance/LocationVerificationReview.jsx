import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle, RefreshCw } from 'lucide-react';
import { api } from '../../lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

const LocationVerificationReview = () => {
  const [records, setRecords] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState(null);

  const loadPendingReviews = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await api.attendance.getPendingLocationReviews();
      setRecords(response.records || []);
    } catch (loadError) {
      setError(loadError.message || 'Unable to load pending location reviews.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPendingReviews();
  }, [loadPendingReviews]);

  const updateDraft = (recordId, key, value) => {
    setDrafts((current) => ({
      ...current,
      [recordId]: { classification: 'Office', ...current[recordId], [key]: value }
    }));
  };

  const submitCorrection = async (record) => {
    const draft = drafts[record.id] || {};
    const reason = draft.reason?.trim() || '';
    if (reason.length < 10) {
      setError('Enter a correction reason of at least 10 characters.');
      return;
    }

    setSavingId(record.id);
    setError('');
    try {
      await api.attendance.correctLocationClassification(record.id, {
        classification: draft.classification || 'Office',
        reason
      });
      setRecords((current) => current.filter((item) => item.id !== record.id));
      setDrafts((current) => {
        const next = { ...current };
        delete next[record.id];
        return next;
      });
    } catch (saveError) {
      setError(saveError.message || 'Unable to save the classification correction.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle>Pending location verification</CardTitle>
        <Button variant="outline" size="sm" onClick={loadPendingReviews} disabled={loading}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
            <AlertCircle className="h-4 w-4" />
            {error}
          </p>
        )}
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading pending reviews...</p>
        ) : records.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle className="h-4 w-4" />
            No pending location reviews.
          </p>
        ) : records.map((record) => {
          const draft = drafts[record.id] || {};
          return (
            <div key={record.id} className="space-y-3 rounded-lg border p-4">
              <div>
                <p className="font-medium">{record.user?.name || 'Employee'} {record.user?.employeeId ? `(${record.user.employeeId})` : ''}</p>
                <p className="text-sm text-muted-foreground">
                  {record.startDayTime ? new Date(record.startDayTime).toLocaleString() : 'Start Day time unavailable'}
                  {' - '}{record.locationVerificationReason || 'Location verification pending'}
                </p>
              </div>
              <div className="flex flex-col gap-3 md:flex-row">
                <select
                  aria-label={`Classification for ${record.user?.name || 'employee'}`}
                  className="h-10 rounded-md border bg-background px-3 text-sm"
                  value={draft.classification || 'Office'}
                  onChange={(event) => updateDraft(record.id, 'classification', event.target.value)}
                >
                  <option value="Office">Office</option>
                  <option value="Remote">Remote</option>
                </select>
                <Input
                  aria-label={`Correction reason for ${record.user?.name || 'employee'}`}
                  placeholder="Correction reason (minimum 10 characters)"
                  value={draft.reason || ''}
                  onChange={(event) => updateDraft(record.id, 'reason', event.target.value)}
                  maxLength={500}
                />
                <Button onClick={() => submitCorrection(record)} disabled={savingId === record.id}>
                  {savingId === record.id ? 'Saving...' : 'Save correction'}
                </Button>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
};

export default LocationVerificationReview;
