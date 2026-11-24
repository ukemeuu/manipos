import React, { useState } from 'react';
import { supabase } from '../lib/supabase';
import { Lock, Check, AlertCircle, Loader2, X } from 'lucide-react';

/**
 * Password change modal used both for forced first-login password reset
 * (when `isOptional` is false) and optional in-account password updates.
 */
export function ChangePasswordModal({ onDone, onCancel = null, isOptional = false, userEmail = '' }) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
       }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const { error: pwError } = await supabase.auth.updateUser({ password: newPassword });
      if (pwError) throw pwError;

      const { data: { user } } = await supabase.auth.getUser();
      await supabase.auth.updateUser({
        data: { ...(user?.user_metadata || {}), must_change_password: false },
      });

      const staff = JSON.parse(localStorage.getItem('pin_staff_user') || '{}');
      staff.mustChangePassword = false;
      localStorage.setItem('pin_staff_user', JSON.stringify(staff));

      onDone();
    } catch (err) {
      setError(err.message || 'Failed to update password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={isOptional ? 'fixed inset-0 z-[9998] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4' : 'min-h-screen bg-slate-950 flex items-center justify-center p-4'}>
      <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close password modal"
            className="absolute top-5 right-5 text-slate-400 hover:text-white cursor-pointer"
          >
            <X size={18} />
          </button>
        )}
        <div className="text-center mb-6">
          <div className="w-16 h-16 bg-amber-500/10 border border-amber-500/20 text-amber-400 rounded-2xl flex items-center justify-center mx-auto text-2xl mb-3">
            <Lock size={28} />
          </div>
          <h2 className="text-2xl font-black text-white">{isOptional ? 'Change your password' : 'Set a new password'}</h2>
          <p className="text-slate-400 text-xs mt-1">
            {isOptional
              ? (userEmail ? `Update the login password for ${userEmail}.` : 'Choose a new password for your ManiPOS account.')
              : 'Your account was migrated to secure ManiPOS sign-in. Choose a new password to continue.'}
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-semibold rounded-xl flex items-center gap-2">
            <AlertCircle size={14} />
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">
              New password
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-amber-400"
              placeholder="Minimum 8 characters"
              autoFocus
            />
          </div>
          <div>
            <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">
              Confirm new password
            </label>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-amber-400"
              placeholder="Re-enter the new password"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-black text-sm py-3.5 rounded-xl transition-all flex items-center justify-center gap-2"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
            {loading ? 'Updating…' : 'Update password'}
          </button>
        </form>
      </div>
    </div>
  );
}
