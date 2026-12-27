import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, ClipboardList, Loader2 } from 'lucide-react';
import { supabase } from '../lib/supabase';

/**
 * Public questionnaire page (Typeform-style, one question per screen).
 * Opened via /?page=form&slug=<slug>&src=email|whatsapp&name=..&email=..
 */
// Legacy slugs keep working after a form is given a shorter share code.
const FORM_SLUG_ALIASES = {
  'chop-now-now-feedback': 'chop',
};

export function QuestionnaireFormView({ slug: slugProp = '' }) {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const pathSlug = (window.location.pathname.match(/^\/f\/([^/]+)\/?$/i) || [])[1] || '';
  const rawSlug = slugProp || params.get('slug') || decodeURIComponent(pathSlug);
  const slug = FORM_SLUG_ALIASES[String(rawSlug || '').toLowerCase()] || rawSlug;
  const source = params.get('src') || 'link';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [tenantName, setTenantName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');

  // screen: -1 welcome, 0 contact, 1..N questions, then submitting/done
  const [screen, setScreen] = useState(-1);
  const [answers, setAnswers] = useState({});
  const [contact, setContact] = useState({
    name: params.get('name') || '',
    email: params.get('email') || '',
    phone: params.get('phone') || '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState('');

  const questions = useMemo(() => (form && Array.isArray(form.questions) ? form.questions : []), [form]);
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(form?.accent_color || '')) ? form.accent_color : '#F59E0B';
  const totalSteps = 1 + questions.length; // contact + questions
  const currentQuestionIndex = screen - 1;
  const currentQuestion = questions[currentQuestionIndex] || null;
  const progress = submitted ? 100 : Math.min(100, Math.round(((screen + 1) / (totalSteps + 1)) * 100));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!slug) {
        setError('No questionnaire was specified. Please open the link you were sent.');
        setLoading(false);
        return;
      }
      try {
        const { data, error: formErr } = await supabase
          .from('questionnaire_forms')
          .select('*')
          .eq('slug', slug)
          .eq('is_active', true)
          .limit(1)
          .maybeSingle();
        if (formErr) throw formErr;
        if (!data) {
          if (!cancelled) {
            setError('This questionnaire is unavailable or has been closed. Please contact the restaurant.');
            setLoading(false);
          }
          return;
        }
        if (cancelled) return;
        setForm(data);
        const [{ data: rest }, { data: tenantSettings }] = await Promise.all([
          supabase
            .from('restaurants')
            .select('name, logo_url')
            .eq('id', data.restaurant_id)
            .limit(1)
            .maybeSingle(),
          supabase
            .from('restaurant_settings')
            .select('logo_url')
            .eq('restaurant_id', data.restaurant_id)
            .limit(1)
            .maybeSingle(),
        ]);
        if (rest) {
          setTenantName(rest.name || '');
        }
        // Prefer the tenant's configured brand logo (the exact uploaded brand
        // mark) over the default/fallback icon stored on the restaurant row.
        const brandLogo = String(tenantSettings?.logo_url || rest?.logo_url || '').trim();
        if (brandLogo) {
          setLogoUrl(brandLogo.startsWith('http') ? brandLogo : `https://manipos.com/${brandLogo.replace(/^\//, '')}`);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load this questionnaire.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const setAnswer = (qid, value) => setAnswers((prev) => ({ ...prev, [qid]: value }));
  const isAnswered = (q) => {
    if (!q) return true;
    const v = answers[q.id];
    if (Array.isArray(v)) return v.length > 0;
    return v !== undefined && v !== null && String(v).trim() !== '';
  };

  const goNext = async () => {
    setNotice('');
    if (screen >= 0 && screen <= questions.length) {
      // leaving contact screen (screen 0) has no required fields
      if (currentQuestion && currentQuestion.required && !isAnswered(currentQuestion)) {
        setNotice('This question is required — please answer it to continue.');
        return;
      }
    }
    if (screen >= questions.length) {
      await submit();
      return;
    }
    setScreen((s) => s + 1);
  };

  const chooseSingle = (q, value) => {
    setAnswer(q.id, value);
    // On the last question, auto-advance types (rating, choice, yes/no) submit
    // straight away instead of landing on an empty screen.
    const isLastQuestion = screen >= questions.length;
    window.setTimeout(() => {
      if (isLastQuestion) {
        submit({ [q.id]: value });
      } else {
        setScreen((s) => s + 1);
      }
    }, 280);
  };

  const submit = async (extraAnswers = null) => {
    if (submitting || submitted) return;
    const finalAnswers = extraAnswers ? { ...answers, ...extraAnswers } : answers;
    setSubmitting(true);
    setNotice('');
    try {
      const { error: insertErr } = await supabase.from('questionnaire_responses').insert([
        {
          form_id: form.id,
          restaurant_id: form.restaurant_id,
          respondent_name: contact.name.trim() || null,
          respondent_email: contact.email.trim() || null,
          respondent_phone: contact.phone.trim() || null,
          source,
          answers: finalAnswers,
        },
      ]);
      if (insertErr) throw insertErr;
      setSubmitted(true);
    } catch (err) {
      setNotice(err.message || 'Could not submit your answers. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#111111] text-white flex items-center justify-center gap-2 text-sm">
        <Loader2 size={18} className="animate-spin" /> Loading questionnaire…
      </div>
    );
  }

  if (error || !form) {
    return (
      <div className="min-h-screen bg-[#111111] text-white flex items-center justify-center p-6">
        <div className="max-w-md text-center space-y-3">
          <ClipboardList size={36} className="mx-auto text-amber-400" />
          <h1 className="text-xl font-black">Questionnaire unavailable</h1>
          <p className="text-sm text-slate-400">{error}</p>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-[#111111] text-white">
        <div className="h-1.5" style={{ background: accent }} />
        <div className="max-w-2xl mx-auto px-6 py-20 text-center space-y-4">
          {logoUrl && <img src={logoUrl} alt={tenantName} className="h-24 w-auto max-w-[240px] mx-auto object-contain" />}
          <CheckCircle2 size={56} className="mx-auto text-emerald-400" />
          <h1 className="text-3xl font-black">Thank you{contact.name ? `, ${contact.name.split(' ')[0]}` : ''}!</h1>
          <p className="text-slate-400 text-sm leading-relaxed">
            Your responses have been submitted. We really appreciate your time.
          </p>
        </div>
      </div>
    );
  }

  const inputCls =
    'w-full bg-transparent border-b-2 border-slate-700 focus:border-amber-400 outline-none text-xl md:text-2xl font-bold text-white placeholder:text-slate-600 py-3 transition-colors';

  const renderQuestionInput = (q) => {
    const value = answers[q.id];
    switch (q.type) {
      case 'long_text':
        return (
          <textarea
            rows={4}
            value={value ?? ''}
            onChange={(e) => setAnswer(q.id, e.target.value)}
            placeholder="Type your answer…"
            className="w-full bg-slate-900/70 border border-slate-700 rounded-2xl px-4 py-3.5 text-lg text-white placeholder:text-slate-500 outline-none focus:border-amber-400 resize-y min-h-[120px]"
          />
        );
      case 'number':
        return <input type="number" step="any" value={value ?? ''} onChange={(e) => setAnswer(q.id, e.target.value)} placeholder="0" className={inputCls} />;
      case 'email':
        return <input type="email" value={value ?? ''} onChange={(e) => setAnswer(q.id, e.target.value)} placeholder="you@example.com" className={inputCls} />;
      case 'single_choice':
        return (
          <div className="space-y-2.5">
            {(q.options || []).map((opt, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => chooseSingle(q, opt)}
                className={`w-full flex items-center gap-3 text-left px-4 py-3.5 rounded-2xl border text-base font-bold transition-colors ${
                  value === opt ? 'border-amber-400 bg-amber-400/10 text-white' : 'border-slate-700 bg-slate-900/60 text-slate-200 hover:border-slate-500'
                }`}
              >
                <span className="w-7 h-7 rounded-lg border border-slate-600 flex items-center justify-center text-xs font-black shrink-0">{String.fromCharCode(65 + idx)}</span>
                {opt}
              </button>
            ))}
          </div>
        );
      case 'multiple_choice':
        return (
          <div className="space-y-2.5">
            {(q.options || []).map((opt) => {
              const arr = Array.isArray(value) ? value : [];
              const active = arr.includes(opt);
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setAnswer(q.id, active ? arr.filter((x) => x !== opt) : [...arr, opt])}
                  className={`w-full flex items-center gap-3 text-left px-4 py-3.5 rounded-2xl border text-base font-bold transition-colors ${
                    active ? 'border-amber-400 bg-amber-400/10 text-white' : 'border-slate-700 bg-slate-900/60 text-slate-200 hover:border-slate-500'
                  }`}
                >
                  <span className={`w-6 h-6 rounded-md border flex items-center justify-center text-xs ${active ? 'bg-amber-400 text-black border-amber-400' : 'border-slate-600 text-transparent'}`}>✓</span>
                  {opt}
                </button>
              );
            })}
            <p className="text-xs text-slate-500">Select all that apply, then press Continue.</p>
          </div>
        );
      case 'rating':
        return (
          <div className="flex flex-wrap gap-2.5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => chooseSingle(q, n)}
                className={`w-14 h-14 rounded-2xl border text-xl font-black transition-colors ${
                  Number(value) === n ? 'border-amber-400 bg-amber-400 text-black' : 'border-slate-700 bg-slate-900/60 text-white hover:border-slate-500'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        );
      case 'yes_no':
        return (
          <div className="grid grid-cols-2 gap-3 max-w-md">
            {['Yes', 'No'].map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => chooseSingle(q, opt)}
                className={`px-6 py-5 rounded-2xl border text-lg font-black transition-colors ${
                  value === opt ? 'border-amber-400 bg-amber-400 text-black' : 'border-slate-700 bg-slate-900/60 text-white hover:border-slate-500'
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        );
      default:
        return <input type="text" value={value ?? ''} onChange={(e) => setAnswer(q.id, e.target.value)} placeholder="Type your answer…" className={inputCls} />;
    }
  };

  return (
    <div className="min-h-screen bg-[#111111] text-white flex flex-col">
      <div className="h-1.5 bg-slate-800">
        <div className="h-full transition-all duration-500" style={{ width: `${progress}%`, background: accent }} />
      </div>

      <div className="max-w-2xl w-full mx-auto px-6 pt-10 pb-16 flex-1 flex flex-col">
        {(logoUrl || tenantName) && (
          <div className="flex items-center gap-3">
            {logoUrl && <img src={logoUrl} alt={tenantName} className="h-12 w-auto max-w-[180px] object-contain" />}
            {tenantName && <span className="text-sm font-black tracking-wide text-slate-300">{tenantName}</span>}
          </div>
        )}

        <form
          className="flex-1 flex flex-col justify-center py-10"
          onSubmit={(e) => {
            e.preventDefault();
            goNext();
          }}
        >
          {notice && <p className="mb-5 text-sm font-bold text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-3">{notice}</p>}

          {screen === -1 && (
            <div className="space-y-5">
              <p className="text-xs font-black uppercase tracking-[0.25em]" style={{ color: accent }}>
                Questionnaire
              </p>
              <h1 className="text-4xl md:text-5xl font-black leading-tight">{form.title}</h1>
              {form.description && <p className="text-lg text-slate-400 leading-relaxed whitespace-pre-wrap">{form.description}</p>}
              <p className="text-sm text-slate-500">
                {questions.length} question{questions.length === 1 ? '' : 's'} · about a minute · press Enter to continue
              </p>
              <button type="submit" className="inline-flex items-center gap-2 px-7 py-3.5 rounded-full text-black font-black text-base hover:opacity-90" style={{ background: accent }}>
                Start <ArrowRight size={18} />
              </button>
            </div>
          )}

          {screen === 0 && (
            <div className="space-y-6">
              <h2 className="text-3xl md:text-4xl font-black leading-tight">
                First, who’s answering? <span className="text-slate-500 text-lg font-bold">(optional)</span>
              </h2>
              <div className="space-y-5">
                <div>
                  <label className="text-xs font-black uppercase tracking-widest text-slate-400">Your name</label>
                  <input value={contact.name} onChange={(e) => setContact((p) => ({ ...p, name: e.target.value }))} placeholder="Full name" className={inputCls} />
                </div>
                <div>
                  <label className="text-xs font-black uppercase tracking-widest text-slate-400">Email</label>
                  <input type="email" value={contact.email} onChange={(e) => setContact((p) => ({ ...p, email: e.target.value }))} placeholder="you@example.com" className={inputCls} />
                </div>
                <div>
                  <label className="text-xs font-black uppercase tracking-widest text-slate-400">Phone / WhatsApp</label>
                  <input type="tel" value={contact.phone} onChange={(e) => setContact((p) => ({ ...p, phone: e.target.value }))} placeholder="+254…" className={inputCls} />
                </div>
              </div>
            </div>
          )}

          {screen > 0 && currentQuestion && (
            <div className="space-y-6">
              <div>
                <p className="text-sm font-black mb-2" style={{ color: accent }}>
                  {currentQuestionIndex + 1} <span className="text-slate-600">/ {questions.length}</span>
                </p>
                <h2 className="text-3xl md:text-4xl font-black leading-tight">
                  {currentQuestion.label}
                  {currentQuestion.required && <span className="text-rose-400"> *</span>}
                </h2>
                {currentQuestion.description && <p className="text-slate-400 mt-2">{currentQuestion.description}</p>}
              </div>
              {renderQuestionInput(currentQuestion)}
              <p className="text-xs text-slate-600">Press Enter ↵ to continue</p>
            </div>
          )}

          <div className="flex items-center gap-3 mt-10">
            {screen > 0 && (
              <button
                type="button"
                onClick={() => {
                  setNotice('');
                  setScreen((s) => s - 1);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-full border border-slate-700 text-sm font-bold text-slate-300 hover:bg-slate-900"
              >
                <ArrowLeft size={16} /> Back
              </button>
            )}
            {screen >= 0 && (
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-7 py-3.5 rounded-full text-black font-black text-base hover:opacity-90 disabled:opacity-60 ml-auto"
                style={{ background: accent }}
              >
                {submitting ? (
                  <>
                    <Loader2 size={18} className="animate-spin" /> Sending…
                  </>
                ) : screen >= questions.length ? (
                  <>
                    Submit <CheckCircle2 size={18} />
                  </>
                ) : (
                  <>
                    Continue <ArrowRight size={18} />
                  </>
                )}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
