import React, { useEffect, useMemo, useState } from 'react';
import {
  Receipt,
  Thermometer,
  Trash2,
  ClipboardList,
  Plus,
  Loader2,
  LogOut,
  Check,
  QrCode,
  TrendingUp,
  Upload,
  ExternalLink,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { QRCodeGeneratorView } from '../QRCodeGeneratorView';
import { notifyTenantAdmin } from '../../lib/adminNotifications';

const EXPENSE_CATEGORIES = [
  'Food & Ingredients',
  'Packaging & Supplies',
  'Utilities (Power & Water)',
  'Rent & Facility',
  'Staff Welfare - Lunch',
  'Staff Welfare - Transport',
  'Marketing & Promotions',
  'Maintenance & Repairs',
  'Courier & Delivery',
  'Other OPEX',
];

export function PojOperationsView({
  mode = 'accountant', // 'accountant' | 'expenses' | 'receiving' | 'waste' | 'store-ops' | 'qr-vault'
  restaurantId,
  restaurantName = 'ManiPOS Store',
  tenantSlug = '',
  orders = [],
  staffUser = {},
  canUploadReceipts = true,
  standalone = false,
  onSignOut,
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [uploadingWasteProof, setUploadingWasteProof] = useState(false);
  const [notice, setNotice] = useState('');

  const [expenses, setExpenses] = useState([]);
  const [tempLogs, setTempLogs] = useState([]);
  const [requisitions, setRequisitions] = useState([]);
  const [wasteMovements, setWasteMovements] = useState([]);
  const [inventoryItems, setInventoryItems] = useState([]);
  const [fpaBudgets, setFpaBudgets] = useState([]);

  const [expForm, setExpForm] = useState({
    po_id: '',
    po_number: '',
    category: EXPENSE_CATEGORIES[0],
    description: '',
    amount: '',
    payment_method: 'M-Pesa',
    vendor_name: '',
    expense_date: new Date().toISOString().slice(0, 10),
    receipt_url: '',
  });
  const [openPurchaseOrders, setOpenPurchaseOrders] = useState([]);
  // Receipt can be saved standalone (without PO) and linked later once the PO exists.
  const [expPoMode, setExpPoMode] = useState('with_po');
  const handleExpPoModeChange = (mode) => {
    setExpPoMode(mode);
    if (mode === 'without_po') {
      setExpForm((p) => ({ ...p, po_id: '', po_number: '' }));
    }
  };
  const [tempForm, setTempForm] = useState({ equipment_name: 'Walk-in Chiller', temp_celsius: '3.5', notes: '' });
  const [reqForm, setReqForm] = useState({ department: 'Kitchen', item_name: '', quantity: 1, unit: 'kg', notes: '' });
  const actorName = staffUser?.name || 'Staff';
  const actorEmail = staffUser?.email || '';
  const [wasteForm, setWasteForm] = useState({
    item_name: '',
    chef_name: staffUser?.name || '',
    waste_date: new Date().toISOString().slice(0, 10),
    quantity: 1,
    unit: 'kg',
    reason: 'Spoilage / Expiry',
    custom_reason: '',
    estimated_cost: '',
    proof_url: '',
  });
  const [budgetMonth, setBudgetMonth] = useState(() => new Date().toISOString().slice(0, 7));

  const loadData = async () => {
    if (!restaurantId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [expRes, tempRes, reqRes, movRes, budRes, invRes, poRes] = await Promise.all([
        supabase.from('expenses').select('*').eq('restaurant_id', restaurantId).order('expense_date', { ascending: false }),
        supabase.from('temperature_logs').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(50),
        supabase.from('stock_requisitions').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(50),
        supabase.from('stock_movements').select('*, inventory_items(name, unit)').eq('restaurant_id', restaurantId).in('movement_type', ['wastage', 'waste', 'spoilage']).order('created_at', { ascending: false }).limit(50),
        supabase.from('fpa_department_budgets').select('*').eq('restaurant_id', restaurantId).eq('month_key', budgetMonth),
        supabase.from('inventory_items').select('id, name, unit, cost_price, quantity').eq('restaurant_id', restaurantId).order('name'),
        supabase.from('purchase_orders').select('id, po_number, supplier_name, total_cost, status, created_at').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(100),
      ]);
      setExpenses(expRes.data || []);
      setTempLogs(tempRes.data || []);
      setRequisitions(reqRes.data || []);
      setWasteMovements(movRes.data || []);
      setFpaBudgets(budRes.data || []);
      setInventoryItems(invRes.data || []);
      const openPos = (poRes.data || []).filter(
        (po) => !['cancelled', 'closed', 'voided'].includes(String(po.status || '').toLowerCase())
      );
      setOpenPurchaseOrders(openPos);
      if (openPos.length === 0) setExpPoMode('without_po');
    } catch (_) {
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [restaurantId, budgetMonth]);

  const grossSales = useMemo(
    () =>
      orders
        .filter((o) => !['cancelled', 'declined', 'voided', 'failed'].includes(String(o.status || '').toLowerCase()))
        .reduce((acc, o) => acc + Number(o.total_amount || 0), 0),
    [orders]
  );

  const totalExpenses = useMemo(
    () => expenses.reduce((acc, e) => acc + Number(e.amount || 0), 0),
    [expenses]
  );

  const handleExpenseReceiptUpload = async (file) => {
    if (!file || !restaurantId) return;
    setUploadingReceipt(true);
    setNotice('');
    try {
      const ext = (file.name.split('.').pop() || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase();
      const path = `expense-receipts/${restaurantId}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from('menu_images').upload(path, file, { upsert: true });
      if (upErr) throw upErr;
      const { data } = supabase.storage.from('menu_images').getPublicUrl(path);
      if (data?.publicUrl) {
        setExpForm((p) => ({ ...p, receipt_url: data.publicUrl }));
        setNotice('Receipt uploaded.');
      }
    } catch (err) {
      setNotice('Receipt upload failed: ' + (err.message || err));
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleWasteProofUpload = async (file) => {
    if (!file || !restaurantId) return;
    setUploadingWasteProof(true);
    setNotice('');
    try {
      const ext = (file.name.split('.').pop() || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase();
      const path = `waste-proofs/${restaurantId}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from('menu_images').upload(path, file, { upsert: true });
      if (upErr) throw upErr;
      const { data } = supabase.storage.from('menu_images').getPublicUrl(path);
      if (data?.publicUrl) {
        setWasteForm((p) => ({ ...p, proof_url: data.publicUrl }));
        setNotice('Wastage photo uploaded.');
      }
    } catch (err) {
      setNotice('Photo upload failed: ' + (err.message || err));
    } finally {
      setUploadingWasteProof(false);
    }
  };

  const handleSaveWaste = async (e) => {
    e.preventDefault();
    if (!restaurantId) return;
    const itemName = String(wasteForm.item_name || '').trim();
    if (!itemName) return;
    setSaving(true);
    setNotice('');
    try {
      const qty = Math.abs(Number(wasteForm.quantity || 1));
      const unit = String(wasteForm.unit || 'piece').trim() || 'piece';
      const estCost = Number(wasteForm.estimated_cost || 0);
      const chefName = String(wasteForm.chef_name || '').trim() || actorName;
      const finalReason =
        wasteForm.reason === 'Other'
          ? (String(wasteForm.custom_reason || '').trim() || 'Other')
          : wasteForm.reason;

      // Resolve or create inventory_item_id because stock_movements.inventory_item_id is NOT NULL
      let matchedItem = inventoryItems.find(
        (it) => String(it.name || '').trim().toLowerCase() === itemName.toLowerCase()
      );
      if (!matchedItem) {
        const { data: createdItem, error: invErr } = await supabase
          .from('inventory_items')
          .insert([{
            restaurant_id: restaurantId,
            name: itemName,
            unit,
            cost_price: qty > 0 ? estCost / qty : estCost,
            category: 'Kitchen / Prep',
            quantity: 0,
            reorder_threshold: 0,
            is_active: true,
          }])
          .select('id, name, unit, cost_price, quantity')
          .single();
        if (invErr) throw invErr;
        matchedItem = createdItem;
      }

      const noteParts = [
        `${itemName} (${qty} ${unit})`,
        estCost > 0 ? `Cost: KES ${estCost.toLocaleString()}` : null,
        `Chef: ${chefName}`,
        wasteForm.proof_url ? `Photo: ${wasteForm.proof_url}` : null,
      ].filter(Boolean);

      const wasteCreatedAt = wasteForm.waste_date
        ? new Date(`${wasteForm.waste_date}T12:00:00+03:00`).toISOString()
        : new Date().toISOString();

      let payload = {
        restaurant_id: restaurantId,
        inventory_item_id: matchedItem.id,
        movement_type: 'wastage',
        quantity: -qty,
        staff_name: chefName,
        reason: finalReason,
        unit_cost: qty > 0 ? estCost / qty : estCost,
        notes: noteParts.join(' | '),
        created_at: wasteCreatedAt,
      };
      const optionalCols = ['reason', 'unit_cost', 'staff_name', 'notes'];
      let res = null;
      for (let i = 0; i <= optionalCols.length; i += 1) {
        res = await supabase.from('stock_movements').insert([payload]);
        if (!res.error) break;
        const msg = String(res.error.message || '').toLowerCase();
        const missing = optionalCols.find((c) => c in payload && msg.includes(c));
        if (!missing) break;
        const next = { ...payload };
        delete next[missing];
        payload = next;
      }
      if (res?.error) throw res.error;

      await notifyTenantAdmin({
        restaurantId,
        eventType: 'waste_log',
        title: 'Waste log recorded',
        actorName: chefName || actorName,
        actorEmail,
        details: [
          { label: 'Item', value: itemName },
          { label: 'Quantity', value: `${qty} ${unit}` },
          { label: 'Reason', value: finalReason },
          ...(estCost > 0 ? [{ label: 'Estimated cost', value: `KES ${estCost.toLocaleString()}` }] : []),
          { label: 'Waste date', value: wasteForm.waste_date || new Date().toISOString().slice(0, 10) },
          ...(wasteForm.proof_url ? [{ label: 'Photo proof', value: 'Uploaded' }] : []),
        ],
      });

      setWasteForm({
        item_name: '',
        chef_name: actorName,
        waste_date: new Date().toISOString().slice(0, 10),
        quantity: 1,
        unit: 'kg',
        reason: 'Spoilage / Expiry',
        custom_reason: '',
        estimated_cost: '',
        proof_url: '',
      });
      setNotice('Kitchen waste entry logged.');
      await loadData();
    } catch (err) {
      setNotice(err.message || 'Could not log kitchen waste.');
    } finally {
      setSaving(false);
    }
  };

  const insertAndReload = async (table, payload, resetCb, msg) => {
    if (!restaurantId) return;
    setSaving(true);
    setNotice('');
    try {
      let cleanPayload = { restaurant_id: restaurantId, ...payload };
      let { error } = await supabase.from(table).insert([cleanPayload]);
      const optionalCols = ['receipt_url', 'po_id', 'po_number'];
      for (let attempt = 0; error && attempt < optionalCols.length; attempt += 1) {
        const errMsg = String(error.message || '').toLowerCase();
        const missing = optionalCols.find((col) => col in cleanPayload && errMsg.includes(col));
        if (!missing) break;
        const next = { ...cleanPayload };
        if (missing === 'receipt_url' && next.receipt_url && next.description) {
          next.description = `${next.description} [Receipt: ${next.receipt_url}]`;
        }
        delete next[missing];
        cleanPayload = next;
        ({ error } = await supabase.from(table).insert([cleanPayload]));
      }
      if (error) throw error;

      if (table === 'temperature_logs') {
        await notifyTenantAdmin({
          restaurantId,
          eventType: 'temperature_log',
          title: 'Temperature log recorded',
          actorName,
          actorEmail,
          details: [
            { label: 'Equipment / unit', value: cleanPayload.equipment_name || '—' },
            { label: 'Temperature', value: `${cleanPayload.temp_celsius ?? '—'}°C` },
            { label: 'Status', value: cleanPayload.status || '—' },
            ...(cleanPayload.notes ? [{ label: 'Notes', value: cleanPayload.notes }] : []),
          ],
        });
      } else if (table === 'stock_requisitions') {
        await notifyTenantAdmin({
          restaurantId,
          eventType: 'stock_requisition',
          title: 'Stock requisition submitted',
          actorName,
          actorEmail,
          details: [
            { label: 'Department', value: cleanPayload.department || '—' },
            { label: 'Item', value: cleanPayload.item_name || '—' },
            { label: 'Quantity', value: `${cleanPayload.quantity ?? 1} ${cleanPayload.unit || ''}`.trim() },
            ...(cleanPayload.notes ? [{ label: 'Notes', value: cleanPayload.notes }] : []),
          ],
        });
      } else if (table === 'expenses') {
        await notifyTenantAdmin({
          restaurantId,
          eventType: 'expense_log',
          title: 'Expense logged',
          actorName,
          actorEmail,
          details: [
            { label: 'Category', value: cleanPayload.category || '—' },
            { label: 'Description', value: cleanPayload.description || '—' },
            { label: 'Amount', value: `KES ${Number(cleanPayload.amount || 0).toLocaleString()}` },
            { label: 'Payment method', value: cleanPayload.payment_method || '—' },
            ...(cleanPayload.vendor_name ? [{ label: 'Vendor', value: cleanPayload.vendor_name }] : []),
            ...(cleanPayload.expense_date ? [{ label: 'Expense date', value: cleanPayload.expense_date }] : []),
            ...(cleanPayload.po_number ? [{ label: 'Purchase order', value: cleanPayload.po_number }] : []),
          ],
        });
      }

      resetCb?.();
      setNotice(msg);
      await loadData();
    } catch (err) {
      setNotice(err.message || `Apply SQL migration 20261117 to enable ${table}.`);
    } finally {
      setSaving(false);
    }
  };

  const approveRequisition = async (id, nextStatus) => {
    await supabase
      .from('stock_requisitions')
      .update({ status: nextStatus, approved_by: actorName })
      .eq('id', id)
      .eq('restaurant_id', restaurantId);
    loadData();
  };

  const saveBudgetRow = async (category, amount) => {
    if (!restaurantId) return;
    const existing = fpaBudgets.find((b) => b.category === category);
    if (existing) {
      await supabase.from('fpa_department_budgets').update({ budget_amount: Number(amount || 0) }).eq('id', existing.id);
    } else {
      await supabase.from('fpa_department_budgets').insert([{ restaurant_id: restaurantId, month_key: budgetMonth, category, budget_amount: Number(amount || 0) }]);
    }
    loadData();
  };

  if (mode === 'qr-vault') {
    const baseUrl = tenantSlug ? `https://${tenantSlug}.manipos.com` : window.location.origin;
    return (
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center gap-3">
          <QrCode className="text-amber-700" size={20} />
          <div>
            <h2 className="text-base font-black text-slate-900">QR Code Vault & Direct Ordering Links</h2>
            <p className="text-xs text-slate-500">Storefront: {baseUrl}</p>
          </div>
        </div>
        <QRCodeGeneratorView brand={{ name: restaurantName, slug: tenantSlug, micrositeUrl: baseUrl }} />
      </div>
    );
  }

  return (
    <div className={standalone ? 'min-h-screen bg-slate-50 text-slate-900' : 'space-y-5'}>
      {standalone && (
        <header className="bg-[#0d0d0d] text-white px-6 py-4 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-amber-300">{restaurantName} · {mode.toUpperCase()} TERMINAL</p>
            <h1 className="text-lg font-black">Signed in as {actorName}</h1>
          </div>
          {onSignOut && (
            <button type="button" onClick={onSignOut} className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-rose-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
              <LogOut size={14} /> Sign Out
            </button>
          )}
        </header>
      )}

      <div className={standalone ? 'max-w-6xl mx-auto p-6 space-y-5' : 'space-y-5'}>
        {notice && (
          <div className="bg-amber-50 border border-amber-200 text-slate-900 text-xs font-bold px-4 py-3 rounded-xl">
            {notice}
          </div>
        )}

        {(mode === 'accountant' || mode === 'expenses') && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-[11px] font-black uppercase text-slate-400">Gross Customer Sales</p>
                <p className="text-2xl font-black text-amber-700 font-mono mt-1">KES {grossSales.toLocaleString()}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-[11px] font-black uppercase text-slate-400">Recorded Operating Expenses</p>
                <p className="text-2xl font-black text-rose-600 font-mono mt-1">KES {totalExpenses.toLocaleString()}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-[11px] font-black uppercase text-slate-400">Net Operating Position</p>
                <p className={`text-2xl font-black font-mono mt-1 ${grossSales - totalExpenses >= 0 ? 'text-slate-900' : 'text-rose-700'}`}>
                  KES {(grossSales - totalExpenses).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (expPoMode === 'with_po' && !expForm.po_id) {
                    setNotice('Please select an open Purchase Order (PO), or switch to "Without PO" to upload this receipt now and link a PO later.');
                    return;
                  }
                  const poTag = expForm.po_number ? `[PO #${expForm.po_number}] ` : '';
                  const finalDesc = expForm.description.includes(expForm.po_number)
                    ? expForm.description
                    : `${poTag}${expForm.description}`.trim();
                  insertAndReload(
                    'expenses',
                    {
                      ...expForm,
                      po_id: expPoMode === 'with_po' ? (expForm.po_id || null) : null,
                      description: finalDesc,
                      receipt_url: expForm.receipt_url || null,
                      amount: Number(expForm.amount || 0),
                      recorded_by: actorName,
                    },
                    () => setExpForm({ po_id: '', po_number: '', category: EXPENSE_CATEGORIES[0], description: '', amount: '', payment_method: 'M-Pesa', vendor_name: '', expense_date: new Date().toISOString().slice(0, 10), receipt_url: '' }),
                    expPoMode === 'with_po' ? `Expense recorded against PO #${expForm.po_number || ''}.` : 'Expense recorded (no PO linked yet — link it from Expenses when the PO is created).'
                  );
                }}
                className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
              >
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2"><Receipt size={15} className="text-amber-700" /> Record Operating Expense</h3>
                <div className="space-y-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                    Purchase Order
                  </span>
                  <div className="flex gap-2" role="radiogroup" aria-label="Receipt PO linkage">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={expPoMode === 'with_po'}
                      onClick={() => handleExpPoModeChange('with_po')}
                      className={`flex-1 px-3 py-2 rounded-xl text-xs font-black border transition-colors ${expPoMode === 'with_po' ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                    >
                      With PO
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={expPoMode === 'without_po'}
                      onClick={() => handleExpPoModeChange('without_po')}
                      className={`flex-1 px-3 py-2 rounded-xl text-xs font-black border transition-colors ${expPoMode === 'without_po' ? 'bg-slate-800 border-slate-800 text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                    >
                      Without PO — upload now
                    </button>
                  </div>
                  {expPoMode === 'without_po' ? (
                    <p className="text-[11px] font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                      This receipt will be saved now as a standalone expense. When the PO is created, link it from Expenses.
                    </p>
                  ) : (
                  <>
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500" htmlFor="poj-expense-po-select">
                    Open Purchase Order *
                  </label>
                  <select
                    id="poj-expense-po-select"
                    required={expPoMode === 'with_po'}
                    value={expForm.po_id}
                    onChange={(e) => {
                      const po = openPurchaseOrders.find((p) => String(p.id) === e.target.value);
                      if (!po) {
                        setExpForm((p) => ({ ...p, po_id: '', po_number: '' }));
                        return;
                      }
                      setExpForm((p) => ({
                        ...p,
                        po_id: po.id,
                        po_number: po.po_number || '',
                        vendor_name: po.supplier_name || p.vendor_name,
                        amount: po.total_cost ? String(po.total_cost) : p.amount,
                        description: p.description || `PO #${po.po_number} — ${po.supplier_name || 'Supplier'}`,
                      }));
                    }}
                    className="w-full border border-amber-300 bg-amber-50/40 rounded-xl px-3 py-2 text-xs font-bold text-slate-900"
                  >
                    <option value="">— Select an Open PO to Capture Expense —</option>
                    {openPurchaseOrders.map((po) => (
                      <option key={po.id} value={po.id}>
                        {po.po_number} · {po.supplier_name || 'Supplier'} · KES {Number(po.total_cost || 0).toLocaleString()} ({String(po.status || 'ordered').toUpperCase()})
                      </option>
                    ))}
                  </select>
                  {openPurchaseOrders.length === 0 && (
                    <p className="text-[11px] font-semibold text-slate-600">
                      No open Purchase Orders yet — switch to “Without PO” above to upload this receipt now and link the PO later.
                    </p>
                  )}
                  </>
                  )}
                </div>
                <select value={expForm.category} onChange={(e) => setExpForm((p) => ({ ...p, category: e.target.value }))} className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold">
                  {EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </select>
                <input type="text" required value={expForm.description} onChange={(e) => setExpForm((p) => ({ ...p, description: e.target.value }))} placeholder="Description / Invoice #" className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" min="1" required value={expForm.amount} onChange={(e) => setExpForm((p) => ({ ...p, amount: e.target.value }))} placeholder="Amount (KES)" className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
                  <input type="date" value={expForm.expense_date} onChange={(e) => setExpForm((p) => ({ ...p, expense_date: e.target.value }))} className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select value={expForm.payment_method} onChange={(e) => setExpForm((p) => ({ ...p, payment_method: e.target.value }))} className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold">
                    <option>M-Pesa</option>
                    <option>Cash</option>
                    <option>Bank Transfer</option>
                    <option>Card</option>
                  </select>
                  <input type="text" value={expForm.vendor_name} onChange={(e) => setExpForm((p) => ({ ...p, vendor_name: e.target.value }))} placeholder="Vendor (Optional)" className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
                </div>
                {canUploadReceipts && (
                  <label className="flex items-center justify-center gap-2 px-3 py-2 bg-slate-50 border border-dashed border-slate-300 rounded-xl text-xs font-bold text-slate-700 cursor-pointer hover:border-amber-400">
                    {uploadingReceipt ? <Loader2 size={14} className="animate-spin" /> : expForm.receipt_url ? <Check size={14} className="text-emerald-600" /> : <Upload size={14} />}
                    <span>{expForm.receipt_url ? 'Receipt Attached (Replace)' : 'Upload Receipt Photo / PDF'}</span>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      className="hidden"
                      disabled={uploadingReceipt}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleExpenseReceiptUpload(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
                <button type="submit" disabled={saving || (expPoMode === 'with_po' && !expForm.po_id)} className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 disabled:cursor-not-allowed text-black text-xs font-black flex items-center justify-center gap-1 cursor-pointer">
                  <Plus size={14} /> Save Expense
                </button>
              </form>

              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">Expense & FP&A Audit Ledger</h3>
                  <input type="month" value={budgetMonth} onChange={(e) => setBudgetMonth(e.target.value)} className="border border-slate-200 rounded-lg px-2.5 py-1 text-xs font-bold" />
                </div>
                {loading ? (
                  <div className="py-8 flex items-center justify-center text-xs text-slate-400"><Loader2 className="animate-spin mr-2" size={14} /> Loading...</div>
                ) : (
                  <div className="space-y-2 max-h-96 overflow-y-auto">
                    {expenses.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-8">No operating expenses recorded yet.</p>
                    ) : expenses.map((ex) => (
                      <div key={ex.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-xs font-black text-slate-900">
                            {ex.po_number && (
                              <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-mono text-[10px]">
                                {ex.po_number}
                              </span>
                            )}
                            {ex.description} <span className="text-slate-400 font-semibold">· {ex.category}</span>
                          </p>
                          <p className="text-[11px] text-slate-500">{ex.expense_date} · {ex.payment_method} {ex.vendor_name ? `· ${ex.vendor_name}` : ''} · By {ex.recorded_by || 'Staff'}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-mono text-xs font-black text-rose-700 block">KES {Number(ex.amount || 0).toLocaleString()}</span>
                          {ex.receipt_url && (
                            <a href={ex.receipt_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 hover:underline">
                              <ExternalLink size={10} /> Receipt
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {mode === 'accountant' && (
                  <div className="pt-4 border-t border-slate-200 space-y-2">
                    <h4 className="text-xs font-black uppercase text-slate-500 flex items-center gap-1.5"><TrendingUp size={13} /> Monthly Department Budgets ({budgetMonth})</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {EXPENSE_CATEGORIES.slice(0, 6).map((cat) => {
                        const row = fpaBudgets.find((b) => b.category === cat);
                        return (
                          <div key={cat} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                            <span className="text-[11px] font-bold text-slate-700 truncate">{cat}</span>
                            <input
                              type="number"
                              defaultValue={row?.budget_amount || ''}
                              onBlur={(e) => e.target.value !== '' && saveBudgetRow(cat, e.target.value)}
                              placeholder="KES Budget"
                              className="w-28 border border-slate-200 bg-white rounded-lg px-2 py-1 text-xs font-mono font-bold text-right"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {mode === 'receiving' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const t = Number(tempForm.temp_celsius);
                const status = t > 8 && tempForm.equipment_name.toLowerCase().includes('chiller') ? 'Warning' : 'Normal';
                insertAndReload(
                  'temperature_logs',
                  { equipment_name: tempForm.equipment_name, temp_celsius: t, status, recorded_by: actorName, notes: tempForm.notes },
                  () => setTempForm((p) => ({ ...p, notes: '' })),
                  'Temperature log saved.'
                );
              }}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
            >
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2"><Thermometer size={15} className="text-amber-700" /> Cold-Chain & Receiving Temp Log</h3>
              <input type="text" required value={tempForm.equipment_name} onChange={(e) => setTempForm((p) => ({ ...p, equipment_name: e.target.value }))} placeholder="Unit / Delivery Truck" className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
              <input type="number" step="0.1" required value={tempForm.temp_celsius} onChange={(e) => setTempForm((p) => ({ ...p, temp_celsius: e.target.value }))} placeholder="Temp (°C)" className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
              <textarea rows={2} value={tempForm.notes} onChange={(e) => setTempForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Supplier / Batch Notes" className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs" />
              <button type="submit" disabled={saving} className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black cursor-pointer">
                Log Temperature
              </button>
            </form>
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
              <h3 className="text-sm font-black text-slate-900">Recent Temperature Checks</h3>
              {tempLogs.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">No temperature logs recorded.</p>
              ) : tempLogs.map((t) => (
                <div key={t.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-black text-slate-900">{t.equipment_name}</p>
                    <p className="text-[11px] text-slate-500">{new Date(t.created_at).toLocaleString('en-KE')} · By {t.recorded_by || 'Staff'} {t.notes ? `· ${t.notes}` : ''}</p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-xs font-mono font-black ${t.status === 'Warning' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>
                    {t.temp_celsius}°C
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {mode === 'store-ops' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                insertAndReload(
                  'stock_requisitions',
                  { ...reqForm, quantity: Number(reqForm.quantity || 1), requested_by: actorName, status: 'Pending' },
                  () => setReqForm({ department: 'Kitchen', item_name: '', quantity: 1, unit: 'kg', notes: '' }),
                  'Stock requisition submitted.'
                );
              }}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
            >
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2"><ClipboardList size={15} className="text-amber-700" /> Internal Stock Requisition</h3>
              <select value={reqForm.department} onChange={(e) => setReqForm((p) => ({ ...p, department: e.target.value }))} className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold">
                <option>Kitchen</option>
                <option>Bar / Beverage</option>
                <option>Front of House</option>
                <option>Pastry / Prep</option>
              </select>
              <input type="text" required value={reqForm.item_name} onChange={(e) => setReqForm((p) => ({ ...p, item_name: e.target.value }))} placeholder="Ingredient / Item Name" className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
              <div className="grid grid-cols-2 gap-2">
                <input type="number" min="0.1" step="0.1" required value={reqForm.quantity} onChange={(e) => setReqForm((p) => ({ ...p, quantity: e.target.value }))} placeholder="Qty" className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
                <input type="text" value={reqForm.unit} onChange={(e) => setReqForm((p) => ({ ...p, unit: e.target.value }))} placeholder="Unit (kg/L/pcs)" className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
              </div>
              <textarea rows={2} value={reqForm.notes} onChange={(e) => setReqForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Urgency / Notes" className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs" />
              <button type="submit" disabled={saving} className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black cursor-pointer">
                Submit Requisition
              </button>
            </form>
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
              <h3 className="text-sm font-black text-slate-900">Department Requisitions Queue</h3>
              {requisitions.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">No stock requisitions submitted yet.</p>
              ) : requisitions.map((r) => (
                <div key={r.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-black text-slate-900">{r.item_name} · {r.quantity} {r.unit}</p>
                    <p className="text-[11px] text-slate-500">{r.department} · Requested by {r.requested_by}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${r.status === 'Issued' ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>{r.status}</span>
                    {r.status === 'Pending' && (
                      <button type="button" onClick={() => approveRequisition(r.id, 'Issued')} className="p-1.5 rounded-lg bg-amber-400 text-black cursor-pointer" title="Issue Stock">
                        <Check size={13} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {mode === 'waste' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <form
              onSubmit={handleSaveWaste}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
            >
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2"><Trash2 size={15} className="text-rose-600" /> Log Kitchen Waste / Spoilage</h3>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Chef&apos;s Name *</label>
                  <input
                    type="text"
                    required
                    value={wasteForm.chef_name}
                    onChange={(e) => setWasteForm((p) => ({ ...p, chef_name: e.target.value }))}
                    placeholder="Chef name"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={wasteForm.waste_date}
                    onChange={(e) => setWasteForm((p) => ({ ...p, waste_date: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Ingredient or Dish Name *</label>
                <input
                  type="text"
                  required
                  list="manipos-waste-items"
                  value={wasteForm.item_name}
                  onChange={(e) => {
                    const val = e.target.value;
                    const match = inventoryItems.find((it) => String(it.name || '').toLowerCase() === val.toLowerCase());
                    setWasteForm((p) => ({
                      ...p,
                      item_name: val,
                      ...(match?.unit ? { unit: match.unit } : {}),
                    }));
                  }}
                  placeholder="Ingredient or Dish Name"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
                <datalist id="manipos-waste-items">
                  {inventoryItems.map((it) => <option key={it.id} value={it.name} />)}
                </datalist>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" min="0.1" step="0.1" required value={wasteForm.quantity} onChange={(e) => setWasteForm((p) => ({ ...p, quantity: e.target.value }))} placeholder="Qty" className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
                <input type="text" value={wasteForm.unit} onChange={(e) => setWasteForm((p) => ({ ...p, unit: e.target.value }))} placeholder="Unit (kg, Pcs)" className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Reason for Wastage</label>
                <select value={wasteForm.reason} onChange={(e) => setWasteForm((p) => ({ ...p, reason: e.target.value }))} className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold">
                  <option>Spoilage / Expiry</option>
                  <option>Kitchen Spill / Burnt</option>
                  <option>Overproduction</option>
                  <option>Customer Return</option>
                  <option>Damaged Packaging</option>
                  <option>Prep / Trimming Loss</option>
                  <option>Power / Chiller Issue</option>
                  <option>Other</option>
                </select>
              </div>
              {wasteForm.reason === 'Other' && (
                <input
                  type="text"
                  required
                  value={wasteForm.custom_reason}
                  onChange={(e) => setWasteForm((p) => ({ ...p, custom_reason: e.target.value }))}
                  placeholder="Specify other reason for wastage *"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                />
              )}
              <input type="number" min="0" value={wasteForm.estimated_cost} onChange={(e) => setWasteForm((p) => ({ ...p, estimated_cost: e.target.value }))} placeholder="Estimated Cost (KES)" className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold" />
              <div className="flex items-center gap-2">
                <label className="flex-1 text-center py-2 px-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer">
                  {uploadingWasteProof ? 'Uploading photo...' : (wasteForm.proof_url ? 'Photo Attached (Change)' : 'Upload Wastage Photo (Optional)')}
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    className="hidden"
                    disabled={uploadingWasteProof}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleWasteProofUpload(f);
                      e.target.value = '';
                    }}
                  />
                </label>
                {wasteForm.proof_url && (
                  <a href={wasteForm.proof_url} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-amber-700 underline shrink-0">
                    View
                  </a>
                )}
              </div>
              <button type="submit" disabled={saving || uploadingWasteProof} className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer disabled:opacity-50">
                {saving ? 'Recording...' : 'Record Waste'}
              </button>
            </form>
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
              <h3 className="text-sm font-black text-slate-900">Recent Waste & Shrinkage Log</h3>
              {wasteMovements.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">No waste entries logged yet.</p>
              ) : wasteMovements.map((w) => {
                const qtyAbs = Math.abs(Number(w.quantity || 0));
                const estTotal = Math.round(qtyAbs * Number(w.unit_cost || 0));
                const photoMatch = String(w.notes || '').match(/Photo:\s*(https?:\/\/\S+)/i);
                const itemLabel = w.inventory_items?.name || String(w.notes || '').split('(')[0]?.trim() || 'Inventory Item';
                const unitLabel = w.inventory_items?.unit || '';
                return (
                  <div key={w.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-900">
                        {itemLabel} · {qtyAbs} {unitLabel}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {w.reason || 'Wastage'} · Chef: {w.staff_name || 'Chef'} · {String(w.created_at || '').slice(0, 10)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {photoMatch?.[1] && (
                        <a href={photoMatch[1]} target="_blank" rel="noreferrer" className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-bold text-slate-700">
                          Photo
                        </a>
                      )}
                      <span className="font-mono text-xs font-black text-rose-700">
                        {estTotal > 0 ? `KES ${estTotal.toLocaleString()}` : 'Logged'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
