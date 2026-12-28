/**
 * Attendance Status Poller
 * 
 * Polls the backend every 30 seconds to check if the employee's workday is active.
 * Automatically starts/stops activity tracking based on backend state.
 * 
 * This enables the following workflow:
 * 1. Employee clicks "Start Day" on Vercel dashboard
 * 2. Backend updates attendance state in database
 * 3. Electron agent polls and detects dayStarted === true
 * 4. Electron automatically starts tracking (no manual click needed)
 * 5. Employee clicks "End Day" on Vercel
 * 6. Electron detects dayStarted === false and stops tracking
 */

const EventEmitter = require('events');

class AttendanceStatusPoller extends EventEmitter {
  constructor(apiService, options = {}) {
    super();
    this.apiService = apiService;
    this.pollInterval = null;
    this.recoveryIntervalMs = Math.max(5000, Number(options.recoveryIntervalMs) || 15000);
    this.lastRecoveryAttemptAt = 0;
    this.sessionInvalidNotified = false;
    this.currentStatus = {
      dayStarted: false,
      dayEndedToday: false,
      attendanceId: null,
      startTime: null,
      endTime: null,
      // A workday handed over to Mobile is still open, but the desktop agent
      // must not collect activity or screenshots while it is not the owner.
      activeDevice: null,
      ownsWorkday: true,
      trackingActive: false
    };
    this.POLL_INTERVAL_MS = 5 * 1000; // 5 seconds - fast detection when employee starts day from web dashboard
  }

  /**
   * Start polling the backend for attendance status
   */
  start() {
    if (this.pollInterval) {
      console.log('⚠️  Poller already running');
      return;
    }

    console.log('🔄 Starting attendance status poller (every 5s)...');
    
    // Poll immediately on start
    this.poll();
    
    // Then poll every 30 seconds
    this.pollInterval = setInterval(() => {
      this.poll();
    }, this.POLL_INTERVAL_MS);
  }

  /**
   * Stop polling
   */
  stop() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
      console.log('🛑 Stopped attendance status poller');
    }
  }

  /**
   * Poll the backend once
   */
  async poll() {
    try {
      const status = await this.apiService.checkAttendanceStatus();

      // Do not treat temporary network/API errors as an ended workday
      if (status.error) {
        console.warn('⚠️  Skipping attendance state transition due to transient poll error:', status.errorMessage || 'Network error');
        await this.tryRecoverSession();
        return;
      }

      this.sessionInvalidNotified = false;
      
      // Detect state changes
      const previouslyStarted = this.currentStatus.dayStarted;
      const prevAttendanceId = this.currentStatus.attendanceId;
      const prevStartTime = this.currentStatus.startTime;
      const prevDayEndedToday = this.currentStatus.dayEndedToday;
      const prevOwnsWorkday = this.currentStatus.ownsWorkday !== false;
      const nowStarted = status.dayStarted;
      const activeDevice = status.activeDevice || null;
      const ownsWorkday = !activeDevice || activeDevice.deviceType !== 'Mobile';

      // Update current status
      this.currentStatus = {
        dayStarted: nowStarted,
        dayEndedToday: !!status.dayEndedToday,
        attendanceId: status.attendanceId,
        startTime: status.startTime,
        endTime: status.endTime || null,
        workLocation: status.workLocation,
        userName: status.userName,
        userEmail: status.userEmail,
        activeDevice,
        ownsWorkday,
        trackingActive: Boolean(nowStarted && ownsWorkday)
      };

      const statusPayload = {
        attendanceId: status.attendanceId,
        startTime: status.startTime,
        workLocation: status.workLocation,
        userName: status.userName,
        userEmail: status.userEmail,
        activeDevice
      };

      // Day just started (transition from false → true)
      if (!previouslyStarted && nowStarted) {
        if (ownsWorkday) {
          console.log('🟢 Day started detected! Starting activity tracking...');
          this.emit('day-started', statusPayload);
        } else {
          console.log('⏸️ Workday is on Mobile — desktop monitoring paused.');
        }
      } else if (
        previouslyStarted &&
        nowStarted &&
        (String(prevAttendanceId || '') !== String(status.attendanceId || '') ||
          String(prevStartTime || '') !== String(status.startTime || ''))
      ) {
        console.log('🔄 New workday session detected while polling — resetting counters...');
        if (ownsWorkday) this.emit('day-restarted', statusPayload);
      }

      // Device handover: pause/resume collectors without ending the workday.
      if (previouslyStarted && nowStarted && prevOwnsWorkday !== ownsWorkday) {
        if (ownsWorkday) {
          console.log('▶️ Workday moved back to Laptop / PC — resuming desktop monitoring.');
          this.emit('day-resumed', statusPayload);
        } else {
          console.log('⏸️ Workday moved to Mobile — pausing desktop monitoring.');
          this.emit('day-suspended', statusPayload);
        }
      }

      // Day just ended (transition from true → false)
      if (previouslyStarted && !nowStarted) {
        console.log('🔴 Day ended detected! Stopping activity tracking...');
        this.emit('day-ended', {
          dayEndedToday: !!status.dayEndedToday,
          startTime: status.startTime || null,
          endTime: status.endTime || null
        });
      } else if (prevDayEndedToday !== !!status.dayEndedToday && !nowStarted) {
        this.emit('status-refreshed', {
          dayStarted: false,
          dayEndedToday: !!status.dayEndedToday,
          startTime: status.startTime || null,
          endTime: status.endTime || null
        });
      }

      // Status unchanged
      if (nowStarted && ownsWorkday) {
        console.log('✓ Day active (polling...)');
      } else if (nowStarted) {
        console.log('⏸ Day active on Mobile — desktop monitoring paused');
      } else {
        console.log('○ Day not started (polling...)');
      }

    } catch (error) {
      console.error('❌ Polling error:', error.message);
      // Don't emit error - just log it and continue polling
    }
  }

  /**
   * Recover when the poll fails: probe the known backends with the current
   * token. If another backend validates it, verifySession() switches
   * apiService.baseURL and the next poll/heartbeat succeeds. If every reachable
   * backend rejects the token, ask main to sign in again with saved
   * credentials instead of polling a dead token forever.
   */
  async tryRecoverSession() {
    if (!this.apiService || typeof this.apiService.verifySession !== 'function') return;
    const now = Date.now();
    if (now - this.lastRecoveryAttemptAt < this.recoveryIntervalMs) return;
    this.lastRecoveryAttemptAt = now;

    try {
      const session = await this.apiService.verifySession();
      if (session.valid) {
        console.log('✅ Backend connection recovered:', this.apiService.getBaseUrl());
        this.sessionInvalidNotified = false;
        this.emit('backend-recovered', {
          baseUrl: this.apiService.getBaseUrl(),
          switched: !!session.switched
        });
        return;
      }
      if (!session.network && !this.sessionInvalidNotified) {
        this.sessionInvalidNotified = true;
        console.warn('⚠️ Session rejected by backend:', session.error);
        this.emit('session-invalid', {
          error: session.error,
          status: session.status,
          baseUrl: session.baseUrl || this.apiService.getBaseUrl()
        });
      }
    } catch (error) {
      // Recovery is best-effort; keep polling.
      console.warn('⚠️ Session recovery probe failed:', error.message);
    }
  }

  /**
   * Get current status
   */
  getStatus() {
    return this.currentStatus;
  }

  /**
   * Force a status check immediately
   */
  async forceCheck() {
    await this.poll();
    return this.currentStatus;
  }
}

module.exports = AttendanceStatusPoller;
