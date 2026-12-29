/**
 * Hybrid Location Detection Utility
 * 
 * Priority-based location detection for attendance system:
 * 1. Office WiFi Detection - Instant, no GPS needed
 * 2. IP Geolocation - City/area level accuracy
 * 3. Manual Entry - User selects location
 * 4. Browser GPS - High accuracy (requires hardware)
 */

import api from './api';

// Office configuration - UPDATE THESE FOR YOUR OFFICE
export const OFFICE_CONFIG = {
  // Office WiFi SSIDs to detect (case-insensitive)
  wifiSSIDs: [
    'Blackhole Infiverse',
    'Blackhole Office',
    'BHIV OFFICE',
    'Office WiFi',
    'Corporate WiFi'
  ],
  
  // Office coordinates (for GPS fallback)
  coordinates: {
    latitude: 19.165492,
    longitude: 72.835340
  },
  
  // GPS detection radius in meters
  gpsRadius: 2000,
  
  // Office address for display
  address: 'Blackhole Infiverse LLP, Road Number 3, near Hathi Circle, above Bright Connection, Kala Galli, Motilal Nagar II, Goregaon West, Mumbai, Maharashtra',
  
  // Allowed locations for manual selection
  allowedLocations: [
    { id: 'office', name: 'Blackhole Office', type: 'Office', address: 'Blackhole Infiverse LLP, Goregaon West, Mumbai' },
    { id: 'wfh_mumbai', name: 'WFH - Mumbai', type: 'WFH', address: 'Work From Home - Mumbai' },
    { id: 'wfh_pune', name: 'WFH - Pune', type: 'WFH', address: 'Work From Home - Pune' },
    { id: 'wfh_other', name: 'WFH - Other', type: 'WFH', address: 'Work From Home - Other Location' },
    { id: 'client_site', name: 'Client Site', type: 'Client', address: 'Client Site Location' }
  ]
};

/**
 * Detect if device is connected to office WiFi
 * Returns promise with detected location or null
 */
export const detectOfficeWiFi = async () => {
  try {
    // Note: Modern browsers cannot directly access WiFi SSID due to privacy
    // This is a placeholder - in production, you'd use:
    // 1. Network API (limited support)
    // 2. RADIUS server integration
    // 3. VPN check
    // 4. Or skip WiFi detection entirely
    
    // For now, return null to fallback to other methods
    // In future, implement server-side WiFi auth verification
    
    // Alternative: Check if client IP is from office network
    const networkInfo = await detectNetworkInfo();
    if (networkInfo.isOfficeNetwork) {
      return {
        type: 'office_wifi',
        workLocation: 'Office',
        address: OFFICE_CONFIG.address,
        latitude: OFFICE_CONFIG.coordinates.latitude,
        longitude: OFFICE_CONFIG.coordinates.longitude,
        source: 'network',
        confidence: 0.95,
        notes: 'Connected from office network'
      };
    }
    
    return null;
  } catch (error) {
    console.log('WiFi detection unavailable:', error.message);
    return null;
  }
};

/**
 * Get network information from server
 * Server can determine if request is from office IP range
 */
export const detectNetworkInfo = async () => {
  try {
    const response = await api.get('/geolocation/network/info');
    return response.data || { isOfficeNetwork: false };
  } catch (error) {
    return { isOfficeNetwork: false };
  }
};

/**
 * Get location from IP address
 * Uses server-side geolocation service
 */
export const getIPGeolocation = async () => {
  try {
    const response = await api.get('/geolocation/ip');
    if (response.success && response.data) {
      return {
        type: 'ip_geolocation',
        workLocation: response.data.city ? `IP - ${response.data.city}` : 'Remote',
        address: response.data.fullAddress || response.data.city || 'IP Geolocation',
        latitude: response.data.latitude,
        longitude: response.data.longitude,
        source: 'ip',
        confidence: 0.5, // IP geolocation is less accurate
        notes: `From IP: ${response.ip || 'unknown'}`
      };
    }
    return null;
  } catch (error) {
    console.log('IP geolocation unavailable:', error.message);
    return null;
  }
};

/**
 * Get browser GPS location with retry logic
 */
export const getGPSLocation = async (options = {}) => {
  const {
    timeout = 15000,
    maximumAge = 60000,
    enableHighAccuracy = true
  } = options;

  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation not supported'));
      return;
    }

    const timeoutId = setTimeout(() => {
      reject(new Error('GPS timeout - no GPS hardware or poor signal'));
    }, timeout);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        clearTimeout(timeoutId);
        
        const coords = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp
        };
        
        // Calculate distance from office
        const distance = calculateDistance(
          coords.latitude,
          coords.longitude,
          OFFICE_CONFIG.coordinates.latitude,
          OFFICE_CONFIG.coordinates.longitude
        );
        
        const inRange = distance <= OFFICE_CONFIG.gpsRadius;
        
        resolve({
          type: 'gps',
          workLocation: inRange ? 'Office' : 'Remote',
          address: inRange ? OFFICE_CONFIG.address : 'Outside Office (GPS)',
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
          distanceFromOffice: distance,
          isInOfficeRange: inRange,
          source: 'gps',
          confidence: coords.accuracy < 100 ? 0.98 : (coords.accuracy < 500 ? 0.9 : 0.7),
          notes: inRange ? 'GPS confirmed at office' : `GPS: ${distance}m from office`
        });
      },
      (error) => {
        clearTimeout(timeoutId);
        let errorMessage;
        switch (error.code) {
          case error.PERMISSION_DENIED:
            errorMessage = 'GPS permission denied - enable location access or use manual entry';
            break;
          case error.POSITION_UNAVAILABLE:
            errorMessage = 'GPS unavailable - no GPS hardware or signal';
            break;
          case error.TIMEOUT:
            errorMessage = 'GPS timeout - poor GPS signal';
            break;
          default:
            errorMessage = error.message;
        }
        reject(new Error(errorMessage));
      },
      {
        enableHighAccuracy,
        timeout,
        maximumAge
      }
    );
  });
};

/**
 * Calculate distance between two coordinates (Haversine formula)
 */
export const calculateDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371e3; // Earth's radius in meters
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
};

/**
 * Hybrid location detection - tries all methods in priority order
 */
export const detectHybridLocation = async () => {
  const detectionChain = [
    { name: 'Office WiFi', method: detectOfficeWiFi, required: false },
    { name: 'IP Geolocation', method: getIPGeolocation, required: false },
    { name: 'GPS', method: getGPSLocation, required: false }
  ];

  const results = [];
  const errors = [];

  for (const { name, method, required } of detectionChain) {
    try {
      const result = await method();
      if (result) {
        results.push({ name, result });
        // If we have a high-confidence result (WiFi), we can stop
        if (result.confidence >= 0.9) {
          console.log(`🎯 High-confidence location detected: ${name}`);
          break;
        }
      }
    } catch (error) {
      errors.push({ name, error: error.message });
      console.log(`⚠️ ${name} failed: ${error.message}`);
    }
  }

  // Return the best result
  if (results.length > 0) {
    // Sort by confidence and return highest
    results.sort((a, b) => b.result.confidence - a.result.confidence);
    return {
      ...results[0].result,
      detectionHistory: results,
      allErrors: errors,
      detectionTime: new Date().toISOString()
    };
  }

  // No automatic detection succeeded
  return {
    type: 'manual_required',
    workLocation: null,
    address: null,
    source: 'none',
    confidence: 0,
    detectionHistory: results,
    allErrors: errors,
    detectionTime: new Date().toISOString(),
    requiresManualEntry: true
  };
};

/**
 * Validate a manually entered location
 */
export const validateManualLocation = (location) => {
  const validLocations = OFFICE_CONFIG.allowedLocations;
  
  // Check if selected location is valid
  const selected = validLocations.find(l => l.id === location.locationId);
  if (!selected) {
    return { valid: false, error: 'Invalid location selected' };
  }

  return {
    valid: true,
    location: {
      type: selected.type.toLowerCase() === 'office' ? 'office_wifi' : 'manual',
      workLocation: selected.type === 'Office' ? 'Office' : 'WFH',
      address: selected.address,
      latitude: OFFICE_CONFIG.coordinates.latitude, // Use office coords for office, otherwise null
      longitude: OFFICE_CONFIG.coordinates.longitude,
      source: 'manual',
      confidence: 1.0, // Manual entry is 100% by definition
      notes: `Manually selected: ${selected.name}`,
      manualLocationId: location.locationId,
      manualNotes: location.notes || ''
    }
  };
};

/**
 * Get available locations for manual selection
 */
export const getManualLocationOptions = () => {
  return OFFICE_CONFIG.allowedLocations.map(loc => ({
    value: loc.id,
    label: loc.name,
    type: loc.type,
    address: loc.address
  }));
};

/**
 * Submit location to server with full audit trail
 */
export const submitLocationForAttendance = async (locationData) => {
  const submission = {
    ...locationData,
    submittedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    screenResolution: `${window.screen.width}x${window.screen.height}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
  };

  const response = await api.post('/attendance/location-checkin', submission);
  return response;
};

export default {
  OFFICE_CONFIG,
  detectOfficeWiFi,
  getIPGeolocation,
  getGPSLocation,
  calculateDistance,
  detectHybridLocation,
  validateManualLocation,
  getManualLocationOptions,
  submitLocationForAttendance
};