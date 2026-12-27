import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardList,
  Plus,
  Copy,
  Send,
  Mail,
  MessageCircle,
  Trash2,
  ChevronUp,
  ChevronDown,
  Eye,
  Download,
  Check,
  Link2,
  Users,
  QrCode,
  Printer,
  X,
} from 'lucide-react';
import { supabase, setTenantContext } from '../../lib/supabase';

const QUESTION_TYPES = [
  { id: 'text', label: 'Short answer' },
  { id: 'long_text', label: 'Long answer' },
  { id: 'single_choice', label: 'Single choice' },
  { id: 'multiple_choice', label: 'Multiple choice' },
  { id: 'rating', label: 'Rating (1–5)' },
  { id: 'yes_no', label: 'Yes / No' },
  { id: 'number', label: 'Number' },
  { id: 'email', label: 'Email' },
];

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const slugify = (text) =>
  String(text || 'form')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 48) || 'form';

function normalizePhone(raw) {
  let digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) digits = `254${digits.slice(1)}`;
  else if (digits.length === 9 && !digits.startsWith('254')) digits = `254${digits}`;
  return digits;
}

export function QuestionnaireAdminView({
  restaurantId,
  restaurantName = 'ManiPOS Store',
  staffList = [],
  staffUser = {},
  settings = {},
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [forms, setForms] = useState([]);
  const [responses, setResponses] = useState([]);
  const [broadcasts, setBroadcasts] = useState([]);
  const [selectedFormId, setSelectedFormId] = useState('');
  const [expandedResponseId, setExpandedResponseId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [qrForm, setQrForm] = useState(null);

  const qrImgUrl = (url, size = '360x360') =>
    `https://api.qrserver.com/v1/create-qr-code/?size=${size}&margin=12&data=${encodeURIComponent(url || '')}`;

  const downloadQrPng = async (form) => {
    if (!form) return;
    try {
      const res = await fetch(qrImgUrl(formLink(form), '900x900'));
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `${slugify(form.title || 'feedback')}-qr.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(objUrl);
      setNotice('QR code downloaded.');
    } catch (err) {
      setNotice('Could not download the QR code. Long-press the image to save it instead.');
    }
  };

  const printQr = (form) => {
    if (!form) return;
    const url = formLink(form);
    const win = window.open('', '_blank', 'width=640,height=760');
    if (!win) return;
    win.document.write(`<!doctype html><html><head><title>${form.title} — QR</title>
      <style>
        body{margin:0;font-family:Inter,Arial,sans-serif;background:#fff;color:#111;display:flex;align-items:center;justify-content:center;min-height:100vh}
        .card{text-align:center;padding:48px 40px;max-width:480px}
        h1{font-size:24px;font-weight:900;margin:0 0 6px;letter-spacing:-0.5px}
        p{margin:0 0 22px;font-size:13px;color:#555;font-weight:600}
        img{width:300px;height:300px;display:block;margin:0 auto 18px;border:1px solid #eee;border-radius:16px}
        .url{font-size:11px;font-family:monospace;color:#444;word-break:break-all}
        .brand{margin-top:26px;font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#f59e0b}
      </style></head><body><div class="card">
        <h1>${form.title.replace(/</g, '&lt;')}</h1>
        <p>Scan with your phone camera to give us your feedback</p>
        <img src="${qrImgUrl(url, '600x600')}" alt="QR code" onload="setTimeout(() => window.print(), 400)" />
        <div class="url">${url.replace(/</g, '&lt;')}</div>
        <div class="brand">${String(restaurantName || 'ManiPOS')}</div>
      </div></body></html>`);
    win.document.close();
  };

  const actorName = staffUser?.name || 'Admin';
  const defaultAccent = settings?.brand_accent_color || '#F59E0B';

  const loadAll = async () => {
    if (!restaurantId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setTenantContext(restaurantId);
      const [formsRes, respRes, bcRes] = await Promise.all([
        supabase.from('questionnaire_forms').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }),
        supabase.from('questionnaire_responses').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(500),
        supabase.from('questionnaire_broadcasts').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(20),
      ]);
      const formRows = formsRes.data || [];
      setForms(formRows);
      setResponses(respRes.data || []);
      setBroadcasts(bcRes.data || []);
      if (!selectedFormId && formRows[0]) setSelectedFormId(formRows[0].id);
    } catch (err) {
      setNotice(err.message || 'Could not load questionnaires.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId]);

  const countsByForm = useMemo(() => {
    const map = {};
    responses.forEach((r) => {
      map[r.form_id] = (map[r.form_id] || 0) + 1;
    });
    return map;
  }, [responses]);

  const selectedForm = forms.find((f) => f.id === selectedFormId) || null;
  const selectedResponses = responses.filter((r) => r.form_id === selectedFormId);
  const formLink = (form) =>
    form ? `${window.location.origin}/?page=form&slug=${encodeURIComponent(form.slug)}` : '';

  const copyText = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`${label} copied to clipboard.`);
    } catch (_) {
      window.prompt(`Copy this ${label.toLowerCase()}:`, text);
    }
  };

  const newDraft = (template) => {
    const baseQuestions = (template?.questions || []).map((q) => ({
      id: uid(),
      label: q.label,
      type: q.type || 'text',
      description: q.description || '',
      required: Boolean(q.required),
      options: q.options || [],
    }));
    setDraft({
      id: null,
      title: template?.title || '',
      description: template?.description || '',
      audience: template?.audience || 'both',
      accent_color: defaultAccent,
      is_active: true,
      questions: baseQuestions.length
        ? baseQuestions
        : [{ id: uid(), label: '', type: 'text', description: '', required: false, options: [] }],
    });
  };

  const updateQuestion = (qid, patch) => {
    setDraft((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => (q.id === qid ? { ...q, ...patch } : q)),
    }));
  };

  const moveQuestion = (qid, dir) => {
    setDraft((prev) => {
      const list = [...prev.questions];
      const idx = list.findIndex((q) => q.id === qid);
      const swap = idx + dir;
      if (idx < 0 || swap < 0 || swap >= list.length) return prev;
      [list[idx], list[swap]] = [list[swap], list[idx]];
      return { ...prev, questions: list };
    });
  };

  const saveDraft = async () => {
    if (!restaurantId || !draft) return;
    if (!draft.title.trim()) {
      setNotice('Give the questionnaire a title first.');
      return;
    }
    const cleanQuestions = draft.questions
      .filter((q) => String(q.label || '').trim())
      .map((q) => ({
        id: q.id || uid(),
        label: String(q.label).trim(),
        type: q.type || 'text',
        description: String(q.description || '').trim(),
        required: Boolean(q.required),
        options: Array.isArray(q.options)
          ? q.options.map((o) => String(o).trim()).filter(Boolean)
          : String(q.options || '')
              .split('\n')
              .map((o) => o.trim())
              .filter(Boolean),
      }));
    if (!cleanQuestions.length) {
      setNotice('Add at least one question.');
      return;
    }
    setSaving(true);
    setNotice('');
    try {
      setTenantContext(restaurantId);
      const payload = {
        restaurant_id: restaurantId,
        title: draft.title.trim(),
        description: draft.description.trim() || null,
        audience: draft.audience || 'both',
        accent_color: draft.accent_color || defaultAccent,
        is_active: draft.is_active !== false,
        questions: cleanQuestions,
        updated_at: new Date().toISOString(),
      };
      let savedRow = null;
      if (draft.id) {
        const { data, error } = await supabase
          .from('questionnaire_forms')
          .update(payload)
          .eq('id', draft.id)
          .eq('restaurant_id', restaurantId)
          .select('*')
          .single();
        if (error) throw error;
        savedRow = data;
      } else {
        const slug = `${slugify(payload.title)}-${uid().slice(-6)}`;
        const { data, error } = await supabase
          .from('questionnaire_forms')
          .insert([{ ...payload, slug, created_by: actorName }])
          .select('*')
          .single();
        if (error) throw error;
        savedRow = data;
      }
      setDraft(null);
      setSelectedFormId(savedRow.id);
      setNotice(`Questionnaire saved. Share link: ${formLink(savedRow)}`);
      await loadAll();
    } catch (err) {
      setNotice(err.message || 'Could not save the questionnaire.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (form) => {
    try {
      setTenantContext(restaurantId);
      const { error } = await supabase
        .from('questionnaire_forms')
        .update({ is_active: form.is_active === false })
        .eq('id', form.id)
        .eq('restaurant_id', restaurantId);
      if (error) throw error;
      setForms((prev) => prev.map((f) => (f.id === form.id ? { ...f, is_active: form.is_active === false } : f)));
    } catch (err) {
      setNotice(err.message || 'Could not update the form.');
    }
  };

  const deleteForm = async (form) => {
    if (!window.confirm(`Delete "${form.title}" and all its responses?`)) return;
    try {
      setTenantContext(restaurantId);
      const { error } = await supabase.from('questionnaire_forms').delete().eq('id', form.id).eq('restaurant_id', restaurantId);
      if (error) throw error;
      setForms((prev) => prev.filter((f) => f.id !== form.id));
      if (selectedFormId === form.id) setSelectedFormId('');
      setNotice('Questionnaire deleted.');
    } catch (err) {
      setNotice(err.message || 'Could not delete the form.');
    }
  };

  const sendEmailBroadcast = async () => {
    if (!selectedForm) return;
    const recipients = staffList
      .filter((s) => s.active !== false && s.email)
      .map((s) => ({ email: String(s.email).toLowerCase(), name: s.name || '' }));
    if (!recipients.length) {
      setNotice('No active staff emails found to send to.');
      return;
    }
    if (!window.confirm(`Email "${selectedForm.title}" to ${recipients.length} staff member(s)?`)) return;
    setSaving(true);
    try {
      const { data, error } = await supabase.functions.invoke('questionnaire-broadcast', {
        body: {
          restaurant_id: restaurantId,
          form_id: selectedForm.id,
          recipients,
          sent_by: actorName,
          app_url: window.location.origin,
        },
      });
      if (error) throw error;
      setNotice(`Email broadcast sent to ${data?.sent ?? recipients.length} staff. ${data?.failures?.length ? `Failures: ${data.failures.length}` : ''}`);
      await loadAll();
    } catch (err) {
      setNotice(err.message || 'Email broadcast failed.');
    } finally {
      setSaving(false);
    }
  };

  const sendWhatsAppBroadcast = async () => {
    if (!selectedForm) return;
    const link = formLink(selectedForm);
    const targets = staffList
      .filter((s) => s.active !== false && normalizePhone(s.phone))
      .map((s) => ({
        phone: normalizePhone(s.phone),
        name: s.name || '',
      }));
    if (!targets.length) {
      setNotice('No staff phone numbers found. Add phone numbers in the staff directory first — or copy the link/message below and share manually.');
      return;
    }
    if (!window.confirm(`WhatsApp "${selectedForm.title}" to ${targets.length} staff phone(s) via your configured WhatsApp channel?`)) return;
    setSaving(true);
    try {
      const messages = targets.map((t) => ({
        phone: t.phone,
        text: `Hi ${t.name || 'team'}, please take a moment to complete ${restaurantName}'s questionnaire "${selectedForm.title}": ${link}`,
      }));
      const { data, error } = await supabase.functions.invoke('whatsapp-campaign', {
        body: { restaurantId, actorId: staffUser?.id || null, messages },
      });
      if (error) throw error;
      const successes = Number(data?.successes || 0);
      setNotice(`WhatsApp broadcast sent to ${successes} staff.`);
      setTenantContext(restaurantId);
      await supabase.from('questionnaire_broadcasts').insert([
        { form_id: selectedForm.id, restaurant_id: restaurantId, channel: 'whatsapp', recipient_count: successes, sent_by: actorName },
      ]);
      await loadAll();
    } catch (err) {
      setNotice(err.message || 'WhatsApp broadcast failed — check Settings → Integrations WhatsApp configuration, or share the copy-link manually.');
    } finally {
      setSaving(false);
    }
  };

  const exportResponsesCsv = () => {
    if (!selectedForm) return;
    const questions = Array.isArray(selectedForm.questions) ? selectedForm.questions : [];
    const header = ['Submitted', 'Respondent name', 'Email', 'Phone', 'Source', ...questions.map((q) => q.label)];
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = selectedResponses.map((r) => {
      const answers = r.answers || {};
      return [
        r.created_at,
        r.respondent_name || '',
        r.respondent_email || '',
        r.respondent_phone || '',
        r.source || '',
        ...questions.map((q) => {
          const v = answers[q.id];
          return Array.isArray(v) ? v.join('; ') : v ?? '';
        }),
      ]
        .map(escape)
        .join(',');
    });
    const blob = new Blob([[header.map(escape).join(','), ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugify(selectedForm.title)}-responses.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatAnswer = (value) => {
    if (Array.isArray(value)) return value.join(', ');
    if (value === true) return 'Yes';
    if (value === false) return 'No';
    return String(value ?? '—');
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
        <ClipboardList size={20} className="inline animate-pulse mr-2" /> Loading questionnaires…
      </div>
    );
  }

  const activeStaffCount = staffList.filter((s) => s.active !== false).length;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
              <ClipboardList size={18} className="text-amber-600" /> Questionnaires — {restaurantName}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Build Typeform-style forms for guests and staff, generate a shareable link, broadcast by email or WhatsApp, and review responses here.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => newDraft()} className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black flex items-center gap-1.5">
              <Plus size={14} /> New questionnaire
            </button>
            <button
              type="button"
              onClick={() =>
                newDraft({
                  title: 'Guest feedback',
                  description: 'Tell us how your meal was.',
                  audience: 'guests',
                  questions: [
                    { label: 'How was your food today?', type: 'rating', required: true },
                    { label: 'How was our service?', type: 'rating', required: true },
                    { label: 'Would you visit us again?', type: 'yes_no', required: true },
                    { label: 'Anything we can do better?', type: 'long_text' },
                  ],
                })
              }
              className="px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black hover:bg-slate-700"
            >
              Guest feedback template
            </button>
            <button
              type="button"
              onClick={() =>
                newDraft({
                  title: 'Staff check-in',
                  description: 'A quick check-in from your team.',
                  audience: 'staff',
                  questions: [
                    { label: 'How are you feeling about work this week?', type: 'rating', required: true },
                    { label: 'Do you have the tools you need to do your job?', type: 'yes_no' },
                    { label: 'Anything you want management to know?', type: 'long_text' },
                  ],
                })
              }
              className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-black hover:bg-slate-50"
            >
              Staff check-in template
            </button>
          </div>
        </div>
        {notice && <p className="mt-4 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-slate-700 break-words">{notice}</p>}
      </div>

      {draft && (
        <div className="bg-white border-2 border-amber-300 rounded-2xl p-5 shadow-sm space-y-4">
          <h4 className="text-sm font-black text-slate-900">{draft.id ? 'Edit questionnaire' : 'New questionnaire'}</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input value={draft.title} onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))} placeholder="Questionnaire title *" className="sm:col-span-1 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold" />
            <select value={draft.audience} onChange={(e) => setDraft((p) => ({ ...p, audience: e.target.value }))} className="border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold">
              <option value="both">Guests & staff</option>
              <option value="guests">Guests only</option>
              <option value="staff">Staff only</option>
            </select>
            <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
              Accent colour
              <input type="color" value={draft.accent_color || '#F59E0B'} onChange={(e) => setDraft((p) => ({ ...p, accent_color: e.target.value }))} className="w-10 h-9 rounded cursor-pointer" />
            </label>
          </div>
          <textarea rows={2} value={draft.description} onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))} placeholder="Short description shown on the first screen (optional)" className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm" />

          <div className="space-y-3">
            {draft.questions.map((q, idx) => {
              const needsOptions = q.type === 'single_choice' || q.type === 'multiple_choice';
              const optionsText = Array.isArray(q.options) ? q.options.join('\n') : String(q.options || '');
              return (
                <div key={q.id} className="border border-slate-200 rounded-2xl p-4 bg-slate-50/60 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-full bg-slate-900 text-white text-xs font-black flex items-center justify-center shrink-0">{idx + 1}</span>
                    <select value={q.type} onChange={(e) => updateQuestion(q.id, { type: e.target.value })} className="border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold bg-white">
                      {QUESTION_TYPES.map((t) => (
                        <option key={t.id} value={t.id}>{t.label}</option>
                      ))}
                    </select>
                    <span className="flex-1" />
                    <button type="button" onClick={() => moveQuestion(q.id, -1)} className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50" title="Move up"><ChevronUp size={14} /></button>
                    <button type="button" onClick={() => moveQuestion(q.id, 1)} className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50" title="Move down"><ChevronDown size={14} /></button>
                    <button
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, questions: p.questions.filter((x) => x.id !== q.id) }))}
                      className="p-1.5 rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                      title="Delete question"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <input value={q.label} onChange={(e) => updateQuestion(q.id, { label: e.target.value })} placeholder={`Question ${idx + 1} *`} className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold bg-white" />
                  <input value={q.description} onChange={(e) => updateQuestion(q.id, { description: e.target.value })} placeholder="Helper text (optional)" className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs bg-white" />
                  {needsOptions && (
                    <textarea
                      rows={3}
                      value={optionsText}
                      onChange={(e) => updateQuestion(q.id, { options: e.target.value })}
                      placeholder={'One option per line, e.g.\nVery good\nGood\nFair\nPoor'}
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs bg-white"
                    />
                  )}
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer">
                    <input type="checkbox" checked={Boolean(q.required)} onChange={(e) => updateQuestion(q.id, { required: e.target.checked })} className="accent-amber-500 w-4 h-4" />
                    Required question
                  </label>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setDraft((p) => ({ ...p, questions: [...p.questions, { id: uid(), label: '', type: 'text', description: '', required: false, options: [] }] }))}
              className="px-4 py-2.5 rounded-xl border border-dashed border-slate-300 text-xs font-black hover:bg-slate-50"
            >
              + Add question
            </button>
            <span className="flex-1" />
            <button type="button" onClick={() => setDraft(null)} className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-black hover:bg-slate-50">
              Cancel
            </button>
            <button type="button" onClick={saveDraft} disabled={saving} className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black disabled:opacity-50 flex items-center gap-1.5">
              <Check size={14} /> {saving ? 'Saving…' : draft.id ? 'Save changes' : 'Create & generate link'}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="space-y-3">
          {forms.map((form) => (
            <div
              key={form.id}
              className={`bg-white border rounded-2xl p-4 shadow-sm cursor-pointer ${selectedFormId === form.id ? 'border-amber-400 ring-1 ring-amber-200' : 'border-slate-200'}`}
              onClick={() => setSelectedFormId(form.id)}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-black text-slate-900">{form.title}</p>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${form.is_active === false ? 'bg-slate-100 text-slate-500 border-slate-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                  {form.is_active === false ? 'Off' : 'Live'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 capitalize">
                {form.audience === 'both' ? 'Guests & staff' : form.audience} · {(form.questions || []).length} question(s) · {countsByForm[form.id] || 0} response(s)
              </p>
              <div className="flex items-center gap-1.5 mt-3" onClick={(e) => e.stopPropagation()}>
                <button type="button" onClick={() => copyText(formLink(form), 'Form link')} className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold flex items-center gap-1"><Link2 size={12} /> Copy link</button>
                <button type="button" onClick={() => { setSelectedFormId(form.id); setQrForm(form); }} className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[11px] font-bold flex items-center gap-1 hover:bg-amber-100"><QrCode size={12} /> QR</button>
                <button type="button" onClick={() => { setSelectedFormId(form.id); setDraft({ ...form, questions: (form.questions || []).map((q) => ({ ...q })) }); }} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-bold hover:bg-slate-50">Edit</button>
                <button type="button" onClick={() => toggleActive(form)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-bold hover:bg-slate-50">{form.is_active === false ? 'Turn on' : 'Turn off'}</button>
                <button type="button" onClick={() => deleteForm(form)} className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50" title="Delete"><Trash2 size={13} /></button>
              </div>
            </div>
          ))}
          {forms.length === 0 && !draft && (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 text-center text-xs text-slate-400">
              No questionnaires yet. Create one or start from a template above.
            </div>
          )}
        </div>

        <div className="lg:col-span-2 space-y-5">
          {selectedForm ? (
            <>
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 text-white space-y-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-amber-400">Share this questionnaire</p>
                  <p className="text-sm font-black mt-1">{selectedForm.title}</p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input readOnly value={formLink(selectedForm)} className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-xs font-mono text-slate-200" />
                  <button type="button" onClick={() => copyText(formLink(selectedForm), 'Form link')} className="px-4 py-2.5 rounded-xl bg-amber-400 text-black text-xs font-black flex items-center justify-center gap-1.5">
                    <Copy size={14} /> Copy link
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <button type="button" onClick={() => setQrForm(selectedForm)} className="px-4 py-3 rounded-xl bg-amber-400 text-black text-xs font-black flex items-center justify-center gap-1.5">
                    <QrCode size={14} /> QR code
                  </button>
                  <button type="button" onClick={sendEmailBroadcast} disabled={saving} className="px-4 py-3 rounded-xl bg-white text-black text-xs font-black flex items-center justify-center gap-1.5 disabled:opacity-50">
                    <Mail size={14} /> Email staff ({staffList.filter((s) => s.active !== false && s.email).length})
                  </button>
                  <button type="button" onClick={sendWhatsAppBroadcast} disabled={saving} className="px-4 py-3 rounded-xl bg-emerald-500 text-white text-xs font-black flex items-center justify-center gap-1.5 disabled:opacity-50">
                    <MessageCircle size={14} /> WhatsApp staff ({staffList.filter((s) => s.active !== false && normalizePhone(s.phone)).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText(`Hi team, please complete ${restaurantName}'s questionnaire "${selectedForm.title}": ${formLink(selectedForm)}`, 'Broadcast message')}
                    className="px-4 py-3 rounded-xl border border-slate-600 text-xs font-black flex items-center justify-center gap-1.5 hover:bg-slate-900"
                  >
                    <Copy size={14} /> Copy broadcast message
                  </button>
                </div>
                <p className="text-[11px] text-slate-400">
                  {activeStaffCount} active staff accounts. WhatsApp uses your configured WhatsApp channel (Settings → Integrations); if it isn’t set up, copy the message and share it manually.
                </p>
                {broadcasts.filter((b) => b.form_id === selectedForm.id).length > 0 && (
                  <div className="pt-2 border-t border-slate-800 space-y-1">
                    {broadcasts
                      .filter((b) => b.form_id === selectedForm.id)
                      .slice(0, 5)
                      .map((b) => (
                        <p key={b.id} className="text-[11px] text-slate-400">
                          {b.channel} · {b.recipient_count} recipient(s) · {new Date(b.created_at).toLocaleString()} {b.sent_by ? `· by ${b.sent_by}` : ''}
                        </p>
                      ))}
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <Users size={15} className="text-amber-600" /> Responses ({selectedResponses.length})
                  </h4>
                  <button type="button" onClick={exportResponsesCsv} disabled={!selectedResponses.length} className="px-3 py-2 rounded-xl bg-slate-900 text-white text-[11px] font-black flex items-center gap-1.5 disabled:opacity-50">
                    <Download size={13} /> Export CSV
                  </button>
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {selectedResponses.map((r) => {
                    const answers = r.answers || {};
                    const qs = Array.isArray(selectedForm.questions) ? selectedForm.questions : [];
                    const expanded = expandedResponseId === r.id;
                    return (
                      <div key={r.id} className="bg-white">
                        <button type="button" onClick={() => setExpandedResponseId(expanded ? null : r.id)} className="w-full flex flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
                          <Eye size={14} className="text-slate-400" />
                          <span className="flex-1 min-w-[160px]">
                            <span className="block text-xs font-black text-slate-800">{r.respondent_name || 'Anonymous'}</span>
                            <span className="block text-[11px] text-slate-400">{r.respondent_email || r.respondent_phone || 'Guest'} · via {r.source || 'link'}</span>
                          </span>
                          <span className="text-[11px] text-slate-400">{new Date(r.created_at).toLocaleString()}</span>
                        </button>
                        {expanded && (
                          <div className="px-4 pb-4 space-y-2">
                            {qs.map((q) => (
                              <div key={q.id} className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2.5">
                                <p className="text-[11px] font-black text-slate-500">{q.label}</p>
                                <p className="text-xs font-bold text-slate-800 mt-0.5 whitespace-pre-wrap">{formatAnswer(answers[q.id])}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {selectedResponses.length === 0 && (
                    <p className="text-xs text-slate-400 px-4 py-8 text-center">No responses yet. Share the link above to start collecting answers.</p>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                  <Send size={12} /> Tip: guests can open the link from tables, receipts or socials; staff broadcasts arrive with their name/email prefilled.
                </p>
              </div>
            </>
          ) : (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center text-xs text-slate-400">
              Select or create a questionnaire to share it and see responses.
            </div>
          )}
        </div>
      </div>

      {/* QR CODE MODAL */}
      {qrForm && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setQrForm(null)}>
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl text-center space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="text-left">
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-600">Scan to open</p>
                <h4 className="text-base font-black text-slate-900 leading-tight">{qrForm.title}</h4>
              </div>
              <button type="button" onClick={() => setQrForm(null)} className="p-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600">
                <X size={15} />
              </button>
            </div>
            <div className="mx-auto w-56 h-56 rounded-2xl border border-slate-200 bg-white p-2 flex items-center justify-center">
              <img src={qrImgUrl(formLink(qrForm), '420x420')} alt={`${qrForm.title} QR code`} className="w-full h-full object-contain" />
            </div>
            <p className="text-[11px] font-mono text-slate-500 break-all bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">{formLink(qrForm)}</p>
            <div className="grid grid-cols-3 gap-2">
              <button type="button" onClick={() => downloadQrPng(qrForm)} className="px-3 py-2.5 rounded-xl bg-amber-400 text-black text-[11px] font-black flex items-center justify-center gap-1">
                <Download size={13} /> PNG
              </button>
              <button type="button" onClick={() => printQr(qrForm)} className="px-3 py-2.5 rounded-xl bg-slate-900 text-white text-[11px] font-black flex items-center justify-center gap-1">
                <Printer size={13} /> Print
              </button>
              <button type="button" onClick={() => copyText(formLink(qrForm), 'Form link')} className="px-3 py-2.5 rounded-xl border border-slate-200 text-slate-800 text-[11px] font-black flex items-center justify-center gap-1 hover:bg-slate-50">
                <Copy size={13} /> Link
              </button>
            </div>
            <p className="text-[11px] text-slate-400">Print it for tables, receipts, delivery bags or share the image on WhatsApp/socials.</p>
          </div>
        </div>
      )}
    </div>
  );
}
