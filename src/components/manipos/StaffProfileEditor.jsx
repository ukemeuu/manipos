import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Upload, X } from 'lucide-react';
import { supabase, setTenantContext } from '../../lib/supabase';

export const STAFF_DOCUMENTS = [
  { key: 'id', label: 'ID Card (front)', urlKey: 'id_front_url', expiryKey: 'id_expiry' },
  { key: 'nhif', label: 'NHIF Card', urlKey: 'nhif_url', expiryKey: 'nhif_expiry' },
  { key: 'nssf', label: 'NSSF Card', urlKey: 'nssf_url', expiryKey: 'nssf_expiry' },
  { key: 'police', label: 'Police Clearance / Good Conduct Certificate', urlKey: 'police_clearance_url', expiryKey: 'police_clearance_expiry' },
  { key: 'hygiene', label: 'Food Hygiene Certificate', urlKey: 'food_hygiene_url', expiryKey: 'food_hygiene_expiry' },
  { key: 'bank', label: 'Bank Proof', urlKey: 'bank_proof_url', expiryKey: 'bank_proof_expiry' },
];

export function docExpiryStatus(expiry, hasUrl) {
  if (!expiry) return hasUrl ? { label: 'No expiry set', tone: 'slate' } : { label: 'Missing', tone: 'slate' };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(`${String(expiry).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(exp.getTime())) return { label: 'No expiry set', tone: 'slate' };
  const days = Math.round((exp - today) / 86400000);
  if (days < 0) return { label: `Expired ${Math.abs(days)}d ago`, tone: 'rose' };
  if (days <= 30) return { label: `Expires in ${days}d`, tone: 'amber' };
  return { label: 'Valid', tone: 'emerald' };
}

const STATUS_STYLES = {
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  amber: 'bg-amber-50 text-amber-700 border-amber-200',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  slate: 'bg-slate-50 text-slate-500 border-slate-200',
};

const ROLES = ['admin', 'manager', 'staff', 'employee', 'hr', 'cashier', 'waiter', 'chef', 'accountant', 'receiver', 'store_clerk', 'stock_controller', 'expense_clerk', 'kds'];

export function StaffProfileEditor({ staff, restaurantId, onClose, onSaved, onRefresh, onPrintIdCard }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingKey, setUploadingKey] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({});
  const [docs, setDocs] = useState({});
  const [showManualLeave, setShowManualLeave] = useState(false);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualForm, setManualForm] = useState({ leave_type: 'Annual Leave', start_date: '', end_date: '', reason: '' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!staff?.id) return;
      try {
        const { data, error } = await supabase
          .from('staff_access')
          .select('*')
          .eq('id', staff.id)
          .eq('restaurant_id', restaurantId)
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        const row = data || staff;
        if (cancelled) return;
        setForm({
          avatar_url: row.avatar_url || '',
          name: row.name || '',
          email: row.email || '',
          phone: row.phone || '',
          job_title: row.job_title || '',
          role: row.role || 'staff',
          staff_code: row.staff_code || '',
          title: row.title || '',
          gender: row.gender || '',
          hire_date: row.hire_date ? String(row.hire_date).slice(0, 10) : '',
          annual_leave_limit: row.annual_leave_limit ?? 21,
          sick_leave_limit: row.sick_leave_limit ?? 15,
          active: row.active !== false,
          emergency_contact_name: row.emergency_contact_name || '',
          emergency_contact_phone: row.emergency_contact_phone || '',
          next_of_kin_name: row.next_of_kin_name || '',
          next_of_kin_phone: row.next_of_kin_phone || '',
          next_of_kin_address: row.next_of_kin_address || '',
          bank_name: row.bank_name || '',
          bank_account_number: row.bank_account_number || '',
        });
        setDocs(row.compliance_docs || {});
      } catch (err) {
        if (!cancelled) setNotice(err.message || 'Could not load the staff profile.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [staff?.id, restaurantId]); // eslint-disable-line react-hooks/exhaustive-deps

  const setField = (key, value) => setForm((p) => ({ ...p, [key]: value }));
  const setDoc = (key, value) => setDocs((p) => ({ ...p, [key]: value }));

  const handleUpload = async (def, file) => {
    if (!file || !staff?.id) return;
    setUploadingKey(def.key);
    setNotice('');
    try {
      setTenantContext(restaurantId);
      const safeName = String(file.name || 'document').replace(/[^a-zA-Z0-9._-]/g, '-');
      const path = `staff-docs/${restaurantId}/${staff.id}/${def.key}-${Date.now()}-${safeName}`;
      const { error } = await supabase.storage.from('menu_images').upload(path, file, { upsert: true });
      if (error) throw error;
      const url = supabase.storage.from('menu_images').getPublicUrl(path).data.publicUrl;
      setDoc(def.urlKey, url);
    } catch (err) {
      setNotice(err.message || 'Upload failed.');
    } finally {
      setUploadingKey('');
    }
  };

  const handlePhotoUpload = async (file) => {
    if (!file || !staff?.id) return;
    setUploadingKey('photo');
    setNotice('');
    try {
      setTenantContext(restaurantId);
      const safeName = String(file.name || 'photo').replace(/[^a-zA-Z0-9._-]/g, '-');
      const path = `staff-photos/${restaurantId}/${staff.id}/avatar-${Date.now()}-${safeName}`;
      const { error } = await supabase.storage.from('menu_images').upload(path, file, { upsert: true });
      if (error) throw error;
      const url = supabase.storage.from('menu_images').getPublicUrl(path).data.publicUrl;
      setField('avatar_url', url);
      setNotice('Photo uploaded — remember to Save profile to keep it on the ID card.');
    } catch (err) {
      setNotice(err.message || 'Photo upload failed.');
    } finally {
      setUploadingKey('');
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!String(form.name || '').trim()) {
      setNotice('Name is required.');
      return;
    }
    setSaving(true);
    setNotice('');
    try {
      setTenantContext(restaurantId);
      const cleanDocs = {};
      STAFF_DOCUMENTS.forEach((def) => {
        cleanDocs[def.urlKey] = String(docs[def.urlKey] || '').trim() || null;
        cleanDocs[def.expiryKey] = docs[def.expiryKey] ? String(docs[def.expiryKey]).slice(0, 10) : null;
      });
      // Preserve unrelated existing compliance keys (e.g. id_back_url).
      const mergedDocs = { ...docs, ...cleanDocs };
      const payload = {
        avatar_url: String(form.avatar_url || '').trim() || null,
        name: String(form.name).trim(),
        email: String(form.email || '').trim().toLowerCase() || null,
        phone: String(form.phone || '').trim() || null,
        job_title: String(form.job_title || '').trim() || null,
        role: form.role || 'staff',
        staff_code: String(form.staff_code || '').trim() || null,
        title: String(form.title || '').trim() || null,
        gender: String(form.gender || '').trim() || null,
        hire_date: form.hire_date || null,
        annual_leave_limit: Number(form.annual_leave_limit || 0),
        sick_leave_limit: Number(form.sick_leave_limit || 0),
        active: Boolean(form.active),
        emergency_contact_name: String(form.emergency_contact_name || '').trim() || null,
        emergency_contact_phone: String(form.emergency_contact_phone || '').trim() || null,
        next_of_kin_name: String(form.next_of_kin_name || '').trim() || null,
        next_of_kin_phone: String(form.next_of_kin_phone || '').trim() || null,
        next_of_kin_address: String(form.next_of_kin_address || '').trim() || null,
        bank_name: String(form.bank_name || '').trim() || null,
        bank_account_number: String(form.bank_account_number || '').trim() || null,
        compliance_docs: mergedDocs,
      };
      const { error } = await supabase
        .from('staff_access')
        .update(payload)
        .eq('id', staff.id)
        .eq('restaurant_id', restaurantId);
      if (error) throw error;
      setNotice('Staff profile saved.');
      await onSaved?.({ ...staff, ...payload });
    } catch (err) {
      setNotice(err.message || 'Could not save the staff profile.');
    } finally {
      setSaving(false);
    }
  };

  const manualDays = (() => {
    if (!manualForm.start_date || !manualForm.end_date) return 0;
    const diff = Math.round((new Date(manualForm.end_date) - new Date(manualForm.start_date)) / 86400000) + 1;
    return diff > 0 ? diff : 0;
  })();

  const saveManualLeave = async (e) => {
    e.preventDefault();
    if (!staff?.id || !restaurantId) return;
    if (!manualForm.start_date || !manualForm.end_date || manualDays <= 0) {
      setNotice('Pick valid start and end dates for the manual leave.');
      return;
    }
    setManualSaving(true);
    setNotice('');
    try {
      setTenantContext(restaurantId);
      let actor = 'Admin';
      try {
        actor = JSON.parse(localStorage.getItem('pin_staff_user') || '{}').name || actor;
      } catch (_) {}
      const dates = [];
      const cursor = new Date(manualForm.start_date);
      const last = new Date(manualForm.end_date);
      let guard = 0;
      while (cursor <= last && guard < 366) {
        dates.push(cursor.toISOString().slice(0, 10));
        cursor.setDate(cursor.getDate() + 1);
        guard += 1;
      }
      const { error } = await supabase.from('leave_requests').insert([
        {
          restaurant_id: restaurantId,
          staff_id: staff.id,
          staff_name: form.name || staff.name || 'Staff',
          staff_email: form.email || staff.email || null,
          leave_type: manualForm.leave_type,
          start_date: manualForm.start_date,
          end_date: manualForm.end_date,
          days_count: manualDays,
          dates,
          reason: manualForm.reason.trim()
            ? `[Manual/offline entry] ${manualForm.reason.trim()}`
            : '[Manual/offline entry] Leave taken offline, recorded by admin.',
          status: 'Approved',
          reviewed_by: `${actor} (manual entry)`,
        },
      ]);
      if (error) throw error;
      setManualForm({ leave_type: 'Annual Leave', start_date: '', end_date: '', reason: '' });
      setShowManualLeave(false);
      setNotice(`Manual leave recorded: ${manualDays} day(s) of ${manualForm.leave_type} approved — balances updated.`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setNotice(err.message || 'Could not record the manual leave.');
    } finally {
      setManualSaving(false);
    }
  };

  const inputCls = 'w-full border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold bg-white';
  const labelCls = 'block text-[11px] font-black uppercase tracking-wide text-slate-400 mb-1';

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-start sm:items-center justify-center p-3 overflow-y-auto">
      <form onSubmit={handleSave} className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl my-4">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl z-10">
          <div>
            <h3 className="text-base font-black text-slate-900">{loading ? 'Staff profile…' : form.name || 'Staff profile'}</h3>
            <p className="text-[11px] text-slate-400">{form.email || staff?.email || ''} · click a staff card in the directory to edit</p>
          </div>
          {onPrintIdCard && (
            <button
              type="button"
              onClick={() =>
                onPrintIdCard({
                  ...staff,
                  ...form,
                  hire_date: form.hire_date || staff.hire_date,
                  avatar_url: form.avatar_url || staff.avatar_url,
                  staff_code: form.staff_code || staff.staff_code,
                })
              }
              className="px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-[11px] font-black cursor-pointer shrink-0"
              title="Print this staff member's ID card"
            >
              Print ID card
            </button>
          )}
          <button type="button" onClick={onClose} className="p-2 rounded-xl hover:bg-slate-100 text-slate-500 cursor-pointer" title="Close">
            <X size={18} />
          </button>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 size={18} className="animate-spin" /> Loading profile…
          </div>
        ) : (
          <div className="px-5 py-4 space-y-5 max-h-[75vh] overflow-y-auto">
            {notice && (
              <p className={`text-xs font-bold rounded-xl px-3 py-2.5 border ${notice.includes('saved') ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
                {notice.includes('saved') ? <CheckCircle2 size={13} className="inline mr-1" /> : <AlertTriangle size={13} className="inline mr-1" />}
                {notice}
              </p>
            )}

            <div>
              <h4 className="text-xs font-black uppercase tracking-widest text-amber-700 mb-2.5">Personal &amp; role</h4>
              <div className="flex flex-wrap items-center gap-3 mb-3 bg-slate-50 border border-slate-200 rounded-2xl p-3">
                {form.avatar_url ? (
                  <img src={form.avatar_url} alt="" className="w-16 h-16 rounded-2xl object-cover border border-slate-200 bg-white" />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-slate-900 text-amber-400 flex items-center justify-center text-xl font-black">
                    {String(form.name || 'S').slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="flex-1 min-w-[220px]">
                  <label className={labelCls}>Staff photo (shown on ID card)</label>
                  <input value={form.avatar_url || ''} onChange={(e) => setField('avatar_url', e.target.value)} placeholder="Paste photo URL…" className={inputCls} />
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-900 text-white text-[11px] font-black cursor-pointer hover:bg-slate-700 shrink-0">
                  {uploadingKey === 'photo' ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                  Upload photo
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handlePhotoUpload(e.target.files?.[0] || null)} />
                </label>
                {form.avatar_url && (
                  <button type="button" onClick={() => setField('avatar_url', '')} className="px-3 py-2.5 rounded-xl border border-rose-200 text-rose-600 text-[11px] font-black cursor-pointer hover:bg-rose-50">
                    Remove
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-1">
                  <label className={labelCls}>Full name *</label>
                  <input value={form.name} onChange={(e) => setField('name', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Email</label>
                  <input type="email" value={form.email} onChange={(e) => setField('email', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Phone</label>
                  <input value={form.phone} onChange={(e) => setField('phone', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Job title</label>
                  <input value={form.job_title} onChange={(e) => setField('job_title', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Role</label>
                  <select value={form.role} onChange={(e) => setField('role', e.target.value)} className={inputCls}>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Staff code</label>
                  <input value={form.staff_code} onChange={(e) => setField('staff_code', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Title</label>
                  <select value={form.title} onChange={(e) => setField('title', e.target.value)} className={inputCls}>
                    <option value="">—</option>
                    <option>Mr.</option>
                    <option>Mrs.</option>
                    <option>Ms.</option>
                    <option>Dr.</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Gender</label>
                  <select value={form.gender} onChange={(e) => setField('gender', e.target.value)} className={inputCls}>
                    <option value="">—</option>
                    <option>Female</option>
                    <option>Male</option>
                    <option>Other</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Hire date</label>
                  <input type="date" value={form.hire_date} onChange={(e) => setField('hire_date', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Annual leave (days)</label>
                  <input type="number" min="0" value={form.annual_leave_limit} onChange={(e) => setField('annual_leave_limit', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Sick leave (days)</label>
                  <input type="number" min="0" value={form.sick_leave_limit} onChange={(e) => setField('sick_leave_limit', e.target.value)} className={inputCls} />
                </div>
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer pt-5">
                  <input type="checkbox" checked={Boolean(form.active)} onChange={(e) => setField('active', e.target.checked)} className="accent-amber-500 w-4 h-4" />
                  Active account (can sign in)
                </label>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-black uppercase tracking-widest text-amber-700 mb-2.5">Emergency contact &amp; next of kin</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Emergency contact name</label>
                  <input value={form.emergency_contact_name} onChange={(e) => setField('emergency_contact_name', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Emergency contact phone</label>
                  <input value={form.emergency_contact_phone} onChange={(e) => setField('emergency_contact_phone', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Next of kin name</label>
                  <input value={form.next_of_kin_name} onChange={(e) => setField('next_of_kin_name', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Next of kin phone</label>
                  <input value={form.next_of_kin_phone} onChange={(e) => setField('next_of_kin_phone', e.target.value)} className={inputCls} />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Next of kin address</label>
                  <input value={form.next_of_kin_address} onChange={(e) => setField('next_of_kin_address', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Bank name</label>
                  <input value={form.bank_name} onChange={(e) => setField('bank_name', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Bank account number</label>
                  <input value={form.bank_account_number} onChange={(e) => setField('bank_account_number', e.target.value)} className={inputCls} />
                </div>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-black uppercase tracking-widest text-amber-700 mb-2.5">Compliance documents &amp; expiry dates</h4>
              <div className="space-y-2.5">
                {STAFF_DOCUMENTS.map((def) => {
                  const url = String(docs[def.urlKey] || '');
                  const expiry = docs[def.expiryKey] ? String(docs[def.expiryKey]).slice(0, 10) : '';
                  const status = docExpiryStatus(expiry, Boolean(url));
                  return (
                    <div key={def.key} className="border border-slate-200 rounded-2xl p-3.5 bg-slate-50/60 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-black text-slate-800 flex-1 min-w-[180px]">{def.label}</p>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${STATUS_STYLES[status.tone]}`}>{status.label}</span>
                        {url && (
                          <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-700 hover:underline">
                            <ExternalLink size={12} /> View document
                          </a>
                        )}
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          value={url}
                          onChange={(e) => setDoc(def.urlKey, e.target.value)}
                          placeholder="Paste document URL…"
                          className="flex-1 border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono bg-white"
                        />
                        <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 text-white text-[11px] font-black cursor-pointer hover:bg-slate-700 shrink-0">
                          {uploadingKey === def.key ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                          Upload
                          <input
                            type="file"
                            accept="image/*,.pdf"
                            className="hidden"
                            onChange={(e) => handleUpload(def, e.target.files?.[0] || null)}
                          />
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 shrink-0">
                          Expires
                          <input
                            type="date"
                            value={expiry}
                            onChange={(e) => setDoc(def.expiryKey, e.target.value)}
                            className="border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold bg-white"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        <div className="px-5 pb-5">
          <div className="border border-dashed border-amber-300 rounded-2xl p-4 bg-amber-50/50 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-black text-slate-900">Manual / offline leave</p>
                <p className="text-[11px] text-slate-500">Record leave this staff member already took offline. It saves as Approved and deducts from their balance immediately.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowManualLeave((v) => !v)}
                className="px-3 py-2 rounded-xl bg-slate-900 text-white text-[11px] font-black cursor-pointer hover:bg-slate-700"
              >
                {showManualLeave ? 'Hide form' : 'Add manual leave'}
              </button>
            </div>
            {showManualLeave && (
              <form onSubmit={saveManualLeave} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <select value={manualForm.leave_type} onChange={(e) => setManualForm((p) => ({ ...p, leave_type: e.target.value }))} className="border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold bg-white">
                    <option>Annual Leave</option>
                    <option>Sick Leave</option>
                    <option>Compassionate Leave</option>
                    <option>Maternity / Paternity</option>
                    <option>Unpaid Leave</option>
                  </select>
                  <input type="date" required value={manualForm.start_date} onChange={(e) => setManualForm((p) => ({ ...p, start_date: e.target.value }))} className="border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold bg-white" />
                  <input type="date" required value={manualForm.end_date} onChange={(e) => setManualForm((p) => ({ ...p, end_date: e.target.value }))} className="border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold bg-white" />
                  <p className="text-xs font-bold text-slate-600 flex items-center">
                    {manualDays > 0 ? `${manualDays} day(s)` : 'Pick dates'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={manualForm.reason}
                    onChange={(e) => setManualForm((p) => ({ ...p, reason: e.target.value }))}
                    placeholder="Reason / note (optional)"
                    className="flex-1 min-w-[200px] border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold bg-white"
                  />
                  <button type="submit" disabled={manualSaving || manualDays <= 0} className="px-4 py-2 rounded-xl bg-amber-400 text-black text-xs font-black disabled:opacity-50 cursor-pointer">
                    {manualSaving ? 'Saving…' : 'Record as taken (Approved)'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-slate-100 sticky bottom-0 bg-white rounded-b-2xl">
          <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-black hover:bg-slate-50 cursor-pointer">
            Close
          </button>
          <button type="submit" disabled={saving || loading} className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black disabled:opacity-50 cursor-pointer">
            {saving ? 'Saving…' : 'Save profile'}
          </button>
        </div>
      </form>
    </div>
  );
}
