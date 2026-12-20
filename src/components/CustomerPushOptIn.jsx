import React, { useEffect, useState } from 'react';
import { Bell, BellRing, X } from 'lucide-react';
import { getCustomerPushState, subscribeCustomerPush } from '../lib/customerPush';

/**
 * Explicit push opt-in banner for ManiEats customers.
 * Props: tenantSlug (optional), restaurantId (optional), variant ('directory' | 'order')
 * - directory: shown inside installed PWA (standalone) — grant state checked live.
 * - order: shown after a successful order (context-aware, highest-intent moment).
 * Dismissal is remembered per session only — never nag-blocked permanently.
 */
export function CustomerPushOptIn({ tenantSlug = null, restaurantId = null, variant = 'directory' }) {
  const [state, setState] = useState('checking');
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    getCustomerPushState()
      .then((s) => { if (!cancelled) setState(s); })
      .catch(() => { if (!cancelled) setState('unsupported'); });
    return () => { cancelled = true; };
  }, []);

  if (dismissed || state === 'checking' || state === 'unsupported' || state === 'denied') return null;

  const handleEnable = async () => {
    setBusy(true);
    setError('');
    try {
      await subscribeCustomerPush({ tenantSlug, restaurantId });
      setState('subscribed');
    } catch (e) {
      setError(e.message || 'Could not enable notifications on this device.');
    } finally {
      setBusy(false);
    }
  };

  if (state === 'subscribed') {
    return (
      <div className="flex items-center gap-2.5 bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 rounded-2xl px-4 py-3 text-sm font-bold">
        <BellRing size={16} className="shrink-0" />
        Deal &amp; order notifications are ON for this device.
      </div>
    );
  }

  return (
    <div className="relative bg-amber-400/10 border border-amber-400/25 rounded-2xl px-4 py-3.5">
      <button
        type="button"
        aria-label="Dismiss notifications prompt"
        onClick={() => setDismissed(true)}
        className="absolute top-2.5 right-2.5 text-white/40 hover:text-white cursor-pointer"
      >
        <X size={15} />
      </button>
      <div className="flex items-start gap-3 pr-6">
        <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center shrink-0">
          <Bell size={17} />
        </div>
        <div className="min-w-0 space-y-2">
          <p className="text-sm font-black text-white leading-snug">
            {variant === 'order' ? 'Track this order by push?' : 'Get order updates & kitchen deals'}
          </p>
          <p className="text-xs text-white/55 font-medium leading-relaxed">
            {variant === 'order'
              ? 'We’ll push you when your food is ready, on its way, and delivered — plus tasty deals from your favourite kitchens.'
              : 'Order confirmations, delivery updates and offers from kitchens you love — straight to this phone.'}
          </p>
          {error && <p className="text-red-400 text-xs font-bold">{error}</p>}
          <button
            type="button"
            disabled={busy}
            onClick={handleEnable}
            className="inline-flex items-center gap-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs px-4 py-2.5 rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
          >
            <BellRing size={14} /> {busy ? 'Enabling…' : 'Enable notifications'}
          </button>
        </div>
      </div>
    </div>
  );
}
