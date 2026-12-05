import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  MapPin,
  Home,
  Building,
  Wifi,
  WifiOff,
  Battery,
  Signal,
  AlertTriangle,
  CheckCircle,
  Clock,
  Navigation,
  MapPinned,
  Smartphone,
  Target,
  Star,
  ShieldCheck
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import { Progress } from '../ui/progress';
import { useAuth } from '../../context/auth-context';
import api from '../../lib/api';
import { getFreshLocation } from '../../lib/geolocation';
import { toast } from 'react-hot-toast';

// Fallback office point used only if /attendance/office-geofence is
// unreachable; the server (geolocationService) is the source of truth.
const FALLBACK_OFFICE = {
  latitude: 19.158751,
  longitude: 72.838696,
  radius: 1500
};
const OFFICE_ADDRESS = 'Blackhole Infiverse LLP, Road Number 3, near Hathi Circle, above Bright Connection, Kala Galli, Motilal Nagar II, Goregaon West, Mumbai, Maharashtra';

const EnhancedStartDayDialog = ({ isOpen, onClose, onSuccess, onStartDay, user: propUser }) => {
  const { user: authUser } = useAuth();
  const user = propUser || authUser;
  const isMobileDevice = /Mobile|Android|iPhone|iPad/i.test(typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const [step, setStep] = useState('location'); // location, validation, confirmation
  const [loading, setLoading] = useState(false);
  const [location, setLocation] = useState(null);
  const [locationError, setLocationError] = useState(null);
  const [monitoringConsent, setMonitoringConsent] = useState(true);
  const [deviceInfo, setDeviceInfo] = useState({});
  const [batteryLevel, setBatteryLevel] = useState(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [reasonPrompt, setReasonPrompt] = useState({ open: false, previousDateLabel: '', minLength: 10 });
  const [previousDayReason, setPreviousDayReason] = useState('');
  const [agentStatus, setAgentStatus] = useState(null); // {installed, online} for desktop gating
  const [workFromHome, setWorkFromHome] = useState(false);
  const [isInOfficeRange, setIsInOfficeRange] = useState(false);
  const [distanceFromOffice, setDistanceFromOffice] = useState(null);
  const [officeConfig, setOfficeConfig] = useState(null); // {latitude, longitude, radius} from server
  const [officeNetwork, setOfficeNetwork] = useState(null); // {configured, ipAddress, onOfficeNetwork}

  useEffect(() => {
    if (isOpen) {
      initializeDialog();
      getDeviceInfo();
      getBatteryInfo();
      fetchAgentStatus();
      fetchOfficeContext();
    }
  }, [isOpen]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const initializeDialog = () => {
    setStep('location');
    setLoading(false);
    setLocation(null);
    setLocationError(null);
    setWorkFromHome(false);
    setIsInOfficeRange(false);
    setDistanceFromOffice(null);
    setMonitoringConsent(true);
    setReasonPrompt({ open: false, previousDateLabel: '', minLength: 10 });
    setPreviousDayReason('');
  };

  const getDeviceInfo = () => {
    const info = {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      language: navigator.language,
      cookieEnabled: navigator.cookieEnabled,
      onLine: navigator.onLine,
      screen: {
        width: screen.width,
        height: screen.height,
        colorDepth: screen.colorDepth
      },
      timestamp: new Date().toISOString()
    };
    setDeviceInfo(info);
  };

  const fetchAgentStatus = async () => {
    // Prefer local agent presence (V1 agent runs a status server on 127.0.0.1:48121)
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 1500);
      const res = await fetch('http://127.0.0.1:48121/status', { signal: controller.signal });
      clearTimeout(t);
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data && data.status === 'ok' && data.loggedIn === true) {
          setAgentStatus({ installed: true, online: true, local: true });
          return;
        }
      }
    } catch (_) {
      // local agent not running; fall through to server check
    }
    try {
      const res = await api.agent.status();
      setAgentStatus(res || { installed: false, online: false });
    } catch (_) {
      setAgentStatus({ installed: false, online: false });
    }
  };

  // Office geofence (for distance chips) + the office-network address the
  // backend observes for this connection (drives the Office-start IP gate).
  const fetchOfficeContext = async () => {
    try {
      const cfg = await api.attendance.getOfficeGeofence();
      if (cfg && Number.isFinite(cfg.latitude) && Number.isFinite(cfg.longitude)) {
        setOfficeConfig(cfg);
      }
    } catch (_) {
      // keep the fallback office point
    }
    try {
      const res = await api.get('/attendance/office-network');
      const data = res?.data || {};
      setOfficeNetwork({
        configured: data.configured === true,
        ipAddress: data.ipAddress || null,
        onOfficeNetwork: data.onOfficeNetwork === true
      });
    } catch (_) {
      setOfficeNetwork(null);
    }
  };

  const getBatteryInfo = async () => {
    try {
      if ('getBattery' in navigator) {
        const battery = await navigator.getBattery();
        setBatteryLevel(Math.round(battery.level * 100));
      }
    } catch (error) {
      console.warn('Battery API not supported:', error);
    }
  };

  // Fallback: Get location from IP address (works when GPS fails)
  const getLocationFromIP = () => {
    return new Promise((resolve, reject) => {
      // Try multiple free IP geolocation services (HTTPS only — the app is
      // served over https, so plain-http providers would be blocked as mixed
      // content). Used when GPS yields no usable reading, so the dialog can
      // still show coordinates/accuracy/distance and offer Work From Home.
      const services = [
        'https://ipapi.co/json/',
        'https://ipwho.is/',
        'https://freeipapi.com/api/json/'
      ];
      
      let attempts = 0;
      
      const tryService = (index) => {
        if (index >= services.length) {
          reject(new Error('All IP geolocation services failed'));
          return;
        }
        
        fetch(services[index], { timeout: 10000 })
          .then(response => {
            if (!response.ok) throw new Error('Service unavailable');
            return response.json();
          })
          .then(data => {
            let lat, lng;
            
            // Parse response based on service format
            if (data.latitude && data.longitude) {
              lat = parseFloat(data.latitude);
              lng = parseFloat(data.longitude);
            } else if (data.lat && data.lon) {
              lat = parseFloat(data.lat);
              lng = parseFloat(data.lon);
            } else if (data.query && data.lat && data.lon) {
              // ip-api.com format
              lat = parseFloat(data.lat);
              lng = parseFloat(data.lon);
            } else {
              throw new Error('Invalid response format');
            }
            
            if (isNaN(lat) || isNaN(lng)) {
              throw new Error('Invalid coordinates');
            }
            
            resolve({
              latitude: lat,
              longitude: lng,
              accuracy: 5000, // IP-based location is less accurate (~5km radius)
              timestamp: Date.now(),
              source: 'IP'
            });
          })
          .catch(error => {
            console.warn(`IP geolocation service ${index + 1} failed:`, error);
            tryService(index + 1); // Try next service
          });
      };
      
      tryService(0);
    });
  };

  const getCurrentLocationWithIpFallback = () => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        // Fallback to IP-based location if geolocation not supported
        console.log('Geolocation not supported, using IP-based location...');
        getLocationFromIP()
          .then(resolve)
          .catch(() => {
            const error = new Error('Geolocation is not supported and IP location failed');
            error.code = 'NOT_SUPPORTED';
            reject(error);
          });
        return;
      }

      setLoading(true);
      
      // Try with high accuracy first
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (!position || !position.coords) {
            // Fallback to IP-based location
            console.log('Invalid GPS data, trying IP-based location...');
            getLocationFromIP()
              .then((ipLocation) => {
                setLoading(false);
                resolve(ipLocation);
              })
              .catch(() => {
                setLoading(false);
                const error = new Error('Invalid location data received');
                error.code = 'INVALID_DATA';
                reject(error);
              });
            return;
          }
          
          const coords = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy || 0,
            timestamp: position.timestamp,
            source: 'GPS'
          };
          setLoading(false);
          resolve(coords);
        },
        (error) => {
          // Log the error details for debugging (but don't show to user yet)
          // This GeolocationPositionError is expected when GPS fails - we'll use IP fallback
          console.log('📍 GPS Error (this is normal - switching to IP fallback):', {
            code: error.code,
            message: error.message,
            type: 'GeolocationPositionError',
            note: 'IP-based location will be used automatically'
          });
          
          // If high accuracy fails, try with lower accuracy first
          console.log('📍 Trying lower accuracy GPS...');
          
          navigator.geolocation.getCurrentPosition(
            (position) => {
              if (!position || !position.coords) {
                // Fallback to IP-based location
                console.log('📍 Lower accuracy GPS failed, trying IP-based location...');
                getLocationFromIP()
                  .then((ipLocation) => {
                    setLoading(false);
                    console.log('✅ Using IP-based location (GPS unavailable)');
                    resolve(ipLocation);
                  })
                  .catch(() => {
                    setLoading(false);
                    const enhancedError = new Error(error.message || 'Unable to get location');
                    enhancedError.code = error.code || 0;
                    reject(enhancedError);
                  });
                return;
              }
              
              const coords = {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
                accuracy: position.coords.accuracy || 1000, // Lower accuracy
                timestamp: position.timestamp,
                source: 'GPS_LOW'
              };
              setLoading(false);
              console.log('✅ Using lower accuracy GPS');
              resolve(coords);
            },
            (retryError) => {
              // If both GPS attempts fail, automatically try IP-based location
              // This is the expected behavior - GPS failed, so we use IP
              console.log('📍 GPS unavailable (this is OK - using IP location automatically):', {
                code: retryError.code,
                message: retryError.message,
                action: 'Switching to IP-based location...'
              });
              
              // Automatically use IP fallback - don't reject immediately
              // This is the normal flow when GPS fails
              getLocationFromIP()
                .then((ipLocation) => {
                  setLoading(false);
                  console.log('✅ Successfully using IP-based location (GPS was unavailable - this is normal)');
                  resolve(ipLocation); // Resolve with IP location instead of rejecting
                })
                .catch((ipError) => {
                  setLoading(false);
                  // Only reject if IP also fails (rare case)
                  console.error('❌ Both GPS and IP location failed (unusual):', ipError);
                  const finalError = new Error(
                    retryError.code === 1 ? 'Location permission denied. Please enable location access.' :
                    retryError.code === 2 ? 'Location unavailable. Please check your GPS/WiFi settings.' :
                    retryError.code === 3 ? 'Location request timed out. IP-based location also failed. Please check your internet connection.' :
                    'Unable to get your location. Please check your internet connection.'
                  );
                  finalError.code = retryError.code || 0;
                  reject(finalError);
                });
            },
            {
              enableHighAccuracy: false, // Lower accuracy for retry
              timeout: 15000,
              maximumAge: 300000 // Accept location up to 5 minutes old
            }
          );
        },
        {
          enableHighAccuracy: true,
          timeout: 20000, // 20 seconds
          maximumAge: 0 // Always get fresh location
        }
      );
    });
  };

  const calculateDistance = (lat1, lon1, lat2, lon2) => {
    const R = 6371e3; // Earth's radius in meters
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;

    const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ/2) * Math.sin(Δλ/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

    return Math.round(R * c);
  };

  const handleGetLocation = async () => {
    try {
      setLoading(true);
      setLocationError(null);

      let coords;
      try {
        coords = await getFreshLocation(); // GPS, accuracy ≤ 100 m
      } catch (strictError) {
        if (strictError?.code === 1) throw strictError; // permission denied — no fallback will help
        try {
          // Accept a rougher GPS reading rather than jumping straight to IP.
          coords = await getFreshLocation({ maxAccuracy: 5000, maxAttempts: 1, timeout: 12000 });
        } catch (_) {
          coords = await getLocationFromIP(); // city-level fallback (~±5 km)
        }
      }

      let office = officeConfig;
      if (!office) {
        try {
          office = await api.attendance.getOfficeGeofence();
          if (office && Number.isFinite(office.latitude)) setOfficeConfig(office);
        } catch (_) {
          office = null;
        }
      }
      const officePoint = office && Number.isFinite(office.latitude) ? office : FALLBACK_OFFICE;

      const distance = calculateDistance(
        coords.latitude,
        coords.longitude,
        officePoint.latitude,
        officePoint.longitude
      );
      const inRange = distance <= (Number.isFinite(officePoint.radius) ? officePoint.radius : FALLBACK_OFFICE.radius);

      setLocation(coords);
      setDistanceFromOffice(distance);
      setIsInOfficeRange(inRange);
      setWorkFromHome(!inRange); // outside the geofence → Work From Home preselected
      setStep('validation');
    } catch (error) {
      setLocation(null);
      setDistanceFromOffice(null);
      setIsInOfficeRange(false);
      setLocationError(error.code === 1
        ? 'Location permission is required for verification.'
        : 'Location accuracy is insufficient. Retrying is available; attendance can still be recorded as pending.');
      setStep('validation');
    } finally {
      setLoading(false);
    }
  };

  const handleStartDay = async (reasonOverride = null) => {
    const isMobileDevice = /Mobile|Android|iPhone|iPad/i.test(navigator.userAgent);
    if (!isMobileDevice) {
      // Desktop requires the V1 desktop agent to be installed & running.
      // Always fetch fresh status (do not trust stale state).
      let status = null;
      try { status = await api.agent.status(); setAgentStatus(status); } catch (_) { status = { installed: false, online: false }; }
      const localOk = await (async () => {
        try {
          const controller = new AbortController();
          const t = setTimeout(() => controller.abort(), 1500);
          const res = await fetch('http://127.0.0.1:48121/status', { signal: controller.signal });
          clearTimeout(t);
          if (res.ok) {
            const data = await res.json().catch(() => ({}));
            // Agent can keep its status server up after logout; require an
            // explicit signed-in state before allowing a laptop start.
            return !!(data && data.status === 'ok' && data.loggedIn === true);
          }
        } catch (_) {}
        return false;
      })();
      if (!(localOk || (status && status.online))) {
        toast.error('Desktop agent is required to start your day. Open the Niyantran desktop agent and sign in, then retry.', { duration: 6000 });
        return;
      }
    }
    try {
      setLoading(true);

      const reasonToSend = typeof reasonOverride === 'string' ? reasonOverride : previousDayReason;
      const startDayData = {
        ...(location ? {
          latitude: location.latitude,
          longitude: location.longitude,
          accuracy: location.accuracy,
          timestamp: location.timestamp
        } : {}),
        workFromHome: Boolean(workFromHome),
        monitoringConsent: Boolean(monitoringConsent),
        deviceInfo: {
          ...deviceInfo,
          deviceType: isMobileDevice ? 'Mobile' : 'Desktop'
        }
      };
      if (reasonToSend && reasonToSend.trim()) {
        startDayData.previousDayProgressReason = reasonToSend.trim();
      }

      const response = await api.attendance.startDay(user.id, startDayData);

      if (response.success) {
        const toastMessage = response.message || 'Attendance started successfully.';
        toast(response.locationVerificationStatus === 'Pending' ? toastMessage : toastMessage, {
          duration: 4000,
          style: response.locationVerificationStatus === 'Pending' ? {
            background: '#fef3c7',
            color: '#92400e',
            border: '1px solid #fde68a',
          } : {
            background: '#dcfce7',
            color: '#166534',
            border: '1px solid #bbf7d0',
          },
        });

        setReasonPrompt({ open: false, previousDateLabel: '', minLength: 10 });
        setPreviousDayReason('');

        const callback = onSuccess || onStartDay;
        if (callback) callback(response);
        onClose();

        setTimeout(() => {
          window.location.reload();
        }, 4000); // same as toast duration
      }

    } catch (error) {
      console.error('Start day error:', error);
      const errorData = error.response?.data || error.data || null;

      if (errorData?.code === 'PREVIOUS_DAY_PROGRESS_REASON_REQUIRED') {
        setReasonPrompt({
          open: true,
          previousDateLabel: errorData.previousDateLabel || 'previous working day',
          minLength: errorData.minLength || 10
        });
        toast.error(errorData.error || "Why was the previous day's progress not updated?", {
          duration: 6000,
        });
      } else if (errorData?.code === 'LOCATION_TOO_FAR') {
        toast.error('You are too far from office. Please go to office or select "Work From Home"', {
          duration: 6000,
        });
      } else if (errorData?.code === 'OFFICE_IP_REQUIRED') {
        toast.error('Starting as Office requires the office network. Connect to the office network, or start your day as Work From Home.', {
          duration: 6000,
        });
      } else if (errorData?.code === 'DAY_ALREADY_STARTED') {
        toast.error('Your day has already been started');
        onClose();
      } else {
        toast.error(errorData?.error || error.message || 'Failed to start day');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible' && isOpen) fetchAgentStatus(); }
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [isOpen]);

  // Office start requires BOTH the office geofence and the office network
  // address (the server enforces the IP side; this only shapes the UI).
  const officeIpMissing = Boolean(
    officeNetwork?.configured && officeNetwork.ipAddress && !officeNetwork.onOfficeNetwork
  );
  const canStartOffice = isInOfficeRange && !officeIpMissing;

  const getLocationStatusColor = () => {
    if (!location) return 'bg-gray-500';
    if (workFromHome) return 'bg-blue-500';
    if (isInOfficeRange) return 'bg-green-500';
    return 'bg-red-500';
  };

  const getLocationStatusText = () => {
    if (!location) return 'Location not detected';
    if (workFromHome) return 'Work From Home';
    if (isInOfficeRange) return 'At Blackhole Office';
    return 'Outside office range';
  };

  const formatDistanceLabel = (meters) => {
    if (!Number.isFinite(meters)) return '—';
    return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;
  };

  return (
    <>
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="w-[95vw] sm:max-w-md max-h-[90vh] overflow-y-auto bg-gray-800/95 backdrop-blur-xl border border-white/10 shadow-2xl rounded-2xl">
        <DialogHeader className="relative pb-2">
          <DialogTitle className="text-lg font-semibold text-white">
            Start Your Work Day
          </DialogTitle>
          <DialogDescription className="text-gray-300 dark:text-gray-400 text-sm">
            Verify your location and start tracking your work hours
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Device Status Bar */}
          <div className="bg-gray-600/50 dark:bg-gray-700/50 backdrop-blur-sm rounded-xl p-3 shadow-lg border border-gray-500/30 dark:border-gray-600/30">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center space-x-3">
                <div className="flex items-center space-x-1">
                  {isOnline ? (
                    <Wifi className="w-3.5 h-3.5 text-green-400" />
                  ) : (
                    <WifiOff className="w-3.5 h-3.5 text-red-400" />
                  )}
                  <span className={`font-semibold ${isOnline ? 'text-green-400' : 'text-red-400'}`}>
                    {isOnline ? 'Online' : 'Offline'}
                  </span>
                </div>
                
                {batteryLevel !== null && (
                  <div className="flex items-center space-x-1">
                    <Battery className="w-3.5 h-3.5 text-white" />
                    <span className="font-semibold text-white">{batteryLevel}%</span>
                  </div>
                )}
                
                <div className="flex items-center space-x-1">
                  <Smartphone className="w-3.5 h-3.5 text-white" />
                  <span className="font-semibold text-white">{deviceInfo.platform || 'Win32'}</span>
                </div>
              </div>
              
              <div className="flex items-center space-x-1.5">
                <Clock className="w-3.5 h-3.5 text-white" />
                <span className="font-bold text-white">{new Date().toLocaleTimeString()}</span>
              </div>
            </div>
          </div>

          <AnimatePresence mode="wait">
            {/* Step 1: Location Detection */}
            {step === 'location' && (
              <motion.div
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="space-y-4"
              >
                <div className="text-center py-6">
                  <div className="inline-block p-8 bg-gradient-to-br from-blue-500 to-purple-600 rounded-3xl shadow-xl mb-4">
                    <MapPin className="w-20 h-20 text-white" />
                  </div>
                  <h3 className="text-xl font-semibold mb-2 text-white">
                    Location Required
                  </h3>
                  <p className="text-gray-300 dark:text-gray-400 text-sm max-w-sm mx-auto">
                    We need to verify your location to start your work day
                  </p>
                </div>

                {locationError && (
                  <div className="bg-red-900/30 backdrop-blur-sm border border-red-500/30 rounded-xl p-4 shadow-lg">
                    <div className="flex items-start space-x-3">
                      <AlertTriangle className="w-5 h-5 text-red-400 mt-0.5" />
                      <div className="flex-1">
                        <h4 className="font-semibold text-red-300 text-base">Location Error</h4>
                        <p className="text-sm text-red-200 mt-1">{locationError}</p>
                      </div>
                    </div>
                  </div>
                )}

                <Button
                  onClick={handleGetLocation}
                  disabled={loading}
                  className="w-full h-12 text-base bg-green-600 hover:bg-green-700 dark:bg-green-500 dark:hover:bg-green-600 text-white shadow-lg hover:shadow-xl transform hover:scale-[1.02] transition-all duration-200 font-semibold rounded-xl"
                >
                  {loading ? (
                    <div className="flex items-center space-x-2">
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Detecting your current location...</span>
                    </div>
                  ) : (
                    <div className="flex items-center space-x-2">
                      <Navigation className="w-5 h-5" />
                      <span>Get My Location</span>
                    </div>
                  )}
                </Button>
              </motion.div>
            )}

            {/* Step 2: Location check */}
            {step === 'validation' && (
              <motion.div
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="space-y-4"
              >
                {location ? (
                  <>
                    {/* Status header */}
                    <div className="text-center py-4">
                      <div className="relative inline-block mb-4">
                        <div className={`absolute inset-0 ${getLocationStatusColor()} opacity-30 rounded-full blur-2xl animate-pulse`}></div>
                        <div className={`relative w-20 h-20 ${getLocationStatusColor()} rounded-full flex items-center justify-center shadow-2xl`}>
                          {workFromHome ? (
                            <Home className="w-10 h-10 text-white" />
                          ) : isInOfficeRange ? (
                            <CheckCircle className="w-10 h-10 text-white" />
                          ) : (
                            <AlertTriangle className="w-10 h-10 text-white" />
                          )}
                        </div>
                      </div>
                      <h3 className="text-2xl font-bold mb-3 text-white">Location Detected</h3>
                      <Badge
                        variant="outline"
                        className={`px-5 py-2 text-sm font-bold shadow-lg backdrop-blur-sm border ${
                          workFromHome ? 'border-blue-400 text-blue-300 bg-blue-500/20' :
                          isInOfficeRange ? 'border-green-400 text-green-300 bg-green-500/20' :
                          'border-red-400 text-red-300 bg-red-500/20'
                        }`}
                      >
                        {getLocationStatusText()}
                      </Badge>
                    </div>

                    {/* Location details: coordinates, accuracy, distance */}
                    <div className="bg-gray-600/50 dark:bg-gray-700/50 backdrop-blur-sm rounded-xl p-4 shadow-lg border border-gray-500/30 dark:border-gray-600/30 space-y-3">
                      <div className="flex justify-between items-center">
                        <span className="text-sm font-semibold text-gray-300 flex items-center gap-2">
                          <Target className="w-4 h-4 text-blue-400" />
                          Coordinates:
                        </span>
                        <span className="text-sm font-mono font-bold text-blue-400">
                          {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}
                        </span>
                      </div>

                      <div className="flex justify-between items-center">
                        <span className="text-sm font-semibold text-gray-300 flex items-center gap-2">
                          <Navigation className="w-4 h-4 text-purple-400" />
                          Accuracy:
                        </span>
                        <span className="text-sm font-bold text-purple-400">±{Math.round(location.accuracy)}m</span>
                      </div>

                      {distanceFromOffice !== null && (
                        <div className="flex justify-between items-center">
                          <span className="text-sm font-semibold text-gray-300 flex items-center gap-2">
                            <MapPinned className="w-4 h-4 text-green-400" />
                            Distance from Office:
                          </span>
                          <span className="text-sm font-bold text-green-400">
                            {distanceFromOffice >= 1000
                              ? `${(distanceFromOffice / 1000).toFixed(1)} km (${distanceFromOffice.toLocaleString()}m)`
                              : `${distanceFromOffice}m`}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Office network (IP) status — the server requires the office
                        network address before an Office start is accepted. */}
                    {officeNetwork?.configured && (
                      <div className={`rounded-xl p-3 text-xs leading-relaxed border backdrop-blur-sm ${
                        officeNetwork.onOfficeNetwork
                          ? 'border-emerald-500/30 bg-emerald-600/15 text-emerald-200'
                          : officeNetwork.ipAddress
                            ? 'border-amber-500/30 bg-amber-600/15 text-amber-200'
                            : 'border-gray-500/30 bg-gray-600/20 text-gray-300'
                      }`}>
                        {officeNetwork.onOfficeNetwork ? (
                          <span>✅ On office network ({officeNetwork.ipAddress}) — starting as Office is allowed.</span>
                        ) : officeNetwork.ipAddress ? (
                          <span>⚠️ Not on the office network (your address: {officeNetwork.ipAddress}). Starting as Office requires the office network — Work From Home is still available.</span>
                        ) : (
                          <span>Office network status is unavailable on this connection. If you are not on the office network, start your day as Work From Home.</span>
                        )}
                      </div>
                    )}

                    {/* Office range validation / WFH panel */}
                    {!workFromHome ? (
                      <div className={`relative overflow-hidden rounded-xl p-5 shadow-lg backdrop-blur-sm border ${
                        isInOfficeRange
                          ? 'border-green-500/30 bg-green-600/20'
                          : 'border-red-500/30 bg-red-600/20'
                      }`}>
                        <div className="flex items-start space-x-4">
                          <div className={`p-3 rounded-2xl shadow-lg ${isInOfficeRange ? 'bg-green-500' : 'bg-red-500'}`}>
                            {isInOfficeRange ? (
                              <CheckCircle className="w-7 h-7 text-white" />
                            ) : (
                              <AlertTriangle className="w-7 h-7 text-white" />
                            )}
                          </div>
                          <div className="flex-1">
                            <h4 className={`font-bold text-lg mb-2 ${isInOfficeRange ? 'text-green-300' : 'text-red-300'}`}>
                              {isInOfficeRange ? '✅ At Blackhole Office' : '❌ Outside Office Range'}
                            </h4>
                            <p className={`text-sm leading-relaxed ${isInOfficeRange ? 'text-green-200' : 'text-red-200'}`}>
                              {isInOfficeRange
                                ? '🏢 You are at Blackhole Infiverse LLP office location and can start your day.'
                                : `📍 You are ${distanceFromOffice >= 1000 ? `${(distanceFromOffice / 1000).toFixed(1)}km` : `${distanceFromOffice}m`} away from office (allowed: ${officeConfig?.radius || FALLBACK_OFFICE.radius}m). You cannot start day as Office from this location.`}
                            </p>

                            {!isInOfficeRange && (
                              <div className="mt-4 p-4 bg-yellow-600/20 backdrop-blur-sm border border-yellow-500/30 rounded-xl shadow-md">
                                <p className="text-sm text-yellow-300 font-bold mb-2 flex items-center gap-2">
                                  <Building className="w-5 h-5" />
                                  Office Location:
                                </p>
                                <p className="text-xs text-yellow-200 leading-relaxed">
                                  {OFFICE_ADDRESS}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="relative overflow-hidden rounded-xl p-4 shadow-lg backdrop-blur-sm border border-blue-500/30 bg-blue-600/20">
                        <div className="flex items-start space-x-3">
                          <div className="p-2.5 rounded-xl bg-blue-500 shadow-md">
                            <Home className="w-6 h-6 text-white" />
                          </div>
                          <div className="flex-1">
                            <h4 className="font-bold text-base text-blue-300 mb-1">
                              🏠 Work From Home Active
                            </h4>
                            <p className="text-xs text-blue-200 leading-relaxed">
                              {!isInOfficeRange
                                ? `📍 You are ${distanceFromOffice >= 1000 ? `${(distanceFromOffice / 1000).toFixed(1)}km` : `${distanceFromOffice}m`} away from office premises. You can start your day remotely from home.`
                                : '📍 You are within office range, but opted to start work from home today.'}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Work location choice */}
                    <div className="space-y-3">
                      <h4 className="font-bold text-base text-white flex items-center gap-2">
                        <MapPinned className="w-5 h-5 text-blue-400" />
                        Choose Work Location:
                      </h4>

                      <div className="grid grid-cols-2 gap-3">
                        <Button
                          variant={!workFromHome ? "default" : "outline"}
                          onClick={() => {
                            if (canStartOffice) setWorkFromHome(false);
                          }}
                          disabled={!canStartOffice}
                          className={`relative h-20 flex-col space-y-2 transition-all duration-200 ${
                            !canStartOffice
                              ? 'border border-gray-600/40 bg-gray-700/30 text-gray-400 cursor-not-allowed opacity-40'
                              : !workFromHome
                                ? 'bg-blue-500/90 hover:bg-blue-600/90 text-white shadow-lg border border-blue-400/50'
                                : 'border border-gray-500/30 bg-gray-600/50 hover:bg-gray-600/60 text-white backdrop-blur-sm'
                          }`}
                        >
                          <Building className="w-7 h-7" />
                          <span className="font-semibold text-sm">Office</span>
                          {!isInOfficeRange && (
                            <span className="text-[10px] font-bold bg-red-500/40 text-red-200 px-2 py-0.5 rounded-full">
                              Too far ({distanceFromOffice ? formatDistanceLabel(distanceFromOffice) : 'outside range'})
                            </span>
                          )}
                          {isInOfficeRange && officeIpMissing && (
                            <span className="text-[10px] font-bold bg-amber-500/40 text-amber-100 px-2 py-0.5 rounded-full">
                              Office network required
                            </span>
                          )}
                          {!workFromHome && canStartOffice && (
                            <div className="absolute top-2 right-2 w-2.5 h-2.5 bg-green-400 rounded-full animate-pulse shadow-lg"></div>
                          )}
                        </Button>

                        <Button
                          variant={workFromHome ? "default" : "outline"}
                          onClick={() => setWorkFromHome(true)}
                          className={`relative h-20 flex-col space-y-2 transition-all duration-200 ${
                            workFromHome
                              ? 'bg-green-500/90 hover:bg-green-600/90 text-white shadow-lg border border-green-400/50'
                              : 'border border-gray-500/30 bg-gray-600/50 hover:bg-gray-600/60 text-white backdrop-blur-sm'
                          }`}
                        >
                          <Home className="w-7 h-7" />
                          <span className="font-semibold text-sm">Work From Home</span>
                          {workFromHome && (
                            <div className="absolute top-2 right-2 w-2.5 h-2.5 bg-blue-400 rounded-full animate-pulse shadow-lg"></div>
                          )}
                        </Button>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleGetLocation}
                      disabled={loading}
                      className="w-full border-gray-500/40 text-white"
                    >
                      {loading ? 'Detecting your current location...' : 'Retry location detection'}
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="text-center py-4">
                      <MapPin className="w-12 h-12 text-blue-300 mx-auto mb-3" />
                      <h3 className="text-xl font-semibold text-white">
                        Attendance can be recorded pending verification
                      </h3>
                      <p className="text-sm text-gray-300 mt-2">
                        {locationError || 'Location unavailable. You can retry or start with verification pending.'}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleGetLocation}
                      disabled={loading}
                      className="w-full border-gray-500/40 text-white"
                    >
                      {loading ? 'Detecting your current location...' : 'Retry location detection'}
                    </Button>
                  </>
                )}

                {/* Workday Monitoring Authorization (Milestone 3 - F10, F11) */}
                <div className="bg-gray-700/60 backdrop-blur-sm rounded-xl p-4 shadow-lg border border-gray-600/50 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2.5">
                      <div className={`p-2 rounded-lg ${monitoringConsent ? 'bg-indigo-500/20 text-indigo-400' : 'bg-gray-600/40 text-gray-400'}`}>
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-white flex items-center gap-1.5">
                          Workday Monitoring Authorization
                          <Badge variant="outline" className="text-[10px] py-0 px-1.5 border-indigo-400/50 text-indigo-300">
                            Privacy Shield Active
                          </Badge>
                        </h4>
                        <p className="text-xs text-gray-300">
                          Explicit employee consent for desktop work telemetry
                        </p>
                      </div>
                    </div>
                    
                    {/* Consent Toggle */}
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        id="monitoring-consent-toggle"
                        checked={monitoringConsent}
                        onChange={(e) => setMonitoringConsent(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                    </label>
                  </div>

                  {/* Privacy Disclosures (What IS and is NOT monitored) */}
                  <div className="pt-2 border-t border-gray-600/40 space-y-2 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {/* What is collected */}
                      <div className="bg-emerald-950/30 border border-emerald-500/20 rounded-lg p-2.5 space-y-1">
                        <div className="font-semibold text-emerald-400 flex items-center gap-1 text-[11px]">
                          <CheckCircle className="w-3.5 h-3.5" /> Disclosed Telemetry:
                        </div>
                        <ul className="text-emerald-200/80 text-[10px] space-y-0.5 list-disc list-inside">
                          <li>Active application name &amp; category</li>
                          <li>Active window / browser tab title</li>
                          <li>Periodic screen snapshots while your workday is open</li>
                          <li>Focus duration, active work time &amp; 60-second input counts</li>
                        </ul>
                      </div>

                      {/* What is strictly blocked */}
                      <div className="bg-rose-950/30 border border-rose-500/20 rounded-lg p-2.5 space-y-1">
                        <div className="font-semibold text-rose-400 flex items-center gap-1 text-[11px]">
                          <AlertTriangle className="w-3.5 h-3.5" /> Strictly Excluded & Blocked:
                        </div>
                        <ul className="text-rose-200/80 text-[10px] space-y-0.5 list-disc list-inside">
                          <li>NO captures of privacy apps — WhatsApp, Telegram, mail, photos, drives</li>
                          <li>Privacy window titles show as &quot;Private&quot; and are never snapshotted</li>
                          <li>NO keystroke text, passwords, or clipboard capture</li>
                        </ul>
                      </div>
                    </div>

                    {!monitoringConsent ? (
                      <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                        <span>
                          <strong>Decoupled Attendance:</strong> Attendance hours will record accurately. Monitoring status will display as <em>"Disconnected / Not Monitored"</em>.
                        </span>
                      </div>
                    ) : (
                      <p className="text-[10px] text-gray-400 italic">
                        Telemetry is governed by a renewable 60s lease and stops immediately upon End Day.
                      </p>
                    )}
                  </div>
                </div>

                {/* Desktop agent requirement notice */}
                {!isMobileDevice && agentStatus && !agentStatus.online && (
                  <div className="bg-amber-900/30 border border-amber-500/30 rounded-xl p-3 text-sm text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold">Desktop agent required</p>
                    <p className="text-xs text-amber-300/80 mt-1">Open the Niyantran desktop agent and sign in with your account, then retry. (Download it from your dashboard if not installed.)</p>
                    <button
                      type="button"
                      onClick={() => { window.location.href = 'niyantran://open'; }}
                      className="mt-2 text-xs underline text-amber-200 hover:text-amber-100"
                    >
                      Open Agent
                    </button>
                  </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex space-x-3 pt-4">
                  <Button
                    variant="outline"
                    onClick={() => setStep('location')}
                    className="flex-1 h-11 border border-gray-500/30 bg-gray-600/50 hover:bg-gray-600/60 text-white backdrop-blur-sm font-semibold transition-all duration-200"
                  >
                    Back
                  </Button>
                  
                  <Button
                    onClick={handleStartDay}
                    disabled={
                      loading ||
                      (!isMobileDevice && !(agentStatus && agentStatus.online)) ||
                      (location && !workFromHome && !canStartOffice)
                    }
                    className="flex-1 h-11 bg-green-500/90 hover:bg-green-600/90 text-white shadow-lg font-semibold transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed border border-green-400/50"
                  >
                    {loading ? (
                      <div className="flex items-center space-x-2">
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Starting...</span>
                      </div>
                    ) : (
                      <div className="flex items-center space-x-2">
                        <CheckCircle className="w-5 h-5" />
                        <span>Start Day</span>
                      </div>
                    )}
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </DialogContent>
    </Dialog>

    {/* Strict Warning Prompt: Missing Previous Day Progress */}
    <Dialog
      open={reasonPrompt.open}
      onOpenChange={(open) => {
        if (!open) setReasonPrompt((prev) => ({ ...prev, open: false }));
      }}
    >
      <DialogContent className="w-[95vw] max-w-md border border-red-500/40 bg-gray-800/95 backdrop-blur-xl text-white shadow-2xl rounded-2xl p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-red-400 flex items-center gap-2">
            <AlertTriangle className="w-5 h-5" />
            Previous Day Progress Not Updated
          </DialogTitle>
          <DialogDescription className="text-sm text-gray-300 pt-1">
            Why was the previous day&apos;s progress ({reasonPrompt.previousDateLabel}) not updated? Please enter a valid reason before starting your day.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <Textarea
            value={previousDayReason}
            onChange={(e) => setPreviousDayReason(e.target.value)}
            placeholder="Explain why yesterday's progress update was missed..."
            rows={3}
            maxLength={500}
            className="bg-gray-700/60 border-gray-600 text-white placeholder:text-gray-400"
          />
          <p className="text-xs text-gray-400">
            {previousDayReason.trim().length} / {reasonPrompt.minLength || 10} characters minimum
          </p>
        </div>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setReasonPrompt((prev) => ({ ...prev, open: false }))}
            className="border-gray-500/40 bg-gray-600/50 text-white hover:bg-gray-600/70"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={loading || previousDayReason.trim().length < (reasonPrompt.minLength || 10)}
            onClick={() => handleStartDay(previousDayReason)}
            className="bg-green-500/90 hover:bg-green-600/90 text-white"
          >
            {loading ? 'Starting Day...' : 'Submit Reason & Start Day'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
};

export default EnhancedStartDayDialog;