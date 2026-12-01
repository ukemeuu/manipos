import { describe, expect, it } from 'vitest';
import { DEFAULT_OPENING_HOURS, evaluateStoreOpenStatus } from '../storeHours';

describe('storeHours', () => {
  it('marks store closed when manual storeClosed is true', () => {
    const res = evaluateStoreOpenStatus({
      storeClosed: true,
      openingHours: DEFAULT_OPENING_HOURS,
      now: new Date('2026-12-01T12:00:00+03:00'),
    });
    expect(res.isOpen).toBe(false);
    expect(res.label).toBe('Store Closed');
    expect(res.reason).toBe('manual');
  });

  it('allows orders inside opening hours and blocks orders outside opening hours', () => {
    const hours = DEFAULT_OPENING_HOURS.map((d) => ({ ...d, open: '10:00', close: '21:00', closed: false }));

    const duringHours = evaluateStoreOpenStatus({
      storeClosed: false,
      openingHours: hours,
      timezone: 'Africa/Nairobi',
      now: new Date('2026-12-01T15:30:00+03:00'),
    });
    expect(duringHours.isOpen).toBe(true);

    const beforeOpen = evaluateStoreOpenStatus({
      storeClosed: false,
      openingHours: hours,
      timezone: 'Africa/Nairobi',
      now: new Date('2026-12-01T08:15:00+03:00'),
    });
    expect(beforeOpen.isOpen).toBe(false);
    expect(beforeOpen.label).toBe('Store Closed');
    expect(beforeOpen.nextOpenLabel).toBe('Opens today at 10:00 AM');

    const afterClose = evaluateStoreOpenStatus({
      storeClosed: false,
      openingHours: hours,
      timezone: 'Africa/Nairobi',
      now: new Date('2026-12-01T22:00:00+03:00'),
    });
    expect(afterClose.isOpen).toBe(false);
    expect(afterClose.nextOpenLabel).toBe('Opens tomorrow at 10:00 AM');
  });
});
