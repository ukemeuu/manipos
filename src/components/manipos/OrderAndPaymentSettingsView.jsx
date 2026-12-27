import React, { useEffect, useState } from 'react';
import {
  CreditCard, Plus, Trash2, Save, Loader2, Percent, Truck, ShieldAlert,
  Building2, Clock, Check, Globe, Monitor, Smartphone, Edit3
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { BACHS_ENABLED, bachsConnect, isBachsNotConfigured } from '../../lib/bachs';
import { PAYSTACK_ENABLED, paystackConnect, isPaystackNotConfigured } from '../../lib/paystack';
import { COUNTRY_CURRENCIES, getCountryPreset } from '../../lib/currencies';
import { DEFAULT_TENDERS } from '../../lib/orderCharges';
import { SlideOverDrawer } from './SlideOverDrawer';
import { CostingAndCommissionsPanel } from './CostingAndCommissionsPanel';

const KENYA_BANKS_AND_WALLETS = [
  'KCB Bank Kenya',
  'Equity Bank Kenya',
  'Co-operative Bank of Kenya',
  'I&M Bank Kenya',
  'NCBA Bank Kenya',
  'Absa Bank Kenya',
  'Standard Chartered Kenya',
  'Stanbic Bank Kenya',
  'DTB (Diamond Trust Bank)',
  'Family Bank',
  'Prime Bank',
  'Bank of Baroda Kenya',
  'Citibank Kenya',
  'Guaranty Trust Bank (GTBank)',
  'Sidian Bank',
  'Gulf African Bank',
  'First Community Bank',
  'Credit Bank',
  'Victoria Commercial Bank',
  'M-PESA Paybill',
  'M-PESA Till',
  'Airtel Money Kenya',
];

const ORDER_METHODS = ['Delivery', 'Pickup', 'Dine In'];
const inputCls =
  'w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400/25 focus:border-amber-400';
const labelCls = 'block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1';

export function OrderAndPaymentSettingsView({
  mode = 'payment-settings', // 'order-settings' | 'payment-settings'
  restaurantId,
  settings = {},
  brands = [],
  menuItems = [],
  onSettingsUpdated,
}) {
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  // Order Methods State
  const [orderCfg, setOrderCfg] = useState({
    delivery_enabled: true,
    pickup_enabled: true,
    dine_in_enabled: true,
    prep_time_minutes: 35,
    whatsapp_forwarding_enabled: false,
    whatsapp_forwarding_number: '',
    allow_negative_store_credit: false,
    void_completed_allowed: true,
    void_window_hours: 168,
    delivery_fee_brackets: [],
    use_glovo_pricing: false,
    glovo_markup_kes: 50,
    glovo_vat_percent: 16,
  });

  // Payment Tenders + Payout State
  const [tenders, setTenders] = useState(DEFAULT_TENDERS);
  const [customTenderModal, setCustomTenderModal] = useState(null);
  const [payout, setPayout] = useState({
    method: 'Bank Transfer',
    bank_name: 'I&M Bank Kenya',
    account_name: '',
    account_number: '',
    paybill_number: '',
    frequency: 'Daily',
    interval_hours: 24,
  });
  const [payoutFreqModal, setPayoutFreqModal] = useState(false);

  // Microsite Payment Options: guest pays the restaurant directly (Paybill /
  // Till / Send Money number) and/or through ManiPOS Paystack online checkout.
  // Regional settings: country drives the default currency across POS, microsite
  // and receipts (e.g. Kenya → KES, Tanzania → TZS, Uganda → UGX).
  const [region, setRegion] = useState({
    country_code: 'KE',
    currency: 'KES',
    currency_symbol: 'KSh',
  });

  useEffect(() => {
    const preset = getCountryPreset(settings.country_code) || getCountryPreset('KE');
    setRegion({
      country_code: settings.country_code || preset.country,
      currency: settings.currency || preset.currency,
      currency_symbol: settings.currency_symbol || preset.symbol,
    });
  }, [settings]);

  const handleRegionCountryChange = (countryCode) => {
    const preset = getCountryPreset(countryCode) || getCountryPreset('KE');
    setRegion({
      country_code: preset.country,
      currency: preset.currency,
      currency_symbol: preset.symbol,
    });
  };

  const [micrositePay, setMicrositePay] = useState({
    direct_enabled: true,
    direct_method: 'paybill',
    mpesa_paybill: '',
    mpesa_account: '',
    till_number: '',
    mpesa_direct_number: '',
    paystack_enabled: false,
  });

  useEffect(() => {
    setMicrositePay({
      direct_enabled: settings.microsite_direct_enabled !== false,
      direct_method: settings.microsite_direct_method || 'paybill',
      mpesa_paybill: settings.mpesa_paybill || '',
      mpesa_account: settings.mpesa_account || '',
      till_number: settings.till_number || '',
      mpesa_direct_number: settings.mpesa_direct_number || '',
      paystack_enabled: settings.paystack_payments_enabled === true,
    });
  }, [settings]);

  // Bachs online payments (Connect). Status/held payouts load from the
  // bachs-connect Edge Function; the microsite flag lives in settings.
  const [bachsInfo, setBachsInfo] = useState(null); // null=loading, {configured:false}|status payload
  const [bachsBusy, setBachsBusy] = useState('');
  const [heldPayouts, setHeldPayouts] = useState([]);

  const loadBachs = async () => {
    if (!restaurantId) return;
    try {
      const status = await bachsConnect('account_status', { restaurant_id: restaurantId });
      setBachsInfo(status);
      if (status?.connected) {
        const held = await bachsConnect('list_held', { restaurant_id: restaurantId });
        setHeldPayouts(Array.isArray(held?.held) ? held.held : []);
      } else {
        setHeldPayouts([]);
      }
    } catch (err) {
      setBachsInfo({ configured: false, error: isBachsNotConfigured(err) ? 'not_configured' : String(err?.message || err) });
      setHeldPayouts([]);
    }
  };

  useEffect(() => {
    if (mode === 'payment-settings') loadBachs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, restaurantId]);

  const runBachsAction = async (key, fn, successMsg) => {
    setBachsBusy(key);
    try {
      await fn();
      if (successMsg) setNotice(successMsg);
      await loadBachs();
    } catch (err) {
      alert('Bachs: ' + (err.message || err));
    } finally {
      setBachsBusy('');
    }
  };

  // Paystack online payments. Recipient + held payouts load from the
  // paystack-connect Edge Function; the microsite flag lives in settings.
  const [paystackInfo, setPaystackInfo] = useState(null);
  const [paystackBusy, setPaystackBusy] = useState('');
  const [paystackHeld, setPaystackHeld] = useState([]);
  const [paystackForm, setPaystackForm] = useState({ type: 'mobile_money', account_name: '', account_number: '', bank_code: '' });

  const loadPaystack = async () => {
    if (!restaurantId) return;
    try {
      const status = await paystackConnect('recipient_status', { restaurant_id: restaurantId });
      setPaystackInfo(status);
      if (status?.connected) {
        const held = await paystackConnect('list_held', { restaurant_id: restaurantId });
        setPaystackHeld(Array.isArray(held?.held) ? held.held : []);
      } else {
        setPaystackHeld([]);
      }
    } catch (err) {
      setPaystackInfo({ configured: false, error: isPaystackNotConfigured(err) ? 'not_configured' : String(err?.message || err) });
      setPaystackHeld([]);
    }
  };

  useEffect(() => {
    if (mode === 'payment-settings') loadPaystack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, restaurantId]);

  const runPaystackAction = async (key, fn, successMsg) => {
    setPaystackBusy(key);
    try {
      await fn();
      if (successMsg) setNotice(successMsg);
      await loadPaystack();
    } catch (err) {
      alert('Paystack: ' + (err.message || err));
    } finally {
      setPaystackBusy('');
    }
  };

  // Dynamic Charges State
  const [charges, setCharges] = useState([]);
  const [loadingCharges, setLoadingCharges] = useState(false);
  const [chargeDrawer, setChargeDrawer] = useState(null);

  useEffect(() => {
    setOrderCfg({
      delivery_enabled: settings.delivery_enabled !== false,
      pickup_enabled: settings.pickup_enabled !== false,
      dine_in_enabled: settings.dine_in_enabled !== false,
      prep_time_minutes: Number(settings.prep_time_minutes || 35),
      whatsapp_forwarding_enabled: Boolean(settings.whatsapp_forwarding_enabled),
      whatsapp_forwarding_number: settings.whatsapp_forwarding_number || '',
      allow_negative_store_credit: Boolean(settings.allow_negative_store_credit),
      void_completed_allowed: settings.void_completed_allowed !== false,
      void_window_hours: Number(settings.void_window_hours ?? 168),
      delivery_fee_brackets: Array.isArray(settings.delivery_fee_brackets) ? settings.delivery_fee_brackets : [],
      use_glovo_pricing: Boolean(settings.use_glovo_pricing),
      glovo_markup_kes: Number(settings.glovo_markup_kes ?? 50),
      glovo_vat_percent: Number(settings.glovo_vat_percent ?? 16),
    });

    if (Array.isArray(settings.payment_tenders_config) && settings.payment_tenders_config.length > 0) {
      const CHANNEL_CODES = new Set(['glovo', 'uber eats', 'ubereats', 'bolt food', 'bolt', 'whatsapp', 'microsite', 'dine-in', 'takeaway']);
      const cleaned = settings.payment_tenders_config.filter(
        (t) => !CHANNEL_CODES.has(String(t.code || t.name || '').toLowerCase().trim())
      );
      setTenders(cleaned.length > 0 ? cleaned : DEFAULT_TENDERS);
    } else {
      setTenders(DEFAULT_TENDERS);
    }

    if (settings.payout_account && typeof settings.payout_account === 'object') {
      setPayout((prev) => ({ ...prev, ...settings.payout_account }));
    }
  }, [settings]);

  const loadCharges = async () => {
    if (!restaurantId) return;
    setLoadingCharges(true);
    try {
      const { data, error } = await supabase
        .from('order_charges')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false });
      if (!error && Array.isArray(data)) setCharges(data);
    } catch (_) {}
    setLoadingCharges(false);
  };

  useEffect(() => {
    loadCharges();
  }, [restaurantId]);

  const persistSettingsPatch = async (patch, successMessage) => {
    if (!restaurantId) return;
    setSaving(true);
    setNotice('');
    try {
      const { error } = await supabase
        .from('restaurant_settings')
        .update(patch)
        .eq('restaurant_id', restaurantId);
      if (error) {
        if (String(error.message || '').toLowerCase().includes('column')) {
          throw new Error('Please run Wave 2 migration (20261113_wave2_finance_reports.sql) in Supabase first.');
        }
        throw error;
      }
      if (onSettingsUpdated) onSettingsUpdated(patch);
      setNotice(successMessage);
    } catch (err) {
      alert(err.message || 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCharge = async (e) => {
    e.preventDefault();
    if (!restaurantId || !chargeDrawer?.title?.trim()) return;
    setSaving(true);
    try {
      const payload = {
        restaurant_id: restaurantId,
        title: chargeDrawer.title.trim().slice(0, 30),
        charge_type: chargeDrawer.charge_type || 'percent',
        charge_value: Number(chargeDrawer.charge_value || 0),
        is_tax_charge: Boolean(chargeDrawer.is_tax_charge),
        order_methods: chargeDrawer.order_methods || [],
        payment_methods: chargeDrawer.payment_methods || [],
        is_active: chargeDrawer.is_active !== false,
      };
      const res = chargeDrawer.id
        ? await supabase.from('order_charges').update(payload).eq('id', chargeDrawer.id).eq('restaurant_id', restaurantId)
        : await supabase.from('order_charges').insert([payload]);
      if (res.error) throw res.error;
      setChargeDrawer(null);
      await loadCharges();
    } catch (err) {
      alert(err.message || 'Failed to save charge.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCharge = async (id) => {
    if (!window.confirm('Delete this charge rule?')) return;
    await supabase.from('order_charges').delete().eq('id', id).eq('restaurant_id', restaurantId);
    await loadCharges();
  };

  if (mode === 'order-settings') {
    return (
      <div className="space-y-6 max-w-4xl">
        <div>
          <h2 className="text-xl font-black text-slate-900">Order Methods, Delivery Tiers & Void Controls</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            ManiPos `/settings/orders` parity: fulfillment availability, prep duration, distance fee tiers, and void rules.
          </p>
        </div>

        {notice && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-slate-900 text-xs font-bold">
            {notice}
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6 shadow-xs">
          <div>
            <h3 className="text-sm font-black text-slate-900 mb-3">1. Fulfillment Methods & Storefront Rules</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { key: 'delivery_enabled', label: 'Enable Delivery' },
                { key: 'pickup_enabled', label: 'Enable Pickup' },
                { key: 'dine_in_enabled', label: 'Enable Dine In' },
              ].map((t) => (
                <label key={t.key} className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                  <span className="text-xs font-bold text-slate-800">{t.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(orderCfg[t.key])}
                    onChange={(e) => setOrderCfg((p) => ({ ...p, [t.key]: e.target.checked }))}
                    className="rounded text-amber-700"
                  />
                </label>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
              <div>
                <label className={labelCls}>Average Preparation Time (Minutes)</label>
                <input
                  type="number"
                  min="5"
                  value={orderCfg.prep_time_minutes}
                  onChange={(e) => setOrderCfg((p) => ({ ...p, prep_time_minutes: Number(e.target.value || 0) }))}
                  className={inputCls}
                />
              </div>
              <div className="flex items-end">
                <label className="w-full flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                  <span className="text-xs font-bold text-slate-800">Allow Negative Store Credit Orders</span>
                  <input
                    type="checkbox"
                    checked={orderCfg.allow_negative_store_credit}
                    onChange={(e) => setOrderCfg((p) => ({ ...p, allow_negative_store_credit: e.target.checked }))}
                    className="rounded text-amber-700"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <h3 className="text-sm font-black text-slate-900">2. WhatsApp Order Forwarding</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <span className="text-xs font-bold text-slate-800">Forward Microsite Orders via WhatsApp</span>
                <input
                  type="checkbox"
                  checked={orderCfg.whatsapp_forwarding_enabled}
                  onChange={(e) => setOrderCfg((p) => ({ ...p, whatsapp_forwarding_enabled: e.target.checked }))}
                  className="rounded text-amber-700"
                />
              </label>
              <div>
                <label className={labelCls}>Forwarding WhatsApp Phone</label>
                <input
                  type="text"
                  placeholder="+2547..."
                  value={orderCfg.whatsapp_forwarding_number}
                  onChange={(e) => setOrderCfg((p) => ({ ...p, whatsapp_forwarding_number: e.target.value }))}
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black text-slate-900">3. Distance Delivery Fee Brackets (`Set Delivery Charge`)</h3>
                <p className="text-[11px] text-slate-500">Tiered delivery pricing in KES matched by km radius from store.</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setOrderCfg((p) => ({
                    ...p,
                    delivery_fee_brackets: [
                      ...(p.delivery_fee_brackets || []),
                      { caption: 'Zone Tier', from_km: 0, to_km: 5, rate: 150 },
                    ],
                  }))
                }
                className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center gap-1"
              >
                <Plus size={13} /> Add Bracket
              </button>
            </div>

            {orderCfg.delivery_fee_brackets.length === 0 ? (
              <p className="text-xs text-slate-400 italic">No tiered distance brackets defined yet.</p>
            ) : (
              <div className="space-y-2">
                {orderCfg.delivery_fee_brackets.map((br, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                    <input
                      type="text"
                      placeholder="Caption"
                      value={br.caption || ''}
                      onChange={(e) => {
                        const next = [...orderCfg.delivery_fee_brackets];
                        next[idx] = { ...next[idx], caption: e.target.value };
                        setOrderCfg((p) => ({ ...p, delivery_fee_brackets: next }));
                      }}
                      className="col-span-4 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      placeholder="From km"
                      value={br.from_km ?? 0}
                      onChange={(e) => {
                        const next = [...orderCfg.delivery_fee_brackets];
                        next[idx] = { ...next[idx], from_km: Number(e.target.value || 0) };
                        setOrderCfg((p) => ({ ...p, delivery_fee_brackets: next }));
                      }}
                      className="col-span-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      placeholder="To km"
                      value={br.to_km ?? 5}
                      onChange={(e) => {
                        const next = [...orderCfg.delivery_fee_brackets];
                        next[idx] = { ...next[idx], to_km: Number(e.target.value || 0) };
                        setOrderCfg((p) => ({ ...p, delivery_fee_brackets: next }));
                      }}
                      className="col-span-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      placeholder="KES"
                      value={br.rate ?? 0}
                      onChange={(e) => {
                        const next = [...orderCfg.delivery_fee_brackets];
                        next[idx] = { ...next[idx], rate: Number(e.target.value || 0) };
                        setOrderCfg((p) => ({ ...p, delivery_fee_brackets: next }));
                      }}
                      className="col-span-3 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setOrderCfg((p) => ({
                          ...p,
                          delivery_fee_brackets: p.delivery_fee_brackets.filter((_, i) => i !== idx),
                        }))
                      }
                      className="col-span-1 text-rose-500 hover:text-rose-700 flex justify-center"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <Truck size={15} className="text-emerald-600" /> Glovo On-Demand Pricing
            </h3>
            <p className="text-[11px] text-slate-500">
              When on, the microsite checkout and the POS “Calculate with Glovo” button price delivery from the Glovo On-Demand API for the customer’s address: <span className="font-bold text-slate-700">customer fee = Glovo fee + VAT% + ManiPOS margin</span>. When off, your distance brackets above apply. Requires Glovo credentials configured by ManiPOS.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <span className="text-xs font-bold text-slate-800">Use Glovo pricing</span>
                <input
                  type="checkbox"
                  checked={Boolean(orderCfg.use_glovo_pricing)}
                  onChange={(e) => setOrderCfg((p) => ({ ...p, use_glovo_pricing: e.target.checked }))}
                  className="rounded text-emerald-600"
                />
              </label>
              <div>
                <label className={labelCls}>ManiPOS margin (KES, default 50)</label>
                <input
                  type="number"
                  min="0"
                  value={orderCfg.glovo_markup_kes}
                  onChange={(e) => setOrderCfg((p) => ({ ...p, glovo_markup_kes: Number(e.target.value || 0) }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>VAT on Glovo fee (%)</label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={orderCfg.glovo_vat_percent}
                  onChange={(e) => setOrderCfg((p) => ({ ...p, glovo_vat_percent: Number(e.target.value || 0) }))}
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <ShieldAlert size={15} className="text-amber-600" /> 4. Void Completed Order Policy
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <span className="text-xs font-bold text-slate-800">Allow Voiding Completed Orders</span>
                <input
                  type="checkbox"
                  checked={orderCfg.void_completed_allowed}
                  onChange={(e) => setOrderCfg((p) => ({ ...p, void_completed_allowed: e.target.checked }))}
                  className="rounded text-amber-700"
                />
              </label>
              <div>
                <label className={labelCls}>Void Window in Hours (ManiPos default: 168 hrs)</label>
                <input
                  type="number"
                  min="1"
                  value={orderCfg.void_window_hours}
                  onChange={(e) => setOrderCfg((p) => ({ ...p, void_window_hours: Number(e.target.value || 168) }))}
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => persistSettingsPatch(orderCfg, 'Order Methods & Void settings saved.')}
            className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black flex items-center gap-2 disabled:opacity-50"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            Save Order Settings
          </button>
        </div>
      </div>
    );
  }

  // PAYMENT SETTINGS & DYNAMIC ADDITIONAL CHARGES
  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h2 className="text-xl font-black text-slate-900">Payment Settings, Tenders Matrix & Additional Charges</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          ManiPos `/settings/payment` parity: POS vs Microsite tenders, tax/service charge rules, and settlement payout account.
        </p>
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-slate-900 text-xs font-bold">
          {notice}
        </div>
      )}

      {/* 1. POS vs Microsite Payment Tender Matrix */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">1. Payment Methods (Available on POS vs Microsite)</h3>
            <p className="text-xs text-slate-500">Control independently which tenders appear on Web/POS vs Customer Storefront.</p>
          </div>
          <button
            type="button"
            onClick={() => setCustomTenderModal({ name: '', code: '', pos_enabled: true, microsite_enabled: false })}
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus size={14} /> Add Payment
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4">Tender Name</th>
                <th className="py-2.5 px-4">Code</th>
                <th className="py-2.5 px-4 text-center">Available on POS</th>
                <th className="py-2.5 px-4 text-center">Available on Microsite</th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tenders.map((t, idx) => (
                <tr key={t.code} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-bold text-slate-900">{t.name}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">{t.code}</td>
                  <td className="py-2.5 px-4 text-center">
                    <input
                      type="checkbox"
                      checked={Boolean(t.pos_enabled)}
                      onChange={(e) =>
                        setTenders((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, pos_enabled: e.target.checked } : row))
                        )
                      }
                      className="rounded text-amber-700"
                    />
                  </td>
                  <td className="py-2.5 px-4 text-center">
                    <input
                      type="checkbox"
                      checked={Boolean(t.microsite_enabled)}
                      onChange={(e) =>
                        setTenders((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, microsite_enabled: e.target.checked } : row))
                        )
                      }
                      className="rounded text-amber-700"
                    />
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCustomTenderModal({ ...t, editIndex: idx })}
                        className="text-slate-600 hover:text-amber-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                        title="Edit payment method"
                      >
                        <Edit3 size={13} /> Edit
                      </button>
                      {t.is_custom && (
                        <button
                          type="button"
                          onClick={() => setTenders((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-rose-500 hover:text-rose-700 cursor-pointer"
                          title="Delete custom payment method"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() =>
            persistSettingsPatch(
              {
                payment_tenders_config: tenders,
                enabled_payment_methods: tenders.filter((t) => t.pos_enabled).map((t) => t.code),
              },
              'Payment tender visibility matrix saved.'
            )
          }
          className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black inline-flex items-center gap-1.5"
        >
          <Save size={14} /> Save Tender Matrix
        </button>
      </div>

      {/* 2. Dynamic Additional Charges & Taxes Engine */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">2. Additional Charges & Tax Rules</h3>
            <p className="text-xs text-slate-500">
              Configure VAT (16%), Catering Levy (2%), Packaging Fee, or Service Charges scoped by order & payment method.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setChargeDrawer({
                title: '',
                charge_type: 'percent',
                charge_value: 16,
                is_tax_charge: true,
                order_methods: [],
                payment_methods: [],
                is_active: true,
              })
            }
            className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black flex items-center gap-1.5"
          >
            <Plus size={14} /> Add Charge Rule
          </button>
        </div>

        {loadingCharges ? (
          <div className="py-6 text-xs text-slate-400">Loading charge rules...</div>
        ) : charges.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
            No dynamic charges configured yet. Click "+ Add Charge Rule" to create VAT, Levy, or Service Charges.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {charges.map((ch) => (
              <div key={ch.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black text-slate-900">{ch.title}</span>
                    {ch.is_tax_charge && (
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                        Tax Charge
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-bold text-amber-700 mt-1">
                    {ch.charge_type === 'percent' ? `${ch.charge_value}%` : `KES ${Number(ch.charge_value).toLocaleString()} fixed`}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Orders: {ch.order_methods?.length ? ch.order_methods.join(', ') : 'All'} · Tenders:{' '}
                    {ch.payment_methods?.length ? ch.payment_methods.join(', ') : 'All'}
                  </p>
                </div>
                <div className="flex flex-col gap-1.5 items-end">
                  <button
                    type="button"
                    onClick={() => setChargeDrawer(ch)}
                    className="text-xs font-bold text-slate-700 hover:text-amber-700"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteCharge(ch.id)}
                    className="text-xs font-bold text-rose-500 hover:text-rose-700"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Payout Account & Frequency */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">3. Settlement Payout Account & Frequency</h3>
            <p className="text-xs text-slate-500">Destination bank or mobile wallet for online Microsite/Paystack settlements.</p>
          </div>
          <button
            type="button"
            onClick={() => setPayoutFreqModal(true)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center gap-1.5"
          >
            <Clock size={13} /> Payout Frequency: {payout.frequency || 'Daily'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={labelCls}>Bank / Mobile Network</label>
            <select
              value={payout.bank_name || ''}
              onChange={(e) => setPayout((p) => ({ ...p, bank_name: e.target.value }))}
              className={inputCls}
            >
              {KENYA_BANKS_AND_WALLETS.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Account Holder Name</label>
            <input
              type="text"
              value={payout.account_name || ''}
              onChange={(e) => setPayout((p) => ({ ...p, account_name: e.target.value }))}
              placeholder="e.g. Pot of Jollof Ltd"
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Account / Paybill Number</label>
            <input
              type="text"
              value={payout.account_number || ''}
              onChange={(e) => setPayout((p) => ({ ...p, account_number: e.target.value }))}
              placeholder="e.g. 992422"
              className={`${inputCls} font-mono`}
            />
          </div>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => persistSettingsPatch({ payout_account: payout }, 'Settlement payout account saved.')}
          className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black inline-flex items-center gap-1.5"
        >
          <Save size={14} /> Save Payout Account
        </button>
      </div>

      {/* Country & Currency */}
      {mode === 'payment-settings' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
          <div>
            <h3 className="text-sm font-black text-slate-900">Country &amp; Currency</h3>
            <p className="text-xs text-slate-500">
              Choose the country your restaurant operates in. The currency is applied automatically across the POS, online microsite, receipts and reports.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="sm:col-span-2">
              <label className={labelCls}>Country</label>
              <select
                value={region.country_code}
                onChange={(e) => handleRegionCountryChange(e.target.value)}
                className={inputCls}
              >
                {COUNTRY_CURRENCIES.map((c) => (
                  <option key={`${c.country}-${c.currency}`} value={c.country}>
                    {c.countryName} — {c.name} ({c.currency})
                  </option>
                ))}
              </select>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-2.5">
              <span className={labelCls}>Active currency</span>
              <p className="text-sm font-black text-slate-900">{region.currency} <span className="text-slate-500 font-bold">· {region.currency_symbol}</span></p>
            </div>
          </div>
          <p className="text-[11px] text-slate-400">
            Existing menu prices and historical orders are stored as plain numbers and are not converted when you change currency — review your prices after switching country.
          </p>
          <button
            type="button"
            disabled={saving}
            onClick={() => persistSettingsPatch(
              {
                country_code: region.country_code,
                currency: region.currency,
                currency_symbol: region.currency_symbol,
              },
              `Country & currency saved — prices now display in ${region.currency} (${region.currency_symbol}).`
            )}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Save size={14} /> Save Country &amp; Currency
          </button>
        </div>
      )}

      {/* Microsite Payment Options (tenant direct vs ManiPOS Paystack) */}
      {mode === 'payment-settings' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
          <div>
            <h3 className="text-sm font-black text-slate-900">Microsite Payment Options</h3>
            <p className="text-xs text-slate-500">
              Choose how customers pay on your online microsite. You can collect directly to your own M-Pesa (Paybill, Till or Send Money number), use ManiPOS Paystack online checkout, or offer both and let the customer choose.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 p-4 space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={micrositePay.direct_enabled}
                onChange={(e) => setMicrositePay((p) => ({ ...p, direct_enabled: e.target.checked }))}
                className="mt-0.5 w-4 h-4 accent-emerald-600"
              />
              <span>
                <span className="block text-xs font-black text-slate-900">Pay the restaurant directly</span>
                <span className="block text-[11px] text-slate-500">Guest pays your own Paybill, Till or M-Pesa number; your staff confirms the payment in Live Orders.</span>
              </span>
            </label>

            {micrositePay.direct_enabled && (
              <div className="pl-6 space-y-3">
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'paybill', label: 'Paybill' },
                    { id: 'till', label: 'Till number' },
                    { id: 'direct', label: 'Send Money number' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMicrositePay((p) => ({ ...p, direct_method: m.id }))}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-black border transition-colors ${micrositePay.direct_method === m.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {micrositePay.direct_method === 'paybill' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>M-Pesa Paybill number</label>
                      <input
                        type="text"
                        value={micrositePay.mpesa_paybill}
                        onChange={(e) => setMicrositePay((p) => ({ ...p, mpesa_paybill: e.target.value.replace(/[^0-9A-Za-z]/g, '') }))}
                        placeholder="e.g. 542542"
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Account number</label>
                      <input
                        type="text"
                        value={micrositePay.mpesa_account}
                        onChange={(e) => setMicrositePay((p) => ({ ...p, mpesa_account: e.target.value.replace(/[^0-9A-Za-z]/g, '') }))}
                        placeholder="e.g. 992422"
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                  </div>
                )}

                {micrositePay.direct_method === 'till' && (
                  <div>
                    <label className={labelCls}>M-Pesa Till number</label>
                    <input
                      type="text"
                      value={micrositePay.till_number}
                      onChange={(e) => setMicrositePay((p) => ({ ...p, till_number: e.target.value.replace(/[^0-9A-Za-z]/g, '') }))}
                      placeholder="e.g. 174379"
                      className={`${inputCls} font-mono`}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">Guests pay using Lipa na M-Pesa → Buy Goods &amp; Services with this till number.</p>
                  </div>
                )}

                {micrositePay.direct_method === 'direct' && (
                  <div>
                    <label className={labelCls}>M-Pesa number (Send Money)</label>
                    <input
                      type="text"
                      value={micrositePay.mpesa_direct_number}
                      onChange={(e) => setMicrositePay((p) => ({ ...p, mpesa_direct_number: e.target.value.replace(/[^0-9+ ]/g, '') }))}
                      placeholder="e.g. 0712 345 678"
                      className={`${inputCls} font-mono`}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">Guests send the order amount directly to this M-Pesa number and enter the confirmation code.</p>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 p-4 space-y-2">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={micrositePay.paystack_enabled}
                disabled={!PAYSTACK_ENABLED || !paystackInfo?.connected}
                onChange={(e) => setMicrositePay((p) => ({ ...p, paystack_enabled: e.target.checked }))}
                className="mt-0.5 w-4 h-4 accent-emerald-600 disabled:opacity-50"
              />
              <span>
                <span className="block text-xs font-black text-slate-900">Accept online payments via ManiPOS Paystack</span>
                <span className="block text-[11px] text-slate-500">
                  Guest pays by M-Pesa or card on a secure Paystack checkout; the payment is confirmed automatically and your share is released after fulfilment.
                </span>
              </span>
            </label>
            {!paystackInfo?.connected && (
              <p className="pl-6 text-[11px] font-semibold text-amber-700">
                Add your payout destination in the Paystack Online Payments section below to enable this option.
              </p>
            )}
            {!PAYSTACK_ENABLED && (
              <p className="pl-6 text-[11px] font-semibold text-slate-400">ManiPOS Paystack is not enabled on this deployment yet.</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => persistSettingsPatch(
                {
                  microsite_direct_enabled: micrositePay.direct_enabled,
                  microsite_direct_method: micrositePay.direct_method,
                  mpesa_paybill: micrositePay.mpesa_paybill.trim(),
                  mpesa_account: micrositePay.mpesa_account.trim(),
                  till_number: micrositePay.till_number.trim(),
                  mpesa_direct_number: micrositePay.mpesa_direct_number.trim(),
                  paystack_payments_enabled: micrositePay.paystack_enabled,
                },
                'Microsite payment options saved.'
              )}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save size={14} /> Save Payment Options
            </button>
          </div>
        </div>
      )}

      {/* Bachs Online Payments (M-Pesa checkout + payouts) */}
      {mode === 'payment-settings' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black text-slate-900">Bachs Online Payments (M-Pesa)</h3>
              <p className="text-xs text-slate-500">
                Customers pay by M-Pesa through a secure Bachs checkout on your microsite. Bachs fee (3.5%) is deducted from your payout; ManiPOS platform fee is 0%. Your share is held safely and released after each order is completed, then paid to your bank/M-Pesa destination daily.
              </p>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${bachsInfo?.connected ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
              {bachsInfo === null ? 'Checking…' : bachsInfo.configured === false || bachsInfo.error === 'not_configured' ? 'Not configured yet' : bachsInfo.connected ? `Connected · ${bachsInfo.status || 'active'}` : 'Not connected'}
            </span>
          </div>

          {bachsInfo?.error && bachsInfo.error !== 'not_configured' && (
            <p className="text-xs text-rose-600 font-semibold">Bachs status could not be loaded: {bachsInfo.error}</p>
          )}

          <div className="flex flex-wrap gap-2">
            {!bachsInfo?.connected && (
              <button
                type="button"
                disabled={Boolean(bachsBusy) || !BACHS_ENABLED}
                onClick={() => runBachsAction('connect', () => bachsConnect('create_account', { restaurant_id: restaurantId }), 'Bachs account created. Now add your payout destination.')}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {bachsBusy === 'connect' ? <Loader2 size={14} className="animate-spin" /> : <CreditCard size={14} />}
                Connect Bachs Payments
              </button>
            )}
            {bachsInfo?.connected && (
              <button
                type="button"
                disabled={Boolean(bachsBusy)}
                onClick={() => runBachsAction('payout_link', async () => {
                  const link = await bachsConnect('payout_link', { restaurant_id: restaurantId, origin: window.location.origin });
                  if (link?.url) window.open(link.url, '_blank', 'noopener');
                }, 'Opening the secure Bachs payout page — add your bank or M-Pesa number there.')}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {bachsBusy === 'payout_link' ? <Loader2 size={14} className="animate-spin" /> : <Building2 size={14} />}
                Add Payout Destination (Bank / M-Pesa)
              </button>
            )}
            <button
              type="button"
              disabled={Boolean(bachsBusy) || !BACHS_ENABLED}
              onClick={() => loadBachs()}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 disabled:opacity-50"
            >
              Refresh Status
            </button>
          </div>

          <label className="flex items-center gap-2.5 text-xs font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.bachs_payments_enabled)}
              disabled={!BACHS_ENABLED || !bachsInfo?.connected}
              onChange={(e) => persistSettingsPatch(
                { bachs_payments_enabled: e.target.checked },
                e.target.checked ? 'Bachs payments enabled on your microsite.' : 'Bachs payments disabled on your microsite.'
              )}
              className="w-4 h-4 accent-emerald-600"
            />
            Show “Pay now · M-Pesa” at microsite checkout
            {!BACHS_ENABLED && <span className="text-slate-400 font-semibold">(goes live once Bachs is activated)</span>}
          </label>

          {bachsInfo?.connected && (
            <p className="text-[11px] text-slate-500">
              Payout destination: {bachsInfo.payout_destination_status === 'approved' ? 'approved ✓' : 'not added yet'} · Automatic payouts: {bachsInfo.payout_schedule_status || 'daily (starts after destination is added)'} · Account: <span className="font-mono">{bachsInfo.account_id}</span>
            </p>
          )}

          {heldPayouts.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-black text-slate-900">Held payouts — completed orders waiting for release</p>
              {heldPayouts.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs">
                  <span className="font-bold text-slate-800">
                    Order #{h.ticket_number ?? '—'} · {h.order_status || ''} · Gross {h.currency} {Number(h.amount || 0).toLocaleString()} · Your share {h.seller_share_currency} {Number(h.seller_share_amount || 0).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    disabled={bachsBusy === `release-${h.order_id}`}
                    onClick={() => runBachsAction(`release-${h.order_id}`, () => bachsConnect('release_order_share', { order_id: h.order_id }), 'Share released to your Bachs balance.')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black disabled:opacity-50 inline-flex items-center gap-1"
                  >
                    {bachsBusy === `release-${h.order_id}` ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                    Release Share
                  </button>
                </div>
              ))}
              <p className="text-[11px] text-slate-500">Release only after the order is delivered/completed and the customer has the food.</p>
            </div>
          )}
        </div>
      )}

      {/* Paystack Online Payments (M-Pesa/Card checkout + payouts) */}
      {mode === 'payment-settings' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black text-slate-900">Paystack Online Payments (M-Pesa)</h3>
              <p className="text-xs text-slate-500">
                Customers pay by M-Pesa or card through a secure Paystack checkout on your microsite, settled in KES. The Paystack processing fee is deducted from your payout; ManiPOS platform fee is 0%. Your share is held safely and released after each order is completed, directly to your bank or M-Pesa number.
              </p>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${paystackInfo?.connected ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
              {paystackInfo === null ? 'Checking…' : paystackInfo.configured === false || paystackInfo.error === 'not_configured' ? 'Not configured yet' : paystackInfo.connected ? `Connected · ${paystackInfo.status || 'active'}` : 'Not connected'}
            </span>
          </div>

          {paystackInfo?.error && paystackInfo.error !== 'not_configured' && (
            <p className="text-xs text-rose-600 font-semibold">Paystack status could not be loaded: {paystackInfo.error}</p>
          )}

          {!paystackInfo?.connected && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className={labelCls}>Payout to</label>
                <select
                  value={paystackForm.type}
                  onChange={(e) => setPaystackForm((f) => ({ ...f, type: e.target.value }))}
                  className={inputCls}
                >
                  <option value="mobile_money">M-Pesa number</option>
                  <option value="nuban">Bank account</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Account holder name</label>
                <input
                  type="text"
                  value={paystackForm.account_name}
                  onChange={(e) => setPaystackForm((f) => ({ ...f, account_name: e.target.value }))}
                  placeholder="e.g. Pot of Jollof Ltd"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>{paystackForm.type === 'mobile_money' ? 'M-Pesa number' : 'Account number'}</label>
                <input
                  type="text"
                  value={paystackForm.account_number}
                  onChange={(e) => setPaystackForm((f) => ({ ...f, account_number: e.target.value }))}
                  placeholder={paystackForm.type === 'mobile_money' ? 'e.g. 0712345678' : 'e.g. 01300007469001'}
                  className={`${inputCls} font-mono`}
                />
              </div>
              {paystackForm.type === 'nuban' && (
                <div>
                  <label className={labelCls}>Bank code</label>
                  <input
                    type="text"
                    value={paystackForm.bank_code}
                    onChange={(e) => setPaystackForm((f) => ({ ...f, bank_code: e.target.value }))}
                    placeholder="Paystack bank code"
                    className={`${inputCls} font-mono`}
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {!paystackInfo?.connected && (
              <button
                type="button"
                disabled={Boolean(paystackBusy) || !PAYSTACK_ENABLED}
                onClick={() => runPaystackAction('add_recipient', async () => {
                  const res = await paystackConnect('resolve_account', { restaurant_id: restaurantId, ...paystackForm });
                  await paystackConnect('add_recipient', {
                    restaurant_id: restaurantId,
                    type: paystackForm.type,
                    account_name: res?.account_name || paystackForm.account_name,
                    account_number: paystackForm.account_number,
                    bank_code: paystackForm.bank_code,
                  });
                }, 'Payout destination saved. You can now enable Paystack on your microsite.')}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {paystackBusy === 'add_recipient' ? <Loader2 size={14} className="animate-spin" /> : <Building2 size={14} />}
                Add Payout Destination &amp; Connect
              </button>
            )}
            <button
              type="button"
              disabled={Boolean(paystackBusy) || !PAYSTACK_ENABLED}
              onClick={() => loadPaystack()}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 disabled:opacity-50"
            >
              Refresh Status
            </button>
          </div>

          <label className="flex items-center gap-2.5 text-xs font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.paystack_payments_enabled)}
              disabled={!PAYSTACK_ENABLED || !paystackInfo?.connected}
              onChange={(e) => persistSettingsPatch(
                { paystack_payments_enabled: e.target.checked },
                e.target.checked ? 'Paystack payments enabled on your microsite.' : 'Paystack payments disabled on your microsite.'
              )}
              className="w-4 h-4 accent-emerald-600"
            />
            Show “Pay now · M-Pesa” at microsite checkout (Paystack)
            {!PAYSTACK_ENABLED && <span className="text-slate-400 font-semibold">(goes live once Paystack is activated)</span>}
          </label>

          {paystackInfo?.connected && (
            <p className="text-[11px] text-slate-500">
              Payout destination: {paystackInfo.account_name || ''} {paystackInfo.account_number ? `· ${paystackInfo.account_number}` : ''}{paystackInfo.bank_name ? ` · ${paystackInfo.bank_name}` : ''} · Recipient: <span className="font-mono">{paystackInfo.recipient_code}</span>
            </p>
          )}

          {paystackHeld.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-black text-slate-900">Held payouts — completed orders waiting for release</p>
              {paystackHeld.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs">
                  <span className="font-bold text-slate-800">
                    Order #{h.ticket_number ?? '—'} · {h.order_status || ''} · Gross {h.currency} {Number(h.amount || 0).toLocaleString()} · Your share {h.seller_share_currency} {Number(h.seller_share_amount || 0).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    disabled={paystackBusy === `release-${h.order_id}`}
                    onClick={() => runPaystackAction(`release-${h.order_id}`, () => paystackConnect('release_order_share', { order_id: h.order_id }), 'Share release initiated to your payout destination.')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black disabled:opacity-50 inline-flex items-center gap-1"
                  >
                    {paystackBusy === `release-${h.order_id}` ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                    Release Share
                  </button>
                </div>
              ))}
              <p className="text-[11px] text-slate-500">Release only after the order is delivered/completed and the customer has the food.</p>
            </div>
          )}
        </div>
      )}

      {/* 3. Aggregator Channels & Per-Brand Commissions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
        <div>
          <h3 className="text-sm font-black text-slate-900">3. Aggregator Channels &amp; Per-Brand Commission Segments</h3>
          <p className="text-xs text-slate-500">
            Configure default aggregator commissions (Glovo, Uber Eats, Bolt Food, Microsite, WhatsApp) and segment commission rates per brand.
          </p>
        </div>
        <CostingAndCommissionsPanel
          restaurantId={restaurantId}
          brands={brands}
          items={menuItems}
          onDataUpdated={onSettingsUpdated}
        />
      </div>

      {/* Add/Edit Charge Drawer */}
      <SlideOverDrawer
        open={Boolean(chargeDrawer)}
        onClose={() => setChargeDrawer(null)}
        title={chargeDrawer?.id ? 'Edit Additional Charge' : 'New Additional Charge'}
        subtitle="Max 30 characters. Scoped dynamically on Web POS & Microsite."
      >
        {chargeDrawer && (
          <form onSubmit={handleSaveCharge} className="space-y-4">
            <div>
              <label className={labelCls}>Charge Name (Max 30 chars)</label>
              <input
                type="text"
                required
                maxLength={30}
                value={chargeDrawer.title}
                onChange={(e) => setChargeDrawer((p) => ({ ...p, title: e.target.value }))}
                placeholder="e.g. VAT 16% or Catering Levy"
                className={inputCls}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Calculation Type</label>
                <select
                  value={chargeDrawer.charge_type}
                  onChange={(e) => setChargeDrawer((p) => ({ ...p, charge_type: e.target.value }))}
                  className={inputCls}
                >
                  <option value="percent">Percentage (%)</option>
                  <option value="fixed">Fixed Amount (KES)</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Value</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={chargeDrawer.charge_value}
                  onChange={(e) => setChargeDrawer((p) => ({ ...p, charge_value: Number(e.target.value || 0) }))}
                  className={inputCls}
                />
              </div>
            </div>

            <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
              <span className="text-xs font-bold text-slate-800">Count as Tax Charge (exempts `Exclude from Tax` items)</span>
              <input
                type="checkbox"
                checked={Boolean(chargeDrawer.is_tax_charge)}
                onChange={(e) => setChargeDrawer((p) => ({ ...p, is_tax_charge: e.target.checked }))}
                className="rounded text-amber-700"
              />
            </label>

            <div>
              <label className={labelCls}>Order Methods Scope (leave empty for All)</label>
              <div className="flex flex-wrap gap-2">
                {ORDER_METHODS.map((om) => {
                  const checked = (chargeDrawer.order_methods || []).includes(om);
                  return (
                    <label key={om} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setChargeDrawer((p) => ({
                            ...p,
                            order_methods: checked
                              ? (p.order_methods || []).filter((x) => x !== om)
                              : [...(p.order_methods || []), om],
                          }))
                        }
                      />
                      {om}
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <label className={labelCls}>Payment Methods Scope (leave empty for All)</label>
              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-2 border border-slate-200 rounded-xl bg-slate-50">
                {tenders.map((t) => {
                  const checked = (chargeDrawer.payment_methods || []).includes(t.code);
                  return (
                    <label key={t.code} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setChargeDrawer((p) => ({
                            ...p,
                            payment_methods: checked
                              ? (p.payment_methods || []).filter((x) => x !== t.code)
                              : [...(p.payment_methods || []), t.code],
                          }))
                        }
                      />
                      {t.name}
                    </label>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black"
            >
              {saving ? 'Saving...' : 'Save Additional Charge'}
            </button>
          </form>
        )}
      </SlideOverDrawer>

      {/* Custom Tender Modal */}
      {customTenderModal && (
        <div className="fixed inset-0 z-[120] bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 w-full max-w-md space-y-4">
            <h3 className="text-base font-black text-slate-900">
              {customTenderModal.editIndex !== undefined ? 'Edit Payment Method' : 'Add Payment Method'}
            </h3>
            <div>
              <label className={labelCls}>Payment Name</label>
              <input
                type="text"
                value={customTenderModal.name}
                onChange={(e) => setCustomTenderModal((p) => ({ ...p, name: e.target.value }))}
                placeholder="e.g. MPESA TILL 5329489"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Payment Code</label>
              <input
                type="text"
                value={customTenderModal.code}
                onChange={(e) => setCustomTenderModal((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                placeholder="e.g. TILL_5329489"
                className={`${inputCls} font-mono`}
              />
            </div>
            <div className="flex gap-4">
              <label className="flex items-center gap-2 text-xs font-bold">
                <input
                  type="checkbox"
                  checked={customTenderModal.pos_enabled}
                  onChange={(e) => setCustomTenderModal((p) => ({ ...p, pos_enabled: e.target.checked }))}
                />
                Available on POS
              </label>
              <label className="flex items-center gap-2 text-xs font-bold">
                <input
                  type="checkbox"
                  checked={customTenderModal.microsite_enabled}
                  onChange={(e) => setCustomTenderModal((p) => ({ ...p, microsite_enabled: e.target.checked }))}
                />
                Available on Microsite
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCustomTenderModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (!customTenderModal.name.trim()) return;
                  const code = customTenderModal.code.trim() || customTenderModal.name.trim().toUpperCase().replace(/\s+/g, '_');
                  const { editIndex, ...rest } = customTenderModal;
                  const updatedRow = {
                    ...rest,
                    name: customTenderModal.name.trim(),
                    code,
                    is_custom: editIndex !== undefined ? Boolean(rest.is_custom) : true,
                  };
                  const nextTenders =
                    editIndex !== undefined
                      ? tenders.map((row, i) => (i === editIndex ? updatedRow : row))
                      : [...tenders, updatedRow];
                  setTenders(nextTenders);
                  setCustomTenderModal(null);
                  await persistSettingsPatch(
                    {
                      payment_tenders_config: nextTenders,
                      enabled_payment_methods: nextTenders.filter((t) => t.pos_enabled).map((t) => t.code),
                    },
                    editIndex !== undefined ? 'Payment method updated.' : 'New payment method added.'
                  );
                }}
                className="px-4 py-2 rounded-xl bg-amber-400 text-black text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {customTenderModal.editIndex !== undefined ? 'Save Payment Method' : 'Add & Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payout Frequency Modal */}
      {payoutFreqModal && (
        <div className="fixed inset-0 z-[120] bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 w-full max-w-sm space-y-4">
            <h3 className="text-base font-black text-slate-900">Edit Payout Frequency</h3>
            <div>
              <label className={labelCls}>Schedule</label>
              <select
                value={payout.frequency}
                onChange={(e) => setPayout((p) => ({ ...p, frequency: e.target.value }))}
                className={inputCls}
              >
                <option value="Daily">Daily</option>
                <option value="Weekly">Weekly</option>
                <option value="Monthly">Monthly</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Settlement Interval (Hours)</label>
              <input
                type="number"
                min="1"
                value={payout.interval_hours || 24}
                onChange={(e) => setPayout((p) => ({ ...p, interval_hours: Number(e.target.value || 24) }))}
                className={inputCls}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayoutFreqModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
