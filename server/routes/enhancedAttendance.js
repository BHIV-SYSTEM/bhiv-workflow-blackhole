const express = require('express');
const router = express.Router();
const Attendance = require('../models/Attendance');
const DailyAttendance = require('../models/DailyAttendance');
const { applyIdleGrace, splitHours, dateKey } = require('../utils/salaryHours');
// Canonical idle for the end-of-day summary — the same evaluator the Daily
// View, Trinetra and the salary engine use (TRINETRA Policy threshold).
const { canonicalIdleByEmployeeDay } = require('../utils/telemetryMetrics');
const User = require('../models/User');
const UserTag = require('../models/UserTag');
const auth = require('../middleware/auth');
const adminAuth = require('../middleware/adminAuth');
const geolocationService = require('../services/geolocationService');
const { resolvePendingWorkMode, startLocationRejection, resolveStartReading, applyStartAttestation } = require('../utils/liveLocationView');
const { reverseGeocode } = require('../utils/reverseGeocode');
const enhancedSalaryCalculator = require('../services/enhancedSalaryCalculator');
const {
  findDailyProgressStatus,
  validateAndRecordMissedProgressReason,
  checkTodayAimStatus,
} = require('../utils/progressValidation');

const MAX_WORKING_HOURS = parseInt(process.env.MAX_WORKING_HOURS) || 10;

// Address the employee's connection arrives from (the office-network
// attestation and the Office-start IP gate both read this).
const getClientIp = (req) => {
  const forwarded = req.headers['x-forwarded-for'];
  const address = forwarded
    ? String(forwarded).split(',')[0].trim()
    : (req.ip || req.socket?.remoteAddress || '');
  return String(address).replace(/^::ffff:/, '');
};

// Start day with enhanced validation and status tracking
router.post('/start-day', auth, async (req, res) => {
  try {
    const {
      latitude,
      longitude,
      accuracy,
      timestamp,
      deviceInfo,
      workFromHome,
      previousDayProgressReason
    } = req.body;
    const userId = req.user.id;
    const rawReading = { latitude, longitude, accuracy, timestamp };
    // Exact device location is mandatory: no approximate/IP fallback —
    // unless the office network attests for a PC with no GPS hardware, or
    // the client asked for the network attestation that proves a WFH day on
    // a PC with no GPS.
    const resolvedStart = await resolveStartReading(rawReading, getClientIp(req), {
      allowNetworkAttestation: req.body?.allowNetworkAttestation === true
    });
    const reading = resolvedStart.reading;
    if (resolvedStart.rejection) {
      return res.status(400).json({ success: false, ...resolvedStart.rejection });
    }
    const locationResult = applyStartAttestation(
      geolocationService.classifyLocation(reading),
      resolvedStart
    );
    if (workFromHome === true && locationResult.classification === 'Office') {
      return res.status(400).json({
        success: false,
        error: 'Your verified location is inside the office geofence and cannot be changed to remote.',
        code: 'LOCATION_CLASSIFICATION_OVERRIDE'
      });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Check if user has already started day
    const existingRecord = await DailyAttendance.findOne({
      user: userId,
      date: today
    });

    if (existingRecord?.startDayTime) {
      return res.status(400).json({ 
        success: false,
        error: 'Day already started',
        startTime: existingRecord.startDayTime,
        data: {
          startTime: existingRecord.startDayTime,
          location: existingRecord.startDayLocation,
          status: existingRecord.status
        }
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
    // Store the reading whenever it is a real device fix (the gate above
    // already refused missing/IP-grade coordinates), even when the fix is
    // too coarse for a Verified classification. An office-network attested
    // reading is stored too, labelled with its source.
    const hasUsableCoordinates = !startLocationRejection(reading);
    const startDayLocation = {
      address: locationResult.classification === 'Office'
        ? geolocationService.officeName
        : locationResult.classification === 'Pending'
          ? 'Location verification pending'
          : 'Remote location',
      source: resolvedStart.source || 'device'
    };
    if (hasUsableCoordinates) {
      startDayLocation.latitude = Number(reading.latitude);
      startDayLocation.longitude = Number(reading.longitude);
      startDayLocation.accuracy = Number(reading.accuracy);
      startDayLocation.timestamp = new Date(reading.timestamp);
    }
    // An approximate network position is never stored as coordinates — only
    // the locality it proves, labelled as a network location.
    if (resolvedStart.attestation?.address && !hasUsableCoordinates) {
      startDayLocation.address = resolvedStart.attestation.address;
    }
    if (locationResult.classification === 'Remote' && hasUsableCoordinates) {
      try {
        const geocode = await reverseGeocode(startDayLocation.latitude, startDayLocation.longitude);
        startDayLocation.address = geocode?.city || geocode?.area || geocode?.state || 'Remote location';
      } catch (geocodeError) {
        console.warn('Remote locality lookup failed:', geocodeError.message);
      }
    }
    const workLocationType = resolvePendingWorkMode(locationResult.classification, getClientIp(req));
    const startDayData = {
      user: userId,
      date: today,
      startDayTime: startTime,
      startDayLocation,
      workLocationType,
      locationVerificationStatus: locationResult.verificationStatus,
      locationVerificationReason: locationResult.reason,
      locationDistanceFromOffice: locationResult.distance,
      startDayDevice: {
        userAgent: req.headers['user-agent'],
        ipAddress: getClientIp(req),
        deviceType: deviceInfo?.deviceType || 'Unknown',
        locationSource: resolvedStart.source || 'device',
        officeNetworkAttested: resolvedStart.attested === true,
        networkSsid: deviceInfo?.network?.ssid
          ? String(deviceInfo.network.ssid).slice(0, 64)
          : undefined
      },
      source: 'StartDay',
      status: 'Present',
      isPresent: true,
      verificationMethod: 'StartDay'
    };

    let attendanceRecord;
    if (existingRecord) {
      // Update existing record
      Object.assign(existingRecord, startDayData);
      attendanceRecord = await existingRecord.save();
    } else {
      // Create new record
      attendanceRecord = new DailyAttendance(startDayData);
      await attendanceRecord.save();
    }

    // Keep the Attendance row in step with the DailyAttendance row: the
    // Live Location and Live Attendance views read Attendance, so a start
    // day that only touched DailyAttendance would make a present employee
    // look absent there. The same session values — verified location, the
    // connection's IP, work mode — are written to both rows so every view
    // in the workflow sees one truth.
    const attendanceDeviceInfo = {
      userAgent: req.headers['user-agent'] || null,
      ipAddress: getClientIp(req) || null,
      deviceType: deviceInfo?.deviceType || 'Unknown',
      locationSource: resolvedStart.source || 'device',
      officeNetworkAttested: resolvedStart.attested === true,
      ...(deviceInfo?.network?.ssid ? { networkSsid: String(deviceInfo.network.ssid).slice(0, 64) } : {})
    };
    const attendanceBranch = req.headers['x-branch'] || req.query.branch || req.user?.branch || 'blackhole_mumbai';
    try {
      let liveRow = await Attendance.findOne({ user: userId, date: today });
      if (liveRow) {
        liveRow.startDayTime = startTime;
        liveRow.endDayTime = undefined;
        liveRow.hoursWorked = 0;
        liveRow.overtimeHours = 0;
        liveRow.breakTime = 0;
        liveRow.startDayLocation = startDayLocation;
        liveRow.workLocationType = workLocationType;
        liveRow.locationVerificationStatus = locationResult.verificationStatus;
        liveRow.locationVerificationReason = locationResult.reason;
        liveRow.locationDistanceFromOffice = locationResult.distance;
        liveRow.isPresent = true;
        liveRow.source = 'StartDay';
        liveRow.spamStatus = 'Valid';
        liveRow.autoEnded = false;
        liveRow.deviceInfo = attendanceDeviceInfo;
        if (!liveRow.branch) liveRow.branch = attendanceBranch;
        await liveRow.save();
      } else {
        await Attendance.create({
          user: userId,
          date: today,
          startDayTime: startTime,
          startDayLocation,
          workLocationType,
          locationVerificationStatus: locationResult.verificationStatus,
          locationVerificationReason: locationResult.reason,
          locationDistanceFromOffice: locationResult.distance,
          isPresent: true,
          source: 'StartDay',
          spamStatus: 'Valid',
          autoEnded: false,
          deviceInfo: attendanceDeviceInfo,
          branch: attendanceBranch
        });
      }
    } catch (attendanceSyncError) {
      // Non-fatal: the employee's own DailyAttendance row is already saved
      // and the live view falls back to it, so the day is never lost.
      console.warn('⚠️ Attendance row sync failed on enhanced start-day:', attendanceSyncError.message);
    }

    // Emit socket event for real-time updates
    if (req.io) {
      req.io.emit('attendance:day-started', {
        userId,
        userName: req.user.name,
        startTime,
        location: { address: startDayLocation.address },
        workLocationType,
        locationVerificationStatus: locationResult.verificationStatus
      });
    }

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
      workLocationType,
      locationVerificationStatus: locationResult.verificationStatus,
      hasAimToday: aimStatus.hasAimToday,
      aimReminder: aimStatus.aimReminder,
      aimReminderMessage: aimStatus.aimReminder ? aimStatus.aimReminderMessage : null,
      previousDayReasonRecorded: Boolean(prevProgressCheck.recordedReason),
      data: {
        attendanceId: attendanceRecord._id,
        startTime,
        location: startDayLocation,
        workLocationType,
        locationVerificationStatus: locationResult.verificationStatus,
        status: attendanceRecord.status,
        canEndDay: true,
        hasAimToday: aimStatus.hasAimToday,
        aimReminder: aimStatus.aimReminder,
        aimReminderMessage: aimStatus.aimReminder ? aimStatus.aimReminderMessage : null
      }
    });

  } catch (error) {
    console.error('Start day error:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to start day',
      details: error.message 
    });
  }
});

// End day with comprehensive calculation
router.post('/end-day', auth, async (req, res) => {
  try {
    const { latitude, longitude, address, accuracy, notes, deviceInfo } = req.body;
    const userId = req.user.id;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Find most recent open/unended attendance session for this user (supports overnight sessions across midnight)
    const attendanceRecord = await DailyAttendance.findOne({
      user: userId,
      startDayTime: { $exists: true, $ne: null },
      $or: [{ endDayTime: { $exists: false } }, { endDayTime: null }]
    }).sort({ startDayTime: -1 });

    if (!attendanceRecord?.startDayTime) {
      return res.status(400).json({ 
        success: false,
        error: 'Day not started yet. Please start your day first.' 
      });
    }

    if (attendanceRecord.endDayTime) {
      return res.status(400).json({ 
        success: false,
        error: 'Day already ended',
        endTime: attendanceRecord.endDayTime,
        data: {
          startTime: attendanceRecord.startDayTime,
          endTime: attendanceRecord.endDayTime,
          totalHours: attendanceRecord.totalHoursWorked,
          status: attendanceRecord.status
        }
      });
    }

    const sessionDate = attendanceRecord.date || today;
    const sessionDateEnd = new Date(sessionDate);
    sessionDateEnd.setDate(sessionDateEnd.getDate() + 1);

    // Check for daily aim (record status without trapping/blocking employee from clocking out)
    const Aim = require('../models/Aim');
    const Progress = require('../models/Progress');
    
    const todayAim = await Aim.findOne({
      user: userId,
      date: {
        $gte: sessionDate,
        $lt: sessionDateEnd
      }
    });

    const isAimCompleted = todayAim && (todayAim.completionStatus === 'Completed' || todayAim.completionStatus === 'MVP Achieved');

    // Check for daily progress (lenient validation - checks all updates today)
    const { hasProgressContent, todayProgress } = await findDailyProgressStatus(
      Progress,
      userId,
      [attendanceRecord.date, attendanceRecord.startDayTime]
    );

    if (!todayAim || !isAimCompleted || !hasProgressContent) {
      console.log(`ℹ️ User ${userId} ending day with partial aim/progress metrics - allowing clean clock-out.`);
    }

    const endTime = new Date();
    
    // Update attendance record
    attendanceRecord.endDayTime = endTime;
    
    if (latitude && longitude) {
      attendanceRecord.endDayLocation = {
        latitude,
        longitude,
        address,
        accuracy
      };
    }

    if (notes) {
      attendanceRecord.employeeNotes = notes;
    }

    if (deviceInfo) {
      attendanceRecord.endDayDevice = {
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        deviceType: deviceInfo.deviceType || 'Unknown'
      };
    }

    // Calculate working hours and update status with negative hours guard
    const startTime = attendanceRecord.startDayTime;
    const totalMilliseconds = endTime - startTime;
    const totalHours = Math.max(0, totalMilliseconds / (1000 * 60 * 60));
    const totalMinutes = Math.max(0, Math.floor(totalMilliseconds / (1000 * 60)));

    attendanceRecord.totalHoursWorked = Math.round(totalHours * 100) / 100;
    attendanceRecord.regularHours = Math.min(totalHours, 8);
    attendanceRecord.overtimeHours = Math.max(0, totalHours - 8);

    // Update status based on hours worked
    if (totalHours >= 8) {
      attendanceRecord.status = 'Present';
    } else if (totalHours >= 4) {
      attendanceRecord.status = 'Half Day';
    } else {
      attendanceRecord.status = 'Present'; // Short day but present
    }

    // Calculate daily wage and earnings
    const user = await User.findById(userId);
    const userTag = await UserTag.findOne({ user: userId });
    const dailyWage = attendanceRecord.dailyWage || 258; // Default or from salary config
    
    attendanceRecord.earnedAmount = (totalHours / 8) * dailyWage;
    if (attendanceRecord.overtimeHours > 0) {
      attendanceRecord.earnedAmount += attendanceRecord.overtimeHours * (dailyWage / 8) * 1.5;
    }

    // Mark as verified and approved
    attendanceRecord.isVerified = true;
    attendanceRecord.approvalStatus = 'Auto-Approved';
    attendanceRecord.systemNotes = `Day ended after ${attendanceRecord.totalHoursWorked} hours of work`;
    
    // Store aim completion status safely
    attendanceRecord.dailyAimCompleted = !!isAimCompleted;
    attendanceRecord.aimCompletionStatus = todayAim?.completionStatus || 'None';
    attendanceRecord.aimCompletionComment = todayAim?.completionComment || '';
    
    // Store progress completion status
    attendanceRecord.dailyProgressCompleted = Boolean(hasProgressContent);
    attendanceRecord.progressReminderSent = !hasProgressContent;

    await attendanceRecord.save();

    // Mirror the day's close onto the Attendance row every live view reads,
    // completing the same workflow half that start-day now writes. If the
    // day was started before that sync existed, the row is created here
    // from this session's own stored start values — same real times,
    // location and IP, never invented data.
    try {
      const sessionDateValue = attendanceRecord.date || today;
      let liveRow = await Attendance.findOne({ user: userId, date: sessionDateValue });
      if (!liveRow) {
        liveRow = new Attendance({
          user: userId,
          date: sessionDateValue,
          startDayTime: attendanceRecord.startDayTime,
          startDayLocation: attendanceRecord.startDayLocation,
          workLocationType: attendanceRecord.workLocationType,
          locationVerificationStatus: attendanceRecord.locationVerificationStatus,
          locationVerificationReason: attendanceRecord.locationVerificationReason,
          locationDistanceFromOffice: attendanceRecord.locationDistanceFromOffice,
          isPresent: true,
          source: attendanceRecord.source || 'StartDay',
          spamStatus: 'Valid',
          autoEnded: false,
          deviceInfo: {
            userAgent: attendanceRecord.startDayDevice?.userAgent || null,
            ipAddress: attendanceRecord.startDayDevice?.ipAddress || null,
            deviceType: attendanceRecord.startDayDevice?.deviceType || 'Unknown',
            locationSource: attendanceRecord.startDayDevice?.locationSource || 'device',
            officeNetworkAttested: attendanceRecord.startDayDevice?.officeNetworkAttested === true
          },
          branch: req.headers['x-branch'] || req.query.branch || req.user?.branch || 'blackhole_mumbai'
        });
      }
      liveRow.endDayTime = endTime;
      if (latitude && longitude) {
        liveRow.endDayLocation = { latitude, longitude, address, accuracy };
      }
      liveRow.hoursWorked = attendanceRecord.totalHoursWorked;
      liveRow.overtimeHours = attendanceRecord.overtimeHours;
      liveRow.isPresent = true;
      liveRow.isVerified = true;
      liveRow.approvalStatus = 'Auto-Approved';
      liveRow.spamStatus = 'Valid';
      liveRow.autoEnded = false;
      if (notes) liveRow.employeeNotes = notes;
      liveRow.dailyProgressCompleted = Boolean(hasProgressContent);
      liveRow.progressReminderSent = !hasProgressContent;
      await liveRow.save();
    } catch (attendanceSyncError) {
      // Non-fatal: the employee's own DailyAttendance row is already saved
      // and the live view falls back to it, so the day is never lost.
      console.warn('⚠️ Attendance row sync failed on enhanced end-day:', attendanceSyncError.message);
    }

    // Emit socket event for real-time updates
    if (req.io) {
      req.io.emit('attendance:day-ended', {
        userId,
        userName: req.user.name,
        endTime,
        totalHours: attendanceRecord.totalHoursWorked,
        status: attendanceRecord.status,
        earnedAmount: attendanceRecord.earnedAmount,
        progressCompleted: Boolean(hasProgressContent),
        progressReminder: !hasProgressContent
      });
    }

    const reminderMessage = !hasProgressContent
      ? "Reminder: Today's daily progress was not updated. You will be asked for a reason at tomorrow's Start Day."
      : null;

    // End-of-day summary for the employee — same equation as the salary
    // calculation and the monitoring report: the first idle hour of the day
    // is free, only the excess reduces payable hours, and a day with no
    // monitoring data is never deducted. Idle is read from the canonical
    // monitoring evaluator, so the summary matches the Daily View exactly.
    let idleMinutesToday = 0;
    try {
      const sessionStart = new Date(attendanceRecord.date || today);
      sessionStart.setHours(0, 0, 0, 0);
      const sessionEnd = new Date(sessionStart);
      sessionEnd.setDate(sessionEnd.getDate() + 1);
      const canonicalIdle = await canonicalIdleByEmployeeDay(
        [userId],
        sessionStart,
        new Date(sessionEnd.getTime() - 1),
        { dateKeyFn: dateKey }
      );
      const dayIdle = canonicalIdle.get(`${userId}|${dateKey(sessionStart)}`);
      idleMinutesToday = dayIdle ? dayIdle.idleSeconds / 60 : 0;
    } catch (idleErr) {
      console.warn('⚠️ Could not load idle time for end-day summary:', idleErr.message);
    }
    const idleGrace = applyIdleGrace(attendanceRecord.totalHoursWorked, idleMinutesToday);
    // Same 8h regular / 1.5x overtime split as attendance.js and the salary
    // engine, taken from the payable figure after the daily idle grace.
    const daySplit = splitHours(idleGrace.actualHours);
    const workSummary = {
      workedHours: attendanceRecord.totalHoursWorked,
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

    res.json({
      success: true,
      message: hasProgressContent
        ? `Day ended successfully! You worked ${attendanceRecord.totalHoursWorked} hours.`
        : `Day ended! You worked ${attendanceRecord.totalHoursWorked} hours. Reminder: Today's daily progress was not updated.`,
      progressReminder: !hasProgressContent,
      progressCompleted: Boolean(hasProgressContent),
      reminderMessage,
      workSummary,
      data: {
        attendanceId: attendanceRecord._id,
        startTime: attendanceRecord.startDayTime,
        endTime: attendanceRecord.endDayTime,
        totalHours: attendanceRecord.totalHoursWorked,
        regularHours: attendanceRecord.regularHours,
        overtimeHours: attendanceRecord.overtimeHours,
        status: attendanceRecord.status,
        earnedAmount: Math.round(attendanceRecord.earnedAmount * 100) / 100,
        isOvertime: attendanceRecord.overtimeHours > 0,
        progressReminder: !hasProgressContent,
        progressCompleted: Boolean(hasProgressContent),
        reminderMessage,
        workSummary,
        summary: {
          workingTime: `${Math.floor(totalHours)}h ${Math.floor((totalHours % 1) * 60)}m`,
          earnings: `₹${Math.round(attendanceRecord.earnedAmount * 100) / 100}`,
          efficiency: totalHours >= 8 ? 'Excellent' : totalHours >= 6 ? 'Good' : 'Needs Improvement'
        }
      }
    });

  } catch (error) {
    console.error('End day error:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to end day',
      details: error.message 
    });
  }
});

// Get current day status
router.get('/today-status', auth, async (req, res) => {
  try {
    const userId = req.user.id;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Check for open unended session first (supports overnight sessions)
    let attendanceRecord = await DailyAttendance.findOne({
      user: userId,
      startDayTime: { $exists: true, $ne: null },
      $or: [{ endDayTime: { $exists: false } }, { endDayTime: null }]
    }).sort({ startDayTime: -1 });

    if (!attendanceRecord) {
      attendanceRecord = await DailyAttendance.findOne({
        user: userId,
        date: today
      });
    }

    if (!attendanceRecord) {
      return res.json({
        success: true,
        data: {
          hasStarted: false,
          hasEnded: false,
          canStartDay: true,
          canEndDay: false,
          status: 'Not Started',
          message: 'Ready to start your day!'
        }
      });
    }

    const hasStarted = !!attendanceRecord.startDayTime;
    const hasEnded = !!attendanceRecord.endDayTime;
    const currentTime = new Date();
    
    let currentHours = 0;
    if (hasStarted && !hasEnded) {
      currentHours = Math.max(0, (currentTime - attendanceRecord.startDayTime) / (1000 * 60 * 60));
    }

    res.json({
      success: true,
      data: {
        attendanceId: attendanceRecord._id,
        hasStarted,
        hasEnded,
        canStartDay: !hasStarted,
        canEndDay: hasStarted && !hasEnded,
        status: attendanceRecord.status,
        startTime: attendanceRecord.startDayTime,
        endTime: attendanceRecord.endDayTime,
        workLocationType: attendanceRecord.workLocationType || null,
        locationVerificationStatus: attendanceRecord.locationVerificationStatus || null,
        startDayLocation: attendanceRecord.startDayLocation || null,
        endDayLocation: attendanceRecord.endDayLocation || null,
        endDayWorkLocationType: attendanceRecord.endDayLocation?.classification || null,
        endDayLocationVerificationStatus: attendanceRecord.endDayLocation?.verificationStatus || null,
        currentHours: hasStarted && !hasEnded ? Math.round(currentHours * 100) / 100 : attendanceRecord.totalHoursWorked,
        totalHours: attendanceRecord.totalHoursWorked,
        earnedAmount: attendanceRecord.earnedAmount,
        message: hasEnded 
          ? `Day completed! Worked ${attendanceRecord.totalHoursWorked} hours.`
          : hasStarted 
            ? `Day in progress. Current: ${Math.round(currentHours * 100) / 100} hours.`
            : 'Ready to start your day!'
      }
    });

  } catch (error) {
    console.error('Today status error:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to get today status',
      details: error.message 
    });
  }
});

// Get user attendance history
router.get('/history', auth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { startDate, endDate, page = 1, limit = 30 } = req.query;

    const start = startDate ? new Date(startDate) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    const skip = (page - 1) * limit;

    const records = await DailyAttendance.find({
      user: userId,
      date: { $gte: start, $lte: end }
    })
    .sort({ date: -1 })
    .skip(skip)
    .limit(parseInt(limit))
    .populate('approvedBy', 'name');

    const total = await DailyAttendance.countDocuments({
      user: userId,
      date: { $gte: start, $lte: end }
    });

    // Calculate summary statistics
    const stats = await DailyAttendance.getAttendanceStats(start, end, userId);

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
        stats,
        period: { start, end }
      }
    });

  } catch (error) {
    console.error('Attendance history error:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to fetch attendance history',
      details: error.message 
    });
  }
});

// Auto-end day endpoint - DISABLED
// Work days now continue indefinitely until user manually ends them
router.post('/auto-end-day', adminAuth, async (req, res) => {
  return res.status(400).json({ 
      success: false,
    error: 'Auto end day is permanently disabled. Work days continue until manually ended by the user.',
    code: 'AUTO_END_DISABLED'
  });
});

// OLD AUTO-END DAY CODE (DISABLED):
// router.post('/auto-end-day', adminAuth, async (req, res) => {
//   try {
//     const today = new Date();
//     today.setHours(0, 0, 0, 0);

//     // Find all attendance records that started today but haven't ended
//     const activeAttendance = await DailyAttendance.find({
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
//         record.totalHoursWorked = Math.round(hoursWorked * 100) / 100;
//         record.regularHours = Math.min(hoursWorked, 8);
//         record.overtimeHours = Math.max(0, hoursWorked - 8);
//         record.autoEnded = true;
//         record.systemNotes = `Auto-ended after ${MAX_WORKING_HOURS} hours of work`;
//         record.approvalStatus = 'Auto-Approved';

//         // Calculate earnings
//         const dailyWage = record.dailyWage || 258;
//         record.earnedAmount = (hoursWorked / 8) * dailyWage;
//         if (record.overtimeHours > 0) {
//           record.earnedAmount += record.overtimeHours * (dailyWage / 8) * 1.5;
//         }

//         await record.save();

//         autoEndedUsers.push({
//           userId: record.user._id,
//           userName: record.user.name,
//           hoursWorked: record.totalHoursWorked,
//           autoEndTime: currentTime,
//           earnedAmount: record.earnedAmount
//         });

//         // Emit socket event
//         if (req.io) {
//           req.io.emit('attendance:auto-day-ended', {
//             userId: record.user._id,
//             userName: record.user.name,
//             endTime: currentTime,
//             hoursWorked: record.totalHoursWorked,
//             reason: 'Exceeded maximum working hours'
//           });
//         }
//       }
//     }

//     res.json({
//       success: true,
//       message: `Auto-ended ${autoEndedUsers.length} user(s)`,
//       data: {
//         autoEndedUsers,
//         maxWorkingHours: MAX_WORKING_HOURS,
//         totalActiveUsers: activeAttendance.length
//       }
//     });

//   } catch (error) {
//     console.error('Auto end day error:', error);
//     res.status(500).json({ 
//       success: false,
//       error: 'Failed to auto end day',
//       details: error.message 
//     });
//   }
// });

// Get live attendance dashboard data
router.get('/live-dashboard', auth, async (req, res) => {
  try {
    const { date, department, status } = req.query;
    const targetDate = date ? new Date(date) : new Date();

    // Set date range for the day
    const startOfDay = new Date(targetDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(targetDate);
    endOfDay.setHours(23, 59, 59, 999);

    // Build query
    let query = {
      date: { $gte: startOfDay, $lte: endOfDay }
    };

    if (department) {
      const users = await User.find({ department }).select('_id');
      query.user = { $in: users.map(u => u._id) };
    }

    if (status) {
      if (status === 'present') {
        query.isPresent = true;
      } else if (status === 'absent') {
        query.isPresent = false;
      } else if (status === 'on-leave') {
        query.isLeave = true;
      }
    }

    // Fetch attendance records with user details
    const attendance = await DailyAttendance.find(query)
      .populate('user', 'name email avatar department')
      .populate('approvedBy', 'name')
      .sort({ updatedAt: -1 })
      .lean();

    // Get all active users for comparison
    const totalUsers = await User.countDocuments({ isActive: true });
    
    // Calculate statistics
    const presentToday = attendance.filter(a => a.isPresent).length;
    const absentToday = totalUsers - presentToday;
    const onLeaveToday = attendance.filter(a => a.isLeave).length;
    const lateToday = attendance.filter(a => a.status === 'Late').length;
    const overtimeToday = attendance.filter(a => a.overtimeHours > 0).length;

    const totalHoursToday = attendance.reduce((sum, a) => sum + (a.totalHoursWorked || 0), 0);
    const avgHoursToday = presentToday > 0 ? totalHoursToday / presentToday : 0;
    const totalEarningsToday = attendance.reduce((sum, a) => sum + (a.earnedAmount || 0), 0);

    const stats = {
      totalUsers,
      presentToday,
      absentToday,
      onLeaveToday,
      lateToday,
      overtimeToday,
      presentPercentage: totalUsers > 0 ? (presentToday / totalUsers) * 100 : 0,
      avgHoursToday: Math.round(avgHoursToday * 100) / 100,
      totalHoursToday: Math.round(totalHoursToday * 100) / 100,
      totalEarningsToday: Math.round(totalEarningsToday * 100) / 100
    };

    // Format attendance data with enhanced information
    const formattedAttendance = attendance.map(record => ({
      ...record,
      statusColor: record.statusColor,
      workingHours: record.totalHoursWorked || 0,
      earnings: record.earnedAmount || 0,
      efficiency: record.totalHoursWorked >= 8 ? 'High' : record.totalHoursWorked >= 6 ? 'Medium' : 'Low'
    }));

    res.json({
      success: true,
      data: {
        attendance: formattedAttendance,
        stats,
        date: targetDate.toISOString().split('T')[0],
        lastUpdated: new Date()
      }
    });

  } catch (error) {
    console.error('Live dashboard error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch live attendance data',
      details: error.message
    });
  }
});

// Calculate monthly salary for user
router.get('/salary/:userId/:year/:month', auth, async (req, res) => {
  try {
    const { userId, year, month } = req.params;

    // Verify authorization
    if (req.user.id !== userId && req.user.role !== 'Admin') {
      return res.status(403).json({ 
        success: false,
        error: 'Not authorized' 
      });
    }

    const calculation = await enhancedSalaryCalculator.calculateMonthlySalary(
      userId,
      parseInt(year),
      parseInt(month)
    );

    res.json({
      success: true,
      data: calculation
    });

  } catch (error) {
    console.error('Salary calculation error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to calculate salary',
      details: error.message
    });
  }
});

// Generate salary slip
router.get('/salary-slip/:userId/:year/:month', auth, async (req, res) => {
  try {
    const { userId, year, month } = req.params;

    // Verify authorization
    if (req.user.id !== userId && req.user.role !== 'Admin') {
      return res.status(403).json({ 
        success: false,
        error: 'Not authorized' 
      });
    }

    const salarySlip = await enhancedSalaryCalculator.generateSalarySlip(
      userId,
      parseInt(year),
      parseInt(month)
    );

    res.json({
      success: true,
      data: salarySlip
    });

  } catch (error) {
    console.error('Salary slip generation error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to generate salary slip',
      details: error.message
    });
  }
});

module.exports = router;