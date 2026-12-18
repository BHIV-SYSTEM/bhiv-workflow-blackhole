const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const multer = require('multer');
const ExcelJS = require('exceljs');
const XLSX = require('xlsx');
const fs = require('fs');
const Attendance = require('../models/Attendance');
const User = require('../models/User');
const UserTag = require('../models/UserTag');
const auth = require('../middleware/auth');
const adminAuth = require('../middleware/adminAuth');
const { floorManagerOrAboveAuth } = require('../middleware/adminAuth');
const { isFloorManagerOrAbove } = require('../utils/roles');
const DailyAttendance = require('../models/DailyAttendance');
const DeviceSession = require('../models/DeviceSession');
const { reverseGeocode } = require('../utils/reverseGeocode');
const geolocationService = require('../services/geolocationService');
const {
  findDailyProgressStatus,
  validateAndRecordMissedProgressReason,
  checkPreviousDayMissingProgress,
  checkTodayAimStatus,
} = require('../utils/progressValidation');
const {
  signalNormalActivity,
  signalLateCheckin,
  signalExcessiveIdle,
} = require('../services/karmaClient');
const {
  buildAttendanceLocationView,
  resolveWorkLocationType,
  resolvePendingWorkMode,
  startLocationRejection,
  resolveStartReading,
  applyStartAttestation,
} = require('../utils/liveLocationView');
// The daily idle-grace equation (1 free idle hour per day) shared with the
// salary calculation and the monitoring report, so all three agree.
const { applyIdleGrace, splitHours, dateKey } = require('../utils/salaryHours');
// Canonical idle for the end-of-day summary — the same evaluator the Daily
// View, Trinetra and the salary engine use (TRINETRA Policy threshold).
const { canonicalIdleByEmployeeDay } = require('../utils/telemetryMetrics');

// Helper to get branch filter from request
const getBranchQuery = (req) => {
  const selectedBranch = req.headers['x-branch'] || req.query.branch;
  if (selectedBranch && selectedBranch !== 'all') {
    return { branch: selectedBranch };
  }
  return {};
};

// SIMPLE RULE: Spam validation = EXACTLY 8 hours for cumulative calculation
const SPAM_VALIDATION_HOURS = 8;

// Configure multer for Excel file uploads
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, 'uploads/');
    },
    filename: (req, file, cb) => {
      cb(null, `${Date.now()}-${file.originalname}`);
    }
  }),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
        file.mimetype === 'application/vnd.ms-excel' ||
        file.mimetype === 'text/csv') {
      cb(null, true);
    } else {
      cb(new Error('Only Excel files are allowed'), false);
    }
  }
});

const MAX_WORKING_HOURS = parseInt(process.env.MAX_WORKING_HOURS) || 10;
const AUTO_END_DAY_ENABLED = process.env.AUTO_END_DAY_ENABLED === 'true';

// The server, not the browser, is authoritative for network addresses. Do not
// trust a client-supplied address; honour a forwarding header only when Express
// has been configured to trust its reverse proxy.
const getClientIp = (req) => {
  const forwarded = req.app?.get('trust proxy') && req.headers['x-forwarded-for'];
  const address = forwarded
    ? String(forwarded).split(',')[0].trim()
    : (req.ip || req.socket?.remoteAddress || '');
  return String(address).replace(/^::ffff:/, '');
};

const isLoopbackIp = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
const hasOfficeNetworkConfiguration = () => Boolean(String(process.env.OFFICE_IPS || '').trim());
const isOfficeIp = (ip) => {
  if (!ip || isLoopbackIp(ip)) return false;
  const configuredIps = String(process.env.OFFICE_IPS || '')
    .split(',')
    .map((value) => value.trim().replace(/^::ffff:/, ''))
    .filter(Boolean);
  return configuredIps.includes(ip);
};

// Start Day integrity: starting as "Office" requires the request to arrive
// from a configured office network address, so a spoofed office reading from
// home cannot be verified as Office. The check only arms when OFFICE_IPS is
// configured and the observed address is real (loopback/local dev proxies
// cannot carry the employee's network address, so they skip the gate).
const officeIpBlocksOfficeStart = (req, classification) => {
  if (classification !== 'Office') return false;
  const observedIp = getClientIp(req);
  if (!hasOfficeNetworkConfiguration() || isLoopbackIp(observedIp)) return false;
  return !isOfficeIp(observedIp);
};

const OFFICE_IP_REQUIRED_RESPONSE = {
  error: 'Starting your day as Office requires the office network. Connect to the office network and retry, or start your day as Work From Home.',
  code: 'OFFICE_IP_REQUIRED'
};

router.get('/office-geofence', auth, (req, res) => {
  res.json(geolocationService.getOfficeConfiguration());
});

// Shows the address observed by the backend for the signed-in employee. In
// local development a Vite/localhost proxy appears as ::1, which is not the
// employee's Wi-Fi address and must not be treated as office verification.
router.get('/office-network', auth, (req, res) => {
  const observedIp = getClientIp(req) || null;
  const localProxy = isLoopbackIp(observedIp);
  res.json({
    success: true,
    data: {
      configured: hasOfficeNetworkConfiguration(),
      ipAddress: localProxy ? null : observedIp,
      onOfficeNetwork: !localProxy && isOfficeIp(observedIp),
      addressUnavailableReason: localProxy ? 'LOCAL_PROXY_ADDRESS' : null
    }
  });
});

const getStartLocationDetails = async (reading, result, resolvedStart = null) => {
  // Store the reading whenever it is a real device fix (the Start Day gate
  // already refused missing/IP-grade coordinates). Classification may still
  // be Pending for a coarse-but-real fix; the coordinates remain the best
  // evidence of where the day started.
  const hasUsableCoordinates = Boolean(reading) && !startLocationRejection(reading);
  const location = {
    address: result.classification === 'Office'
      ? geolocationService.officeName
      : result.classification === 'Pending'
        ? 'Location verification pending'
        : 'Remote location',
    // Where the fix came from: a device GPS/Windows fix, the office network
    // attestation used for PCs without GPS, or a network (IP) attestation
    // used for WFH PCs without GPS.
    source: resolvedStart?.source || (reading && reading.source) || 'device'
  };

  if (hasUsableCoordinates) {
    location.latitude = Number(reading.latitude);
    location.longitude = Number(reading.longitude);
    location.accuracy = Number(reading.accuracy);
    location.timestamp = new Date(reading.timestamp);
  }

  // An approximate network position is deliberately NOT stored as coordinates.
  // Only the locality it proves ("Pune, Maharashtra") is kept, labelled so no
  // one mistakes it for a device fix.
  if (resolvedStart?.attestation?.address && !hasUsableCoordinates) {
    location.address = resolvedStart.attestation.address;
  }

  if (result.classification === 'Remote' && hasUsableCoordinates) {
    try {
      const geocode = await reverseGeocode(location.latitude, location.longitude);
      location.address = geocode?.city || geocode?.area || geocode?.state || 'Remote location';
    } catch (error) {
      console.warn('Remote locality lookup failed:', error.message);
    }
  }
  return location;
};

const getClassifiedLocationDetails = async (reading, result, resolvedStart = null) => {
  const location = await getStartLocationDetails(reading, result, resolvedStart);
  return {
    ...location,
    classification: result.classification,
    verificationStatus: result.verificationStatus,
    verificationReason: result.reason,
    distanceFromOffice: Number.isFinite(result.distance) ? result.distance : null,
    displayLocation: location.address
  };
};

const canAccessEmployeeAttendance = async (req, userId) => {
  if (String(req.user.id) === String(userId)) return true;
  if (!isFloorManagerOrAbove(req.user)) return false;

  const [actor, employee] = await Promise.all([
    User.findById(req.user.id).select('tenantId').lean(),
    User.findById(userId).select('tenantId').lean()
  ]);
  return Boolean(actor && employee && actor.tenantId === employee.tenantId);
};

// Live team locations are sensitive. Resolve the requester's current role from
// the user record instead of trusting a long-lived JWT role claim, so a
// recently promoted Admin/Manager is not incorrectly denied until re-login.
const requireLiveLocationAccess = async (req, res, next) => {
  try {
    const actor = await User.findById(req.user?.id).select('role isActive stillExist').lean();
    const active = actor?.isActive !== false && actor?.stillExist !== 0;
    if (!active || !isFloorManagerOrAbove(actor)) {
      return res.status(403).json({ success: false, error: 'Access denied. Management privileges required.' });
    }
    req.liveLocationActor = actor;
    return next();
  } catch (error) {
    return res.status(500).json({ success: false, error: 'Unable to verify live-location access.' });
  }
};

// Simple start day route for backward compatibility (used by test and simple clients)
router.post('/start', auth, async (req, res) => {
  try {
    const userId = req.user.id; // Get userId from auth token
    const { location, notes, latitude, longitude, accuracy, timestamp, workFromHome } = req.body;
    const reading0 = {
      latitude: latitude ?? location?.latitude,
      longitude: longitude ?? location?.longitude,
      accuracy: accuracy ?? location?.accuracy,
      timestamp: timestamp ?? location?.timestamp
    };
    // Exact device location is mandatory: no approximate/IP fallback — except
    // for the office network attestation (Tier 1), which vouches for office
    // PCs that have no GPS hardware at all, and the optional network
    // attestation that proves a WFH day on a PC with no GPS.
    const resolvedStart = await resolveStartReading(reading0, getClientIp(req), {
      allowNetworkAttestation: req.body?.allowNetworkAttestation === true
    });
    const reading = resolvedStart.reading;
    if (resolvedStart.rejection) {
      return res.status(400).json(resolvedStart.rejection);
    }
    const locationResult = applyStartAttestation(
      geolocationService.classifyLocation(reading),
      resolvedStart
    );
    if (workFromHome && locationResult.classification === 'Office') {
      return res.status(400).json({
        error: 'Your verified location is inside the office geofence and cannot be changed to remote.',
        code: 'LOCATION_CLASSIFICATION_OVERRIDE'
      });
    }
    if (officeIpBlocksOfficeStart(req, locationResult.classification)) {
      return res.status(400).json(OFFICE_IP_REQUIRED_RESPONSE);
    }
    const observedIp = getClientIp(req);
    // Get today's date range
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    // Check if user has already started day
    let existingRecord = await Attendance.findOne({
      user: userId,
      date: { $gte: today, $lt: tomorrow }
    });

    // Only block if day is started AND not ended yet
    if (existingRecord && existingRecord.startDayTime && !existingRecord.endDayTime) {
      return res.status(400).json({
        error: 'Day already started',
        startTime: existingRecord.startDayTime,
        code: 'DAY_ALREADY_STARTED'
      });
    }

    const startTime = new Date();
    const startLocation = await getStartLocationDetails(reading, locationResult, resolvedStart);
    let workLocationType = resolvePendingWorkMode(locationResult.classification, observedIp);
    // An explicit Work From Home choice is recorded as Remote; it never
    // overrides a verified Office reading (rejected above).
    if (workFromHome === true && workLocationType !== 'Office') {
      workLocationType = 'Remote';
    }
    const startDeviceInfo = {
      userAgent: req.headers['user-agent'] || null,
      ipAddress: observedIp || null,
      deviceType: /mobile|android|iphone|ipad/i.test(req.headers['user-agent'] || '') ? 'Mobile' : 'Desktop',
      // Evidence for an office-network attested start (no GPS hardware).
      ...(resolvedStart.attested
        ? { officeNetworkAttested: true, locationSource: 'office_network' }
        : { locationSource: resolvedStart.source || 'device' })
    };

    if (existingRecord) {
      // Update existing record (restart after end-day)
      existingRecord.startDayTime = startTime;
      existingRecord.endDayTime = null;
      existingRecord.startDayLocation = startLocation;
      existingRecord.workLocationType = workLocationType;
      existingRecord.locationVerificationStatus = locationResult.verificationStatus;
      existingRecord.locationVerificationReason = locationResult.reason;
      existingRecord.locationDistanceFromOffice = locationResult.distance;
      existingRecord.notes = notes || existingRecord.notes;
      existingRecord.deviceInfo = startDeviceInfo;
      await existingRecord.save();
    } else {
      // Create new record with branch from header or user
      const selectedBranch = req.headers['x-branch'] || req.query.branch || req.user?.branch || 'blackhole_mumbai';
      existingRecord = new Attendance({
        user: userId,
        date: today,
        startDayTime: startTime,
        startDayLocation: startLocation,
        workLocationType,
        locationVerificationStatus: locationResult.verificationStatus,
        locationVerificationReason: locationResult.reason,
        locationDistanceFromOffice: locationResult.distance,
        notes,
        deviceInfo: startDeviceInfo,
        officeHours: 0,
        remoteHours: 0,
        branch: selectedBranch,
        source: 'StartDay',
        activities: [{
          type: 'StartDay',
          timestamp: startTime,
          location: startLocation,
          source: 'StartDay'
        }]
      });
      await existingRecord.save();
    }

    console.log(`User ${userId} started work day (${workLocationType}; ${locationResult.verificationStatus})`);
    
    return res.status(200).json({
      success: true,
      message: locationResult.verificationStatus === 'Pending'
        ? 'Attendance recorded. Location verification pending.'
        : locationResult.classification === 'Office'
          ? 'Office location verified — Blackhole Infiverse LLP.'
          : 'Remote location verified.',
      workLocationType,
      locationVerificationStatus: locationResult.verificationStatus,
      attendance: existingRecord,
      startTime: existingRecord.startDayTime
    });
  } catch (error) {
    console.error('Simple start route error:', error);
    return res.status(500).json({
      error: 'Failed to start work day',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Enhanced Start Day; the backend owns location classification.
router.post('/start-day/:userId', auth, async (req, res) => {
  try {
    const { userId } = req.params;
    const {
      latitude,
      longitude,
      accuracy,
      timestamp,
      workFromHome,
      deviceInfo,
      monitoringConsent = false,
      deviceId: explicitDeviceId,
      previousDayProgressReason
    } = req.body;
    const rawReading = { latitude, longitude, accuracy, timestamp };
    // Exact device location is mandatory: no approximate/IP fallback. This
    // runs before every other start-day check so the employee always sees
    // the permission error first — unless the office network attests for a
    // PC that has no GPS hardware (Tier 1), or the client asked for the
    // network attestation that proves a WFH day on a PC with no GPS.
    const resolvedStart = await resolveStartReading(rawReading, getClientIp(req), {
      allowNetworkAttestation: req.body?.allowNetworkAttestation === true
    });
    const reading = resolvedStart.reading;
    if (resolvedStart.rejection) {
      return res.status(400).json(resolvedStart.rejection);
    }
    const locationResult = applyStartAttestation(
      geolocationService.classifyLocation(reading),
      resolvedStart
    );
    
    // Verify user authorization
    if (!await canAccessEmployeeAttendance(req, userId)) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const clientDeviceType = (deviceInfo?.deviceType || '').toLowerCase();
    const isDesktop = clientDeviceType === 'desktop' || (!/mobile|android|iphone|ipad/i.test(req.headers['user-agent'] || ''));

    // A laptop/PC workday requires a signed-in V1 desktop agent with a fresh
    // heartbeat. Phone workdays can start without an agent.
    if (isDesktop) {
      let agentOnline = false;
      let outdatedAgent = null;
      try {
        const agentUser = await User.findById(userId).select('agentInstalled agentLastSeen agentVersion').lean();
        const lastSeenMs = agentUser?.agentLastSeen ? new Date(agentUser.agentLastSeen).getTime() : NaN;
        agentOnline = Boolean(
          agentUser?.agentInstalled && Number.isFinite(lastSeenMs) && Date.now() - lastSeenMs < 2 * 60 * 1000
        );
        // Mandatory minimum-version enforcement: an outdated agent may not
        // start a monitored day. The agent is told to update first.
        if (agentOnline && agentUser?.agentVersion) {
          try {
            const { evaluateAgentVersion } = require('../utils/agentRelease');
            const release = await evaluateAgentVersion(agentUser.agentVersion);
            if (release.update_required) outdatedAgent = release;
          } catch (releaseErr) {
            console.warn(`⚠️ Non-fatal: release policy check failed for user ${userId}:`, releaseErr.message);
          }
        }
      } catch (agentErr) {
        console.warn(`⚠️ Non-fatal: Could not verify V1 agent for user ${userId}:`, agentErr.message);
      }

      if (outdatedAgent) {
        return res.status(403).json({
          error: `Your desktop agent (v${outdatedAgent.installed_version}) is below the minimum supported version (v${outdatedAgent.minimum_supported_version}). Update the agent, then retry.`,
          code: 'UPDATE_REQUIRED',
          update: outdatedAgent
        });
      }

      if (!agentOnline) {
        return res.status(400).json({
          error: 'Desktop agent is required to start your workday on a laptop/PC. Open the Niyantran desktop agent, sign in, then retry. You can start your day on a phone without the agent.',
          code: 'AGENT_REQUIRED'
        });
      }
    }

    if (workFromHome === true && locationResult.classification === 'Office') {
      return res.status(400).json({
        error: 'Your verified location is inside the office geofence and cannot be changed to remote.',
        code: 'LOCATION_CLASSIFICATION_OVERRIDE'
      });
    }
    if (officeIpBlocksOfficeStart(req, locationResult.classification)) {
      return res.status(400).json(OFFICE_IP_REQUIRED_RESPONSE);
    }
    const observedIp = getClientIp(req);

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    // Check if user has already started day
    const existingRecord = await Attendance.findOne({
      user: userId,
      date: today
    });
    
    // Only block if day is started AND not ended yet
    if (existingRecord && existingRecord.startDayTime && !existingRecord.endDayTime) {
      return res.status(400).json({ 
        error: 'Day already started',
        startTime: existingRecord.startDayTime,
        code: 'DAY_ALREADY_STARTED'
      });
    }

    // Require explanation if employee missed updating daily progress on their previous working day
    const prevProgressCheck = await validateAndRecordMissedProgressReason({
      userId,
      reason: previousDayProgressReason
    });
    if (!prevProgressCheck.ok) {
      return res.status(400).json({
        success: false,
        error: prevProgressCheck.error,
        code: prevProgressCheck.code,
        previousWorkDate: prevProgressCheck.previousWorkDate,
        previousDateLabel: prevProgressCheck.previousDateLabel,
        minLength: prevProgressCheck.minLength
      });
    }
    
    const startTime = new Date();
    const startLocation = await getStartLocationDetails(reading, locationResult, resolvedStart);
    let workLocationType = resolvePendingWorkMode(locationResult.classification, observedIp);
    // An explicit Work From Home choice is recorded as Remote; it never
    // overrides a verified Office reading (rejected above).
    if (workFromHome === true && workLocationType !== 'Office') {
      workLocationType = 'Remote';
    }
    const startDeviceInfo = {
      userAgent: req.headers['user-agent'] || null,
      ipAddress: observedIp || null,
      deviceType: clientDeviceType === 'mobile' ? 'Mobile' : 'Desktop',
      // Evidence for an office-network attested start (no GPS hardware).
      ...(resolvedStart.attested
        ? { officeNetworkAttested: true, locationSource: 'office_network' }
        : { locationSource: resolvedStart.source || 'device' }),
      ...(req.body?.deviceInfo?.network?.ssid
        ? { networkSsid: String(req.body.deviceInfo.network.ssid).slice(0, 64) }
        : {})
    };

    // Create or update attendance record
    let attendanceRecord;
    
    if (existingRecord) {
      // Update existing record (restart after end-day)
      existingRecord.startDayTime = startTime;
      existingRecord.endDayTime = undefined; // Clear end time for new work session
      existingRecord.hoursWorked = 0;
      existingRecord.overtimeHours = 0;
      existingRecord.breakTime = 0;
      existingRecord.startDayLocation = startLocation;
      existingRecord.workLocationType = workLocationType;
      existingRecord.locationVerificationStatus = locationResult.verificationStatus;
      existingRecord.locationVerificationReason = locationResult.reason;
      existingRecord.locationDistanceFromOffice = locationResult.distance;
      existingRecord.isPresent = true;
      existingRecord.source = 'StartDay';
      existingRecord.spamStatus = 'Valid';
      existingRecord.autoEnded = false;
      existingRecord.deviceInfo = startDeviceInfo;
      attendanceRecord = existingRecord;
      await attendanceRecord.save();
    } else {
      // Create new Attendance with branch
      const selectedBranch = req.headers['x-branch'] || req.query.branch || req.user?.branch || 'blackhole_mumbai';
      attendanceRecord = new Attendance({
        user: userId,
        date: today,
        startDayTime: startTime,
        startDayLocation: startLocation,
        workLocationType,
        locationVerificationStatus: locationResult.verificationStatus,
        locationVerificationReason: locationResult.reason,
        locationDistanceFromOffice: locationResult.distance,
        isPresent: true,
        source: 'StartDay',
        spamStatus: 'Valid',
        autoEnded: false,
        deviceInfo: startDeviceInfo,
        branch: selectedBranch
      });
      await attendanceRecord.save();
    }

    // Now handle DailyAttendance
    const existingDailyRecord = await DailyAttendance.findOne({
      user: userId,
      date: today
    });

    let dailyRecord;
    if (existingDailyRecord) {
      existingDailyRecord.startDayTime = startTime;
      existingDailyRecord.startDayLocation = startLocation;
      existingDailyRecord.workLocationType = workLocationType;
      existingDailyRecord.locationVerificationStatus = locationResult.verificationStatus;
      existingDailyRecord.locationVerificationReason = locationResult.reason;
      existingDailyRecord.locationDistanceFromOffice = locationResult.distance;
      existingDailyRecord.isPresent = true;
      existingDailyRecord.status = 'Present';
      existingDailyRecord.source = 'StartDay';
      existingDailyRecord.spamStatus = 'Valid';
      existingDailyRecord.autoEnded = false;
      dailyRecord = existingDailyRecord;
    } else {
      // Create new daily record
      dailyRecord = new DailyAttendance({
        user: userId,
        date: today,
        startDayTime: startTime,
        startDayLocation: startLocation,
        workLocationType: workLocationType,
        locationVerificationStatus: locationResult.verificationStatus,
        locationVerificationReason: locationResult.reason,
        locationDistanceFromOffice: locationResult.distance,
        isPresent: true,
        status: 'Present',
        source: 'StartDay',
        spamStatus: 'Valid',
        autoEnded: false
      });
    }
    
    await dailyRecord.save();

    // Seed the V1 device handover state for this workday. Starting on a phone
    // does not require an agent; starting on a laptop/PC requires the V1 agent
    // (enforced by the web dialog), so the agent is the initial owner there.
    try {
      const startDeviceType = isDesktop ? 'Desktop' : 'Mobile';
      const startedAt = new Date();
      await DeviceSession.findOneAndUpdate(
        { user: userId, date: today },
        {
          $set: {
            user: userId,
            date: today,
            attendanceId: String(attendanceRecord._id),
            startDayTime: startTime,
            activeDevice: {
              deviceType: startDeviceType,
              deviceId: explicitDeviceId || deviceInfo?.deviceId || null,
              label: startDeviceType === 'Desktop' ? 'Laptop / PC' : 'Mobile Phone',
              agentVersion: null,
              switchedAt: startedAt
            }
          },
          $setOnInsert: { history: [] }
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
    } catch (deviceSessionError) {
      console.warn('Could not seed device session:', deviceSessionError.message);
    }

    // V1 desktop-agent presence only. No V2 monitoring session is created.
    const monitoringSession = null;
    let monitoringStatus = 'Disconnected / Not Monitored';

    attendanceRecord.monitoringConsent = Boolean(monitoringConsent);
    dailyRecord.monitoringConsent = Boolean(monitoringConsent);
    attendanceRecord.activeSessionId = null;
    dailyRecord.activeSessionId = null;

    try {
      const agentUser = await User.findById(userId).select('agentInstalled agentLastSeen').lean();
      const lastSeenMs = agentUser?.agentLastSeen ? new Date(agentUser.agentLastSeen).getTime() : NaN;
      const agentOnline = Boolean(
        agentUser?.agentInstalled && Number.isFinite(lastSeenMs) && Date.now() - lastSeenMs < 2 * 60 * 1000
      );
      // The Attendance/DailyAttendance enum only allows 'Active' or
      // 'Disconnected / Not Monitored'. A fresh V1 agent heartbeat means
      // telemetry is flowing, so the workday counts as actively monitored.
      // Writing any other label here fails schema validation and aborts
      // Start Day with a 500 (e.g. "not a valid enum value").
      if (agentOnline) monitoringStatus = 'Active';
    } catch (agentErr) {
      console.warn(`⚠️ Non-fatal: Could not read V1 agent status for user ${userId}:`, agentErr.message);
    }

    // The day is already persisted above — a status-label write failure must
    // never block Start Day, so these saves are non-fatal.
    attendanceRecord.monitoringStatus = monitoringStatus;
    dailyRecord.monitoringStatus = monitoringStatus;
    try {
      await attendanceRecord.save();
      await dailyRecord.save();
    } catch (statusErr) {
      console.warn('⚠️ Non-fatal: Could not persist monitoring status:', statusErr.message);
    }

    // Keep WorkSession in sync so pause/resume and live timer always use a clean session for today
    try {
      const WorkSession = require('../models/WorkSession');
      let workSession = await WorkSession.findOne({
        employee: userId,
        date: {
          $gte: today,
          $lt: new Date(today.getTime() + 24 * 60 * 60 * 1000)
        }
      });

      if (workSession) {
        workSession.startTime = startTime;
        workSession.startDayTime = startTime;
        workSession.endTime = undefined;
        workSession.endDayTime = undefined;
        workSession.pausedAt = undefined;
        workSession.resumedAt = undefined;
        workSession.totalBreakTime = 0;
        workSession.status = 'active';
        workSession.workLocation = workLocationType;
        workSession.startLocation = startLocation;
      } else {
        workSession = new WorkSession({
          employee: userId,
          date: today,
          startTime,
          startDayTime: startTime,
          targetHours: 8,
          status: 'active',
          totalBreakTime: 0,
          workLocation: workLocationType,
          startLocation
        });
      }
      await workSession.save();
    } catch (wsErr) {
      console.warn(`⚠️ Non-fatal: Failed to sync WorkSession on start-day for user ${userId}:`, wsErr.message);
    }
    
    // Safely update today's aim with work location if it exists (don't create default aims)
    try {
      const Aim = require('../models/Aim');
      let todayAim = await Aim.findOne({
        user: userId,
        date: {
          $gte: today,
          $lt: new Date(today.getTime() + 24 * 60 * 60 * 1000)
        }
      });
      
      if (todayAim) {
        // Update existing aim with work location
        todayAim.workLocation = workLocationType;
        await todayAim.save();
        console.log(`🏢 Updated aim work location to ${workLocationType} for user ${userId}`);
      } else {
        console.log(`📝 No aim found for user ${userId} - user should set their own aim`);
      }
    } catch (aimErr) {
      console.warn(`⚠️ Non-fatal: Failed to sync workLocation to Aim for user ${userId}:`, aimErr.message);
    }
    
    // Emit socket event
    if (req.io) {
      req.io.emit('attendance:day-started', {
        userId,
        startTime,
        location: { address: startLocation.address },
        workLocationType,
        locationVerificationStatus: locationResult.verificationStatus,
        monitoringStatus,
        monitoringConsent: Boolean(monitoringConsent),
        activeSessionId: attendanceRecord.activeSessionId || null
      });
    }

    // KARMA: runtime milestone — day started
    signalNormalActivity(String(userId)).catch(() => {});

    const aimStatus = await checkTodayAimStatus(userId).catch(() => ({
      hasAimToday: false,
      aimReminder: true,
      aimReminderMessage: "Day started! Please set your Aim for today in the Set Aims tab."
    }));

    res.json({
      success: true,
      message: locationResult.verificationStatus === 'Pending'
        ? 'Attendance recorded. Location verification pending.'
        : locationResult.classification === 'Office'
          ? 'Office location verified — Blackhole Infiverse LLP.'
          : 'Remote location verified.',
      startTime,
      attendanceId: attendanceRecord._id,
      location: startLocation,
      workLocationType,
      locationVerificationStatus: locationResult.verificationStatus,
      locationVerificationReason: locationResult.reason,
      attendance: attendanceRecord,
      workday: dailyRecord,
      monitoringConsent: Boolean(monitoringConsent),
      monitoringStatus,
      monitoringSession,
      hasAimToday: aimStatus.hasAimToday,
      aimReminder: aimStatus.aimReminder,
      aimReminderMessage: aimStatus.aimReminder ? aimStatus.aimReminderMessage : null,
      previousDayReasonRecorded: Boolean(prevProgressCheck.recordedReason),
      distanceFromOffice: locationResult.distance
    });
    
  } catch (error) {
    console.error('❌ Start day error for user', req.params?.userId || 'unknown', ':', error);
    console.error('Error stack:', error.stack);
    res.status(500).json({ 
      error: error.message || 'Failed to start day',
      details: error.message,
      code: 'START_DAY_FAILED'
    });
  }
});

router.post('/retry-location/:userId', auth, async (req, res) => {
  try {
    const { userId } = req.params;
    if (!await canAccessEmployeeAttendance(req, userId)) {
      return res.status(403).json({ error: 'Not authorized for this employee attendance record' });
    }

    const locationType = req.body.locationType || 'StartDay';
    if (!['StartDay', 'EndDay'].includes(locationType)) {
      return res.status(400).json({ error: 'locationType must be StartDay or EndDay' });
    }
    if (req.body.attendanceId && !mongoose.Types.ObjectId.isValid(req.body.attendanceId)) {
      return res.status(400).json({ error: 'Invalid attendance record ID' });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const recordQuery = locationType === 'EndDay'
      ? {
          user: userId,
          endDayTime: { $exists: true, $ne: null },
          'endDayLocation.verificationStatus': 'Pending',
          ...(req.body.attendanceId ? { _id: req.body.attendanceId } : {})
        }
      : {
          user: userId,
          date: { $gte: today, $lt: tomorrow },
          startDayTime: { $ne: null },
          endDayTime: null,
          locationVerificationStatus: 'Pending',
          ...(req.body.attendanceId ? { _id: req.body.attendanceId } : {})
        };
    const record = await Attendance.findOne(recordQuery).sort({ startDayTime: -1 });

    if (!record) {
      return res.status(404).json({
        error: locationType === 'EndDay'
          ? 'No ended attendance record is pending End Day location verification'
          : 'No open attendance record is pending Start Day location verification'
      });
    }

    const reading = {
      latitude: req.body.latitude,
      longitude: req.body.longitude,
      accuracy: req.body.accuracy,
      timestamp: req.body.timestamp
    };
    const result = geolocationService.classifyLocation(reading);
    const locationDetails = await getClassifiedLocationDetails(reading, result);
    if (locationType === 'EndDay') {
      record.endDayLocation.verificationAttempts =
        record.endDayLocation.verificationAttempts || [];
      record.endDayLocation.verificationAttempts.push(locationDetails);
    } else {
      record.startDayLocation = locationDetails;
      record.workLocationType = resolvePendingWorkMode(result.classification, record.deviceInfo?.ipAddress);
      record.locationVerificationStatus = result.verificationStatus;
      record.locationVerificationReason = result.reason;
      record.locationDistanceFromOffice = result.distance;
    }
    await record.save();

    const dailyRecord = await DailyAttendance.findOne({ user: userId, date: record.date });
    if (dailyRecord) {
      if (locationType === 'EndDay') {
        dailyRecord.endDayLocation = record.endDayLocation;
      } else {
        dailyRecord.startDayLocation = locationDetails;
        dailyRecord.workLocationType = record.workLocationType;
        dailyRecord.locationVerificationStatus = result.verificationStatus;
        dailyRecord.locationVerificationReason = result.reason;
        dailyRecord.locationDistanceFromOffice = result.distance;
      }
      await dailyRecord.save();
    }

    if (result.verificationStatus === 'Verified' && locationType === 'StartDay') {
      const WorkSession = require('../models/WorkSession');
      await WorkSession.updateOne(
        { employee: userId, startDayTime: record.startDayTime },
        { $set: { workLocation: result.classification, startLocation: locationDetails } }
      );
      await require('../models/Aim').updateOne(
        { user: userId, date: { $gte: today, $lt: tomorrow } },
        { $set: { workLocation: result.classification } }
      );
    }

    const verificationStatus = locationType === 'EndDay'
      ? record.endDayLocation.verificationStatus
      : result.verificationStatus;
    return res.status(verificationStatus === 'Pending' ? 202 : 200).json({
      success: true,
      locationType,
      workLocationType: record.workLocationType,
      endDayLocation: locationType === 'EndDay' ? record.endDayLocation : undefined,
      locationVerificationStatus: verificationStatus,
      locationVerificationReason: locationType === 'EndDay'
        ? record.endDayLocation.verificationReason
        : result.reason,
      verificationAttemptStatus: result.verificationStatus,
      message: locationType === 'EndDay'
        ? result.verificationStatus === 'Pending'
          ? 'Location accuracy is insufficient. End Day verification remains pending.'
          : 'Retry captured. The original End Day location remains pending admin review.'
        : result.verificationStatus === 'Pending'
          ? 'Location accuracy is insufficient. Retrying or review is required.'
          : result.classification === 'Office'
            ? 'Office location verified — Blackhole Infiverse LLP.'
            : 'Remote location verified.'
    });
  } catch (error) {
    console.error('Location verification retry failed:', error);
    return res.status(500).json({ error: 'Failed to retry location verification' });
  }
});

router.get('/location-verification/pending', auth, floorManagerOrAboveAuth, async (req, res) => {
  try {
    const actor = await User.findById(req.user.id).select('tenantId').lean();
    if (!actor?.tenantId) {
      return res.status(403).json({ error: 'Tenant scope is required to review attendance locations' });
    }

    const employees = await User.find({ tenantId: actor.tenantId }).select('_id').lean();
    const records = await Attendance.find({
      user: { $in: employees.map((employee) => employee._id) },
      $or: [
        { locationVerificationStatus: 'Pending' },
        { 'endDayLocation.verificationStatus': 'Pending' }
      ]
    })
      .select('_id user date startDayTime endDayTime workLocationType locationVerificationReason startDayLocation endDayLocation')
      .populate('user', 'name employeeId')
      .sort({ date: -1, startDayTime: -1 })
      .lean();

    return res.json({
      success: true,
      records: records.flatMap((record) => {
        const pendingLocations = [];
        if (record.locationVerificationStatus === 'Pending') {
          pendingLocations.push({
            locationType: 'StartDay',
            workLocationType: record.workLocationType,
            locationVerificationStatus: record.locationVerificationStatus,
            locationVerificationReason: record.locationVerificationReason,
            location: record.startDayLocation?.displayLocation || record.startDayLocation?.address
          });
        }
        if (record.endDayLocation?.verificationStatus === 'Pending') {
          pendingLocations.push({
            locationType: 'EndDay',
            workLocationType: record.endDayLocation.classification,
            locationVerificationStatus: record.endDayLocation.verificationStatus,
            locationVerificationReason: record.endDayLocation.verificationReason,
            location: record.endDayLocation.displayLocation || record.endDayLocation.address,
            verificationAttempts: record.endDayLocation.verificationAttempts || []
          });
        }
        return pendingLocations.map((location) => ({
          id: record._id,
          user: record.user,
          date: record.date,
          startDayTime: record.startDayTime,
          endDayTime: record.endDayTime,
          ...location,
          location: location.location || 'Location verification pending'
        }));
      })
    });
  } catch (error) {
    console.error('Pending location review query failed:', error);
    return res.status(500).json({ error: 'Failed to load pending location reviews' });
  }
});

router.patch('/:recordId/location-classification', auth, floorManagerOrAboveAuth, async (req, res) => {
  try {
    const { recordId } = req.params;
    const { classification, reason, locationType = 'StartDay' } = req.body;
    if (!['StartDay', 'EndDay'].includes(locationType)) {
      return res.status(400).json({ error: 'locationType must be StartDay or EndDay' });
    }
    if (!['Office', 'Remote'].includes(classification) ||
        typeof reason !== 'string' || reason.trim().length < 10 || reason.trim().length > 500) {
      return res.status(400).json({
        error: 'Classification must be Office or Remote and the reason must be 10-500 characters'
      });
    }

    if (!mongoose.Types.ObjectId.isValid(recordId)) {
      return res.status(400).json({ error: 'Invalid attendance record ID' });
    }
    const record = await Attendance.findById(recordId);
    if (!record) return res.status(404).json({ error: 'Attendance record not found' });
    if (!await canAccessEmployeeAttendance(req, record.user)) {
      return res.status(403).json({ error: 'Not authorized for this employee attendance record' });
    }

    if (locationType === 'EndDay' && (!record.endDayTime || !record.endDayLocation)) {
      return res.status(400).json({ error: 'End Day location is not available for correction' });
    }

    const previousClassification = locationType === 'EndDay'
      ? record.endDayLocation.classification || 'Pending'
      : record.workLocationType || 'Pending';
    const auditEntry = {
      locationType,
      previousClassification,
      classification,
      reason: reason.trim(),
      updatedBy: req.user.id,
      updatedAt: new Date()
    };
    if (locationType === 'EndDay') {
      const displayLocation = classification === 'Office'
        ? geolocationService.officeName
        : record.endDayLocation.address && record.endDayLocation.address !== 'Location verification pending'
          ? record.endDayLocation.address
          : 'Remote location';
      record.endDayLocation.classification = classification;
      record.endDayLocation.verificationStatus = 'Verified';
      record.endDayLocation.verificationReason = 'ADMIN_CORRECTED';
      record.endDayLocation.address = displayLocation;
      record.endDayLocation.displayLocation = displayLocation;
    } else {
      record.workLocationType = classification;
      record.locationVerificationStatus = 'Verified';
      record.locationVerificationReason = 'ADMIN_CORRECTED';
    }
    record.locationClassificationAudit.push(auditEntry);
    await record.save();

    const dailyRecord = await DailyAttendance.findOne({ user: record.user, date: record.date });
    if (dailyRecord) {
      if (locationType === 'EndDay') {
        dailyRecord.endDayLocation = record.endDayLocation;
      } else {
        dailyRecord.workLocationType = classification;
        dailyRecord.locationVerificationStatus = 'Verified';
        dailyRecord.locationVerificationReason = 'ADMIN_CORRECTED';
      }
      dailyRecord.locationClassificationAudit.push(auditEntry);
      await dailyRecord.save();
    }

    const WorkSession = require('../models/WorkSession');
    if (locationType === 'EndDay') {
      await WorkSession.updateOne(
        { employee: record.user, startDayTime: record.startDayTime },
        { $set: { endLocation: record.endDayLocation } }
      );
    } else {
      await WorkSession.updateOne(
        { employee: record.user, startDayTime: record.startDayTime },
        { $set: { workLocation: classification } }
      );
      await require('../models/Aim').updateOne(
        { user: record.user, date: record.date },
        { $set: { workLocation: classification } }
      );
    }

    return res.json({
      success: true,
      locationType,
      ...(locationType === 'StartDay'
        ? { workLocationType: classification }
        : { endDayWorkLocationType: classification, endDayLocation: record.endDayLocation }),
      locationVerificationStatus: 'Verified',
      message: 'Location classification corrected and audited.'
    });
  } catch (error) {
    console.error('Admin location classification correction failed:', error);
    return res.status(500).json({ error: 'Failed to correct location classification' });
  }
});

// 🔧 FIXED: Enhanced end day with ONLY progress validation (aim validation removed)
router.post('/end-day/:userId', auth, async (req, res) => {
  try {
    const { userId } = req.params;
    const { latitude, longitude, accuracy, timestamp, notes } = req.body;

    // Verify user authorization
    if (!await canAccessEmployeeAttendance(req, userId)) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const hasLocationReading = [latitude, longitude, accuracy, timestamp]
      .some((value) => value !== undefined && value !== null);
    const endReading = hasLocationReading ? { latitude, longitude, accuracy, timestamp } : null;
    const endLocationResult = geolocationService.classifyLocation(endReading);
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    
    // Find most recent open/unended attendance session for this user (supports overnight sessions across midnight)
    let attendanceRecord = await Attendance.findOne({
      user: userId,
      startDayTime: { $exists: true, $ne: null },
      $or: [{ endDayTime: { $exists: false } }, { endDayTime: null }]
    }).sort({ startDayTime: -1 });
    
    if (!attendanceRecord || !attendanceRecord.startDayTime) {
      const endedRecord = await Attendance.findOne({
        user: userId,
        startDayTime: {
          $gte: new Date(today.getTime() - 18 * 60 * 60 * 1000),
          $exists: true,
          $ne: null
        },
        endDayTime: { $exists: true, $ne: null }
      }).sort({ startDayTime: -1 }).select('endDayTime');
      if (endedRecord) {
        return res.status(400).json({
          error: 'Day already ended',
          endTime: endedRecord.endDayTime,
          code: 'DAY_ALREADY_ENDED'
        });
      }
      return res.status(400).json({ 
        error: 'Day not started yet. Please start your day first.',
        code: 'DAY_NOT_STARTED'
      });
    }

    const endTime = new Date();
    const endLocation = await getClassifiedLocationDetails(endReading, endLocationResult);
    
    // =====================================
    // MANDATORY VALIDATIONS BEFORE END DAY
    // =====================================
    
    // ✅ ONLY CHECK PROGRESS - AIM VALIDATION REMOVED
    const sessionDate = attendanceRecord.date ? new Date(attendanceRecord.date) : new Date(attendanceRecord.startDayTime || today);
    sessionDate.setHours(0, 0, 0, 0);
    const sessionDateEnd = new Date(sessionDate);
    sessionDateEnd.setDate(sessionDateEnd.getDate() + 1);

    const Progress = require('../models/Progress');
    let hasProgressContent = true;
    let todayProgress = null;
    try {
      const r = await findDailyProgressStatus(
        Progress,
        userId,
        [attendanceRecord.date, attendanceRecord.startDayTime]
      );
      hasProgressContent = r.hasProgressContent;
      todayProgress = r.todayProgress;
    } catch (e) {
      console.warn('findDailyProgressStatus failed:', e.message);
    }
    
    // Check progress status without blocking End Day (prevents bloated 20+h sessions; missed progress is prompted next Start Day)
    if (!hasProgressContent) {
      console.log(`ℹ️ User ${userId} ending day without daily progress - allowing End Day with reminder`);
    }
    
    // 🎯 Get aim for reference but don't block end-day if not completed
    const Aim = require('../models/Aim');
    const todayAim = await Aim.findOne({
      user: userId,
      date: {
        $gte: sessionDate,
        $lt: sessionDateEnd
      }
    });
    
    console.log(`✅ Progress validation passed for user ${userId} - Progress: ${hasProgressContent ? 'Yes' : 'No'} (notes: ${!!todayProgress?.notes}, achievements: ${!!todayProgress?.achievements}, blockers: ${!!todayProgress?.blockers}), Aim: ${todayAim?.completionStatus || 'No aim set'}`);
    
    // =====================================
    // PROCEED WITH END DAY
    // =====================================
    
    // Calculate detailed working hours BEFORE saving with negative hours guard
    const startTime = attendanceRecord.startDayTime;
    const totalMilliseconds = endTime - startTime;
    const hoursWorked = Math.max(0, totalMilliseconds / (1000 * 60 * 60));

    // 🔧 FETCH WORK SESSION TO GET BREAK TIME
    const WorkSession = require('../models/WorkSession');
    const workSession = await WorkSession.findOne({
      employee: userId,
      date: { $gte: sessionDate, $lt: sessionDateEnd }
    });
    
    let breakTimeMinutes = 0;
    if (workSession) {
      if (workSession.status === 'paused' && workSession.pausedAt) {
        const ongoingPauseMinutes = Math.max(0, Math.floor((endTime - new Date(workSession.pausedAt)) / (1000 * 60)));
        workSession.totalBreakTime = (workSession.totalBreakTime || 0) + ongoingPauseMinutes;
      }
      breakTimeMinutes = workSession.totalBreakTime || 0;
    }

    const standardHours = 8;
    const overtimeHours = hoursWorked > standardHours
      ? Math.round((hoursWorked - standardHours) * 100) / 100
      : 0;
    const attendanceUpdate = {
      endDayTime: endTime,
      endDayLocation: endLocation,
      hoursWorked: Math.round(hoursWorked * 100) / 100,
      breakTime: breakTimeMinutes,
      isPresent: true,
      overtimeHours,
      isVerified: true,
      approvalStatus: 'Auto-Approved',
      spamStatus: 'Valid',
      autoEnded: false,
      dailyProgressCompleted: Boolean(hasProgressContent),
      progressReminderSent: !hasProgressContent
    };
    if (notes) attendanceUpdate.employeeNotes = notes;

    const completedAttendance = await Attendance.findOneAndUpdate(
      {
        _id: attendanceRecord._id,
        $or: [{ endDayTime: { $exists: false } }, { endDayTime: null }]
      },
      { $set: attendanceUpdate },
      { new: true, runValidators: true }
    );
    if (!completedAttendance) {
      const endedRecord = await Attendance.findById(attendanceRecord._id).select('endDayTime').lean();
      return res.status(400).json({
        error: 'Day already ended',
        endTime: endedRecord?.endDayTime || null,
        code: 'DAY_ALREADY_ENDED'
      });
    }
    attendanceRecord = completedAttendance;

    if (workSession) {
      workSession.status = 'completed';
      workSession.endTime = endTime;
      workSession.endDayTime = endTime;
      workSession.pausedAt = null;
      workSession.endLocation = endLocation;
      await workSession.save().catch((err) => {
        console.warn(`⚠️ Non-fatal: Failed to complete WorkSession on end-day for ${userId}:`, err.message);
      });
      console.log(`⏸️ Found ${breakTimeMinutes} minutes of break time for user ${userId}`);
    }
    
    // Update DailyAttendance record as well
    const DailyAttendance = require('../models/DailyAttendance');
    let dailyRecord = await DailyAttendance.findOne({
      user: userId,
      date: sessionDate
    });
    if (!dailyRecord) {
      dailyRecord = await DailyAttendance.findOne({
        user: userId,
        date: { $gte: sessionDate, $lt: sessionDateEnd }
      });
    }
    
    if (dailyRecord) {
      dailyRecord.endDayTime = endTime;
      dailyRecord.endDayLocation = endLocation;
      dailyRecord.totalHoursWorked = Math.round(hoursWorked * 100) / 100;
      dailyRecord.regularHours = Math.min(hoursWorked, standardHours);
      dailyRecord.overtimeHours = hoursWorked > standardHours ? Math.round((hoursWorked - standardHours) * 100) / 100 : 0;
      dailyRecord.breakTime = breakTimeMinutes; // Set break time from work session
      dailyRecord.isPresent = true;
      dailyRecord.status = 'Present';
      dailyRecord.dailyProgressCompleted = Boolean(hasProgressContent);
      dailyRecord.progressReminderSent = !hasProgressContent;
      dailyRecord.dailyAimCompleted = todayAim ? (todayAim.completionStatus !== 'Pending') : false;
      dailyRecord.aimCompletionStatus = todayAim?.completionStatus || 'Not Set';
      dailyRecord.aimCompletionComment = todayAim?.completionComment || '';
      dailyRecord.spamStatus = 'Valid'; // Normal end-day flow - not spam
      dailyRecord.autoEnded = false;
      
      await dailyRecord.save();
    }

    // End-of-day summary for the employee: what they worked, how much of it
    // was idle, and the payable figure after the daily 1-hour idle
    // concession — the exact equation the salary calculation and the
    // monitoring report's Actual Working Hours column use. Idle comes from
    // the canonical monitoring evaluator over this day's telemetry (the same
    // number the Daily View shows), keyed to this attendance date; with no
    // monitoring data there is no deduction at all.
    let idleMinutesToday = 0;
    try {
      const canonicalIdle = await canonicalIdleByEmployeeDay(
        [userId],
        sessionDate,
        new Date(sessionDateEnd.getTime() - 1),
        { dateKeyFn: dateKey }
      );
      const dayIdle = canonicalIdle.get(`${userId}|${dateKey(sessionDate)}`);
      idleMinutesToday = dayIdle ? dayIdle.idleSeconds / 60 : 0;
    } catch (idleErr) {
      console.warn('⚠️ Could not load idle time for end-day summary:', idleErr.message);
    }
    const idleGrace = applyIdleGrace(hoursWorked, idleMinutesToday);
    // 8h regular / 1.5x overtime, split from the SAME payable figure the
    // salary engine prices — so the overtime reported at end of day is the
    // overtime that later appears in Salary Management.
    const daySplit = splitHours(idleGrace.actualHours);
    const workSummary = {
      workedHours: Math.round(hoursWorked * 100) / 100,
      idleMinutes: idleMinutesToday,
      graceMinutes: idleGrace.graceMinutes,
      countedIdleMinutes: idleGrace.countedIdleMinutes,
      idleDeductionHours: idleGrace.idleDeductionHours,
      actualHours: idleGrace.actualHours,
      regularHours: daySplit.regularHours,
      overtimeHours: daySplit.overtimeHours,
      overtimeMultiplier: 1.5,
      targetHours: 8,
      meetsTarget: idleGrace.actualHours >= 8,
      comparison: idleGrace.actualHours >= 8 ? 'at-or-above-target' : 'below-target'
    };

    // Close the device handover state so the agent stops tracking this workday.
    try {
      await DeviceSession.findOneAndUpdate(
        { user: userId, attendanceId: String(attendanceRecord._id) },
        { $set: { activeDevice: { deviceType: null, deviceId: null, label: null, agentVersion: null, switchedAt: null } } }
      );
    } catch (deviceSessionError) {
      console.warn('Could not close device session:', deviceSessionError.message);
    }

    attendanceRecord.monitoringStatus = 'Disconnected / Not Monitored';
    attendanceRecord.activeSessionId = null;
    await attendanceRecord.save();

    if (dailyRecord) {
      dailyRecord.monitoringStatus = 'Disconnected / Not Monitored';
      dailyRecord.activeSessionId = null;
      await dailyRecord.save();
    }

    // V1 activity data is ingested by the employee agent itself; no V2 report service.
    const dailyReport = {
      reportId: require('crypto').randomUUID(),
      date: sessionDate.toISOString().split('T')[0],
      totalAttendanceHours: attendanceRecord.hoursWorked,
      monitoredHours: 0,
      activeInputHours: 0,
      hardwareIdleHours: 0,
      breakHours: +(breakTimeMinutes / 60).toFixed(2),
      startDayLocation: attendanceRecord.startDayLocation,
      endDayLocation: attendanceRecord.endDayLocation,
      categories: []
    };

    // 3. Emit Socket events
    if (req.io) {
      req.io.emit('attendance:day-ended', {
        userId,
        endTime,
        hoursWorked: attendanceRecord.hoursWorked,
        endDayLocation: attendanceRecord.endDayLocation,
        endDayWorkLocationType: attendanceRecord.endDayLocation?.classification,
        endDayLocationVerificationStatus: attendanceRecord.endDayLocation?.verificationStatus,
        progressCompleted: Boolean(hasProgressContent),
        progressReminder: !hasProgressContent,
        aimCompleted: todayAim ? (todayAim.completionStatus !== 'Pending') : false
      });
    }

    // KARMA: runtime milestone — day ended (zero automated behavioral penalties)
    signalNormalActivity(String(userId)).catch(() => {});

    const reminderMessage = !hasProgressContent
      ? "Reminder: Today's daily progress was not updated. You will be asked for a reason at tomorrow's Start Day."
      : null;

    res.json({
      success: true,
      message: hasProgressContent
        ? `Day ended successfully! You worked ${attendanceRecord.hoursWorked} hours.`
        : `Day ended! You worked ${attendanceRecord.hoursWorked} hours. Reminder: Today's daily progress was not updated.`,
      attendance: attendanceRecord,
      workday: dailyRecord,
      dailyReport,
      workSummary,
      telemetryFlushed: true,
      progressReminder: !hasProgressContent,
      progressCompleted: Boolean(hasProgressContent),
      reminderMessage,
      endDayLocation: attendanceRecord.endDayLocation,
      endDayWorkLocationType: attendanceRecord.endDayLocation?.classification,
      endDayLocationVerificationStatus: attendanceRecord.endDayLocation?.verificationStatus,
      data: {
        endTime,
        startTime: attendanceRecord.startDayTime,
        hoursWorked: attendanceRecord.hoursWorked,
        overtimeHours: attendanceRecord.overtimeHours,
        isOvertime: attendanceRecord.overtimeHours > 0,
        attendanceId: attendanceRecord._id,
        progressReminder: !hasProgressContent,
        reminderMessage,
        validations: {
          progressCompleted: Boolean(hasProgressContent),
          aimCompleted: todayAim ? (todayAim.completionStatus !== 'Pending') : false,
          aimStatus: todayAim?.completionStatus || 'Not Set'
        }
      }
    });

  } catch (error) {
    console.error('End day error:', error);
    res.status(500).json({ 
      error: 'Failed to end day',
      details: error.message 
    });
  }
});

/**
 * AUTO END DAY AT MIDNIGHT - DISABLED
 */
router.post('/auto-end-day-midnight', auth, async (req, res) => {
  return res.status(400).json({
    success: false,
    error: 'Midnight auto-end day is permanently disabled. Work days continue until manually ended by the user.',
    code: 'AUTO_END_DISABLED'
  });
});

/**
 * POST /api/attendance/validate-spam-hours/:recordId
 * Admin validates spam hours - SIMPLE RULE: User gets EXACTLY 8 hours (not more, not less)
 * These 8 hours add to cumulative hours
 */
router.post('/validate-spam-hours/:recordId', auth, floorManagerOrAboveAuth, async (req, res) => {
  try {
    const { recordId } = req.params;
    const { reason } = req.body;

    // Find the attendance record
    const record = await Attendance.findById(recordId).populate('user', 'name email');
    
    if (!record) {
      return res.status(404).json({ error: 'Record not found' });
    }

    if (!record.autoEnded) {
      return res.status(400).json({ error: 'This record was not auto-ended' });
    }

    // SIMPLE LOGIC: Calculate correct hours if endDayTime is missing
    let actualHoursWorked = record.hoursWorked;
    
    if (!record.endDayTime && record.startDayTime) {
      // Record was never properly ended - calculate up to midnight of start day
      const startTime = new Date(record.startDayTime);
      const startDate = new Date(record.date);
      const midnightAfterStart = new Date(startDate);
      midnightAfterStart.setDate(midnightAfterStart.getDate() + 1);
      midnightAfterStart.setHours(0, 0, 0, 0);
      
      actualHoursWorked = (midnightAfterStart - startTime) / (1000 * 60 * 60);
      
      // Update the record with correct end time (midnight)
      record.endDayTime = midnightAfterStart;
      record.hoursWorked = Math.round(actualHoursWorked * 100) / 100;
      
      console.log(`🔧 Fixed missing endDayTime for ${record.user.name}: Hours to midnight: ${record.hoursWorked}h`);
    } else if (record.endDayTime && record.startDayTime) {
      // Recalculate to ensure accuracy
      const startTime = new Date(record.startDayTime);
      const endTime = new Date(record.endDayTime);
      actualHoursWorked = (endTime - startTime) / (1000 * 60 * 60);
      record.hoursWorked = Math.round(actualHoursWorked * 100) / 100;
    }

    // Save original hours before updating
    const originalHours = record.hoursWorked;

    // Determine validated hours:
    // If WFH, max 8h cap applies. If WFO, allow actual worked hours.
    const isWfh = record.workPattern === 'Remote' || record.workLocationType === 'Home';
    const validatedHours = isWfh 
      ? Math.min(8, Math.round(actualHoursWorked * 100) / 100) 
      : Math.round(actualHoursWorked * 100) / 100;
    
    // Detect if this is a midnight span
    const isMidnightSpan = record.spanType === 'MIDNIGHT_SPAN' || 
                           (record.spamReason && record.spamReason.toLowerCase().includes('midnight'));

    // Update record with validated hours
    record.hoursWorked = validatedHours;
    record.overtimeHours = validatedHours > 8 ? Math.round((validatedHours - 8) * 100) / 100 : 0;
    record.spamStatus = 'Valid';
    record.validatedBy = req.user.id;
    record.validatedAt = new Date();
    record.spamReason = reason || (isMidnightSpan 
      ? `Midnight span validated - ${validatedHours}h granted (actual: ${originalHours}h)` 
      : `Admin validated - User gets ${validatedHours} hours (actual: ${originalHours}h)`);
    record.approvalStatus = 'Approved';

    await record.save();

    // Also update DailyAttendance
    const dailyRecord = await DailyAttendance.findOne({
      user: record.user._id,
      date: record.date
    });

    if (dailyRecord) {
      dailyRecord.totalHoursWorked = validatedHours;
      dailyRecord.spamStatus = 'Valid';
      dailyRecord.validatedBy = req.user.id;
      dailyRecord.validatedAt = new Date();
      dailyRecord.spamReason = `Admin validated - Exactly 8 hours granted`;
      await dailyRecord.save();
    }

    console.log(`✅ Admin validated spam record for ${record.user.name}: Granted exactly 8h (actual was: ${originalHours}h)`);

    // KARMA: review outcome — attendance anomaly resolved
    signalNormalActivity(String(record.user._id)).catch(() => {});

    res.json({
      success: true,
      message: `Validated spam record - User gets exactly 8 hours`,
      data: {
        recordId: record._id,
        userName: record.user.name,
        actualHours: originalHours,
        validatedHours: validatedHours,
        rule: 'Spam validation always grants exactly 8 hours',
        validatedBy: req.user.name,
        validatedAt: new Date()
      }
    });

  } catch (error) {
    console.error('Validate spam hours error:', error);
    res.status(500).json({ error: 'Failed to validate spam hours', details: error.message });
  }
});

// Legacy auto-end day endpoint - returns info about new midnight system
router.post('/auto-end-day', auth, async (req, res) => {
  return res.status(400).json({ 
    error: 'Auto end day during work hours is disabled. Work days are auto-ended at midnight if not manually ended.',
    code: 'AUTO_END_DISABLED',
    info: 'Unended work days at midnight go to spam queue for admin validation (max 8 hours)'
  });
});

// OLD AUTO-END DAY CODE (DISABLED):
// router.post('/auto-end-day', auth, async (req, res) => {
//   try {
//     if (!AUTO_END_DAY_ENABLED) {
//       return res.status(400).json({ error: 'Auto end day is disabled' });
//     }

//     const today = new Date();
//     today.setHours(0, 0, 0, 0);

//     // Find all attendance records that started today but haven't ended
//     const activeAttendance = await Attendance.find({
//       date: today,
//       startDayTime: { $exists: true },
//       endDayTime: { $exists: false }
//     }).populate('user', 'name email');

//     const autoEndedUsers = [];
//     const currentTime = new Date();

//     for (const record of activeAttendance) {
//       const hoursWorked = (currentTime - record.startDayTime) / (1000 * 60 * 60);

//       if (hoursWorked >= MAX_WORKING_HOURS) {
//         // Auto end the day
//         record.endDayTime = currentTime;
//         record.employeeNotes = `Auto-ended after ${MAX_WORKING_HOURS} hours of work`;
//         record.autoEnded = true;

//         await record.save();

//         autoEndedUsers.push({
//           userId: record.user._id,
//           userName: record.user.name,
//           hoursWorked: Math.round(hoursWorked * 100) / 100,
//           autoEndTime: currentTime
//         });

//         // Emit socket event
//         if (req.io) {
//           req.io.emit('attendance:auto-day-ended', {
//             userId: record.user._id,
//             userName: record.user.name,
//             endTime: currentTime,
//             hoursWorked: record.hoursWorked,
//             reason: 'Exceeded maximum working hours'
//           });
//         }
//       }
//     }

//     res.json({
//       success: true,
//       message: `Auto-ended ${autoEndedUsers.length} user(s)`,
//       autoEndedUsers,
//       maxWorkingHours: MAX_WORKING_HOURS
//     });

//   } catch (error) {
//     console.error('Auto end day error:', error);
//     res.status(500).json({ error: 'Failed to auto end day' });
//   }
// });

// Get attendance analytics
router.get('/analytics', auth, async (req, res) => {
  try {
    const { startDate, endDate, userId, department } = req.query;
    const branchQuery = getBranchQuery(req);

    const start = startDate ? new Date(startDate) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    // Build match condition with branch filter
    const matchCondition = {
      ...branchQuery,
      date: { $gte: start, $lte: end }
    };

    if (userId) {
      matchCondition.user = new mongoose.Types.ObjectId(userId);
    }

    if (department) {
      const users = await User.find({ department, ...branchQuery }).select('_id');
      matchCondition.user = { $in: users.map(u => u._id) };
    }

    // Get overall statistics
    const stats = await Attendance.getAttendanceStats(start, end, userId);

    // Get daily breakdown
    const dailyStats = await Attendance.aggregate([
      { $match: matchCondition },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$date' } },
          totalEmployees: { $addToSet: '$user' },
          presentCount: { $sum: { $cond: ['$isPresent', 1, 0] } },
          verifiedCount: { $sum: { $cond: ['$isVerified', 1, 0] } },
          leaveCount: { $sum: { $cond: ['$isLeave', 1, 0] } },
          discrepancyCount: { $sum: { $cond: ['$hasDiscrepancy', 1, 0] } },
          avgHours: { $avg: '$hoursWorked' },
          totalOvertimeHours: { $sum: '$overtimeHours' }
        }
      },
      {
        $project: {
          date: '$_id',
          totalEmployees: { $size: '$totalEmployees' },
          presentCount: 1,
          verifiedCount: 1,
          leaveCount: 1,
          discrepancyCount: 1,
          absentCount: { $subtract: [{ $size: '$totalEmployees' }, '$presentCount'] },
          attendanceRate: {
            $multiply: [
              { $divide: ['$presentCount', { $size: '$totalEmployees' }] },
              100
            ]
          },
          avgHours: { $round: ['$avgHours', 2] },
          totalOvertimeHours: { $round: ['$totalOvertimeHours', 2] }
        }
      },
      { $sort: { date: 1 } }
    ]);

    // Get top performers
    const topPerformers = await Attendance.aggregate([
      { $match: matchCondition },
      {
        $group: {
          _id: '$user',
          attendanceRate: {
            $avg: { $cond: ['$isPresent', 100, 0] }
          },
          avgHours: { $avg: '$hoursWorked' },
          totalOvertimeHours: { $sum: '$overtimeHours' },
          discrepancies: { $sum: { $cond: ['$hasDiscrepancy', 1, 0] } }
        }
      },
      { $sort: { attendanceRate: -1, avgHours: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user'
        }
      },
      { $unwind: '$user' },
      {
        $project: {
          name: '$user.name',
          email: '$user.email',
          avatar: '$user.avatar',
          attendanceRate: { $round: ['$attendanceRate', 1] },
          avgHours: { $round: ['$avgHours', 2] },
          totalOvertimeHours: { $round: ['$totalOvertimeHours', 2] },
          discrepancies: 1
        }
      }
    ]);

    res.json({
      success: true,
      data: {
        summary: stats,
        dailyBreakdown: dailyStats,
        topPerformers,
        dateRange: { start, end }
      }
    });

  } catch (error) {
    console.error('Analytics error:', error);
    res.status(500).json({ error: 'Failed to fetch analytics' });
  }
});

// Get user-specific attendance records
router.get('/user/:userId', auth, async (req, res) => {
  try {
    const { userId } = req.params;
    const { startDate, endDate, page = 1, limit = 30 } = req.query;

    // Verify user authorization
    if (!await canAccessEmployeeAttendance(req, userId)) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const start = startDate ? new Date(startDate) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    const skip = (page - 1) * limit;

    const records = await Attendance.find({
      user: userId,
      date: { $gte: start, $lte: end }
    })
    .sort({ date: -1 })
    .skip(skip)
    .limit(parseInt(limit))
    .populate('leaveReference', 'reason leaveType')
    .populate('approvedBy', 'name');

    const total = await Attendance.countDocuments({
      user: userId,
      date: { $gte: start, $lte: end }
    });

    const stats = await Attendance.getAttendanceStats(start, end, userId);

    res.json({
      success: true,
      data: {
        records,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / limit)
        },
        stats
      }
    });

  } catch (error) {
    console.error('User attendance error:', error);
    res.status(500).json({ error: 'Failed to fetch user attendance' });
  }
});

// Verify attendance for a specific day
router.get('/verify/:userId', auth, async (req, res) => {
  try {
    const { userId } = req.params;
    const { date } = req.query;
    if (!await canAccessEmployeeAttendance(req, userId)) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const targetDate = date ? new Date(date) : new Date();
    targetDate.setHours(0, 0, 0, 0);

    const attendance = await Attendance.findOne({
      user: userId,
      date: targetDate
    }).populate('user', 'name email');

    const [prevMissing, aimStatus] = await Promise.all([
      checkPreviousDayMissingProgress(userId).catch(() => ({ missing: false })),
      checkTodayAimStatus(userId).catch(() => ({ hasAimToday: false, aimReminder: true }))
    ]);

    const extraPromptInfo = {
      previousDayProgressMissing: Boolean(prevMissing.missing),
      previousWorkDate: prevMissing.previousWorkDate || null,
      previousDateLabel: prevMissing.previousDateLabel || null,
      minReasonLength: prevMissing.minLength || 10,
      hasAimToday: Boolean(aimStatus.hasAimToday),
      aimReminder: Boolean(aimStatus.aimReminder),
    };

    if (!attendance) {
      return res.json({
        success: true,
        data: {
          isPresent: false,
          isVerified: false,
          canStartDay: true,
          ...extraPromptInfo,
          message: 'No attendance record found for this date'
        }
      });
    }

    res.json({
      success: true,
      data: {
        ...attendance.toObject(),
        canStartDay: !attendance.startDayTime || Boolean(attendance.endDayTime),
        ...extraPromptInfo,
        statusDisplay: attendance.statusDisplay,
        statusColor: attendance.statusColor
      }
    });

  } catch (error) {
    console.error('Verify attendance error:', error);
    res.status(500).json({ error: 'Failed to verify attendance' });
  }
});

// Reverse geocode a lat/lng into a human-readable address for the start/end-day
// location snapshot. The web app calls this from EnhancedStartEndDay (6 places)
// and LiveAttendanceMap; without this route every caller 404s and the UI can
// only show raw coordinates. Results are cached in-memory (bounded) and the
// provider's raw payload is stripped so it never reaches the browser.
const GEOCODE_CACHE_MAX = 500;
const geocodeCache = new Map();

router.get('/reverse-geocode', auth, async (req, res) => {
  try {
    const latitude = Number(req.query.latitude);
    const longitude = Number(req.query.longitude);
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      return res
        .status(400)
        .json({ success: false, error: 'Valid latitude and longitude query params are required' });
    }

    const key = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
    let address = geocodeCache.get(key);
    if (!address) {
      address = await reverseGeocode(latitude, longitude);
      if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
        geocodeCache.delete(geocodeCache.keys().next().value);
      }
      geocodeCache.set(key, address);
    }

    const { raw, ...data } = address || {};
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Reverse geocode error:', error);
    return res.status(500).json({ success: false, error: 'Reverse geocoding failed' });
  }
});

// Get live attendance data for dashboard
// Authenticate first, then check the requester's current Admin/Manager role.
router.get('/live', auth, requireLiveLocationAccess, async (req, res) => {
  try {
    const { date, department, status } = req.query;
    const targetDate = date ? new Date(date) : new Date();
    const branchQuery = getBranchQuery(req);

    // Set date range for the day
    const startOfDay = new Date(targetDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(targetDate);
    endOfDay.setHours(23, 59, 59, 999);

    // Get all active users filtered by branch
    let userQuery = { isActive: { $ne: false }, ...branchQuery }; // Users who are not explicitly deactivated
    if (department && department !== 'all') {
      userQuery.department = department;
    }
    
    const allUsers = await User.find(userQuery)
      .select('_id name email avatar department employeeId branch')
      .lean();

    console.log(`📊 Found ${allUsers.length} active users for branch: ${branchQuery.branch || 'all'}`);

    // Fetch attendance records for exactly the employees this view lists.
    // Joining on user identity instead of the denormalised record.branch
    // makes the branch scope on the user query above the single source of
    // truth: a start-day record stamped with a different branch header can
    // never make a listed employee look absent.
    const listedUserIds = allUsers.map((user) => user._id);
    const attendance = await Attendance.find({
      user: { $in: listedUserIds },
      date: { $gte: startOfDay, $lte: endOfDay }
    })
      .populate('user', 'name email avatar department employeeId')
      .sort({ updatedAt: 1 })
      .lean();

    console.log(`📊 Found ${attendance.length} attendance records for today`);

    // Fetch work sessions for today to include pause/resume status
    const WorkSession = require('../models/WorkSession');
    const workSessions = await WorkSession.find({
      date: { $gte: startOfDay, $lte: endOfDay }
    })
      .select('employee status pausedAt resumedAt totalBreakTime targetHours startTime endTime')
      .lean();

    console.log(`📊 Found ${workSessions.length} work sessions for today`);

    // Create a map of user attendance and work sessions.
    // More than one flow can write a row for the same employee and day
    // (start day, biometric import, leave approval). Keep the row that
    // proves the employee was present — that is the day they actually
    // lived — and between two rows of equal standing the one most
    // recently touched.
    const attendanceMap = new Map();
    const provesPresence = (record) => Boolean(record.isPresent || record.startDayTime);
    const touchedAt = (record) => (record.updatedAt ? new Date(record.updatedAt).getTime() : 0);
    attendance.forEach(record => {
      if (!record.user || !record.user._id) return;
      const key = record.user._id.toString();
      const previous = attendanceMap.get(key);
      if (!previous) {
        attendanceMap.set(key, record);
        return;
      }
      if (provesPresence(record) !== provesPresence(previous)) {
        if (provesPresence(record)) attendanceMap.set(key, record);
        return;
      }
      if (touchedAt(record) >= touchedAt(previous)) {
        attendanceMap.set(key, record);
      }
    });

    // An employee whose day was started by a flow that only wrote the
    // DailyAttendance row would otherwise be reported absent here. Their
    // stored start-day values (location, IP, work mode) are surfaced from
    // that row — the same session's real data, never a guess.
    const missingUserIds = listedUserIds.filter((id) => !attendanceMap.has(id.toString()));
    if (missingUserIds.length > 0) {
      const dailyRows = await DailyAttendance.find({
        user: { $in: missingUserIds },
        date: { $gte: startOfDay, $lte: endOfDay }
      }).sort({ updatedAt: -1 }).lean();
      const usersById = new Map(allUsers.map((user) => [user._id.toString(), user]));
      dailyRows.forEach((daily) => {
        const key = String(daily.user);
        if (attendanceMap.has(key)) return;
        attendanceMap.set(key, {
          _id: daily._id,
          user: usersById.get(key) || daily.user,
          date: daily.date,
          isPresent: Boolean(daily.isPresent || daily.startDayTime),
          isVerified: true,
          isLeave: Boolean(daily.isLeave),
          isLate: daily.status === 'Late',
          startDayTime: daily.startDayTime || null,
          endDayTime: daily.endDayTime || null,
          startDayLocation: daily.startDayLocation || null,
          endDayLocation: daily.endDayLocation || null,
          locationHistory: [],
          workLocationType: daily.workLocationType || null,
          deviceInfo: {
            ipAddress: daily.startDayDevice?.ipAddress || daily.endDayDevice?.ipAddress || null,
            userAgent: daily.startDayDevice?.userAgent || null
          },
          source: daily.source || null
        });
      });
    }

    const workSessionMap = new Map();
    workSessions.forEach(session => {
      if (session.employee) {
        workSessionMap.set(session.employee.toString(), session);
      }
    });

    // Build complete attendance list with all users
    const completeAttendance = await Promise.all(allUsers.map(async (user) => {
      const userId = user._id.toString();
      const attendanceRecord = attendanceMap.get(userId);
      const workSession = workSessionMap.get(userId);
      
      if (attendanceRecord) {
        // Single source of truth: the same location view feeds the Live
        // Location tab, the Live Attendance tab and every other screen.
        const locationView = await buildAttendanceLocationView(attendanceRecord);
        // A recorded start day IS presence, even if a later partial update
        // left isPresent unset — the employee did start working.
        const presentNow = Boolean(attendanceRecord.isPresent || attendanceRecord.startDayTime);
        // User has attendance record
        return {
          ...attendanceRecord,
          status: presentNow ?
            (attendanceRecord.isLate ? 'late' : 'present') :
            (attendanceRecord.isLeave ? 'on-leave' : 'absent'),
          workSession: workSession || null, // Include work session info
          currentLocation: locationView.currentLocation,
          currentLocationLabel: locationView.currentLocationLabel,
          currentLocationUrl: locationView.currentLocationUrl,
          locationSource: locationView.locationSource,
          startDayLocationLabel: locationView.startDayLabel,
          endDayLocationLabel: locationView.endDayLabel,
          distanceFromOffice: locationView.distanceFromOffice,
          currentIpAddress: attendanceRecord.deviceInfo?.ipAddress || null,
          workLocationType: resolveWorkLocationType(attendanceRecord) || workSession?.workLocation || null
        };
      } else {
        // User has no attendance - mark as absent
        return {
          _id: null, // No attendance record ID
          user: user,
          date: startOfDay,
          isPresent: false,
          isVerified: false,
          isLeave: false,
          isLate: false,
          status: 'absent',
          startDayTime: null,
          endDayTime: null,
          hoursWorked: 0,
          workPattern: null,
          source: null,
          workSession: workSession || null, // Include work session info even for absent users
          currentLocation: null,
          currentLocationLabel: 'Location not shared',
          currentLocationUrl: null,
          locationSource: null,
          startDayLocationLabel: null,
          endDayLocationLabel: null,
          distanceFromOffice: null,
          currentIpAddress: null,
          workLocationType: null
        };
      }
    }));

    // Apply status filter if provided
    let filteredAttendance = completeAttendance;
    if (status && status !== 'all') {
      filteredAttendance = completeAttendance.filter(record => {
        if (status === 'present') return record.isPresent && !record.isLate;
        if (status === 'absent') return !record.isPresent && !record.isLeave;
        if (status === 'late') return record.isLate;
        if (status === 'on-leave') return record.isLeave;
        return true;
      });
    }

    // Calculate comprehensive stats
    const totalEmployees = allUsers.length;
    const presentToday = completeAttendance.filter(a => a.isPresent).length;
    const absentToday = completeAttendance.filter(a => !a.isPresent && !a.isLeave).length;
    const lateToday = completeAttendance.filter(a => a.isLate).length;
    const onLeaveToday = completeAttendance.filter(a => a.isLeave).length;
    const onTimeToday = presentToday - lateToday;
    const dayStartedCount = completeAttendance.filter(a => a.startDayTime).length;
    const dayEndedCount = completeAttendance.filter(a => a.endDayTime).length;
    const pausedCount = completeAttendance.filter(a => a.workSession && a.workSession.status === 'paused').length;
    const activeWorkingCount = completeAttendance.filter(a => a.workSession && a.workSession.status === 'active').length;

    const totalHoursToday = completeAttendance.reduce((sum, a) => sum + (a.hoursWorked || 0), 0);
    const avgHoursToday = presentToday > 0 ? Math.round((totalHoursToday / presentToday) * 100) / 100 : 0;

    const stats = {
      totalEmployees,
      presentToday,
      absentToday,
      lateToday,
      onLeaveToday,
      onTimeToday,
      dayStartedCount,
      dayEndedCount,
      pausedCount,
      activeWorkingCount,
      presentPercentage: totalEmployees > 0 ? Math.round((presentToday / totalEmployees) * 100 * 10) / 10 : 0,
      absentPercentage: totalEmployees > 0 ? Math.round((absentToday / totalEmployees) * 100 * 10) / 10 : 0,
      onTimePercentage: presentToday > 0 ? Math.round((onTimeToday / presentToday) * 100 * 10) / 10 : 0,
      avgHoursToday,
      totalHoursToday: Math.round(totalHoursToday * 100) / 100
    };

    res.json({
      success: true,
      data: {
        attendance: filteredAttendance,
        stats,
        date: targetDate.toISOString().split('T')[0]
      }
    });

  } catch (error) {
    console.error('Get live attendance error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch live attendance data',
      details: error.message
    });
  }
});

// Upload and process biometric Excel file
router.post('/upload', auth, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ 
        success: false,
        error: 'No file uploaded' 
      });
    }

    console.log('📁 Processing biometric file:', req.file.originalname);

    const BiometricUpload = require('../models/BiometricUpload');
    
    // Read the Excel file
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(req.file.path);
    
    const worksheet = workbook.getWorksheet(1);
    if (!worksheet) {
      fs.unlinkSync(req.file.path); // Clean up
      return res.status(400).json({ 
        success: false,
        error: 'No data found in Excel file' 
      });
    }

    const attendanceData = [];
    const preview = [];
    const errors = [];
    let dateRange = { start: null, end: null };
    
    // Process each row (skip header)
    let rowNumber = 0;
    worksheet.eachRow((row, index) => {
      if (index === 1) {
        // Store headers
        return;
      }
      
      rowNumber++;
      
      try {
        const employeeId = row.getCell(1).value?.toString().trim();
        const dateValue = row.getCell(2).value;
        const timeIn = row.getCell(3).value;
        const timeOut = row.getCell(4).value;
        const deviceId = row.getCell(5).value?.toString() || 'Unknown';
        const location = row.getCell(6).value?.toString() || 'Main Office';
        
        if (!employeeId || !dateValue) {
          errors.push(`Row ${rowNumber}: Missing employee ID or date`);
          return;
        }
        
        // Parse date
        let attendanceDate;
        if (dateValue instanceof Date) {
          attendanceDate = dateValue;
        } else if (typeof dateValue === 'number') {
          // Excel date serial number
          attendanceDate = new Date((dateValue - 25569) * 86400 * 1000);
        } else {
          attendanceDate = new Date(dateValue);
        }
        
        if (isNaN(attendanceDate.getTime())) {
          errors.push(`Row ${rowNumber}: Invalid date format`);
          return;
        }
        
        // Parse times
        const parseTime = (timeValue, date) => {
          if (!timeValue) return null;
          
          if (timeValue instanceof Date) {
            return timeValue;
          }
          
          if (typeof timeValue === 'number') {
            // Excel time serial (fraction of day)
            const hours = Math.floor(timeValue * 24);
            const minutes = Math.floor((timeValue * 24 * 60) % 60);
            const resultDate = new Date(date);
            resultDate.setHours(hours, minutes, 0, 0);
            return resultDate;
          }
          
          if (typeof timeValue === 'string') {
            const timeParts = timeValue.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
            if (timeParts) {
              const resultDate = new Date(date);
              resultDate.setHours(
                parseInt(timeParts[1]), 
                parseInt(timeParts[2]), 
                parseInt(timeParts[3] || '0'), 
                0
              );
              return resultDate;
            }
          }
          
          return null;
        };
        
        const parsedTimeIn = parseTime(timeIn, attendanceDate);
        const parsedTimeOut = parseTime(timeOut, attendanceDate);
        
        // Calculate hours
        let hours = 0;
        if (parsedTimeIn && parsedTimeOut) {
          hours = (parsedTimeOut - parsedTimeIn) / (1000 * 60 * 60);
          if (hours < 0) hours = 0;
        }
        
        const record = {
          employeeId,
          date: attendanceDate.toISOString().split('T')[0],
          timeIn: parsedTimeIn ? parsedTimeIn.toISOString() : null,
          timeOut: parsedTimeOut ? parsedTimeOut.toISOString() : null,
          hours: Math.round(hours * 100) / 100,
          deviceId,
          location
        };
        
        attendanceData.push(record);
        
        // Update date range
        if (!dateRange.start || attendanceDate < new Date(dateRange.start)) {
          dateRange.start = attendanceDate.toISOString().split('T')[0];
        }
        if (!dateRange.end || attendanceDate > new Date(dateRange.end)) {
          dateRange.end = attendanceDate.toISOString().split('T')[0];
        }
        
        // Add to preview (first 10 records)
        if (preview.length < 10) {
          preview.push(record);
        }
        
      } catch (error) {
        console.error(`Error processing row ${rowNumber}:`, error);
        errors.push(`Row ${rowNumber}: ${error.message}`);
      }
    });
    
    // Create biometric upload record
    const biometricRecord = new BiometricUpload({
      uploadDate: new Date(),
      fileName: req.file.filename,
      originalFileName: req.file.originalname,
      filePath: req.file.path,
      fileSize: req.file.size,
      processedBy: req.user.id,
      totalRecords: attendanceData.length,
      status: 'Pending Review',
      preview: {
        headers: ['Employee ID', 'Date', 'Time In', 'Time Out', 'Device ID', 'Location'],
        sampleRows: preview,
        totalRows: attendanceData.length,
        detectedFormat: 'Standard'
      },
      summary: {
        dateRange: {
          start: dateRange.start ? new Date(dateRange.start) : null,
          end: dateRange.end ? new Date(dateRange.end) : null
        }
      },
      errorLog: errors.map((err, idx) => ({
        row: idx + 1,
        error: err,
        timestamp: new Date()
      }))
    });
    
    await biometricRecord.save();
    
    // Store processed data temporarily (you might want to use a cache or session storage)
    // For now, we'll include it in the response
    
    console.log(`✅ Processed ${attendanceData.length} records from ${req.file.originalname}`);
    
    res.json({
      success: true,
      message: `Processed ${attendanceData.length} attendance records`,
      preview: preview,
      analysis: {
        totalRecords: attendanceData.length,
        dateRange: dateRange.start && dateRange.end ? 
          `${dateRange.start} to ${dateRange.end}` : 'N/A',
        errors: errors.length,
        fileId: biometricRecord._id
      },
      fileId: biometricRecord._id
    });

  } catch (error) {
    console.error('Biometric upload error:', error);
    
    // Clean up file if it exists
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    
    res.status(500).json({ 
      success: false,
      error: error.message || 'Failed to process biometric file' 
    });
  }
});

// Confirm and import biometric upload
router.post('/confirm-upload', auth, async (req, res) => {
  try {
    const { fileId, applyChanges } = req.body;
    
    if (!fileId) {
      return res.status(400).json({ 
        success: false,
        error: 'File ID is required' 
      });
    }
    
    const BiometricUpload = require('../models/BiometricUpload');
    const biometricRecord = await BiometricUpload.findById(fileId);
    
    if (!biometricRecord) {
      return res.status(404).json({ 
        success: false,
        error: 'Upload record not found' 
      });
    }
    
    if (!applyChanges) {
      // Just mark as reviewed
      biometricRecord.status = 'Completed';
      biometricRecord.approvalStatus = 'Rejected';
      biometricRecord.rejectionReason = 'User cancelled import';
      await biometricRecord.save();
      
      return res.json({
        success: true,
        message: 'Upload cancelled',
        imported: 0
      });
    }
    
    // Re-read and process the file
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(biometricRecord.filePath);
    
    const worksheet = workbook.getWorksheet(1);
    let imported = 0;
    let updated = 0;
    let skipped = 0;
    
    worksheet.eachRow(async (row, index) => {
      if (index === 1) return; // Skip header
      
      try {
        const employeeId = row.getCell(1).value?.toString().trim();
        const dateValue = row.getCell(2).value;
        const timeIn = row.getCell(3).value;
        const timeOut = row.getCell(4).value;
        
        if (!employeeId || !dateValue) {
          skipped++;
          return;
        }
        
        // Find user by employee ID
        const user = await User.findOne({ employeeId: employeeId });
        if (!user) {
          console.log(`User not found for employee ID: ${employeeId}`);
          skipped++;
          return;
        }
        
        // Parse date and times (same logic as before)
        let attendanceDate;
        if (dateValue instanceof Date) {
          attendanceDate = dateValue;
        } else if (typeof dateValue === 'number') {
          attendanceDate = new Date((dateValue - 25569) * 86400 * 1000);
        } else {
          attendanceDate = new Date(dateValue);
        }
        
        attendanceDate.setHours(0, 0, 0, 0);
        
        // Check if attendance already exists
        let existingAttendance = await Attendance.findOne({
          user: user._id,
          date: attendanceDate
        });
        
        if (existingAttendance) {
          // Update existing
          existingAttendance.biometricData = {
            timeIn: timeIn,
            timeOut: timeOut,
            uploadedAt: new Date()
          };
          await existingAttendance.save();
          updated++;
        } else {
          // Create new attendance record
          await Attendance.create({
            user: user._id,
            date: attendanceDate,
            status: 'Present',
            biometricData: {
              timeIn: timeIn,
              timeOut: timeOut,
              uploadedAt: new Date()
            }
          });
          imported++;
        }
        
      } catch (error) {
        console.error(`Error importing row ${index}:`, error);
        skipped++;
      }
    });
    
    // Update biometric record
    biometricRecord.status = 'Completed';
    biometricRecord.approvalStatus = 'Approved';
    biometricRecord.approvedBy = req.user.id;
    biometricRecord.approvedAt = new Date();
    biometricRecord.newRecords = imported;
    biometricRecord.updatedRecords = updated;
    await biometricRecord.save();
    
    res.json({
      success: true,
      message: `Successfully imported ${imported} new records and updated ${updated} records`,
      imported,
      updated,
      skipped
    });
    
  } catch (error) {
    console.error('Confirm upload error:', error);
    res.status(500).json({ 
      success: false,
      error: error.message || 'Failed to confirm upload' 
    });
  }
});

/**
 * GET /api/attendance/missed-progress-reasons
 * Admin endpoint to list all explanations submitted on Start Day when previous day's progress was missed.
 */
router.get('/missed-progress-reasons', auth, floorManagerOrAboveAuth, async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      employeeId,
      department,
      statusTab = 'all',
      search = '',
      limit = 200
    } = req.query;

    const branchQuery = getBranchQuery(req);
    const baseFilter = {
      missedProgressReason: { $exists: true, $nin: [null, ''] },
      ...branchQuery
    };

    if (employeeId && employeeId !== 'all' && mongoose.Types.ObjectId.isValid(employeeId)) {
      baseFilter.user = employeeId;
    }

    if (startDate || endDate) {
      const dateCond = {};
      if (startDate) {
        const s = new Date(startDate);
        if (!Number.isNaN(s.getTime())) {
          s.setHours(0, 0, 0, 0);
          dateCond.$gte = s;
        }
      }
      if (endDate) {
        const e = new Date(endDate);
        if (!Number.isNaN(e.getTime())) {
          e.setHours(23, 59, 59, 999);
          dateCond.$lte = e;
        }
      }
      if (Object.keys(dateCond).length > 0) {
        baseFilter.date = dateCond;
      }
    }

    const populateOpt = {
      path: 'user',
      select: 'name email employeeId avatar department stillExist branch',
      populate: { path: 'department', select: 'name' }
    };

    const maxDocs = Math.min(500, Math.max(20, parseInt(limit, 10) || 200));
    const { branch: _ignoredBranch, ...dailyFilter } = baseFilter;

    const [attendanceDocs, dailyDocs] = await Promise.all([
      Attendance.find(baseFilter)
        .populate(populateOpt)
        .sort({ missedProgressReasonSubmittedAt: -1, date: -1 })
        .limit(maxDocs)
        .lean(),
      DailyAttendance.find(dailyFilter)
        .populate(populateOpt)
        .sort({ missedProgressReasonSubmittedAt: -1, date: -1 })
        .limit(maxDocs)
        .lean()
    ]);

    // Merge Attendance + DailyAttendance and deduplicate per (userId, missedWorkDate)
    const mergedMap = new Map();
    const toDateKey = (val) => {
      if (!val) return '';
      const d = new Date(val);
      if (Number.isNaN(d.getTime())) return '';
      const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
      return ist.toISOString().slice(0, 10);
    };

    const ingestDoc = (doc, sourceModel) => {
      if (!doc || !doc.user) return;
      const u = doc.user;
      if (branchQuery.branch && u.branch && u.branch !== branchQuery.branch) return;

      const userIdStr = String(u._id);
      const workDateKey = toDateKey(doc.startDayTime || doc.date);
      const dedupeKey = `${userIdStr}_${workDateKey}`;

      const entry = {
        id: String(doc._id),
        sourceModel,
        userId: userIdStr,
        name: u.name || 'Employee',
        email: u.email || '',
        employeeId: u.employeeId || '',
        avatar: u.avatar || null,
        departmentId: u.department?._id ? String(u.department._id) : (u.department ? String(u.department) : ''),
        departmentName: u.department?.name || 'General',
        stillExist: u.stillExist !== undefined ? u.stillExist : 1,
        missedWorkDate: doc.date || doc.startDayTime,
        missedWorkDateKey: workDateKey,
        startDayTime: doc.startDayTime || null,
        endDayTime: doc.endDayTime || null,
        hoursWorked: Number(doc.hoursWorked ?? doc.totalHoursWorked ?? 0),
        reason: String(doc.missedProgressReason || '').trim(),
        submittedAt: doc.missedProgressReasonSubmittedAt || doc.updatedAt || doc.date
      };

      const existing = mergedMap.get(dedupeKey);
      if (!existing || (sourceModel === 'Attendance' && existing.sourceModel !== 'Attendance')) {
        mergedMap.set(dedupeKey, entry);
      }
    };

    attendanceDocs.forEach((d) => ingestDoc(d, 'Attendance'));
    dailyDocs.forEach((d) => ingestDoc(d, 'DailyAttendance'));

    let records = Array.from(mergedMap.values());

    if (employeeId && employeeId !== 'all') {
      records = records.filter((r) => r.userId === String(employeeId));
    }

    if (department && department !== 'all') {
      records = records.filter((r) => r.departmentId === String(department));
    }

    if (statusTab === 'active') {
      records = records.filter((r) => r.stillExist !== 0);
    } else if (statusTab === 'exited') {
      records = records.filter((r) => r.stillExist === 0);
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      records = records.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.email.toLowerCase().includes(q) ||
          r.employeeId.toLowerCase().includes(q) ||
          r.departmentName.toLowerCase().includes(q) ||
          r.reason.toLowerCase().includes(q)
      );
    }

    records.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

    const todayKey = toDateKey(new Date());
    const uniqueEmployees = new Set(records.map((r) => r.userId)).size;
    const submittedToday = records.filter((r) => toDateKey(r.submittedAt) === todayKey).length;

    res.json({
      success: true,
      records,
      summary: {
        totalReasons: records.length,
        uniqueEmployees,
        submittedToday
      }
    });
  } catch (error) {
    console.error('Error fetching missed progress reasons:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch missed progress reasons'
    });
  }
});

module.exports = router;
