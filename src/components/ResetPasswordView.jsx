import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, KeyRound, Loader2, Lock } from 'lucide-react';
import { supabase } from '../lib/supabase';

/**
 * Public password-reset landing page (?page=reset-password).
 *
 * Handles every arrival path:
 *  1. Recovery link redirect (session in URL hash) -> PASSWORD_RECOVERY event.
 *  2. token_hash links (?token_hash=...&type=recovery) -> verifyOtp.
 *  3. No session (old links / closed tab) -> OTP code entry fallback reusing
 *     the emailed recovery code.
 */
export function ResetPasswordView() {
  const [phase, setPhase] = useState('checking'); // checking | ready | code | done | invalid
  const [sessionEmail, setSessionEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const tenantParam = (() => {
    try {
      return new URLSearchParams(window.location.search).get('tenant') || '';
    } catch (_) {
      return '';
    }
  })();
  const loginHref = `/?page=login${tenantParam ? `&tenant=${encodeURIComponent(tenantParam)}` : ''}`;

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, sess) => {
      if (cancelled) return;
      if (event === 'PASSWORD_RECOVERY' || sess?.user) {
        setSessionEmail(sess?.user?.email || '');
        setPhase('ready');
      }
    });

    (async () => {
      try {
        const tokenHash = params.get('token_hash');
        const type = params.get('type') || 'recovery';
        if (tokenHash && type === 'recovery') {
          const { data, error: verifyErr } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
          if (verifyErr) throw verifyErr;
          if (!cancelled) {
            setSessionEmail(data?.user?.email || '');
            setPhase('ready');
          }
          return;
        }
        const { data: { session } } = await supabase.auth.getSession();
        if (!cancelled) {
          if (session?.user) {
            setSessionEmail(session.user.email || '');
            setPhase('ready');
          } else {
            setPhase('code');
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'This reset link is invalid or has expired. Enter the code from your email below, or request a new link from the sign-in page.');
          setPhase('code');
        }
      }
    })();

    // If the session from the URL hash takes a moment to arrive, fall back to
    // the code-entry form after a short wait.
    const fallback = setTimeout(() => {
      if (!cancelled) setPhase((p) => (p === 'checking' ? 'code' : p));
    }, 4000);

    return () => {
      cancelled = true;
      clearTimeout(fallback);
      subscription.unsubscribe();
    };
  }, []);

  const handleSetPassword = async (e) => {
    e.preventDefault();
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { error: updErr } = await supabase.auth.updateUser({ password });
      if (updErr) throw updErr;
      await supabase.auth.signOut().catch(() => {});
      setPhase('done');
    } catch (err) {
      setError(err?.message || 'Could not update your password. The link may have expired — request a new one from the sign-in page.');
    } finally {
      setLoading(false);
    }
  };

  const handleOtpReset = async (e) => {
    e.preventDefault();
    if (!email.trim() || !otpCode.trim()) return;
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { error: verifyErr } = await supabase.auth.verifyOtp({
        email: email.toLowerCase().trim(),
        token: otpCode.trim(),
        type: 'recovery',
      });
      if (verifyErr) throw verifyErr;
      const { error: updErr } = await supabase.auth.updateUser({ password });
      if (updErr) throw updErr;
      await supabase.auth.signOut().catch(() => {});
      setPhase('done');
    } catch (err) {
      setError(err?.message || 'Invalid or expired code. Request a new reset link from the sign-in page.');
    } finally {
      setLoading(false);
    }
  };

  const shell = (children) => (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl text-center">
        <div className="inline-block bg-gradient-to-r from-orange-500 to-amber-500 text-white font-black text-xs px-3 py-1 rounded-full uppercase tracking-widest mb-3">
          ManiPOS · Password Reset
        </div>
        {children}
      </div>
    </div>
  );

  if (phase === 'checking') {
    return shell(
      <div className="space-y-3 py-6">
        <Loader2 size={26} className="animate-spin text-amber-400 mx-auto" />
        <p className="text-sm text-slate-400 font-semibold">Verifying your reset link…</p>
      </div>
    );
  }

  if (phase === 'done') {
    return shell(
      <div className="space-y-4 py-4">
        <CheckCircle2 size={44} className="text-emerald-400 mx-auto" />
        <h2 className="text-xl font-black text-white">Password updated</h2>
        <p className="text-sm text-slate-400">Your new password is set. Sign in with it now.</p>
        <a
          href={loginHref}
          className="inline-flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm px-6 py-3 rounded-xl"
        >
          Go to sign in <ArrowRight size={16} />
        </a>
      </div>
    );
  }

  const passwordFields = (
    <>
      <div className="space-y-1.5 text-left">
        <label className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
          <Lock size={14} className="text-orange-500" /> New password
        </label>
        <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Min 8 characters" className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl focus:border-orange-500 focus:outline-none text-white font-bold text-sm placeholder:text-slate-600" />
      </div>
      <div className="space-y-1.5 text-left">
        <label className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
          <Lock size={14} className="text-orange-500" /> Confirm new password
        </label>
        <input type="password" required minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Repeat password" className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl focus:border-orange-500 focus:outline-none text-white font-bold text-sm placeholder:text-slate-600" />
      </div>
    </>
  );

  if (phase === 'ready') {
    return shell(
      <form onSubmit={handleSetPassword} className="space-y-4">
        <div className="space-y-1.5">
          <h2 className="text-xl font-black text-white">Set a new password</h2>
          <p className="text-sm text-slate-400">
            {sessionEmail ? `For ${sessionEmail}` : 'Choose a new password for your account.'}
          </p>
        </div>
        {error && <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold p-3.5 rounded-2xl text-left">{error}</div>}
        {passwordFields}
        <button type="submit" disabled={loading} className="w-full bg-orange-500 hover:bg-orange-600 text-slate-950 font-black text-sm py-3.5 rounded-2xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50">
          {loading ? <Loader2 className="animate-spin" size={18} /> : <><KeyRound size={16} /> Update password</>}
        </button>
      </form>
    );
  }

  return shell(
    <form onSubmit={handleOtpReset} className="space-y-4">
      <div className="space-y-1.5">
        <h2 className="text-xl font-black text-white">Enter your reset code</h2>
        <p className="text-sm text-slate-400">
          Your reset link didn’t open the password form — no problem. Enter the code from your reset email below (check the email body for the code), or request a fresh link from the sign-in page.
        </p>
      </div>
      {error && <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold p-3.5 rounded-2xl text-left">{error}</div>}
      <div className="space-y-1.5 text-left">
        <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Account email</label>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@restaurant.com" className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl focus:border-orange-500 focus:outline-none text-white font-bold text-sm placeholder:text-slate-600" />
      </div>
      <div className="space-y-1.5 text-left">
        <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Reset code from email</label>
        <input required value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder="6-digit code" inputMode="numeric" className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl focus:border-orange-500 focus:outline-none text-white font-bold text-sm placeholder:text-slate-600 tracking-[0.3em]" />
      </div>
      {passwordFields}
      <button type="submit" disabled={loading} className="w-full bg-orange-500 hover:bg-orange-600 text-slate-950 font-black text-sm py-3.5 rounded-2xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50">
        {loading ? <Loader2 className="animate-spin" size={18} /> : <><KeyRound size={16} /> Reset password</>}
      </button>
      <a href={loginHref} className="block text-xs font-bold text-slate-400 hover:text-white">
        ← Back to sign in (request a new link there if this code has expired)
      </a>
    </form>
  );
}
