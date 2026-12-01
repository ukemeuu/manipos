export const STORE_DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

export const DEFAULT_OPENING_HOURS = STORE_DAYS.map((day) => ({
  day,
  open: '09:00',
  close: '21:00',
  closed: false,
}));

export function normalizeOpeningHours(rawHours) {
  if (!Array.isArray(rawHours) || rawHours.length === 0) return null;
  const byDay = new Map();
  for (const row of rawHours) {
    if (!row || !row.day) continue;
    const key = String(row.day).trim().toLowerCase();
    byDay.set(key, {
      day: String(row.day).trim(),
      open: String(row.open || '09:00').slice(0, 5),
      close: String(row.close || '21:00').slice(0, 5),
      closed: Boolean(row.closed),
    });
  }
  if (byDay.size === 0) return null;
  return STORE_DAYS.map((day) => byDay.get(day.toLowerCase()) || {
    day,
    open: '09:00',
    close: '21:00',
    closed: false,
  });
}

function parseTimeToMinutes(hhmm) {
  const match = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function formatTime12h(hhmm) {
  const mins = parseTimeToMinutes(hhmm);
  if (mins == null) return String(hhmm || '');
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

function getZonedDayAndMinutes(now, timezone = 'Africa/Nairobi') {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'Africa/Nairobi',
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const weekday = parts.find((p) => p.type === 'weekday')?.value || 'Monday';
    let hour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
    const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    if (hour === 24) hour = 0;
    return { weekday, minutes: hour * 60 + minute };
  } catch {
    const dayIdx = (now.getDay() + 6) % 7;
    return {
      weekday: STORE_DAYS[dayIdx],
      minutes: now.getHours() * 60 + now.getMinutes(),
    };
  }
}

/**
 * Evaluates whether a restaurant microsite is currently open for online orders.
 * Combines manual `storeClosed` toggle and per-day `openingHours` in the store's timezone.
 */
export function evaluateStoreOpenStatus({
  storeClosed = false,
  nextOpeningAt = null,
  openingHours = null,
  timezone = 'Africa/Nairobi',
  now = new Date(),
} = {}) {
  if (storeClosed) {
    return {
      isOpen: false,
      reason: 'manual',
      label: 'Store Closed',
      nextOpenLabel: nextOpeningAt ? `Reopens: ${new Date(nextOpeningAt).toLocaleString()}` : null,
      todayHours: null,
    };
  }

  const schedule = normalizeOpeningHours(openingHours);
  if (!schedule) {
    return {
      isOpen: true,
      reason: 'open',
      label: 'Open Now',
      nextOpenLabel: null,
      todayHours: null,
    };
  }

  const { weekday, minutes } = getZonedDayAndMinutes(now, timezone);
  const todayIdx = STORE_DAYS.findIndex((d) => d.toLowerCase() === weekday.toLowerCase());
  const idx = todayIdx >= 0 ? todayIdx : 0;
  const todayRow = schedule[idx];
  const prevRow = schedule[(idx + 6) % 7];

  const todayOpen = parseTimeToMinutes(todayRow.open);
  const todayClose = parseTimeToMinutes(todayRow.close);
  const todayHours =
    !todayRow.closed && todayOpen != null && todayClose != null
      ? `${formatTime12h(todayRow.open)} – ${formatTime12h(todayRow.close)}`
      : 'Closed today';

  // Check if yesterday's overnight shift (e.g. 18:00 - 02:00) is still open right now
  if (prevRow && !prevRow.closed) {
    const prevOpen = parseTimeToMinutes(prevRow.open);
    const prevClose = parseTimeToMinutes(prevRow.close);
    if (prevOpen != null && prevClose != null && prevClose <= prevOpen && minutes < prevClose) {
      return {
        isOpen: true,
        reason: 'open',
        label: 'Open Now',
        nextOpenLabel: null,
        todayHours,
      };
    }
  }

  if (!todayRow.closed && todayOpen != null && todayClose != null) {
    const inTodayWindow =
      todayClose > todayOpen
        ? minutes >= todayOpen && minutes < todayClose
        : minutes >= todayOpen; // overnight shift starting today
    if (inTodayWindow) {
      return {
        isOpen: true,
        reason: 'open',
        label: 'Open Now',
        nextOpenLabel: null,
        todayHours,
      };
    }
  }

  // Find next opening day/time
  let nextOpenLabel = null;
  if (!todayRow.closed && todayOpen != null && minutes < todayOpen) {
    nextOpenLabel = `Opens today at ${formatTime12h(todayRow.open)}`;
  } else {
    for (let offset = 1; offset <= 7; offset += 1) {
      const candidate = schedule[(idx + offset) % 7];
      if (!candidate.closed && parseTimeToMinutes(candidate.open) != null) {
        const dayPrefix = offset === 1 ? 'tomorrow' : candidate.day;
        nextOpenLabel = `Opens ${dayPrefix} at ${formatTime12h(candidate.open)}`;
        break;
      }
    }
  }

  return {
    isOpen: false,
    reason: 'hours',
    label: 'Store Closed',
    nextOpenLabel,
    todayHours,
  };
}
