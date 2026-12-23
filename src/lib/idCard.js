/**
 * Staff ID card rendering (print/PDF via browser print dialog).
 * Design is per-tenant customizable (restaurant_settings.id_card_*):
 * business name, address, background/accent/text colours, subtitle, logo.
 * Defaults: ManiPOS orange-yellow gradient.
 */

function esc(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function validHex(v, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? String(v) : fallback;
}

export function resolveIdCardDesign(settingsRow = {}, tenantName = '', tenantLogoUrl = '') {
  const logoRaw = String(settingsRow?.logo_url || tenantLogoUrl || '').trim();
  const logoUrl = logoRaw.startsWith('http') || logoRaw.startsWith('data:')
    ? logoRaw
    : logoRaw
      ? `https://manipos.com/${logoRaw.replace(/^\//, '')}`
      : '';
  return {
    businessName: String(settingsRow?.id_card_business_name || tenantName || 'MANIPOS STORE').trim(),
    address: String(settingsRow?.id_card_address || settingsRow?.address || '').trim(),
    subtitle: String(settingsRow?.id_card_subtitle || '').trim(),
    bgColor: validHex(settingsRow?.id_card_bg_color, '#FBBF24'),
    accentColor: validHex(settingsRow?.id_card_accent_color, '#F59E0B'),
    textColor: validHex(settingsRow?.id_card_text_color, '#111111'),
    showLogo: settingsRow?.id_card_show_logo !== false,
    logoUrl,
  };
}

export function buildStaffIdCardHtml(member = {}, design = {}) {
  const name = String(member.name || member.full_name || 'Staff Member').trim() || 'Staff Member';
  const roleLabel = String(member.job_title || member.role || 'Staff').trim().toUpperCase();
  const uuid8 = (v) => (/^[0-9a-f]{8}/i.test(String(v || '')) ? String(v).slice(0, 8).toUpperCase() : '');
  const staffCode =
    String(member.staff_code || '').trim().toUpperCase() ||
    uuid8(member.source_poj_user_id) ||
    uuid8(member.auth_uid) ||
    uuid8(member.id) ||
    'MANI-STAFF';
  const hireDateRaw = member.hire_date
    ? String(member.hire_date).slice(0, 10)
    : member.created_at
      ? String(member.created_at).slice(0, 10)
      : '';
  const hireDate = hireDateRaw && !Number.isNaN(new Date(hireDateRaw).getTime())
    ? new Date(`${hireDateRaw}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : '—';
  const avatarUrl = String(member.avatar_url || '').trim();
  const businessName = String(design.businessName || 'MANIPOS STORE').trim();
  const address = String(design.address || '').trim();
  const subtitle = String(design.subtitle || '').trim();
  const bg = validHex(design.bgColor, '#FBBF24');
  const accent = validHex(design.accentColor, '#F59E0B');
  const text = validHex(design.textColor, '#111111');
  const showLogo = design.showLogo !== false && Boolean(design.logoUrl);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || 'S';

  const photoHtml = avatarUrl
    ? `<img src="${esc(avatarUrl)}" alt="" style="width:112px;height:112px;object-fit:cover;border-radius:14px;border:3px solid rgba(255,255,255,.85);background:#fff;display:block;-webkit-print-color-adjust:exact;print-color-adjust:exact;" />`
    : `<div style="width:112px;height:112px;border-radius:14px;border:3px solid rgba(255,255,255,.85);background:rgba(17,17,17,.88);color:${accent};display:flex;align-items:center;justify-content:center;font-size:38px;font-weight:900;-webkit-print-color-adjust:exact;print-color-adjust:exact;">${esc(initials)}</div>`;

  return `
  <div style="width:460px;margin:24px auto;border-radius:20px;overflow:hidden;background:linear-gradient(135deg,${accent},${bg}) !important;-webkit-print-color-adjust:exact;print-color-adjust:exact;color:${text};font-family:Inter,system-ui,-apple-system,sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.25);">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px 6px;">
      <div style="min-width:0;">
        <div style="font-size:19px;font-weight:900;letter-spacing:.5px;line-height:1.15;">${esc(businessName.toUpperCase())}</div>
        ${subtitle ? `<div style="font-size:10px;font-weight:800;letter-spacing:2.5px;opacity:.75;margin-top:2px;">${esc(subtitle.toUpperCase())}</div>` : ''}
      </div>
      ${showLogo ? `<img src="${esc(design.logoUrl)}" alt="" style="height:52px;width:auto;max-width:110px;object-fit:contain;background:rgba(255,255,255,.92);border-radius:10px;padding:4px;" />` : ''}
    </div>
    <div style="display:flex;gap:18px;padding:14px 20px 8px;align-items:center;">
      ${photoHtml}
      <div style="min-width:0;flex:1;">
        <div style="font-size:23px;font-weight:900;line-height:1.1;word-break:break-word;">${esc(name.toUpperCase())}</div>
        <div style="display:inline-block;margin-top:7px;background:#111111;color:#FBBF24;font-size:11px;font-weight:900;letter-spacing:1.5px;padding:5px 10px;border-radius:999px;-webkit-print-color-adjust:exact;print-color-adjust:exact;">${esc(roleLabel)}</div>
        <div style="font-size:11px;font-weight:700;opacity:.8;margin-top:10px;letter-spacing:.4px;">EMPLOYED SINCE: ${esc(hireDate)}</div>
        <div style="font-size:11px;font-weight:700;opacity:.8;letter-spacing:.4px;">STAFF · ID: ${esc(staffCode)}</div>
      </div>
    </div>
    ${address ? `<div style="padding:8px 20px 16px;font-size:9.5px;font-weight:800;letter-spacing:1.2px;opacity:.78;">${esc(address.toUpperCase())}</div>` : '<div style="height:10px;"></div>'}
  </div>`;
}

export function printStaffIdCard(member = {}, design = {}) {
  const win = window.open('', '_blank', 'width=820,height=900');
  if (!win) return;
  const name = String(member.name || member.full_name || 'Staff Member');
  win.document.write(`<!doctype html><html><head><title>ID Card - ${esc(name)}</title>
    <style>
      @page { size: A4; margin: 12mm; }
      * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body{font-family:Inter,system-ui,-apple-system,sans-serif;padding:24px;color:#0f172a;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      @media print { body { background:#fff !important; } }
    </style></head><body>${buildStaffIdCardHtml(member, design)}</body></html>`);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 350);
}
