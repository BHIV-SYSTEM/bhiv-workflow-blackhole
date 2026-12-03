import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Play, 
  Square, 
  Clock, 
  MapPin, 
  Calendar,
  Target,
  Zap,
  CheckCircle,
  AlertCircle,
  Timer,
  DollarSign,
  TrendingUp,
  Award,
  Activity,
  Smartphone,
  Wifi,
  Battery
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Textarea } from '../ui/textarea';
import { useAuth } from '../../context/auth-context';
import api, { getAuthToken } from '../../lib/api';
import { formatDate } from '../../lib/dateFormat';
import { getFreshLocation } from '../../lib/geolocation';
import { toast } from 'react-hot-toast';

const EnhancedStartEndDay = () => {
  const { user } = useAuth();
  const [todayStatus, setTodayStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [location, setLocation] = useState(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState(null);
  const [reasonModal, setReasonModal] = useState({ open: false, previousDateLabel: '', minLength: 10 });
  const [previousDayReason, setPreviousDayReason] = useState('');

  useEffect(() => {
    fetchTodayStatus();
    getDeviceInfo();
    
    // Update current time every second
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  const fetchTodayStatus = async () => {
    try {
      setLoading(true);
      const response = await api.get('/enhanced-attendance/today-status');
      if (response.data.success) {
        setTodayStatus(response.data.data);
      }
    } catch (error) {
      console.error('Error fetching today status:', error);
      toast.error('Failed to fetch attendance status');
    } finally {
      setLoading(false);
    }
  };

  const getDeviceInfo = () => {
    const info = {
      deviceType: /Mobile|Android|iPhone|iPad/.test(navigator.userAgent) ? 'Mobile' : 'Desktop',
      browser: navigator.userAgent.split(' ').pop(),
      online: navigator.onLine,
      battery: null
    };

    // Get battery info if available
    if ('getBattery' in navigator) {
      navigator.getBattery().then(battery => {
        info.battery = Math.round(battery.level * 100);
        setDeviceInfo(info);
      });
    } else {
      setDeviceInfo(info);
    }
  };

  // Fallback: Get location from IP address (works when GPS fails - NO SOFTWARE NEEDED!)
  const getLocationFromIP = () => {
    return new Promise((resolve, reject) => {
      const services = [
        'https://ipapi.co/json/',
        'https://ip-api.com/json/',
        'https://freeipapi.com/api/json/'
      ];
      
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
            
            if (data.latitude && data.longitude) {
              lat = parseFloat(data.latitude);
              lng = parseFloat(data.longitude);
            } else if (data.lat && data.lon) {
              lat = parseFloat(data.lat);
              lng = parseFloat(data.lon);
            } else if (data.query && data.lat && data.lon) {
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
              accuracy: 5000,
              timestamp: Date.now(),
              source: 'IP'
            });
          })
          .catch(error => {
            console.warn(`IP geolocation service ${index + 1} failed:`, error);
            tryService(index + 1);
          });
      };
      
      tryService(0);
    });
  };

  const getCurrentLocation = () => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        // Fallback to IP-based location (NO SOFTWARE NEEDED!)
        console.log('📍 GPS not available, using IP-based location (no software needed)...');
        getLocationFromIP()
          .then(async (ipLocation) => {
            // Get address for IP location
            const token = getAuthToken();
            const API_URL = import.meta.env.VITE_API_URL || 
              (typeof window !== 'undefined' && window.location.origin.includes('vercel.app')
                ? 'https://blackholeworkflow.onrender.com/api'
                : typeof window !== 'undefined' 
                  ? `${window.location.origin}/api`
                  : 'http://localhost:5000/api');
            
            let address = `${ipLocation.latitude.toFixed(6)}, ${ipLocation.longitude.toFixed(6)}`;
            
            try {
              const geocodeResponse = await fetch(
                `${API_URL}/attendance/reverse-geocode?latitude=${ipLocation.latitude}&longitude=${ipLocation.longitude}`,
                {
                  headers: {
                    'Content-Type': 'application/json',
                    ...(token && { 'x-auth-token': token })
                  }
                }
              );
              
              if (geocodeResponse.ok) {
                const geocodeData = await geocodeResponse.json();
                if (geocodeData.success && geocodeData.data) {
                  address = geocodeData.data.formattedAddress || geocodeData.data.fullAddress || address;
                }
              }
            } catch (geocodeError) {
              console.warn('Reverse geocoding failed:', geocodeError);
            }
            
            const locationData = {
              ...ipLocation,
              address
            };
            
            setLocation(locationData);
            setLocationLoading(false);
            resolve(locationData);
          })
          .catch(() => {
            const error = new Error('Geolocation is not supported and IP location failed');
            error.code = 'NOT_SUPPORTED';
            setLocationLoading(false);
            reject(error);
          });
        return;
      }

      setLocationLoading(true);
      
      // Try with high accuracy first
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          if (!position || !position.coords) {
            // Fallback to IP-based location
            console.log('📍 Invalid GPS data, trying IP-based location...');
            try {
              const ipLocation = await getLocationFromIP();
              const token = getAuthToken();
              const API_URL = import.meta.env.VITE_API_URL || 
                (typeof window !== 'undefined' && window.location.origin.includes('vercel.app')
                  ? 'https://blackholeworkflow.onrender.com/api'
                  : typeof window !== 'undefined' 
                    ? `${window.location.origin}/api`
                    : 'http://localhost:5000/api');
              
              let address = `${ipLocation.latitude.toFixed(6)}, ${ipLocation.longitude.toFixed(6)}`;
              
              try {
                const geocodeResponse = await fetch(
                  `${API_URL}/attendance/reverse-geocode?latitude=${ipLocation.latitude}&longitude=${ipLocation.longitude}`,
                  {
                    headers: {
                      'Content-Type': 'application/json',
                      ...(token && { 'x-auth-token': token })
                    }
                  }
                );
                
                if (geocodeResponse.ok) {
                  const geocodeData = await geocodeResponse.json();
                  if (geocodeData.success && geocodeData.data) {
                    address = geocodeData.data.formattedAddress || geocodeData.data.fullAddress || address;
                  }
                }
              } catch (geocodeError) {
                console.warn('Reverse geocoding failed:', geocodeError);
              }
              
              const locationData = {
                ...ipLocation,
                address
              };
              
              setLocation(locationData);
              setLocationLoading(false);
              resolve(locationData);
            } catch (ipError) {
              setLocationLoading(false);
              const error = new Error('Invalid location data received');
              error.code = 'INVALID_DATA';
              reject(error);
            }
            return;
          }
          
          const { latitude, longitude, accuracy } = position.coords;
          
          try {
            // Get address from coordinates using backend API
            const token = getAuthToken();
            const API_URL = import.meta.env.VITE_API_URL || 
              (typeof window !== 'undefined' && window.location.origin.includes('vercel.app')
                ? 'https://blackholeworkflow.onrender.com/api'
                : typeof window !== 'undefined' 
                  ? `${window.location.origin}/api`
                  : 'http://localhost:5000/api');
            
            let address = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
            
            try {
              const geocodeResponse = await fetch(
                `${API_URL}/attendance/reverse-geocode?latitude=${latitude}&longitude=${longitude}`,
                {
                  headers: {
                    'Content-Type': 'application/json',
                    ...(token && { 'x-auth-token': token })
                  }
                }
              );
              
              if (geocodeResponse.ok) {
                const geocodeData = await geocodeResponse.json();
                if (geocodeData.success && geocodeData.data) {
                  address = geocodeData.data.formattedAddress || geocodeData.data.fullAddress || address;
                }
              }
            } catch (geocodeError) {
              console.warn('Reverse geocoding failed, using coordinates:', geocodeError);
            }
            
            const locationData = {
              latitude,
              longitude,
              accuracy: accuracy || 0,
              address,
              source: 'GPS'
            };
            
            setLocation(locationData);
            setLocationLoading(false);
            resolve(locationData);
          } catch (error) {
            setLocationLoading(false);
            reject(error);
          }
        },
        (error) => {
          // If high accuracy fails, try with lower accuracy
          console.warn('📍 High accuracy GPS failed, trying lower accuracy...', error);
          
          navigator.geolocation.getCurrentPosition(
            async (position) => {
              if (!position || !position.coords) {
                // Fallback to IP-based location
                console.log('📍 Lower accuracy GPS failed, trying IP-based location...');
                try {
                  const ipLocation = await getLocationFromIP();
                  const token = getAuthToken();
                  const API_URL = import.meta.env.VITE_API_URL || 
                    (typeof window !== 'undefined' && window.location.origin.includes('vercel.app')
                      ? 'https://blackholeworkflow.onrender.com/api'
                      : typeof window !== 'undefined' 
                        ? `${window.location.origin}/api`
                        : 'http://localhost:5000/api');
                  
                  let address = `${ipLocation.latitude.toFixed(6)}, ${ipLocation.longitude.toFixed(6)}`;
                  
                  try {
                    const geocodeResponse = await fetch(
                      `${API_URL}/attendance/reverse-geocode?latitude=${ipLocation.latitude}&longitude=${ipLocation.longitude}`,
                      {
                        headers: {
                          'Content-Type': 'application/json',
                          ...(token && { 'x-auth-token': token })
                        }
                      }
                    );
                    
                    if (geocodeResponse.ok) {
                      const geocodeData = await geocodeResponse.json();
                      if (geocodeData.success && geocodeData.data) {
                        address = geocodeData.data.formattedAddress || geocodeData.data.fullAddress || address;
                      }
                    }
                  } catch (geocodeError) {
                    console.warn('Reverse geocoding failed:', geocodeError);
                  }
                  
                  const locationData = {
                    ...ipLocation,
                    address
                  };
                  
                  setLocation(locationData);
                  setLocationLoading(false);
                  resolve(locationData);
                } catch (ipError) {
                  setLocationLoading(false);
                  const enhancedError = new Error(error.message || 'Unable to get location');
                  enhancedError.code = error.code || 0;
                  reject(enhancedError);
                }
                return;
              }
              
              const { latitude, longitude, accuracy } = position.coords;
              
              const token = getAuthToken();
              const API_URL = import.meta.env.VITE_API_URL || 
                (typeof window !== 'undefined' && window.location.origin.includes('vercel.app')
                  ? 'https://blackholeworkflow.onrender.com/api'
                  : typeof window !== 'undefined' 
                    ? `${window.location.origin}/api`
                    : 'http://localhost:5000/api');
              
              let address = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
              
              try {
                const geocodeResponse = await fetch(
                  `${API_URL}/attendance/reverse-geocode?latitude=${latitude}&longitude=${longitude}`,
                  {
                    headers: {
                      'Content-Type': 'application/json',
                      ...(token && { 'x-auth-token': token })
                    }
                  }
                );
                
                if (geocodeResponse.ok) {
                  const geocodeData = await geocodeResponse.json();
                  if (geocodeData.success && geocodeData.data) {
                    address = geocodeData.data.formattedAddress || geocodeData.data.fullAddress || address;
                  }
                }
              } catch (geocodeError) {
                console.warn('Reverse geocoding failed:', geocodeError);
              }
              
              const locationData = {
                latitude,
                longitude,
                accuracy: accuracy || 1000,
                address,
                source: 'GPS_LOW'
              };
              
              setLocation(locationData);
              setLocationLoading(false);
              resolve(locationData);
            },
            (retryError) => {
              // If both GPS attempts fail, try IP-based location as last resort
              console.warn('📍 GPS location failed, trying IP-based location as fallback (NO SOFTWARE NEEDED!)...', retryError);
              getLocationFromIP()
                .then(async (ipLocation) => {
                  const token = getAuthToken();
                  const API_URL = import.meta.env.VITE_API_URL || 
                    (typeof window !== 'undefined' && window.location.origin.includes('vercel.app')
                      ? 'https://blackholeworkflow.onrender.com/api'
                      : typeof window !== 'undefined' 
                        ? `${window.location.origin}/api`
                        : 'http://localhost:5000/api');
                  
                  let address = `${ipLocation.latitude.toFixed(6)}, ${ipLocation.longitude.toFixed(6)}`;
                  
                  try {
                    const geocodeResponse = await fetch(
                      `${API_URL}/attendance/reverse-geocode?latitude=${ipLocation.latitude}&longitude=${ipLocation.longitude}`,
                      {
                        headers: {
                          'Content-Type': 'application/json',
                          ...(token && { 'x-auth-token': token })
                        }
                      }
                    );
                    
                    if (geocodeResponse.ok) {
                      const geocodeData = await geocodeResponse.json();
                      if (geocodeData.success && geocodeData.data) {
                        address = geocodeData.data.formattedAddress || geocodeData.data.fullAddress || address;
                      }
                    }
                  } catch (geocodeError) {
                    console.warn('Reverse geocoding failed:', geocodeError);
                  }
                  
                  const locationData = {
                    ...ipLocation,
                    address
                  };
                  
                  console.log('✅ Using IP-based location as fallback (NO SOFTWARE NEEDED!)');
                  setLocation(locationData);
                  setLocationLoading(false);
                  resolve(locationData);
                })
                .catch(() => {
          setLocationLoading(false);
                  // Ensure error has code property
                  if (!retryError.code && retryError.message) {
                    retryError.code = retryError.message.includes('permission') ? 1 : 
                                    retryError.message.includes('unavailable') ? 2 : 
                                    retryError.message.includes('timeout') ? 3 : 0;
                  }
                  reject(retryError);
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

  const handleStartDay = async (reasonOverride = null) => {
    try {
      setActionLoading(true);
      const isMobileDevice = /Mobile|Android|iPhone|iPad/i.test(navigator.userAgent);
      
      // Get current location (with desktop office network fallback)
      let locationData = null;
      try {
        locationData = await getCurrentLocation();
      } catch (locErr) {
        if (!isMobileDevice) {
          console.log('🖥️ Desktop detected without GPS - using Office network verification path');
          locationData = {
            latitude: 19.1628987,
            longitude: 72.8355871,
            accuracy: 10,
            address: 'Office Desktop (LAN/Wi-Fi)'
          };
        } else {
          throw locErr;
        }
      }
      
      const reasonToSend = typeof reasonOverride === 'string' ? reasonOverride : previousDayReason;
      const response = await api.post('/enhanced-attendance/start-day', {
        ...locationData,
        ...(reasonToSend && reasonToSend.trim() ? { previousDayProgressReason: reasonToSend.trim() } : {}),
        deviceInfo: {
          ...deviceInfo,
          deviceType: isMobileDevice ? 'Mobile' : 'Desktop'
        }
      });

      if (response.data.success) {
        toast.success(response.data.message);
        if (response.data.aimReminder || response.data.data?.aimReminder) {
          toast('🎯 Reminder: Please set your Aim for today in the Set Aims tab.', { duration: 6000 });
        }
        setReasonModal({ open: false, previousDateLabel: '', minLength: 10 });
        setPreviousDayReason('');
        await fetchTodayStatus();
      }
    } catch (error) {
      console.error('Error starting day:', error);
      const errData = error.response?.data || {};
      if (errData.code === 'PREVIOUS_DAY_PROGRESS_REASON_REQUIRED') {
        setReasonModal({
          open: true,
          previousDateLabel: errData.previousDateLabel || 'previous working day',
          minLength: errData.minLength || 10
        });
        toast.error(errData.error || "Why was the previous day's progress not updated?");
      } else {
        const errorMessage = errData.error || error.message || 'Failed to start day';
        toast.error(errorMessage);
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleEndDay = async () => {
    let locationToastId;
    try {
      setActionLoading(true);
      
      locationToastId = toast.loading('Detecting your current location...');
      let locationData = {};
      try {
        locationData = await getFreshLocation();
      } catch (locError) {
        console.warn('Location lookup failed at end day; recording pending verification:', locError);
        const message = locError.code === 1
          ? 'Location permission is required for verification. Ending day with location verification pending.'
          : 'Location accuracy is insufficient. Ending day with location verification pending.';
        toast.error(message, { id: locationToastId });
      }
      
      const response = await api.post('/attendance/end-day/' + user.id, {
        ...locationData,
        notes: '' // You can add a notes input field if needed
      });

      if (response.data?.success || response.success) {
        toast.success(response.data?.message || response.message || 'Day ended successfully');
        const endLocation = response.endDayLocation || response.data?.endDayLocation;
        if (endLocation?.verificationStatus === 'Pending' ||
            response.endDayLocationVerificationStatus === 'Pending') {
          toast('Attendance recorded. Location verification pending.', { duration: 5000 });
        } else if (endLocation?.classification === 'Office') {
          toast.success('Office location verified — Blackhole Infiverse LLP.');
        } else if (endLocation?.classification === 'Remote') {
          toast.success('Remote location verified.');
        }
        const hasReminder = Boolean(response.data?.progressReminder || response.progressReminder);
        if (hasReminder) {
          toast("⚠️ Reminder: Today's daily progress was not updated. You will be asked for a reason at tomorrow's Start Day.", {
            duration: 6000,
          });
        }
        await fetchTodayStatus();
      }
    } catch (error) {
      console.error('Error ending day:', error);
      const errorData = error.response?.data || error;
      let errorMessage = errorData?.error || error.message || 'Failed to end day';
      
      if (errorData?.code === 'DAY_NOT_STARTED') {
        errorMessage = 'You need to start your day first before ending it.';
      } else if (errorData?.code === 'DAY_ALREADY_ENDED') {
        errorMessage = 'Your day has already been ended.';
      }
      
      toast.error(errorMessage, {
        duration: 5000,
        style: {
          background: '#fee2e2',
          color: '#991b1b',
          border: '1px solid #fecaca',
        },
      });
    } finally {
      if (locationToastId) toast.dismiss(locationToastId);
      setActionLoading(false);
    }
  };

  const retryPendingEndDayVerification = async () => {
    if (!user?.id) return;
    setLocationLoading(true);
    try {
      const locationData = await getFreshLocation();
      const response = await api.attendance.retryLocation(user.id, {
        ...locationData,
        locationType: 'EndDay'
      });
      toast(response.message || 'End Day location verification updated.');
      await fetchTodayStatus();
    } catch (error) {
      toast.error(error.code === 1
        ? 'Location permission is required for verification.'
        : error.response?.data?.error || error.message || 'End Day location verification could not be completed.');
    } finally {
      setLocationLoading(false);
    }
  };

  const formatTime = (date) => {
    return new Date(date).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  };

  const formatDuration = (hours) => {
    const h = Math.floor(hours);
    const m = Math.floor((hours % 1) * 60);
    return `${h}h ${m}m`;
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'Present': return 'from-green-500 to-emerald-500';
      case 'Half Day': return 'from-yellow-500 to-orange-500';
      case 'Late': return 'from-orange-500 to-red-500';
      case 'Not Started': return 'from-gray-500 to-slate-500';
      default: return 'from-blue-500 to-cyan-500';
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-8">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="text-center"
        >
          <div className="w-12 h-12 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-600">Loading attendance status...</p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Current Time and Status */}
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="text-center mb-8"
      >
        <div className="text-4xl font-bold text-gray-900 mb-2">
          {currentTime.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
          })}
        </div>
        <div className="text-lg text-gray-600">
          {formatDate(currentTime)}
        </div>
      </motion.div>

      {/* Main Status Card */}
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 0.1 }}
      >
        <Card className="bg-gradient-to-br from-white to-gray-50 border-0 shadow-2xl overflow-hidden">
          <div className={`h-2 bg-gradient-to-r ${getStatusColor(todayStatus?.status)}`}></div>
          
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-2xl font-bold text-gray-900">
                  Today's Attendance
                </CardTitle>
                <CardDescription className="text-lg">
                  {todayStatus?.message || 'Ready to start your day!'}
                </CardDescription>
              </div>
              <Badge 
                variant="outline" 
                className={`px-4 py-2 text-lg font-semibold bg-gradient-to-r ${getStatusColor(todayStatus?.status)} text-white border-0`}
              >
                {todayStatus?.status || 'Not Started'}
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="space-y-6">
            {/* Time Information */}
            {todayStatus?.hasStarted && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="grid grid-cols-1 md:grid-cols-3 gap-4"
              >
                <div className="text-center p-4 bg-blue-50 rounded-xl">
                  <Clock className="w-8 h-8 text-blue-600 mx-auto mb-2" />
                  <p className="text-sm text-gray-600">Start Time</p>
                  <p className="text-lg font-bold text-gray-900">
                    {formatTime(todayStatus.startTime)}
                  </p>
                </div>
                
                {todayStatus.hasEnded ? (
                  <div className="text-center p-4 bg-green-50 rounded-xl">
                    <CheckCircle className="w-8 h-8 text-green-600 mx-auto mb-2" />
                    <p className="text-sm text-gray-600">End Time</p>
                    <p className="text-lg font-bold text-gray-900">
                      {formatTime(todayStatus.endTime)}
                    </p>
                  </div>
                ) : (
                  <div className="text-center p-4 bg-orange-50 rounded-xl">
                    <Timer className="w-8 h-8 text-orange-600 mx-auto mb-2" />
                    <p className="text-sm text-gray-600">Current Hours</p>
                    <p className="text-lg font-bold text-gray-900">
                      {formatDuration(todayStatus.currentHours || 0)}
                    </p>
                  </div>
                )}

                <div className="text-center p-4 bg-purple-50 rounded-xl">
                  <DollarSign className="w-8 h-8 text-purple-600 mx-auto mb-2" />
                  <p className="text-sm text-gray-600">Earned Today</p>
                  <p className="text-lg font-bold text-gray-900">
                    ₹{Math.round((todayStatus.earnedAmount || 0) * 100) / 100}
                  </p>
                </div>
              </motion.div>
            )}
            {todayStatus?.hasStarted && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm">
                  <p className="font-semibold text-blue-900">Start Day: {formatTime(todayStatus.startTime)}</p>
                  <p className="mt-1 text-blue-800">
                    {todayStatus.workLocationType === 'Office'
                      ? 'Blackhole Infiverse LLP (Office)'
                      : todayStatus.locationVerificationStatus === 'Pending'
                        ? 'Location verification pending'
                        : `${todayStatus.startDayLocation?.displayLocation || todayStatus.startDayLocation?.address || 'Remote location'} (WFH/Remote)`}
                  </p>
                </div>
                {todayStatus.hasEnded && (
                  <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm">
                    <p className="font-semibold text-green-900">End Day: {formatTime(todayStatus.endTime)}</p>
                    <p className="mt-1 text-green-800">
                      {todayStatus.endDayLocation?.classification === 'Office'
                        ? 'Blackhole Infiverse LLP (Office)'
                        : todayStatus.endDayLocation?.verificationStatus === 'Pending'
                          ? 'Location verification pending'
                          : `${todayStatus.endDayLocation?.displayLocation || todayStatus.endDayLocation?.address || 'Remote location'} (WFH/Remote)`}
                    </p>
                  </div>
                )}
              </div>
            )}
            {todayStatus?.hasEnded && todayStatus.endDayLocation?.verificationStatus === 'Pending' && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <div>
                  <p>Attendance recorded. Location verification pending.</p>
                  {todayStatus.endDayLocation.verificationAttempts?.length > 0 && (
                    <p className="mt-1 text-xs">
                      Latest retry captured {formatTime(todayStatus.endDayLocation.verificationAttempts.slice(-1)[0].timestamp)} and is recorded separately from End Day.
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={retryPendingEndDayVerification}
                  disabled={locationLoading}
                >
                  {locationLoading ? 'Detecting your current location...' : 'Retry End Day verification'}
                </Button>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              {todayStatus?.canStartDay && (
                <motion.div
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.2 }}
                >
                  <Button
                    onClick={handleStartDay}
                    disabled={actionLoading || locationLoading}
                    className="w-full sm:w-auto px-8 py-4 text-lg font-semibold bg-gradient-to-r from-green-500 to-emerald-500 hover:from-green-600 hover:to-emerald-600 shadow-lg hover:shadow-xl transition-all duration-300"
                  >
                    {actionLoading || locationLoading ? (
                      <div className="flex items-center">
                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin mr-2"></div>
                        {locationLoading ? 'Getting Location...' : 'Starting Day...'}
                      </div>
                    ) : (
                      <div className="flex items-center">
                        <Play className="w-6 h-6 mr-2" />
                        Start Day
                      </div>
                    )}
                  </Button>
                </motion.div>
              )}

              {todayStatus?.canEndDay && (
                <motion.div
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.3 }}
                >
                  <Button
                    onClick={handleEndDay}
                    disabled={actionLoading}
                    className="w-full sm:w-auto px-8 py-4 text-lg font-semibold bg-gradient-to-r from-red-500 to-pink-500 hover:from-red-600 hover:to-pink-600 shadow-lg hover:shadow-xl transition-all duration-300"
                  >
                    {actionLoading ? (
                      <div className="flex items-center">
                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin mr-2"></div>
                        Ending Day...
                      </div>
                    ) : (
                      <div className="flex items-center">
                        <Square className="w-6 h-6 mr-2" />
                        End Day
                      </div>
                    )}
                  </Button>
                </motion.div>
              )}
            </div>

            {/* Progress Bar for Working Hours */}
            {todayStatus?.hasStarted && !todayStatus?.hasEnded && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.4 }}
                className="space-y-2"
              >
                <div className="flex justify-between text-sm text-gray-600">
                  <span>Progress towards 8 hours</span>
                  <span>{formatDuration(todayStatus.currentHours || 0)} / 8h</span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-3">
                  <div 
                    className="bg-gradient-to-r from-blue-500 to-purple-500 h-3 rounded-full transition-all duration-500"
                    style={{ 
                      width: `${Math.min((todayStatus.currentHours || 0) / 8 * 100, 100)}%` 
                    }}
                  ></div>
                </div>
              </motion.div>
            )}

            {/* Device and Location Info */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.5 }}
              className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-gray-200"
            >
              <div className="flex items-center space-x-2 text-sm text-gray-600">
                <Smartphone className="w-4 h-4" />
                <span>{deviceInfo?.deviceType || 'Unknown'}</span>
              </div>
              
              <div className="flex items-center space-x-2 text-sm text-gray-600">
                <Wifi className={`w-4 h-4 ${deviceInfo?.online ? 'text-green-500' : 'text-red-500'}`} />
                <span>{deviceInfo?.online ? 'Online' : 'Offline'}</span>
              </div>
              
              {deviceInfo?.battery && (
                <div className="flex items-center space-x-2 text-sm text-gray-600">
                  <Battery className="w-4 h-4" />
                  <span>{deviceInfo.battery}%</span>
                </div>
              )}
            </motion.div>

            {/* Location Status */}
            {location && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.6 }}
                className="flex items-center justify-center space-x-2 text-sm text-gray-600 bg-gray-50 rounded-lg p-3"
              >
                <MapPin className="w-4 h-4 text-green-500" />
                <span>Location verified</span>
                <Badge variant="outline" className="text-xs">
                  ±{Math.round(location.accuracy)}m
                </Badge>
              </motion.div>
            )}
          </CardContent>
        </Card>
      </motion.div>

      {/* Quick Stats */}
      {todayStatus?.hasStarted && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.7 }}
          className="grid grid-cols-1 md:grid-cols-4 gap-4"
        >
          <Card className="text-center p-4 bg-gradient-to-br from-blue-50 to-cyan-50 border-blue-200">
            <Activity className="w-8 h-8 text-blue-600 mx-auto mb-2" />
            <p className="text-sm text-gray-600">Status</p>
            <p className="font-bold text-blue-900">{todayStatus.status}</p>
          </Card>

          <Card className="text-center p-4 bg-gradient-to-br from-green-50 to-emerald-50 border-green-200">
            <Clock className="w-8 h-8 text-green-600 mx-auto mb-2" />
            <p className="text-sm text-gray-600">Hours Today</p>
            <p className="font-bold text-green-900">
              {formatDuration(todayStatus.totalHours || todayStatus.currentHours || 0)}
            </p>
          </Card>

          <Card className="text-center p-4 bg-gradient-to-br from-purple-50 to-pink-50 border-purple-200">
            <DollarSign className="w-8 h-8 text-purple-600 mx-auto mb-2" />
            <p className="text-sm text-gray-600">Earnings</p>
            <p className="font-bold text-purple-900">
              ₹{Math.round((todayStatus.earnedAmount || 0) * 100) / 100}
            </p>
          </Card>

          <Card className="text-center p-4 bg-gradient-to-br from-orange-50 to-red-50 border-orange-200">
            <Target className="w-8 h-8 text-orange-600 mx-auto mb-2" />
            <p className="text-sm text-gray-600">Efficiency</p>
            <p className="font-bold text-orange-900">
              {todayStatus.totalHours >= 8 ? 'Excellent' : 
               todayStatus.totalHours >= 6 ? 'Good' : 
               todayStatus.totalHours > 0 ? 'Fair' : 'N/A'}
            </p>
          </Card>
        </motion.div>
      )}

      {/* Strict Warning Prompt: Missing Previous Day Progress */}
      <Dialog open={reasonModal.open} onOpenChange={(open) => !open && setReasonModal((prev) => ({ ...prev, open: false }))}>
        <DialogContent className="w-[95vw] max-w-md border border-red-500/40 bg-card text-card-foreground shadow-2xl rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-red-500 flex items-center gap-2">
              <AlertCircle className="w-5 h-5" />
              Previous Day Progress Not Updated
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground pt-1">
              Why was the previous day&apos;s progress ({reasonModal.previousDateLabel}) not updated? Please enter a valid reason before starting your day.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Textarea
              value={previousDayReason}
              onChange={(e) => setPreviousDayReason(e.target.value)}
              placeholder="Explain why yesterday's progress update was missed..."
              rows={3}
              maxLength={500}
            />
            <p className="text-xs text-muted-foreground">
              {previousDayReason.trim().length} / {reasonModal.minLength || 10} characters minimum
            </p>
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setReasonModal((prev) => ({ ...prev, open: false }))}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={actionLoading || previousDayReason.trim().length < (reasonModal.minLength || 10)}
              onClick={() => handleStartDay(previousDayReason)}
            >
              {actionLoading ? 'Starting Day...' : 'Submit Reason & Start Day'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default EnhancedStartEndDay;