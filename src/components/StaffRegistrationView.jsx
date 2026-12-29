import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Loader2, Lock, Mail, Phone, ShieldCheck, User } from 'lucide-react';
import { authenticateStaffLogin } from '../services/data/staffService';

async function callInviteApi(payload) {
  const base = String(import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
  const anon = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '');
  const res = await fetch(`${base}/functions/v1/staff-accept-invite`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anon,
      Authorization: `Bearer ${anon}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || 'Could not complete your registration. Please try again.');
  }
  return data;
}

export function StaffRegistrationView() {
  const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
  const token = String(params.get('invite') || params.get('token') || '').trim();
  const tenantParam = String(params.get('tenant') || '').trim();

  const [phase, setPhase] = useState('checking'); // checking | form | saving | done | invalid
  const [invite, setInvite] = useState(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [errorState, setErrorState] = useState('');

  const tenantSlug = invite?.tenant_slug || tenantParam || '';
  const loginHref = `/?page=login${tenantSlug ? `&tenant=${encodeURIComponent(tenantSlug)}` : ''}`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!token) {
        if (!cancelled) {
          setErrorState('This invitation link is missing its token. Ask your admin to send a new link.');
          setPhase('invalid');
        }
        return;
      }
      try {
        const data = await callInviteApi({ action: 'validate', token });
        if (cancelled) return;
        const inv = data?.invite || {};
        setInvite(inv);
        setName(inv.name || '');
        setPhone(inv.phone || '');
        setPhase('form');
      } catch (err) {
        if (cancelled) return;
        setErrorState(err?.message || 'This invitation link is invalid or has expired.');
        setPhase('invalid');
      }
    })();
    return () => { cancelled = true; };
  }, [token]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setPhase('saving');
    try {
      const accepted = await callInviteApi({
        action: 'accept',
        token,
        name: name.trim(),
        phone: phone.trim(),
        password,
      });
      const email = accepted?.email || invite?.email;
      // Sign the new staff member in automatically and send them to their
      // staff portal. If auto sign-in fails, show a success screen with a
      // sign-in link instead.
      let signedIn = false;
      try {
        const result = await authenticateStaffLogin(email, password, accepted?.tenant_slug || tenantSlug);
        signedIn = Boolean(result?.success);
      } catch (_) {
        signedIn = false;
      }
      if (signedIn) {
        const slug = accepted?.tenant_slug || tenantSlug;
        window.location.href = `/?page=staff-portal${slug ? `&tenant=${encodeURIComponent(slug)}` : ''}`;
        return;
      }
      setPhase('done');
    } catch (err) {
      setError(err?.message || 'Could not complete your registration. The link may have expired — ask your admin for a new one.');
      setPhase('form');
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 relative font-sans">
      <a
        href="https://manipos.com/"
        className="absolute top-6 left-6 text-xs font-bold text-slate-400 hover:text-white uppercase tracking-wider border border-slate-800 px-4 py-2 rounded-xl transition-colors bg-slate-900/50 backdrop-blur-sm"
      >
        &larr; ManiPOS Home
      </a>

      <div className="w-full max-w-md bg-slate-900 p-7 sm:p-8 rounded-3xl border border-slate-800 shadow-2xl">
        <div className="text-center mb-6">
          <div className="inline-flex items-center gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 text-slate-950 font-black text-[11px] px-3 py-1 rounded-full uppercase tracking-widest mb-3">
            <ShieldCheck size={13} /> Staff self-registration
          </div>
          <h1 className="text-2xl font-black text-white tracking-tight">
            {invite?.restaurant_name ? `Join ${invite.restaurant_name}` : 'Join your team on ManiPOS'}
          </h1>
          <p className="text-xs text-slate-400 font-semibold mt-1.5">
            Your invitation link expires 24 hours after it was sent.
          </p>
        </div>

        {phase === 'checking' && (
          <div className="py-10 flex flex-col items-center justify-center gap-3 text-slate-400">
            <Loader2 className="animate-spin text-amber-400" size={26} />
            <span className="text-xs font-bold uppercase tracking-widest">Checking invitation…</span>
          </div>
        )}

        {phase === 'invalid' && (
          <div className="space-y-4 text-center">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400 flex items-center justify-center text-2xl font-black">!</div>
            <div className="bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-semibold p-3.5 rounded-2xl text-left">
              {errorState || 'This invitation link is invalid or has expired.'}
            </div>
            <p className="text-xs text-slate-400">
              Ask your manager or HR admin to send a fresh 24-hour invitation, or sign in if you already have an account.
            </p>
            <a href={loginHref} className="inline-flex w-full items-center justify-center gap-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm py-3.5 rounded-2xl transition-colors">
              Go to sign in <ArrowRight size={16} />
            </a>
          </div>
        )}

        {phase === 'done' && (
          <div className="space-y-4 text-center">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center">
              <CheckCircle2 size={28} />
            </div>
            <h2 className="text-lg font-black text-white">Your account is ready</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Your staff account for {invite?.restaurant_name || 'your restaurant'} has been created. Sign in with your email and the password you just set.
            </p>
            <a href={loginHref} className="inline-flex w-full items-center justify-center gap-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm py-3.5 rounded-2xl transition-colors">
              Sign in to staff portal <ArrowRight size={16} />
            </a>
          </div>
        )}

        {(phase === 'form' || phase === 'saving') && invite && (
          <form onSubmit={handleSubmit} className="space-y-4 text-left">
            {error && (
              <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold p-3.5 rounded-2xl">
                {error}
              </div>
            )}

            <div className="rounded-2xl bg-slate-950 border border-slate-800 p-4 space-y-2.5">
              <div className="flex justify-between gap-3 text-xs">
                <span className="text-slate-500 font-bold">Restaurant</span>
                <span className="text-white font-bold text-right">{invite.restaurant_name || '—'}</span>
              </div>
              <div className="flex justify-between gap-3 text-xs">
                <span className="text-slate-500 font-bold">Role</span>
                <span className="text-amber-300 font-bold capitalize">{String(invite.role || 'staff').replace(/_/g, ' ')}</span>
              </div>
              {invite.job_title && (
                <div className="flex justify-between gap-3 text-xs">
                  <span className="text-slate-500 font-bold">Job title</span>
                  <span className="text-white font-bold text-right">{invite.job_title}</span>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                <Mail size={14} className="text-orange-500" /> Email address
              </label>
              <input
                type="email"
                value={invite.email || ''}
                readOnly
                className="w-full px-4 py-3 bg-slate-950/60 border border-slate-800 rounded-2xl text-slate-400 font-bold text-sm cursor-not-allowed"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                <User size={14} className="text-orange-500" /> Full name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your full name"
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl focus:border-orange-500 focus:outline-none text-white font-bold text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                <Phone size={14} className="text-orange-500" /> Phone <span className="normal-case tracking-normal text-slate-600 font-semibold">(optional)</span>
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+254…"
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl focus:border-orange-500 focus:outline-none text-white font-bold text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                <Lock size={14} className="text-orange-500" /> Create password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl focus:border-orange-500 focus:outline-none text-white font-bold text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                <Lock size={14} className="text-orange-500" /> Confirm password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl focus:border-orange-500 focus:outline-none text-white font-bold text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={phase === 'saving'}
              className="w-full bg-gradient-to-r from-orange-500 to-amber-500 hover:brightness-110 text-slate-950 font-black text-sm py-3.5 rounded-2xl flex items-center justify-center gap-2 disabled:opacity-60 transition-all"
            >
              {phase === 'saving' ? <Loader2 className="animate-spin" size={18} /> : <><span>Create my staff account</span><ArrowRight size={16} /></>}
            </button>

            <p className="text-[11px] text-slate-500 text-center leading-relaxed">
              Already have an account? <a href={loginHref} className="text-amber-400 font-bold hover:underline">Sign in here</a>.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
