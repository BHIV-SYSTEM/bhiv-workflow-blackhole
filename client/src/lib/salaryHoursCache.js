// Shared in-memory cache for /new-salary/hours/all so switching between
// the Hours and Calculation tabs renders immediately (0ms) without firing
// duplicate network requests.

const CACHE_TTL_MS = 60 * 1000;
const cache = new Map();

export function makeSalaryHoursCacheKey(fromDate, toDate, userId) {
  return `${fromDate}|${toDate}|${userId || 'all'}`;
}

export function getCachedSalaryHours(fromDate, toDate, userId) {
  const exactKey = makeSalaryHoursCacheKey(fromDate, toDate, userId);
  const exact = cache.get(exactKey);
  if (exact && Date.now() - exact.at < CACHE_TTL_MS) {
    return exact.users;
  }

  // If the full company list for this exact range is already cached, filter locally in <1ms.
  if (userId) {
    const allEntry = cache.get(makeSalaryHoursCacheKey(fromDate, toDate, null));
    if (allEntry && Date.now() - allEntry.at < CACHE_TTL_MS) {
      return allEntry.users.filter((u) => String(u.userId) === String(userId));
    }
  }

  return null;
}

export function setCachedSalaryHours(fromDate, toDate, userId, users) {
  cache.set(makeSalaryHoursCacheKey(fromDate, toDate, userId), {
    at: Date.now(),
    users,
  });
}

export function clearSalaryHoursCache() {
  cache.clear();
}
