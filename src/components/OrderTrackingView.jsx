import React, { useEffect, useRef, useState } from 'react';
import { Bike, CheckCircle2, Clock, MapPin, Phone } from 'lucide-react';
import { getPublicOrderTracking } from '../lib/riderDispatch';

/**
 * Public customer tracking page: /?page=track&order=<uuid>&t=<token>
 * Polls get_public_order_tracking (token verified server-side by hash).
 */
export function OrderTrackingView() {
  const params = new URLSearchParams(window.location.search);
  const orderId = params.get('order') || params.get('order_id') || '';
  const token = params.get('t') || params.get('token') || '';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const timer = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await getPublicOrderTracking(orderId, token);
        if (!cancelled) { setData(res); setError(''); }
      } catch (e) {
        if (!cancelled) setError(e.message || 'Could not load tracking');
      }
    };
    load();
    timer.current = setInterval(load, 5000);
    return () => { cancelled = true; if (timer.current) clearInterval(timer.current); };
  }, [orderId, token]);

  if (!orderId || !token) {
    return (
      <Shell>
        <p className="font-black text-lg">Tracking link incomplete</p>
        <p className="text-white/50 text-sm font-medium">Please open the full tracking link sent to you by the restaurant.</p>
      </Shell>
    );
  }

  if (error && !data) {
    return (
      <Shell>
        <p className="font-black text-lg">We couldn’t find this order</p>
        <p className="text-white/50 text-sm font-medium">The tracking link may be incorrect or expired. Please ask the restaurant to resend it.</p>
      </Shell>
    );
  }

  if (!data) {
    return (
      <Shell>
        <p className="font-black text-lg">Loading your order…</p>
        <p className="text-white/50 text-sm font-medium">One moment.</p>
      </Shell>
    );
  }

  const kitchenStage = (() => {
    const s = String(data.status || '').toLowerCase();
    if (['completed', 'delivered'].includes(s) || data.delivery_status === 'delivered') return 4;
    if (data.delivery_status === 'picked_up') return 3;
    if (data.delivery_status === 'assigned') return 2;
    if (s === 'ready') return 2;
    if (['preparing', 'accepted', 'processing'].includes(s)) return 1;
    return 0;
  })();
  const steps = ['Order confirmed', 'Preparing', 'Ready / rider assigned', 'On its way', 'Delivered'];
  const rider = data.rider;

  return (
    <Shell>
      <div className="space-y-1">
        <p className="text-xs font-black uppercase tracking-wider text-amber-400">{data.restaurant_name || 'Your order'}</p>
        <h1 className="text-2xl font-black">Order {data.ticket_number || ''}</h1>
      </div>

      <ol className="space-y-3">
        {steps.map((label, i) => (
          <li key={label} className="flex items-center gap-3">
            {i < kitchenStage || (i === 4 && kitchenStage === 4) ? (
              <CheckCircle2 size={20} className="text-emerald-400 shrink-0" />
            ) : i === kitchenStage ? (
              <Clock size={20} className="text-amber-400 shrink-0 animate-pulse" />
            ) : (
              <span className="w-5 h-5 rounded-full border-2 border-white/20 shrink-0" />
            )}
            <span className={`text-sm font-bold ${i <= kitchenStage ? 'text-white' : 'text-white/40'}`}>{label}</span>
          </li>
        ))}
      </ol>

      {rider && kitchenStage >= 2 && kitchenStage < 4 && (
        <div className="bg-slate-900 border border-white/10 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="font-black flex items-center gap-1.5"><Bike size={15} className="text-teal-400" /> {rider.first_name} is delivering</p>
            {rider.plate_number && <p className="text-xs text-white/50 font-semibold mt-0.5">Plate: {rider.plate_number}</p>}
          </div>
          <div className="flex gap-2">
            {rider.lat != null && rider.lng != null && (
              <a href={`https://www.google.com/maps/search/?api=1&query=${rider.lat},${rider.lng}`} target="_blank" rel="noreferrer" className="w-10 h-10 rounded-full bg-teal-500/15 border border-teal-500/30 text-teal-400 flex items-center justify-center" aria-label="See rider location">
                <MapPin size={17} />
              </a>
            )}
            {rider.phone && (
              <a href={`tel:${rider.phone}`} className="w-10 h-10 rounded-full bg-teal-500 text-slate-950 flex items-center justify-center" aria-label="Call rider">
                <Phone size={17} />
              </a>
            )}
          </div>
        </div>
      )}

      {kitchenStage >= 4 && (
        <p className="text-emerald-400 font-black text-center py-2">Delivered — enjoy your meal! 🍽️</p>
      )}
      <p className="text-[11px] text-white/30 font-semibold text-center">Live updates every few seconds · ManiEats delivery</p>
    </Shell>
  );
}

function Shell({ children }) {
  return (
    <div className="min-h-screen bg-[#0d0d0d] text-white flex items-start justify-center px-5 py-12">
      <div className="w-full max-w-md space-y-6">{children}</div>
    </div>
  );
}
