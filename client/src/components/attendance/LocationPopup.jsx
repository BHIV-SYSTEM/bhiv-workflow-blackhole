import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  MapPin,
  Home,
  Building,
  CheckCircle,
  AlertTriangle,
  Navigation,
  Clock,
  Wifi,
  Globe,
  Keyboard,
  RefreshCw
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Textarea } from '../ui/textarea';
import { toast } from 'react-hot-toast';
import { formatDate } from '../../lib/dateFormat';
import {
  detectHybridLocation,
  getGPSLocation,
  getManualLocationOptions,
  submitLocationForAttendance,
  calculateDistance,
  OFFICE_CONFIG
} from '../../lib/hybridLocation';

const LocationPopup = ({ isOpen, onClose, onLocationConfirmed, loading }) => {
  const [location, setLocation] = useState(null);
  const [locationError, setLocationError] = useState(null);
  const [workFromHome, setWorkFromHome] = useState(false);
  const [isInOfficeRange, setIsInOfficeRange] = useState(false);
  const [distanceFromOffice, setDistanceFromOffice] = useState(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [detectionSource, setDetectionSource] = useState(null);
  const [manualLocationId, setManualLocationId] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [detectionProgress, setDetectionProgress] = useState([]);

  // Auto-detect location when popup opens
  useEffect(() => {
    if (isOpen) {
      detectLocation();
    }
  }, [isOpen]);

  // Hybrid location detection with fallback chain
  const detectLocation = async () => {
    setLocationLoading(true);
    setLocationError(null);
    setDetectionProgress([]);
    setShowManualEntry(false);
    setLocation(null);

    try {
      const result = await detectHybridLocation();

      // Update progress based on detection history
      if (result.detectionHistory && result.detectionHistory.length > 0) {
        const progress = result.detectionHistory.map(h => `${h.name}: ${h.result ? '✓' : '✗'}`);
        setDetectionProgress(progress);
      }

      if (result.requiresManualEntry) {
        // No automatic detection succeeded
        setLocation(null);
        setShowManualEntry(true);
        setLocationError('Could not automatically detect your location. Please select manually.');
        setDetectionProgress(['Manual entry required']);
      } else {
        // Got a location result
        setLocation({
          latitude: result.latitude,
          longitude: result.longitude,
          accuracy: result.accuracy,
          timestamp: result.timestamp || Date.now()
        });
        setDistanceFromOffice(result.distanceFromOffice || null);
        setIsInOfficeRange(result.isInOfficeRange || false);
        setDetectionSource(result.source);

        // Auto-set WFH if not in office
        if (!result.isInOfficeRange && result.workLocation !== 'Office') {
          setWorkFromHome(true);
        } else {
          setWorkFromHome(false);
          setWorkFromHome(false);
        }

        if (result.source === 'office_wifi' || result.source === 'network') {
          setDetectionProgress([`✓ Office Network Detected`]);
          setLocationError(null);
        } else if (result.source === 'ip') {
          setDetectionProgress([`✓ IP Location Detected`]);
          setLocationError(null);
        } else if (result.source === 'gps') {
          setDetectionProgress([`✓ GPS: ${result.isInOfficeRange ? 'At Office' : 'Remote'}`]);
          if (!result.isInOfficeRange) {
            setLocationError(`You are ${result.distanceFromOffice || 0}m from office. Select Work From Home below.`);
          }
        }
      }
    } catch (error) {
      console.error('Location detection error:', error);
      setLocationError(error.message || 'Location detection failed. Please use manual entry.');
      setShowManualEntry(true);
      setDetectionProgress(['Automatic detection failed']);
    } finally {
      setLocationLoading(false);
    }
  };

  // Retry with GPS only
  const retryWithGPS = async () => {
    setShowManualEntry(false);
    setLocationError(null);
    setDetectionProgress(['Trying GPS...']);
    setLocationLoading(true);

    try {
      const result = await getGPSLocation({ timeout: 20000 });

      setLocation({
        latitude: result.latitude,
        longitude: result.longitude,
        accuracy: result.accuracy,
        timestamp: Date.now()
      });
      setDistanceFromOffice(result.distanceFromOffice);
      setIsInOfficeRange(result.isInOfficeRange);
      setDetectionSource('gps');
      setWorkFromHome(!result.isInOfficeRange);
      setDetectionProgress(['✓ GPS acquired']);
      setLocationError(null);
    } catch (error) {
      setLocationError(`GPS failed: ${error.message}. Please use manual entry.`);
      setDetectionProgress(['GPS failed']);
      setShowManualEntry(true);
    } finally {
      setLocationLoading(false);
    }
  };

  // Handle manual location selection
  const handleManualLocationSubmit = async () => {
    if (!manualLocationId) {
      toast.error('Please select a location');
      return;
    }

    const options = getManualLocationOptions();
    const selected = options.find(o => o.value === manualLocationId);
    if (!selected) {
      toast.error('Invalid location selected');
      return;
    }

    const locationData = {
      type: 'manual',
      workLocation: selected.type === 'Office' ? 'Office' : 'WFH',
      address: selected.address,
      source: 'manual',
      confidence: 1.0,
      manualLocationId: selected.value,
      manualNotes: manualNotes,
      notes: `Manually selected: ${selected.label}`
    };

    // Submit to server for audit trail
    try {
      const response = await submitLocationForAttendance(locationData);
      if (response.success) {
        handleConfirmLocation(locationData);
      } else {
        toast.error('Failed to record location');
      }
    } catch (error) {
      toast.error('Failed to record location');
    }
  };

  // Confirm location and proceed
  const handleConfirmLocation = (locationData = null) => {
    const data = locationData || location;

    if (!data) {
      toast.error('Please wait for location to be detected or select manually');
      return;
    }

    // If auto-detected and not at office, require WFH selection
    if (!workFromHome && !isInOfficeRange && data.type !== 'manual') {
      toast.error('You must be at office or select Work From Home option');
      return;
    }

    onLocationConfirmed({
      latitude: data.latitude || OFFICE_CONFIG.coordinates.latitude,
      longitude: data.longitude || OFFICE_CONFIG.coordinates.longitude,
      accuracy: data.accuracy || 0,
      workFromHome,
      workLocation: data.workLocation || (workFromHome ? 'WFH' : 'Office'),
      address: data.address || OFFICE_CONFIG.address,
      distanceFromOffice: distanceFromOffice,
      source: detectionSource || 'manual'
    });
  };

  // Get detection source icon
  const getSourceIcon = () => {
    switch (detectionSource) {
      case 'office_wifi':
      case 'network':
        return <Wifi className="w-4 h-4" />;
      case 'ip':
        return <Globe className="w-4 h-4" />;
      case 'gps':
        return <Navigation className="w-4 h-4" />;
      default:
        return <Keyboard className="w-4 h-4" />;
    }
  };

  // Get status color
  const getLocationStatusColor = () => {
    if (showManualEntry) return 'bg-blue-500';
    if (!location && locationLoading) return 'bg-yellow-500';
    if (workFromHome) return 'bg-blue-500';
    if (isInOfficeRange) return 'bg-green-500';
    if (location) return 'bg-orange-500';
    return 'bg-gray-500';
  };

  // Get status text
  const getLocationStatusText = () => {
    if (showManualEntry) return 'Manual Selection Required';
    if (!location && locationLoading) return 'Detecting location...';
    if (workFromHome) return 'Work From Home';
    if (isInOfficeRange) return 'At Office ✓';
    if (location) return 'Outside Office Range';
    return 'Location not detected';
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent
        className="w-[95vw] max-w-lg max-h-[90vh] overflow-y-auto p-6 rounded-2xl border-2 border-border bg-card text-card-foreground shadow-2xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center space-x-2 text-xl">
            <MapPin className="w-6 h-6 text-blue-600" />
            <span>Location Verification</span>
          </DialogTitle>
          <DialogDescription>
            Hybrid detection: Office WiFi → IP → GPS → Manual
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          {/* Current Time */}
          <div className="text-center p-4 bg-gradient-to-r from-blue-50 to-purple-50 rounded-lg border border-blue-200">
            <div className="flex items-center justify-center gap-2 text-lg font-semibold text-gray-900">
              <Clock className="w-5 h-5 text-blue-600" />
              {new Date().toLocaleTimeString('en-US', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
              })}
            </div>
            <p className="text-sm text-gray-600 mt-1">
              {formatDate(new Date())}
            </p>
          </div>

          {/* Detection Progress */}
          {detectionProgress.length > 0 && (
            <div className="text-xs text-muted-foreground bg-muted/50 p-2 rounded">
              <div className="flex items-center gap-1 mb-1 font-medium">
                {getSourceIcon()}
                <span>Detection: {detectionSource || 'None'}</span>
              </div>
              <div className="space-y-0.5">
                {detectionProgress.map((p, i) => (
                  <div key={i}>{p}</div>
                ))}
              </div>
            </div>
          )}

          {/* Location Status */}
          <div className="text-center">
            <div className={`w-16 h-16 ${getLocationStatusColor()} rounded-full flex items-center justify-center mx-auto mb-4 transition-colors`}>
              {locationLoading ? (
                <div className="w-8 h-8 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : showManualEntry ? (
                <Keyboard className="w-8 h-8 text-white" />
              ) : workFromHome ? (
                <Home className="w-8 h-8 text-white" />
              ) : isInOfficeRange ? (
                <CheckCircle className="w-8 h-8 text-white" />
              ) : (
                <AlertTriangle className="w-8 h-8 text-white" />
              )}
            </div>

            <h3 className="text-lg font-semibold mb-2">{getLocationStatusText()}</h3>

            {location && (
              <div className="text-sm text-gray-600 space-y-1">
                <p>Coordinates: {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}</p>
                <p>Accuracy: ±{Math.round(location.accuracy || 0)}m</p>
                {distanceFromOffice !== null && (
                  <p>Distance from office: {distanceFromOffice}m</p>
                )}
              </div>
            )}
          </div>

          {/* Location Error */}
          {locationError && (
            <Card className="border-orange-200 bg-orange-50">
              <CardContent className="p-4">
                <div className="flex items-start space-x-3">
                  <AlertTriangle className="w-5 h-5 text-orange-600 mt-0.5" />
                  <div className="flex-1">
                    <h4 className="font-medium text-orange-900">Location Notice</h4>
                    <p className="text-sm text-orange-700 mt-1">{locationError}</p>
                    <div className="flex gap-2 mt-2">
                      <Button
                        onClick={retryWithGPS}
                        variant="outline"
                        size="sm"
                        className="border-orange-300 text-orange-700 hover:bg-orange-50"
                      >
                        <Navigation className="w-4 h-4 mr-2" />
                        Try GPS
                      </Button>
                      <Button
                        onClick={() => setShowManualEntry(true)}
                        variant="outline"
                        size="sm"
                        className="border-orange-300 text-orange-700 hover:bg-orange-50"
                      >
                        <Keyboard className="w-4 h-4 mr-2" />
                        Manual Entry
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Manual Entry Form */}
          {showManualEntry && (
            <Card className="border-blue-200 bg-blue-50">
              <CardContent className="p-4 space-y-4">
                <div className="flex items-center gap-2 text-blue-900 font-medium">
                  <Keyboard className="w-5 h-5" />
                  Manual Location Entry
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium">Select Location:</label>
                  <Select value={manualLocationId} onValueChange={setManualLocationId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select your work location" />
                    </SelectTrigger>
                    <SelectContent>
                      {getManualLocationOptions().map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium">Notes (optional):</label>
                  <Textarea
                    placeholder="Add any notes about your location..."
                    value={manualNotes}
                    onChange={(e) => setManualNotes(e.target.value)}
                    rows={2}
                  />
                </div>

                <Button
                  onClick={handleManualLocationSubmit}
                  disabled={!manualLocationId || locationLoading}
                  className="w-full"
                >
                  {locationLoading ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Processing...
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-4 h-4 mr-2" />
                      Confirm Location
                    </>
                  )}
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Office Range Validation (GPS mode) */}
          {!showManualEntry && location && !workFromHome && (
            <Card className={isInOfficeRange ? 'border-green-200 bg-green-50' : 'border-orange-200 bg-orange-50'}>
              <CardContent className="p-4">
                <div className="flex items-start space-x-3">
                  {isInOfficeRange ? (
                    <CheckCircle className="w-5 h-5 text-green-600 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-orange-600 mt-0.5" />
                  )}
                  <div className="flex-1">
                    <h4 className={`font-medium ${isInOfficeRange ? 'text-green-900' : 'text-orange-900'}`}>
                      {isInOfficeRange ? '✅ At Blackhole Office' : '📍 Outside Office Range'}
                    </h4>
                    <p className={`text-sm mt-1 ${isInOfficeRange ? 'text-green-700' : 'text-orange-700'}`}>
                      {isInOfficeRange ?
                        '🏢 You are within office premises. Ready to start!' :
                        `📍 You are ${distanceFromOffice || 0}m from office. Select Work From Home below.`
                      }
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Work Location Options (when location detected) */}
          {!showManualEntry && location && (
            <div className="space-y-3">
              <h4 className="font-medium text-gray-900">Choose Work Location:</h4>

              <div className="grid grid-cols-2 gap-3">
                <Button
                  variant={!workFromHome ? "default" : "outline"}
                  onClick={() => {
                    if (isInOfficeRange) setWorkFromHome(false);
                  }}
                  disabled={!isInOfficeRange}
                  className="h-20 flex-col space-y-2"
                >
                  <Building className="w-6 h-6" />
                  <span>Office</span>
                  {!isInOfficeRange && (
                    <span className="text-xs text-red-600">
                      {distanceFromOffice ? `${Math.round(distanceFromOffice / 1000)}km away` : 'Too far'}
                    </span>
                  )}
                </Button>

                <Button
                  variant={workFromHome ? "default" : "outline"}
                  onClick={() => setWorkFromHome(true)}
                  className="h-20 flex-col space-y-2"
                >
                  <Home className="w-6 h-6" />
                  <span>Work From Home</span>
                  {workFromHome && <span className="text-xs text-green-600">🏠 WFH</span>}
                </Button>
              </div>
            </div>
          )}

          {/* Office Info */}
          <div className="text-xs text-muted-foreground bg-muted/30 p-3 rounded">
            <p className="font-medium mb-1">Office Location:</p>
            <p>{OFFICE_CONFIG.address}</p>
          </div>

          {/* Action Buttons */}
          <div className="flex space-x-3">
            <Button
              variant="outline"
              onClick={onClose}
              className="flex-1"
              disabled={loading}
            >
              Cancel
            </Button>

            {!showManualEntry && (
              <Button
                onClick={() => handleConfirmLocation()}
                disabled={loading || !location || (!isInOfficeRange && !workFromHome)}
                className="flex-1 h-12"
              >
                {loading ? (
                  <div className="flex items-center space-x-2">
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Starting Day...</span>
                  </div>
                ) : (
                  <div className="flex items-center space-x-2">
                    <CheckCircle className="w-5 h-5" />
                    <span>Start Day</span>
                  </div>
                )}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default LocationPopup;