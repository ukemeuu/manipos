import { describe, expect, it, vi } from 'vitest';
import { normalizeWhatsAppPhone, sharePdfViaWhatsApp } from '../whatsappPdfShare';

describe('whatsappPdfShare', () => {
  it('normalizes Kenyan local phone numbers to 254 format', () => {
    expect(normalizeWhatsAppPhone('0712 345 678')).toBe('254712345678');
    expect(normalizeWhatsAppPhone('+254 795 384 140')).toBe('254795384140');
    expect(normalizeWhatsAppPhone('')).toBe('');
  });

  it('downloads PDF and opens wa.me link when native file share is unavailable', async () => {
    const saveMock = vi.fn();
    const outputMock = vi.fn(() => new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
    const noticeMock = vi.fn();
    const openMock = vi.fn(() => null);
    vi.stubGlobal('window', { open: openMock });

    try {
      const res = await sharePdfViaWhatsApp({
        doc: { save: saveMock, output: outputMock },
        fileName: 'PO-0001.pdf',
        phone: '0712345678',
        message: 'Hello Supplier',
        title: 'Purchase Order PO-0001',
        onFallbackNotice: noticeMock,
      });

      expect(saveMock).toHaveBeenCalledWith('PO-0001.pdf');
      expect(openMock).toHaveBeenCalledWith(
        'https://wa.me/254712345678?text=Hello%20Supplier',
        '_blank',
        'noopener,noreferrer'
      );
      expect(noticeMock).toHaveBeenCalledTimes(1);
      expect(res.method).toBe('download_and_link');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
