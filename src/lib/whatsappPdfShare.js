/**
 * Normalizes a phone number into digits for WhatsApp wa.me links.
 * Converts local 10-digit Kenyan numbers starting with 0 (e.g. 0712345678) to 254...
 */
export function normalizeWhatsAppPhone(rawPhone) {
  const digits = String(rawPhone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 10) {
    return `254${digits.slice(1)}`;
  }
  return digits;
}

/**
 * Checks synchronously whether the current browser supports Web Share API with PDF files.
 */
export function canNativeSharePdfFile() {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const probe = new File(['%PDF-1.4'], 'probe.pdf', { type: 'application/pdf' });
    return Boolean(navigator.canShare({ files: [probe] }));
  } catch {
    return false;
  }
}

/**
 * Shares a generated jsPDF document via WhatsApp:
 * - On mobile / browsers supporting Web Share API file sharing, opens the native share sheet with the PDF attached and message pre-filled.
 * - On desktop / browsers without file-share support, downloads the PDF file and opens WhatsApp (wa.me) with the pre-filled message so the user can attach the downloaded PDF.
 *
 * Callers that await async PDF generation (e.g. fetching a logo) may pass a pre-opened popup window (`pendingPopup`)
 * created synchronously during the click handler to prevent browser popup blockers.
 */
export async function sharePdfViaWhatsApp({
  doc,
  fileName = 'document.pdf',
  phone = '',
  message = '',
  title = 'Share Document',
  pendingPopup = null,
  onFallbackNotice = null,
}) {
  if (!doc) {
    if (pendingPopup && !pendingPopup.closed) pendingPopup.close();
    return { shared: false, method: 'none' };
  }

  const safeFileName = String(fileName || 'document.pdf').endsWith('.pdf')
    ? String(fileName || 'document.pdf')
    : `${fileName}.pdf`;

  const waPhone = normalizeWhatsAppPhone(phone);
  const baseUrl = waPhone ? `https://wa.me/${waPhone}` : 'https://wa.me/';
  const waUrl = `${baseUrl}?text=${encodeURIComponent(message || '')}`;

  const pdfBlob = doc.output('blob');
  let pdfFile = null;
  try {
    pdfFile = new File([pdfBlob], safeFileName, { type: 'application/pdf' });
  } catch {
    pdfFile = null;
  }

  if (pdfFile && canNativeSharePdfFile()) {
    try {
      await navigator.share({
        files: [pdfFile],
        title,
        text: message,
      });
      if (pendingPopup && !pendingPopup.closed) pendingPopup.close();
      return { shared: true, method: 'native' };
    } catch (err) {
      if (err?.name === 'AbortError') {
        if (pendingPopup && !pendingPopup.closed) pendingPopup.close();
        return { shared: false, cancelled: true, method: 'native' };
      }
      // Fall through to download + wa.me fallback
    }
  }

  doc.save(safeFileName);

  if (pendingPopup && !pendingPopup.closed) {
    try {
      pendingPopup.opener = null;
      pendingPopup.location.href = waUrl;
    } catch {
      window.open(waUrl, '_blank', 'noopener,noreferrer');
    }
  } else if (typeof window !== 'undefined') {
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  }

  onFallbackNotice?.(`PDF (${safeFileName}) downloaded & WhatsApp opened — attach the downloaded PDF in the chat.`);
  return { shared: true, method: 'download_and_link', waUrl, fileName: safeFileName };
}
