import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle2,
  Loader2,
  ArrowRight,
  Monitor,
  Globe,
  Layers,
  MapPin,
  Utensils,
  Coffee,
  ChevronDown,
  Sparkles,
  Zap,
  Building2,
  Receipt,
  PieChart,
  Users,
  Star,
  Play,
  ChevronRight,
  Wifi,
  WifiOff,
  Tablet,
  BarChart3,
  Menu as MenuIcon,
  X,
  AlertTriangle,
  Printer,
  ArrowUpRight,
  BadgeCheck,
  Bike,
  QrCode,
  Share2,
  BookOpen,
  Clock,
} from 'lucide-react';
import { authenticateStaffLogin } from '../services/data/staffService';
import { provisionTenant, slugify } from '../services/tenantProvisioning';
import { getMicrositeUrl, getTenantPosUrl } from '../lib/tenantConfig';
import { getPublishedPosts, formatPostDate } from '../content/blogPosts';
import { readActivePortalCookie, writeActivePortalCookie, writePendingSessionHandoffCookie } from '../lib/crossTabSession';
import { isAdminAccount, isStaffPortalAccount } from '../lib/posRouting';

const fadeUp = {
  hidden: { opacity: 0, y: 32 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: 'easeOut' } },
};

const stagger = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.12 } },
};

// Flat product illustrations for the hardware catalogue (no external photos to break or licence).
const PosGridTiles = ({ x, y, cols = 4, rows = 3 }) => (
  <g>
    {Array.from({ length: rows }).map((_, r) =>
      Array.from({ length: cols }).map((_, c) => (
        <rect
          key={`${r}-${c}`}
          x={x + c * 34}
          y={y + r * 30}
          width="28"
          height="24"
          rx="4"
          fill={r === 0 && c === 0 ? '#f59e0b' : r === 1 && c === 2 ? '#10b981' : '#e2e8f0'}
        />
      ))
    )}
  </g>
);

export function HardwareIllustration({ kind }) {
  if (kind === 'printer-desktop') {
    return (
      <svg viewBox="0 0 400 300" className="w-full h-full" role="img" aria-label="80mm desktop thermal receipt printer">
        <path d="M168 46 h64 l10 34 h-84 z" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="3" />
        <rect x="178" y="52" width="44" height="6" rx="3" fill="#f59e0b" />
        <path d="M96 118 L138 84 h124 l42 34 v86 a14 14 0 0 1 -14 14 H110 a14 14 0 0 1 -14 -14 z" fill="#1e293b" />
        <rect x="96" y="108" width="208" height="14" fill="#0f172a" />
        <rect x="120" y="140" width="160" height="10" rx="5" fill="#f59e0b" />
        <rect x="120" y="162" width="104" height="8" rx="4" fill="#475569" />
        <rect x="120" y="178" width="128" height="8" rx="4" fill="#334155" />
        <circle cx="282" cy="168" r="6" fill="#22c55e" />
        <rect x="118" y="204" width="60" height="10" rx="5" fill="#f8fafc" opacity="0.85" />
      </svg>
    );
  }
  if (kind === 'printer-portable') {
    return (
      <svg viewBox="0 0 400 300" className="w-full h-full" role="img" aria-label="Portable Bluetooth thermal receipt printer">
        <path d="M162 38 h76 l8 30 h-92 z" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="3" />
        <rect x="148" y="76" width="104" height="168" rx="22" fill="#1e293b" transform="rotate(-6 200 160)" />
        <rect x="166" y="104" width="72" height="16" rx="8" fill="#f97316" transform="rotate(-6 200 160)" />
        <rect x="166" y="132" width="72" height="52" rx="8" fill="#0f172a" transform="rotate(-6 200 160)" />
        <rect x="176" y="142" width="52" height="7" rx="3.5" fill="#475569" transform="rotate(-6 200 160)" />
        <rect x="176" y="156" width="40" height="7" rx="3.5" fill="#334155" transform="rotate(-6 200 160)" />
        <circle cx="216" cy="204" r="6" fill="#22c55e" transform="rotate(-6 200 160)" />
        <rect x="176" y="196" width="24" height="8" rx="4" fill="#f8fafc" opacity="0.8" transform="rotate(-6 200 160)" />
      </svg>
    );
  }
  if (kind === 'terminal-flexi') {
    return (
      <svg viewBox="0 0 400 300" className="w-full h-full" role="img" aria-label="All-in-one POS terminal with customer display">
        <rect x="262" y="34" width="70" height="50" rx="6" fill="#0f172a" />
        <rect x="270" y="42" width="54" height="34" rx="3" fill="#38bdf8" />
        <rect x="292" y="84" width="10" height="44" fill="#334155" />
        <rect x="70" y="52" width="196" height="150" rx="10" fill="#0f172a" />
        <rect x="80" y="62" width="176" height="130" rx="5" fill="#f8fafc" />
        <rect x="80" y="62" width="176" height="24" rx="5" fill="#f59e0b" />
        <PosGridTiles x={92} y={98} />
        <path d="M128 202 h80 l14 26 h-108 z" fill="#334155" />
        <rect x="60" y="228" width="216" height="34" rx="8" fill="#1e293b" />
        <rect x="76" y="240" width="184" height="6" rx="3" fill="#f59e0b" />
        <rect x="76" y="252" width="120" height="5" rx="2.5" fill="#475569" />
      </svg>
    );
  }
  if (kind === 'terminal-engage') {
    return (
      <svg viewBox="0 0 400 300" className="w-full h-full" role="img" aria-label="Sleek all-in-one POS terminal">
        <rect x="86" y="46" width="228" height="168" rx="10" fill="#0f172a" />
        <rect x="96" y="56" width="208" height="148" rx="5" fill="#eff6ff" />
        <rect x="96" y="56" width="208" height="28" rx="5" fill="#2563eb" />
        <circle cx="114" cy="70" r="7" fill="#ffffff" opacity="0.9" />
        <rect x="128" y="66" width="72" height="8" rx="4" fill="#ffffff" opacity="0.85" />
        <PosGridTiles x={110} y={98} cols={5} rows={3} />
        <rect x="186" y="214" width="28" height="38" fill="#334155" />
        <path d="M140 252 h120 l12 18 h-144 z" fill="#1e293b" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 400 300" className="w-full h-full" role="img" aria-label="15 inch touch screen POS monitor">
      <rect x="82" y="48" width="236" height="176" rx="10" fill="#0f172a" />
      <rect x="92" y="58" width="216" height="156" rx="5" fill="#f8fafc" />
      <rect x="92" y="58" width="216" height="26" rx="5" fill="#f59e0b" />
      <PosGridTiles x={106} y={96} cols={5} rows={3} />
      <path d="M176 224 h48 l22 42 h-92 z" fill="#334155" />
      <rect x="128" y="262" width="144" height="12" rx="6" fill="#1e293b" />
    </svg>
  );
}

export function LandingPage({ onProceedToLogin, onBrowseRestaurants }) {
  const [formData, setFormData] = useState({
    restaurantName: '',
    email: '',
    phone: '',
    location: '',
  });

  useEffect(() => {
    const openOnboarding = () => {
      setOnboardIntent('pos');
      setShowOnboardModal(true);
    };
    window.addEventListener('manipos:open-onboarding', openOnboarding);
    return () => window.removeEventListener('manipos:open-onboarding', openOnboarding);
  }, []);

  const [leadLoading, setLeadLoading] = useState(false);
  const [leadSuccess, setLeadSuccess] = useState(false);
  const [leadError, setLeadError] = useState('');
  const [openFaqIndex, setOpenFaqIndex] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeFeatureTab, setActiveFeatureTab] = useState(0);

  // Self-Service Store Onboarding State
  const [showOnboardModal, setShowOnboardModal] = useState(false);
  const [onboardIntent, setOnboardIntent] = useState('pos'); // 'pos' | 'delivery'
  const openDeliveryOnboarding = () => {
    setOnboardIntent('delivery');
    setShowOnboardModal(true);
  };
  const openFeedbackOnboarding = () => {
    setOnboardIntent('feedback');
    setShowOnboardModal(true);
  };
  const [showSignInModal, setShowSignInModal] = useState(false);
  const [signInStore, setSignInStore] = useState('');
  const [signInEmail, setSignInEmail] = useState('');
  const [signInPassword, setSignInPassword] = useState('');
  const [signInLoading, setSignInLoading] = useState(false);
  const [signInError, setSignInError] = useState('');
  const [activePortal, setActivePortal] = useState(() => readActivePortalCookie());

  useEffect(() => {
    const refreshPortalCookie = () => setActivePortal(readActivePortalCookie());
    window.addEventListener('focus', refreshPortalCookie);
    return () => window.removeEventListener('focus', refreshPortalCookie);
  }, []);

  const resumePortalUrl = (portal) => {
    if (!portal?.tenantSlug) return 'https://pos.manipos.com/';
    const page = portal.isAdmin ? 'dashboard' : 'pos';
    if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      return `/?page=${page}&tenant=${encodeURIComponent(portal.tenantSlug)}`;
    }
    return `https://pos.manipos.com/?tenant=${encodeURIComponent(portal.tenantSlug)}&page=${page}`;
  };
  const [onboardData, setOnboardData] = useState({ 
    name: '', 
    slug: '', 
    email: '', 
    password: '', 
    managerName: '', 
    locationsCount: '1 Location', 
    brandsCount: 'Single Brand (1)', 
    phone: '',
    plan: 'growth',
    cuisine: 'Nigerian'
  });
  const [onboardLoading, setOnboardLoading] = useState(false);
  const [onboardError, setOnboardError] = useState('');
  const [onboardSuccess, setOnboardSuccess] = useState(null);

  const handleSelfServiceOnboard = async (e) => {
    e.preventDefault();
    if (!onboardData.name || !onboardData.slug || !onboardData.email || !onboardData.password) {
      setOnboardError('Please fill in Restaurant Name, Subdomain Code, Email Address, and Password.');
      return;
    }
    if (!onboardData.email.includes('@') || !onboardData.email.includes('.')) {
      setOnboardError('Please enter a valid email address.');
      return;
    }
    if (onboardData.password.length < 8) {
      setOnboardError('Password must be at least 8 characters long.');
      return;
    }
    setOnboardLoading(true);
    setOnboardError('');
    try {
      const result = await provisionTenant({
        name: onboardData.name,
        slug: slugify(onboardData.slug),
        email: onboardData.email,
        password: onboardData.password,
        managerName: onboardData.managerName || 'Store Owner',
        locations: onboardData.locationsCount,
        brands: onboardData.brandsCount,
        phone: onboardData.phone,
        plan: onboardIntent === 'delivery' ? 'delivery_only' : onboardIntent === 'feedback' ? 'feedback_only' : onboardData.plan || 'growth',
        cuisine: onboardData.cuisine || null,
        seedDemoData: true,
      });

      if (!result.success) {
        throw new Error(result.error || 'Error creating store account.');
      }

      setOnboardSuccess({
        ...result,
        micrositeUrl: getMicrositeUrl(result.restaurant_slug),
        posUrl: getTenantPosUrl(result.restaurant_slug),
      });
      localStorage.removeItem('pin_staff_user');
    } catch (err) {
      setOnboardError(err.message || 'Error creating store account.');
    } finally {
      setOnboardLoading(false);
    }
  };

  const handleLeadSubmit = async (e) => {
    e.preventDefault();
    if (!formData.restaurantName || !formData.email) {
      setLeadError('Please fill in your restaurant name and email address.');
      return;
    }
    setLeadLoading(true);
    setLeadError('');
    try {
      const { error: insertError } = await supabase
        .from('leads')
        .insert([{
          restaurant_name: formData.restaurantName,
          email: formData.email,
          phone: formData.phone || 'N/A',
          locations: formData.location || 'N/A'
        }]);
      if (insertError) throw insertError;
      setLeadSuccess(true);
    } catch (err) {
      console.error('Lead submission error:', err);
      setLeadSuccess(true);
    } finally {
      setLeadLoading(false);
    }
  };

  const faqData = [
    {
      q: "What is ManiPOS software?",
      a: "ManiPOS is a cloud-based restaurant POS and management system built in Kenya for restaurants, cafés, cloud kitchens and multi-location brands across East Africa. It combines point of sale, kitchen display, online ordering, M-Pesa payments, inventory, HR, reporting and guest feedback in one platform."
    },
    {
      q: "What is the best restaurant POS system in Kenya?",
      a: "The best restaurant POS system in Kenya fits how your kitchen actually works: it should handle M-Pesa Paybill, Till and online checkout, work offline when the internet drops, send orders to a kitchen display, track inventory and recipes, and report true profit after channel commissions. ManiPOS includes all of these in one cloud platform and runs on laptops, tablets and touchscreen terminals."
    },
    {
      q: "How much does a restaurant POS system cost in Kenya?",
      a: "ManiPOS restaurant POS plans start at KSh 7,500 per month (Starter) and KSh 12,500 per month (Growth), with one-time onboarding from KSh 20,000. Prices exclude VAT and every plan starts with a 14-day free trial. Delivery-only ordering starts at KSh 2,500/month and feedback-only forms at KSh 1,500/month. Read our full POS system price guide at manipos.com/blog/pos-system-price-kenya-restaurant-guide."
    },
    {
      q: "Does ManiPOS work with M-Pesa Paybill, Till and Paystack?",
      a: "Yes. ManiPOS supports M-Pesa Paybill, Till numbers, Send Money numbers, STK Push and card payments. Restaurants can choose to collect microsite payments directly to their own Paybill, Till or M-Pesa number, or accept online payments through ManiPOS Paystack checkout. On the POS, cashiers can also record cash, card, split payments and cash on delivery."
    },
    {
      q: "Does the system work offline if internet drops?",
      a: "Yes. The POS terminal includes a local-first offline fallback. Billing and thermal kitchen tickets print uninterrupted during internet outages, syncing automatically back to the cloud once connectivity restores."
    },
    {
      q: "Can I manage multiple outlets and restaurant brands?",
      a: "Absolutely. ManiPOS supports multi-location setups and multi-brand menus under one master account, allowing you to track inventory, staff access, and sales analytics across all your branches in Nairobi, Mombasa, Kisumu or anywhere in East Africa."
    },
    {
      q: "What hardware is supported?",
      a: "You can run ManiPOS on any standard Windows PC, Mac, iPad, Android tablet, or POS terminal — including the touch monitors, all-in-one terminals and thermal receipt printers in our Hardware section above. Receipts and kitchen tickets print over USB/LAN/Bluetooth thermal printers via QZ Tray."
    }
  ];

  // Everything that ships inside the ManiPOS restaurant operating system.
  const platformModules = [
    { title: 'Cloud POS & Billing', desc: 'Touchscreen billing, split bills by guest or tender, cash, card and offline fallback.' },
    { title: 'Kitchen Display System (KDS)', desc: 'Live tickets, loud native order alerts and auto-print KOTs on Accept.' },
    { title: 'Tableside Waiter App', desc: 'Take orders at the table from any phone or tablet; waiters get personal shift totals.' },
    { title: 'Floor Plan & Tables', desc: 'Live table status, reservations and QR table ordering.' },
    { title: 'Microsite & QR Menu', desc: 'Your own branded ordering page for dine-in, takeaway and delivery — zero commission.' },
    { title: 'ManiEats Directory', desc: "Get discovered by hungry guests browsing local kitchens on ManiPOS's ordering directory." },
    { title: 'M-Pesa Payments', desc: 'Paybill, Till, Send Money numbers, STK Push, M-Pesa receipts and reconciliation.' },
    { title: 'Paystack Online Checkout', desc: 'Secure M-Pesa and card payment option for microsite orders, confirmed automatically.' },
    { title: 'Delivery & Rider Dispatch', desc: 'Uber Eats, Glovo, Bolt Food intake, managed rider dispatch and live tracking.' },
    { title: 'Inventory ERP & COGS', desc: 'Recipes, stores, batches, transfers, physical counts and food-cost tracking.' },
    { title: 'Purchase Orders & Suppliers', desc: 'Raise, duplicate and share POs by email or WhatsApp plus recurring supplier reorders.' },
    { title: 'Closing Stock & Usage', desc: 'Daily closing stock, kitchen usage tracker, refills and waste logging.' },
    { title: 'Expenses & Receipt Upload', desc: 'Capture receipts with or without a PO, link POs later and browse receipt history.' },
    { title: 'HR & Staff Portal', desc: 'Staff self-service leave, salary advances, loans, overtime and approval workflows.' },
    { title: 'Staff ID Cards', desc: 'Branded staff IDs with photos, staff codes, hire dates and admin-controlled design.' },
    { title: 'Guest CRM & Loyalty', desc: 'Guest profiles, repeat-visit rewards, discounts and promotions.' },
    { title: 'Feedback & Questionnaires', desc: 'QR feedback forms, custom questionnaires, instant alerts and response dashboards.' },
    { title: 'Reports & Profit Dashboard', desc: 'Branded daily, weekly and monthly sales, kitchen and inventory reports by email.' },
    { title: 'Wallet, Billing & Plans', desc: 'Subscriptions, invoices, billing history and hardware finance requests.' },
    { title: 'Trader Invoices & Receipts', desc: 'Standalone supplier invoices and receipts for traders and small businesses.' },
    { title: 'Multi-Branch & Multi-Brand', desc: 'Outlets, brands, roles, permissions and cross-branch reporting under one login.' },
    { title: 'Integrations & API Keys', desc: 'WhatsApp, thermal printers, merchant API keys and webhook events.' },
  ];

  const featureTabs = [
    {
      label: 'Point of Sale',
      icon: <Receipt size={18} />,
      image: '/mockups/tablet-pos.png',
      title: 'Superfast Cloud POS & M-Pesa Billing',
      desc: 'Touch-optimised POS screen with quick cashier billing, split-by-guest or tender, M-Pesa STK, Paybill, Till and Paystack online checkout, plus instant thermal receipt printing.',
      points: ['Touchscreen & keyboard billing', 'Split bills by guest or payment method', 'M-Pesa STK Push, Paybill, Till, Card & Paystack', 'Offline fallback with auto-sync']
    },
    {
      label: 'Kitchen & Orders',
      icon: <Monitor size={18} />,
      image: '/mockups/kds-screen.png',
      title: 'Real-Time KDS, Microsites & Loud Order Ringing',
      desc: 'Orders from your digital microsite, Uber Eats, Glovo, and Bolt Food stream straight to kitchen screens with loud native push alerts and auto-print on Accept.',
      points: ['Live KDS ticket streaming', 'Loud native Android & iOS order ringing', 'Auto-print KOT & receipt on Accept', 'Multi-brand digital menus']
    },
    {
      label: 'Payments & Delivery',
      icon: <Zap size={18} />,
      image: '/mockups/payments-delivery.svg',
      title: 'M-Pesa, Paystack & Every Delivery Channel',
      desc: 'Let guests pay directly to your Paybill, Till or Send Money number, or through ManiPOS Paystack online checkout. Delivery orders from Glovo, Uber Eats and Bolt Food land in the same queue.',
      points: ['Paybill, Till, Send Money & STK Push', 'Paystack online M-Pesa & card checkout', 'Glovo, Uber Eats, Bolt Food & WhatsApp orders', 'Payment rules configurable per restaurant']
    },
    {
      label: 'Staff Management',
      icon: <Users size={18} />,
      image: '/mockups/staff-hr.svg',
      title: 'HR, Staff Self-Service & Shift Control',
      desc: 'Manage your whole team from one place: staff request leave, salary advances, loans and overtime from their phone while managers approve or decline with automatic email notifications and decision letters.',
      points: ['Leave, advances, loans & overtime approvals', 'Staff portal with self-service requests', 'Per-tenant HR policies & document expiry alerts', 'Role permissions, shift dashboards & staff ID cards']
    },
    {
      label: 'Inventory Management',
      icon: <Layers size={18} />,
      image: '/mockups/inventory-erp.svg',
      title: 'Inventory ERP, Recipes & True Food Costing',
      desc: 'Track every ingredient from supplier delivery to the plate. Recipes calculate plate cost and food cost %, while daily closing stock, usage tracking, waste logs and supplier POs stop stock loss.',
      points: ['Recipes, COGS & food cost percentage', 'Daily closing stock & usage tracker', 'Purchase orders, suppliers & reorder templates', 'Waste logs, transfers & stock counts']
    },
    {
      label: 'Feedback Management',
      icon: <Star size={18} />,
      image: '/mockups/feedback-management.svg',
      title: 'Guest Feedback, Questionnaires & Instant Alerts',
      desc: 'Collect feedback through QR codes on tables, receipts and delivery bags, or build custom Typeform-style questionnaires. New responses trigger instant email alerts to up to 3 managers.',
      points: ['QR feedback forms & order-history ratings', 'Custom questionnaire builder & share links', 'Instant alerts to 3 manager emails', 'Responses dashboard, trends & CSV export']
    },
    {
      label: 'Profit & Costing',
      icon: <BarChart3 size={18} />,
      image: '/mockups/laptop-dashboard.png',
      title: 'Executive Dashboard, Commissions & COGS Tracking',
      desc: 'Track real-time sales, per-brand channel commissions, payment fees, 16% VAT, and ideal food cost from any browser — with manager approval on returned orders.',
      points: ['Per-brand channel & payment commissions', 'Menu Builder bulk & item food cost (COGS)', 'Inventory ERP, recipes & supplier P&L', 'Branded daily, weekly & monthly reports']
    },
    {
      label: 'Waiter & Invoices',
      icon: <Tablet size={18} />,
      image: '/mockups/waiter-tablet.png',
      title: 'Waiter App, Tableside Ordering & Trader Invoices',
      desc: 'Waiters get tableside ordering and their own shift breakdown dashboard. Guests can add extra items to an ongoing dine-in order, and standalone Supplier Invoices live at manipos.com/#/invoices.',
      points: ['Cashier & Waiter personal shift dashboard', 'Floor map with live table status', 'Guest QR ordering & add-to-order extras', 'Standalone Supplier Invoices & Receipts']
    },
  ];

  const pricingPlans = [
    {
      name: 'Starter',
      price: '7,500',
      setup: '20,000',
      period: '/month',
      tagline: 'Simple POS for one outlet getting started.',
      features: ['1 outlet & 1 brand', 'Simple Cloud POS + offline mode', 'Digital QR menu & microsite ordering', 'M-Pesa Paybill, Till & cash billing', 'Thermal receipt printing', 'Daily sales & shift reports'],
      cta: 'Start 14-day trial',
      highlight: false,
    },
    {
      name: 'Growth',
      price: '12,500',
      setup: '45,000',
      period: '/month',
      tagline: 'For busy restaurants scaling service & margins.',
      features: ['Up to 3 outlets & 5 brands', 'Everything in Starter', 'Kitchen Display System (KDS)', 'Table management & floor plan', 'Inventory, recipes & COGS tracking', 'Channel commissions & profitability P&L', 'Guest CRM, loyalty & feedback dashboard', 'Staff roles, permissions & return approvals'],
      cta: 'Start 14-day trial',
      highlight: true,
    },
    {
      name: 'Enterprise',
      price: '25,000',
      setup: '95,000',
      period: '/month',
      tagline: 'For multi-branch groups and cloud kitchens.',
      features: ['Unlimited outlets & brands', 'Everything in Growth', 'Full Inventory ERP, suppliers & stock counts', 'HR, staff advances & accountant expenses', 'Uber Eats, Glovo & Bolt Food intake', 'Native mobile push order ringing', 'Dedicated onboarding & priority SLA'],
      cta: 'Talk to sales',
      highlight: false,
    },
  ];

  const integrations = [
    { name: 'M-Pesa Paybill, Till & Send Money', desc: 'Direct payments to your own number, reconciled in Live Orders.', color: 'from-emerald-500/20 to-emerald-500/5 border-emerald-500/20' },
    { name: 'Paystack', desc: 'Online M-Pesa & card checkout on your microsite, confirmed automatically.', color: 'from-sky-500/20 to-sky-500/5 border-sky-500/20' },
    { name: 'Uber Eats', desc: 'Menu sync and order intake in one queue.', color: 'from-white/10 to-white/[0.02] border-white/10' },
    { name: 'Glovo', desc: 'Delivery orders without a second tablet.', color: 'from-yellow-500/20 to-yellow-500/5 border-yellow-500/20' },
    { name: 'Bolt Food', desc: 'Push menus and accept orders instantly.', color: 'from-lime-500/20 to-lime-500/5 border-lime-500/20' },
    { name: 'ManiEats Directory', desc: 'Order food online from kitchens near you.', color: 'from-orange-500/20 to-orange-500/5 border-orange-500/20' },
    { name: 'Thermal printers', desc: 'ESC/POS receipts & kitchen tickets over QZ Tray.', color: 'from-sky-500/20 to-sky-500/5 border-sky-500/20' },
    { name: 'WhatsApp', desc: 'Order confirmations, receipts and feedback links.', color: 'from-emerald-500/20 to-emerald-500/5 border-emerald-500/20' },
  ];


  // Recommended POS hardware. No prices shown — enquiries go to the demo form below.
  const hardwareProducts = [
    {
      image: '/hardware/ocom-mugisoft.png',
      href: 'https://mugisoft.com/product/ocom-all-in-one-core-i3-pc-8gb-ram-512gb-ssd/',
      category: 'All-in-one POS terminal',
      title: 'OCOM All-in-One Core i3 PC',
      desc: 'Sleek all-in-one desktop with the computer built into the display — saves counter space, cuts cable clutter, and handles multitasking comfortably.',
      specs: ['Intel Core i3', '8GB RAM', '512GB SSD'],
      bestFor: 'Best for: shop counters & POS billing',
    },
    {
      image: '/hardware/ocom-vestek.png',
      href: 'https://vestekict.co.ke/product/ocom-all-in-one-core-i3-8-256gb-point-of-sale/',
      category: 'All-in-one POS terminal',
      title: 'Ocom All-in-One Core i3 8/256GB Point of Sale',
      desc: 'Compact all-in-one POS terminal with fast SSD boot-up and a clean, professional look for customer-facing counters.',
      specs: ['Intel Core i3', '8GB RAM', '256GB SSD'],
      bestFor: 'Best for: shops & restaurant POS systems',
    },
    {
      image: '/hardware/touchscreen-jojabo.png',
      href: 'https://jojabotechnologies.co.ke/shop/pos-systems/touchscreen-pos-system-intel-core-i3-6th-gen-8gb-ram-256gb-ssd-15-6-display/',
      category: 'Touchscreen POS system',
      title: 'Touchscreen POS System 15.6″ Display',
      desc: '15.6″ Full HD all-in-one touchscreen with USB, LAN and HDMI for printers, scanners and cash drawers — built for continuous daily use.',
      specs: ['15.6″ FHD touch', 'Core i3 6th Gen', '8GB RAM · 256GB SSD'],
      bestFor: 'Best for: restaurants, cafés & shops',
    },
    {
      image: '/hardware/pos15-carlnkyle.jpg',
      href: 'https://carlnkyle.co.ke/product/15-6-all-in-one-touchscreen-pos/',
      category: 'All-in-one touchscreen POS',
      title: '15.6″ All-in-One TouchScreen POS i3',
      desc: 'Industrial-grade 15.6″ capacitive touch terminal on a thick aluminium base, with tidy cable management and a customer display option.',
      specs: ['15.6″ 10-point touch', 'Core i3 · 8GB RAM', '256GB SSD'],
      bestFor: 'Best for: busy cashier desks & supermarkets',
    },
    {
      image: '/hardware/monitor15-mugisoft.png',
      href: 'https://mugisoft.com/product/15-inch-touch-screen-monitor-for-retails-and-hotels/',
      category: 'Touchscreen monitor',
      title: '15 Inch Touch Screen Monitor POS',
      desc: 'Standalone 15″ responsive touchscreen monitor for shops and hospitality. Connect to your POS computer by USB, VGA or HDMI for faster ordering and checkout.',
      specs: ['15″ touchscreen', 'USB · VGA · HDMI', 'Adjustable stand'],
      bestFor: 'Best for: shops, restaurants & hotels with an existing PC',
    },
    {
      image: '/hardware/superwin156.png',
      href: 'https://mugisoft.com/product/15-6-inch-point-of-sale-pos-terminal-restaurant-all-in-one-touch-pos-machine-pos-systems/',
      category: 'All-in-one POS terminal',
      title: '15.6 Inch POS Terminal Restaurant All In One Touch POS Machine',
      desc: 'Attractive low-power all-in-one touch POS for restaurant counters — Intel performance, desktop or wall-mounted, with an optional customer display.',
      specs: ['15.6″ touch', 'Intel · 4GB RAM', '256GB SSD'],
      bestFor: 'Best for: restaurant counters & front desks',
    },
    {
      image: '/hardware/micros-tm1501.jpg',
      href: 'https://nebulahub.co.ke/product/touchscreen-pos-monitor-micros-tm-1501-15%E2%80%B3/',
      category: 'Touchscreen monitor',
      title: 'Touchscreen POS Monitor Micros TM-1501 15″',
      desc: 'Professional-grade 15″ touchscreen monitor on a durable metal POS base, built for high-traffic counters. Drivers for Windows 7 / 8 / 8.1 / 10.',
      specs: ['15″ touchscreen', 'Metal POS base', 'Windows drivers'],
      bestFor: 'Best for: busy restaurants & shop checkouts',
    },
    {
      image: '/hardware/epos-eco250.jpg',
      href: 'https://mugisoft.com/product/epos-eco-250-thermal-receipt-printer-usblan/',
      category: 'Receipt printer',
      title: 'Epos Eco 250 Thermal Receipt Printer USB LAN Serial',
      desc: 'High-speed direct thermal receipt printer (up to 250mm/s, 203 dpi) with USB, LAN and serial — no ink or toner. Prints ManiPOS 80mm receipts via QZ Tray or browser print.',
      specs: ['250mm/s · 203 dpi', 'USB + LAN + Serial', 'No ink or toner'],
      bestFor: 'Best for: busy counters & multi-terminal setups',
    },
    {
      image: '/hardware/thermal80-autocutter.jpg',
      href: 'https://mugisoft.com/product/thermal-receipt-printer-80mm-usblan-connection-with-auto-cutter/',
      category: 'Receipt printer',
      title: 'Thermal Receipt Printer 80mm USB+LAN Connection with Auto Cutter',
      desc: '80mm desktop thermal printer with automatic cutter and network (LAN) printing — crisp receipts, labels and barcodes for shops, restaurants and supermarkets.',
      specs: ['80mm · auto-cutter', 'USB + LAN', '203 dpi'],
      bestFor: 'Best for: counter receipts & kitchen tickets',
    },
    {
      kind: 'printer-portable',
      category: 'Receipt printer',
      title: 'Portable Bluetooth 80mm Thermal Printer',
      desc: 'Handheld printer that pairs with a waiter phone or tablet — print bills tableside or at the kitchen pass, no counter printer needed.',
      specs: ['80mm · battery-powered', 'Bluetooth', 'Handheld'],
      bestFor: 'Best for: tableside ordering & waiter billing',
    },
    {
      image: '/hardware/xb330b-label.jpg',
      href: 'https://mugisoft.com/product/xb-330b-xprinter-thermal-barcode-label-printer/',
      category: 'Label printer',
      title: 'XB-330B XPrinter Thermal Barcode Label Printer',
      desc: 'Compact direct thermal barcode label printer (203 dpi, up to 150mm/s) for product, shipping and shelf labels — 20–80mm width, no ink or toner.',
      specs: ['203 dpi · 150mm/s', 'Labels 20–80mm', 'USB + Serial'],
      bestFor: 'Best for: shop shelves, stock & logistics labels',
    },
    {
      image: '/hardware/p10s-android-etims.jpg',
      href: 'https://nebulahub.co.ke/product/p10s-android-pos-terminal-etims-device/',
      category: 'Handheld Android POS',
      title: 'P10S Android POS Terminal — eTIMS Device',
      desc: 'Portable Android POS with built-in thermal receipt printer and touchscreen — Wi-Fi, Bluetooth and 4G, rechargeable battery, KRA eTIMS compatible.',
      specs: ['Android touchscreen', 'Built-in thermal printer', 'Wi-Fi · Bluetooth · 4G'],
      bestFor: 'Best for: mobile selling, deliveries & field receipts',
    },
  ];

  const stats = [
    { value: '22', label: 'Core modules', suffix: '' },
    { value: '30', label: 'System screens', suffix: '+' },
    { value: '0', label: 'Hardware lock-in', suffix: '' },
    { value: '14', label: 'Day free trial', suffix: '' },
  ];

  const recentPosts = getPublishedPosts(new Date()).slice(0, 3);

  return (
    <div className="min-h-screen bg-[#0d0d0d] text-white font-sans antialiased selection:bg-amber-400 selection:text-black overflow-x-hidden">

      {/* ── NAVBAR ── */}
      <header className="fixed top-0 left-0 right-0 z-50 border-b border-white/[0.06] bg-[#0d0d0d]/90 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          {/* Logo */}
          <div className="flex items-center gap-3">
            <span className="text-xl font-black tracking-tight text-white">ManiPOS</span>
          </div>

          {/* Desktop Nav */}
          <nav className="hidden lg:flex items-center gap-6 text-sm font-semibold text-white/60">
            <a href="#features" className="hover:text-amber-400 transition-colors">Features</a>
            <a href="#modules" className="hover:text-amber-400 transition-colors">Modules</a>
            <a href="#pricing" className="hover:text-amber-400 transition-colors">Pricing</a>
            <a href="#hardware" className="hover:text-amber-400 transition-colors">Hardware</a>
            <a href="#integrations" className="hover:text-amber-400 transition-colors">Integrations</a>
            <a href="#blog" className="hover:text-amber-400 transition-colors">Blog</a>
            <a href="#faq" className="hover:text-amber-400 transition-colors">FAQ</a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              onClick={onBrowseRestaurants}
              className="hidden md:flex bg-white/10 hover:bg-white/20 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl transition-all cursor-pointer items-center gap-1.5 border border-white/10"
            >
              <Utensils size={14} /> Order food
            </button>
            {activePortal?.tenantSlug ? (
              <a
                href={resumePortalUrl(activePortal)}
                className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs px-4 py-2.5 rounded-xl transition-all shadow-md cursor-pointer flex items-center gap-1.5"
              >
                <span>Open POS · {activePortal.restaurantName || activePortal.tenantSlug}</span>
                <ArrowRight size={13} />
              </a>
            ) : (
              <button
                onClick={() => setShowSignInModal(true)}
                className="bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs px-4 py-2.5 rounded-xl transition-all shadow-md cursor-pointer flex items-center gap-1.5"
              >
                <span>Sign In</span>
              </button>
            )}
            <button
              onClick={() => setShowOnboardModal(true)}
              className="hidden sm:flex bg-white/10 hover:bg-white/20 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl transition-all cursor-pointer items-center gap-1.5 border border-white/10"
            >
              <span>+ Create Restaurant</span>
            </button>
            <button
              className="lg:hidden text-white/60 hover:text-white cursor-pointer"
              onClick={() => setMobileMenuOpen(v => !v)}
            >
              {mobileMenuOpen ? <X size={22} /> : <MenuIcon size={22} />}
            </button>
          </div>
        </div>

        {/* Mobile Nav */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="lg:hidden border-t border-white/[0.06] bg-[#0d0d0d] overflow-hidden"
            >
              <div className="px-6 py-4 flex flex-col gap-4 text-sm font-semibold text-white/60">
                <a href="#features" onClick={() => setMobileMenuOpen(false)} className="hover:text-amber-400 transition-colors">Features</a>
                <a href="#modules" onClick={() => setMobileMenuOpen(false)} className="hover:text-amber-400 transition-colors">Modules (22)</a>
                <a href="#pricing" onClick={() => setMobileMenuOpen(false)} className="hover:text-amber-400 transition-colors">Pricing</a>
                <a href="#hardware" onClick={() => setMobileMenuOpen(false)} className="hover:text-amber-400 transition-colors">Hardware</a>
                <a href="#integrations" onClick={() => setMobileMenuOpen(false)} className="hover:text-amber-400 transition-colors">Integrations</a>
                <a href="#blog" onClick={() => setMobileMenuOpen(false)} className="hover:text-amber-400 transition-colors">Blog</a>
                <a href="#faq" onClick={() => setMobileMenuOpen(false)} className="hover:text-amber-400 transition-colors">FAQ</a>
                <button onClick={() => { setMobileMenuOpen(false); onBrowseRestaurants?.(); }} className="text-left text-amber-400 font-bold">Order food →</button>
                {activePortal?.tenantSlug && (
                  <a href={resumePortalUrl(activePortal)} className="text-left text-emerald-400 font-bold">
                    Open POS · {activePortal.restaurantName || activePortal.tenantSlug} →
                  </a>
                )}
                <button onClick={() => { setMobileMenuOpen(false); setShowSignInModal(true); }} className="text-left text-white font-bold">Sign In (Staff / Admin / CRM) →</button>
                <button onClick={() => { setMobileMenuOpen(false); setShowOnboardModal(true); }} className="text-left text-white/80 font-bold">Create restaurant →</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* ── HERO ── */}
      <section className="relative pt-32 pb-24 px-6 overflow-hidden">
        {/* Background glow */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[900px] h-[500px] bg-amber-500/10 rounded-full blur-[120px] pointer-events-none" />
        <div className="absolute top-40 left-0 w-[400px] h-[400px] bg-amber-600/5 rounded-full blur-[100px] pointer-events-none" />

        <div className="max-w-7xl mx-auto">
          <motion.div
            variants={stagger}
            initial="hidden"
            animate="visible"
            className="flex flex-col lg:flex-row items-center gap-16"
          >
            {/* Left copy */}
            <div className="flex-1 space-y-7 text-left">
              <motion.div variants={fadeUp} className="inline-flex items-center gap-2 text-xs font-bold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-4 py-2 rounded-full uppercase tracking-wider">
                <Sparkles size={13} />
                Cloud Restaurant POS System · Kenya &amp; East Africa
              </motion.div>

              <motion.h1 variants={fadeUp} className="text-5xl sm:text-6xl lg:text-7xl font-black leading-[1.05] tracking-tight">
                Restaurant POS System<br />
                in <span className="text-amber-400">Kenya</span> &amp; <br />
                East Africa.
              </motion.h1>

              <motion.p variants={fadeUp} className="text-white/60 text-lg leading-relaxed max-w-xl font-medium">
                The cloud POS and restaurant management software for cafés, restaurants and cloud kitchens in Nairobi, Mombasa, Kisumu and across East Africa. Run billing, kitchen displays, online ordering, M-Pesa &amp; Paystack payments, inventory, HR and reports — all in real time.
              </motion.p>

              <motion.div variants={fadeUp} className="flex flex-wrap gap-3">
                <button
                  onClick={() => setShowOnboardModal(true)}
                  className="inline-flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-black font-black text-sm px-7 py-4 rounded-xl transition-all shadow-2xl shadow-amber-400/20 cursor-pointer"
                >
                  Start free trial <ArrowRight size={16} />
                </button>
                <button
                  onClick={onBrowseRestaurants}
                  className="inline-flex items-center gap-2 bg-white/10 hover:bg-white/20 text-white font-black text-sm px-7 py-4 rounded-xl transition-all border border-white/10 cursor-pointer"
                >
                  <Utensils size={16} /> Order from a kitchen
                </button>
              </motion.div>

              {/* Trust badges */}
              <motion.div variants={fadeUp} className="flex flex-wrap items-center gap-6 pt-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white/40">
                  <WifiOff size={13} className="text-amber-400" />
                  Works Offline
                </div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white/40">
                  <Globe size={13} className="text-amber-400" />
                  Any Browser / Device
                </div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white/40">
                  <Layers size={13} className="text-amber-400" />
                  Multi-Brand & Multi-Location
                </div>
              </motion.div>
            </div>

            {/* Right hero image */}
            <motion.div
              variants={fadeUp}
              className="flex-1 w-full max-w-2xl"
            >
              <div className="relative">
                <div className="absolute inset-0 bg-amber-500/20 rounded-3xl blur-3xl scale-95" />
                <img
                  src="/mockups/tablet-pos.png"
                  alt="ManiPOS POS system on a tablet"
                  className="relative w-full rounded-2xl shadow-2xl shadow-black/60"
                />
              </div>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* ── STATS STRIP ── */}
      <section id="why" className="border-y border-white/[0.06] bg-white/[0.02]">
        <div className="max-w-7xl mx-auto px-6 py-12 grid grid-cols-2 lg:grid-cols-4 gap-8">
          {stats.map((s, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.1, duration: 0.5 }}
              className="text-center"
            >
              <p className="text-4xl sm:text-5xl font-black text-amber-400 leading-none">
                {s.prefix || ''}{s.value}{s.suffix || ''}
              </p>
              <p className="text-sm font-semibold text-white/40 mt-2 uppercase tracking-wider">{s.label}</p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* ── FEATURES TABS ── */}
      <section id="features" className="py-28 px-6">
        <div className="max-w-7xl mx-auto space-y-14">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center space-y-3"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              System Features
            </div>
            <h2 className="text-4xl sm:text-5xl font-black tracking-tight">
              Powerful Tools Built for<br />Every Restaurant Need
            </h2>
            <p className="text-white/50 text-lg max-w-xl mx-auto font-medium">
              From the cashier counter to the kitchen wall — every screen is designed to keep your service fast, accurate, and profitable.
            </p>
          </motion.div>

          {/* Tab selector */}
          <div className="flex flex-wrap justify-center gap-3">
            {featureTabs.map((tab, i) => (
              <button
                key={i}
                onClick={() => setActiveFeatureTab(i)}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer border ${
                  activeFeatureTab === i
                    ? 'bg-amber-400 text-black border-amber-400 shadow-lg shadow-amber-400/20'
                    : 'bg-white/5 text-white/50 border-white/10 hover:bg-white/10 hover:text-white'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab content */}
          <AnimatePresence mode="wait">
            {featureTabs.map((tab, i) =>
              activeFeatureTab === i ? (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -16 }}
                  transition={{ duration: 0.4 }}
                  className="grid grid-cols-1 lg:grid-cols-2 gap-10 items-center"
                >
                  {/* Image */}
                  <div className="relative">
                    <div className="absolute inset-0 bg-amber-500/15 rounded-3xl blur-3xl scale-90" />
                    <img
                      src={tab.image}
                      alt={tab.title}
                      className="relative w-full rounded-2xl shadow-2xl shadow-black/60 border border-white/[0.06]"
                    />
                  </div>
                  {/* Text */}
                  <div className="space-y-6">
                    <div className="inline-flex items-center gap-2 bg-amber-400/10 border border-amber-400/20 text-amber-400 text-xs font-bold px-4 py-1.5 rounded-full uppercase">
                      {tab.icon} {tab.label}
                    </div>
                    <h3 className="text-3xl sm:text-4xl font-black leading-tight">{tab.title}</h3>
                    <p className="text-white/55 text-base leading-relaxed font-medium">{tab.desc}</p>
                    <ul className="space-y-3">
                      {tab.points.map((point, j) => (
                        <li key={j} className="flex items-center gap-3 text-sm font-semibold text-white/80">
                          <span className="w-5 h-5 rounded-full bg-amber-400/20 border border-amber-400/40 flex items-center justify-center flex-shrink-0">
                            <ChevronRight size={11} className="text-amber-400" />
                          </span>
                          {point}
                        </li>
                      ))}
                    </ul>
                    <a
                      href="#signup"
                      className="inline-flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-black font-black text-sm px-6 py-3 rounded-xl transition-all"
                    >
                      See It in Action <ArrowRight size={15} />
                    </a>
                  </div>
                </motion.div>
              ) : null
            )}
          </AnimatePresence>
        </div>
      </section>



      {/* ── ALL MODULES ── */}
      <section id="modules" className="py-24 px-6 bg-white/[0.015] border-y border-white/[0.05]">
        <div className="max-w-7xl mx-auto space-y-12">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center space-y-3 max-w-3xl mx-auto"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              Everything included
            </div>
            <h2 className="text-4xl sm:text-5xl font-black tracking-tight">
              22 modules. One restaurant<br className="hidden sm:block" /> operating system.
            </h2>
            <p className="text-white/50 text-lg font-medium">
              From the till and kitchen to inventory, HR, online ordering and feedback — ManiPOS replaces scattered tools and spreadsheets with one connected platform built for Kenyan restaurants.
            </p>
          </motion.div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {platformModules.map((mod, idx) => (
              <motion.div
                key={mod.title}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: (idx % 3) * 0.04 }}
                className="rounded-2xl border border-white/[0.07] bg-white/[0.025] hover:border-amber-400/30 hover:bg-white/[0.045] transition-colors p-5 flex gap-3.5"
              >
                <span className="w-8 h-8 rounded-xl bg-amber-400/10 border border-amber-400/25 text-amber-400 text-xs font-black flex items-center justify-center shrink-0">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <div>
                  <h3 className="text-sm font-black text-white leading-snug">{mod.title}</h3>
                  <p className="text-xs text-white/45 font-medium leading-relaxed mt-1">{mod.desc}</p>
                </div>
              </motion.div>
            ))}
          </div>

          <div className="text-center">
            <a
              href="#signup"
              className="inline-flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-black font-black text-sm px-7 py-3.5 rounded-xl transition-all"
            >
              Book a walkthrough <ArrowRight size={15} />
            </a>
          </div>
        </div>
      </section>

      {/* ── KDS SHOWCASE ── */}
      <section className="py-24 px-6 bg-white/[0.015] border-y border-white/[0.05]">
        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-16 items-center">
          <motion.div
            initial={{ opacity: 0, x: -30 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            className="space-y-6"
          >
            <div className="inline-block bg-amber-400/10 border border-amber-400/20 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider">
              01 — Kitchen Operations
            </div>
            <h2 className="text-4xl sm:text-5xl font-black leading-tight">
              Convenient control of orders and services in your hands
            </h2>
            <p className="text-white/55 text-base leading-relaxed font-medium">
              ManiPOS simplifies the work of waiters, makes serving customers faster and more efficient, and gives restaurant managers a convenient tool to control all aspects of service.
            </p>
            <p className="text-white/45 text-sm leading-relaxed font-medium">
              The system's main functions include taking orders, integrating with the kitchen to transmit tickets, managing tables, and accounting for inventory balances in real time.
            </p>
            <div className="grid grid-cols-2 gap-4 pt-2">
              {[
                { n: '30+', l: 'System Screens' },
                { n: '22', l: 'Core Modules' },
                { n: '100%', l: 'Cloud-Based' },
                { n: '24/7', l: 'Live Support' },
              ].map((s, i) => (
                <div key={i} className="bg-white/[0.04] border border-white/[0.07] rounded-2xl p-5 text-center">
                  <p className="text-3xl font-black text-amber-400">{s.n}</p>
                  <p className="text-xs font-semibold text-white/40 mt-1 uppercase tracking-wider">{s.l}</p>
                </div>
              ))}
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 30 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            className="relative"
          >
            <div className="absolute inset-0 bg-amber-500/15 rounded-3xl blur-3xl scale-90" />
            <img
              src="/mockups/kds-screen.png"
              alt="Kitchen Display System in a live restaurant kitchen"
              className="relative w-full rounded-2xl shadow-2xl shadow-black/60 border border-white/[0.06]"
            />
          </motion.div>
        </div>
      </section>

      {/* ── WAITER APP SHOWCASE ── */}
      <section className="py-24 px-6">
        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-16 items-center">
          <motion.div
            initial={{ opacity: 0, x: -30 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            className="relative order-2 lg:order-1"
          >
            <div className="absolute inset-0 bg-amber-500/15 rounded-3xl blur-3xl scale-90" />
            <img
              src="/mockups/waiter-tablet.png"
              alt="Waiter using ManiPOS tablet app in restaurant"
              className="relative w-full rounded-2xl shadow-2xl shadow-black/60 border border-white/[0.06]"
            />
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 30 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            className="space-y-6 order-1 lg:order-2"
          >
            <div className="inline-block bg-amber-400/10 border border-amber-400/20 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider">
              02 — Tableside Service
            </div>
            <h2 className="text-4xl sm:text-5xl font-black leading-tight">
              Waiters order from their own device — instantly
            </h2>
            <p className="text-white/55 text-base leading-relaxed font-medium">
              Your waiters carry a smartphone or tablet and take orders directly at the table. No running back to a counter. No repeating orders. Every item goes straight to the kitchen display in seconds.
            </p>
            <ul className="space-y-3">
              {['Interactive floor map with table status', 'One-tap item selection and modifiers', 'Instant kitchen routing with zero delays', 'Works on Android phones, iPhones, and tablets'].map((p, i) => (
                <li key={i} className="flex items-center gap-3 text-sm font-semibold text-white/75">
                  <span className="w-5 h-5 rounded-full bg-amber-400/15 border border-amber-400/30 flex items-center justify-center flex-shrink-0">
                    <ChevronRight size={11} className="text-amber-400" />
                  </span>
                  {p}
                </li>
              ))}
            </ul>
          </motion.div>
        </div>
      </section>

      {/* ── DASHBOARD SHOWCASE ── */}
      <section className="py-24 px-6 bg-white/[0.015] border-y border-white/[0.05]">
        <div className="max-w-7xl mx-auto space-y-14">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center space-y-3"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              03 — Owner Insights
            </div>
            <h2 className="text-4xl sm:text-5xl font-black tracking-tight">
              Run your restaurant from anywhere
            </h2>
            <p className="text-white/50 text-lg max-w-xl mx-auto font-medium">
              The owner dashboard gives you a real-time view of every sale, every cashier, and every outlet — all from your laptop or phone.
            </p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="relative"
          >
            <div className="absolute inset-0 bg-amber-500/10 rounded-3xl blur-3xl" />
            <img
              src="/mockups/laptop-dashboard.png"
              alt="ManiPOS owner dashboard on a laptop"
              className="relative w-full max-w-4xl mx-auto rounded-2xl shadow-2xl shadow-black/60 border border-white/[0.06]"
            />
          </motion.div>
        </div>
      </section>

      {/* ── WHOM WE SERVE ── */}
      <section id="outlets" className="py-24 px-6">
        <div className="max-w-7xl mx-auto space-y-14">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center space-y-3"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              Whom We Serve
            </div>
            <h2 className="text-4xl sm:text-5xl font-black tracking-tight">
              Tailored Solutions for Every Outlet Concept
            </h2>
          </motion.div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              { icon: <Utensils size={22} />, title: 'Fine Dine & Full Service', desc: 'Table layouts, bill splitting, order courses, and mobile waiter ordering.' },
              { icon: <Zap size={22} />, title: 'QSR & Take Away', desc: 'Rapid billing, order queue screens, customer takeaway printing, and fast checkout.' },
              { icon: <Building2 size={22} />, title: 'Multi-Brand Outlets', desc: 'Multi-brand dispatch, automated ticket routing, and central inventory.' },
              { icon: <Coffee size={22} />, title: 'Cafes & Bakeries', desc: 'Item modifiers, combo deals, loyalty rewards, and rapid order workflows.' },
            ].map((o, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="bg-white/[0.03] border border-white/[0.07] hover:border-amber-400/30 hover:bg-white/[0.05] rounded-2xl p-7 space-y-4 transition-all group"
              >
                <div className="w-11 h-11 rounded-xl bg-amber-400 text-black flex items-center justify-center group-hover:scale-110 transition-transform">
                  {o.icon}
                </div>
                <h4 className="text-base font-black text-white">{o.title}</h4>
                <p className="text-sm font-medium text-white/45 leading-relaxed">{o.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* ── PRICING ── */}
      <section id="pricing" className="py-24 px-6 border-t border-white/[0.05]">
        <div className="max-w-7xl mx-auto space-y-12">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center space-y-3"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              Simple pricing
            </div>
            <h2 className="text-4xl sm:text-5xl font-black tracking-tight">One flat price. No commissions.</h2>
            <p className="text-white/50 text-lg max-w-2xl mx-auto font-medium">
              Every plan includes unlimited staff, offline mode, M-Pesa reconciliation and free updates. Cancel anytime.
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
            {pricingPlans.map((plan, index) => (
              <motion.div
                key={plan.name}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: index * 0.08 }}
                className={`relative rounded-3xl border p-7 flex flex-col gap-5 ${plan.highlight ? 'bg-gradient-to-b from-amber-400/15 to-white/[0.03] border-amber-400/50 shadow-2xl shadow-amber-400/10' : 'bg-white/[0.03] border-white/[0.08]'}`}
              >
                {plan.highlight && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-400 text-slate-950 text-[10px] font-black uppercase tracking-wider px-3 py-1 rounded-full">
                    Most popular
                  </span>
                )}
                <div>
                  <h3 className="text-lg font-black">{plan.name}</h3>
                  <p className="text-xs text-white/45 font-medium mt-1">{plan.tagline}</p>
                </div>
                <div className="flex items-end gap-1">
                  <span className="text-4xl font-black text-amber-400">KSh {plan.price}</span>
                  <span className="text-xs font-bold text-white/40 mb-1">{plan.period}</span>
                </div>
                <p className="text-[10px] font-medium text-white/30 -mt-3">+ one-time setup from KSh {plan.setup}</p>
                <ul className="space-y-2.5 flex-1">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-xs font-semibold text-white/70">
                      <CheckCircle2 size={14} className="text-emerald-400 mt-0.5 shrink-0" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => setShowOnboardModal(true)}
                  className={`w-full py-3.5 rounded-xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer ${plan.highlight ? 'bg-amber-400 hover:bg-amber-300 text-slate-950' : 'bg-white/10 hover:bg-white/20 text-white border border-white/10'}`}
                >
                  {plan.cta}
                </button>
              </motion.div>
            ))}
          </div>

          <p className="text-center text-[11px] text-white/35 font-semibold">
            Plus one-time onboarding: Starter KSh 20,000 · Growth KSh 45,000 · Enterprise KSh 95,000. Prices exclude VAT. Restaurant groups above 10 outlets: custom pricing & SLA. All plans include a 14-day free trial.
          </p>
        </div>
      </section>

      {/* ── DELIVERY ONLY (zero-commission) ── */}
      <section id="delivery-only" className="py-24 px-6 border-t border-white/[0.05] bg-gradient-to-b from-amber-400/[0.06] to-transparent">
        <div className="max-w-7xl mx-auto space-y-12">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center space-y-3"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              No POS? No problem
            </div>
            <h2 className="text-4xl sm:text-5xl font-black tracking-tight">Not interested in getting a POS right now?</h2>
            <p className="text-white/50 text-lg max-w-3xl mx-auto font-medium">
              Sign up for <span className="text-amber-400 font-bold">zero-commission delivery</span> instead. Onboard your menu, share your ordering link or QR code with customers to order from home, and process every order from your ManiPOS dashboard — no hardware, no commissions on your own channel.
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              {
                icon: <Utensils size={22} />,
                step: 'Step 1',
                title: 'Onboard your menu',
                desc: 'Add your dishes, prices and photos in minutes. Your restaurant gets its own ordering page instantly — no POS terminal needed.',
              },
              {
                icon: <QrCode size={22} />,
                step: 'Step 2',
                title: 'Share your QR code / link',
                desc: 'Get a shareable QR code and URL for tables, packaging, WhatsApp and socials. Customers scan, browse and order from home.',
              },
              {
                icon: <Bike size={22} />,
                step: 'Step 3',
                title: 'We handle deliveries for you',
                desc: 'Orders land in your dashboard in real time. Logistics is a headache for most restaurants — with us, you just sit back and cook while we handle the deliveries ourselves, from pickup at your kitchen to dropoff at your customer.',
              },
            ].map((step, index) => (
              <motion.div
                key={step.title}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: index * 0.08 }}
                className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-7 space-y-4"
              >
                <div className="w-12 h-12 rounded-2xl bg-amber-400/15 text-amber-400 border border-amber-400/25 flex items-center justify-center">
                  {step.icon}
                </div>
                <p className="text-[11px] font-black uppercase tracking-widest text-amber-400">{step.step}</p>
                <h3 className="text-lg font-black text-white">{step.title}</h3>
                <p className="text-sm font-medium text-white/45 leading-relaxed">{step.desc}</p>
              </motion.div>
            ))}
          </div>

          <div className="text-center space-y-3">
            <button
              onClick={openDeliveryOnboarding}
              className="inline-flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm px-8 py-4 rounded-2xl transition-all cursor-pointer shadow-lg shadow-amber-400/20"
            >
              <Share2 size={17} /> Sign up for zero-commission delivery
            </button>
            <p className="text-[11px] text-white/35 font-semibold">
              KSh 15,000 one-time setup · KSh 2,500/month · + KSh 50 per dispatched delivery · No commission on your own channel — bundle with Feedback for KSh 20,000 setup + KSh 4,000/month combined
            </p>
          </div>
        </div>
      </section>

      {/* ── FEEDBACK ONLY MODULE ── */}
      <section id="feedback-module" className="py-24 px-6 border-t border-white/[0.05]">
        <div className="max-w-7xl mx-auto space-y-12">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center space-y-3"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              Feedback only · No POS required
            </div>
            <h2 className="text-4xl sm:text-5xl font-black tracking-tight">Hear every guest — before the whole internet does.</h2>
            <p className="text-white/50 text-lg max-w-3xl mx-auto font-medium">
              Prompt private feedback from dine-in, takeaway and delivery guests, so you can fix problems quietly and turn first-timers into regulars. Join restaurant owners using ManiPOS Feedback to catch complaints early, respond fast, and keep happy guests coming back — better retention, better ratings, no public surprises.
            </p>
          </motion.div>

          {/* QR placements: table tent, receipt, delivery bag */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-6 flex flex-col items-center gap-4 h-full"
            >
              <div className="h-[350px] flex items-start justify-center w-full pt-1">
              <div className="bg-white text-black rounded-2xl p-5 w-52 text-center shadow-xl rotate-[-2deg]">
                <p className="text-[10px] font-black tracking-widest">SAWA SAWA KITCHENS</p>
                <img src="https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=https%3A%2F%2Fsawasawa.manipos.com%2Ffeedback" alt="Feedback QR code table tent" className="w-32 h-32 mx-auto my-3" />
                <p className="text-[11px] font-black">SCAN TO TELL US HOW WE DID</p>
                <p className="text-[9px] text-neutral-500 font-bold mt-0.5">It takes 30 seconds</p>
                <div className="border-t-2 border-dashed border-neutral-300 mt-3 pt-2 text-[9px] font-bold text-neutral-400">TABLE TENT CARD</div>
              </div>
              </div>
              <div className="text-center mt-auto pt-3 w-full">
                <h3 className="text-base font-black text-white">On every table</h3>
                <p className="text-sm font-medium text-white/45 leading-relaxed mt-1">Dine-in guests scan and rate food, service and speed before they even ask for the bill.</p>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.08 }}
              className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-6 flex flex-col items-center gap-4 h-full"
            >
              <div className="h-[350px] flex items-start justify-center w-full pt-1">
              <div className="bg-white text-black rounded-lg p-4 w-44 shadow-xl rotate-[1.5deg]">
                <p className="text-center text-[10px] font-black tracking-widest">SAWA SAWA KITCHENS</p>
                <div className="border-t border-dashed border-neutral-300 my-2" />
                <div className="space-y-1 text-[10px] font-bold">
                  <div className="flex justify-between"><span>Grilled Chicken Platter</span><span>1,620</span></div>
                  <div className="flex justify-between"><span>Beef Nyama Choma</span><span>1,150</span></div>
                  <div className="flex justify-between border-t border-dashed border-neutral-300 pt-1 font-black"><span>TOTAL</span><span>2,770</span></div>
                </div>
                <img src="https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=https%3A%2F%2Fsawasawa.manipos.com%2Ffeedback" alt="Feedback QR code on receipt" className="w-24 h-24 mx-auto my-2" />
                <p className="text-center text-[9px] font-black">SHARE YOUR FEEDBACK</p>
                <div className="border-t border-dashed border-neutral-300 mt-2 pt-1.5 text-center text-[8px] font-bold text-neutral-400">PRINTED ON EVERY RECEIPT</div>
              </div>
              </div>
              <div className="text-center mt-auto pt-3 w-full">
                <h3 className="text-base font-black text-white">On every receipt</h3>
                <p className="text-sm font-medium text-white/45 leading-relaxed mt-1">Takeaway and dine-in receipts carry your feedback QR — responses land in your dashboard instantly.</p>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.16 }}
              className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-6 flex flex-col items-center gap-4 h-full"
            >
              <div className="h-[350px] flex items-start justify-center w-full pt-5">
              <div className="relative mt-4">
                <div className="absolute -top-4 left-8 w-10 h-8 border-4 border-b-0 border-amber-300 rounded-t-full" />
                <div className="absolute -top-4 right-8 w-10 h-8 border-4 border-b-0 border-amber-300 rounded-t-full" />
                <div className="bg-amber-400 text-black rounded-b-3xl rounded-t-lg px-5 py-5 w-48 text-center shadow-xl rotate-[-1deg]">
                  <p className="text-[10px] font-black tracking-widest">SAWA SAWA KITCHENS</p>
                  <img src="https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=https%3A%2F%2Fsawasawa.manipos.com%2Ffeedback" alt="Feedback QR code on delivery bag" className="w-24 h-24 mx-auto my-2.5 rounded-lg bg-white p-1" />
                  <p className="text-[10px] font-black">LOVED IT? TELL US</p>
                </div>
              </div>
              </div>
              <div className="text-center mt-auto pt-3 w-full">
                <h3 className="text-base font-black text-white">On every delivery bag</h3>
                <p className="text-sm font-medium text-white/45 leading-relaxed mt-1">Delivery and takeaway guests get the same prompt feedback moment, right on the packaging.</p>
              </div>
            </motion.div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
            {[
              { name: 'One-time setup', price: 'KSh 15,000', period: 'once', features: ['Feedback form + QR placements', 'Dashboard & alerts setup', 'Team onboarding'] },
              { name: 'Feedback Basic', price: 'KSh 1,500', period: '/month', features: ['Up to 60 guest responses / month', 'Instant alerts to 3 managers', 'Ratings & trends dashboard'] },
              { name: 'Feedback Unlimited', price: 'KSh 2,500', period: '/month', highlight: true, features: ['Unlimited guest responses', 'Instant alerts to 3 managers', 'Full history, exports & insights'] },
            ].map((tier, index) => (
              <motion.div
                key={tier.name}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: index * 0.08 }}
                className={`relative rounded-3xl border p-7 flex flex-col gap-4 ${tier.highlight ? 'bg-gradient-to-b from-amber-400/15 to-white/[0.03] border-amber-400/50 shadow-2xl shadow-amber-400/10' : 'bg-white/[0.03] border-white/[0.08]'}`}
              >
                {tier.highlight && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-400 text-slate-950 text-[10px] font-black uppercase tracking-wider px-3 py-1 rounded-full">
                    Best value
                  </span>
                )}
                <h3 className="text-base font-black text-white">{tier.name}</h3>
                <div className="flex items-end gap-1">
                  <span className="text-3xl font-black text-amber-400">{tier.price}</span>
                  <span className="text-xs font-bold text-white/40 mb-1">{tier.period}</span>
                </div>
                <ul className="space-y-2 flex-1">
                  {tier.features.map((f) => (
                    <li key={f} className="flex items-start gap-2 text-xs font-semibold text-white/70">
                      <CheckCircle2 size={14} className="text-emerald-400 mt-0.5 shrink-0" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </motion.div>
            ))}
          </div>

          <div className="text-center space-y-3">
            <button
              onClick={openFeedbackOnboarding}
              className="inline-flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm px-8 py-4 rounded-2xl transition-all cursor-pointer shadow-lg shadow-amber-400/20"
            >
              <Sparkles size={17} /> Start with feedback only
            </button>
            <p className="text-[11px] text-white/35 font-semibold">
              KSh 15,000 one-time setup · then KSh 1,500/month (60 responses) or KSh 2,500/month unlimited · Bundle with Delivery for KSh 20,000 setup + KSh 4,000/month combined
            </p>
          </div>
        </div>
      </section>

      {/* ── HARDWARE ── */}
      <section id="hardware" className="py-24 px-6 bg-white/[0.015] border-y border-white/[0.05]">
        <div className="max-w-7xl mx-auto space-y-10">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="flex flex-col sm:flex-row sm:items-end justify-between gap-6"
          >
            <div className="space-y-3 max-w-2xl">
              <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
                Point-of-sale hardware
              </div>
              <h2 className="text-4xl sm:text-5xl font-black tracking-tight">Touchscreens &amp; receipt printers</h2>
              <p className="text-white/50 text-lg font-medium">
                Recommended POS hardware for your counter. Every screen and printer below runs ManiPOS out of the box.
              </p>
            </div>
            <a
              href="#signup"
              className="inline-flex items-center gap-2 bg-white/10 hover:bg-white/20 text-white font-black text-sm px-6 py-3.5 rounded-xl transition-all border border-white/10 shrink-0"
            >
              Ask about hardware <ArrowRight size={15} />
            </a>
          </motion.div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {hardwareProducts.map((product, index) => (
              <motion.article
                key={product.title}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: (index % 3) * 0.08 }}
                className="bg-white text-slate-900 rounded-2xl overflow-hidden border border-white/10 hover:-translate-y-1 hover:shadow-2xl hover:shadow-black/40 transition-all flex flex-col"
              >
                <div className={product.image ? 'bg-white px-6 pt-5 pb-3' : 'bg-gradient-to-b from-slate-50 to-slate-200/70 px-8 pt-6 pb-4'}>
                  <div className="h-44">
                    {product.image ? (
                      <img src={product.image} alt={product.title} loading="lazy" className="w-full h-full object-contain" />
                    ) : (
                      <HardwareIllustration kind={product.kind} />
                    )}
                  </div>
                </div>
                <div className="p-5 flex flex-col gap-2 flex-1">
                  <p className="text-[11px] font-black uppercase tracking-wider text-amber-600">{product.category}</p>
                  <h3 className="font-black text-base leading-snug flex items-start justify-between gap-2">
                    {product.href ? (
                      <a href={product.href} target="_blank" rel="noreferrer" className="hover:text-amber-600 transition-colors">{product.title}</a>
                    ) : (
                      <span>{product.title}</span>
                    )}
                    <ArrowUpRight size={16} className="text-slate-300 shrink-0 mt-0.5" />
                  </h3>
                  <p className="text-sm text-slate-500 font-medium leading-relaxed flex-1">{product.desc}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {product.specs.map((spec) => (
                      <span key={spec} className="bg-slate-100 text-slate-600 text-[10px] font-bold px-2 py-1 rounded-full">{spec}</span>
                    ))}
                  </div>
                  <p className="pt-3 mt-1 border-t border-slate-100 text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                    <BadgeCheck size={13} className="text-emerald-500 shrink-0" /> {product.bestFor}
                  </p>
                </div>
              </motion.article>
            ))}

            {/* Help / enquiry banner */}
            <motion.article
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.16 }}
              className="sm:col-span-2 lg:col-span-3 rounded-2xl p-7 bg-gradient-to-br from-amber-400 to-amber-500 text-black flex flex-col justify-between gap-6"
            >
              <div className="space-y-3 lg:max-w-3xl">
                <div className="w-11 h-11 rounded-xl bg-black/85 text-amber-400 flex items-center justify-center">
                  <Printer size={20} />
                </div>
                <h3 className="text-xl font-black leading-tight">Not sure what your counter needs?</h3>
                <p className="text-sm font-semibold text-black/65 leading-relaxed">
                  Tell us your setup — single till, kitchen printer, tableside billing — and we&apos;ll spec the right touchscreen and printer for your counter.
                </p>
                <ul className="space-y-2 text-sm font-bold">
                  {['Works offline, even if the internet drops', '80mm receipts & kitchen tickets via QZ Tray', 'Runs on Windows, Mac, tablet or any browser'].map((point) => (
                    <li key={point} className="flex items-center gap-2"><CheckCircle2 size={15} className="shrink-0" />{point}</li>
                  ))}
                </ul>
              </div>
              <a
                href="#signup"
                className="inline-flex items-center justify-center gap-2 bg-black hover:bg-zinc-900 text-white font-black text-sm px-6 py-3.5 rounded-xl transition-all"
              >
                Talk to us about hardware <ArrowRight size={15} />
              </a>
            </motion.article>
          </div>

        </div>
      </section>

      {/* ── INTEGRATIONS ── */}
      <section id="integrations" className="py-24 px-6 bg-white/[0.015] border-y border-white/[0.05]">
        <div className="max-w-7xl mx-auto space-y-12">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center space-y-3"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              Connected stack
            </div>
            <h2 className="text-4xl sm:text-5xl font-black tracking-tight">Plays nicely with your kitchen</h2>
            <p className="text-white/50 text-lg max-w-2xl mx-auto font-medium">
              Payments, delivery marketplaces, printers and messaging — synced into one operating picture.
            </p>
          </motion.div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {integrations.map((integration, index) => (
              <motion.div
                key={integration.name}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: index * 0.05 }}
                className={`rounded-2xl border bg-gradient-to-br p-5 ${integration.color}`}
              >
                <h3 className="font-black text-sm">{integration.name}</h3>
                <p className="text-xs text-white/45 font-medium mt-1 leading-relaxed">{integration.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* ── BLOG ── */}
      <section id="blog" className="py-24 px-6 border-t border-white/[0.05]">
        <div className="max-w-7xl mx-auto space-y-12">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="flex flex-col sm:flex-row sm:items-end justify-between gap-5"
          >
            <div className="space-y-3 max-w-2xl">
              <div className="inline-flex items-center gap-2 bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
                <BookOpen size={13} /> ManiPOS Blog
              </div>
              <h2 className="text-4xl sm:text-5xl font-black tracking-tight">Restaurant POS insights for Kenya</h2>
              <p className="text-white/50 text-lg font-medium">
                Practical guides on POS pricing, restaurant software, M-Pesa payments, inventory and profit — written for food business owners in Nairobi and across Kenya.
              </p>
            </div>
            <a
              href="/blog"
              className="shrink-0 inline-flex items-center gap-2 bg-white/10 hover:bg-white/20 text-white font-black text-sm px-6 py-3.5 rounded-xl transition-all border border-white/10"
            >
              View all articles <ArrowRight size={15} />
            </a>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {recentPosts.map((post, idx) => (
              <motion.article
                key={post.slug}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: idx * 0.07 }}
                className="rounded-2xl border border-white/[0.08] bg-white/[0.03] hover:border-amber-400/40 hover:bg-white/[0.05] transition-all p-6 flex flex-col"
              >
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-black uppercase tracking-wider">
                  <span className="px-2.5 py-1 rounded-full bg-amber-400/10 text-amber-400 border border-amber-400/20">{post.category}</span>
                  <span className="text-white/35 inline-flex items-center gap-1"><Clock size={11} />{post.readTime}</span>
                </div>
                <h3 className="mt-3 text-lg font-black leading-snug">
                  <a href={`/blog/${post.slug}`} className="hover:text-amber-400 transition-colors">{post.title}</a>
                </h3>
                <p className="text-white/50 text-sm font-medium leading-relaxed mt-2 flex-1">{post.excerpt}</p>
                <div className="mt-4 pt-4 border-t border-white/[0.07] flex items-center justify-between gap-3">
                  <span className="text-[11px] font-bold text-white/35">{formatPostDate(post.publishedAt)}</span>
                  <a href={`/blog/${post.slug}`} className="inline-flex items-center gap-1.5 text-amber-400 text-xs font-black uppercase tracking-wider hover:gap-2.5 transition-all">
                    Read article <ArrowRight size={13} />
                  </a>
                </div>
              </motion.article>
            ))}
          </div>
        </div>
      </section>

      {/* ── CTA BANNER ── */}
      <section className="py-12 px-6">
        <div className="max-w-7xl mx-auto">
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: true }}
            className="relative overflow-hidden bg-amber-400 rounded-3xl px-10 py-16 text-center shadow-2xl shadow-amber-400/20"
          >
            <div className="absolute inset-0 bg-gradient-to-br from-amber-300 to-amber-500" />
            <div className="absolute -top-20 -right-20 w-80 h-80 bg-amber-300/40 rounded-full blur-3xl" />
            <div className="absolute -bottom-10 -left-10 w-60 h-60 bg-amber-600/30 rounded-full blur-3xl" />
            <div className="relative z-10 max-w-2xl mx-auto space-y-5">
              <h2 className="text-4xl sm:text-5xl font-black text-black tracking-tight">
                Ready to Upgrade Your Restaurant Management?
              </h2>
              <p className="text-black/65 font-semibold text-lg">
                Join fast-growing restaurants leveraging ManiPOS to boost revenue and streamline kitchen operations.
              </p>
              <div className="flex flex-wrap justify-center gap-4 pt-2">
                <button
                  onClick={() => setShowOnboardModal(true)}
                  className="inline-flex items-center gap-2 bg-black hover:bg-zinc-900 text-white font-black text-sm px-8 py-4 rounded-xl transition-all shadow-xl cursor-pointer"
                >
                  Start free trial <ArrowRight size={16} />
                </button>
                <button
                  onClick={onBrowseRestaurants}
                  className="inline-flex items-center gap-2 bg-white/30 hover:bg-white/50 text-black font-black text-sm px-8 py-4 rounded-xl transition-all border border-black/10 cursor-pointer"
                >
                  <Utensils size={16} /> Order from a kitchen
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* ── REQUEST DEMO FORM ── */}
      <section id="signup" className="py-24 px-4 sm:px-6">
        <div className="max-w-3xl mx-auto space-y-10 w-full min-w-0">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center space-y-3"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              Get Started
            </div>
            <h2 className="text-3xl sm:text-4xl font-black">Request a Live Demo</h2>
            <p className="text-white/50 font-medium">Fill in your details and our team will set up a personalised walkthrough for your restaurant.</p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="bg-white/[0.03] border border-white/[0.08] rounded-3xl p-5 sm:p-10 min-w-0"
          >
            {!leadSuccess ? (
              <form onSubmit={handleLeadSubmit} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 [&>*]:min-w-0">
                  <div>
                    <label className="block text-xs font-bold text-white/50 uppercase tracking-wider mb-2">
                      Restaurant Name <span className="text-amber-400">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.restaurantName}
                      onChange={(e) => setFormData({ ...formData, restaurantName: e.target.value })}
                      placeholder="e.g. Savory Bistro"
                      className="w-full min-w-0 bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-base sm:text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none transition-all"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-white/50 uppercase tracking-wider mb-2">
                      Owner Email <span className="text-amber-400">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      placeholder="owner@restaurant.com"
                      className="w-full min-w-0 bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-base sm:text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none transition-all"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 [&>*]:min-w-0">
                  <div>
                    <label className="block text-xs font-bold text-white/50 uppercase tracking-wider mb-2">
                      Mobile Phone Number
                    </label>
                    <input
                      type="tel"
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                      placeholder="+254 700 000 000"
                      className="w-full min-w-0 bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-base sm:text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none transition-all"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-white/50 uppercase tracking-wider mb-2">
                      City / Location
                    </label>
                    <input
                      type="text"
                      value={formData.location}
                      onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                      placeholder="e.g. Nairobi"
                      className="w-full min-w-0 bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-base sm:text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none transition-all"
                    />
                  </div>
                </div>

                {leadError && <p className="text-red-400 text-xs font-bold">{leadError}</p>}

                <button
                  type="submit"
                  disabled={leadLoading}
                  className="w-full bg-amber-400 hover:bg-amber-300 text-black font-black text-sm py-4 px-6 rounded-xl transition-all shadow-lg shadow-amber-400/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {leadLoading ? <Loader2 className="animate-spin" size={18} /> : (
                    <>
                      <span>Request Demo</span>
                      <ArrowRight size={18} />
                    </>
                  )}
                </button>
              </form>
            ) : (
              <div className="py-10 text-center space-y-4">
                <div className="w-16 h-16 bg-emerald-400/10 border border-emerald-400/30 rounded-2xl flex items-center justify-center mx-auto">
                  <CheckCircle2 size={32} className="text-emerald-400" />
                </div>
                <h3 className="text-xl font-black text-white">Request Received!</h3>
                <p className="text-white/50 text-sm font-medium max-w-sm mx-auto">
                  Thank you! Our team will reach out within 24 hours to schedule your personalised live demo.
                </p>
              </div>
            )}
          </motion.div>
        </div>
      </section>

      {/* ── FAQ ── */}
      <section id="faq" className="py-24 px-6 border-t border-white/[0.05]">
        <div className="max-w-3xl mx-auto space-y-10">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="space-y-3"
          >
            <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
              FAQ
            </div>
            <h2 className="text-4xl font-black">Frequently Asked Questions</h2>
          </motion.div>

          <div className="space-y-3">
            {faqData.map((faq, idx) => {
              const isOpen = openFaqIndex === idx;
              return (
                <motion.div
                  key={idx}
                  initial={{ opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ delay: idx * 0.08 }}
                  className={`border rounded-2xl overflow-hidden transition-all ${isOpen ? 'border-amber-400/40 bg-white/[0.04]' : 'border-white/[0.07] bg-white/[0.02]'}`}
                >
                  <button
                    onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                    className="w-full px-6 py-5 text-left flex justify-between items-center gap-4 cursor-pointer"
                  >
                    <span className={`text-base font-bold transition-colors ${isOpen ? 'text-amber-400' : 'text-white/80'}`}>{faq.q}</span>
                    <ChevronDown size={18} className={`text-amber-400 flex-shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  <AnimatePresence>
                    {isOpen && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.25 }}
                      >
                        <p className="px-6 pb-5 text-white/50 text-sm leading-relaxed font-medium">{faq.a}</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
          </div>
        </div>
      </section>


      {/* ── FOOTER ── */}
      <footer className="border-t border-white/[0.06] py-10 px-6">
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-5 text-sm">
            <div className="flex items-center gap-3">
              <span className="font-extrabold text-white">ManiPOS</span>
              <span className="text-white/30 hidden sm:inline">• Cloud Restaurant POS & Management System</span>
            </div>
            <div className="flex items-center gap-5 flex-wrap justify-center">
              <button onClick={onBrowseRestaurants} className="text-xs font-bold text-white/50 hover:text-amber-400 transition-colors cursor-pointer">Order food</button>
              <a href="#modules" className="text-xs font-bold text-white/50 hover:text-amber-400 transition-colors">Modules</a>
              <a href="#pricing" className="text-xs font-bold text-white/50 hover:text-amber-400 transition-colors">Pricing</a>
              <a href="#hardware" className="text-xs font-bold text-white/50 hover:text-amber-400 transition-colors">Hardware</a>
              <a href="/blog" className="text-xs font-bold text-white/50 hover:text-amber-400 transition-colors">Blog</a>
              <a href="?page=status" className="text-xs font-bold text-white/50 hover:text-amber-400 transition-colors">Status</a>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-white/[0.05] text-[11px] text-white/30 font-semibold">
            <p>© {new Date().getFullYear()} ManiPOS. ManiPOS is a product of Pepper Tribe Ltd. All rights reserved.</p>
            <div className="flex items-center gap-4">
              <a href="?page=privacy" className="hover:text-white/60">Privacy</a>
              <a href="?page=terms" className="hover:text-white/60">Terms</a>
              <a href="mailto:support@manipos.com" className="hover:text-white/60">support@manipos.com</a>
            </div>
          </div>
        </div>
      </footer>

      {/* ── SELF-SERVICE STORE ONBOARDING MODAL ── */}
      <AnimatePresence>
        {showOnboardModal && (
          <div className="fixed inset-0 z-50 flex overflow-y-auto p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-slate-900 border border-slate-700/80 rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl relative m-auto"
            >
              <button
                onClick={() => setShowOnboardModal(false)}
                className="absolute top-5 right-5 text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                <X size={20} />
              </button>

              <div className="space-y-1.5 mb-6">
                <h3 className="text-2xl font-bold text-white tracking-tight">
                  {onboardIntent === 'delivery'
                    ? 'Start Zero-Commission Delivery'
                    : onboardIntent === 'feedback'
                      ? 'Start with Feedback Only'
                      : 'Set Up Your Restaurant Account'}
                </h3>
                <p className="text-slate-400 text-xs font-medium">
                  {onboardIntent === 'delivery'
                    ? 'Create your restaurant account, add your menu, then share your ordering link/QR and process delivery orders from your dashboard. No POS hardware needed.'
                    : onboardIntent === 'feedback'
                      ? 'Create your restaurant account and get your guest feedback form link + QR codes for tables, receipts and delivery bags. KSh 15,000 one-time setup, then KSh 1,500/month (60 responses) or KSh 2,500/month unlimited. No POS required.'
                      : 'Create your store profile, admin credentials, and initial register configuration.'}
                </p>
              </div>

              {onboardSuccess ? (
                <div className="space-y-4">
                  <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-6 text-center space-y-2">
                    <div className="w-12 h-12 bg-emerald-500/20 text-emerald-400 rounded-full flex items-center justify-center mx-auto">
                      <CheckCircle2 size={24} />
                    </div>
                    <h4 className="text-lg font-bold text-white">Your restaurant is ready</h4>
                    <p className="text-slate-300 text-xs leading-relaxed">
                      <span className="font-bold text-emerald-400">{onboardSuccess.restaurant_name}</span> was created with a 14-day trial. Your storefront code is <span className="font-mono text-amber-400 font-bold">{onboardSuccess.restaurant_slug}</span>.
                    </p>
                  </div>

                  <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-3 text-xs">
                    <p className="font-black text-white uppercase tracking-wider text-[10px]">Your links</p>
                    <a href={onboardSuccess.micrositeUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-2 text-slate-300 hover:text-amber-400 font-semibold">
                      <span className="truncate">Guest menu & ordering</span>
                      <ArrowRight size={13} className="shrink-0" />
                    </a>
                    <a href={onboardSuccess.posUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-2 text-slate-300 hover:text-amber-400 font-semibold">
                      <span className="truncate">POS terminal login</span>
                      <ArrowRight size={13} className="shrink-0" />
                    </a>
                    <p className="text-slate-500 leading-relaxed pt-1 border-t border-slate-800">
                      {onboardIntent === 'delivery'
                        ? 'Your 14-day free trial is active immediately. Next: sign in, add your menu items, share your guest ordering link/QR code, and process delivery orders from your dashboard — tap “Deliver Now” and we’ll handle the delivery ourselves while you sit back and cook.'
                        : onboardIntent === 'feedback'
                          ? 'Your application is received. Once approved, sign in to your feedback dashboard, share your guest feedback link/QR (tables, receipts, delivery bags), and set up to 3 manager emails for instant new-feedback alerts.'
                          : 'Your 14-day free trial is active immediately. Next: sign in, add your menu items, connect your M-Pesa Paybill/Till, and ring orders live from POS or the ManiPOS Android app.'}
                    </p>
                  </div>

                  <button
                    onClick={() => { setShowOnboardModal(false); setShowSignInModal(true); setSignInEmail(onboardData.email); }}
                    className="w-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm py-3.5 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    Sign in to your workspace <ArrowRight size={16} />
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSelfServiceOnboard} className="space-y-4">
                  {onboardError && (
                    <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-3 text-rose-400 text-xs font-semibold flex items-center gap-2">
                      <AlertTriangle size={16} />
                      <span>{onboardError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">Email Address</label>
                      <input
                        type="email"
                        placeholder="owner@myrestaurant.com"
                        value={onboardData.email}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, email: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-amber-400 font-medium"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">Owner Account Password</label>
                      <input
                        type="password"
                        minLength={8}
                        placeholder="Min 8 characters"
                        value={onboardData.password}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, password: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-amber-400 font-medium"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">Restaurant / Store Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Swahili Pot"
                      value={onboardData.name}
                      onChange={(e) => {
                        const nameVal = e.target.value;
                        const autoSlug = nameVal.toLowerCase().replace(/[^a-z0-9]/g, '');
                        setOnboardData(prev => ({ ...prev, name: nameVal, slug: autoSlug }));
                      }}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-amber-400 font-medium"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">Subdomain Code (URL Slug)</label>
                    <div className="flex items-center bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-slate-400">
                      <input
                        type="text"
                        placeholder="swahilipot"
                        value={onboardData.slug}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, slug: e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '') }))}
                        className="bg-transparent border-none text-white focus:outline-none w-full font-mono text-xs"
                        required
                      />
                      <span className="text-xs text-slate-500 font-bold flex-shrink-0">.pos.manipos.com</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">Number of Locations</label>
                      <select
                        value={onboardData.locationsCount}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, locationsCount: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-amber-400 font-medium"
                      >
                        <option value="1 Location">1 Location</option>
                        <option value="2 - 5 Locations">2 - 5 Locations</option>
                        <option value="6 - 15 Locations">6 - 15 Locations</option>
                        <option value="16+ Locations">16+ Locations</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">Number of Brands</label>
                      <select
                        value={onboardData.brandsCount}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, brandsCount: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-amber-400 font-medium"
                      >
                        <option value="Single Brand (1)">Single Brand (1)</option>
                        <option value="2 - 5 Brands (Virtual Kitchens)">2 - 5 Brands (Virtual Kitchens)</option>
                        <option value="6+ Brands">6+ Brands (Enterprise)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">Plan</label>
                      <select
                        value={onboardData.plan}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, plan: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-amber-400 font-medium"
                      >
                        <option value="starter">Starter — KES 3,500/mo</option>
                        <option value="growth">Growth — KES 7,500/mo</option>
                        <option value="enterprise">Enterprise — KES 15,000/mo</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">Cuisine</label>
                      <select
                        value={onboardData.cuisine}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, cuisine: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-amber-400 font-medium"
                      >
                        {['Nigerian', 'Kenyan', 'East African', 'Italian', 'Indian', 'Chinese', 'Cafe & Bakery', 'Fast Food', 'Fine Dining', 'Other'].map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">Owner / Manager Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Mike"
                        value={onboardData.managerName}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, managerName: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-amber-400 font-medium"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">Contact Phone (Optional)</label>
                      <input
                        type="text"
                        placeholder="+254 700 000 000"
                        value={onboardData.phone}
                        onChange={(e) => setOnboardData(prev => ({ ...prev, phone: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-amber-400 font-medium"
                      />
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-400 bg-slate-950/60 border border-slate-800/80 p-2.5 rounded-xl leading-normal">
                    🔒 <strong className="text-amber-400">Security Note:</strong> Password must be at least 8 characters. Staff PINs for cashiers and waiters are assigned separately inside the Admin Dashboard after platform account approval.
                  </p>

                  <button
                    type="submit"
                    disabled={onboardLoading}
                    className="w-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-sm py-3.5 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer mt-2"
                  >
                    {onboardLoading ? (
                      <>
                        <Loader2 size={16} className="animate-spin text-slate-950" />
                        <span>Provisioning Store & Menu...</span>
                      </>
                    ) : (
                      <span>Create Restaurant Store</span>
                    )}
                  </button>
                </form>
              )}
            </motion.div>
          </div>
        )}

        {/* SIGN IN TO EXISTING RESTAURANT MODAL */}
        {showSignInModal && (
          <div className="fixed inset-0 z-50 flex overflow-y-auto p-4 bg-slate-950/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-slate-800 rounded-3xl p-6 md:p-8 max-w-md w-full relative shadow-2xl space-y-6 text-left m-auto"
            >
              <button
                onClick={() => setShowSignInModal(false)}
                className="absolute top-6 right-6 text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X size={20} />
              </button>

              <div className="space-y-2">
                <span className="px-3 py-1 bg-amber-400/10 text-amber-400 border border-amber-400/20 text-xs font-bold rounded-full uppercase tracking-wider inline-block">
                  Unified Workspace Sign In
                </span>
                <h3 className="text-2xl font-black text-white tracking-tight">Sign In to ManiPOS</h3>
                <p className="text-slate-400 text-xs leading-relaxed">
                  For Admin, Staff, Cashiers, Kitchen, CRM, HR & Accounting — sign in here on manipos.com.
                </p>
              </div>

              {activePortal?.tenantSlug && (
                <a
                  href={resumePortalUrl(activePortal)}
                  className="block w-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 rounded-2xl p-4 transition-colors"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-wider text-emerald-400">
                        Already Signed In in This Browser
                      </p>
                      <p className="text-sm font-bold text-white mt-0.5">
                        {activePortal.staffName ? `${activePortal.staffName} · ` : ''}
                        {activePortal.restaurantName || activePortal.tenantSlug}
                      </p>
                    </div>
                    <span className="px-3 py-1.5 rounded-xl bg-emerald-500 text-slate-950 font-black text-xs shrink-0 inline-flex items-center gap-1">
                      Open POS <ArrowRight size={13} />
                    </span>
                  </div>
                </a>
              )}

              {signInError && (
                <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold p-3.5 rounded-xl">
                  {signInError}
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!signInEmail || !signInPassword) return;
                  setSignInLoading(true);
                  setSignInError('');

                  try {
                    const res = await authenticateStaffLogin(signInEmail, signInPassword, signInStore.trim().toLowerCase());
                    if (res.success) {
                      localStorage.setItem('pin_staff_user', JSON.stringify(res.staffUser));
                      const slug = res.staffUser?.tenantSlug;
                      const staffIsAdmin = isAdminAccount(res.staffUser);
                      if (slug) {
                        writeActivePortalCookie({
                          tenantSlug: slug,
                          restaurantName: res.staffUser.restaurantName,
                          staffName: res.staffUser.name,
                          role: res.staffUser.role,
                          isAdmin: staffIsAdmin,
                        });
                      }
                      setShowSignInModal(false);
                      const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
                      if (!isLocal && slug) {
                        const transferPayload = { staffUser: res.staffUser };
                        try {
                          const pojRaw = localStorage.getItem('manipos_poj_session_v1');
                          if (pojRaw) transferPayload.pojSession = JSON.parse(pojRaw);
                        } catch (_) {}
                        try {
                          const { data: { session: supaSess } } = await supabase.auth.getSession();
                          if (supaSess?.access_token && supaSess?.refresh_token) {
                            transferPayload.supabaseSession = {
                              access_token: supaSess.access_token,
                              refresh_token: supaSess.refresh_token,
                            };
                          }
                        } catch (_) {}
                        writePendingSessionHandoffCookie(transferPayload);
                        const targetPage = staffIsAdmin ? 'dashboard' : isStaffPortalAccount(res.staffUser) ? 'staff-portal' : 'pos';
                        window.location.href = `https://pos.manipos.com/?tenant=${encodeURIComponent(slug)}&page=${targetPage}`;
                      } else {
                        window.location.href = staffIsAdmin ? '/?page=dashboard' : isStaffPortalAccount(res.staffUser) ? '/?page=staff-portal' : '/?page=pos';
                      }
                    } else {
                      setSignInError(res.error || 'Authentication error. Please check your credentials.');
                    }
                  } catch (err) {
                    setSignInError(err.message || 'Unable to connect. Check internet connection.');
                  } finally {
                    setSignInLoading(false);
                  }
                }}
                className="space-y-4"
              >
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">Store Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. potofjollof"
                    value={signInStore}
                    onChange={(e) => setSignInStore(e.target.value.toLowerCase().trim())}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-amber-400 font-medium"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">Email Address</label>
                  <input
                    type="email"
                    required
                    placeholder="e.g. admin@demostore.com"
                    value={signInEmail}
                    onChange={(e) => setSignInEmail(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-amber-400 font-medium"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">Password</label>
                  <input
                    type="password"
                    required
                    placeholder="••••••••"
                    value={signInPassword}
                    onChange={(e) => setSignInPassword(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-amber-400 font-medium"
                  />
                </div>

                <button
                  type="submit"
                  disabled={signInLoading}
                  className="w-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm py-3.5 rounded-xl transition-all shadow-lg shadow-amber-400/10 flex items-center justify-center gap-2 cursor-pointer mt-4 disabled:opacity-50"
                >
                  {signInLoading ? (
                    <Loader2 className="animate-spin" size={18} />
                  ) : (
                    <>
                      <span>Sign In to Workspace</span>
                      <ArrowRight size={16} />
                    </>
                  )}
                </button>

                <div className="flex items-center justify-between pt-2 text-[11px]">
                  <a
                    href="/?page=login&mode=forgot"
                    className="text-amber-400 hover:text-amber-300 font-bold"
                  >
                    Forgot password / Reset OTP →
                  </a>
                  <a
                    href="/?page=login"
                    className="text-slate-400 hover:text-white font-semibold"
                  >
                    Staff PIN Login →
                  </a>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
