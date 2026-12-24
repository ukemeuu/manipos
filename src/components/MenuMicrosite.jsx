import React, { useState, useEffect, useRef } from 'react';
import { supabase, setTenantContext } from '../lib/supabase';
import { Clock, ShoppingCart, Search, Utensils, Award, CheckCircle, ArrowLeft, Loader2, Plus, Minus, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { recordQrScan } from '../lib/qrScanService';
import { loadTenant } from '../lib/tenantConfig';
import { GOOGLE_MAPS_API_KEY } from '../lib/googleMaps';
import { evaluateStoreOpenStatus } from '../lib/storeHours';
import { CustomerInstallButton } from './CustomerInstallBanner';
import { attachLineCosting, insertOrderItems, resolveChannelCommission } from '../lib/productCosting';
import { makeOrderIdempotencyKey, insertOrderWithIdempotency, ensureOrderItemsPersisted } from '../lib/orderIdempotency';
import { evaluatePromotionDiscount } from '../lib/promoEngine';

export const BRAND_CONFIGS = {
    'POT OF JOLLOF': {
        name: 'Pot of Jollof Kitchen',
        desc: '🥘 Signature Jollof rice, combos & classics',
        logo: '/jollof_logo.png',
        color: 'from-neutral-900 to-black'
    },
    'SAMAKI STREET': {
        name: 'Samaki Street',
        desc: '🐟 Whole Tilapia, Mackerel & fish specialties',
        logo: '/samaki_logo.jpg',
        color: 'from-neutral-900 to-black'
    },
    'CAFÉ SWAHILI': {
        name: 'Café Swahili',
        desc: '☕ Traditional Swahili breakfast, tea & coffee',
        logo: '/swahili_logo.png',
        color: 'from-neutral-900 to-black'
    },
    'LITTLE LAGOS': {
        name: 'Little Lagos',
        desc: '🍛 Traditional Nigerian soups, stews & swallows',
        logo: '/lagos_logo.png',
        color: 'from-neutral-900 to-black'
    }
};

export const hasCustomImage = (item) => {
    if (!item?.image_url) return false;
    const url = String(item.image_url).trim();
    if (url.startsWith("/menu_items") || url.includes("image_") || url.startsWith("/images/")) return false;
    if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:image/")) {
        return true;
    }
    return false;
};

export const getItemImage = (item) => {
    if (hasCustomImage(item)) {
        return item.image_url.trim();
    }
    return "/jollof_logo.png";
};

export const getBrandForItem = (item, fallbackBrand = null) => {
    if (!item) return fallbackBrand || 'General Restaurant';
    if (item.brand && item.brand.trim()) return item.brand.trim();
    if (item.brands && Array.isArray(item.brands) && item.brands.length > 0) return item.brands[0];
    return fallbackBrand || 'General Restaurant';
};

// Helper: check if item belongs to a brand (supports multi-brand arrays and strict POS brand assignment)
export const itemBelongsToBrand = (item, brand, tenantDefaultBrand = null) => {
    if (!brand || brand === 'All') return true;
    if (!item) return false;

    const targetBrandUpper = brand.trim().toUpperCase();

    // 1. Check multi-brand array first
    if (Array.isArray(item.brands) && item.brands.length > 0) {
        return item.brands.some(b => (b || '').trim().toUpperCase() === targetBrandUpper);
    }

    // 2. Check primary brand field
    if (item.brand && item.brand.trim()) {
        const itemBrandUpper = item.brand.trim().toUpperCase();
        if (itemBrandUpper === targetBrandUpper) return true;
        if (targetBrandUpper === 'POT OF JOLLOF' && (itemBrandUpper === 'MANIPOS' || itemBrandUpper.includes('JOLLOF'))) return true;
        return false;
    }

    // 3. Fallback for unassigned items: match tenant's default/only brand
    if (tenantDefaultBrand) {
        return targetBrandUpper === tenantDefaultBrand.trim().toUpperCase();
    }
    return targetBrandUpper === 'ALL' || targetBrandUpper === 'POT OF JOLLOF';
};

// Interactive Order Success & M-Pesa Payment Verification Modal Component
const MicrositeOrderSuccessModal = ({ orderSuccess, setOrderSuccess, whatsappSettings, tenantProfile }) => {
    const [copiedPaybill, setCopiedPaybill] = useState(false);
    const [copiedAccount, setCopiedAccount] = useState(false);
    const [inputMpesaCode, setInputMpesaCode] = useState(orderSuccess?.mpesaCode || '');
    const [isUpdating, setIsUpdating] = useState(false);

    const paybillNo = tenantProfile?.paybill || whatsappSettings?.paybill_number || '542542';
    const accountNo = tenantProfile?.account || whatsappSettings?.account_number || '992422';
    const whatsappPhone = tenantProfile?.whatsapp || tenantProfile?.phone || (orderSuccess?.brand === 'POT OF JOLLOF' ? '254795384140' : '254799034617');

    // Realtime WebSockets + 2s Polling Engine to automatically update customer screen when cashier accepts order
    useEffect(() => {
        if (!orderSuccess?.orderId) return;

        const checkOrderStatus = async () => {
            try {
                const { data, error } = await supabase
                    .from('pos_orders')
                    .select('id, status, payment_status')
                    .eq('id', orderSuccess.orderId)
                    .maybeSingle();

                if (data) {
                    const statusLower = (data.status || '').toLowerCase().trim();
                    const payStatusLower = (data.payment_status || '').toLowerCase().trim();

                    // If operator/cashier accepted order or confirmed payment
                    if (
                        payStatusLower === 'paid' ||
                        payStatusLower === 'approved' ||
                        payStatusLower === 'verified' ||
                        statusLower === 'accepted' ||
                        statusLower === 'preparing' ||
                        statusLower === 'in progress' ||
                        statusLower === 'in_progress' ||
                        statusLower === 'ready' ||
                        statusLower === 'completed' ||
                        statusLower === 'approved' ||
                        statusLower === 'processing'
                    ) {
                        setOrderSuccess(prev => prev ? ({ ...prev, stage: 'confirmed' }) : null);
                    } else if (statusLower === 'cancelled' || statusLower === 'declined' || statusLower === 'voided') {
                        setOrderSuccess(prev => prev ? ({ ...prev, stage: 'cancelled' }) : null);
                    }
                }
            } catch (e) {
                console.warn("Polling order status error:", e);
            }
        };

        // 1. Instant check on mount / state change
        checkOrderStatus();

        // 2. High-frequency 2-second polling interval
        const pollInterval = setInterval(checkOrderStatus, 2000);

        // 3. Realtime Supabase Subscription
        const channel = supabase
            .channel(`microsite_order_status_${orderSuccess.orderId}`)
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'pos_orders',
                    filter: `id=eq.${orderSuccess.orderId}`
                },
                (payload) => {
                    checkOrderStatus();
                }
            )
            .subscribe();

        return () => {
            clearInterval(pollInterval);
            supabase.removeChannel(channel);
        };
    }, [orderSuccess?.orderId, setOrderSuccess]);

    const handleCancelOrder = async () => {
        if (!window.confirm("Are you sure you want to cancel this order?")) return;
        setIsUpdating(true);
        try {
            await supabase
                .from('pos_orders')
                .update({ status: 'Cancelled', payment_status: 'Cancelled' })
                .eq('id', orderSuccess.orderId);
        } catch (e) {
            console.error("Cancel error:", e);
        } finally {
            setIsUpdating(false);
            setOrderSuccess(null);
        }
    };

    const handleMarkPaid = async () => {
        setIsUpdating(true);
        const code = inputMpesaCode.trim().toUpperCase();
        try {
            await supabase
                .from('pos_orders')
                .update({
                    payment_status: 'pending_verification',
                    notes: code ? `[M-Pesa Code: ${code}] ${orderSuccess.notes || ''}` : orderSuccess.notes
                })
                .eq('id', orderSuccess.orderId);
        } catch (e) {
            console.error("Mark paid error:", e);
        } finally {
            setIsUpdating(false);
        }

        setOrderSuccess(prev => ({
            ...prev,
            stage: 'verifying',
            mpesaCode: code
        }));
    };

    const stage = orderSuccess?.stage || 'payment_instructions';

    return (
        <div className="min-h-screen bg-gray-950/80 backdrop-blur-md text-gray-900 flex items-center justify-center p-4 z-50 fixed inset-0 overflow-y-auto">
            <motion.div 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="max-w-md w-full bg-white border border-gray-200 rounded-[2.5rem] p-6 sm:p-8 text-center shadow-2xl relative overflow-hidden my-auto"
            >
                {/* Order Ticket Header Badge */}
                <div className="mb-4">
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-900 bg-amber-100 border border-amber-300 px-3.5 py-1 rounded-full inline-block shadow-xs">
                        Order Ticket #{orderSuccess.ticketNumber}
                    </span>
                </div>

                {/* STAGE 1: Paybill No, Account No, Cancel & Mark Paid Buttons */}
                {stage === 'payment_instructions' && (
                    <div className="space-y-5">
                        <div>
                            <h2 className="text-2xl font-black text-gray-950 tracking-tight">Complete Payment</h2>
                            <p className="text-xs text-gray-500 mt-1 font-medium">Please send M-Pesa payment to submit your delivery order to the kitchen.</p>
                        </div>

                        {/* Bill Total Card */}
                        <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 flex justify-between items-center text-left">
                            <div>
                                <span className="text-[10px] font-black uppercase tracking-widest text-gray-400 block">Total Amount Due</span>
                                <span className="text-2xl font-black text-black font-mono">KES {orderSuccess.total.toLocaleString()}</span>
                            </div>
                            <span className="px-2.5 py-1 bg-amber-500/10 text-amber-700 border border-amber-500/20 text-[10px] font-black uppercase rounded-lg">
                                Pending M-Pesa
                            </span>
                        </div>

                        {/* Delivery Destination Badge */}
                        {orderSuccess.diningOption === "Delivery" && (orderSuccess.deliveryAddress || orderSuccess.notes) && (
                            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 text-left space-y-1 shadow-xs">
                                <div className="flex items-center gap-1.5 text-[9px] font-black uppercase text-amber-900 tracking-wider">
                                    <span>🛵</span>
                                    <span>Delivery Destination:</span>
                                </div>
                                <p className="text-xs font-bold text-gray-900 leading-snug">
                                    {orderSuccess.deliveryAddress || (orderSuccess.notes?.match(/Delivery Address:\s*([^\n]*)/)?.[1]) || "Delivery order"}
                                </p>
                            </div>
                        )}

                        {/* Paybill & Account Number Card */}
                        <div className="bg-amber-50/70 border-2 border-amber-300/50 rounded-2xl p-4 text-left space-y-3">
                            <div className="flex items-center justify-between bg-white border border-amber-200 rounded-xl p-3 shadow-xs">
                                <div>
                                    <span className="text-[9px] font-black uppercase text-gray-400 block tracking-widest">M-Pesa Paybill</span>
                                    <span className="text-xl font-black text-black font-mono">{paybillNo}</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        navigator.clipboard.writeText(paybillNo);
                                        setCopiedPaybill(true);
                                        setTimeout(() => setCopiedPaybill(false), 2000);
                                    }}
                                    className="px-3 py-1.5 bg-black hover:bg-neutral-800 text-white text-[10px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-xs"
                                >
                                    {copiedPaybill ? '✓ Copied' : 'Copy Paybill'}
                                </button>
                            </div>

                            <div className="flex items-center justify-between bg-white border border-amber-200 rounded-xl p-3 shadow-xs">
                                <div>
                                    <span className="text-[9px] font-black uppercase text-gray-400 block tracking-widest">Account Number</span>
                                    <span className="text-xl font-black text-black font-mono">{accountNo}</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        navigator.clipboard.writeText(accountNo);
                                        setCopiedAccount(true);
                                        setTimeout(() => setCopiedAccount(false), 2000);
                                    }}
                                    className="px-3 py-1.5 bg-black hover:bg-neutral-800 text-white text-[10px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-xs"
                                >
                                    {copiedAccount ? '✓ Copied' : 'Copy Account'}
                                </button>
                            </div>

                            {/* Optional Confirmation Code Field */}
                            <div className="pt-1">
                                <label className="text-[9px] font-black text-gray-500 uppercase tracking-wider block mb-1">M-Pesa Confirmation Code (Optional)</label>
                                <input
                                    type="text"
                                    placeholder="e.g. QGH8912X4"
                                    value={inputMpesaCode}
                                    onChange={(e) => setInputMpesaCode(e.target.value.toUpperCase())}
                                    className="w-full bg-white border border-gray-300 rounded-xl py-2 px-3 text-xs font-mono font-bold uppercase text-gray-900 focus:outline-none focus:border-black"
                                />
                            </div>
                        </div>

                        {/* Two Action Buttons: Cancel vs Mark Paid */}
                        <div className="grid grid-cols-2 gap-3 pt-1">
                            <button
                                type="button"
                                disabled={isUpdating}
                                onClick={handleCancelOrder}
                                className="w-full py-3.5 bg-red-50 hover:bg-red-100 border border-red-200 text-red-600 font-black text-xs uppercase tracking-wider rounded-xl transition-all disabled:opacity-50 cursor-pointer text-center"
                            >
                                ❌ Cancel Order
                            </button>

                            <button
                                type="button"
                                disabled={isUpdating}
                                onClick={handleMarkPaid}
                                className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg shadow-emerald-600/20 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5 text-center"
                            >
                                {isUpdating ? <Loader2 size={14} className="animate-spin" /> : '✅ Mark Paid'}
                            </button>
                        </div>
                    </div>
                )}

                {/* STAGE 2: Verifying Payment + Share Confirmation Code to WhatsApp */}
                {stage === 'verifying' && (
                    <div className="space-y-5">
                        <div className="relative w-20 h-20 mx-auto flex items-center justify-center my-2">
                            <div className="absolute inset-0 bg-amber-400/20 rounded-full animate-ping"></div>
                            <div className="relative w-16 h-16 bg-amber-500 text-white rounded-full flex items-center justify-center border-4 border-white shadow-xl">
                                <Loader2 className="animate-spin" size={32} />
                            </div>
                        </div>

                        <div>
                            <h2 className="text-2xl font-black text-gray-950 tracking-tight">Verifying Your Payment...</h2>
                            <p className="text-xs text-gray-500 mt-1 font-medium max-w-xs mx-auto">
                                Waiting for cashier/waiter to verify your payment and accept your order to the kitchen.
                            </p>
                        </div>

                        <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 text-left space-y-2">
                            <div className="flex justify-between items-center text-xs">
                                <span className="text-gray-400 font-bold uppercase tracking-wider">Order Ticket</span>
                                <span className="font-mono font-black text-black text-sm">#{orderSuccess.ticketNumber}</span>
                            </div>
                            <div className="flex justify-between items-center text-xs">
                                <span className="text-gray-400 font-bold uppercase tracking-wider">Total Amount</span>
                                <span className="font-mono font-black text-emerald-600 text-sm">KES {orderSuccess.total.toLocaleString()}</span>
                            </div>
                            {orderSuccess.mpesaCode && (
                                <div className="flex justify-between items-center text-xs pt-1.5 border-t border-gray-200">
                                    <span className="text-gray-400 font-bold uppercase tracking-wider">M-Pesa Code</span>
                                    <span className="font-mono font-black text-black bg-amber-100 px-2 py-0.5 rounded text-xs">{orderSuccess.mpesaCode}</span>
                                </div>
                            )}
                            {orderSuccess.diningOption === "Delivery" && (orderSuccess.deliveryAddress || orderSuccess.notes) && (
                                <div className="text-xs pt-2 border-t border-gray-200 text-left">
                                    <span className="text-[9px] font-black uppercase text-gray-400 block tracking-wider">🛵 Delivery Address</span>
                                    <span className="font-bold text-gray-900 leading-snug block mt-0.5">
                                        {orderSuccess.deliveryAddress || (orderSuccess.notes?.match(/Delivery Address:\s*([^\n]*)/)?.[1]) || "Delivery order"}
                                    </span>
                                </div>
                            )}
                        </div>

                        {/* Share Confirmation Code to WhatsApp Button */}
                        <a
                            href={`https://wa.me/${whatsappPhone}?text=${encodeURIComponent(
                                `Hello Pot of Jollof! I have sent M-Pesa payment of KES ${orderSuccess.total.toLocaleString()} for Order #${orderSuccess.ticketNumber}${orderSuccess.mpesaCode ? ` (M-Pesa Code: ${orderSuccess.mpesaCode})` : ''}. Please verify and accept my order!`
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2"
                        >
                            📲 Share Confirmation Code to WhatsApp
                        </a>

                        <button
                            type="button"
                            onClick={handleCancelOrder}
                            className="text-xs text-red-500 hover:text-red-700 font-bold underline cursor-pointer"
                        >
                            Cancel order request
                        </button>
                    </div>
                )}

                {/* STAGE 3: Payment Successful & Accepted */}
                {stage === 'confirmed' && (
                    <div className="space-y-5">
                        <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto border-4 border-emerald-200 shadow-xl my-2">
                            <CheckCircle size={44} className="animate-bounce" />
                        </div>

                        <div>
                            <h2 className="text-2xl font-black text-emerald-950 tracking-tight">Payment Successful! 🎉</h2>
                            <p className="text-xs text-gray-500 mt-1 font-medium max-w-xs mx-auto">
                                Payment verified by cashier! Your order is accepted & sent to the kitchen.
                            </p>
                        </div>

                        {orderSuccess.diningOption === "Delivery" && (orderSuccess.deliveryAddress || orderSuccess.notes) && (
                            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-left shadow-xs">
                                <span className="text-[9px] font-black uppercase text-emerald-800 tracking-wider block">🛵 Delivering to:</span>
                                <span className="text-xs font-bold text-gray-900 mt-0.5 block">
                                    {orderSuccess.deliveryAddress || (orderSuccess.notes?.match(/Delivery Address:\s*([^\n]*)/)?.[1])}
                                </span>
                            </div>
                        )}

                        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-5 text-left space-y-3">
                            <span className="text-[10px] font-black uppercase text-emerald-800 tracking-widest block text-center">Live Order Status</span>
                            <div className="flex items-center justify-between text-[11px] font-bold text-emerald-950">
                                <span className="flex items-center gap-1 text-emerald-700">✓ Paid</span>
                                <span className="text-emerald-300">➔</span>
                                <span className="flex items-center gap-1 text-emerald-800 animate-pulse">🍳 Cooking</span>
                                <span className="text-emerald-300">➔</span>
                                <span className="text-gray-400">🛵 Delivery</span>
                            </div>
                        </div>

                        <button
                            onClick={() => setOrderSuccess(null)}
                            className="w-full py-4 bg-black hover:bg-neutral-850 text-white font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg cursor-pointer"
                        >
                            Back to Menu
                        </button>
                    </div>
                )}

                {/* STAGE 4: Cancelled */}
                {stage === 'cancelled' && (
                    <div className="space-y-4">
                        <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto border-2 border-red-200 my-2">
                            <X size={32} />
                        </div>
                        <h2 className="text-xl font-black text-gray-900">Order Cancelled</h2>
                        <p className="text-xs text-gray-500">This order was cancelled. You can place a new order anytime.</p>
                        <button
                            onClick={() => setOrderSuccess(null)}
                            className="w-full py-3.5 bg-black text-white font-black text-xs uppercase rounded-xl"
                        >
                            Back to Menu
                        </button>
                    </div>
                )}
            </motion.div>
        </div>
    );
};

export function MenuMicrosite({ onBack, onBrowseRestaurants, onStaffLogin, onAdminLogin, defaultBrand, tenantSlug = 'potofjollof' }) {
    const [menu, setMenu] = useState([]);
    const [categories, setCategories] = useState(['All']);
    const [tenantProfile, setTenantProfile] = useState(null);
    // Brands derived from live menu data — never hardcoded per-tenant
    const [menuBrands, setMenuBrands] = useState([]); // e.g. ['POT OF JOLLOF', 'SAMAKI STREET']
    const [activeBrand, setActiveBrand] = useState(() => {
        if (defaultBrand) return defaultBrand;
        return 'All';
    });
    const [activeCategory, setActiveCategory] = useState('All');

    const [searchQuery, setSearchQuery] = useState('');
    const [cart, setCart] = useState([]);
    const [cartOpen, setCartOpen] = useState(false);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const submitInFlightRef = useRef(false);
    const draftIdempotencyKeyRef = useRef(null);
    const createdOrderRef = useRef(null);

    useEffect(() => {
        if (cart.length === 0) {
            draftIdempotencyKeyRef.current = null;
            createdOrderRef.current = null;
        }
    }, [cart.length]);
    // Restaurant ID captured from menu rows — required so orders appear in the POS dashboard
    const [restaurantId, setRestaurantId] = useState(null);
    
    // Checkout form state
    const [customerName, setCustomerName] = useState('');
    const [userTypedName, setUserTypedName] = useState(false);
    const [diningOption, setDiningOption] = useState('Dine-in'); // 'Dine-in', 'Takeaway', or 'Delivery'
    const [deliveryAddress, setDeliveryAddress] = useState('');
    const [tableNumber, setTableNumber] = useState('');
    const [notes, setNotes] = useState('');
    
    // Guest CRM states
    const [guestUser, setGuestUser] = useState(null);
    const [loginInput, setLoginInput] = useState(''); // email or phone
    const [showLoginPanel, setShowLoginPanel] = useState(false);
    const [regFirstName, setRegFirstName] = useState('');
    const [regLastName, setRegLastName] = useState('');
    const [regAddress, setRegAddress] = useState('');
    const [regPhone, setRegPhone] = useState('');
    const [regEmail, setRegEmail] = useState('');
    const [isRegistering, setIsRegistering] = useState(false);
    const [guestLoading, setGuestLoading] = useState(false);
    const [pastOrders, setPastOrders] = useState([]);
    const [availableDiscounts, setAvailableDiscounts] = useState([]);
    const [showHistory, setShowHistory] = useState(false);
    const [accountOpen, setAccountOpen] = useState(false);
    
    // Promo/Discount states
    const [promoCode, setPromoCode] = useState('');
    const [appliedDiscount, setAppliedDiscount] = useState(null); // { code, type, value, min_order_amount }
    const [promoError, setPromoError] = useState('');
    const [promoSuccess, setPromoSuccess] = useState('');
    const [redeemLoyaltyPoints, setRedeemLoyaltyPoints] = useState(false);
    
    // Order success state
    const [orderSuccess, setOrderSuccess] = useState(null); // Will hold { ticketNumber, total, brand, items, diningOption, deliveryAddress }

    // WhatsApp bot & geocoding states
    const [whatsappSettings, setWhatsappSettings] = useState({
        paybill_number: '542542',
        account_number: '992422',
        base_delivery_fee: 100,
        base_delivery_distance: 3,
        delivery_fee_per_km: 85, // 85 KES per km
        packaging_fee: 50,
        store_lat: -1.2921,
        store_lng: 36.7901
    });
    const [calculatedDeliveryFee, setCalculatedDeliveryFee] = useState(0);
    const [calculatedDistance, setCalculatedDistance] = useState(null);
    const [isGeocoding, setIsGeocoding] = useState(false);
    const [geocodingError, setGeocodingError] = useState('');
    const [addressSuggestions, setAddressSuggestions] = useState([]);
    const [isSearchingAddress, setIsSearchingAddress] = useState(false);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const selectedAddressRef = useRef(false);


    const guestStorageKey = `manipos_guest_${tenantSlug || 'default'}`;
    const menuCacheKey = `manipos_menu_cache_${tenantSlug || 'default'}`;

    const fetchDiscounts = async (explicitRid = null) => {
        try {
            const targetRid = explicitRid || restaurantId || tenantProfile?.id || null;
            let query = supabase
                .from("pos_discounts")
                .select("*")
                .eq("is_active", true);
            if (targetRid) {
                query = query.eq("restaurant_id", targetRid);
            }
            const { data, error } = await query.order("created_at", { ascending: false });
            if (!error && data) {
                setAvailableDiscounts(data);
                const autoPromo = data.find((d) => d.use_custom_code === false && d.is_active !== false);
                if (autoPromo) {
                    setAppliedDiscount((prev) => prev || ({
                        ...autoPromo,
                        type: autoPromo.type || 'percentage',
                        value: Number(autoPromo.value ?? autoPromo.discount_percent ?? autoPromo.discount_amount ?? 0),
                        min_order_amount: Number(autoPromo.min_order_amount) || 0,
                    }));
                }
            }
        } catch (e) {
            console.warn("Discounts load notice:", e);
        }
    };

    const fetchPastOrders = async (guestId, currentGuest) => {
        try {
            let orders = [];
            const targetGuest = currentGuest || guestUser;
            const gid = guestId || targetGuest?.id;

            // 1. Query by guest_id if present
            if (gid) {
                const { data: byGuestId } = await supabase
                    .from("pos_orders")
                    .select(`
                        id,
                        ticket_number,
                        created_at,
                        dining_option,
                        total_amount,
                        delivery_address,
                        status,
                        payment_status,
                        payment_method,
                        notes,
                        pos_order_items (
                            id,
                            item_name,
                            quantity,
                            price,
                            instructions
                        )
                    `)
                    .eq("guest_id", gid)
                    .order("created_at", { ascending: false });
                if (byGuestId) orders = [...orders, ...byGuestId];
            }

            // 2. Query by phone or name to link any previous orders
            const phone = targetGuest?.phone;
            const firstName = targetGuest?.first_name;
            if (phone || (firstName && firstName.length > 1)) {
                let nameQuery = supabase
                    .from("pos_orders")
                    .select(`
                        id,
                        ticket_number,
                        created_at,
                        dining_option,
                        total_amount,
                        delivery_address,
                        status,
                        payment_status,
                        payment_method,
                        notes,
                        pos_order_items (
                            id,
                            item_name,
                            quantity,
                            price,
                            instructions
                        )
                    `)
                    .order("created_at", { ascending: false })
                    .limit(25);

                if (firstName) {
                    nameQuery = nameQuery.ilike("customer_name", `%${firstName}%`);
                }
                const { data: byName } = await nameQuery;
                if (byName) {
                    const existingIds = new Set(orders.map(o => o.id));
                    byName.forEach(o => {
                        if (!existingIds.has(o.id)) {
                            orders.push(o);
                            existingIds.add(o.id);
                        }
                    });
                }
            }

            orders.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            setPastOrders(orders);
        } catch (e) {
            console.error("Error fetching past orders:", e);
        }
    };

    useEffect(() => {
        let cancelled = false;
        loadTenant(tenantSlug).then((t) => {
            if (!cancelled && t) {
                setTenantProfile(t);
                if (t.id) {
                    setRestaurantId(prev => prev || t.id);
                    fetchMenu(t.id);
                    fetchDiscounts(t.id);
                }
                document.title = `${t.name || 'Restaurant'} | Order Online & Digital Menu`;
            }
        }).catch(e => console.warn('Could not load tenant in microsite:', e));
        return () => { cancelled = true; };
    }, [tenantSlug]);

    useEffect(() => {
        document.title = `${tenantProfile?.name || 'Restaurant'} | Order Online & Digital Menu`;
        fetchMenu();
        fetchDiscounts();

        // Track QR Code Scan on digital menu landing
        try {
            recordQrScan({
                qr_code_id: 'menu_qr',
                qr_label: `${tenantProfile?.name || 'Restaurant'} Digital Menu`,
                destination_url: window.location.href,
                channel: 'Digital Menu QR'
            });
        } catch (e) {}
        
        // Fetch WhatsApp channel delivery configs if available
        const fetchWaSettings = async () => {
            try {
                const targetRid = restaurantId || tenantProfile?.id || null;
                let waQuery = supabase
                    .from('pos_channels')
                    .select('*')
                    .eq('name', 'whatsapp');
                if (targetRid) waQuery = waQuery.eq('restaurant_id', targetRid);
                const { data, error } = await waQuery.maybeSingle();
                if (data) {
                    setWhatsappSettings({
                        paybill_number: data.paybill_number || '542542',
                        account_number: data.account_number || '992422',
                        base_delivery_fee: data.base_delivery_fee ?? 100,
                        base_delivery_distance: data.base_delivery_distance ?? 3,
                        delivery_fee_per_km: data.delivery_fee_per_km ?? 50,
                        packaging_fee: data.packaging_fee ?? 50,
                        store_lat: data.store_lat ?? -1.2921,
                        store_lng: data.store_lng ?? 36.7901
                    });
                }
            } catch (err) {
                console.error("Error fetching whatsapp settings:", err);
            }
        };
        fetchWaSettings();

        // Restore guest session or auto login from URL query parameter ?phone= or ?table=
        const urlParams = new URLSearchParams(window.location.search);
        const queryPhone = urlParams.get('phone');
        const queryTable = urlParams.get('table') || urlParams.get('t') || urlParams.get('table_number');
        
        if (queryTable) {
            setDiningOption('Dine-in');
            const cleanTable = queryTable.toLowerCase().startsWith('table') ? queryTable : `Table ${queryTable}`;
            setTableNumber(cleanTable);
            // Clear any old delivery guest session so table orders don't inherit another person's name
            localStorage.removeItem(guestStorageKey);
            localStorage.removeItem('mute_kitchens_guest');
            setGuestUser(null);
            setCustomerName('');
            setUserTypedName(false);
        } else if (queryPhone) {
            const cleanPhone = queryPhone.trim().replace('+', '');
            (async () => {
                try {
                    const activeRid = restaurantId || tenantProfile?.id || (await loadTenant(tenantSlug).catch(() => null))?.id || null;
                    if (!activeRid) return;
                    const { data: guestData, error: guestErr } = await supabase
                        .from('guests')
                        .select('id, first_name, last_name, phone, email, loyalty_points, visit_count, lifetime_spend')
                        .eq('restaurant_id', activeRid)
                        .eq('phone', cleanPhone)
                        .maybeSingle();
                    
                    if (guestErr) throw guestErr;
                    
                    if (guestData) {
                        setGuestUser(guestData);
                        setCustomerName(`${guestData.first_name || ''} ${guestData.last_name || ''}`.trim());
                        if (guestData.delivery_address) {
                            setDeliveryAddress(guestData.delivery_address);
                        }
                        localStorage.setItem(guestStorageKey, JSON.stringify(guestData));
                        fetchPastOrders(guestData.id);
                    } else {
                        // Create guest record if not exists
                        const { data: newGuest, error: createErr } = await supabase
                            .from('guests')
                            .insert({
                                ...(activeRid ? { restaurant_id: activeRid } : {}),
                                first_name: 'Guest',
                                last_name: '(WhatsApp)',
                                phone: cleanPhone,
                                email: `${cleanPhone}@whatsapp.manipos`,
                                total_spend: 0,
                                total_visits: 0
                            })
                            .select()
                            .single();
                        
                        if (createErr) throw createErr;
                        if (newGuest) {
                            setGuestUser(newGuest);
                            setCustomerName(`${newGuest.first_name || ''} ${newGuest.last_name || ''}`.trim());
                            localStorage.setItem(guestStorageKey, JSON.stringify(newGuest));
                            fetchPastOrders(newGuest.id);
                        }
                    }
                } catch (e) {
                    console.error('Error during auto-login phone search:', e);
                }
            })();
        } else {
            // Restore guest session if exists
            try {
                const saved = localStorage.getItem(guestStorageKey)
                    || (tenantSlug === 'potofjollof' ? localStorage.getItem('mute_kitchens_guest') : null);
                if (saved) {
                    const parsed = JSON.parse(saved);
                    if (!restaurantId || !parsed.restaurant_id || parsed.restaurant_id === restaurantId) {
                        setGuestUser(parsed);
                        if (parsed.delivery_address) {
                            setDeliveryAddress(parsed.delivery_address);
                        }
                        fetchPastOrders(parsed.id);
                    }
                }
            } catch (e) {
                console.error('Error loading guest session:', e);
            }
        }

        // Real-time subscription to update menu availability instantly
        const menuSubscription = supabase
            .channel('pos_menu_changes')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'pos_menu' },
                () => {
                    fetchMenu();
                }
            )
            .subscribe();

        return () => {
            supabase.removeChannel(menuSubscription);
        };
    }, []);

    // 1. Preload / Ensure Google Maps JS SDK is active
    useEffect(() => {
        if (window.google && window.google.maps) return;
        const scriptId = 'google-maps-js-sdk';
        if (document.getElementById(scriptId)) return;

        const script = document.createElement('script');
        script.id = scriptId;
        script.src = `https://maps.googleapis.com/maps/api/js?key=${GOOGLE_MAPS_API_KEY}&libraries=places`;
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
    }, []);

    // 2. High-speed Client-side Geocode Helper (Under 50ms)
    const geocodeAddress = async (query, placeId = null) => {
        if (!query || !query.trim()) return null;
        const cleanQuery = query.trim();

        // A. If Google Maps JS SDK Geocoder is available (Ultra-fast ~25ms)
        if (window.google && window.google.maps && window.google.maps.Geocoder) {
            try {
                const geocoder = new window.google.maps.Geocoder();
                const reqParam = placeId ? { placeId } : { address: cleanQuery.toLowerCase().includes('kenya') ? cleanQuery : `${cleanQuery}, Nairobi, Kenya` };
                
                const result = await new Promise((resolve) => {
                    geocoder.geocode(reqParam, (results, status) => {
                        if (status === 'OK' && results && results[0]) {
                            resolve({
                                lat: results[0].geometry.location.lat(),
                                lon: results[0].geometry.location.lng(),
                                display_name: results[0].formatted_address,
                                provider: 'Google Places'
                            });
                        } else {
                            resolve(null);
                        }
                    });
                });
                if (result) return result;
            } catch (e) {
                console.warn('Google JS Geocoder error:', e);
            }
        }

        // B. Single Fast Fallback Fetch with 1.2s timeout (prevents long hanging loops)
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 1200);
            const firstPart = cleanQuery.split(',')[0].trim();
            const res = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(firstPart + ', Nairobi, Kenya')}&format=json&limit=1`, {
                signal: controller.signal,
                headers: { 'User-Agent': 'ManiPOS-Microsite/1.0' }
            });
            clearTimeout(timeoutId);
            if (res.ok) {
                const data = await res.json();
                if (data && data.length > 0) {
                    return {
                        lat: parseFloat(data[0].lat),
                        lon: parseFloat(data[0].lon),
                        display_name: data[0].display_name,
                        provider: 'Maps'
                    };
                }
            }
        } catch (err) {}

        return null;
    };

    // Google Places API Geocoding & Distance-Based Delivery Fee Engine
    useEffect(() => {
        if (diningOption !== 'Delivery' || !deliveryAddress.trim() || deliveryAddress.length < 2) {
            setCalculatedDistance(null);
            setCalculatedDeliveryFee(0);
            return;
        }

        setIsGeocoding(true);
        setGeocodingError('');

        // Ultra responsive 150ms debounce for distance calculation
        const delayDebounceFn = setTimeout(async () => {
            try {
                const geoResult = await geocodeAddress(deliveryAddress);
                
                if (geoResult) {
                    setGeocodingError('');
                    const lat = geoResult.lat;
                    const lon = geoResult.lon;
                    
                    // Haversine distance from Pot of Jollof Store
                    const R = 6371; // km
                    const lat1 = whatsappSettings.store_lat || -1.2921;
                    const lon1 = whatsappSettings.store_lng || 36.8219;
                    const lat2 = lat;
                    const lon2 = lon;
                    
                    const dLat = (lat2 - lat1) * Math.PI / 180;
                    const dLon = (lon2 - lon1) * Math.PI / 180;
                    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                              Math.sin(dLon/2) * Math.sin(dLon/2);
                    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
                    // Apply Nairobi road factor multiplier (1.25x for driving routes)
                    const distance = Math.round((R * c * 1.25) * 10) / 10;
                    
                    setCalculatedDistance(distance);
                    
                    // Calculate Delivery Fee
                    let fee = whatsappSettings.base_delivery_fee || 150;
                    const baseDist = whatsappSettings.base_delivery_distance || 3;
                    if (distance > baseDist) {
                        const extraDistance = distance - baseDist;
                        fee += extraDistance * (whatsappSettings.delivery_fee_per_km || 40);
                    }
                    setCalculatedDeliveryFee(Math.max(0, Math.round(fee)));
                } else {
                    setGeocodingError("Address location calculated via estimated zone.");
                    setCalculatedDeliveryFee((whatsappSettings.base_delivery_fee || 150) + 50);
                }
            } catch (err) {
                console.error("Geocoding failed:", err);
                setCalculatedDeliveryFee((whatsappSettings.base_delivery_fee || 150) + 50);
            } finally {
                setIsGeocoding(false);
            }
        }, 150);

        return () => clearTimeout(delayDebounceFn);
    }, [deliveryAddress, diningOption, whatsappSettings]);

    // Ultra-fast Real-time Address Autocomplete lookup via Google Places API + Komoot Photon fallback
    useEffect(() => {
        if (selectedAddressRef.current) {
            selectedAddressRef.current = false;
            setAddressSuggestions([]);
            setShowSuggestions(false);
            return;
        }

        if (diningOption !== 'Delivery' || !deliveryAddress.trim() || deliveryAddress.length < 2) {
            setAddressSuggestions([]);
            setShowSuggestions(false);
            return;
        }

        setIsSearchingAddress(true);
        // Instant 50ms debounce for typing responsiveness
        const debounceTimer = setTimeout(async () => {
            try {
                const cleanQuery = deliveryAddress.trim();
                let suggestions = [];

                // 1. Google Places Autocomplete Service (Client-side, ~20ms)
                if (window.google && window.google.maps && window.google.maps.places) {
                    try {
                        const service = new window.google.maps.places.AutocompleteService();
                        const googleRes = await new Promise((resolve) => {
                            service.getPlacePredictions(
                                {
                                    input: cleanQuery,
                                    componentRestrictions: { country: 'ke' }
                                },
                                (predictions, status) => {
                                    if (status === 'OK' && predictions && predictions.length > 0) {
                                        resolve(predictions.map(p => ({
                                            display_name: p.description,
                                            place_id: p.place_id,
                                            provider: 'Google Places'
                                        })));
                                    } else {
                                        console.warn("Google Places Autocomplete status:", status);
                                        resolve([]);
                                    }
                                }
                            );
                        });
                        if (googleRes && googleRes.length > 0) {
                            suggestions = googleRes;
                        }
                    } catch (gErr) {
                        console.warn("Google Places JS error:", gErr);
                    }
                }

                // 2. High-speed Fallback 1: Photon Komoot API (Instant Elastic Search index)
                if (!suggestions || suggestions.length === 0) {
                    try {
                        const controller = new AbortController();
                        const timeoutId = setTimeout(() => controller.abort(), 1200);
                        const photonRes = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(cleanQuery + ' Nairobi Kenya')}&limit=5`, {
                            signal: controller.signal
                        });
                        clearTimeout(timeoutId);
                        
                        if (photonRes.ok) {
                            const pData = await photonRes.json();
                            if (pData && pData.features && pData.features.length > 0) {
                                suggestions = pData.features.map(f => {
                                    const props = f.properties;
                                    const name = props.name || props.street || cleanQuery;
                                    const city = props.city || props.county || 'Nairobi';
                                    return {
                                        display_name: `${name}, ${city}, Kenya`,
                                        lat: f.geometry.coordinates[1],
                                        lon: f.geometry.coordinates[0],
                                        provider: 'Maps'
                                    };
                                });
                            }
                        }
                    } catch (e) {}
                }

                // 3. Fallback 2: OpenStreetMap Nominatim API
                if (!suggestions || suggestions.length === 0) {
                    try {
                        const controller = new AbortController();
                        const timeoutId = setTimeout(() => controller.abort(), 1200);
                        let res = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(cleanQuery + ', Kenya')}&format=json&limit=5&countrycodes=ke`, {
                            signal: controller.signal,
                            headers: { 'User-Agent': 'ManiPOS-Microsite/1.0' }
                        });
                        clearTimeout(timeoutId);
                        if (res.ok) {
                            const osmData = await res.json();
                            suggestions = (osmData || []).map(item => ({
                                display_name: item.display_name,
                                lat: item.lat,
                                lon: item.lon,
                                provider: 'Maps'
                            }));
                        }
                    } catch (e) {}
                }

                setAddressSuggestions(suggestions || []);
                setShowSuggestions((suggestions && suggestions.length > 0) ? true : false);
            } catch(err) {
                console.error("Address autocomplete search failed:", err);
                setAddressSuggestions([]);
            } finally {
                setIsSearchingAddress(false);
            }
        }, 50);

        return () => clearTimeout(debounceTimer);
    }, [deliveryAddress, diningOption]);

    const handleSelectAddressSuggestion = async (suggestion) => {
        const formatted = suggestion.display_name;
        selectedAddressRef.current = true;
        setDeliveryAddress(formatted);
        setAddressSuggestions([]);
        setShowSuggestions(false);

        // Instant Geocode by Place ID or Address
        const geoResult = await geocodeAddress(formatted, suggestion.place_id || null);
        if (geoResult) {
            const lat2 = geoResult.lat;
            const lon2 = geoResult.lon;
            const lat1 = whatsappSettings.store_lat || -1.2921;
            const lon1 = whatsappSettings.store_lng || 36.8219;

            const dLat = (lat2 - lat1) * Math.PI / 180;
            const dLon = (lon2 - lon1) * Math.PI / 180;
            const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                      Math.sin(dLon/2) * Math.sin(dLon/2);
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
            const distance = Math.round((6371 * c * 1.25) * 10) / 10; // in km

            setCalculatedDistance(distance);

            let fee = whatsappSettings.base_delivery_fee || 150;
            const baseDist = whatsappSettings.base_delivery_distance || 3;
            if (distance > baseDist) {
                const extraDistance = distance - baseDist;
                fee += extraDistance * (whatsappSettings.delivery_fee_per_km || 40);
            }
            setCalculatedDeliveryFee(Math.max(0, Math.round(fee)));
        }
    };

    const fetchMenu = async (explicitRid = null) => {
        // Instant load from tenant-scoped localStorage cache for 0ms initial load
        try {
            const cachedMenu = localStorage.getItem(menuCacheKey);
            if (cachedMenu) {
                const parsed = JSON.parse(cachedMenu);
                if (parsed && parsed.length > 0) {
                    setMenu(parsed);
                    setLoading(false);
                }
            }
        } catch(e) {}

        try {
            const targetRid = explicitRid || restaurantId || tenantProfile?.id || null;
            let menuQuery = supabase
                .from('pos_menu')
                .select('*')
                .eq('is_available', true);
            if (targetRid) {
                menuQuery = menuQuery.eq('restaurant_id', targetRid);
            }
            const { data, error } = await menuQuery.order('name', { ascending: true });

            if (error) throw error;
            const validData = (data || []).filter(item => item.show_on_microsite !== false && !item.name.toUpperCase().includes('DELIVERY FEE'));
            setMenu(validData);
            // Capture restaurant_id from the first menu item so orders are tagged correctly
            const rid = validData[0]?.restaurant_id || targetRid || null;
            if (rid) setRestaurantId(rid);

            // Derive distinct brands from live menu data — never show another tenant's brands
            const rawBrands = [...new Set(
                validData
                    .map(item => (item.brand || '').trim().toUpperCase())
                    .filter(Boolean)
            )];
            setMenuBrands(rawBrands);
            // Auto-select: skip brand picker if only 0 or 1 distinct brand in the menu
            if (rawBrands.length <= 1) {
                setActiveBrand(rawBrands[0] || 'All');
            } else {
                setActiveBrand(prev => prev === 'All' ? 'All' : prev);
            }
            try {
                localStorage.setItem(menuCacheKey, JSON.stringify(validData));
            } catch(e) {}

            // Extract unique categories and respect custom category order
            let savedOrder = [];
            try {
                const rawOrder = localStorage.getItem('poj_category_order');
                if (rawOrder) savedOrder = JSON.parse(rawOrder);
            } catch(e) {}

            const rawCats = [...new Set((data || []).map(item => item.category).filter(Boolean))];
            const sortedCats = [];
            savedOrder.forEach(c => {
                if (rawCats.includes(c)) sortedCats.push(c);
            });
            rawCats.forEach(c => {
                if (!sortedCats.includes(c)) sortedCats.push(c);
            });

            setCategories(['All', ...sortedCats]);

        } catch (err) {
            console.error('Error loading menu:', err);
        } finally {
            setLoading(false);
        }
    };

    // Filter menu items
    const filteredMenu = menu.filter(item => {
        const matchesBrand = activeBrand === 'All' || itemBelongsToBrand(item, activeBrand);
        const matchesCategory = activeCategory === 'All' || item.category === activeCategory;
        const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                            (item.description && item.description.toLowerCase().includes(searchQuery.toLowerCase()));
        return matchesBrand && matchesCategory && matchesSearch;
    });

    const visibleCategories = React.useMemo(() => {
        if (activeBrand === 'All') return categories;
        const brandItems = menu.filter(item => itemBelongsToBrand(item, activeBrand));
        const brandCatNames = new Set(brandItems.map(item => item.category));
        return ['All', ...categories.filter(cat => cat !== 'All' && brandCatNames.has(cat))];
    }, [menu, categories, activeBrand]);

    useEffect(() => {
        setActiveCategory('All');
    }, [activeBrand]);

    const handleGuestLoginOrRegister = async (e) => {
        e.preventDefault();
        if (!loginInput.trim()) return;
        setGuestLoading(true);
        try {
            const input = loginInput.trim().toLowerCase();
            const isEmail = input.includes('@');
            
            // Try fetching existing guest scoped strictly by tenant
            const activeRid = restaurantId || tenantProfile?.id || null;
            if (!activeRid) {
                throw new Error('Store identity is still loading. Please try again in a moment.');
            }
            let query = supabase
                .from('guests')
                .select('id, first_name, last_name, phone, email, loyalty_points, visit_count, lifetime_spend')
                .eq('restaurant_id', activeRid);
            if (isEmail) {
                query = query.eq('email', input);
            } else {
                query = query.eq('phone', input);
            }
            
            const { data: existingGuests, error: fetchErr } = await query;
            if (fetchErr) throw fetchErr;
            
            if (existingGuests && existingGuests.length > 0) {
                // Welcome back existing user!
                const guest = existingGuests[0];
                setGuestUser(guest);
                setCustomerName(`${guest.first_name || ''} ${guest.last_name || ''}`.trim());
                if (guest.delivery_address) {
                    setDeliveryAddress(guest.delivery_address);
                }
                localStorage.setItem(guestStorageKey, JSON.stringify(guest));
                fetchPastOrders(guest.id);
                setShowLoginPanel(false);
                setLoginInput('');
                setIsRegistering(false);
                alert(`Welcome back, ${guest.first_name}!`);
            } else {
                // No account found. If not yet in registration mode, transition to it
                if (!isRegistering) {
                    setIsRegistering(true);
                    setRegFirstName('');
                    setRegLastName('');
                    setRegAddress('');
                    if (isEmail) {
                        setRegEmail(input);
                        setRegPhone('');
                    } else {
                        setRegPhone(input);
                        setRegEmail('');
                    }
                    alert("No registered account found. Enter details below to create your account!");
                } else {
                    // Save new user registration details
                    if (!regFirstName.trim() || !regPhone.trim()) {
                        alert("First Name and Phone Number are required to register.");
                        setGuestLoading(false);
                        return;
                    }
                    
                    const newGuestPayload = {
                        ...(activeRid ? { restaurant_id: activeRid } : {}),
                        first_name: regFirstName.trim(),
                        last_name: regLastName.trim(),
                        phone: regPhone.trim(),
                        email: regEmail.trim() ? regEmail.trim().toLowerCase() : null,
                        delivery_address: regAddress.trim() || null
                    };
                    
                    const { data: newGuest, error: insertErr } = await supabase
                        .from('guests')
                        .insert([newGuestPayload])
                        .select()
                        .single();
                        
                    if (insertErr) throw insertErr;
                    
                    setGuestUser(newGuest);
                    setCustomerName(`${newGuest.first_name || ''} ${newGuest.last_name || ''}`.trim());
                    if (newGuest.delivery_address) {
                        setDeliveryAddress(newGuest.delivery_address);
                    }
                    localStorage.setItem(guestStorageKey, JSON.stringify(newGuest));
                    fetchPastOrders(newGuest.id);
                    setShowLoginPanel(false);
                    setLoginInput('');
                    setIsRegistering(false);
                    alert(`Account registered successfully! Welcome, ${newGuest.first_name}!`);
                }
            }
        } catch (err) {
            alert('Operation failed: ' + err.message);
        } finally {
            setGuestLoading(false);
        }
    };
    
    const handleGuestLogout = () => {
        localStorage.removeItem(guestStorageKey);
        localStorage.removeItem('mute_kitchens_guest');
        setGuestUser(null);
        setCustomerName('');
        setDeliveryAddress('');
        alert('You have logged out.');
    };

    const handleReorder = (pastOrder) => {
        const newCartItems = [];
        const itemsList = pastOrder.pos_order_items || [];
        itemsList.forEach(pastItem => {
            // Find matching available menu item by name (case-insensitive)
            const menuItem = menu.find(m => m.name.toLowerCase() === pastItem.item_name.toLowerCase());
            if (menuItem) {
                newCartItems.push({
                    ...menuItem,
                    quantity: pastItem.quantity,
                    instructions: pastItem.instructions || ''
                });
            }
        });
        if (newCartItems.length === 0) {
            alert("Sorry, none of the items in this past order are currently available on the menu.");
            return;
        }
        setCart(newCartItems);
        setCartOpen(true);
        alert(`${newCartItems.length} item(s) from your past order have been added to your cart!`);
    };

    const cartTotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);

    const savedAddresses = React.useMemo(() => {
        const addresses = new Set();
        // Add the current guest user's profile address if set
        if (guestUser && guestUser.delivery_address) {
            addresses.add(guestUser.delivery_address.trim());
        }
        // Extract from past orders
        pastOrders.forEach(o => {
            if (o.notes && o.notes.includes('Delivery Address:')) {
                const match = o.notes.match(/Delivery Address:\s*([^\n]+)/);
                if (match && match[1]) {
                    addresses.add(match[1].trim());
                }
            }
        });
        return Array.from(addresses);
    }, [pastOrders, guestUser]);

    // Active Free Delivery Offer Auto-Evaluator
    const activeFreeDeliveryOffer = React.useMemo(() => {
        return availableDiscounts.find(d => d.type === "free_delivery" && d.is_active);
    }, [availableDiscounts]);

    const freeDeliveryThreshold = activeFreeDeliveryOffer?.min_order_amount || 0;
    const freeDeliveryMaxRadius = activeFreeDeliveryOffer?.value || 0;

    const isFreeDeliveryEligible = React.useMemo(() => {
        if (!activeFreeDeliveryOffer) return false;
        const meetsSpend = cartTotal >= freeDeliveryThreshold;
        const meetsRadius = !freeDeliveryMaxRadius || freeDeliveryMaxRadius <= 0 || (calculatedDistance === null || calculatedDistance <= freeDeliveryMaxRadius);
        return meetsSpend && meetsRadius;
    }, [activeFreeDeliveryOffer, cartTotal, freeDeliveryThreshold, freeDeliveryMaxRadius, calculatedDistance]);

    const handleApplyPromoCode = async (e) => {
        if (e) e.preventDefault();
        if (!promoCode.trim()) return;
        setPromoError("");
        setPromoSuccess("");
        try {
            // Find active discount by exact code or base code (e.g. LUNCH20 matching LUNCH20[ITEMS:Jollof Lunch Box S])
            const { data: allActive, error } = await supabase
                .from("pos_discounts")
                .select("*")
                .eq("is_active", true);

            if (error) throw error;

            const inputCode = promoCode.trim().toUpperCase();
            const data = (allActive || []).find(d => {
                const clean = d.code.replace(/\[ITEMS:.*\]/, "").trim().toUpperCase();
                return clean === inputCode || d.code.trim().toUpperCase() === inputCode;
            });
                
            if (error) throw error;
            
            if (!data) {
                setPromoError("Invalid or expired promo code.");
                setAppliedDiscount(null);
                return;
            }
            
            if (cartTotal < (data.min_order_amount || 0)) {
                setPromoError(`Minimum spend for this code is KES ${data.min_order_amount.toLocaleString()}`);
                setAppliedDiscount(null);
                return;
            }

            const targetItems = data.code.match(/\[ITEMS:(.*)\]/)?.[1]?.split(",").map(s => s.trim().toLowerCase()) || [];
            if (targetItems.length > 0) {
                const hasMatchingItem = cart.some(ci => 
                    targetItems.some(target => ci.name?.toLowerCase().includes(target) || target.includes(ci.name?.toLowerCase()))
                );
                if (!hasMatchingItem) {
                    setPromoError(`This promo only applies to: ${targetItems.join(", ")}. Add qualifying items to your cart first.`);
                    setAppliedDiscount(null);
                    return;
                }
            }

            if (data.type === "free_delivery" && data.value > 0 && calculatedDistance && calculatedDistance > data.value) {
                setPromoError(`Free delivery promo is capped at ${data.value} km radius (your distance is ${calculatedDistance.toFixed(1)} km)`);
                setAppliedDiscount(null);
                return;
            }

            if (data.type === "bogof" && cart.length === 0) {
                setPromoError("Please add items to your cart to activate Buy 1 Get 1 Free!");
                setAppliedDiscount(null);
                return;
            }
            
            setAppliedDiscount(data);
            let successMsg = "";
            if (data.type === "percentage") successMsg = `${data.value}% discount applied!`;
            else if (data.type === "fixed") successMsg = `KES ${data.value.toLocaleString()} discount applied!`;
            else if (data.type === "bogof") successMsg = "🎉 Buy 1 Get 1 Free (BOGOF) applied!";
            else if (data.type === "free_delivery") successMsg = "🚚 Free Delivery promo applied!";
            else successMsg = "Promo code applied successfully!";
            setPromoSuccess(successMsg);
        } catch (err) {
            setPromoError("Failed to validate code: " + err.message);
            setAppliedDiscount(null);
        }
    };

    // Loyalty points & 15-order milestone rewards engine
    const totalGuestOrders = (guestUser?.visit_count || pastOrders.length || 0);
    const redeemedRewardsAmount = React.useMemo(() => {
        if (!guestUser?.notes) return 0;
        const match = guestUser.notes.match(/\[RedeemedRewards:(\d+)\]/);
        return match ? parseInt(match[1]) : 0;
    }, [guestUser]);

    const earnedRewardsTotal = Math.floor(totalGuestOrders / 15) * 50;
    const availableLoyaltyBalance = Math.max(0, earnedRewardsTotal - redeemedRewardsAmount);
    const ordersUntilNextReward = 15 - (totalGuestOrders % 15);
    const loyaltyProgressPercent = Math.round(((totalGuestOrders % 15) / 15) * 100);
    const loyaltyDiscountAmount = (redeemLoyaltyPoints && availableLoyaltyBalance >= 50) ? Math.min(cartTotal, 50) : 0;

    const discountAmount = React.useMemo(() => {
        if (!appliedDiscount) return 0;

        if (appliedDiscount.type === "bogof") {
            if (cart.length === 0) return 0;
            const cheapest = cart.slice().sort((a, b) => a.price - b.price)[0];
            return cheapest ? cheapest.price : 0;
        }
        if (appliedDiscount.type === "free_delivery") {
            return 0; // Handled directly in deliveryFeeAmount
        }

        const evalRes = evaluatePromotionDiscount({
            promo: appliedDiscount,
            subtotal: cartTotal,
            deliveryFee: calculatedDeliveryFee,
            grandTotalBeforePromo: cartTotal + calculatedDeliveryFee,
            diningOption: diningOption === "Delivery" ? "Delivery" : diningOption === "Dine-in" ? "Dine In" : "Pickup",
            paymentMethod: "Paid to App",
            items: cart,
        });
        return evalRes.valid ? evalRes.discountAmount : 0;
    }, [cartTotal, appliedDiscount, cart, diningOption, calculatedDeliveryFee]);

    const deliveryFeeAmount = React.useMemo(() => {
        if (diningOption !== "Delivery") return 0;
        if (isFreeDeliveryEligible || appliedDiscount?.type === "free_delivery") return 0;
        return calculatedDeliveryFee;
    }, [diningOption, isFreeDeliveryEligible, appliedDiscount, calculatedDeliveryFee]);

    const packagingFeeAmount = (diningOption === "Takeaway" || diningOption === "Delivery") 
        ? (whatsappSettings?.packaging_fee || 50)
        : 0;
    const finalTotal = Math.max(0, cartTotal - discountAmount - loyaltyDiscountAmount + packagingFeeAmount + deliveryFeeAmount);

    // Cart operations
    const addToCart = (item) => {
        setCart(prev => {
            const existing = prev.find(i => i.id === item.id);
            if (existing) {
                return prev.map(i => i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i);
            }
            return [...prev, { ...item, quantity: 1, instructions: '' }];
        });
    };

    const updateQuantity = (itemId, delta) => {
        setCart(prev => prev.map(item => {
            if (item.id === itemId) {
                const newQty = item.quantity + delta;
                return newQty > 0 ? { ...item, quantity: newQty } : item;
            }
            return item;
        }).filter(item => item.quantity > 0));
    };

    const updateItemInstructions = (itemId, text) => {
        setCart(prev => prev.map(item => 
            item.id === itemId ? { ...item, instructions: text } : item
        ));
    };

    const removeFromCart = (itemId) => {
        setCart(prev => prev.filter(item => item.id !== itemId));
    };

    const storeStatus = evaluateStoreOpenStatus({
        storeClosed: Boolean(tenantProfile?.storeClosed),
        nextOpeningAt: tenantProfile?.nextOpeningAt || null,
        openingHours: tenantProfile?.hours || [],
        timezone: tenantProfile?.timezone || 'Africa/Nairobi',
    });

    const handleSubmitOrder = async (e) => {
        e.preventDefault();
        if (!storeStatus.isOpen) {
            alert(`Store is currently closed and not accepting orders.${storeStatus.nextOpenLabel ? ` (${storeStatus.nextOpenLabel})` : ''}`);
            return;
        }
        if (cart.length === 0 || submitInFlightRef.current) return;

        let activeDeliveryAddress = (deliveryAddress || "").trim();
        // Smart fallback: if Delivery is selected and user typed location in the top box
        if (diningOption === "Delivery" && !activeDeliveryAddress && customerName.trim()) {
            activeDeliveryAddress = customerName.trim();
        }

        if (diningOption === "Delivery" && !activeDeliveryAddress) {
            alert("Please specify your Delivery Address.");
            return;
        }

        submitInFlightRef.current = true;
        setSubmitting(true);
        try {
            // Determine active table if Dine-in
            let assignedTable = tableNumber || '';
            if (diningOption === 'Dine-in' && !assignedTable) {
                try {
                    const { data: openOrders } = await supabase
                        .from('pos_orders')
                        .select('customer_name')
                        .not('status', 'in', '("completed","cancelled","voided","Completed","Cancelled","Voided")')
                        .in('dining_option', ['Dine Inn', 'Dine-in'])
                        .limit(20);
                    
                    const occupiedTables = new Set(
                        (openOrders || []).map(o => (o.customer_name || '').trim().toLowerCase())
                    );
                    
                    const allTables = [
                        'Table 1', 'Table 2', 'Table 3', 'Table 4', 'Table 5', 'Table 6',
                        'Table 7', 'Table 8', 'Table 9', 'Table 10', 'Table 11', 'Table 12'
                    ];
                    
                    const vacantTable = allTables.find(table => !occupiedTables.has(table.toLowerCase()));
                    assignedTable = vacantTable || 'Table 1';
                } catch (e) {
                    assignedTable = 'Table 1';
                }
            }

            // Build order payload
            const promoNoteText = appliedDiscount ? `\n[Promo Applied: ${appliedDiscount.code} (-KES ${discountAmount.toLocaleString()})]` : "";
            const loyaltyNoteText = loyaltyDiscountAmount > 0 ? `\n[Loyalty Reward: -KES ${loyaltyDiscountAmount} (15-Order Milestone)]` : "";

            let finalCustomerName = '';
            if (diningOption === 'Dine-in') {
                const activeTable = assignedTable || 'Table 1';
                finalCustomerName = (userTypedName && customerName.trim()) 
                    ? `${activeTable} (${customerName.trim()})`
                    : activeTable;
            } else {
                finalCustomerName = (userTypedName && customerName.trim())
                    ? customerName.trim()
                    : (guestUser ? `${guestUser.first_name || ''} ${guestUser.last_name || ''}`.trim() : (customerName.trim() || 'Online Guest'));
            }

            const finalNotes = diningOption === "Delivery"
                ? (notes.trim() ? `Delivery Address: ${activeDeliveryAddress}\nNotes: ${notes.trim()}${promoNoteText}${loyaltyNoteText}` : `Delivery Address: ${activeDeliveryAddress}${promoNoteText}${loyaltyNoteText}`)
                : (notes.trim() ? `${notes.trim()}${promoNoteText}` : (promoNoteText + loyaltyNoteText).trim());

            if (!draftIdempotencyKeyRef.current) {
                draftIdempotencyKeyRef.current = makeOrderIdempotencyKey();
            }

            const orderItemsSnapshot = cart.map((item) => ({
                item_name: item.name,
                quantity: item.quantity,
                price: item.price,
                instructions: item.instructions || null,
            }));
            if (diningOption === 'Delivery' && calculatedDeliveryFee > 0) {
                orderItemsSnapshot.push({
                    item_name: 'Delivery Fee',
                    quantity: 1,
                    price: calculatedDeliveryFee,
                    instructions: calculatedDistance ? `Distance: ${calculatedDistance.toFixed(1)} km` : 'Geocoded Delivery',
                });
            }
            if ((diningOption === 'Takeaway' || diningOption === 'Delivery') && (whatsappSettings?.packaging_fee || 50) > 0) {
                orderItemsSnapshot.push({
                    item_name: 'Package Fee',
                    quantity: 1,
                    price: whatsappSettings?.packaging_fee || 50,
                    instructions: 'Packaging Fee',
                });
            }

            const orderPayload = {
                customer_name: finalCustomerName,
                dining_option: diningOption,
                order_channel: "Online",
                sales_channel: "Microsite",
                payment_method: "I&M - PAYBILL No",
                payment_status: "Pending",
                status: "Pending",
                total_amount: finalTotal,
                discount: discountAmount + loyaltyDiscountAmount,
                cashier_name: "Self-Service Microsite",
                brand: activeBrand === "All" ? (cart.length > 0 ? getBrandForItem(cart[0], tenantProfile?.name) : (tenantProfile?.name || "General Restaurant")) : activeBrand,
                delivery_fee: diningOption === "Delivery" ? deliveryFeeAmount : 0,
                delivery_address: diningOption === "Delivery" ? activeDeliveryAddress : null,
                guest_id: guestUser ? guestUser.id : null,
                idempotency_key: draftIdempotencyKeyRef.current,
                items: orderItemsSnapshot,
                notes: finalNotes,
                ...(restaurantId ? { restaurant_id: restaurantId } : {})
            };

            if (restaurantId) {
                setTenantContext(restaurantId);
            }

            // 1. Insert order header (idempotent: retries of the same cart never create a duplicate row)
            let orderData = createdOrderRef.current;
            if (!orderData?.id) {
                const insertRes = await insertOrderWithIdempotency(supabase, orderPayload);
                if (insertRes.error) throw insertRes.error;
                orderData = insertRes.data;
                if (orderData?.id) {
                    createdOrderRef.current = orderData;
                }
            }

            // 2. Insert order items
            const itemPayloads = attachLineCosting(cart.map(item => ({
                order_id: orderData.id,
                item_name: item.name,
                quantity: item.quantity,
                price: item.price,
                instructions: item.instructions || null,
                status: 'Pending',
                cost_price: Number(item.cost_price) || 0,
                cogs_percent: Number(item.cogs_percent) || 0,
                commission_percent: Number(item.commission_percent) || 0,
            })), {
                baseCogsPercent: Number(tenantProfile?.baseCogsPercent) || 0,
                commissionPercent: resolveChannelCommission(
                    tenantProfile?.channelCommissions || [],
                    'Microsite',
                    (tenantProfile?.name || 'MANIPOS').toUpperCase()
                ),
            });

            // Automatically append calculated delivery fee line item
            if (diningOption === 'Delivery' && calculatedDeliveryFee > 0) {
                itemPayloads.push({
                    order_id: orderData.id,
                    item_name: 'Delivery Fee',
                    quantity: 1,
                    price: calculatedDeliveryFee,
                    instructions: calculatedDistance ? `Distance: ${calculatedDistance.toFixed(1)} km` : 'Geocoded Delivery',
                    status: 'Pending'
                });
            }

            // Automatically append packaging fee line item
            if ((diningOption === 'Takeaway' || diningOption === 'Delivery') && (whatsappSettings?.packaging_fee || 50) > 0) {
                itemPayloads.push({
                    order_id: orderData.id,
                    item_name: 'Package Fee',
                    quantity: 1,
                    price: whatsappSettings?.packaging_fee || 50,
                    instructions: 'Packaging Fee',
                    status: 'Pending'
                });
            }

            const { error: itemsError } = await ensureOrderItemsPersisted(
                supabase,
                orderData.id,
                itemPayloads,
                insertOrderItems
            );

            if (itemsError) throw itemsError;

            draftIdempotencyKeyRef.current = null;
            createdOrderRef.current = null;

            // 3. Immediately display success modal to user (sub-second feedback)
            if (guestUser) {
                fetchPastOrders(guestUser.id, guestUser);
            }
            setOrderSuccess({
                orderId: orderData.id,
                ticketNumber: orderData.ticket_number,
                total: finalTotal,
                brand: activeBrand === 'All' ? (cart.length > 0 ? getBrandForItem(cart[0], tenantProfile?.name) : (tenantProfile?.name || 'General Restaurant')) : activeBrand,
                items: cart.map(i => `${i.quantity}x ${i.name}${i.instructions ? ` (${i.instructions})` : ''}`).join('\n'),
                diningOption: diningOption,
                deliveryAddress: diningOption === 'Delivery' ? deliveryAddress : '',
                notes: finalNotes,
                stage: 'payment_instructions',
                mpesaCode: ''
            });
            setCart([]);
            setCartOpen(false);
            setPromoCode('');
            setAppliedDiscount(null);
            setPromoError('');
            setPromoSuccess('');
            if (!guestUser) {
                setCustomerName('');
                setDeliveryAddress('');
            }
            setTableNumber('');
            setNotes('');

            // 4. Non-blocking Background CRM & Analytics Update
            if (guestUser) {
                (async () => {
                    try {
                        const newVisits = (guestUser.visit_count || 0) + 1;
                        const newSpend = parseFloat(guestUser.lifetime_spend || 0) + finalTotal;
                        
                        const activeRid = restaurantId || tenantProfile?.id || null;
                        if (activeRid) {
                            await supabase
                                .from('guests')
                                .update({
                                    visit_count: newVisits,
                                    lifetime_spend: newSpend,
                                    delivery_address: deliveryAddress.trim() || guestUser.delivery_address
                                })
                                .eq('id', guestUser.id)
                                .eq('restaurant_id', activeRid);
                        }
                        
                        await supabase
                            .from('guest_visits')
                            .insert([{
                                guest_id: guestUser.id,
                                spend: cartTotal,
                                table_number: diningOption === 'Dine-in' ? (tableNumber || 'Table 1') : '',
                                notes: `Order #${orderData.ticket_number} via Microsite`
                            }]);
                        
                        const updatedGuest = {
                            ...guestUser,
                            visit_count: newVisits,
                            lifetime_spend: newSpend,
                            delivery_address: deliveryAddress.trim() || guestUser.delivery_address
                        };
                        localStorage.setItem('mute_kitchens_guest', JSON.stringify(updatedGuest));
                        setGuestUser(updatedGuest);
                    } catch (e) {
                        console.warn('Background CRM sync note:', e);
                    }
                })();
            }
         } catch (err) {
            alert('Failed to place order: ' + err.message);
        } finally {
            submitInFlightRef.current = false;
            setSubmitting(false);
        }
    };

    if (orderSuccess) {
        return (
            <MicrositeOrderSuccessModal 
                orderSuccess={orderSuccess} 
                setOrderSuccess={setOrderSuccess} 
                whatsappSettings={whatsappSettings} 
                tenantProfile={tenantProfile}
            />
        );
    }

    const handleExitMenu = () => {
        if (tenantProfile?.website) {
            window.location.href = tenantProfile.website;
        } else if (tenantSlug === 'potofjollof' || window.location.hostname.includes("potofjollof")) {
            window.location.href = "https://potofjollof.co.ke";
        } else if (onBack) {
            onBack();
        } else {
            window.location.href = "/";
        }
    };

    const activeBrandConfig = BRAND_CONFIGS[activeBrand] || {
        name: tenantProfile?.name || 'Restaurant Menu',
        desc: tenantProfile?.description || tenantProfile?.tagline || 'Explore our menu and place your orders directly to our chefs from your phone.',
        logo: tenantProfile?.logo || '/manipos_logo.png',
        color: 'from-neutral-900 to-black'
    };

    return (
        <div className="min-h-screen bg-gray-50 text-gray-900 flex flex-col font-sans select-none">
            {/* Top Deals Announcement Bar - Only active when promos are active */}
            {availableDiscounts.filter(d => d.is_active).length > 0 && (
                <div className="bg-amber-400 text-slate-950 px-4 py-2 text-xs font-black flex items-center justify-between shadow-sm z-30 shrink-0">
                    <div className="flex items-center gap-2 mx-auto tracking-tight">
                        <span className="animate-bounce">🎁</span>
                        <span>
                            {availableDiscounts.find(d => d.is_active && d.type === "free_delivery") ? (
                                <>FREE Delivery on orders over KES {(availableDiscounts.find(d => d.is_active && d.type === "free_delivery").min_order_amount || 1500).toLocaleString()}! • Code: <strong className="font-mono bg-black text-amber-300 px-1.5 py-0.5 rounded text-[10px] uppercase">{availableDiscounts.find(d => d.is_active && d.type === "free_delivery").code}</strong></>
                            ) : availableDiscounts.filter(d => d.is_active)[0].type === "percentage" ? (
                                <>{availableDiscounts.filter(d => d.is_active)[0].value}% OFF! • Code: <strong className="font-mono bg-black text-amber-300 px-1.5 py-0.5 rounded text-[10px] uppercase">{availableDiscounts.filter(d => d.is_active)[0].code}</strong></>
                            ) : availableDiscounts.filter(d => d.is_active)[0].type === "bogof" ? (
                                <>Buy 1 Get 1 Free (BOGOF)! • Code: <strong className="font-mono bg-black text-amber-300 px-1.5 py-0.5 rounded text-[10px] uppercase">{availableDiscounts.filter(d => d.is_active)[0].code}</strong></>
                            ) : (
                                <>Save KES {availableDiscounts.filter(d => d.is_active)[0].value.toLocaleString()} on orders over KES {(availableDiscounts.filter(d => d.is_active)[0].min_order_amount || 1500).toLocaleString()}! • Code: <strong className="font-mono bg-black text-amber-300 px-1.5 py-0.5 rounded text-[10px] uppercase">{availableDiscounts.filter(d => d.is_active)[0].code}</strong></>
                            )}
                        </span>
                    </div>
                </div>
            )}

            {!storeStatus.isOpen && (
                <div className="bg-rose-600 text-white px-4 py-2.5 text-center text-xs sm:text-sm font-bold flex flex-wrap items-center justify-center gap-2 z-30 shrink-0">
                    <span>Store Closed — Not accepting online orders right now.</span>
                    {storeStatus.nextOpenLabel && (
                        <span className="bg-black/25 px-2.5 py-0.5 rounded-full text-[11px]">
                            {storeStatus.nextOpenLabel}
                        </span>
                    )}
                </div>
            )}

            {/* Visual Brand Header Banner */}
            <div className={`relative h-44 md:h-52 bg-gradient-to-r ${activeBrandConfig.color} flex flex-col justify-end p-6 md:p-8 shrink-0 overflow-hidden transition-all duration-300`}>
                {/* Abstract Glowing Backdrop */}
                <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=800&q=80')] bg-cover bg-center mix-blend-overlay opacity-10"></div>
                <div className="absolute inset-0 bg-gradient-to-t from-[#0d0e12] via-transparent to-black/30"></div>

                {/* Visual Header Navigation Buttons */}
                <div className="absolute left-4 top-4 md:left-6 md:top-6 z-20 flex items-center gap-2">
                    <button
                        type="button"
                        onClick={handleExitMenu}
                        className="flex items-center gap-1.5 px-3 py-1 bg-black/40 hover:bg-black/70 border border-white/20 rounded-xl text-[9px] font-black uppercase tracking-wider text-gray-200 hover:text-white transition-all shadow-md cursor-pointer backdrop-blur-md"
                    >
                        <ArrowLeft size={11} /> Exit Menu
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            if (onBrowseRestaurants) {
                                onBrowseRestaurants();
                            } else {
                                window.location.href = 'https://order.manipos.com/';
                            }
                        }}
                        className="flex items-center gap-1 px-3 py-1 bg-black/40 hover:bg-black/70 border border-white/20 rounded-xl text-[9px] font-black uppercase tracking-wider text-amber-300 hover:text-white transition-all shadow-md cursor-pointer backdrop-blur-md"
                    >
                        <span className="sm:hidden">All</span><span className="hidden sm:inline">All Restaurants</span>
                    </button>
                </div>

                <div className="absolute right-4 top-4 md:right-6 md:top-6 z-20 flex items-center gap-2">
                    <CustomerInstallButton
                        label="Get App"
                        appName="Order Food Online"
                        className="flex items-center gap-1 px-3 py-1 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all shadow-md cursor-pointer"
                    />
                    <button
                        type="button"
                        onClick={() => setAccountOpen(true)}
                        className="flex items-center gap-1.5 px-3 py-1 bg-black/40 hover:bg-black/70 border border-white/20 rounded-xl text-[9px] font-black uppercase tracking-wider text-gray-200 hover:text-white transition-all shadow-md cursor-pointer backdrop-blur-md"
                    >
                        👤 {guestUser ? guestUser.first_name : "Log In"}
                    </button>
                </div>

                <div className="relative z-10 max-w-6xl mx-auto w-full flex flex-col items-center justify-center text-center gap-2">
                    {activeBrand !== 'All' && (
                        <div className="w-12 h-12 md:w-16 md:h-16 rounded-full overflow-hidden bg-black/30 border border-white/10 flex items-center justify-center shrink-0 shadow-md">
                            <img src={activeBrandConfig.logo} alt={activeBrandConfig.name} className="w-full h-full object-contain bg-white" onError={(e) => { e.target.style.display = 'none'; }} />
                        </div>
                    )}
                    <div>
                        <div className="flex items-center justify-center gap-2 mb-1">
                            <Utensils size={14} className="text-orange-400" />
                            <span className="text-[9px] font-black uppercase tracking-widest bg-black/40 text-orange-400 px-2 py-0.5 rounded-md">Self-Service</span>
                        </div>
                        <h1 className="text-xl md:text-2xl font-black tracking-tight text-white uppercase">{activeBrandConfig.name}</h1>
                        <p className="text-xs text-gray-300 font-medium mt-0.5">{activeBrandConfig.desc}</p>
                    </div>
                </div>
            </div>

            {activeBrand === 'All' && menuBrands.length > 1 ? (
                /* Brand Selection Landing Page — built from live menu data, never hardcoded */
                <div className="flex-1 bg-gray-50 py-12 px-6 overflow-y-auto">
                    <div className="max-w-6xl mx-auto w-full">
                        <div className="text-center mb-12">
                            <h2 className="text-2xl md:text-4xl font-black text-gray-950 tracking-tight">EXPLORE OUR BRANDS</h2>
                            <p className="text-sm text-gray-500 mt-2 font-medium">Select a brand below to view its specific menu and order.</p>
                        </div>
                        <div className={`grid grid-cols-1 ${menuBrands.length === 2 ? 'sm:grid-cols-2' : menuBrands.length >= 3 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-1 max-w-sm mx-auto'} gap-6`}>
                            {menuBrands.map(brandId => {
                                // Pull display metadata from BRAND_CONFIGS if available, else use sensible defaults
                                const cfg = BRAND_CONFIGS[brandId] || {};
                                const displayName = cfg.name || brandId.split(' ').map(w => w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
                                const desc = cfg.desc || '';
                                const logo = cfg.logo || null;
                                return (
                                    <motion.div
                                        key={brandId}
                                        whileHover={{ scale: 1.03 }}
                                        whileTap={{ scale: 0.98 }}
                                        onClick={() => {
                                            setActiveBrand(brandId);
                                            setActiveCategory('All');
                                        }}
                                        className="bg-white border border-gray-200 hover:border-black rounded-[2.5rem] p-6 flex flex-col justify-between items-center text-center cursor-pointer transition-all shadow-sm hover:shadow-md group relative overflow-hidden h-80"
                                    >
                                        <div className="flex-1 flex flex-col items-center justify-center space-y-4">
                                            <div className="w-28 h-28 rounded-full overflow-hidden bg-gray-50 border border-gray-200 flex items-center justify-center shrink-0 shadow-sm">
                                                {logo
                                                    ? <img src={logo} alt={displayName} className="w-full h-full object-contain bg-white group-hover:scale-110 transition-transform duration-300" onError={(e) => { e.target.style.display = 'none'; }} />
                                                    : <span className="text-4xl font-black text-gray-300">{brandId.charAt(0)}</span>
                                                }
                                            </div>
                                            <div className="text-center">
                                                <h3 className="font-black text-lg text-gray-900 group-hover:text-black transition-colors">{displayName}</h3>
                                                {desc && <p className="text-xs text-gray-500 mt-2 leading-relaxed">{desc}</p>}
                                            </div>
                                        </div>
                                        <span className="mt-4 px-5 py-2.5 bg-black hover:bg-neutral-850 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-colors shrink-0 text-center">
                                            View Menu
                                        </span>
                                    </motion.div>
                                );
                            })}
                        </div>
                    </div>
                </div>
            ) : (
                /* Specific Brand Menu */
                <>
                    {/* Filter, Search and Cart Sticky Header */}
                    <div className="bg-white border-b border-gray-200 py-3 px-4 sticky top-0 z-40 backdrop-blur-md bg-opacity-95 shadow-sm">
                        <div className="max-w-6xl mx-auto w-full flex items-center justify-between gap-3">
                            {/* Categories (horizontal scroll) */}
                            <div className="flex-1 flex items-center gap-1.5 overflow-x-auto scrollbar-none custom-scrollbar py-0.5">
                                {visibleCategories.map(cat => (
                                    <button
                                        key={cat}
                                        onClick={() => setActiveCategory(cat)}
                                        className={`px-3.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all shrink-0 border ${
                                            activeCategory === cat
                                                ? 'bg-black border-black text-white shadow-sm'
                                                : 'bg-gray-100 border-gray-200 text-gray-500 hover:text-black hover:border-gray-300'
                                        }`}
                                    >
                                        {cat}
                                    </button>
                                ))}
                            </div>

                            {/* Search & Cart Actions Group */}
                            <div className="flex items-center gap-2 shrink-0">
                                <div className="relative w-36 sm:w-52">
                                    <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                                    <input
                                        type="text"
                                        placeholder="Search..."
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        className="w-full bg-gray-55 border border-gray-200 rounded-xl py-2 pl-8 pr-3 text-[11px] focus:outline-none focus:border-black text-gray-900 placeholder-gray-450 transition-colors font-bold"
                                    />
                                </div>

                                <button
                                    onClick={() => cart.length > 0 && setCartOpen(true)}
                                    className={`relative p-2 bg-black hover:bg-neutral-850 text-white rounded-xl transition-all shadow-sm flex items-center justify-center shrink-0 ${
                                        cart.length === 0 ? 'opacity-30 cursor-not-allowed' : ''
                                    }`}
                                >
                                    <ShoppingCart size={14} />
                                    {cartCount > 0 && (
                                        <span className="absolute -top-1 -right-1 bg-orange-500 text-white text-[8px] font-black h-4 w-4 rounded-full flex items-center justify-center border border-white shadow-sm animate-bounce">
                                            {cartCount}
                                        </span>
                                    )}
                                </button>

                                <button
                                    onClick={() => setAccountOpen(true)}
                                    className="p-2 bg-gray-100 hover:bg-gray-200 border border-gray-200 text-gray-700 rounded-xl transition-all shadow-sm flex items-center justify-center shrink-0"
                                    title="Account Profile"
                                >
                                    <span className="text-xs">👤</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Menu Items Container */}
                    <div className="flex-1 bg-gray-50 py-8 px-4 overflow-y-auto">
                        <div className="max-w-6xl mx-auto w-full">
                            {loading ? (
                                <div className="flex flex-col items-center justify-center py-24 text-gray-400 gap-2">
                                    <Loader2 className="animate-spin text-black" size={36} />
                                    <span className="text-xs font-black uppercase tracking-widest text-gray-400">Loading delicious items...</span>
                                </div>
                            ) : filteredMenu.length === 0 ? (
                                <div className="text-center py-20 text-gray-500 border border-gray-200 rounded-[2rem] bg-white p-8 shadow-sm">
                                    <Award size={48} className="text-gray-300 mx-auto mb-3" />
                                    <span className="text-sm font-bold uppercase tracking-wider text-gray-800">No menu items found</span>
                                    <p className="text-xs text-gray-500 mt-1">Try resetting your search query or choosing another category.</p>
                                </div>
                            ) : (
                                activeCategory === 'All' ? (
                                    /* Grouped by Category with Headers */
                                    <div className="space-y-10">
                                        {categories.filter(cat => cat !== 'All').map(categoryName => {
                                            const catItems = filteredMenu.filter(item => (item.category || 'General') === categoryName);
                                            if (catItems.length === 0) return null;
                                            return (
                                                <div key={categoryName} className="space-y-4">
                                                    <div className="flex items-center gap-2 border-b border-gray-200 pb-2">
                                                        <span className="text-xs font-black uppercase tracking-widest bg-gray-900 text-white px-3.5 py-1.5 rounded-xl shadow-sm">
                                                            {categoryName}
                                                        </span>
                                                        <span className="text-xs text-gray-400 font-bold">({catItems.length} items)</span>
                                                    </div>
                                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                                        {catItems.map(item => {
                                                            const cartItem = cart.find(i => i.id === item.id);
                                                            return (
                                                                <motion.div
                                                                    key={item.id}
                                                                    layout
                                                                    className="bg-white border border-gray-150 hover:border-gray-250 rounded-[1.5rem] p-4 flex items-stretch justify-between gap-4 transition-all shadow-sm hover:shadow-md group relative text-left"
                                                                >
                                                                    <div className="flex-1 flex flex-col justify-between min-w-0">
                                                                        <div className="space-y-1.5">
                                                                            <div>
                                                                                <h3 className="font-bold text-sm text-gray-900 group-hover:text-black transition-colors truncate">{item.name}</h3>
                                                                                <div className="flex items-center gap-2 mt-0.5">
                                                                                    <span className="text-[9px] text-gray-400 font-bold uppercase tracking-wider">{item.category}</span>
                                                                                </div>
                                                                            </div>
                                                                            <span className="text-xs font-black text-gray-900 font-mono">KES {Math.round(item.price).toLocaleString()}</span>
                                                                            <p className="text-[10px] text-gray-500 font-medium leading-normal line-clamp-2 md:line-clamp-3">
                                                                                {item.description || 'Tasty freshly prepared house recipe, made with premium ingredients.'}
                                                                            </p>
                                                                        </div>
                                                                        <div className="mt-3 flex items-center justify-between gap-2">
                                                                            {cartItem && (
                                                                                <div className="flex items-center bg-gray-100 border border-gray-200 rounded-xl p-0.5">
                                                                                    <button onClick={() => updateQuantity(item.id, -1)} className="w-6 h-6 rounded-lg bg-gray-205 hover:bg-gray-300 flex items-center justify-center text-gray-700 transition-colors">
                                                                                        <Minus size={10} />
                                                                                    </button>
                                                                                    <span className="text-[11px] font-black font-mono px-2.5 text-gray-900">{cartItem.quantity}</span>
                                                                                    <button onClick={() => updateQuantity(item.id, 1)} className="w-6 h-6 rounded-lg bg-black text-white hover:bg-neutral-850 flex items-center justify-center transition-colors">
                                                                                        <Plus size={10} />
                                                                                    </button>
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                    <div className="w-28 h-28 md:w-32 md:h-32 shrink-0 rounded-2xl overflow-hidden relative bg-gray-50 border border-gray-150 flex items-center justify-center shadow-sm">
                                                                        <img src={getItemImage(item)} alt={item.name} loading="lazy" decoding="async" className={`w-full h-full ${hasCustomImage(item) ? "object-cover group-hover:scale-105" : "object-contain p-3.5"} transition-transform duration-300 bg-white`} onError={(e) => { e.target.onerror = null; e.target.src = "/jollof_logo.png"; e.target.className = "w-full h-full object-contain p-3.5 bg-white"; }} />
                                                                        {!cartItem ? (
                                                                            <button onClick={() => addToCart(item)} className="absolute bottom-2 right-2 w-8 h-8 bg-white border border-gray-200 rounded-full flex items-center justify-center shadow-md hover:scale-105 active:scale-95 transition-all text-black hover:bg-gray-50">
                                                                                <Plus size={16} />
                                                                            </button>
                                                                        ) : (
                                                                            <div className="absolute top-2 right-2 px-1.5 py-0.5 bg-black text-white text-[9px] font-black rounded-lg shadow-md">
                                                                                {cartItem.quantity}x
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </motion.div>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    /* Single Category Grid View */
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                        {filteredMenu.map(item => {
                                            const cartItem = cart.find(i => i.id === item.id);
                                            return (
                                                <motion.div
                                                    key={item.id}
                                                    layout
                                                    className="bg-white border border-gray-150 hover:border-gray-250 rounded-[1.5rem] p-4 flex items-stretch justify-between gap-4 transition-all shadow-sm hover:shadow-md group relative text-left"
                                                >
                                                    <div className="flex-1 flex flex-col justify-between min-w-0">
                                                        <div className="space-y-1.5">
                                                            <div>
                                                                <h3 className="font-bold text-sm text-gray-900 group-hover:text-black transition-colors truncate">{item.name}</h3>
                                                                <div className="flex items-center gap-2 mt-0.5">
                                                                    <span className="text-[9px] text-gray-400 font-bold uppercase tracking-wider">{item.category}</span>
                                                                </div>
                                                            </div>
                                                            <span className="text-xs font-black text-gray-900 font-mono">KES {Math.round(item.price).toLocaleString()}</span>
                                                            <p className="text-[10px] text-gray-500 font-medium leading-normal line-clamp-2 md:line-clamp-3">
                                                                {item.description || 'Tasty freshly prepared house recipe, made with premium ingredients.'}
                                                            </p>
                                                        </div>
                                                        <div className="mt-3 flex items-center justify-between gap-2">
                                                            {cartItem && (
                                                                <div className="flex items-center bg-gray-100 border border-gray-200 rounded-xl p-0.5">
                                                                    <button onClick={() => updateQuantity(item.id, -1)} className="w-6 h-6 rounded-lg bg-gray-205 hover:bg-gray-300 flex items-center justify-center text-gray-700 transition-colors">
                                                                        <Minus size={10} />
                                                                    </button>
                                                                    <span className="text-[11px] font-black font-mono px-2.5 text-gray-900">{cartItem.quantity}</span>
                                                                    <button onClick={() => updateQuantity(item.id, 1)} className="w-6 h-6 rounded-lg bg-black text-white hover:bg-neutral-850 flex items-center justify-center transition-colors">
                                                                        <Plus size={10} />
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <div className="w-28 h-28 md:w-32 md:h-32 shrink-0 rounded-2xl overflow-hidden relative bg-gray-50 border border-gray-150 flex items-center justify-center shadow-sm">
                                                        <img src={getItemImage(item)} alt={item.name} loading="lazy" decoding="async" className={`w-full h-full ${hasCustomImage(item) ? "object-cover group-hover:scale-105" : "object-contain p-3.5"} transition-transform duration-300 bg-white`} onError={(e) => { e.target.onerror = null; e.target.src = "/jollof_logo.png"; e.target.className = "w-full h-full object-contain p-3.5 bg-white"; }} />
                                                        {!cartItem ? (
                                                            <button onClick={() => addToCart(item)} className="absolute bottom-2 right-2 w-8 h-8 bg-white border border-gray-200 rounded-full flex items-center justify-center shadow-md hover:scale-105 active:scale-95 transition-all text-black hover:bg-gray-50">
                                                                <Plus size={16} />
                                                            </button>
                                                        ) : (
                                                            <div className="absolute top-2 right-2 px-1.5 py-0.5 bg-black text-white text-[9px] font-black rounded-lg shadow-md">
                                                                {cartItem.quantity}x
                                                            </div>
                                                        )}
                                                    </div>
                                                </motion.div>
                                            );
                                        })}
                                    </div>
                                )
                            )}

                            {/* Footer */}
                            <footer className="mt-16 pt-8 pb-16 border-t border-gray-150 text-center text-xs text-gray-400">
                                <p className="text-[11px] font-semibold text-gray-400">
                                    Mani POS © 2026
                                </p>
                            </footer>
                        </div>
                    </div>
                </>
            )}

            {/* Cart Drawer Overlay */}
            <AnimatePresence>
                {cartOpen && (
                    <>
                        <motion.div 
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 0.5 }}
                            exit={{ opacity: 0 }}
                            onClick={() => !submitting && setCartOpen(false)}
                            className="fixed inset-0 bg-black z-50"
                        ></motion.div>

                        <motion.div
                            initial={{ x: '100%' }}
                            animate={{ x: 0 }}
                            exit={{ x: '100%' }}
                            transition={{ type: 'tween', duration: 0.3 }}
                            className="fixed right-0 top-0 bottom-0 h-[100dvh] w-full max-w-md bg-white border-l border-gray-200 z-50 flex flex-col shadow-2xl text-gray-900 overflow-hidden"
                        >
                            {/* Drawer Header */}
                            <div className="p-4 sm:p-6 border-b border-gray-200 flex justify-between items-center bg-gray-50 shrink-0">
                                <div className="flex items-center gap-2">
                                    <ShoppingCart size={20} className="text-black" />
                                    <h2 className="text-base sm:text-lg font-black tracking-tight text-gray-900">Your Cart ({cartCount})</h2>
                                </div>
                                <button 
                                    disabled={submitting}
                                    onClick={() => setCartOpen(false)}
                                    className="p-2 text-gray-400 hover:text-black hover:bg-gray-150 rounded-xl transition-all"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            {/* Form wrapping scrollable content + sticky footer button */}
                            <form onSubmit={handleSubmitOrder} className="flex-1 flex flex-col min-h-0 overflow-hidden">
                                {/* Scrollable Content Body */}
                                <div className="flex-1 p-4 sm:p-6 overflow-y-auto space-y-5 custom-scrollbar bg-gray-50/30">
                                    {/* Cart Items List */}
                                    <div className="space-y-3">
                                        <span className="text-[9px] font-black text-gray-400 uppercase tracking-widest ml-1">Items in Cart</span>
                                        {cart.map(item => (
                                            <div key={item.id} className="bg-white border border-gray-200 p-3.5 rounded-2xl flex flex-col gap-2.5 relative group shadow-xs">
                                                <button
                                                    disabled={submitting}
                                                    onClick={() => removeFromCart(item.id)}
                                                    className="absolute top-2 right-2 p-1 text-gray-400 hover:text-red-650 transition-colors"
                                                    title="Remove item"
                                                >
                                                    <X size={14} />
                                                </button>

                                                <div className="flex justify-between items-start pr-6">
                                                    <div>
                                                        <h4 className="font-bold text-xs text-gray-900">{item.name}</h4>
                                                        <span className="text-[9px] text-gray-500 font-mono">KES {item.price.toLocaleString()}</span>
                                                    </div>
                                                    <span className="text-xs font-black text-gray-900 font-mono">KES {(item.price * item.quantity).toLocaleString()}</span>
                                                </div>

                                                <div className="flex justify-between items-center gap-3 pt-2 border-t border-gray-100">
                                                    {/* Special prep notes */}
                                                    <input 
                                                        type="text"
                                                        placeholder="Special prep instructions (e.g. No onions)"
                                                        value={item.instructions}
                                                        disabled={submitting}
                                                        onChange={(e) => updateItemInstructions(item.id, e.target.value)}
                                                        className="flex-1 bg-transparent text-[10px] text-gray-600 placeholder-gray-400 border-b border-gray-200 py-1 focus:outline-none focus:border-black font-medium"
                                                    />

                                                    <div className="flex items-center gap-2 shrink-0">
                                                        <button 
                                                            disabled={submitting}
                                                            type="button"
                                                            onClick={() => updateQuantity(item.id, -1)}
                                                            className="w-6 h-6 rounded-md bg-gray-100 hover:bg-gray-200 flex items-center justify-center transition-colors text-gray-700"
                                                        >
                                                            <Minus size={10} />
                                                        </button>
                                                        <span className="text-xs font-black font-mono w-4 text-center text-gray-900">{item.quantity}</span>
                                                        <button 
                                                            disabled={submitting}
                                                            type="button"
                                                            onClick={() => updateQuantity(item.id, 1)}
                                                            className="w-6 h-6 rounded-md bg-black hover:bg-neutral-800 flex items-center justify-center transition-colors text-white"
                                                        >
                                                            <Plus size={10} />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    {/* Checkout Options & Form Inputs Container */}
                                    <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 space-y-4 text-left shadow-xs">
                                        {/* Guest Account Panel Summary */}
                                        {diningOption === 'Dine-in' ? (
                                            <div className="bg-white border border-gray-200 rounded-xl p-3 flex justify-between items-center text-xs shadow-sm">
                                                <div className="flex flex-col text-left">
                                                    <span className="font-bold text-gray-900">🍽️ Dine-In Order {tableNumber ? `(${tableNumber})` : ''}</span>
                                                    <span className="text-[9px] text-gray-400 mt-0.5">Order will be delivered to your table.</span>
                                                </div>
                                                {guestUser && (
                                                    <button
                                                        type="button"
                                                        onClick={handleGuestLogout}
                                                        className="text-[9px] font-black text-rose-600 hover:underline uppercase tracking-wider"
                                                    >
                                                        Clear
                                                    </button>
                                                )}
                                            </div>
                                        ) : guestUser ? (
                                            <div className="bg-white border border-gray-200 rounded-xl p-3 flex justify-between items-center text-xs shadow-sm">
                                                <div className="flex flex-col text-left">
                                                    <span className="font-bold text-gray-900">👤 Placing order as {guestUser.first_name}</span>
                                                    <span className="text-[9px] text-gray-400 font-bold uppercase tracking-wider mt-0.5">{guestUser.phone}</span>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => setAccountOpen(true)}
                                                        className="text-[9px] font-black text-black hover:underline uppercase tracking-wider"
                                                    >
                                                        Switch
                                                    </button>
                                                    <span className="text-gray-300">|</span>
                                                    <button
                                                        type="button"
                                                        onClick={handleGuestLogout}
                                                        className="text-[9px] font-bold text-rose-500 hover:underline uppercase tracking-wider"
                                                    >
                                                        Log Out
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="bg-white border border-gray-200 rounded-xl p-3 flex justify-between items-center text-xs shadow-sm">
                                                <div className="flex flex-col text-left">
                                                    <span className="font-bold text-gray-700">👤 Guest Checkout</span>
                                                    <span className="text-[9px] text-gray-450 mt-0.5">Register/log in to save address & track orders.</span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => setAccountOpen(true)}
                                                    className="text-[9px] font-black text-black hover:underline uppercase tracking-wider"
                                                >
                                                    Log In
                                                </button>
                                            </div>
                                        )}

                                        <div className="grid grid-cols-3 gap-2 bg-white p-1 rounded-xl border border-gray-200">
                                            <button
                                                type="button"
                                                disabled={submitting}
                                                onClick={() => setDiningOption('Dine-in')}
                                                className={`py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                                    diningOption === 'Dine-in'
                                                        ? 'bg-black text-white shadow-sm'
                                                        : 'text-gray-500 hover:text-gray-900'
                                                }`}
                                            >
                                                Eat Here
                                            </button>
                                            <button
                                                type="button"
                                                disabled={submitting}
                                                onClick={() => setDiningOption('Takeaway')}
                                                className={`py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                                    diningOption === 'Takeaway'
                                                        ? 'bg-black text-white shadow-sm'
                                                        : 'text-gray-500 hover:text-gray-900'
                                                }`}
                                            >
                                                Takeaway
                                            </button>
                                            <button
                                                type="button"
                                                disabled={submitting}
                                                onClick={() => setDiningOption('Delivery')}
                                                className={`py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                                    diningOption === 'Delivery'
                                                        ? 'bg-black text-white shadow-sm'
                                                        : 'text-gray-500 hover:text-gray-900'
                                                }`}
                                            >
                                                Delivery
                                            </button>
                                        </div>

                                        {/* Dynamic inputs */}
                                        <div className="space-y-3">
                                            {diningOption === "Delivery" ? (
                                                <div className="space-y-3 text-left">
                                                    {/* 1. Delivery Address Field */}
                                                    <div className="space-y-1">
                                                        <label className="block text-[10px] font-black text-gray-800 uppercase tracking-wider ml-0.5">
                                                            📍 Delivery Address / Location <span className="text-red-500">*</span>
                                                        </label>

                                                        {guestUser && savedAddresses.length > 0 && (
                                                            <div className="space-y-1.5 mb-2">
                                                                <span className="text-[9px] font-black text-gray-400 uppercase tracking-widest ml-1">Saved Addresses</span>
                                                                <div className="flex flex-col gap-1.5">
                                                                    {savedAddresses.map((addr, idx) => (
                                                                        <button
                                                                            key={idx}
                                                                            type="button"
                                                                            onClick={() => setDeliveryAddress(addr)}
                                                                            className={`p-2.5 rounded-xl border text-[10px] text-left transition-all ${
                                                                                deliveryAddress === addr
                                                                                    ? "bg-black border-black text-white font-bold"
                                                                                    : "bg-white border-gray-200 text-gray-700 hover:border-gray-300"
                                                                            }`}
                                                                        >
                                                                            📍 {addr}
                                                                        </button>
                                                                    ))}
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            if (savedAddresses.includes(deliveryAddress)) {
                                                                                setDeliveryAddress("");
                                                                            }
                                                                        }}
                                                                        className={`p-2.5 rounded-xl border text-[10px] text-left transition-all ${
                                                                            !savedAddresses.includes(deliveryAddress)
                                                                                ? "bg-black border-black text-white font-bold"
                                                                                : "bg-white border-gray-250 text-gray-800 hover:bg-gray-100 font-bold border-dashed"
                                                                        }`}
                                                                    >
                                                                        ➕ Add New Address
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        )}
                                                        
                                                        {(!guestUser || savedAddresses.length === 0 || !savedAddresses.includes(deliveryAddress)) && (
                                                            <div className="relative">
                                                                <div className="relative flex items-center">
                                                                    <input
                                                                        type="text"
                                                                        placeholder="Building, street, estate (e.g. Westgate, Kilimani, Westlands) *"
                                                                        required
                                                                        value={deliveryAddress}
                                                                        disabled={submitting}
                                                                        onChange={(e) => {
                                                                            selectedAddressRef.current = false;
                                                                            setDeliveryAddress(e.target.value);
                                                                        }}
                                                                        onFocus={() => setShowSuggestions(true)}
                                                                        className="w-full bg-white border-2 border-gray-300 focus:border-black rounded-xl py-2.5 px-3 text-xs placeholder-gray-400 text-gray-900 focus:outline-none font-semibold shadow-xs"
                                                                    />
                                                                    {isSearchingAddress && (
                                                                        <span className="absolute right-3 text-[10px] text-amber-600 font-bold animate-pulse">
                                                                            🔍 Searching...
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                
                                                                {/* Real-time Address Autocomplete Floating Dropdown */}
                                                                {showSuggestions && addressSuggestions.length > 0 && (
                                                                    <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border-2 border-amber-500 rounded-xl shadow-2xl z-50 max-h-56 overflow-y-auto divide-y divide-gray-100 text-left">
                                                                        <div className="px-3 py-1.5 bg-amber-50 text-[10px] font-black text-amber-800 uppercase tracking-wider flex items-center justify-between">
                                                                            <span>📍 Select Matching Location:</span>
                                                                            <span className="text-[9px] font-normal text-amber-600">Auto-calculates distance & fee</span>
                                                                        </div>
                                                                        {addressSuggestions.map((s, idx) => (
                                                                            <button
                                                                                key={idx}
                                                                                type="button"
                                                                                onClick={() => handleSelectAddressSuggestion(s)}
                                                                                className="w-full px-3 py-2 text-xs text-gray-900 hover:bg-amber-50 hover:text-amber-900 font-medium text-left transition-colors flex items-start gap-2 cursor-pointer"
                                                                            >
                                                                                <span className="text-amber-500 text-sm shrink-0 mt-0.5">📍</span>
                                                                                <span className="line-clamp-2 leading-snug">{s.display_name}</span>
                                                                            </button>
                                                                        ))}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )}

                                                        {/* Confirmed Delivery Location Banner */}
                                                        {deliveryAddress && (
                                                            <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-bold p-2.5 rounded-xl flex items-center justify-between shadow-2xs mt-1">
                                                                <span className="truncate mr-2">📍 {deliveryAddress}</span>
                                                                {calculatedDistance ? (
                                                                    <span className="shrink-0 text-[10px] bg-emerald-200 text-emerald-950 px-1.5 py-0.5 rounded font-mono font-black">
                                                                        {calculatedDistance.toFixed(1)} km
                                                                    </span>
                                                                ) : null}
                                                            </div>
                                                        )}
                                                    </div>

                                                    {/* 2. Customer Name & Phone Field */}
                                                    <div className="space-y-1">
                                                        <label className="block text-[10px] font-black text-gray-800 uppercase tracking-wider ml-0.5">
                                                            👤 Recipient Name & Phone (Optional)
                                                        </label>
                                                        <input
                                                            type="text"
                                                            placeholder="e.g. John Doe - 0712345678"
                                                            value={customerName}
                                                            disabled={submitting}
                                                            onChange={(e) => {
                                                                setCustomerName(e.target.value);
                                                                setUserTypedName(true);
                                                            }}
                                                            className="w-full bg-white border border-gray-200 rounded-xl py-2 px-3 text-xs placeholder-gray-400 text-gray-900 focus:outline-none focus:border-black font-medium"
                                                        />
                                                    </div>

                                                    {/* 3. Delivery Notes */}
                                                    <div className="space-y-1">
                                                        <label className="block text-[10px] font-black text-gray-800 uppercase tracking-wider ml-0.5">
                                                            📝 Apt / Floor / Gate Instructions
                                                        </label>
                                                        <input
                                                            type="text"
                                                            placeholder="e.g. 3rd Floor Apt 4B, call at gate"
                                                            value={notes}
                                                            disabled={submitting}
                                                            onChange={(e) => setNotes(e.target.value)}
                                                            className="w-full bg-white border border-gray-200 rounded-xl py-2 px-3 text-xs placeholder-gray-400 text-gray-900 focus:outline-none focus:border-black font-medium"
                                                        />
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="space-y-3 text-left">
                                                    <div className="space-y-1">
                                                        <label className="block text-[10px] font-black text-gray-800 uppercase tracking-wider ml-0.5">
                                                            {diningOption === "Dine-in" ? "👤 Diner Name / Table" : "👤 Pickup Customer Name"}
                                                        </label>
                                                        <input
                                                            type="text"
                                                            placeholder={diningOption === "Dine-in" ? "Diner Name (Optional)" : "Your Name (Optional)"}
                                                            value={customerName}
                                                            disabled={submitting}
                                                            onChange={(e) => {
                                                                setCustomerName(e.target.value);
                                                                setUserTypedName(true);
                                                            }}
                                                            className="w-full bg-white border border-gray-200 rounded-xl py-2 px-3 text-xs placeholder-gray-400 text-gray-900 focus:outline-none focus:border-black font-medium"
                                                        />
                                                    </div>
                                                    <div className="space-y-1">
                                                        <label className="block text-[10px] font-black text-gray-800 uppercase tracking-wider ml-0.5">
                                                            📝 Special Prep Instructions
                                                        </label>
                                                        <input
                                                            type="text"
                                                            placeholder="Special kitchen prep instructions"
                                                            value={notes}
                                                            disabled={submitting}
                                                            onChange={(e) => setNotes(e.target.value)}
                                                            className="w-full bg-white border border-gray-200 rounded-xl py-2 px-3 text-xs placeholder-gray-400 text-gray-900 focus:outline-none focus:border-black font-medium"
                                                        />
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* Free Delivery Banner if Active */}
                                        {diningOption === "Delivery" && activeFreeDeliveryOffer && (
                                            <div className={`p-2.5 rounded-xl text-left text-[11px] font-bold border transition-all ${
                                                isFreeDeliveryEligible
                                                    ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                                                    : "bg-amber-50 border-amber-200 text-amber-900"
                                            }`}>
                                                {isFreeDeliveryEligible ? (
                                                    <div className="flex items-center gap-1.5 font-black">
                                                        <span>🎉</span>
                                                        <span>FREE DELIVERY UNLOCKED! (Order over KES {freeDeliveryThreshold.toLocaleString()})</span>
                                                    </div>
                                                ) : (
                                                    <div className="flex items-center justify-between gap-1 text-[10px]">
                                                        <span>🚚 Add <strong>KES {Math.max(0, freeDeliveryThreshold - cartTotal).toLocaleString()}</strong> more for <strong>FREE DELIVERY</strong>!</span>
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {/* Loyalty Reward Balance & Redemption */}
                                        {guestUser && (
                                            <div className="bg-amber-50/80 border border-amber-200/80 rounded-2xl p-3.5 space-y-2 text-left shadow-2xs">
                                                <div className="flex justify-between items-center">
                                                    <div className="flex items-center gap-1.5">
                                                        <span className="text-base">⭐</span>
                                                        <div>
                                                            <span className="text-[10px] font-black text-amber-950 uppercase tracking-wider block">Loyalty Points & Rewards</span>
                                                            <span className="text-[9px] text-amber-800 font-medium">
                                                                {availableLoyaltyBalance >= 50 ? `KES ${availableLoyaltyBalance} reward balance ready!` : `${ordersUntilNextReward} more orders until your next KES 50 reward!`}
                                                            </span>
                                                        </div>
                                                    </div>
                                                    {availableLoyaltyBalance >= 50 ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => setRedeemLoyaltyPoints(!redeemLoyaltyPoints)}
                                                            className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer shadow-xs ${
                                                                redeemLoyaltyPoints
                                                                    ? "bg-emerald-600 text-white"
                                                                    : "bg-amber-400 hover:bg-amber-300 text-amber-950 font-black"
                                                            }`}
                                                        >
                                                            {redeemLoyaltyPoints ? "✓ Redeemed KES 50" : "Redeem KES 50"}
                                                        </button>
                                                    ) : (
                                                        <span className="text-[10px] font-mono font-black text-amber-900 bg-amber-200/80 px-2 py-0.5 rounded-lg">
                                                            {totalGuestOrders % 15}/15
                                                        </span>
                                                    )}
                                                </div>
                                                {/* Mini progress bar */}
                                                <div className="w-full bg-amber-200/60 h-1.5 rounded-full overflow-hidden">
                                                    <div
                                                        className="bg-amber-500 h-full transition-all duration-500 rounded-full"
                                                        style={{ width: `${loyaltyProgressPercent}%` }}
                                                    />
                                                </div>
                                            </div>
                                        )}

                                        {/* Promo Code Input Block */}
                                        <div className="pt-2 border-t border-gray-100 text-left space-y-1.5">
                                            <span className="text-[9px] font-black text-gray-400 uppercase tracking-widest ml-1">Promo / Discount Code</span>
                                            <div className="flex gap-2">
                                                <input
                                                    type="text"
                                                    placeholder="Enter code (e.g. SAVE200, BOGOF, MUTE10)"
                                                    value={promoCode}
                                                    onChange={(e) => setPromoCode(e.target.value)}
                                                    disabled={submitting}
                                                    className="flex-1 bg-white border border-gray-200 rounded-xl py-2 px-3 text-xs placeholder-gray-400 text-gray-900 focus:outline-none focus:border-black font-medium uppercase font-mono"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={handleApplyPromoCode}
                                                    disabled={submitting || !promoCode.trim()}
                                                    className="px-4 py-2 bg-black hover:bg-neutral-850 disabled:opacity-40 text-white text-xs font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer"
                                                >
                                                    Apply
                                                </button>
                                            </div>
                                            {promoError && <p className="text-[9px] font-bold text-red-500 ml-1">{promoError}</p>}
                                            {appliedDiscount && (
                                                <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl text-emerald-900 text-xs font-bold mt-1 shadow-2xs">
                                                    <span className="flex items-center gap-1.5">
                                                        <span>🏷️</span>
                                                        <span className="font-mono font-black uppercase">{appliedDiscount.code.replace(/\[ITEMS:.*\]/, "")}</span>
                                                        <span className="text-[10px] text-emerald-700 font-normal">
                                                            ({appliedDiscount.type === "percentage" ? `${appliedDiscount.value}% OFF` : appliedDiscount.type === "fixed" ? `-KES ${appliedDiscount.value}` : appliedDiscount.type === "bogof" ? "BOGOF Free Item" : "Free Delivery"})
                                                        </span>
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setAppliedDiscount(null);
                                                            setPromoCode("");
                                                            setPromoSuccess("");
                                                        }}
                                                        className="text-emerald-700 hover:text-red-600 text-xs font-black px-1.5 py-0.5 rounded cursor-pointer"
                                                        title="Remove code"
                                                    >
                                                        ✕
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {/* Order Summary calculations */}
                                        <div className="space-y-2 pt-2 text-xs font-bold border-t border-gray-200">
                                            <div className="flex justify-between items-center text-gray-500">
                                                <span>Subtotal:</span>
                                                <span>KES {cartTotal.toLocaleString()}</span>
                                            </div>
                                            {discountAmount > 0 && (
                                                <div className="flex justify-between items-center text-emerald-600">
                                                    <span>Discount Applied:</span>
                                                    <span>- KES {discountAmount.toLocaleString()}</span>
                                                </div>
                                            )}
                                            {loyaltyDiscountAmount > 0 && (
                                                <div className="flex justify-between items-center text-amber-700 bg-amber-50/80 p-1.5 rounded-lg border border-amber-200/60">
                                                    <span className="flex items-center gap-1">⭐ Loyalty Milestone (15 Orders):</span>
                                                    <span className="font-mono font-black">- KES {loyaltyDiscountAmount.toLocaleString()}</span>
                                                </div>
                                            )}
                                            {packagingFeeAmount > 0 && (
                                                <div className="flex justify-between items-center text-gray-500">
                                                    <span>Packaging Fee:</span>
                                                    <span>KES {packagingFeeAmount.toLocaleString()}</span>
                                                </div>
                                            )}
                                            <div className="flex justify-between items-center text-gray-500">
                                                <span>Delivery Fee:</span>
                                                <span>
                                                    {diningOption === "Delivery" ? (
                                                        (isFreeDeliveryEligible || appliedDiscount?.type === "free_delivery") ? (
                                                            <span className="text-emerald-600 font-black flex items-center gap-1.5">
                                                                {calculatedDeliveryFee > 0 && <span className="line-through text-gray-400 font-normal text-[10px]">KES {calculatedDeliveryFee.toLocaleString()}</span>}
                                                                <span className="bg-emerald-100 text-emerald-950 px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider">FREE</span>
                                                            </span>
                                                        ) : isGeocoding ? (
                                                            <span className="flex items-center gap-1 text-[10px] text-gray-400">
                                                                <Loader2 className="animate-spin" size={10} /> Calculating...
                                                            </span>
                                                        ) : geocodingError ? (
                                                            <span className="text-red-500 text-[10px]">{geocodingError} (KES {calculatedDeliveryFee})</span>
                                                        ) : (
                                                            <span>
                                                                KES {calculatedDeliveryFee.toLocaleString()}
                                                                {calculatedDistance && ` (${calculatedDistance.toFixed(1)} km)`}
                                                            </span>
                                                        )
                                                    ) : "FREE"}
                                                </span>
                                            </div>
                                            <div className="flex justify-between items-end text-sm text-gray-900 font-black pt-1">
                                                <span>Total:</span>
                                                <span className="text-lg text-black font-mono">KES {finalTotal.toLocaleString()}</span>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Sticky Mobile Submit Footer */}
                                <div className="p-4 bg-white border-t border-gray-200 shadow-2xl shrink-0 z-30 space-y-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
                                    <div className="flex justify-between items-center px-1 text-xs font-black text-gray-900">
                                        <span className="text-gray-500 uppercase tracking-wider text-[10px]">Total Amount:</span>
                                        <span className="text-base font-mono text-black">KES {finalTotal.toLocaleString()}</span>
                                    </div>
                                    <button
                                        type="submit"
                                        disabled={submitting || cart.length === 0}
                                        className="w-full py-4 bg-black hover:bg-neutral-850 active:scale-[0.99] disabled:opacity-50 text-white font-black text-sm uppercase tracking-wider rounded-xl transition-all shadow-lg shadow-black/10 flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                        {submitting ? (
                                            <>
                                                <Loader2 className="animate-spin" size={16} /> Submitting Order...
                                            </>
                                        ) : (
                                            <>
                                                Submit Order to Kitchen ➔
                                            </>
                                        )}
                                    </button>
                                </div>
                            </form>
                        </motion.div>
                    </>
                )}
            </AnimatePresence>

            {/* Guest Account Sidebar Drawer */}
            <AnimatePresence>
                {accountOpen && (
                    <>
                        {/* Backdrop */}
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 0.5 }}
                            exit={{ opacity: 0 }}
                            onClick={() => setAccountOpen(false)}
                            className="fixed inset-0 bg-black z-55"
                        ></motion.div>

                        <motion.div
                            initial={{ x: '100%' }}
                            animate={{ x: 0 }}
                            exit={{ x: '100%' }}
                            transition={{ type: 'tween', duration: 0.3 }}
                            className="fixed right-0 top-0 bottom-0 w-full max-w-md bg-white border-l border-gray-200 z-55 flex flex-col shadow-2xl text-gray-900 text-left"
                        >
                            {/* Drawer Header */}
                            <div className="p-6 border-b border-gray-200 flex justify-between items-center bg-gray-50 shrink-0">
                                <div className="flex items-center gap-2">
                                    <span className="text-xl">👤</span>
                                    <h2 className="text-lg font-black tracking-tight text-gray-900">Your Account</h2>
                                </div>
                                <button 
                                    onClick={() => setAccountOpen(false)}
                                    className="p-2 text-gray-400 hover:text-black hover:bg-gray-150 rounded-xl transition-all"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            {/* Drawer Content */}
                            <div className="flex-1 p-6 overflow-y-auto space-y-6 custom-scrollbar bg-gray-50/30">
                                {guestUser ? (
                                    <div className="space-y-6 text-left">
                                        {/* User Details Card */}
                                        <div className="bg-white border border-gray-200 rounded-[2rem] p-6 shadow-sm space-y-4">
                                            <div className="flex items-center gap-3">
                                                <div className="w-12 h-12 bg-black text-white rounded-full flex items-center justify-center font-black text-lg">
                                                    {(guestUser.first_name || 'G')[0].toUpperCase()}
                                                </div>
                                                <div>
                                                    <h3 className="font-black text-sm text-gray-900 leading-tight">
                                                        {guestUser.first_name} {guestUser.last_name || ''}
                                                    </h3>
                                                    <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider mt-0.5">
                                                        {guestUser.phone || guestUser.email}
                                                    </p>
                                                </div>
                                            </div>

                                            <div className="h-px bg-gray-100"></div>

                                            {/* Loyalty Rewards Milestone Tier Card */}
                                            <div className="bg-gradient-to-br from-amber-400 to-amber-500 rounded-3xl p-5 text-slate-950 space-y-3 shadow-lg shadow-amber-400/15 text-left">
                                                <div className="flex justify-between items-start">
                                                    <div>
                                                        <span className="text-[9px] font-black uppercase tracking-widest text-amber-950/70 block">Loyalty Rewards</span>
                                                        <h4 className="text-base font-black tracking-tight leading-tight mt-0.5">15 Orders = KES 50 Reward</h4>
                                                    </div>
                                                    <div className="p-2 bg-slate-950 text-amber-400 rounded-2xl font-black text-xs font-mono">
                                                        ⭐ {totalGuestOrders % 15}/15
                                                    </div>
                                                </div>

                                                <div className="space-y-1">
                                                    <div className="flex justify-between text-[10px] font-black text-amber-950 uppercase">
                                                        <span>Progress to Next KES 50</span>
                                                        <span>{ordersUntilNextReward} Orders Left</span>
                                                    </div>
                                                    <div className="w-full bg-slate-950/20 h-2.5 rounded-full overflow-hidden p-0.5">
                                                        <div
                                                            className="bg-slate-950 h-full rounded-full transition-all duration-500"
                                                            style={{ width: `${loyaltyProgressPercent}%` }}
                                                        />
                                                    </div>
                                                </div>

                                                <div className="pt-2 border-t border-amber-950/15 flex justify-between items-center text-xs font-black">
                                                    <span className="text-[10px] uppercase text-amber-950/80">Available Reward Wallet:</span>
                                                    <span className="text-sm font-mono bg-slate-950 text-white px-2.5 py-1 rounded-xl">
                                                        KES {availableLoyaltyBalance.toLocaleString()}
                                                    </span>
                                                </div>
                                            </div>

                                            {/* CRM Stats */}
                                            <div className="grid grid-cols-2 gap-4">
                                                <div className="bg-gray-50 rounded-2xl p-4 border border-gray-150 text-center">
                                                    <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block">Total Orders</span>
                                                    <span className="text-xl font-black text-black font-mono mt-1 block">{totalGuestOrders}</span>
                                                </div>
                                                <div className="bg-gray-50 rounded-2xl p-4 border border-gray-150 text-center">
                                                    <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block">Lifetime Spend</span>
                                                    <span className="text-sm font-black text-black font-mono mt-2 block">KES {Math.round(guestUser.lifetime_spend || 0).toLocaleString()}</span>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Recent Orders Section directly in drawer */}
                                        <div className="space-y-2">
                                            <div className="flex justify-between items-center px-1">
                                                <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Recent Orders ({pastOrders.length})</span>
                                                {pastOrders.length > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setShowHistory(true);
                                                            setAccountOpen(false);
                                                        }}
                                                        className="text-[10px] text-amber-600 font-bold hover:underline"
                                                    >
                                                        View All ➔
                                                    </button>
                                                )}
                                            </div>

                                            {pastOrders.length === 0 ? (
                                                <div className="bg-white border border-gray-200 rounded-2xl p-4 text-center text-gray-400 text-xs font-bold">
                                                    No orders yet. Place your first meal!
                                                </div>
                                            ) : (
                                                <div className="space-y-2.5">
                                                    {pastOrders.slice(0, 3).map((order) => (
                                                        <div key={order.id} className="bg-white border border-gray-200 rounded-2xl p-3.5 space-y-2 shadow-2xs">
                                                            <div className="flex justify-between items-start">
                                                                <div>
                                                                    <div className="flex items-center gap-1.5">
                                                                        <span className="text-[10px] font-black text-white bg-black px-2 py-0.5 rounded-md font-mono">#{order.ticket_number}</span>
                                                                        <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md border ${
                                                                            order.status === "Completed" || order.status === "Accepted"
                                                                                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                                                                : "bg-amber-50 text-amber-800 border-amber-200"
                                                                        }`}>
                                                                            {order.status || "Pending"}
                                                                        </span>
                                                                    </div>
                                                                    <span className="text-[9px] text-gray-400 font-medium block mt-1">
                                                                        {new Date(order.created_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                                                                    </span>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        handleReorder(order);
                                                                        setAccountOpen(false);
                                                                    }}
                                                                    className="px-2.5 py-1 bg-black hover:bg-neutral-850 text-white text-[9px] font-black uppercase tracking-wider rounded-lg transition-all"
                                                                >
                                                                    ⚡ Reorder
                                                                </button>
                                                            </div>

                                                            <div className="text-[10px] text-gray-700 font-medium line-clamp-2">
                                                                {(order.pos_order_items || []).map(i => `${i.quantity}x ${i.item_name}`).join(", ")}
                                                            </div>

                                                            {order.delivery_address && (
                                                                <div className="text-[9px] text-gray-500 font-semibold truncate flex items-center gap-1">
                                                                    <span>📍</span>
                                                                    <span>{order.delivery_address}</span>
                                                                </div>
                                                            )}

                                                            <div className="flex justify-between items-center text-xs pt-1 border-t border-gray-100 font-black">
                                                                <span className="text-[9px] text-gray-400 uppercase">{order.dining_option}</span>
                                                                <span className="font-mono text-black">KES {Math.round(order.total_amount).toLocaleString()}</span>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>

                                        {/* Actions */}
                                        <div className="space-y-3">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setShowHistory(true);
                                                    setAccountOpen(false);
                                                }}
                                                className="w-full py-3.5 bg-black hover:bg-neutral-850 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all text-center flex items-center justify-center gap-2 shadow-md"
                                            >
                                                📅 Full Order History ({pastOrders.length})
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => {
                                                    handleGuestLogout();
                                                    setAccountOpen(false);
                                                }}
                                                className="w-full py-3.5 bg-red-50 hover:bg-red-100 border border-red-100 text-red-500 rounded-xl text-xs font-black uppercase tracking-wider transition-all text-center"
                                            >
                                                Log Out Account
                                            </button>
                                        </div>

                                        {/* Saved Addresses Section */}
                                        {savedAddresses.length > 0 && (
                                            <div className="space-y-2">
                                                <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest ml-1">Your Saved Addresses</span>
                                                <div className="space-y-2">
                                                    {savedAddresses.map((addr, idx) => (
                                                        <div key={idx} className="bg-white border border-gray-200 rounded-xl p-3 text-xs flex items-start gap-2 shadow-sm">
                                                            <span className="text-gray-400 mt-0.5">📍</span>
                                                            <span className="text-gray-700 font-semibold">{addr}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    /* Logged Out: Show Check-in & Registration form */
                                    <div className="bg-white border border-gray-200 rounded-[2rem] p-6 shadow-sm space-y-4 text-left">
                                        <div className="text-center pb-2">
                                            <span className="text-3xl">🔑</span>
                                            <h3 className="font-black text-sm text-gray-900 uppercase tracking-tight mt-2">Log In or Register</h3>
                                            <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider mt-0.5">Enter your phone number or email to check in or register.</p>

                                        </div>

                                        <form onSubmit={handleGuestLoginOrRegister} className="space-y-4">
                                            {!isRegistering ? (
                                                <div className="space-y-3">
                                                    <div className="space-y-1">
                                                        <label className="text-[9px] font-black text-gray-400 uppercase tracking-wider ml-1">Phone Number or Email</label>
                                                        <input
                                                            type="text"
                                                            placeholder="e.g. +254712345678"
                                                            required
                                                            value={loginInput}
                                                            onChange={(e) => setLoginInput(e.target.value)}
                                                            className="w-full bg-gray-55 border border-gray-200 rounded-xl p-3 text-xs focus:outline-none focus:border-black font-semibold text-gray-905 placeholder-gray-400"
                                                        />
                                                    </div>
                                                    <button
                                                        type="submit"
                                                        disabled={guestLoading}
                                                        className="w-full py-3.5 bg-black hover:bg-neutral-850 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all disabled:opacity-50"
                                                    >
                                                        {guestLoading ? 'Checking...' : 'Check In'}
                                                    </button>
                                                </div>
                                            ) : (
                                                <div className="space-y-3">
                                                    <div className="space-y-1">
                                                        <label className="text-[9px] font-black text-gray-400 uppercase tracking-wider ml-1">First Name *</label>
                                                        <input
                                                            type="text"
                                                            required
                                                            placeholder="First Name"
                                                            value={regFirstName}
                                                            onChange={(e) => setRegFirstName(e.target.value)}
                                                            className="w-full bg-gray-55 border border-gray-200 rounded-xl p-3 text-xs focus:outline-none focus:border-black font-semibold text-gray-905"
                                                        />
                                                    </div>
                                                    <div className="space-y-1">
                                                        <label className="text-[9px] font-black text-gray-400 uppercase tracking-wider ml-1">Last Name (Optional)</label>
                                                        <input
                                                            type="text"
                                                            placeholder="Last Name"
                                                            value={regLastName}
                                                            onChange={(e) => setRegLastName(e.target.value)}
                                                            className="w-full bg-gray-55 border border-gray-200 rounded-xl p-3 text-xs focus:outline-none focus:border-black font-semibold text-gray-905"
                                                        />
                                                    </div>
                                                    <div className="grid grid-cols-2 gap-2">
                                                        <div className="space-y-1">
                                                            <label className="text-[9px] font-black text-gray-400 uppercase tracking-wider ml-1">Phone *</label>
                                                            <input
                                                                type="text"
                                                                required
                                                                placeholder="Phone Number"
                                                                value={regPhone}
                                                                onChange={(e) => setRegPhone(e.target.value)}
                                                                className="w-full bg-gray-55 border border-gray-200 rounded-xl p-3 text-xs focus:outline-none focus:border-black font-semibold text-gray-905"
                                                            />
                                                        </div>
                                                        <div className="space-y-1">
                                                            <label className="text-[9px] font-black text-gray-400 uppercase tracking-wider ml-1">Email</label>
                                                            <input
                                                                type="email"
                                                                placeholder="Email (Optional)"
                                                                value={regEmail}
                                                                onChange={(e) => setRegEmail(e.target.value)}
                                                                className="w-full bg-gray-55 border border-gray-200 rounded-xl p-3 text-xs focus:outline-none focus:border-black font-semibold text-gray-905"
                                                            />
                                                        </div>
                                                    </div>
                                                    <div className="space-y-1">
                                                        <label className="text-[9px] font-black text-gray-400 uppercase tracking-wider ml-1">Delivery Address (Optional)</label>
                                                        <input
                                                            type="text"
                                                            placeholder="Delivery Address"
                                                            value={regAddress}
                                                            onChange={(e) => setRegAddress(e.target.value)}
                                                            className="w-full bg-gray-55 border border-gray-200 rounded-xl p-3 text-xs focus:outline-none focus:border-black font-semibold text-gray-905"
                                                        />
                                                    </div>
                                                    <div className="flex gap-2 pt-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => setIsRegistering(false)}
                                                            className="flex-1 py-3.5 border border-gray-250 text-gray-800 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-gray-50 transition-colors"
                                                        >
                                                            Back
                                                        </button>
                                                        <button
                                                            type="submit"
                                                            disabled={guestLoading}
                                                            className="flex-1 py-3.5 bg-black hover:bg-neutral-850 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all"
                                                        >
                                                            {guestLoading ? 'Registering...' : 'Register'}
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </form>
                                    </div>
                                )}
                            </div>
                        </motion.div>
                    </>
                )}
            </AnimatePresence>

            {/* Past Orders History Modal */}
            {showHistory && (
                <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <motion.div 
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className="bg-white border border-gray-200 rounded-[2.5rem] w-full max-w-lg p-6 shadow-2xl relative overflow-hidden flex flex-col max-h-[85vh] text-left"
                    >
                        <div className="flex justify-between items-center pb-4 border-b border-gray-200 shrink-0">
                            <h3 className="font-black text-sm text-gray-900 uppercase tracking-tight">Your Order History</h3>
                            <button 
                                onClick={() => setShowHistory(false)}
                                className="p-1 text-gray-400 hover:text-black rounded-lg transition-colors"
                            >
                                <X size={18} />
                            </button>
                        </div>
                        
                        <div className="flex-1 overflow-y-auto py-4 space-y-4 custom-scrollbar">
                            {pastOrders.length === 0 ? (
                                <div className="text-center py-12 text-gray-450">
                                    <p className="text-xs font-bold uppercase tracking-wider">No orders found</p>
                                    <p className="text-[10px] mt-1">Once you place an order, it will appear here.</p>
                                </div>
                            ) : (
                                pastOrders.map(order => (
                                    <div key={order.id} className="bg-gray-50 border border-gray-200 rounded-2xl p-4 space-y-3">
                                        <div className="flex justify-between items-start">
                                            <div>
                                                <span className="text-[10px] font-black text-white bg-black px-2 py-0.5 rounded-md uppercase tracking-wider">#{order.ticket_number}</span>
                                                <span className="text-[10px] text-gray-500 block mt-1 font-medium">{new Date(order.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    handleReorder(order);
                                                    setShowHistory(false);
                                                }}
                                                className="px-3 py-1.5 bg-black hover:bg-neutral-850 text-white text-[9px] font-black uppercase tracking-wider rounded-xl transition-all shadow-sm"
                                            >
                                                ⚡ Reorder
                                            </button>
                                        </div>
                                        
                                        <div className="space-y-1">
                                            {(order.pos_order_items || []).map((itm, idx) => (
                                                <div key={idx} className="flex justify-between text-[11px] text-gray-700 font-medium">
                                                    <span>{itm.quantity}x {itm.item_name} {itm.instructions ? `(${itm.instructions})` : ''}</span>
                                                    <span className="font-mono text-gray-900 font-bold">KES {Math.round(itm.price * itm.quantity).toLocaleString()}</span>
                                                </div>
                                            ))}
                                        </div>
                                        
                                        <div className="h-px bg-gray-200"></div>
                                        
                                        <div className="flex justify-between items-center text-xs">
                                            <span className="font-bold text-gray-500 uppercase text-[9px] tracking-wider">Option: {order.dining_option}</span>
                                            <span className="font-black text-gray-905 font-mono">Total: KES {Math.round(order.total_amount).toLocaleString()}</span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </motion.div>
                </div>
            )}
        </div>
    );
}
export default MenuMicrosite;
