import React, { useEffect } from 'react';
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  Clock,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Users,
  UtensilsCrossed,
  WifiOff,
} from 'lucide-react';

const SITE_URL = 'https://manipos.com';
const PAGE_PATH = '/restaurant-pos-system-nairobi/';
const CANONICAL = `${SITE_URL}${PAGE_PATH}`;
const PHONE_DISPLAY = '+254 786 530 713';
const PHONE_TEL = '+254786530713';
const WHATSAPP_URL = `https://wa.me/254786530713?text=${encodeURIComponent(
  'Hi ManiPOS, I would like to book a restaurant POS demo at Purple Tower, Mombasa Road.'
)}`;
const EMAIL = 'sales@manipos.com';
const MAPS_QUERY = encodeURIComponent('Purple Tower, Mombasa Road, Nairobi');
const DIRECTIONS_URL = `https://www.google.com/maps/dir/?api=1&destination=${MAPS_QUERY}`;
const MAP_EMBED_URL = `https://www.google.com/maps?q=${MAPS_QUERY}&output=embed`;

function upsertMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLink(rel, href) {
  let el = document.head.querySelector(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function setStructuredData(id, data) {
  let script = document.getElementById(id);
  if (!script) {
    script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = id;
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(data);
}

const localBusinessSchema = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'LocalBusiness',
      '@id': `${SITE_URL}/#localbusiness`,
      name: 'ManiPOS',
      legalName: 'Pepper Tribe Ltd',
      description:
        'ManiPOS is a cloud restaurant POS and management system for restaurants, cafés, bars and cloud kitchens in Nairobi, Kenya and East Africa. Visit our office at Purple Tower, Shimo La Tewa Road, off Mombasa Road.',
      url: CANONICAL,
      mainEntityOfPage: CANONICAL,
      logo: `${SITE_URL}/manipos_logo.png`,
      image: [`${SITE_URL}/manipos_african_hero.png`, `${SITE_URL}/mockups/tablet-pos.png`],
      telephone: PHONE_TEL,
      email: EMAIL,
      priceRange: 'Quotation on request',
      currenciesAccepted: 'KES',
      paymentAccepted: 'M-Pesa, Card, Bank Transfer, Cash',
      address: {
        '@type': 'PostalAddress',
        streetAddress: 'Purple Tower, Shimo La Tewa Road, off Mombasa Road',
        addressLocality: 'Nairobi',
        addressRegion: 'Nairobi',
        postalCode: '00100',
        addressCountry: 'KE',
      },
      geo: {
        '@type': 'GeoCoordinates',
        latitude: -1.308467,
        longitude: 36.828954,
      },
      hasMap: `https://www.google.com/maps/search/?api=1&query=${MAPS_QUERY}`,
      openingHoursSpecification: [
        {
          '@type': 'OpeningHoursSpecification',
          dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
          opens: '08:00',
          closes: '18:00',
        },
        {
          '@type': 'OpeningHoursSpecification',
          dayOfWeek: 'Saturday',
          opens: '09:00',
          closes: '14:00',
        },
      ],
      areaServed: [
        { '@type': 'City', name: 'Nairobi' },
        { '@type': 'City', name: 'Mombasa' },
        { '@type': 'City', name: 'Kisumu' },
        { '@type': 'City', name: 'Eldoret' },
        { '@type': 'City', name: 'Nakuru' },
        { '@type': 'Country', name: 'Kenya' },
        { '@type': 'Place', name: 'East Africa' },
      ],
      parentOrganization: { '@id': `${SITE_URL}/#organization` },
      makesOffer: [
        { '@type': 'Offer', itemOffered: { '@type': 'Service', name: 'Restaurant POS System in Nairobi' } },
        { '@type': 'Offer', itemOffered: { '@type': 'Service', name: 'Cloud Kitchen Display System (KDS)' } },
        { '@type': 'Offer', itemOffered: { '@type': 'Service', name: 'QR Tableside Ordering & Waiter Call System' } },
        { '@type': 'Offer', itemOffered: { '@type': 'Service', name: 'Restaurant Inventory & Recipe Costing System' } },
        { '@type': 'Offer', itemOffered: { '@type': 'Service', name: 'M-Pesa & Paystack POS Payments Integration' } },
        { '@type': 'Offer', itemOffered: { '@type': 'Service', name: 'Restaurant HR, Staff & Leave Management' } },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      '@id': `${CANONICAL}#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: 'Restaurant POS System in Nairobi', item: CANONICAL },
      ],
    },
    {
      '@type': 'FAQPage',
      '@id': `${CANONICAL}#faq`,
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Where is ManiPOS located in Nairobi?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'ManiPOS is located at Purple Tower, Shimo La Tewa Road, off Mombasa Road, Nairobi, Kenya. You can book a live restaurant POS demo by calling or WhatsApp +254 786 530 713.',
          },
        },
        {
          '@type': 'Question',
          name: 'How much does a restaurant POS system cost in Nairobi?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'ManiPOS pricing is tailored to each restaurant based on outlets, brands, modules, onboarding, training and support requirements. Contact sales@manipos.com or call +254 786 530 713 for a quotation. Every plan starts with a 14-day free trial.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does ManiPOS support M-Pesa and QR table ordering?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. ManiPOS supports M-Pesa Paybill, Till and Send Money, Paystack card payments, QR table ordering, guests adding extras to an ongoing bill, guest call-service-team alerts and shift handover of ongoing orders.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does ManiPOS work for restaurants outside Nairobi?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. ManiPOS is cloud-based and serves restaurants, cafés, bars and cloud kitchens across Kenya and East Africa, including Mombasa, Kisumu, Eldoret, Nakuru, Kigali and Lusaka.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can I book a demo at the Purple Tower Mombasa Road office?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Call or WhatsApp +254 786 530 713 or email sales@manipos.com to book a personalised walkthrough at Purple Tower, Mombasa Road, Nairobi, or online.',
          },
        },
      ],
    },
  ],
};

const features = [
  {
    icon: <Smartphone size={20} />,
    title: 'Cloud POS for any device',
    desc: 'Run billing on a laptop, tablet, touchscreen terminal or phone. Offline-ready POS keeps service moving when the internet drops.',
  },
  {
    icon: <UtensilsCrossed size={20} />,
    title: 'KDS & QR tableside ordering',
    desc: 'Orders hit the kitchen instantly. Guests scan table QR codes to order, add extras to an ongoing bill and call their service team with one tap.',
  },
  {
    icon: <ShieldCheck size={20} />,
    title: 'M-Pesa, Paystack & cards',
    desc: 'Accept M-Pesa Paybill, Till, Send Money, cards and cash in one till — with payment status visible to the kitchen and cashier.',
  },
  {
    icon: <Star size={20} />,
    title: 'Inventory, recipes & food cost',
    desc: 'Track stock, recipes, closing stock, kitchen usage, waste and supplier purchases so you see your true food cost every day.',
  },
  {
    icon: <Users size={20} />,
    title: 'Staff, shifts & HR',
    desc: 'Role permissions, PIN logins, staff portals, leave calendars, salary advances and overtime requests built into the same dashboard.',
  },
  {
    icon: <BellRing size={20} />,
    title: 'Live alerts & reports',
    desc: 'Incoming order alarms, guest service call alerts, daily/weekly/monthly reports by email and profit reports that show channel commissions.',
  },
];

const faqs = localBusinessSchema['@graph'][2].mainEntity.map((item) => ({
  q: item.name,
  a: item.acceptedAnswer.text,
}));

export function LocalSeoLandingPage() {
  useEffect(() => {
    const title = 'Restaurant POS System in Nairobi | Visit ManiPOS at Purple Tower, Mombasa Road';
    const description =
      'Looking for a restaurant POS system in Nairobi? Visit ManiPOS at Purple Tower, Shimo La Tewa Road, off Mombasa Road. Cloud POS, KDS, QR table ordering, M-Pesa & Paystack payments, inventory and HR for restaurants across Kenya and East Africa. Call or WhatsApp +254 786 530 713.';
    document.title = title;
    upsertMeta('name', 'description', description);
    upsertMeta(
      'name',
      'keywords',
      'restaurant POS system Nairobi, POS system Mombasa Road, restaurant POS Kenya, cloud POS Nairobi, Purple Tower Mombasa Road, M-Pesa POS system, restaurant management software Nairobi, ManiPOS Nairobi'
    );
    upsertMeta('name', 'robots', 'index, follow, max-image-preview:large, max-snippet:-1');
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:url', CANONICAL);
    upsertMeta('property', 'og:type', 'website');
    upsertMeta('property', 'og:image', `${SITE_URL}/manipos_african_hero.png`);
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', `${SITE_URL}/manipos_african_hero.png`);
    upsertMeta('name', 'geo.region', 'KE-30');
    upsertMeta('name', 'geo.placename', 'Purple Tower, Mombasa Road, Nairobi, Kenya');
    upsertMeta('name', 'geo.position', '-1.308467;36.828954');
    upsertMeta('name', 'ICBM', '-1.308467, 36.828954');
    upsertLink('canonical', CANONICAL);
    setStructuredData('local-seo-jsonld', localBusinessSchema);
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="min-h-screen bg-[#0d0d0d] text-white font-sans antialiased selection:bg-amber-400 selection:text-black">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#0d0d0d]/90 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-3">
          <a href="/" className="text-xl font-black tracking-tight text-white">ManiPOS</a>
          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-white/60">
            <a href="/#modules" className="hover:text-amber-400 transition-colors">Features</a>
            <a href="/#pricing" className="hover:text-amber-400 transition-colors">Pricing</a>
            <a href="/blog" className="hover:text-amber-400 transition-colors">Blog</a>
            <a href="#visit" className="text-amber-400">Nairobi Office</a>
          </nav>
          <a
            href="#visit"
            className="bg-amber-400 hover:bg-amber-300 text-black font-black text-xs px-3.5 py-2 rounded-xl transition-colors"
          >
            Book a demo
          </a>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden border-b border-white/[0.06] px-5 sm:px-6 py-16 sm:py-24">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[900px] h-[420px] bg-amber-500/10 rounded-full blur-[120px] pointer-events-none" />
          <div className="relative max-w-6xl mx-auto grid lg:grid-cols-[1.15fr_.85fr] gap-10 lg:gap-14 items-center">
            <div className="space-y-6">
              <nav aria-label="Breadcrumb" className="text-[11px] font-bold uppercase tracking-wider text-white/35">
                <a href="/" className="hover:text-amber-400">Home</a>
                <span className="mx-2">/</span>
                <span className="text-white/60">Restaurant POS System in Nairobi</span>
              </nav>
              <div className="inline-flex items-center gap-2 text-xs font-bold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-4 py-2 rounded-full uppercase tracking-wider">
                <MapPin size={13} />
                Purple Tower · Mombasa Road · Nairobi
              </div>
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black leading-[1.05] tracking-tight">
                Restaurant POS System in Nairobi —
                <span className="text-amber-400"> Visit ManiPOS at Purple Tower, Mombasa Road</span>
              </h1>
              <p className="text-white/60 text-base sm:text-lg leading-relaxed font-medium max-w-2xl">
                ManiPOS is a cloud restaurant POS and management system built for restaurants, cafés, bars and cloud kitchens in Nairobi and across Kenya. See a live demo of billing, kitchen display, QR tableside ordering, M-Pesa &amp; Paystack payments, inventory and reports at our office on Shimo La Tewa Road, off Mombasa Road.
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href="#visit"
                  className="inline-flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-black font-black text-sm px-6 py-3.5 rounded-xl transition-all shadow-2xl shadow-amber-400/20"
                >
                  Book a demo at Purple Tower <ArrowRight size={16} />
                </a>
                <a
                  href={WHATSAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm px-6 py-3.5 rounded-xl transition-all"
                >
                  <MessageCircle size={16} /> WhatsApp {PHONE_DISPLAY}
                </a>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs font-semibold text-white/45">
                <span className="inline-flex items-center gap-1.5"><WifiOff size={13} className="text-amber-400" /> Offline-ready POS</span>
                <span className="inline-flex items-center gap-1.5"><Sparkles size={13} className="text-amber-400" /> 14-day free trial</span>
                <span className="inline-flex items-center gap-1.5"><CheckCircle2 size={13} className="text-amber-400" /> Built in Kenya for East Africa</span>
              </div>
            </div>

            <div className="relative">
              <div className="absolute inset-0 bg-amber-500/15 rounded-3xl blur-3xl scale-95" />
              <img
                src="/mockups/tablet-pos.png"
                alt="ManiPOS restaurant POS system on a tablet at a Nairobi restaurant"
                className="relative w-full rounded-2xl shadow-2xl shadow-black/60 border border-white/[0.06]"
              />
              <div className="relative mt-4 bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4 flex items-start gap-3">
                <MapPin size={18} className="text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-black text-white">Purple Tower, Shimo La Tewa Road</p>
                  <p className="text-xs text-white/50 font-medium">Off Mombasa Road, Nairobi 00100, Kenya</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="px-5 sm:px-6 py-16 sm:py-20">
          <div className="max-w-6xl mx-auto space-y-8">
            <div className="max-w-3xl space-y-3">
              <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
                Built for Nairobi restaurants
              </div>
              <h2 className="text-3xl sm:text-4xl font-black leading-tight">
                Everything your restaurant needs — from one Nairobi team
              </h2>
              <p className="text-white/55 text-sm sm:text-base leading-relaxed font-medium">
                From busy Mombasa Road cafés to multi-branch restaurants in Westlands, Upper Hill and Kilimani, ManiPOS replaces disconnected tills, order pads and spreadsheets with one live operating system.
              </p>
            </div>
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
              {features.map((feature) => (
                <div key={feature.title} className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-5 space-y-2.5">
                  <div className="w-10 h-10 rounded-xl bg-amber-400/10 border border-amber-400/20 text-amber-400 flex items-center justify-center">
                    {feature.icon}
                  </div>
                  <h3 className="text-base font-black text-white">{feature.title}</h3>
                  <p className="text-sm text-white/50 leading-relaxed font-medium">{feature.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="visit" className="px-5 sm:px-6 py-16 sm:py-20 border-y border-white/[0.06] bg-white/[0.02] scroll-mt-20">
          <div className="max-w-6xl mx-auto grid lg:grid-cols-[.95fr_1.05fr] gap-8 items-start">
            <div className="space-y-6">
              <div>
                <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20 mb-4">
                  Visit our Nairobi office
                </div>
                <h2 className="text-3xl sm:text-4xl font-black leading-tight">
                  Book a restaurant POS demo at Purple Tower, Mombasa Road
                </h2>
                <p className="text-white/55 text-sm sm:text-base mt-3 leading-relaxed font-medium">
                  Meet the ManiPOS team, see your menu configured live, test M-Pesa and QR ordering, and get a clear walkthrough of pricing and setup before you commit.
                </p>
              </div>

              <div className="space-y-3">
                <a
                  href={DIRECTIONS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] hover:border-amber-400/40 p-4 transition-colors"
                >
                  <MapPin size={18} className="text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-black uppercase tracking-wider text-white/40">Address</p>
                    <p className="text-sm font-bold text-white mt-0.5">
                      Purple Tower, Shimo La Tewa Road, off Mombasa Road
                    </p>
                    <p className="text-xs text-white/45 font-medium">Nairobi 00100, Kenya · Get directions →</p>
                  </div>
                </a>
                <div className="grid sm:grid-cols-2 gap-3">
                  <a
                    href={`tel:${PHONE_TEL}`}
                    className="flex items-start gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] hover:border-amber-400/40 p-4 transition-colors"
                  >
                    <Phone size={18} className="text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-black uppercase tracking-wider text-white/40">Call / WhatsApp</p>
                      <p className="text-sm font-bold text-white mt-0.5">{PHONE_DISPLAY}</p>
                    </div>
                  </a>
                  <a
                    href={`mailto:${EMAIL}?subject=${encodeURIComponent('Restaurant POS demo at Purple Tower, Mombasa Road')}`}
                    className="flex items-start gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] hover:border-amber-400/40 p-4 transition-colors"
                  >
                    <MessageCircle size={18} className="text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-black uppercase tracking-wider text-white/40">Email sales</p>
                      <p className="text-sm font-bold text-white mt-0.5 break-all">{EMAIL}</p>
                    </div>
                  </a>
                </div>
                <div className="flex items-start gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
                  <Clock size={18} className="text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-black uppercase tracking-wider text-white/40">Office hours</p>
                    <p className="text-sm font-bold text-white mt-0.5">Mon–Fri: 8:00 AM – 6:00 PM · Sat: 9:00 AM – 2:00 PM</p>
                    <p className="text-xs text-white/45 font-medium">Please call or WhatsApp ahead to book a demo slot.</p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <a
                  href={WHATSAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm px-5 py-3 rounded-xl transition-all"
                >
                  <MessageCircle size={16} /> WhatsApp for a demo
                </a>
                <a
                  href={`mailto:${EMAIL}?subject=${encodeURIComponent('Restaurant POS demo at Purple Tower, Mombasa Road')}`}
                  className="inline-flex items-center gap-2 bg-white/10 hover:bg-white/15 text-white font-black text-sm px-5 py-3 rounded-xl transition-all border border-white/10"
                >
                  Email sales@manipos.com
                </a>
              </div>
            </div>

            <div className="rounded-3xl overflow-hidden border border-white/[0.08] bg-white/[0.03] shadow-2xl">
              <iframe
                title="ManiPOS office location — Purple Tower, Mombasa Road, Nairobi"
                src={MAP_EMBED_URL}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                className="w-full h-[360px] sm:h-[430px] border-0"
                allowFullScreen
              />
              <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06]">
                <p className="text-xs text-white/45 font-semibold">
                  Landmark: Purple Tower, at Mombasa Road / Shimo La Tewa Road junction, near Capital Centre.
                </p>
                <a
                  href={DIRECTIONS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-black text-amber-400 hover:text-amber-300"
                >
                  Open in Google Maps →
                </a>
              </div>
            </div>
          </div>
        </section>

        <section className="px-5 sm:px-6 py-16 sm:py-20">
          <div className="max-w-6xl mx-auto grid lg:grid-cols-[1fr_1.1fr] gap-8 items-start">
            <div className="space-y-4">
              <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
                Tailored pricing
              </div>
              <h2 className="text-3xl sm:text-4xl font-black leading-tight">
                Restaurant POS pricing in Kenya
              </h2>
              <p className="text-white/55 text-sm sm:text-base leading-relaxed font-medium">
                Every restaurant gets a tailored quotation with a 14-day free trial. Your quote depends on outlets, brands, modules, menu configuration, printer setup, M-Pesa integration, staff training and support needs.
              </p>
              <a href={`mailto:${EMAIL}?subject=${encodeURIComponent('ManiPOS quotation request — Nairobi')}`} className="inline-flex items-center gap-2 text-amber-400 font-black text-sm hover:text-amber-300">
                Request a quotation <ArrowRight size={15} />
              </a>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              {[
                { name: 'Starter', desc: '1 outlet · POS · QR menu · M-Pesa' },
                { name: 'Growth', desc: 'Up to 3 outlets · KDS · inventory · CRM' },
                { name: 'Enterprise', desc: 'Unlimited outlets · HR · full ERP · priority support' },
              ].map((plan) => (
                <div key={plan.name} className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-5 space-y-1.5">
                  <p className="text-[10px] font-black uppercase tracking-wider text-amber-400">{plan.name}</p>
                  <p className="text-lg font-black text-white">Custom quotation</p>
                  <p className="text-xs text-white/45 font-medium leading-relaxed">{plan.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="px-5 sm:px-6 pb-16 sm:pb-20">
          <div className="max-w-6xl mx-auto">
            <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-6 sm:p-8 grid sm:grid-cols-3 gap-6 text-sm">
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-amber-400">Serving Nairobi</p>
                <p className="text-white/55 font-medium mt-1.5 leading-relaxed">
                  Mombasa Road, South B, Industrial Area, Upper Hill, Westlands, Kilimani, CBD, Karen, JKIA and Nairobi Expressway corridors.
                </p>
              </div>
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-amber-400">Across Kenya</p>
                <p className="text-white/55 font-medium mt-1.5 leading-relaxed">
                  Mombasa, Kisumu, Eldoret, Nakuru, Thika, Nyeri and growing restaurant groups nationwide.
                </p>
              </div>
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-amber-400">East Africa</p>
                <p className="text-white/55 font-medium mt-1.5 leading-relaxed">
                  Cloud POS deployments for restaurants, cafés and cloud kitchens in Kenya, Uganda, Tanzania, Rwanda and Zambia.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="px-5 sm:px-6 py-16 sm:py-20 border-t border-white/[0.06] bg-white/[0.02]">
          <div className="max-w-4xl mx-auto space-y-8">
            <div>
              <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20 mb-4">
                FAQ
              </div>
              <h2 className="text-3xl sm:text-4xl font-black">Restaurant POS questions — Nairobi</h2>
            </div>
            <div className="space-y-3">
              {faqs.map((faq) => (
                <details key={faq.q} className="group rounded-2xl border border-white/[0.08] bg-white/[0.03] p-5">
                  <summary className="cursor-pointer list-none flex items-center justify-between gap-4 text-sm sm:text-base font-black text-white">
                    {faq.q}
                    <span className="text-amber-400 text-lg group-open:rotate-45 transition-transform">+</span>
                  </summary>
                  <p className="text-sm text-white/55 font-medium leading-relaxed mt-3">{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="px-5 sm:px-6 py-16">
          <div className="max-w-6xl mx-auto rounded-3xl border border-amber-400/25 bg-gradient-to-br from-amber-400/[0.12] to-transparent p-7 sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2">
              <h2 className="text-2xl sm:text-3xl font-black">Ready to see ManiPOS in action?</h2>
              <p className="text-sm text-white/55 font-medium max-w-xl">
                Start a 14-day free trial or book a walkthrough at Purple Tower, Mombasa Road. We will help you set up your menu, M-Pesa and QR ordering.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 shrink-0">
              <a href="/#signup" className="inline-flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-black font-black text-sm px-5 py-3 rounded-xl">
                Start free trial <ArrowRight size={15} />
              </a>
              <a href={`tel:${PHONE_TEL}`} className="inline-flex items-center gap-2 bg-white/10 hover:bg-white/15 text-white font-black text-sm px-5 py-3 rounded-xl border border-white/10">
                <Phone size={15} /> {PHONE_DISPLAY}
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.06] py-10 px-5 sm:px-6">
        <div className="max-w-6xl mx-auto space-y-4 text-center">
          <p className="text-sm font-extrabold text-white">ManiPOS · Restaurant POS &amp; Management System for Kenya &amp; East Africa</p>
          <p className="text-xs font-bold text-white/45">
            Purple Tower, Shimo La Tewa Road, off Mombasa Road, Nairobi 00100, Kenya ·{' '}
            <a href={`tel:${PHONE_TEL}`} className="hover:text-amber-400">{PHONE_DISPLAY}</a> ·{' '}
            <a href={`mailto:${EMAIL}`} className="hover:text-amber-400">{EMAIL}</a>
          </p>
          <div className="flex flex-wrap justify-center gap-5 text-xs font-bold text-white/50">
            <a href="/" className="hover:text-amber-400">Home</a>
            <a href="/#modules" className="hover:text-amber-400">Features</a>
            <a href="/#pricing" className="hover:text-amber-400">Pricing</a>
            <a href="/blog" className="hover:text-amber-400">Blog</a>
            <a href={DIRECTIONS_URL} target="_blank" rel="noopener noreferrer" className="hover:text-amber-400">Google Maps directions</a>
          </div>
          <p className="text-[11px] text-white/30 font-semibold pt-2 border-t border-white/[0.05]">
            © {new Date().getFullYear()} ManiPOS. A product of Pepper Tribe Ltd. All rights reserved.
          </p>
        </div>
      </footer>
    </div>
  );
}

export default LocalSeoLandingPage;
