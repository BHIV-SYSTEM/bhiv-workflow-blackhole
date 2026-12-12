/**
 * Geolocation Routes
 * 
 * Provides hybrid geolocation endpoints:
 * - Network info (office IP detection)
 * - IP-based geolocation
 * - Location check-in with full audit trail
 */

const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const { floorManagerOrAboveAuth } = require('../middleware/adminAuth');
const geolocationService = require('../services/geolocationService');

// Helper to get client IP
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

// Office WiFi detection via network info
router.get('/network/info', auth, (req, res) => {
  const observedIp = getClientIp(req) || null;
  const localProxy = isLoopbackIp(observedIp);
  
  res.json({
    success: true,
    data: {
      configured: hasOfficeNetworkConfiguration(),
      ipAddress: localProxy ? null : observedIp,
      isOfficeNetwork: !localProxy && isOfficeIp(observedIp),
      isLocalProxy: localProxy,
      addressUnavailableReason: localProxy ? 'LOCAL_PROXY_ADDRESS' : null
    }
  });
});

// IP-based geolocation (uses external service)
router.get('/ip', auth, async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    
    // If local, try to get from header (for dev behind proxies)
    let ip = clientIp;
    if (isLoopbackIp(ip)) {
      ip = req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || ip;
    }
    
    // Skip local IPs
    if (isLoopbackIp(ip)) {
      return res.json({
        success: true,
        data: {
          ip: ip,
          city: 'Local Development',
          state: null,
          country: 'Development',
          latitude: null,
          longitude: null,
          fullAddress: 'Local Development Environment'
        }
      });
    }
    
    // Use a free IP geolocation service
    // Note: In production, use a paid service like ipapi.co or ipinfo.io
    let geoData = null;
    
    try {
      // Try ip-api.com (free, 45 requests/minute)
      const response = await fetch(`http://ip-api.com/json/${ip}?fields=status,city,regionName,country,lat,lon`, {
        timeout: 5000
      });
      
      if (response.ok) {
        const data = await response.json();
        if (data.status === 'success') {
          geoData = {
            ip: ip,
            city: data.city,
            state: data.regionName,
            country: data.country,
            latitude: data.lat,
            longitude: data.lon,
            fullAddress: `${data.city}, ${data.regionName}, ${data.country}`
          };
        }
      }
    } catch (geoError) {
      console.warn('IP geolocation service unavailable:', geoError.message);
    }
    
    // If service failed, return basic info
    if (!geoData) {
      geoData = {
        ip: ip,
        city: null,
        state: null,
        country: null,
        latitude: null,
        longitude: null,
        fullAddress: 'IP Geolocation unavailable',
        warning: 'Geolocation service not accessible'
      };
    }
    
    res.json({
      success: true,
      data: geoData
    });
  } catch (error) {
    console.error('IP geolocation error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get IP geolocation'
    });
  }
});

// Location check-in endpoint
router.post('/location-checkin', auth, async (req, res) => {
  try {
    const {
      type,
      workLocation,
      address,
      latitude,
      longitude,
      accuracy,
      distanceFromOffice,
      isInOfficeRange,
      source,
      confidence,
      notes,
      manualLocationId,
      manualNotes
    } = req.body;
    
    const clientIp = getClientIp(req);
    const isFromOffice = isOfficeIp(clientIp);
    
    // Build audit record
    const checkinRecord = {
      userId: req.user.id,
      timestamp: new Date(),
      location: {
        type,
        workLocation,
        address,
        latitude,
        longitude,
        accuracy,
        distanceFromOffice,
        isInOfficeRange
      },
      source,
      confidence,
      notes,
      manualLocationId,
      manualNotes,
      network: {
        ip: isLoopbackIp(clientIp) ? null : clientIp,
        isOfficeNetwork: isFromOffice
      },
      device: {
        userAgent: req.headers['user-agent'],
        screenResolution: req.headers['x-screen-resolution'],
        timezone: req.headers['x-timezone']
      }
    };
    
    // If GPS-based and GPS validation is enabled, validate the coordinates
    if (type === 'gps' && latitude && longitude) {
      const gpsValidation = geolocationService.validateLocation(latitude, longitude);
      checkinRecord.gpsValidation = gpsValidation;
      
      if (!gpsValidation.isValid && !isFromOffice) {
        // GPS says outside office but not on office network - flag for review
        checkinRecord.needsReview = true;
        checkinRecord.reviewReason = 'GPS mismatch: outside office radius and not on office network';
      }
    }
    
    // Return the checkin data for the client to use
    res.json({
      success: true,
      data: {
        checkinRecord,
        validation: {
          isValid: source === 'office_wifi' || isFromOffice || 
                   (type === 'gps' && isInOfficeRange) ||
                   (type === 'manual' && workLocation === 'Office'),
          isOffice: source === 'office_wifi' || isFromOffice || 
                   (type === 'gps' && isInOfficeRange && workLocation === 'Office') ||
                   (type === 'manual' && manualLocationId === 'office'),
          source,
          confidence
        }
      }
    });
  } catch (error) {
    console.error('Location checkin error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to process location checkin'
    });
  }
});

// Get office configuration
router.get('/office-config', auth, (req, res) => {
  res.json({
    success: true,
    data: geolocationService.getOfficeConfiguration()
  });
});

// Admin: Get all location check-ins for a date range
router.get('/checkin-history', auth, floorManagerOrAboveAuth, async (req, res) => {
  try {
    const { startDate, endDate, userId } = req.query;
    
    // This would query your attendance/location history collection
    // For now, return empty (implement based on your data model)
    
    res.json({
      success: true,
      data: {
        records: [],
        summary: {
          totalCheckins: 0,
          officeCheckins: 0,
          wfhCheckins: 0,
          manualCheckins: 0,
          gpsCheckins: 0
        }
      }
    });
  } catch (error) {
    console.error('Checkin history error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch checkin history'
    });
  }
});

module.exports = router;