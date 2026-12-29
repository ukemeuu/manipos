import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  MapPin,
  User,
  Volume2,
  X,
  Loader2,
} from 'lucide-react';
import { supabase, setTenantContext } from '../lib/supabase';
import {
  unlockOrderAlarmAudio,
  playServiceCallChime,
  triggerNativeServiceCallAlert,
} from '../lib/orderAlarm';

const REASON_LABELS = {
  assistance: 'Guest needs assistance',
  bill: 'Guest requested the bill',
  order_help: 'Guest needs help ordering',
  water: 'Guest requested water',
  other: 'Guest needs attention',
};

function reasonLabel(reason) {
  return REASON_LABELS[String(reason || '').toLowerCase()] || REASON_LABELS.assistance;
}

function minutesAgo(iso, nowMs) {
  const ts = new Date(iso || 0).getTime();
  if (!Number.isFinite(ts)) return 'just now';
  const mins = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (mins <= 0) return 'just now';
  if (mins === 1) return '1 min ago';
  return `${mins} mins ago`;
}

function readLocalStaffId() {
  try {
    return JSON.parse(localStorage.getItem('pin_staff_user') || '{}')?.id || null;
  } catch {
    return null;
  }
}

export function ServiceTeamCallOverlay({
  restaurantId,
  staffId = null,
  staffName = 'Staff',
  staffRole = 'cashier',
}) {
  const [requests, setRequests] = useState([]);
  const [dismissedIds, setDismissedIds] = useState(() => {
    try {
      const raw = sessionStorage.getItem(`manipos_service_dismissed_${restaurantId || 'default'}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
    } catch {
      return new Set();
    }
  });
  const [busyId, setBusyId] = useState(null);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const alertedIdsRef = useRef(new Set());
  const localStaffId = staffId || readLocalStaffId();

  // Unlock browser/Android audio on the first interaction so the chime can play.
  useEffect(() => {
    const unlock = async () => {
      const ok = await unlockOrderAlarmAudio();
      if (ok) setAudioUnlocked(true);
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Fetch + realtime + polling fallback for open service calls.
  useEffect(() => {
    if (!restaurantId) {
      setRequests([]);
      return undefined;
    }
    setTenantContext(restaurantId);
    let active = true;

    const fetchRequests = async () => {
      try {
        const sinceIso = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
        const { data, error } = await supabase
          .from('service_requests')
          .select('id, restaurant_id, order_id, table_number, ticket_number, reason, note, customer_name, status, assigned_staff_id, assigned_staff_name, acknowledged_at, acknowledged_by_name, created_at, updated_at')
          .eq('restaurant_id', restaurantId)
          .in('status', ['pending', 'acknowledged'])
          .gte('created_at', sinceIso)
          .order('created_at', { ascending: true })
          .limit(50);
        if (!active || error) return;
        setRequests(Array.isArray(data) ? data : []);
      } catch (err) {
        console.warn('[ServiceCall] Fetch failed:', err?.message);
      }
    };

    fetchRequests();

    const channel = supabase
      .channel(`manipos-service-calls-${restaurantId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'service_requests', filter: `restaurant_id=eq.${restaurantId}` },
        () => {
          fetchRequests();
          setTimeout(fetchRequests, 400);
        }
      )
      .subscribe();

    const pollId = setInterval(fetchRequests, 5000);
    const onLocalUpdate = () => fetchRequests();
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        unlockOrderAlarmAudio().then((ok) => { if (ok) setAudioUnlocked(true); }).catch(() => {});
        fetchRequests();
      }
    };
    window.addEventListener('manipos:service-requests-updated', onLocalUpdate);
    window.addEventListener('manipos:service-request-push', onLocalUpdate);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      active = false;
      clearInterval(pollId);
      window.removeEventListener('manipos:service-requests-updated', onLocalUpdate);
      window.removeEventListener('manipos:service-request-push', onLocalUpdate);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      supabase.removeChannel(channel);
    };
  }, [restaurantId]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);

  const isMine = (req) => {
    const assignedId = req?.assigned_staff_id ? String(req.assigned_staff_id) : '';
    const assignedName = String(req?.assigned_staff_name || '').toLowerCase().trim();
    const myId = localStaffId ? String(localStaffId) : '';
    const myName = String(staffName || '').toLowerCase().trim();
    return Boolean((assignedId && myId && assignedId === myId) || (assignedName && myName && assignedName === myName));
  };

  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === 'pending' && !dismissedIds.has(String(r.id))),
    [requests, dismissedIds]
  );

  const myAcknowledged = useMemo(
    () => requests.filter((r) => r.status === 'acknowledged' && !dismissedIds.has(String(r.id)) && isMine(r)),
    [requests, dismissedIds, localStaffId, staffName]
  );

  // Fire sound + OS/browser notification once for each new pending call or handover.
  useEffect(() => {
    for (const req of pendingRequests) {
      if (!alertedIdsRef.current.has(req.id)) {
        alertedIdsRef.current.add(req.id);
        triggerNativeServiceCallAlert(req);
        playServiceCallChime();
      }
    }
    for (const req of myAcknowledged) {
      const key = `ack-${req.id}`;
      if (alertedIdsRef.current.has(key)) continue;
      alertedIdsRef.current.add(key);
      const ackBy = String(req.acknowledged_by_name || '').toLowerCase().trim();
      const myName = String(staffName || '').toLowerCase().trim();
      // Don't re-alert the person who just claimed the call; only chime when
      // an acknowledged order has been handed over to another team member.
      if (!ackBy || !myName || ackBy === myName) continue;
      triggerNativeServiceCallAlert({
        ...req,
        customer_name: `Handed over by ${req.acknowledged_by_name}`,
      });
      playServiceCallChime();
    }
  }, [pendingRequests, myAcknowledged, staffName]);

  // Gentle repeat chime while a pending call is still waiting.
  useEffect(() => {
    if (pendingRequests.length === 0) return undefined;
    const id = setInterval(() => playServiceCallChime(), 12000);
    return () => clearInterval(id);
  }, [pendingRequests.length]);

  const persistDismissed = (nextSet) => {
    setDismissedIds(nextSet);
    try {
      sessionStorage.setItem(
        `manipos_service_dismissed_${restaurantId || 'default'}`,
        JSON.stringify(Array.from(nextSet).slice(-100))
      );
    } catch {
      // ignore storage failure
    }
  };

  const dismissLocally = (requestId) => {
    const next = new Set(dismissedIds);
    next.add(String(requestId));
    persistDismissed(next);
  };

  const handleRequestAction = async (req, action) => {
    if (!req?.id) return;
    if (!localStaffId) {
      alert('Your staff profile could not be identified. Please sign out and sign in again.');
      return;
    }
    await unlockOrderAlarmAudio().then((ok) => { if (ok) setAudioUnlocked(true); }).catch(() => {});
    setBusyId(`${action}-${req.id}`);
    try {
      const rpcName = action === 'acknowledge'
        ? 'staff_acknowledge_service_request'
        : 'staff_resolve_service_request';
      const { data, error } = await supabase.rpc(rpcName, {
        p_request_id: req.id,
        p_actor_id: localStaffId,
      });
      if (error) throw error;
      const payload = typeof data === 'string' ? JSON.parse(data) : data;
      if (payload?.ok === false) {
        if (payload.error === 'request_closed' || payload.error === 'request_cancelled') {
          setRequests((prev) => prev.filter((r) => r.id !== req.id));
          return;
        }
        throw new Error(payload.error || 'Could not update the service call.');
      }
      const updated = payload?.request || {
        ...req,
        status: action === 'acknowledge' ? 'acknowledged' : 'resolved',
        assigned_staff_id: localStaffId,
        assigned_staff_name: staffName,
      };
      if (updated.status === 'resolved') {
        setRequests((prev) => prev.filter((r) => r.id !== req.id));
      } else {
        setRequests((prev) => prev.map((r) => (r.id === req.id ? { ...r, ...updated } : r)));
      }
      window.dispatchEvent(
        new CustomEvent('manipos:service-requests-updated', {
          detail: { requestId: req.id, status: updated.status },
        })
      );
    } catch (err) {
      alert(err?.message || 'Could not update the service call. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  if (pendingRequests.length === 0 && myAcknowledged.length === 0) return null;

  const activeCall = pendingRequests[0];
  const tableLabel = activeCall?.table_number ? `Table ${activeCall.table_number}` : `Order #${activeCall?.ticket_number || 'Live'}`;

  return (
    <>
      {activeCall && (
        <div
          data-testid="service-team-call-popup"
          className="fixed inset-0 z-[9998] bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-5 overflow-y-auto"
        >
          <div className="w-full max-w-xl mx-auto bg-slate-950 text-white border-2 border-amber-400 rounded-3xl shadow-2xl shadow-amber-500/30 p-5 my-auto">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center animate-bounce shadow-lg shadow-amber-400/30 shrink-0">
                  <BellRing className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black uppercase tracking-wider">
                      Service Call ({pendingRequests.length} Waiting)
                    </span>
                    <span className="text-xs font-mono font-black text-amber-300 inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3" /> {tableLabel}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-black text-white mt-0.5 truncate">
                    {reasonLabel(activeCall.reason)}
                  </h3>
                  <p className="text-[11px] text-slate-300 font-semibold">
                    {activeCall.customer_name ? `${activeCall.customer_name} · ` : ''}
                    Order #{activeCall.ticket_number || String(activeCall.order_id || '').slice(0, 8)}
                    {' · '}
                    <Clock className="w-3 h-3 inline -mt-0.5" /> {minutesAgo(activeCall.created_at, nowMs)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {!audioUnlocked && (
                  <button
                    type="button"
                    onClick={async () => {
                      await unlockOrderAlarmAudio();
                      setAudioUnlocked(true);
                      playServiceCallChime();
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" /> Unmute
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => dismissLocally(activeCall.id)}
                  title="Hide this call on your screen only (other service team devices still see it)"
                  aria-label="Dismiss service call"
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="py-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-slate-300">
                <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 font-bold inline-flex items-center gap-1">
                  <User className="w-3 h-3" /> {activeCall.customer_name || 'Guest'}
                </span>
                {activeCall.assigned_staff_name && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 font-bold">
                    For {activeCall.assigned_staff_name}
                  </span>
                )}
              </div>
              {activeCall.note && (
                <p className="text-[11px] text-amber-200/90 bg-slate-900/90 border border-slate-800 rounded-2xl p-3">
                  <strong>Guest note:</strong> {activeCall.note}
                </p>
              )}
              <p className="text-[11px] text-slate-400">
                Tap <strong className="text-white">On my way</strong> to claim this table. The guest sees your name on their order.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                disabled={busyId === `resolve-${activeCall.id}` || busyId === `acknowledge-${activeCall.id}`}
                onClick={() => handleRequestAction(activeCall, 'resolve')}
                className="py-3 px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" /> Mark Resolved
              </button>
              <button
                type="button"
                disabled={busyId === `acknowledge-${activeCall.id}` || busyId === `resolve-${activeCall.id}`}
                onClick={() => handleRequestAction(activeCall, 'acknowledge')}
                className="py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-400/25 transition-all cursor-pointer disabled:opacity-50"
              >
                {busyId === `acknowledge-${activeCall.id}` ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                On My Way
              </button>
            </div>
          </div>
        </div>
      )}

      {myAcknowledged.length > 0 && (
        <div className="fixed bottom-4 right-3 sm:right-4 z-[9990] w-[min(20rem,calc(100vw-1.5rem))] space-y-2">
          {myAcknowledged.slice(0, 3).map((req) => {
            const label = req.table_number ? `Table ${req.table_number}` : `Order #${req.ticket_number || 'Live'}`;
            return (
              <div
                key={req.id}
                data-testid="service-team-on-my-way"
                className="bg-slate-950 text-white border border-amber-400/70 rounded-2xl shadow-2xl p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-1">
                      <BellRing className="w-3 h-3" /> On your way · {label}
                    </p>
                    <p className="text-xs font-bold text-white truncate">
                      {reasonLabel(req.reason)}
                      {req.customer_name ? ` — ${req.customer_name}` : ''}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      Order #{req.ticket_number || String(req.order_id || '').slice(0, 6)} · {minutesAgo(req.acknowledged_at || req.created_at, nowMs)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissLocally(req.id)}
                    aria-label="Dismiss"
                    className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  disabled={busyId === `resolve-${req.id}`}
                  onClick={() => handleRequestAction(req, 'resolve')}
                  className="w-full py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {busyId === `resolve-${req.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Mark Resolved
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

export default ServiceTeamCallOverlay;
