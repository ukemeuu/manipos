import React, { useEffect, useMemo, useState } from 'react';
import {
  Search, Clock, User, Package, MapPin, Truck, Store, UtensilsCrossed,
  Check, X, XCircle, CheckCircle2, Ban, Printer, RefreshCw, ExternalLink, AlertCircle, Calendar, CreditCard, Bike,
  ArrowRightLeft, BellRing, UserCheck
} from 'lucide-react';
import { glovoQuoteRider, glovoConfirmRider, glovoRiderStatus } from '../../lib/deliveryProviders';
import { supabase, setTenantContext } from '../../lib/supabase';
import { logAuditEvent } from '../../lib/auditLogger';
import { SlideOverDrawer } from './SlideOverDrawer';
import {
  processOrderInventoryDepletion,
  processVoidOrderInventoryDisposition,
} from '../../lib/inventoryErpEngine';
import { printCashierSlips, printKitchenSlips, printAllOrderSlips, deduplicateCorruptedOrderItems } from '../../lib/posPrintService';
import { getBusinessDayStartIso } from '../../lib/posShiftService';
import { updatePojOrderStatus } from '../../services/data/pojSyncService';
import { normalizeChannelLabel, isMicrositeOrder } from '../../lib/orderChannel';

export { normalizeChannelLabel };

const CHANNEL_OPTIONS = [
  'All Channels',
  'Dine-in',
  'Takeaway',
  'Whatsapp',
  'Glovo',
  'Ubereats',
  'Bolt Food',
  'Microsite',
];

const SERVICE_REQUEST_REASONS = {
  assistance: 'Needs assistance',
  bill: 'Requested the bill',
  order_help: 'Needs help ordering',
  water: 'Requested water',
  other: 'Needs attention',
};

function serviceRequestReasonLabel(reason) {
  return SERVICE_REQUEST_REASONS[String(reason || '').toLowerCase()] || SERVICE_REQUEST_REASONS.assistance;
}

function classifyOrderBucket(order) {
  const status = String(order?.status || 'Pending').toLowerCase().trim();

  if (status === 'open' || status === 'saved') return 'open';
  if (status === 'return pending' || status === 'return_pending' || status === 'return requested') return 'return_pending';
  if (status === 'returned' || status === 'refunded') return 'returned';
  if (status === 'void' || status === 'voided') return 'voided';
  if (status === 'cancelled' || status === 'canceled') return 'cancelled';
  if (status === 'declined' || status === 'rejected') return 'declined';
  if (status === 'completed' || status === 'settled' || status === 'delivered' || status === 'shipped' || status === 'dispatched') return 'completed';
  // Legacy POJ-synced orders older than 24 hours should never inflate the live Active Orders queue or Cumulative Total
  if (order?._fromPoj && order?.created_at) {
    const ts = new Date(order.created_at).getTime();
    if (Number.isFinite(ts) && Date.now() - ts > 24 * 60 * 60 * 1000) {
      return 'completed';
    }
  }
  if (status === 'ready') return 'ready';
  if (
    status === 'preparing'
    || status === 'in progress'
    || status === 'in_progress'
    || status === 'processing'
    || status === 'accepted'
    || status === 'verifying'
  ) return 'processing';
  if (status === 'pending' || status === 'new') {
    // Microsite orders wait for acceptance; POS/walk-in/aggregator orders are
    // already punched in and go straight to In Progress.
    return isMicrositeOrder(order) ? 'new' : 'processing';
  }
  return 'unknown';
}

/**
 * Waiters, cashiers, managers, and admins can return or void any order that
 * has not already been returned, voided, cancelled, or declined — including
 * Completed orders and Duplicate orders.
 */
export function canReturnOrder(order) {
  if (!order) return false;
  const b = classifyOrderBucket(order);
  return !['returned', 'voided', 'cancelled', 'declined', 'return_pending'].includes(b);
}

export function summarizeOrdersCumulativeTotals(orders = [], statusFilter = 'active') {
  const list = Array.isArray(orders) ? orders : [];
  const excludedBuckets = new Set(['returned', 'voided', 'cancelled', 'declined', 'failed']);
  const includeExcluded = excludedBuckets.has(String(statusFilter || '').toLowerCase());

  let countedOrdersCount = 0;
  let cumulativeTotal = 0;
  let paidTotal = 0;

  for (const o of list) {
    if (!o) continue;
    const b = classifyOrderBucket(o);
    if (!includeExcluded && excludedBuckets.has(b)) continue;
    const amt = Number(o.total_amount || 0);
    countedOrdersCount += 1;
    cumulativeTotal += amt;
    const pay = String(o.payment_status || '').toLowerCase().trim();
    const st = String(o.status || '').toLowerCase().trim();
    if (pay === 'paid' || pay === 'settled' || pay === 'completed' || st === 'completed' || st === 'settled') {
      paidTotal += amt;
    }
  }

  return {
    totalCount: list.length,
    countedOrdersCount,
    cumulativeTotal,
    paidTotal,
    pendingTotal: Math.max(0, cumulativeTotal - paidTotal),
  };
}

export function computeOrderBucketCounts(orders = []) {
  const counts = {
    active: 0,
    new: 0,
    processing: 0,
    cancelled: 0,
    declined: 0,
    ready: 0,
    completed: 0,
    return_pending: 0,
    returned: 0,
    voided: 0,
    unknown: 0,
    open: 0,
  };
  orders.forEach((o) => {
    const b = classifyOrderBucket(o);
    if (counts[b] !== undefined) counts[b] += 1;
    if (['new', 'processing', 'ready', 'return_pending'].includes(b)) {
      counts.active += 1;
    }
  });
  return counts;
}

export { classifyOrderBucket };

function relativeTimeLabel(iso) {
  if (!iso) return '—';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '—';
  const diffMins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins} min${diffMins === 1 ? '' : 's'} ago`;
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs} hr${diffHrs === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleString('en-KE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function channelBadgeStyle(label) {
  if (label === 'MICROSITE') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (label === 'WHATSAPP') return 'bg-green-50 text-green-700 border-green-200';
  if (label === 'GLOVO') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (label === 'UBER EATS') return 'bg-slate-900 text-white border-slate-900';
  if (label === 'BOLT') return 'bg-lime-50 text-lime-700 border-lime-200';
  if (label === 'WEB POS') return 'bg-sky-50 text-sky-700 border-sky-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function statusPillMeta(bucket, order) {
  const pay = String(order?.payment_status || '').toLowerCase();
  switch (bucket) {
    case 'new':
      return {
        label: pay === 'paid' ? 'New · Online Prepayment Successful' : 'New',
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'processing':
      return { label: 'In Progress', cls: 'bg-blue-50 text-blue-700 border-blue-200' };
    case 'ready':
      return { label: 'Ready for Pickup / Dispatch', cls: 'bg-teal-50 text-teal-700 border-teal-200' };
    case 'completed':
      return { label: 'Completed', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
    case 'declined':
      return { label: 'Declined', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    case 'cancelled':
      return { label: 'Cancelled', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    case 'return_pending':
      return { label: 'Return Pending Approval', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    case 'returned':
      return { label: 'Returned', cls: 'bg-orange-50 text-orange-800 border-orange-200' };
    case 'voided':
      return { label: 'Voided', cls: 'bg-slate-200 text-slate-700 border-slate-300' };
    case 'open':
      return { label: 'Open Tab (Unsettled)', cls: 'bg-purple-50 text-purple-700 border-purple-200' };
    default:
      return { label: order?.status || 'Unknown', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
}

function computeDateWindow(preset, customStart, customEnd) {
  const now = new Date();
  const todayStartIso = getBusinessDayStartIso(now);
  const todayStartMs = new Date(todayStartIso).getTime();

  if (preset === 'today') {
    return { startIso: todayStartIso, endIso: now.toISOString() };
  }
  if (preset === 'yesterday') {
    const yStart = new Date(todayStartMs - 24 * 3600 * 1000).toISOString();
    return { startIso: yStart, endIso: todayStartIso };
  }
  if (preset === '7days') {
    return {
      startIso: new Date(todayStartMs - 6 * 24 * 3600 * 1000).toISOString(),
      endIso: now.toISOString(),
    };
  }
  if (preset === 'month') {
    const first = new Date(now.getFullYear(), now.getMonth(), 1, 7, 0, 0, 0);
    return { startIso: first.toISOString(), endIso: now.toISOString() };
  }
  if (preset === 'custom' && customStart) {
    const startDate = new Date(`${customStart}T07:00:00+03:00`);
    const endBase = customEnd ? new Date(`${customEnd}T07:00:00+03:00`) : new Date(`${customStart}T07:00:00+03:00`);
    const endDate = new Date(endBase.getTime() + 24 * 3600 * 1000);
    return { startIso: startDate.toISOString(), endIso: endDate.toISOString() };
  }
  return { startIso: null, endIso: null };
}

const PAYMENT_MODE_OPTIONS = [
  'Cash',
  'Mpesa Paybill',
  'Card',
  'Paid to App',
  'Bank Transfer',
  'Split Payment',
];

export function LiveOrdersView({
  orders = [],
  restaurantId,
  restaurantName,
  tenantSlug = '',
  activeBranch,
  statusFilter = 'active',
  restrictToToday = false,
  voidCompletedAllowed = true,
  voidWindowHours = 168,
  canApproveReturns = false,
  canUploadReceipts = false,
  staffName = 'Staff',
  staffId = null,
  onRefresh,
  onCreateOrder,
  onResumeOpenOrder,
  onFetchDateRange,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [channelFilter, setChannelFilter] = useState('All Channels');
  const [sortOrder, setSortOrder] = useState('newest');
  const [datePreset, setDatePreset] = useState('all');
  const [customStart, setCustomStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [rangeLoading, setRangeLoading] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [updatingId, setUpdatingId] = useState(null);
  const [serviceTeam, setServiceTeam] = useState([]);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [handoverNote, setHandoverNote] = useState('');
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [handoverMessage, setHandoverMessage] = useState('');
  const [handoverError, setHandoverError] = useState('');
  const [selectedServiceRequest, setSelectedServiceRequest] = useState(null);
  const [serviceReqBusy, setServiceReqBusy] = useState(false);
  const currentStaffId = staffId || (() => {
    try {
      return JSON.parse(localStorage.getItem('pin_staff_user') || '{}')?.id || null;
    } catch {
      return null;
    }
  })();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkConfirming, setBulkConfirming] = useState(false);
  const [dbActiveCount, setDbActiveCount] = useState(0);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;

  // Return / Void Order modal state (per-line Return to Stock vs Mark as Wastage)
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidActionMode, setVoidActionMode] = useState('Returned'); // 'Returned' | 'Voided'
  const [voidReason, setVoidReason] = useState('Duplicate Order');
  const [voidCustomReason, setVoidCustomReason] = useState('');
  const [voidLineDisposition, setVoidLineDisposition] = useState({});
  const [voidSubmitting, setVoidSubmitting] = useState(false);
  const [riderBusyId, setRiderBusyId] = useState(null);
  const [riderQuote, setRiderQuote] = useState(null); // { order, quote }

  const handleQuoteRider = async (order) => {
    if (!order?.id) return;
    setRiderBusyId(order.id);
    try {
      const quote = await glovoQuoteRider(order.id);
      setRiderQuote({ order, quote });
    } catch (err) {
      alert(err?.message || 'Could not price one of our couriers for this order. Check the delivery address and try again.');
    } finally {
      setRiderBusyId(null);
    }
  };

  const handleConfirmRider = async () => {
    if (!riderQuote?.order?.id) return;
    const { order, quote } = riderQuote;
    setRiderBusyId(order.id);
    try {
      await glovoConfirmRider(order.id, quote.quoteId || quote.quote_id);
      setRiderQuote(null);
      await onRefresh?.();
    } catch (err) {
      alert(err?.message || 'Could not dispatch our courier. The quote may have expired — please try again.');
    } finally {
      setRiderBusyId(null);
    }
  };

  const handleRefreshRider = async (order) => {
    if (!order?.id) return;
    setRiderBusyId(order.id);
    try {
      await glovoRiderStatus(order.id);
      await onRefresh?.();
    } catch (err) {
      alert(err?.message || 'Could not refresh rider status.');
    } finally {
      setRiderBusyId(null);
    }
  };

  // Change Payment Mode state inside Order Details drawer
  const [paymentEditOpen, setPaymentEditOpen] = useState(false);
  const [editPaymentMethod, setEditPaymentMethod] = useState('Cash');
  const [editPaymentStatus, setEditPaymentStatus] = useState('Paid');
  const [editSalesChannel, setEditSalesChannel] = useState('');
  const [editPaymentRef, setEditPaymentRef] = useState('');
  const [receiptUploading, setReceiptUploading] = useState(false);
  const [editPaymentReason, setEditPaymentReason] = useState('');
  const [paymentSaving, setPaymentSaving] = useState(false);

  const handleSelectDatePreset = async (preset) => {
    setDatePreset(preset);
    setPage(1);
    if (!onFetchDateRange || preset === 'all') return;
    const { startIso, endIso } = computeDateWindow(preset, customStart, customEnd);
    if (!startIso || !endIso) return;
    setRangeLoading(true);
    try {
      await onFetchDateRange(startIso, endIso);
    } finally {
      setRangeLoading(false);
    }
  };

  const applyCustomDateRange = async () => {
    if (!customStart) return;
    setDatePreset('custom');
    setPage(1);
    if (!onFetchDateRange) return;
    const { startIso, endIso } = computeDateWindow('custom', customStart, customEnd);
    if (!startIso || !endIso) return;
    setRangeLoading(true);
    try {
      await onFetchDateRange(startIso, endIso);
    } finally {
      setRangeLoading(false);
    }
  };

  const filteredOrders = useMemo(() => {
    let list = orders;
    if (activeBranch?.id) {
      list = list.filter((o) => !o.branch_id || o.branch_id === activeBranch.id);
    }

    if (restrictToToday) {
      const startMs = new Date(getBusinessDayStartIso()).getTime();
      const nowMs = Date.now();
      list = list.filter((o) => {
        const ts = new Date(o.created_at || 0).getTime();
        return !Number.isNaN(ts) && ts >= startMs && ts <= nowMs;
      });
    } else if (datePreset !== 'all') {
      const { startIso, endIso } = computeDateWindow(datePreset, customStart, customEnd);
      if (startIso && endIso) {
        const startMs = new Date(startIso).getTime();
        const endMs = new Date(endIso).getTime();
        list = list.filter((o) => {
          const ts = new Date(o.created_at || 0).getTime();
          return !Number.isNaN(ts) && ts >= startMs && ts < endMs;
        });
      }
    }

    list = list.filter((o) => {
      const bucket = classifyOrderBucket(o);
      if (statusFilter === 'active') {
        return ['new', 'processing', 'ready'].includes(bucket);
      }
      return bucket === statusFilter;
    });

    if (channelFilter !== 'All Channels') {
      const target = channelFilter.toLowerCase().replace(/[\s-]+/g, '');
      list = list.filter((o) =>
        normalizeChannelLabel(o).toLowerCase().replace(/[\s-]+/g, '').includes(target)
      );
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((o) =>
        String(o.ticket_number || '').toLowerCase().includes(q) ||
        String(o.order_number || '').toLowerCase().includes(q) ||
        String(o.id || '').toLowerCase().includes(q) ||
        String(o.customer_name || '').toLowerCase().includes(q) ||
        String(o.customer_phone || '').toLowerCase().includes(q) ||
        String(o.mpesa_receipt_number || '').toLowerCase().includes(q)
      );
    }

    return [...list].sort((a, b) => {
      const ta = new Date(a.created_at || 0).getTime();
      const tb = new Date(b.created_at || 0).getTime();
      return sortOrder === 'newest' ? tb - ta : ta - tb;
    });
  }, [orders, activeBranch, datePreset, customStart, customEnd, statusFilter, channelFilter, searchQuery, sortOrder, restrictToToday]);

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / PAGE_SIZE));
  const cumulativeTotals = useMemo(
    () => summarizeOrdersCumulativeTotals(filteredOrders, statusFilter),
    [filteredOrders, statusFilter]
  );
  const activeInView = useMemo(
    () => filteredOrders.filter((o) => ['new', 'processing', 'ready'].includes(classifyOrderBucket(o))).length,
    [filteredOrders]
  );

  // True active count from the database (the list may be limited to 1000 rows).
  useEffect(() => {
    if (!restaurantId) return;
    setTenantContext(restaurantId);
    supabase
      .from('pos_orders')
      .select('*', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId)
      .in('status', ['Pending', 'New', 'Accepted', 'Preparing', 'Processing', 'Ready', 'Verifying'])
      .then(({ count }) => setDbActiveCount(count || 0))
      .catch(() => {});
  }, [restaurantId, orders]);
  const pagedOrders = useMemo(() => {
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredOrders.slice(start, start + PAGE_SIZE);
  }, [filteredOrders, page, totalPages]);

  const bulkCompleteActive = async () => {
    if (!restaurantId) return;
    setBulkBusy(true);
    setTenantContext(restaurantId);
    try {
      // Complete every active order for this tenant, not just the rows
      // currently loaded in the list. This clears large backlogs reliably.
      const { data, error: fetchError } = await supabase
        .from('pos_orders')
        .select('id')
        .eq('restaurant_id', restaurantId)
        .in('status', ['Pending', 'New', 'Accepted', 'Preparing', 'Processing', 'Ready', 'Verifying'])
        .limit(5000);
      if (fetchError) throw fetchError;

      const ids = (data || []).map((row) => row.id).filter(Boolean);
      if (ids.length === 0) {
        await onRefresh?.();
        return;
      }

      const batches = [];
      for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
      for (const batch of batches) {
        const { error } = await supabase
          .from('pos_orders')
          .update({
            status: 'Completed',
            payment_status: 'Paid',
            completed_at: new Date().toISOString(),
          })
          .in('id', batch)
          .eq('restaurant_id', restaurantId);
        if (error) throw error;
      }
      await onRefresh?.();
    } catch (err) {
      alert('Bulk complete failed: ' + (err.message || err));
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkClick = () => {
    if (bulkBusy) return;
    if (bulkConfirming) {
      setBulkConfirming(false);
      bulkCompleteActive();
      return;
    }
    setBulkConfirming(true);
    setTimeout(() => setBulkConfirming(false), 5000);
  };

  const updateOrderStatus = async (order, nextStatus, extraPatch = {}) => {
    if (!order?.id || !restaurantId) return;
    setTenantContext(restaurantId);
    setUpdatingId(order.id);
    try {
      const patch = { status: nextStatus, ...extraPatch };
      if (nextStatus === 'Declined' && patch.payment_status === undefined && String(order.payment_status || '').toLowerCase() !== 'paid') {
        patch.payment_status = 'Voided';
      }
      if (nextStatus === 'Preparing' && !order.accepted_at) {
        patch.accepted_at = new Date().toISOString();
      }
      if (nextStatus === 'Preparing' && !order.kitchen_started_at) {
        patch.kitchen_started_at = new Date().toISOString();
      }
      if (nextStatus === 'Ready' && !order.kitchen_ready_at) {
        patch.kitchen_ready_at = new Date().toISOString();
      }
      if (nextStatus === 'Completed' && !order.completed_at) {
        patch.completed_at = new Date().toISOString();
      }

      let updatedLocally = false;
      if (!order._fromPoj) {
        const optionalCols = ['accepted_at', 'kitchen_started_at', 'kitchen_ready_at', 'completed_at', 'payment_status'];
        let workingPatch = { ...patch };
        let res = null;
        for (let i = 0; i <= optionalCols.length; i += 1) {
          res = await supabase
            .from('pos_orders')
            .update(workingPatch)
            .eq('id', order.id)
            .eq('restaurant_id', restaurantId)
            .select('id, status');
          if (!res.error) break;
          const msg = String(res.error.message || '').toLowerCase();
          const missingCol = optionalCols.find((col) => col in workingPatch && msg.includes(col));
          if (!missingCol) break;
          const next = { ...workingPatch };
          delete next[missingCol];
          workingPatch = next;
        }
        if (res?.error) throw res.error;
        updatedLocally = Array.isArray(res?.data) && res.data.length > 0;
      }

      let updatedPoj = false;
      if (order._fromPoj || order.source_poj_id || !updatedLocally) {
        const pojId = order.source_poj_id || order.id;
        const pojRes = await updatePojOrderStatus({
          tenantSlug,
          restaurantId,
          pojOrderId: pojId,
          patch,
        });
        updatedPoj = Boolean(pojRes?.ok);
        if (order._fromPoj && !updatedPoj && pojRes?.error) {
          throw new Error(pojRes.error);
        }
      }

      if (!updatedLocally && !updatedPoj) {
        throw new Error('Order update did not match an active order record. Please refresh and try again.');
      }

      if (nextStatus === 'Preparing' && (classifyOrderBucket(order) === 'new' || isMicrositeOrder(order))) {
        void printOrderWithItems({ ...order, ...patch }, printAllOrderSlips).catch(() => {});
      }

      if (nextStatus === 'Completed') {
        processOrderInventoryDepletion({
          restaurantId,
          order,
          staffName: order.cashier_name || 'Staff',
        });
      }
      if (selectedOrder?.id === order.id) {
        setSelectedOrder((prev) => (prev ? { ...prev, ...patch } : null));
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('manipos:orders-updated', {
            detail: {
              orderId: order.id,
              sourcePojId: order.source_poj_id || null,
              updatedOrder: { ...order, ...patch },
            },
          })
        );
      }
      await onRefresh?.();
    } catch (err) {
      alert('Failed to update order status: ' + (err.message || err));
    } finally {
      setUpdatingId(null);
    }
  };

  const canVoidOrder = (order) => canReturnOrder(order);

  const openVoidModal = (order, actionMode = 'Returned', defaultReason = 'Duplicate Order') => {
    const lines = renderLines(order);
    const initialMap = {};
    lines.forEach((line, idx) => {
      initialMap[line.id || idx] = 'return_to_stock';
    });
    setVoidLineDisposition(initialMap);
    setVoidActionMode(actionMode === 'Voided' ? 'Voided' : 'Returned');
    setVoidReason(defaultReason || 'Duplicate Order');
    setVoidCustomReason('');
    setVoidTarget(order);
  };

  const confirmVoidOrder = async () => {
    if (!voidTarget?.id || !restaurantId) return;
    const isReturn = voidActionMode !== 'Voided';
    const requiresApproval = isReturn && !canApproveReturns;
    const targetStatus = requiresApproval ? 'Return Pending' : (isReturn ? 'Returned' : 'Voided');
    const fallbackLabel = isReturn ? 'Returned by staff' : 'Voided by staff';
    const finalReason = voidReason === 'Other' ? (voidCustomReason.trim() || fallbackLabel) : voidReason;
    const lines = renderLines(voidTarget);
    const dispositionDetails = lines.map((line, idx) => ({
      item_name: line.item_name || line.name || 'Item',
      quantity: Number(line.quantity || 1),
      disposition: voidLineDisposition[line.id || idx] || 'return_to_stock',
    }));

    setTenantContext(restaurantId);
    setVoidSubmitting(true);
    try {
      const wasPaid = ['paid', 'settled', 'completed'].includes(
        String(voidTarget.payment_status || '').toLowerCase().trim()
      );
      const targetPaymentStatus = requiresApproval
        ? voidTarget.payment_status
        : (isReturn ? (wasPaid ? 'Refunded' : 'Voided') : 'Voided');
      const fullPatch = {
        status: targetStatus,
        ...(targetPaymentStatus ? { payment_status: targetPaymentStatus } : {}),
        ...(isReturn ? { return_reason: finalReason } : {}),
        void_reason: finalReason,
        void_disposition: dispositionDetails,
        ...(requiresApproval ? {
          notes: [voidTarget.notes, `[RETURN REQUESTED by ${staffName}: ${finalReason}]`].filter(Boolean).join(' | '),
        } : {}),
      };
      let updatedLocally = false;
      if (!voidTarget._fromPoj) {
        const optionalCols = ['return_reason', 'void_disposition', 'void_reason', 'payment_status', 'notes'];
        let workingPatch = { ...fullPatch };
        let res = null;
        for (let i = 0; i <= optionalCols.length; i += 1) {
          res = await supabase
            .from('pos_orders')
            .update(workingPatch)
            .eq('id', voidTarget.id)
            .eq('restaurant_id', restaurantId)
            .select('id, status');
          if (!res.error) break;
          const msg = String(res.error.message || '').toLowerCase();
          const missingCol = optionalCols.find((col) => col in workingPatch && msg.includes(col));
          if (!missingCol) break;
          const next = { ...workingPatch };
          delete next[missingCol];
          workingPatch = next;
        }
        if (res?.error) {
          const fallbackPatch = {
            status: targetStatus,
            notes: [voidTarget.notes, `[${requiresApproval ? 'RETURN REQUESTED' : (isReturn ? 'RETURN' : 'VOID')}: ${finalReason}]`].filter(Boolean).join(' | '),
          };
          const fbRes = await supabase
            .from('pos_orders')
            .update(fallbackPatch)
            .eq('id', voidTarget.id)
            .eq('restaurant_id', restaurantId)
            .select('id, status');
          if (fbRes.error) throw fbRes.error;
          updatedLocally = Array.isArray(fbRes.data) && fbRes.data.length > 0;
        } else {
          updatedLocally = Array.isArray(res?.data) && res.data.length > 0;
        }
      }
      let updatedPoj = false;
      if (voidTarget._fromPoj || voidTarget.source_poj_id || !updatedLocally) {
        const pojRes = await updatePojOrderStatus({
          tenantSlug,
          restaurantId,
          pojOrderId: voidTarget.source_poj_id || voidTarget.id,
          patch: fullPatch,
        });
        updatedPoj = Boolean(pojRes?.ok);
        if (voidTarget._fromPoj && !updatedPoj && pojRes?.error) {
          throw new Error(pojRes.error);
        }
      }
      if (!updatedLocally && !updatedPoj) {
        throw new Error('Could not find active order record to update. Please refresh and try again.');
      }
      if (!requiresApproval) {
        processVoidOrderInventoryDisposition({
          restaurantId,
          order: voidTarget,
          dispositionDetails,
          voidReason: finalReason,
          staffName: staffName || 'Staff',
        });
      }
      if (selectedOrder?.id === voidTarget.id) {
        setSelectedOrder((prev) => (prev ? { ...prev, ...fullPatch } : null));
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('manipos:orders-updated', {
            detail: {
              orderId: voidTarget.id,
              sourcePojId: voidTarget.source_poj_id || null,
              updatedOrder: { ...voidTarget, ...fullPatch },
            },
          })
        );
      }
      setVoidTarget(null);
      await onRefresh?.();
    } catch (err) {
      alert(`Failed to ${isReturn ? 'return' : 'void'} order: ` + (err.message || err));
    } finally {
      setVoidSubmitting(false);
    }
  };

  const approveReturnOrder = async (order) => {
    if (!order?.id || !restaurantId || !canApproveReturns) return;
    setTenantContext(restaurantId);
    setUpdatingId(order.id);
    try {
      const wasPaid = ['paid', 'settled', 'completed'].includes(
        String(order.payment_status || '').toLowerCase().trim()
      );
      const patch = {
        status: 'Returned',
        payment_status: wasPaid ? 'Refunded' : 'Voided',
        notes: [order.notes, `[RETURN APPROVED by ${staffName}]`].filter(Boolean).join(' | '),
      };
      if (!order._fromPoj) {
        const { error } = await supabase
          .from('pos_orders')
          .update(patch)
          .eq('id', order.id)
          .eq('restaurant_id', restaurantId);
        if (error) throw error;
      } else {
        await updatePojOrderStatus({
          tenantSlug,
          restaurantId,
          pojOrderId: order.source_poj_id || order.id,
          patch,
        });
      }
      const lines = renderLines(order);
      const dispositionDetails = Array.isArray(order.void_disposition) && order.void_disposition.length > 0
        ? order.void_disposition
        : lines.map((l) => ({
            item_name: l.item_name || l.name || 'Item',
            quantity: Number(l.quantity || 1),
            disposition: 'return_to_stock',
          }));
      processVoidOrderInventoryDisposition({
        restaurantId,
        order,
        dispositionDetails,
        voidReason: order.return_reason || order.void_reason || 'Approved Return',
        staffName: staffName || 'Manager',
      });
      if (selectedOrder?.id === order.id) {
        setSelectedOrder((prev) => (prev ? { ...prev, ...patch } : null));
      }
      await onRefresh?.();
    } catch (err) {
      alert('Failed to approve return: ' + (err.message || err));
    } finally {
      setUpdatingId(null);
    }
  };

  const rejectReturnOrder = async (order) => {
    if (!order?.id || !restaurantId || !canApproveReturns) return;
    setTenantContext(restaurantId);
    setUpdatingId(order.id);
    try {
      const restoredStatus = order.completed_at ? 'Completed' : (order.accepted_at ? 'Preparing' : 'Completed');
      const patch = {
        status: restoredStatus,
        notes: [order.notes, `[RETURN REJECTED by ${staffName}]`].filter(Boolean).join(' | '),
      };
      if (!order._fromPoj) {
        const { error } = await supabase
          .from('pos_orders')
          .update(patch)
          .eq('id', order.id)
          .eq('restaurant_id', restaurantId);
        if (error) throw error;
      } else {
        await updatePojOrderStatus({
          tenantSlug,
          restaurantId,
          pojOrderId: order.source_poj_id || order.id,
          patch,
        });
      }
      if (selectedOrder?.id === order.id) {
        setSelectedOrder((prev) => (prev ? { ...prev, ...patch } : null));
      }
      await onRefresh?.();
    } catch (err) {
      alert('Failed to reject return: ' + (err.message || err));
    } finally {
      setUpdatingId(null);
    }
  };

  const handleOrderReceiptUpload = async (order, file) => {
    if (!order?.id || !restaurantId || !file || !canUploadReceipts) return;
    setReceiptUploading(true);
    setTenantContext(restaurantId);
    try {
      const ext = (file.name.split('.').pop() || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase();
      const path = `receipts/${restaurantId}/${order.id}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from('menu_images').upload(path, file, { upsert: true });
      if (upErr) throw upErr;
      const { data: pubData } = supabase.storage.from('menu_images').getPublicUrl(path);
      const url = pubData?.publicUrl || '';
      const updatedNotes = [order.notes, `[Receipt Uploaded by ${staffName}: ${url}]`].filter(Boolean).join('\n');
      const { error: updErr } = await supabase
        .from('pos_orders')
        .update({ notes: updatedNotes })
        .eq('id', order.id)
        .eq('restaurant_id', restaurantId);
      if (updErr) throw updErr;
      setSelectedOrder((prev) => (prev && prev.id === order.id ? { ...prev, notes: updatedNotes } : prev));
      await onRefresh?.();
    } catch (err) {
      alert('Receipt upload failed: ' + (err.message || err));
    } finally {
      setReceiptUploading(false);
    }
  };

  const openPaymentEditor = (order, { settleMode = false } = {}) => {
    if (!order) return;
    const isMicro = isMicrositeOrder(order);
    const currentMethod = String(order.payment_method || 'Cash').trim();
    const safeMethod = isMicro && currentMethod.toLowerCase() === 'paid to app' ? 'Mpesa Paybill' : currentMethod;
    setEditPaymentMethod(safeMethod);
    setEditPaymentStatus(settleMode ? 'Paid' : (order.payment_status || 'Paid'));
    setEditSalesChannel(normalizeChannelLabel(order) || order.sales_channel || order.order_channel || 'Dine-in');
    setEditPaymentRef(order.mpesa_receipt_number || order.mpesa_receipt || '');
    setEditPaymentReason('');
    setPaymentEditOpen(true);
  };

  const savePaymentModeChange = async (e) => {
    if (e) e.preventDefault();
    if (!selectedOrder?.id || !restaurantId) return;
    const nextMethod = String(editPaymentMethod || '').trim();
    const nextStatus = String(editPaymentStatus || '').trim() || 'Paid';
    const nextChannel = String(editSalesChannel || '').trim();
    const nextRef = String(editPaymentRef || '').trim();
    const reason = String(editPaymentReason || '').trim();
    if (!nextMethod) {
      alert('Please select a payment method.');
      return;
    }
    if ((isMicrositeOrder(selectedOrder) || nextChannel.toLowerCase() === 'microsite') && nextMethod.toLowerCase() === 'paid to app') {
      alert('Microsite orders cannot be cleared as Paid to App. Please select Mpesa Paybill, Cash, Card, or Bank Transfer.');
      return;
    }

    setTenantContext(restaurantId);
    setPaymentSaving(true);
    try {
      const prevMethod = selectedOrder.payment_method || 'Cash';
      const prevStatus = selectedOrder.payment_status || 'Pending';
      const prevChannel = normalizeChannelLabel(selectedOrder) || selectedOrder.sales_channel || selectedOrder.order_channel || '';
      const channelNote = nextChannel && nextChannel !== prevChannel ? ` | Channel: ${prevChannel || 'Unset'} → ${nextChannel}` : '';
      const changeNote = `[Settled/Payment: ${prevMethod} → ${nextMethod}${channelNote}${reason ? ` (${reason})` : ''}]`;
      const nextNotes = selectedOrder.notes
        ? `${selectedOrder.notes}\n${changeNote}`
        : changeNote;

      const patch = {
        payment_method: nextMethod,
        payment_status: nextStatus,
        ...(nextChannel ? { sales_channel: nextChannel, order_channel: nextChannel } : {}),
        ...(nextRef ? { mpesa_receipt_number: nextRef } : {}),
        notes: nextNotes,
      };
      if (nextStatus.toLowerCase() === 'paid' && !selectedOrder.paid_at) {
        patch.paid_at = new Date().toISOString();
      }

      let updatedLocally = false;
      let workingPatch = { ...patch };
      {
        const optionalCols = ['sales_channel', 'order_channel', 'mpesa_receipt_number', 'paid_at', 'payment_status', 'notes'];
        let res = null;
        for (let i = 0; i <= optionalCols.length; i += 1) {
          res = await supabase
            .from('pos_orders')
            .update(workingPatch)
            .eq('id', selectedOrder.id)
            .eq('restaurant_id', restaurantId)
            .select('id, payment_method, payment_status');
          if (!res.error) break;
          const msg = String(res.error.message || '').toLowerCase();
          const missingCol = optionalCols.find((col) => col in workingPatch && msg.includes(col));
          if (!missingCol) break;
          const next = { ...workingPatch };
          delete next[missingCol];
          workingPatch = next;
        }
        if (res?.error && !selectedOrder._fromPoj) throw res.error;
        updatedLocally = Array.isArray(res?.data) && res.data.length > 0;
        if (!updatedLocally && selectedOrder.source_poj_id) {
          const byPoj = await supabase
            .from('pos_orders')
            .update(workingPatch)
            .eq('source_poj_id', String(selectedOrder.source_poj_id))
            .eq('restaurant_id', restaurantId)
            .select('id, payment_method, payment_status');
          if (!byPoj.error && Array.isArray(byPoj.data) && byPoj.data.length > 0) {
            updatedLocally = true;
          }
        }
      }

      let updatedPoj = false;
      if (selectedOrder._fromPoj || selectedOrder.source_poj_id || !updatedLocally) {
        const pojRes = await updatePojOrderStatus({
          tenantSlug,
          restaurantId,
          pojOrderId: selectedOrder.source_poj_id || selectedOrder.id,
          patch: workingPatch,
        });
        updatedPoj = Boolean(pojRes?.ok);
        if (selectedOrder._fromPoj && !updatedPoj && pojRes?.error) {
          throw new Error(pojRes.error);
        }
      }

      if (!updatedLocally && !updatedPoj) {
        throw new Error('Could not find active order record to update payment method.');
      }

      logAuditEvent({
        action: 'order_payment_method_changed',
        details: {
          order_id: selectedOrder.id,
          ticket_number: selectedOrder.ticket_number,
          previous_payment_method: prevMethod,
          new_payment_method: nextMethod,
          previous_payment_status: prevStatus,
          new_payment_status: nextStatus,
          reason: reason || null,
        },
        staff: { restaurantId },
      });

      const updatedOrderObj = { ...selectedOrder, ...patch };
      setSelectedOrder(updatedOrderObj);
      setPaymentEditOpen(false);

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('manipos:orders-updated', {
            detail: {
              orderId: selectedOrder.id,
              sourcePojId: selectedOrder.source_poj_id || null,
              updatedOrder: updatedOrderObj,
            },
          })
        );
      }
      await onRefresh?.();
    } catch (err) {
      alert('Failed to update payment method: ' + (err?.message || err));
    } finally {
      setPaymentSaving(false);
    }
  };

  // Active service team directory for order assignment / shift handover.
  useEffect(() => {
    if (!restaurantId) {
      setServiceTeam([]);
      return undefined;
    }
    let active = true;
    supabase
      .rpc('service_team_list', { p_restaurant_id: restaurantId })
      .then(({ data, error }) => {
        if (!active || error) return;
        const parsed = typeof data === 'string' ? JSON.parse(data) : data;
        setServiceTeam(Array.isArray(parsed) ? parsed : []);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [restaurantId]);

  // Track the open guest service call (if any) and reset handover UI per order.
  useEffect(() => {
    setHandoverOpen(false);
    setHandoverNote('');
    setHandoverMessage('');
    setHandoverError('');
    setSelectedServiceRequest(null);
    if (!selectedOrder?.id) return undefined;
    let active = true;
    const loadServiceRequest = async () => {
      const { data, error } = await supabase
        .from('service_requests')
        .select('id, order_id, table_number, ticket_number, reason, note, customer_name, status, assigned_staff_id, assigned_staff_name, acknowledged_at, acknowledged_by_name, created_at')
        .eq('order_id', selectedOrder.id)
        .in('status', ['pending', 'acknowledged'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (active && !error) setSelectedServiceRequest(data || null);
    };
    loadServiceRequest();
    const channel = supabase
      .channel(`live_service_request_${selectedOrder.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'service_requests', filter: `order_id=eq.${selectedOrder.id}` },
        () => loadServiceRequest()
      )
      .subscribe();
    const pollId = setInterval(loadServiceRequest, 5000);
    return () => {
      active = false;
      clearInterval(pollId);
      supabase.removeChannel(channel);
    };
  }, [selectedOrder?.id]);

  const handleHandoverOrder = async (target) => {
    if (!selectedOrder?.id || !target?.id) return;
    if (!currentStaffId) {
      setHandoverError('Your staff profile could not be identified. Please sign in again.');
      return;
    }
    if (String(selectedOrder.service_staff_id || '') === String(target.id)) {
      setHandoverMessage(`${target.name} already has this order.`);
      setHandoverOpen(false);
      return;
    }
    setHandoverBusy(true);
    setHandoverError('');
    setHandoverMessage('');
    try {
      setTenantContext(restaurantId);
      const { data, error } = await supabase.rpc('handover_order_service', {
        p_order_id: selectedOrder.id,
        p_to_staff_id: target.id,
        p_actor_id: currentStaffId,
        p_note: handoverNote.trim() || null,
      });
      if (error) throw error;
      const payload = typeof data === 'string' ? JSON.parse(data) : data;
      if (payload?.ok === false) {
        const msg = payload.error === 'order_closed'
          ? 'This order is already closed and cannot be handed over.'
          : payload.error === 'target_staff_not_found'
            ? 'That service team member is no longer active.'
            : payload.error === 'order_not_found'
              ? 'This order is not available for handover.'
              : payload.error || 'Could not hand over this order.';
        throw new Error(msg);
      }
      const patch = {
        service_staff_id: payload?.order?.service_staff_id || target.id,
        service_staff_name: payload?.order?.service_staff_name || target.name,
        service_assigned_at: payload?.order?.service_assigned_at || new Date().toISOString(),
      };
      const updatedOrder = { ...selectedOrder, ...patch };
      setSelectedOrder(updatedOrder);
      setHandoverOpen(false);
      setHandoverNote('');
      setHandoverMessage(`Order handed over to ${patch.service_staff_name}.`);
      setSelectedServiceRequest((prev) => (prev ? {
        ...prev,
        assigned_staff_id: patch.service_staff_id,
        assigned_staff_name: patch.service_staff_name,
      } : prev));
      logAuditEvent({
        action: 'order_service_handover',
        details: {
          order_id: selectedOrder.id,
          ticket_number: selectedOrder.ticket_number,
          from_staff_id: selectedOrder.service_staff_id || null,
          from_staff_name: selectedOrder.service_staff_name || selectedOrder.staff_name || selectedOrder.cashier_name || null,
          to_staff_id: patch.service_staff_id,
          to_staff_name: patch.service_staff_name,
          note: handoverNote.trim() || null,
        },
        staff: { name: staffName, restaurantId },
      });
      window.dispatchEvent(
        new CustomEvent('manipos:orders-updated', {
          detail: { orderId: selectedOrder.id, updatedOrder },
        })
      );
      window.dispatchEvent(
        new CustomEvent('manipos:service-requests-updated', {
          detail: { orderId: selectedOrder.id },
        })
      );
      await onRefresh?.();
    } catch (err) {
      setHandoverError(err?.message || 'Could not hand over this order.');
    } finally {
      setHandoverBusy(false);
    }
  };

  const handleSelectedServiceRequest = async (action) => {
    if (!selectedServiceRequest?.id) return;
    if (!currentStaffId) {
      alert('Your staff profile could not be identified. Please sign in again.');
      return;
    }
    setServiceReqBusy(true);
    try {
      const rpcName = action === 'acknowledge'
        ? 'staff_acknowledge_service_request'
        : 'staff_resolve_service_request';
      const { data, error } = await supabase.rpc(rpcName, {
        p_request_id: selectedServiceRequest.id,
        p_actor_id: currentStaffId,
      });
      if (error) throw error;
      const payload = typeof data === 'string' ? JSON.parse(data) : data;
      if (payload?.ok === false) {
        if (payload.error === 'request_closed' || payload.error === 'request_cancelled') {
          setSelectedServiceRequest(null);
          return;
        }
        throw new Error(payload.error || 'Could not update the service call.');
      }
      const updated = payload?.request || {};
      if (action === 'resolve' || updated.status === 'resolved') {
        setSelectedServiceRequest(null);
      } else {
        setSelectedServiceRequest((prev) => (prev ? { ...prev, ...updated } : prev));
      }
      window.dispatchEvent(
        new CustomEvent('manipos:service-requests-updated', {
          detail: { requestId: selectedServiceRequest.id, status: updated.status || action },
        })
      );
    } catch (err) {
      alert(err?.message || 'Could not update the service call.');
    } finally {
      setServiceReqBusy(false);
    }
  };

  const [hydratedItemsByOrderId, setHydratedItemsByOrderId] = useState({});

  const renderLines = (order) => {
    const parseArr = (val) => {
      if (Array.isArray(val)) return val;
      if (typeof val === 'string' && val.trim().startsWith('[')) {
        try {
          const parsed = JSON.parse(val);
          return Array.isArray(parsed) ? parsed : [];
        } catch (_) { }
      }
      return [];
    };
    const posItems = parseArr(order?.pos_order_items);
    if (posItems.length > 0) return deduplicateCorruptedOrderItems(posItems, order?.total_amount, order?.discount);
    const hydrated = order?.id ? parseArr(hydratedItemsByOrderId[order.id]) : [];
    if (hydrated.length > 0) return deduplicateCorruptedOrderItems(hydrated, order?.total_amount, order?.discount);
    const nestedItems = parseArr(order?.items);
    if (nestedItems.length > 0) return deduplicateCorruptedOrderItems(nestedItems, order?.total_amount, order?.discount);
    const lineItems = parseArr(order?.line_items);
    if (lineItems.length > 0) return deduplicateCorruptedOrderItems(lineItems, order?.total_amount, order?.discount);
    const orderItems = parseArr(order?.order_items);
    if (orderItems.length > 0) return deduplicateCorruptedOrderItems(orderItems, order?.total_amount, order?.discount);
    return [];
  };

  const buildPrintableReceipt = (order) => {
    const lines = renderLines(order);
    return {
      ticketNumber: order.ticket_number || order.order_number || String(order.id || '').slice(0, 8),
      customerName: order.customer_name || 'Walk-in Guest',
      customerPhone: order.customer_phone || '',
      diningOption: order.dining_option || 'Dine In',
      tableNumber: order.table_number || '',
      deliveryAddress: order.delivery_address || '',
      deliveryFee: Number(order.delivery_fee || 0),
      totalAmount: Number(order.total_amount || 0),
      paymentMethod: order.payment_method || 'Cash',
      paymentStatus: order.payment_status || 'pending',
      cashier: order.cashier_name || order.staff_name || 'Staff',
      notes: order.notes || '',
      createdAt: order.created_at || new Date().toISOString(),
      branch: activeBranch?.name || restaurantName || 'Main Branch',
      items: lines.map((line) => ({
        name: line.item_name || line.name || 'Item',
        quantity: Number(line.quantity || 1),
        price: Number(line.unit_price ?? line.price ?? 0),
        note: line.instructions || line.summary || line.note || line.modifiers || '',
        brand: line.brand || '',
      })),
    };
  };

  // On-demand fallback: if an order's line items weren't embedded in the list query,
  // load them directly from pos_order_items when the drawer opens or before printing.
  const ensureOrderItemsLoaded = async (order) => {
    if (!order?.id) return order;
    if (renderLines(order).length > 0) return order;
    try {
      const { data, error } = await supabase
        .from('pos_order_items')
        .select('*')
        .eq('order_id', order.id);
      if (!error && Array.isArray(data) && data.length > 0) {
        return { ...order, pos_order_items: data };
      }
    } catch (_) {}
    return order;
  };

  useEffect(() => {
    if (!selectedOrder?.id) return;
    if (renderLines(selectedOrder).length > 0) return;
    let active = true;
    ensureOrderItemsLoaded(selectedOrder).then((hydrated) => {
      if (active && hydrated !== selectedOrder) {
        setSelectedOrder(hydrated);
      }
    });
    return () => { active = false; };
  }, [selectedOrder?.id]);

  // Batch-hydrate visible paged orders that arrived without embedded pos_order_items
  useEffect(() => {
    if (!restaurantId || pagedOrders.length === 0) return;
    const missingIds = pagedOrders
      .filter((o) => o?.id && Number(o.total_amount || 0) > 0 && renderLines(o).length === 0 && !hydratedItemsByOrderId[o.id])
      .map((o) => o.id);
    if (missingIds.length === 0) return;
    let active = true;
    setTenantContext(restaurantId);
    supabase
      .from('pos_order_items')
      .select('*')
      .in('order_id', missingIds)
      .then(({ data, error }) => {
        if (!active || error || !Array.isArray(data) || data.length === 0) return;
        const grouped = {};
        data.forEach((row) => {
          if (!row?.order_id) return;
          if (!grouped[row.order_id]) grouped[row.order_id] = [];
          grouped[row.order_id].push(row);
        });
        if (Object.keys(grouped).length > 0) {
          setHydratedItemsByOrderId((prev) => ({ ...prev, ...grouped }));
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [pagedOrders, restaurantId]);

  const printOrderWithItems = async (order, printFn) => {
    const hydrated = await ensureOrderItemsLoaded(order);
    return printFn(buildPrintableReceipt(hydrated));
  };

  const titles = {
    active: 'Active Orders',
    new: 'New Orders',
    processing: 'Orders In Progress',
    ready: 'Ready Orders',
    completed: 'Completed Orders',
    cancelled: 'Cancelled Orders',
    declined: 'Declined Orders',
    returned: 'Returned Orders',
    voided: 'Voided Orders',
    open: 'Open Pending Orders',
    unknown: 'Other Orders',
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header & Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
            {titles[statusFilter] || 'Orders'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {statusFilter === 'open'
              ? 'Unsettled open tabs saved from POS or Web POS.'
              : 'Real-time order pipeline across Digital Storefront, POS, WhatsApp, and Aggregators.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          <div className="relative flex-1 sm:flex-none min-w-[180px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
              placeholder="Search Order #, customer, M-Pesa receipt..."
              className="pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-800 w-full sm:w-64 focus:outline-none focus:border-amber-400"
            />
          </div>

          <select
            value={channelFilter}
            onChange={(e) => { setChannelFilter(e.target.value); setPage(1); }}
            className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:border-amber-400"
          >
            {CHANNEL_OPTIONS.map((ch) => (
              <option key={ch} value={ch}>{ch}</option>
            ))}
          </select>

          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
            className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:border-amber-400"
          >
            <option value="newest">Sort: Newest First</option>
            <option value="oldest">Sort: Oldest First</option>
          </select>

          <button
            type="button"
            onClick={() => onRefresh?.()}
            className="p-2 bg-white border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 cursor-pointer"
            title="Refresh orders"
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {/* Bulk actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
        <span className="text-xs font-bold text-slate-500">
          {dbActiveCount} active order(s)
        </span>
        <button
          type="button"
          onClick={handleBulkClick}
          disabled={bulkBusy}
          className={`px-3 py-2 rounded-xl text-xs font-black disabled:opacity-50 cursor-pointer ${bulkConfirming ? 'bg-rose-500 hover:bg-rose-400 text-white' : 'bg-amber-400 hover:bg-amber-300 text-black'}`}
        >
          {bulkBusy ? 'Completing…' : bulkConfirming ? (dbActiveCount > 0 ? `Confirm complete ${dbActiveCount}?` : 'Confirm bulk complete?') : 'Bulk Complete'}
        </button>
      </div>

      {/* Business-Day & Historical Date Filter Bar */}
      {!restrictToToday && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-slate-400 mr-1">
              <Calendar size={12} /> Window:
            </span>
            {[
              { id: 'all', label: 'All Loaded' },
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: '7days', label: '7 Days' },
              { id: 'month', label: 'This Month' },
            ].map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectDatePreset(preset.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${datePreset === preset.id
                  ? 'bg-amber-400 text-black border-amber-400'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700"
            />
            <span className="text-slate-400 font-bold">–</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700"
            />
            <button
              type="button"
              onClick={applyCustomDateRange}
              disabled={rangeLoading}
              className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {rangeLoading ? 'Loading…' : 'Apply'}
            </button>
          </div>
        </div>
      )}

      {/* Cumulative Orders Totals Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="orders-cumulative-totals">
        <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">Cumulative Orders</span>
            <span className="text-lg font-black text-slate-900 font-mono">{cumulativeTotals.countedOrdersCount.toLocaleString()}</span>
          </div>
          <span className="text-[11px] font-bold px-2 py-1 rounded-lg bg-slate-100 text-slate-600">
            {cumulativeTotals.totalCount} shown
          </span>
        </div>
        <div className="bg-white border border-amber-200 rounded-2xl px-4 py-3">
          <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 block">Cumulative Total</span>
          <span className="text-lg font-black text-amber-700 font-mono">
            KES {Math.round(cumulativeTotals.cumulativeTotal).toLocaleString()}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">Paid / Settled</span>
          <span className="text-lg font-black text-slate-900 font-mono">
            KES {Math.round(cumulativeTotals.paidTotal).toLocaleString()}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
          <span className="text-[10px] font-black uppercase tracking-wider text-amber-600 block">Pending / Unpaid</span>
          <span className="text-lg font-black text-amber-700 font-mono">
            KES {Math.round(cumulativeTotals.pendingTotal).toLocaleString()}
          </span>
        </div>
      </div>

      {/* Empty State */}
      {pagedOrders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto">
            <Package size={22} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">No orders in {titles[statusFilter] || 'this view'}</p>
            <p className="text-xs text-slate-500 mt-1">
              Incoming digital menu, POS, and phone orders appear here automatically.
            </p>
          </div>
          {onCreateOrder && (
            <button
              type="button"
              onClick={onCreateOrder}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-bold transition-colors cursor-pointer"
            >
              + Create Order
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {pagedOrders.map((order) => {
            const bucket = classifyOrderBucket(order);
            const pill = statusPillMeta(bucket, order);
            const chLabel = normalizeChannelLabel(order);
            const lines = renderLines(order);
            const itemCount = lines.reduce((sum, l) => sum + (Number(l.quantity) || 1), 0) || lines.length;
            const busy = updatingId === order.id;

            return (
              <div
                key={order.id}
                className="bg-white border border-slate-200 hover:border-amber-300 rounded-2xl overflow-hidden shadow-xs transition-all flex flex-col md:flex-row"
              >
                {/* Main Order Content */}
                <div
                  onClick={() => setSelectedOrder(order)}
                  className="flex-1 p-3.5 sm:p-5 cursor-pointer space-y-3 min-w-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="text-sm font-black text-slate-900">
                        Order #{order.ticket_number || order.order_number || String(order.id).slice(0, 8)}
                      </span>
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${pill.cls}`}>
                        {pill.label}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-black tracking-wider border ${channelBadgeStyle(chLabel)}`}>
                        {chLabel}
                      </span>
                      {order.service_staff_name && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                          <UserCheck size={11} /> {order.service_staff_name}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          printOrderWithItems(order, printCashierSlips);
                        }}
                        className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 cursor-pointer"
                        title="Print Thermal Receipt"
                      >
                        <Printer size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          printOrderWithItems(order, printKitchenSlips);
                        }}
                        className="px-2 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[10px] font-bold cursor-pointer"
                        title="Print Kitchen KOT"
                      >
                        KOT
                      </button>
                      <span className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                        <Clock size={12} />
                        {relativeTimeLabel(order.created_at)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs pt-1">
                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 block">Customer</span>
                      <span className="font-bold text-slate-800 flex items-center gap-1 mt-0.5 truncate">
                        <User size={12} className="text-slate-400 shrink-0" />
                        {order.customer_name || 'Guest Customer'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 block">Items</span>
                      {lines.length === 0 && (order._fromPoj || order.source_poj_id) && Number(order.total_amount || 0) > 0 ? (
                        <span
                          className="font-bold text-amber-700 block mt-0.5"
                          title="Synced line items require Data Migration & Sync import"
                        >
                          Items Pending Sync
                        </span>
                      ) : lines.length === 0 && Number(order.total_amount || 0) > 0 ? (
                        <span
                          className="font-bold text-amber-700 block mt-0.5"
                          title="Order synced without individual line items"
                        >
                          Unitemized Order
                        </span>
                      ) : (
                        <div className="mt-0.5">
                          <span className="font-bold text-slate-800 block">
                            {itemCount} {itemCount === 1 ? 'Item' : 'Items'}
                          </span>
                          {lines.length > 0 && (
                            <span className="text-[11px] text-slate-500 block truncate max-w-[220px]">
                              {lines.slice(0, 3).map((l) => `${Number(l.quantity) || 1}x ${l.item_name || l.name || 'Item'}`).join(', ')}
                              {lines.length > 3 ? ` +${lines.length - 3} more` : ''}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 block">Fulfillment</span>
                      <span className="font-bold text-slate-800 flex items-center gap-1 mt-0.5">
                        {order.dining_option === 'Delivery' ? (
                          <Truck size={12} className="text-amber-600" />
                        ) : order.dining_option === 'Takeaway' || order.dining_option === 'Pickup' ? (
                          <Store size={12} className="text-sky-600" />
                        ) : (
                          <UtensilsCrossed size={12} className="text-amber-600" />
                        )}
                        {order.dining_option || 'Dine-in'}
                        {order.table_number ? ` · ${order.table_number}` : ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 block">Location</span>
                      <span className="font-semibold text-slate-700 flex items-center gap-1 mt-0.5 truncate">
                        <MapPin size={12} className="text-slate-400 shrink-0" />
                        {activeBranch?.name || restaurantName || 'Main Location'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 block">Total</span>
                      <span className="font-black text-amber-700 font-mono block mt-0.5">
                        KES {Number(order.total_amount || 0).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {Number(order.delivery_fee || 0) > 0 && (
                    <div className="flex items-center gap-2 text-[11px] text-slate-600 pt-1">
                      <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold">
                        Delivery: {order.delivery_provider || 'In-House Delivery'}
                      </span>
                      <span className="font-mono font-bold text-slate-800">
                        KES {Number(order.delivery_fee).toLocaleString()}
                      </span>
                    </div>
                  )}

                  {String(order.dining_option || '').toLowerCase() === 'delivery' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1.5" onClick={(e) => e.stopPropagation()}>
                      {order.courier_order_id ? (
                        <>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-black uppercase">
                            Courier: {order.courier_status || 'assigned'}
                          </span>
                          {order.rider_name && (
                            <span className="text-[11px] font-semibold text-slate-600">
                              {order.rider_name}{order.rider_phone ? ` · ${order.rider_phone}` : ''}
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={riderBusyId === order.id}
                            onClick={() => handleRefreshRider(order)}
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            title="Refresh courier status"
                          >
                            <RefreshCw size={11} /> Refresh
                          </button>
                          {order.tracking_url && (
                            <a href={order.tracking_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-700 hover:underline">
                              Track <ExternalLink size={11} />
                            </a>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={riderBusyId === order.id}
                          onClick={() => handleQuoteRider(order)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          title="Request one of our couriers for pickup"
                        >
                          <Bike size={13} /> {riderBusyId === order.id ? 'Pricing rider…' : 'Deliver Now — our courier'}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* ManiPos-style Full-Height Action Buttons */}
                {(bucket === 'new') && isMicrositeOrder(order) && (
                  <div className="flex md:flex-col border-t md:border-t-0 md:border-l border-slate-200 md:w-32 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => updateOrderStatus(order, 'Preparing')}
                      className="flex-1 py-3 px-4 bg-amber-400 hover:bg-amber-300 text-black text-xs font-black flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Check size={14} /> Accept
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => updateOrderStatus(order, 'Declined')}
                      className="flex-1 py-3 px-4 bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <X size={14} /> Decline
                    </button>
                  </div>
                )}

                {(bucket === 'processing' || (bucket === 'new' && !isMicrositeOrder(order))) && (
                  <div className="flex md:flex-col border-t md:border-t-0 md:border-l border-slate-200 md:w-32 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => updateOrderStatus(order, 'Ready')}
                      className="flex-1 py-3 px-4 bg-amber-400 hover:bg-amber-300 text-black text-xs font-black flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 size={14} /> Ready
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openVoidModal(order, 'Returned', 'Duplicate Order')}
                      className="flex-1 py-3 px-4 bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Ban size={14} /> Return
                    </button>
                  </div>
                )}

                {(bucket === 'ready') && (
                  <div className="flex md:flex-col border-t md:border-t-0 md:border-l border-slate-200 md:w-36 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => updateOrderStatus(order, 'Completed')}
                      className="flex-1 py-3 px-4 bg-amber-400 hover:bg-amber-300 text-black text-xs font-black flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 size={14} /> Complete
                    </button>
                    <button
                      type="button"
                      onClick={() => openVoidModal(order, 'Returned', 'Duplicate Order')}
                      className="flex-1 py-2.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Ban size={13} /> Return
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedOrder(order)}
                      className="flex-1 py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <ExternalLink size={13} /> Details
                    </button>
                  </div>
                )}

                {bucket === 'completed' && (
                  <div className="flex md:flex-col border-t md:border-t-0 md:border-l border-slate-200 md:w-36 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSelectedOrder(order);
                        openPaymentEditor(order, { settleMode: true });
                      }}
                      className={`flex-1 py-2.5 px-3 text-xs font-black flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer ${
                        String(order.payment_status || '').toLowerCase() === 'paid'
                          ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      }`}
                    >
                      <CreditCard size={13} />
                      {String(order.payment_status || '').toLowerCase() === 'paid' ? 'Channel / Pay' : 'Settle'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openVoidModal(order, 'Returned', 'Duplicate Order')}
                      className="flex-1 py-2.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-black flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Ban size={13} /> Return Order
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentEditOpen(false);
                        setSelectedOrder(order);
                      }}
                      className="flex-1 py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <ExternalLink size={13} /> Details
                    </button>
                  </div>
                )}

                {bucket === 'return_pending' && (
                  <div className="flex md:flex-col border-t md:border-t-0 md:border-l border-slate-200 md:w-40 shrink-0">
                    {canApproveReturns ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => approveReturnOrder(order)}
                          className="flex-1 py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 size={14} /> Approve Return
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => rejectReturnOrder(order)}
                          className="flex-1 py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <XCircle size={13} /> Reject
                        </button>
                      </>
                    ) : (
                      <div className="flex-1 py-3 px-3 bg-rose-50 text-rose-700 text-[11px] font-black flex items-center justify-center text-center">
                        Awaiting Admin / Manager Approval
                      </div>
                    )}
                  </div>
                )}

                {bucket === 'open' && onResumeOpenOrder && (
                  <div className="flex md:flex-col border-t md:border-t-0 md:border-l border-slate-200 md:w-36 shrink-0">
                    <button
                      type="button"
                      onClick={() => onResumeOpenOrder(order)}
                      className="flex-1 py-3 px-4 bg-amber-400 hover:bg-amber-300 text-black text-xs font-black flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      Settle Tab
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openVoidModal(order, 'Voided', 'Duplicate Order')}
                      className="flex-1 py-3 px-4 bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      Return / Void
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
          <span>
            Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredOrders.length)} of {filteredOrders.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-bold disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span className="px-2 font-bold">Page {page} / {totalPages}</span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-bold disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Slide-Over Order & Receipt Details Drawer */}
      {riderQuote && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Bike size={18} className="text-emerald-600" /> Courier quote
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Order #{riderQuote.order.ticket_number || ''} · {riderQuote.order.customer_name || 'Guest Customer'}
                </p>
              </div>
              <button type="button" onClick={() => setRiderQuote(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer" title="Close">
                <X size={16} />
              </button>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500 font-bold">Delivery fee</span>
                <span className="font-black text-slate-900">
                  {riderQuote.quote.currencyCode || 'KES'} {Number(riderQuote.quote.fee ?? 0).toLocaleString()}
                </span>
              </div>
              {riderQuote.quote.pickupEta && (
                <div className="flex justify-between">
                  <span className="text-slate-500 font-bold">Rider pickup ETA</span>
                  <span className="font-bold text-slate-800">{new Date(riderQuote.quote.pickupEta).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
              )}
              {riderQuote.quote.eta && (
                <div className="flex justify-between">
                  <span className="text-slate-500 font-bold">Estimated delivery</span>
                  <span className="font-bold text-slate-800">{new Date(riderQuote.quote.eta).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
              )}
              <p className="text-[11px] text-slate-400 pt-1">Quotes expire in 10 minutes. The rider will be dispatched to your outlet for pickup once confirmed.</p>
            </div>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setRiderQuote(null)} className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-black cursor-pointer hover:bg-slate-50">
                Cancel
              </button>
              <button
                type="button"
                disabled={riderBusyId === riderQuote.order.id}
                onClick={handleConfirmRider}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Bike size={14} /> {riderBusyId === riderQuote.order.id ? 'Dispatching…' : 'Confirm — dispatch rider'}
              </button>
            </div>
          </div>
        </div>
      )}

      <SlideOverDrawer
        open={Boolean(selectedOrder)}
        onClose={() => {
          setSelectedOrder(null);
          setPaymentEditOpen(false);
        }}
        title={selectedOrder ? `Order #${selectedOrder.ticket_number || selectedOrder.order_number || String(selectedOrder.id).slice(0, 8)}` : ''}
        subtitle={selectedOrder ? `${normalizeChannelLabel(selectedOrder)} · ${new Date(selectedOrder.created_at).toLocaleString('en-KE')}` : ''}
        footer={selectedOrder && (
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => printOrderWithItems(selectedOrder, printCashierSlips)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <Printer size={14} /> Print Receipt
              </button>
              <button
                type="button"
                onClick={() => printOrderWithItems(selectedOrder, printKitchenSlips)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-bold text-amber-900 cursor-pointer"
              >
                <Printer size={14} /> Print KOT
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(classifyOrderBucket(selectedOrder) === 'new') && isMicrositeOrder(selectedOrder) && (
                <>
                  <button
                    type="button"
                    disabled={updatingId === selectedOrder.id}
                    onClick={() => updateOrderStatus(selectedOrder, 'Declined')}
                    className="px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    Decline
                  </button>
                  <button
                    type="button"
                    disabled={updatingId === selectedOrder.id}
                    onClick={() => updateOrderStatus(selectedOrder, 'Preparing')}
                    className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    Accept Order
                  </button>
                </>
              )}
              {classifyOrderBucket(selectedOrder) === 'return_pending' && canApproveReturns && (
                <>
                  <button
                    type="button"
                    disabled={updatingId === selectedOrder.id}
                    onClick={() => approveReturnOrder(selectedOrder)}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    Approve Return
                  </button>
                  <button
                    type="button"
                    disabled={updatingId === selectedOrder.id}
                    onClick={() => rejectReturnOrder(selectedOrder)}
                    className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    Reject Return
                  </button>
                </>
              )}
              {canVoidOrder(selectedOrder) && (
                <button
                  type="button"
                  onClick={() => openVoidModal(selectedOrder, 'Returned', 'Duplicate Order')}
                  className="px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer"
                >
                  Return / Void Order
                </button>
              )}
              {!['completed', 'returned', 'voided', 'cancelled', 'declined'].includes(classifyOrderBucket(selectedOrder)) && (
                <button
                  type="button"
                  onClick={() => updateOrderStatus(selectedOrder, 'Completed', { payment_status: 'Paid' })}
                  className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-bold cursor-pointer"
                >
                  Mark Completed
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      >
        {selectedOrder && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
              <div>
                <span className="text-slate-400 font-bold uppercase text-[10px]">Status</span>
                <p className="font-bold text-slate-900 mt-0.5">{selectedOrder.status || 'Pending'}</p>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase text-[10px]">Payment</span>
                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                  <p className="font-bold text-slate-900">
                    {selectedOrder.payment_method || 'Cash'} ({selectedOrder.payment_status || 'Pending'})
                  </p>
                  <button
                    type="button"
                    data-testid="change-payment-mode-btn"
                    onClick={() => (paymentEditOpen ? setPaymentEditOpen(false) : openPaymentEditor(selectedOrder))}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-[10px] font-bold text-slate-700 cursor-pointer"
                  >
                    <CreditCard size={11} />
                    {paymentEditOpen ? 'Cancel' : 'Change'}
                  </button>
                </div>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase text-[10px]">Customer</span>
                <p className="font-bold text-slate-900 mt-0.5">{selectedOrder.customer_name || 'Guest Customer'}</p>
                {selectedOrder.customer_phone && (
                  <p className="text-slate-500 font-mono text-[11px]">{selectedOrder.customer_phone}</p>
                )}
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase text-[10px]">Clerk / Cashier</span>
                <p className="font-bold text-slate-900 mt-0.5">{selectedOrder.staff_name || selectedOrder.cashier_name || '—'}</p>
              </div>
              {selectedOrder.mpesa_receipt_number && (
                <div className="col-span-2">
                  <span className="text-slate-400 font-bold uppercase text-[10px]">M-Pesa Receipt</span>
                  <p className="font-mono font-bold text-amber-700 mt-0.5">{selectedOrder.mpesa_receipt_number}</p>
                </div>
              )}
              {canUploadReceipts && (
                <div className="col-span-2 flex items-center justify-between gap-2 pt-1 border-t border-slate-200">
                  <span className="text-slate-500 font-bold text-[11px]">Proof of Payment / Receipt</span>
                  <label className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer">
                    {receiptUploading ? 'Uploading...' : 'Upload Receipt'}
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      className="hidden"
                      disabled={receiptUploading}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleOrderReceiptUpload(selectedOrder, file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              )}
              {selectedOrder.notes && (
                <div className="col-span-2">
                  <span className="text-slate-400 font-bold uppercase text-[10px]">Order Notes</span>
                  <p className="text-slate-700 mt-0.5 whitespace-pre-wrap">{selectedOrder.notes}</p>
                </div>
              )}
            </div>

            {selectedServiceRequest && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-black text-amber-950 flex items-center gap-1.5">
                    <BellRing size={14} /> Guest called service team
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                    {selectedServiceRequest.table_number ? `Table ${selectedServiceRequest.table_number} · ` : ''}
                    {selectedServiceRequest.status}
                  </span>
                </div>
                <p className="text-amber-900/80 font-medium">
                  {serviceRequestReasonLabel(selectedServiceRequest.reason)}
                  {selectedServiceRequest.customer_name ? ` — ${selectedServiceRequest.customer_name}` : ''}
                  {selectedServiceRequest.acknowledged_by_name ? ` · Acknowledged by ${selectedServiceRequest.acknowledged_by_name}` : ''}
                </p>
                <div className="flex flex-wrap gap-2">
                  {selectedServiceRequest.status === 'pending' && (
                    <button
                      type="button"
                      disabled={serviceReqBusy}
                      onClick={() => handleSelectedServiceRequest('acknowledge')}
                      className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-[11px] font-black cursor-pointer disabled:opacity-50"
                    >
                      On my way
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={serviceReqBusy}
                    onClick={() => handleSelectedServiceRequest('resolve')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    Mark resolved
                  </button>
                </div>
              </div>
            )}

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="text-slate-400 font-bold uppercase text-[10px] block">Service Team</span>
                  <p className="font-black text-slate-900 mt-0.5">
                    {selectedOrder.service_staff_name
                      || (selectedOrder.staff_name && String(selectedOrder.staff_name).toLowerCase() !== 'self-service microsite' ? selectedOrder.staff_name : null)
                      || 'Unassigned'}
                  </p>
                  {selectedOrder.service_assigned_at && (
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Assigned {new Date(selectedOrder.service_assigned_at).toLocaleString('en-KE')}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {currentStaffId && String(selectedOrder.service_staff_id || '') !== String(currentStaffId) && (
                    <button
                      type="button"
                      disabled={handoverBusy}
                      onClick={() => handleHandoverOrder({ id: currentStaffId, name: staffName })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-800 cursor-pointer disabled:opacity-50"
                    >
                      <UserCheck size={13} /> Take Order
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setHandoverOpen((v) => !v);
                      setHandoverError('');
                      setHandoverMessage('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-bold text-amber-900 cursor-pointer"
                  >
                    <ArrowRightLeft size={13} /> {handoverOpen ? 'Cancel Handover' : 'Hand Over'}
                  </button>
                </div>
              </div>
              {handoverMessage && <p className="text-[11px] font-bold text-emerald-700">{handoverMessage}</p>}
              {handoverError && <p className="text-[11px] font-bold text-rose-600">{handoverError}</p>}
              {handoverOpen && (
                <div className="space-y-2 border-t border-slate-200 pt-3">
                  <p className="text-[11px] text-slate-600 font-medium">
                    Ending your shift? Hand this ongoing order to another service team member. Any open guest call moves with it.
                  </p>
                  <input
                    type="text"
                    value={handoverNote}
                    onChange={(e) => setHandoverNote(e.target.value)}
                    placeholder="Handover note (optional) — e.g. guests waiting for dessert"
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900"
                  />
                  {serviceTeam.filter((member) => String(member.id) !== String(selectedOrder.service_staff_id || '')).length === 0 ? (
                    <p className="text-[11px] text-slate-500">No other active service team members found.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-44 overflow-y-auto">
                      {serviceTeam
                        .filter((member) => String(member.id) !== String(selectedOrder.service_staff_id || ''))
                        .map((member) => (
                          <button
                            key={member.id}
                            type="button"
                            disabled={handoverBusy}
                            onClick={() => handleHandoverOrder(member)}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:border-amber-300 hover:bg-amber-50 text-left cursor-pointer disabled:opacity-50"
                          >
                            <span className="min-w-0">
                              <span className="block text-xs font-bold text-slate-900 truncate">{member.name}</span>
                              <span className="block text-[10px] font-semibold uppercase text-slate-400">{member.role}</span>
                            </span>
                            <ArrowRightLeft size={12} className="text-amber-600 shrink-0" />
                          </button>
                        ))}
                    </div>
                  )}
                  {handoverBusy && <p className="text-[11px] font-bold text-amber-700">Handing over…</p>}
                </div>
              )}
            </div>

            {paymentEditOpen && (
              <form
                onSubmit={savePaymentModeChange}
                data-testid="change-payment-mode-form"
                className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-black text-slate-900 flex items-center gap-1.5">
                    <CreditCard size={14} className="text-amber-700" />
                    Settle Order / Update Channel & Payment
                  </h4>
                  <span className="text-[10px] font-bold text-amber-800 uppercase">
                    Current: {selectedOrder.payment_method || 'Cash'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Sales Channel
                    </label>
                    <select
                      value={editSalesChannel}
                      onChange={(e) => setEditSalesChannel(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-900"
                    >
                      {Array.from(
                        new Set([
                          ...(editSalesChannel ? [editSalesChannel] : []),
                          ...CHANNEL_OPTIONS.filter((c) => c !== 'All Channels'),
                          'Web POS',
                        ])
                      ).map((ch) => (
                        <option key={ch} value={ch}>
                          {ch}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Payment Method
                    </label>
                    <select
                      value={editPaymentMethod}
                      onChange={(e) => setEditPaymentMethod(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-900"
                    >
                      {Array.from(
                        new Set(
                          selectedOrder.payment_method
                            ? [selectedOrder.payment_method, ...PAYMENT_MODE_OPTIONS]
                            : PAYMENT_MODE_OPTIONS
                        )
                      )
                        .filter((opt) => {
                          const isMicro = isMicrositeOrder(selectedOrder) || String(editSalesChannel || '').toLowerCase() === 'microsite';
                          return !(isMicro && String(opt).toLowerCase() === 'paid to app');
                        })
                        .map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Payment Status
                    </label>
                    <select
                      value={editPaymentStatus}
                      onChange={(e) => setEditPaymentStatus(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-900"
                    >
                      <option value="Paid">Paid</option>
                      <option value="Pending">Pending</option>
                      <option value="pending_verification">Pending Verification</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      M-Pesa / Card Reference (Optional)
                    </label>
                    <input
                      type="text"
                      value={editPaymentRef}
                      onChange={(e) => setEditPaymentRef(e.target.value)}
                      placeholder="e.g. UBI89A2X10"
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Reason (Optional)
                    </label>
                    <input
                      type="text"
                      value={editPaymentReason}
                      onChange={(e) => setEditPaymentReason(e.target.value)}
                      placeholder="e.g. Customer switched from Card to Cash"
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPaymentEditOpen(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={paymentSaving}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-black cursor-pointer disabled:opacity-50"
                  >
                    {paymentSaving ? 'Saving…' : 'Save Payment Mode'}
                  </button>
                </div>
              </form>
            )}

            <div>
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-2">Cart Items</h4>
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3">Qty</th>
                      <th className="py-2.5 px-3">Item</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {renderLines(selectedOrder).map((line, i) => (
                      <tr key={line.id || i}>
                        <td className="py-2.5 px-3 font-bold">{line.quantity || 1}x</td>
                        <td className="py-2.5 px-3">
                          <p className="font-bold text-slate-900">{line.item_name || line.name || 'Item'}</p>
                          {Array.isArray(line.modifiers) && line.modifiers.length > 0 && (
                            <p className="text-[11px] text-slate-500">{line.modifiers.join(', ')}</p>
                          )}
                          {line.instructions && (
                            <p className="text-[11px] text-amber-700 italic">{line.instructions}</p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold">
                          KES {((Number(line.price) || 0) * (Number(line.quantity) || 1)).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                    {renderLines(selectedOrder).length === 0 && (
                      <tr>
                        <td colSpan={3} className="py-4 px-3 text-center text-slate-500">
                          <AlertCircle size={14} className="inline mr-1 text-amber-600" />
                          {selectedOrder._fromPoj || selectedOrder.source_poj_id
                            ? 'Line items are not yet synced for this external order. Run Data Migration & Sync to import item details.'
                            : 'Line items not loaded for this order.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono">KES {Number(selectedOrder.subtotal ?? selectedOrder.total_amount ?? 0).toLocaleString()}</span>
              </div>
              {Number(selectedOrder.discount_amount || selectedOrder.discount || 0) > 0 && (
                <div className="flex justify-between text-amber-700">
                  <span>Discount</span>
                  <span className="font-mono">-KES {Number(selectedOrder.discount_amount || selectedOrder.discount).toLocaleString()}</span>
                </div>
              )}
              {Number(selectedOrder.delivery_fee || 0) > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Delivery Fee</span>
                  <span className="font-mono">KES {Number(selectedOrder.delivery_fee).toLocaleString()}</span>
                </div>
              )}
              {Array.isArray(selectedOrder.charges_breakdown) && selectedOrder.charges_breakdown.length > 0 ? (
                selectedOrder.charges_breakdown.map((chg, idx) => (
                  <div key={chg.id || idx} className="flex justify-between text-slate-600">
                    <span>{chg.title || chg.name}{chg.is_inclusive ? ' (Incl.)' : ''}</span>
                    <span className="font-mono">KES {Number(chg.amount || 0).toLocaleString()}</span>
                  </div>
                ))
              ) : (
                <>
                  {Number(selectedOrder.tax_amount || 0) > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Tax / VAT</span>
                      <span className="font-mono">KES {Number(selectedOrder.tax_amount).toLocaleString()}</span>
                    </div>
                  )}
                  {Number(selectedOrder.charges_amount || 0) > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Service & Additional Charges</span>
                      <span className="font-mono">KES {Number(selectedOrder.charges_amount).toLocaleString()}</span>
                    </div>
                  )}
                </>
              )}
              <div className="flex justify-between font-black text-sm text-slate-900 pt-2 border-t border-slate-200">
                <span>Grand Total</span>
                <span className="font-mono text-amber-700">KES {Number(selectedOrder.total_amount || 0).toLocaleString()}</span>
              </div>
              {selectedOrder.void_reason && (
                <div className="mt-2 pt-2 border-t border-rose-200 text-rose-700 font-bold text-[11px]">
                  Void Reason: {selectedOrder.void_reason}
                </div>
              )}
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* Return / Void Order Reason & Inventory Disposition Modal */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {voidActionMode === 'Voided' ? 'Void Order' : 'Return Order'} #{voidTarget.ticket_number || String(voidTarget.id).slice(0, 8)}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Return any duplicate, wrong, or completed order and choose how items affect stock.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setVoidActionMode('Returned')}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  voidActionMode !== 'Voided'
                    ? 'bg-orange-50 border-orange-500 text-orange-900'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                Return Order (Refund / Duplicate)
              </button>
              <button
                type="button"
                onClick={() => setVoidActionMode('Voided')}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  voidActionMode === 'Voided'
                    ? 'bg-rose-50 border-rose-500 text-rose-900'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                Void Order
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                {voidActionMode === 'Voided' ? 'Void Reason' : 'Return Reason'}
              </label>
              <select
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900"
              >
                <option value="Duplicate Order">Duplicate Order</option>
                <option value="Customer Cancelled">Customer Cancelled</option>
                <option value="Wrong Order Entered">Wrong Order Entered</option>
                <option value="Customer Dissatisfied">Customer Dissatisfied</option>
                <option value="Kitchen Out of Stock">Kitchen Out of Stock</option>
                <option value="Payment Failed / Reversed">Payment Failed / Reversed</option>
                <option value="Test / Training Order">Test / Training Order</option>
                <option value="Other">Other (Specify)</option>
              </select>
              {voidReason === 'Other' && (
                <input
                  type="text"
                  value={voidCustomReason}
                  onChange={(e) => setVoidCustomReason(e.target.value)}
                  placeholder="Enter exact return / void reason..."
                  className="mt-2 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              )}
            </div>

            {renderLines(voidTarget).length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase text-slate-500">Per-Item Stock Disposition</span>
                  <div className="flex items-center gap-2 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => {
                        const m = {};
                        renderLines(voidTarget).forEach((l, i) => { m[l.id || i] = 'return_to_stock'; });
                        setVoidLineDisposition(m);
                      }}
                      className="text-amber-700 hover:underline"
                    >
                      All Return to Stock
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => {
                        const m = {};
                        renderLines(voidTarget).forEach((l, i) => { m[l.id || i] = 'wastage'; });
                        setVoidLineDisposition(m);
                      }}
                      className="text-rose-700 hover:underline"
                    >
                      All Wastage
                    </button>
                  </div>
                </div>
                <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {renderLines(voidTarget).map((line, i) => {
                    const key = line.id || i;
                    const mode = voidLineDisposition[key] || 'return_to_stock';
                    return (
                      <div key={key} className="p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{line.quantity || 1}x {line.item_name || line.name || 'Item'}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setVoidLineDisposition((prev) => ({ ...prev, [key]: 'return_to_stock' }))}
                            className={`px-2.5 py-1 rounded-lg font-bold text-[11px] border ${mode === 'return_to_stock'
                              ? 'bg-amber-50 border-amber-400 text-slate-900'
                              : 'bg-white border-slate-200 text-slate-500'
                              }`}
                          >
                            Return to Stock
                          </button>
                          <button
                            type="button"
                            onClick={() => setVoidLineDisposition((prev) => ({ ...prev, [key]: 'wastage' }))}
                            className={`px-2.5 py-1 rounded-lg font-bold text-[11px] border ${mode === 'wastage'
                              ? 'bg-rose-50 border-rose-600 text-rose-800'
                              : 'bg-white border-slate-200 text-slate-500'
                              }`}
                          >
                            Mark as Wastage
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={voidSubmitting}
                onClick={confirmVoidOrder}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black disabled:opacity-50"
              >
                {voidSubmitting
                  ? (voidActionMode === 'Voided' ? 'Voiding...' : 'Submitting...')
                  : (voidActionMode === 'Voided'
                      ? 'Confirm Void Order'
                      : (canApproveReturns ? 'Confirm Return Order' : 'Submit Return for Approval'))}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
