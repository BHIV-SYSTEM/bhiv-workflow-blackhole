export const getFreshLocation = async ({
  maxAttempts = 3,
  timeout = 8000,
  maxAccuracy = 100,
  maxAge = 120000
} = {}) => {
  if (!navigator.geolocation) {
    const error = new Error('Geolocation is not supported');
    error.code = 'UNSUPPORTED';
    throw error;
  }

  let bestReading = null;
  let lastError = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const position = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: attempt !== 1,
          timeout,
          maximumAge: 0
        });
      });
      const reading = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        timestamp: position.timestamp
      };
      const age = Date.now() - reading.timestamp;
      if (
        Number.isFinite(reading.latitude) &&
        reading.latitude >= -90 && reading.latitude <= 90 &&
        Number.isFinite(reading.longitude) &&
        reading.longitude >= -180 && reading.longitude <= 180 &&
        Number.isFinite(reading.accuracy) && reading.accuracy >= 0 &&
        reading.accuracy <= maxAccuracy &&
        age >= -30000 && age <= maxAge &&
        (!bestReading || reading.accuracy < bestReading.accuracy)
      ) {
        bestReading = reading;
      }
    } catch (error) {
      lastError = error;
      if (error.code === 1) break;
    }
  }

  if (bestReading) return bestReading;
  const failure = new Error(lastError?.message || 'Location accuracy is insufficient');
  failure.code = lastError?.code || 'INSUFFICIENT_ACCURACY';
  throw failure;
};
