import React, { useState, useEffect, useMemo } from 'react';
import {
  Truck, Plus, Upload, Search, CheckCircle2, AlertTriangle,
  ExternalLink, Trash2, Loader2, Receipt, X, ArrowDownLeft, ArrowUpRight,
} from 'lucide-react';
import { supabase, setTenantContext } from '../../lib/supabase';

const RIDER_PROVIDERS = [
  'Internal Rider',
  'Offline / Boda Rider',
  'Glovo On-Demand',
  'Uber Package',
  'Bolt Send',
  'Supplier Delivery',
  'Other',
];

const fmtKes = (val) => `KES ${Math.round(Number(val) || 0).toLocaleString()}`;

function isInboundRow(row) {
  const lt = String(row.logistics_type || '').toLowerCase();
  const ft = String(row.fee_type || '').toLowerCase();
  return lt.includes('inbound') || ft === 'bringing_goods' || Boolean(row.po_ref);
}

function isDeliveryOrder(order) {
  const mode = String(order.dining_mode || order.order_type || order.fulfillment_type || '').toLowerCase();
  const ch = String(order.sales_channel || order.order_channel || '').toLowerCase();
  return (
    mode.includes('delivery') ||
    Number(order.delivery_fee || 0) > 0 ||
    ch.includes('whatsapp') ||
    ch.includes('microsite') ||
    ch.includes('web') ||
    ch.includes('glovo') ||
    ch.includes('uber')
  );
}

export function DeliveryFeeTrackerView({
  restaurantId,
  orders = [],
  startDate,
  endDate,
}) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterTab, setFilterTab] = useState('all'); // 'all' | 'outbound' | 'inbound' | 'variance'
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [orderSearch, setOrderSearch] = useState('');

  const [form, setForm] = useState({
    logistics_type: 'Outbound Orders', // 'Outbound Orders' | 'Inbound Supplies'
    fee_date: new Date().toISOString().slice(0, 10),
    pos_order_id: '',
    order_ref: '',
    po_ref: '',
    supplier_name: '',
    provider: 'Internal Rider',
    rider_name: '',
    customer_charged: '0',
    cost_amount: '',
    payment_status: 'Paid',
    receipt_url: '',
    notes: '',
  });

  const loadDeliveryFees = async () => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      setTenantContext(restaurantId);
      const { data, error } = await supabase
        .from('delivery_fees')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      setRows(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed to load delivery_fees:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDeliveryFees();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId]);

  // Delivery orders available to match
  const deliveryOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return (orders || [])
      .filter((o) => !['cancelled', 'voided', 'declined'].includes(String(o.status || '').toLowerCase()))
      .filter((o) => isDeliveryOrder(o) || q.length > 0)
      .filter((o) => {
        if (!q) return true;
        const hay = `${o.order_number || ''} ${o.customer_name || ''} ${o.customer_phone || ''} ${o.sales_channel || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 60);
  }, [orders, orderSearch]);

  const handleSelectOrder = (orderId) => {
    const found = (orders || []).find((o) => String(o.id) === String(orderId));
    if (!found) {
      setForm((p) => ({ ...p, pos_order_id: '', order_ref: '', customer_charged: '0' }));
      return;
    }
    const ref = found.order_number ? `#${found.order_number}` : String(found.id).slice(0, 8);
    const custName = found.customer_name ? ` · ${found.customer_name}` : '';
    setForm((p) => ({
      ...p,
      pos_order_id: found.id,
      order_ref: `${ref}${custName}`,
      customer_charged: String(Number(found.delivery_fee || 0)),
      fee_date: found.created_at ? String(found.created_at).slice(0, 10) : p.fee_date,
    }));
  };

  const handleReceiptUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingReceipt(true);
    try {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
      const filePath = `delivery-receipts/${restaurantId}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('receipts')
        .upload(filePath, file, { upsert: true });
      if (!upErr) {
        const { data: pub } = supabase.storage.from('receipts').getPublicUrl(filePath);
        setForm((p) => ({ ...p, receipt_url: pub?.publicUrl || '' }));
      } else {
        // Fallback: store a compressed data URL if storage bucket isn't configured
        const reader = new FileReader();
        reader.onload = () => {
          setForm((p) => ({ ...p, receipt_url: String(reader.result || '') }));
        };
        reader.readAsDataURL(file);
      }
    } catch (err) {
      console.error('Receipt upload error:', err);
      alert('Could not upload receipt image: ' + (err.message || err));
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const costAmt = Number(form.cost_amount) || 0;
    if (costAmt <= 0) {
      alert('Enter the actual delivery fee paid (KES).');
      return;
    }
    const isOutbound = form.logistics_type === 'Outbound Orders';
    const custCharged = isOutbound ? (Number(form.customer_charged) || 0) : 0;
    const variance = isOutbound ? custCharged - costAmt : -costAmt;
    const providerLabel = form.rider_name.trim()
      ? `${form.provider} (${form.rider_name.trim()})`
      : form.provider;

    setSaving(true);
    try {
      setTenantContext(restaurantId);
      const payload = {
        restaurant_id: restaurantId,
        fee_date: form.fee_date,
        date: form.fee_date,
        logistics_type: form.logistics_type,
        fee_type: isOutbound ? 'delivering_orders' : 'bringing_goods',
        provider: providerLabel,
        supplier_or_partner: providerLabel,
        cost_amount: costAmt,
        amount: costAmt,
        customer_charged: custCharged,
        variance_amount: variance,
        pos_order_id: isOutbound && form.pos_order_id ? form.pos_order_id : null,
        order_ref: isOutbound ? (form.order_ref || null) : null,
        po_ref: !isOutbound ? (form.po_ref || null) : null,
        supplier_name: !isOutbound ? (form.supplier_name || null) : null,
        payment_status: form.payment_status,
        receipt_url: form.receipt_url || null,
        notes: form.notes.trim() || null,
      };

      // Graceful insert in case optional columns aren't migrated yet
      const optionalCols = ['receipt_url', 'pos_order_id', 'variance_amount', 'fee_date', 'logistics_type', 'provider', 'cost_amount', 'customer_charged', 'order_ref', 'po_ref', 'supplier_name'];
      let working = { ...payload };
      let insertErr = null;
      for (let i = 0; i <= optionalCols.length; i += 1) {
        const res = await supabase.from('delivery_fees').insert([working]);
        insertErr = res.error;
        if (!insertErr) break;
        const msg = String(insertErr.message || '').toLowerCase();
        const missing = optionalCols.find((c) => c in working && msg.includes(c));
        if (!missing) break;
        const next = { ...working };
        delete next[missing];
        working = next;
      }
      if (insertErr) throw insertErr;

      setShowForm(false);
      setForm({
        logistics_type: 'Outbound Orders',
        fee_date: new Date().toISOString().slice(0, 10),
        pos_order_id: '',
        order_ref: '',
        po_ref: '',
        supplier_name: '',
        provider: 'Internal Rider',
        rider_name: '',
        customer_charged: '0',
        cost_amount: '',
        payment_status: 'Paid',
        receipt_url: '',
        notes: '',
      });
      await loadDeliveryFees();
    } catch (err) {
      alert('Failed to save delivery fee: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (row) => {
    if (!window.confirm('Delete this delivery fee entry?')) return;
    setTenantContext(restaurantId);
    const { error } = await supabase
      .from('delivery_fees')
      .delete()
      .eq('id', row.id)
      .eq('restaurant_id', restaurantId);
    if (!error) setRows((prev) => prev.filter((r) => r.id !== row.id));
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      const rowDate = String(r.fee_date || r.date || r.created_at || '').slice(0, 10);
      if (startDate && rowDate && rowDate < startDate) return false;
      if (endDate && rowDate && rowDate > endDate) return false;

      const inbound = isInboundRow(r);
      if (filterTab === 'outbound' && inbound) return false;
      if (filterTab === 'inbound' && !inbound) return false;
      if (filterTab === 'variance') {
        if (inbound) return false;
        const cost = Number(r.cost_amount ?? r.amount ?? 0);
        const charged = Number(r.customer_charged ?? 0);
        if (charged - cost === 0) return false;
      }

      if (q) {
        const hay = `${r.order_ref || ''} ${r.po_ref || ''} ${r.provider || r.supplier_or_partner || ''} ${r.supplier_name || ''} ${r.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, startDate, endDate, filterTab, search]);

  const metrics = useMemo(() => {
    let inboundTotal = 0;
    let inboundCount = 0;
    let outboundCost = 0;
    let outboundCount = 0;
    let customerCollected = 0;

    filteredRows.forEach((r) => {
      const cost = Number(r.cost_amount ?? r.amount ?? 0);
      if (isInboundRow(r)) {
        inboundTotal += cost;
        inboundCount += 1;
      } else {
        outboundCost += cost;
        outboundCount += 1;
        customerCollected += Number(r.customer_charged ?? 0);
      }
    });

    return {
      totalExpense: inboundTotal + outboundCost,
      inboundTotal,
      inboundCount,
      outboundCost,
      outboundCount,
      customerCollected,
      netVariance: customerCollected - outboundCost,
    };
  }, [filteredRows]);

  const livePreviewVariance = (Number(form.customer_charged) || 0) - (Number(form.cost_amount) || 0);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <Truck size={20} className="text-amber-600" />
            Delivery Fee Expense Tracker &amp; Reconciliation
          </h2>
          <p className="text-xs text-slate-500">
            Track inbound PO/supply delivery costs, upload physical rider receipts for food deliveries, and reconcile customer delivery fees vs actual rider payouts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-black shadow-sm"
        >
          <Plus size={15} />
          Log Rider Receipt / Delivery Fee
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Delivery Expenses</p>
          <p className="text-xl font-black text-slate-900 mt-1">{fmtKes(metrics.totalExpense)}</p>
          <p className="text-[11px] text-slate-500 mt-1">{metrics.inboundCount + metrics.outboundCount} total entries</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
            <ArrowDownLeft size={13} className="text-blue-600" /> Inbound / PO Delivery
          </p>
          <p className="text-xl font-black text-blue-700 mt-1">{fmtKes(metrics.inboundTotal)}</p>
          <p className="text-[11px] text-slate-500 mt-1">{metrics.inboundCount} supplier / PO deliveries</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
            <ArrowUpRight size={13} className="text-amber-600" /> Outbound Rider Payouts
          </p>
          <p className="text-xl font-black text-slate-900 mt-1">{fmtKes(metrics.outboundCost)}</p>
          <p className="text-[11px] text-slate-500 mt-1">
            {metrics.outboundCount} order deliveries · Customer paid {fmtKes(metrics.customerCollected)}
          </p>
        </div>
        <div className={`border rounded-2xl p-4 ${metrics.netVariance >= 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'}`}>
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
            Reconciliation Difference
          </p>
          <p className={`text-xl font-black mt-1 ${metrics.netVariance >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {metrics.netVariance >= 0 ? '+' : '-'}{fmtKes(Math.abs(metrics.netVariance))}
          </p>
          <p className="text-[11px] text-slate-600 mt-1">
            {metrics.netVariance >= 0 ? 'Net surplus (Customer paid ≥ Rider cost)' : 'Net delivery subsidy (Rider cost > Customer paid)'}
          </p>
        </div>
      </div>

      {/* Log Delivery Fee / Rider Receipt Form */}
      {showForm && (
        <form onSubmit={handleSave} className="bg-white border-2 border-amber-300 rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Receipt size={16} className="text-amber-600" />
              Record Delivery Fee &amp; Upload Physical Receipt
            </h3>
            <button type="button" onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-700">
              <X size={18} />
            </button>
          </div>

          {/* Type switcher */}
          <div className="flex gap-2">
            {['Outbound Orders', 'Inbound Supplies'].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setForm((p) => ({ ...p, logistics_type: t }))}
                className={`px-3.5 py-2 rounded-xl text-xs font-black border transition ${
                  form.logistics_type === t
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {t === 'Outbound Orders' ? 'Outbound Order Delivery (Reconcile POS Order)' : 'Inbound Supplies / PO Delivery'}
              </button>
            ))}
          </div>

          {form.logistics_type === 'Outbound Orders' ? (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-black text-slate-700">
                  Match POS Delivery Order
                </label>
                <input
                  type="text"
                  placeholder="Search order #, customer, phone..."
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  className="text-xs border border-slate-200 rounded-lg px-2.5 py-1 bg-white w-60"
                />
              </div>
              <select
                value={form.pos_order_id}
                onChange={(e) => handleSelectOrder(e.target.value)}
                className="w-full text-xs font-semibold border border-slate-200 rounded-xl px-3 py-2.5 bg-white"
              >
                <option value="">-- Select POS Delivery Order to Reconcile --</option>
                {deliveryOrders.map((o) => {
                  const ref = o.order_number ? `#${o.order_number}` : String(o.id).slice(0, 8);
                  const dStr = o.created_at ? String(o.created_at).slice(0, 10) : '';
                  return (
                    <option key={o.id} value={o.id}>
                      {ref} · {o.customer_name || 'Walk-in/Guest'} · {o.sales_channel || 'POS'} · Customer Paid Delivery: {fmtKes(o.delivery_fee || 0)} · {dStr}
                    </option>
                  );
                })}
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">PO Reference</label>
                <input
                  type="text"
                  placeholder="e.g. PO-2026-0014"
                  value={form.po_ref}
                  onChange={(e) => setForm((p) => ({ ...p, po_ref: e.target.value }))}
                  className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Supplier Name</label>
                <input
                  type="text"
                  placeholder="e.g. Wakulima Market"
                  value={form.supplier_name}
                  onChange={(e) => setForm((p) => ({ ...p, supplier_name: e.target.value }))}
                  className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Date</label>
              <input
                type="date"
                required
                value={form.fee_date}
                onChange={(e) => setForm((p) => ({ ...p, fee_date: e.target.value }))}
                className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Rider / Delivery Partner</label>
              <select
                value={form.provider}
                onChange={(e) => setForm((p) => ({ ...p, provider: e.target.value }))}
                className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white"
              >
                {RIDER_PROVIDERS.map((rp) => <option key={rp} value={rp}>{rp}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Rider Name (Optional)</label>
              <input
                type="text"
                placeholder="e.g. Brian / Kevin"
                value={form.rider_name}
                onChange={(e) => setForm((p) => ({ ...p, rider_name: e.target.value }))}
                className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Actual Amount Paid to Rider (KES) *</label>
              <input
                type="number"
                min="0"
                step="1"
                required
                placeholder="e.g. 350"
                value={form.cost_amount}
                onChange={(e) => setForm((p) => ({ ...p, cost_amount: e.target.value }))}
                className="w-full text-xs font-bold border border-slate-200 rounded-xl px-3 py-2"
              />
            </div>
          </div>

          {form.logistics_type === 'Outbound Orders' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Customer Paid for Delivery (KES)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.customer_charged}
                  onChange={(e) => setForm((p) => ({ ...p, customer_charged: e.target.value }))}
                  className="w-full text-xs font-bold border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
              <div className={`rounded-xl px-4 py-2.5 border text-xs font-bold flex items-center justify-between ${
                livePreviewVariance >= 0 ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}>
                <span>Reconciliation Difference:</span>
                <span className="text-sm font-black">
                  {livePreviewVariance >= 0 ? '+' : '-'}{fmtKes(Math.abs(livePreviewVariance))}
                  {livePreviewVariance === 0 ? ' (Exact)' : livePreviewVariance > 0 ? ' (Surplus)' : ' (Subsidy)'}
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Physical Rider Receipt Photo</label>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold cursor-pointer">
                  {uploadingReceipt ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  {uploadingReceipt ? 'Uploading…' : form.receipt_url ? 'Change Receipt Photo' : 'Upload Receipt Photo'}
                  <input type="file" accept="image/*,.pdf" onChange={handleReceiptUpload} className="hidden" />
                </label>
                {form.receipt_url && (
                  <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 size={13} /> Attached
                  </span>
                )}
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Notes</label>
              <input
                type="text"
                placeholder="Receipt #, route, or remarks..."
                value={form.notes}
                onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingReceipt}
              className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save Delivery Fee'}
            </button>
          </div>
        </form>
      )}

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all', label: 'All Entries' },
            { id: 'outbound', label: 'Outbound Orders (Reconciliation)' },
            { id: 'inbound', label: 'Inbound Supplies / POs' },
            { id: 'variance', label: 'Discrepancies Only' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilterTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                filterTab === t.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search order, PO, rider..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl bg-white w-56"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <Loader2 size={16} className="animate-spin" /> Loading delivery fees…
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">
            No delivery fee records found for this filter.
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50 text-[10px] font-black uppercase tracking-wider text-slate-500">
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Type</th>
                <th className="py-3 px-3">Order / PO Ref</th>
                <th className="py-3 px-3">Rider / Partner</th>
                <th className="py-3 px-3 text-right">Customer Paid</th>
                <th className="py-3 px-3 text-right">Rider Paid</th>
                <th className="py-3 px-3 text-right">Difference</th>
                <th className="py-3 px-3 text-center">Receipt</th>
                <th className="py-3 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.map((r) => {
                const inbound = isInboundRow(r);
                const cost = Number(r.cost_amount ?? r.amount ?? 0);
                const charged = inbound ? 0 : Number(r.customer_charged ?? 0);
                const diff = inbound ? null : charged - cost;
                const dStr = String(r.fee_date || r.date || r.created_at || '').slice(0, 10);
                return (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{dStr}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black ${
                        inbound ? 'bg-blue-50 text-blue-700' : 'bg-amber-50 text-amber-800'
                      }`}>
                        {inbound ? 'Inbound / PO' : 'Outbound Order'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-800">
                      {inbound ? (r.po_ref || r.supplier_name || '—') : (r.order_ref || 'Unmatched')}
                      {r.notes && <p className="text-[10px] font-normal text-slate-400 truncate max-w-[200px]">{r.notes}</p>}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">{r.provider || r.supplier_or_partner || '—'}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                      {inbound ? '—' : fmtKes(charged)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                      {fmtKes(cost)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {inbound ? (
                        <span className="text-[10px] text-slate-400">Expense</span>
                      ) : diff === 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                          KES 0 Exact
                        </span>
                      ) : diff > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black">
                          +{fmtKes(diff)}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 text-[10px] font-black">
                          <AlertTriangle size={10} /> -{fmtKes(Math.abs(diff))}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {r.receipt_url ? (
                        <a
                          href={r.receipt_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-bold"
                        >
                          View <ExternalLink size={11} />
                        </a>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(r)}
                        className="p-1 text-slate-400 hover:text-rose-600"
                        title="Delete"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
