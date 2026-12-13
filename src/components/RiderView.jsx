import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bike, CheckCircle2, Clock, MapPin, Navigation, Phone, PackageCheck, LogOut } from 'lucide-react';
import {
  getRiderProfile,
  riderLogin,
  riderAvailableJobs,
  riderAcceptJob,
  riderPickup,
  riderDeliver,
  riderMyDeliveries,
  riderUpdateLocation,
  clearRiderSession,
} from '../lib/riderDispatch';
import { supabase } from '../lib/supabase';

/**
 * Rider PWA (?page=rider): phone+PIN login, available jobs in the rider's
 * zone, accept → pickup (code) → delivered, today's earnings.
 * Location is shared every 30s while a job is picked up (customer tracking).
 */
async function rpcActiveJob(token) {
  const { data, error } = await supabase.rpc('rider_active_job', { p_token: token });
  if (error) throw new Error(error.message);
  return data;
}

export function RiderView() {
  const [profile, setProfile] = useState(() => getRiderProfile());
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [loginError, setLoginError] = useState('');
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [activeJob, setActiveJob] = useState(null);
  const [summary, setSummary] = useState(null);
  const [pickupCode, setPickupCode] = useState('');
  const [actionError, setActionError] = useState('');
  const watchId = useRef(null);

  const token = (() => { try { return localStorage.getItem('manipos_rider_token'); } catch { return null; } })();

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const [available, mine] = await Promise.all([
        riderAvailableJobs().catch(() => []),
        riderMyDeliveries().catch(() => null),
      ]);
      setJobs(available || []);
      setSummary(mine);
      if (mine?.active_order_id) {
        const active = await rpcActiveJob(token).catch(() => null);
        setActiveJob(active?.job || null);
      } else {
        setActiveJob(null);
      }
    } catch (_) { /* keep last state */ }
  }, [token]);

  useEffect(() => {
    if (profile) refresh();
  }, [profile, refresh]);

  // Share location every 30s while a job is picked up.
  useEffect(() => {
    if (!activeJob || activeJob.delivery_status !== 'picked_up' || !navigator.geolocation) return undefined;
    const push = () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => riderUpdateLocation(pos.coords.latitude, pos.coords.longitude).catch(() => {}),
        () => {},
        { maximumAge: 10000, timeout: 8000 }
      );
    };
    push();
    const id = setInterval(push, 30000);
    return () => clearInterval(id);
  }, [activeJob?.order_id, activeJob?.delivery_status]);

  useEffect(() => () => { if (watchId.current) clearInterval(watchId.current); }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setBusy(true);
    setLoginError('');
    try {
      const res = await riderLogin(phone.trim(), pin.trim());
      setProfile(res.rider);
    } catch (err) {
      setLoginError(err.message === 'invalid_credentials' ? 'Wrong phone or PIN.' : err.message === 'locked' ? 'Too many failed attempts — try again in 15 minutes.' : err.message);
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (fn) => {
    setBusy(true);
    setActionError('');
    try {
      await fn();
      await refresh();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!profile) {
    return (
      <div className="min-h-screen bg-[#0d0d0d] text-white flex items-center justify-center p-4">
        <form onSubmit={handleLogin} className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-7 space-y-5">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 bg-teal-500 rounded-2xl flex items-center justify-center mx-auto text-slate-950">
              <Bike size={28} />
            </div>
            <h1 className="text-2xl font-black">Rider Sign In</h1>
            <p className="text-slate-400 text-sm">ManiEats managed delivery — riders only</p>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2" htmlFor="rider-phone">Phone number</label>
            <input id="rider-phone" type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+254 7XX XXX XXX" className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-base text-white placeholder:text-slate-600 focus:outline-none focus:border-teal-400" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2" htmlFor="rider-pin">PIN</label>
            <input id="rider-pin" type="password" inputMode="numeric" required value={pin} onChange={(e) => setPin(e.target.value)} placeholder="••••" className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-base text-white placeholder:text-slate-600 focus:outline-none focus:border-teal-400" />
          </div>
          {loginError && <p className="text-red-400 text-xs font-bold">{loginError}</p>}
          <button type="submit" disabled={busy} className="w-full bg-teal-500 hover:bg-teal-400 text-slate-950 font-black text-sm py-4 rounded-xl disabled:opacity-50">
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    );
  }

  const mapsLink = (addr) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr || '')}`;

  return (
    <div className="min-h-screen bg-[#0d0d0d] text-white">
      <header className="sticky top-0 z-10 bg-[#0d0d0d]/95 backdrop-blur border-b border-white/10 px-5 h-16 flex items-center justify-between">
        <div>
          <p className="font-black leading-tight">{profile.full_name}</p>
          <p className="text-[11px] text-white/50 font-semibold">{profile.zone || 'Nairobi'} · {profile.plate_number || 'No plate'}</p>
        </div>
        <button
          type="button"
          onClick={() => { clearRiderSession(); setProfile(null); setJobs([]); setActiveJob(null); }}
          className="flex items-center gap-1.5 text-xs font-bold text-white/60 hover:text-white bg-white/5 border border-white/10 px-3 py-2 rounded-full"
        >
          <LogOut size={13} /> Sign out
        </button>
      </header>

      <main className="max-w-lg mx-auto px-5 py-6 space-y-6">
        <section className="grid grid-cols-2 gap-3">
          <div className="bg-teal-500/10 border border-teal-500/30 rounded-2xl p-4 text-center">
            <p className="text-2xl font-black text-teal-400">{summary?.today_count ?? 0}</p>
            <p className="text-[11px] font-bold text-white/50 uppercase tracking-wider mt-1">Drops today</p>
          </div>
          <div className="bg-amber-400/10 border border-amber-400/30 rounded-2xl p-4 text-center">
            <p className="text-2xl font-black text-amber-400">KSh {Number(summary?.today_earnings || 0).toLocaleString()}</p>
            <p className="text-[11px] font-bold text-white/50 uppercase tracking-wider mt-1">Earned today</p>
          </div>
        </section>

        {actionError && <p className="text-red-400 text-xs font-bold bg-red-500/10 border border-red-500/20 rounded-xl p-3">{actionError}</p>}

        {activeJob ? (
          <section className="bg-slate-900 border border-teal-500/40 rounded-3xl p-5 space-y-4">
            <p className="text-xs font-black uppercase tracking-wider text-teal-400 flex items-center gap-1.5">
              <PackageCheck size={14} /> Active job · {activeJob.ticket_number || ''}
            </p>
            <div className="space-y-2 text-sm">
              <p className="font-bold">{activeJob.restaurant_name}</p>
              <p className="text-white/60 flex items-start gap-1.5"><MapPin size={14} className="mt-0.5 shrink-0" /> Pickup: {activeJob.pickup_address || '—'}</p>
              <p className="text-white/60 flex items-start gap-1.5"><Navigation size={14} className="mt-0.5 shrink-0" /> Dropoff: {activeJob.dropoff_address || '—'}</p>
              <p className="text-white/60">Customer: {activeJob.customer_name || '—'}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <a href={mapsLink(activeJob.delivery_status === 'picked_up' ? activeJob.dropoff_address : activeJob.pickup_address)} target="_blank" rel="noreferrer" className="py-3 rounded-xl bg-white/10 text-center text-sm font-black">Navigate</a>
              {activeJob.customer_phone && (
                <a href={`tel:${activeJob.customer_phone}`} className="py-3 rounded-xl bg-white/10 text-center text-sm font-black flex items-center justify-center gap-1.5"><Phone size={14} /> Call</a>
              )}
            </div>
            {activeJob.delivery_status === 'assigned' ? (
              <div className="space-y-2">
                <label className="block text-xs font-bold text-white/60 uppercase tracking-wider" htmlFor="pickup-code">Pickup code from kitchen</label>
                <div className="flex gap-2">
                  <input id="pickup-code" inputMode="numeric" value={pickupCode} onChange={(e) => setPickupCode(e.target.value)} placeholder="6-digit code" className="flex-1 min-w-0 bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-base text-white placeholder:text-slate-600 focus:outline-none focus:border-teal-400" />
                  <button type="button" disabled={busy || pickupCode.trim().length < 4} onClick={() => runAction(() => riderPickup(activeJob.order_id, pickupCode.trim()))} className="bg-teal-500 text-slate-950 font-black text-sm px-5 rounded-xl disabled:opacity-50">
                    Picked up
                  </button>
                </div>
                <p className="text-[11px] text-white/40 font-semibold">Ask the kitchen for the code on your dispatch slip, then tap Picked up.</p>
              </div>
            ) : (
              <button type="button" disabled={busy} onClick={() => runAction(() => riderDeliver(activeJob.order_id))} className="w-full py-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 disabled:opacity-50">
                <CheckCircle2 size={17} /> Mark delivered
              </button>
            )}
          </section>
        ) : (
          <section className="space-y-3">
            <h2 className="font-black text-lg flex items-center gap-2"><Clock size={18} className="text-teal-400" /> Available jobs</h2>
            {jobs.length === 0 ? (
              <p className="text-white/50 text-sm font-medium bg-white/[0.03] border border-white/10 rounded-2xl p-5 text-center">No ready orders in your zone right now. Stay sharp — new jobs appear here automatically.</p>
            ) : jobs.map((job) => (
              <article key={job.order_id} className="bg-slate-900 border border-white/10 rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="font-black">{job.restaurant_name}</p>
                  <span className="text-[11px] font-black bg-teal-500/15 text-teal-400 border border-teal-500/30 px-2 py-0.5 rounded-full">{job.ticket_number}</span>
                </div>
                <p className="text-xs text-white/50 font-semibold flex items-start gap-1.5"><MapPin size={13} className="mt-0.5 shrink-0" /> {job.dropoff_address || 'Address on acceptance'}</p>
                <p className="text-xs text-white/50 font-semibold">Order KSh {Number(job.total_amount || 0).toLocaleString()} · Delivery KSh {Number(job.delivery_fee || 0).toLocaleString()}</p>
                <button type="button" disabled={busy} onClick={() => runAction(() => riderAcceptJob(job.order_id))} className="w-full py-3 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-black text-sm disabled:opacity-50">
                  Accept job
                </button>
              </article>
            ))}
          </section>
        )}

        <button type="button" onClick={refresh} className="w-full text-xs font-bold text-white/40 hover:text-white py-2">Refresh jobs</button>
      </main>
    </div>
  );
}
