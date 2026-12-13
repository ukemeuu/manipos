import { describe, it, expect } from 'vitest';
import { GLOVO_STATUS_MAP, whatsappDispatchLink } from '../deliveryProviders';

describe('GLOVO_STATUS_MAP', () => {
  it('maps pre-pickup states to assigned', () => {
    expect(GLOVO_STATUS_MAP.CREATED).toBe('assigned');
    expect(GLOVO_STATUS_MAP.ACCEPTED).toBe('assigned');
    expect(GLOVO_STATUS_MAP.WAITING_FOR_PICKUP).toBe('assigned');
    expect(GLOVO_STATUS_MAP.SCHEDULED).toBe('assigned');
  });

  it('maps in-transit states to picked_up', () => {
    expect(GLOVO_STATUS_MAP.PICKED).toBe('picked_up');
    expect(GLOVO_STATUS_MAP.WAITING_FOR_DELIVERY).toBe('picked_up');
  });

  it('maps terminal states', () => {
    expect(GLOVO_STATUS_MAP.DELIVERED).toBe('delivered');
    expect(GLOVO_STATUS_MAP.CANCELLED).toBe('failed');
    expect(GLOVO_STATUS_MAP.REJECTED).toBe('failed');
    expect(GLOVO_STATUS_MAP.RETURNED).toBe('failed');
  });
});

describe('whatsappDispatchLink', () => {
  it('builds an international wa.me link with order details', () => {
    const link = whatsappDispatchLink({
      phone: '+254 722 000 111',
      orderLabel: '#A123',
      pickupAddress: 'Kilimani Kitchen, Argwings Kodhek Rd',
      dropoffAddress: 'Westlands, Sarit area',
      pickupCode: '482913',
    });
    expect(link.startsWith('https://wa.me/254722000111?text=')).toBe(true);
    const text = decodeURIComponent(link.split('?text=')[1]);
    expect(text).toContain('New delivery request (#A123)');
    expect(text).toContain('Pickup: Kilimani Kitchen');
    expect(text).toContain('Dropoff: Westlands');
    expect(text).toContain('Pickup code: 482913');
  });

  it('omits the pickup code line when no code is given', () => {
    const link = whatsappDispatchLink({
      phone: '0722000111',
      orderLabel: '#B9',
      pickupAddress: 'A',
      dropoffAddress: 'B',
    });
    expect(decodeURIComponent(link)).not.toContain('Pickup code');
  });
});
