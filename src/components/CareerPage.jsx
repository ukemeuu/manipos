import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Send,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { supabase } from '../lib/supabase';

const SITE_URL = 'https://manipos.com';
const CANONICAL = `${SITE_URL}/careers`;
const EMAIL = 'sales@manipos.com';
const PHONE_DISPLAY = '+254 786 530 713';
const WHATSAPP_URL = `https://wa.me/254786530713?text=${encodeURIComponent(
  'Hi ManiPOS, I am interested in joining your commission-based sales team.'
)}`;

const roles = [
  {
    id: 'field-sales-representative',
    title: 'Field Sales Representative – Restaurant POS',
    type: 'Commission-based · Contract / Full-time',
    location: 'Nairobi, Mombasa, Kisumu, Eldoret & field visits across Kenya',
    summary:
      'Visit restaurants, cafés, bars and cloud kitchens, demo ManiPOS at their location, and close paid accounts. This is a field role for someone who enjoys meeting owners face to face.',
    responsibilities: [
      'Prospect restaurants and book free on-site demos from your territory',
      'Run live ManiPOS demos with restaurant owners and managers',
      'Understand each restaurant’s needs and recommend the right setup',
      'Close deals and coordinate handover to onboarding/support',
      'Keep your pipeline updated and hit monthly sales targets',
    ],
    requirements: [
      '1+ year sales experience; restaurant, hospitality or SaaS sales is a plus',
      'Confident communicator in English and Swahili',
      'Knows the local restaurant scene and is willing to travel within the region',
      'Own smartphone and laptop; comfortable using WhatsApp, email and basic CRM tools',
      'Self-motivated, target-driven and comfortable with a commission-only structure',
    ],
  },
  {
    id: 'business-development-executive',
    title: 'Business Development Executive – Hospitality SaaS',
    type: 'Commission-based · Remote / Kenya & East Africa',
    location: 'Remote · Kenya, Uganda, Tanzania, Rwanda, Zambia',
    summary:
      'Build partnerships and close restaurant groups, hotels, cloud kitchens and channel partners across East Africa. Best for someone with a strong B2B network and a consultative selling style.',
    responsibilities: [
      'Identify and pursue restaurant groups, hotels and cloud kitchens',
      'Build referral and reseller partnerships with POS, payment and delivery companies',
      'Run online and in-person demos for decision-makers',
      'Prepare proposals and tailored quotations with the ManiPOS team',
      'Close recurring subscription accounts and support smooth onboarding',
    ],
    requirements: [
      '2+ years B2B sales or business development experience',
      'Strong network in hospitality, food service, retail tech or payments is preferred',
      'Excellent presentation, proposal and relationship-building skills',
      'Fluent English and Swahili; French, Kinyarwanda or other regional languages a plus',
      'Disciplined remote worker with a reliable laptop and internet connection',
    ],
  },
  {
    id: 'sales-team-lead',
    title: 'Sales Team Lead – Commission-Based',
    type: 'Commission-based · Nairobi / Hybrid',
    location: 'Nairobi (Purple Tower, Mombasa Road) · Hybrid',
    summary:
      'Lead and coach a small commission-based sales team while closing key accounts yourself. Great for an experienced closer who wants to build and grow a sales pod.',
    responsibilities: [
      'Recruit, coach and support a small team of commission-based sales reps',
      'Set daily prospecting and demo targets and review pipeline performance',
      'Own key restaurant accounts and run high-value demos',
      'Help refine pitch scripts, commission plans and sales playbooks',
      'Work with ManiPOS leadership on pricing, quotations and partnerships',
    ],
    requirements: [
      '2+ years field or B2B sales experience, with some team leadership experience',
      'Restaurant POS, hospitality or SaaS sales experience strongly preferred',
      'Proven track record of closing deals and hitting targets',
      'Confident presenter and coach; able to motivate commission-based reps',
      'Commission-driven mindset with an ownership attitude',
    ],
  },
];

const jobPostingsSchema = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: 'ManiPOS',
      legalName: 'Pepper Tribe Ltd',
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/manipos_logo.png`,
      email: EMAIL,
      telephone: '+254786530713',
    },
    {
      '@type': 'WebPage',
      '@id': `${CANONICAL}#webpage`,
      url: CANONICAL,
      name: 'Careers at ManiPOS',
      description:
        'Commission-based sales jobs at ManiPOS. Help restaurants across Kenya and East Africa switch to cloud POS, QR ordering and M-Pesa payments.',
      inLanguage: 'en-KE',
      isPartOf: { '@id': `${SITE_URL}/#website` },
    },
    {
      '@type': 'BreadcrumbList',
      '@id': `${CANONICAL}#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: 'Careers', item: CANONICAL },
      ],
    },
    ...roles.map((role) => ({
      '@type': 'JobPosting',
      title: role.title,
      description: `${role.summary}\n\nResponsibilities:\n${role.responsibilities.map((r) => `• ${r}`).join('\n')}\n\nRequirements:\n${role.requirements.map((r) => `• ${r}`).join('\n')}\n\nCompensation: 100% commission-based with uncapped commission on every closed restaurant deal. Exact commission plan discussed during interview.`,
      datePosted: '2026-12-30',
      validThrough: '2027-12-31',
      employmentType: 'CONTRACTOR',
      industry: 'Restaurant Technology / SaaS',
      occupationalCategory: 'Sales',
      hiringOrganization: {
        '@type': 'Organization',
        name: 'ManiPOS',
        sameAs: `${SITE_URL}/`,
      },
      ...(role.location.startsWith('Remote')
        ? {
            jobLocationType: 'TELECOMMUTE',
            applicantLocationRequirements: { '@type': 'Country', name: 'Kenya' },
          }
        : {
            jobLocation: {
              '@type': 'Place',
              address: {
                '@type': 'PostalAddress',
                streetAddress: 'Purple Tower, Shimo La Tewa Road, off Mombasa Road',
                addressLocality: 'Nairobi',
                addressRegion: 'Nairobi',
                postalCode: '00100',
                addressCountry: 'KE',
              },
            },
          }),
      directApply: true,
      url: CANONICAL,
    })),
  ],
};

function upsertMeta(attr, key, content) {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLink(rel, href) {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function setStructuredData(id, data) {
  if (typeof document === 'undefined') return;
  let script = document.getElementById(id);
  if (!script) {
    script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = id;
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(data);
}

export function CareerPage() {
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    city: '',
    role: '',
    experience: '',
    linkedin: '',
    coverNote: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const title = 'Careers at ManiPOS | Commission-Based Restaurant POS Sales Jobs in Kenya';
    const description =
      'Join the ManiPOS sales team. We are hiring commission-based field sales representatives, business development executives and sales team leads across Kenya and East Africa. Uncapped commission on every closed restaurant deal. Apply today.';
    document.title = title;
    upsertMeta('name', 'description', description);
    upsertMeta(
      'name',
      'keywords',
      'ManiPOS careers, sales jobs Kenya, restaurant POS sales jobs, commission-based sales jobs Nairobi, business development jobs Kenya, hospitality SaaS sales jobs, ManiPOS hiring'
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
    upsertLink('canonical', CANONICAL);
    setStructuredData('careers-jsonld', jobPostingsSchema);
    window.scrollTo(0, 0);
  }, []);

  const handleApply = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.fullName.trim() || !form.email.trim() || !form.phone.trim() || !form.city.trim() || !form.role) {
      setError('Please fill in your name, email, phone, location and the role you are applying for.');
      return;
    }
    setSubmitting(true);
    try {
      const { error: insertError } = await supabase.from('career_applications').insert([
        {
          full_name: form.fullName.trim(),
          email: form.email.trim().toLowerCase(),
          phone: form.phone.trim(),
          city: form.city.trim(),
          role: form.role,
          experience: form.experience.trim() || null,
          linkedin_url: form.linkedin.trim() || null,
          cover_note: form.coverNote.trim() || null,
        },
      ]);
      if (insertError) throw insertError;
      setSubmitted(true);
    } catch (err) {
      console.error('Career application error:', err);
      setError('Could not submit your application. Please email sales@manipos.com and we will respond.');
    } finally {
      setSubmitting(false);
    }
  };

  const openRole = (roleId) => {
    const role = roles.find((r) => r.id === roleId);
    setForm((prev) => ({ ...prev, role: role?.title || roleId }));
    setTimeout(() => {
      const el = document.getElementById('apply');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  return (
    <div className="min-h-screen bg-[#0d0d0d] text-white font-sans antialiased selection:bg-amber-400 selection:text-black">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#0d0d0d]/90 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-3">
          <a href="/" className="text-xl font-black tracking-tight text-white">ManiPOS</a>
          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-white/60">
            <a href="/#modules" className="hover:text-amber-400 transition-colors">Features</a>
            <a href="/#pricing" className="hover:text-amber-400 transition-colors">Pricing</a>
            <a href="/blog" className="hover:text-amber-400 transition-colors">Blog</a>
            <a href="/careers" className="text-amber-400">Careers</a>
          </nav>
          <a
            href="#apply"
            className="bg-amber-400 hover:bg-amber-300 text-black font-black text-xs px-3.5 py-2 rounded-xl transition-colors"
          >
            Apply now
          </a>
        </div>
      </header>

      <main>
        <section className="border-b border-white/[0.06] px-5 sm:px-6 py-16 sm:py-24">
          <div className="max-w-6xl mx-auto grid lg:grid-cols-[1.15fr_.85fr] gap-10 items-center">
            <div className="space-y-6">
              <nav aria-label="Breadcrumb" className="text-[11px] font-bold uppercase tracking-wider text-white/35">
                <a href="/" className="hover:text-amber-400">Home</a>
                <span className="mx-2">/</span>
                <span className="text-white/60">Careers</span>
              </nav>
              <div className="inline-flex items-center gap-2 text-xs font-bold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-4 py-2 rounded-full uppercase tracking-wider">
                <Sparkles size={13} />
                We&apos;re hiring · Commission-based sales team
              </div>
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black leading-[1.05] tracking-tight">
                Sell the restaurant platform
                <span className="text-amber-400"> East Africa runs on.</span>
              </h1>
              <p className="text-white/60 text-base sm:text-lg leading-relaxed font-medium max-w-2xl">
                ManiPOS is growing across Kenya and East Africa, and we&apos;re building a commission-based sales team to take cloud POS, QR ordering, M-Pesa and Paystack payments, inventory and HR to restaurants, cafés, bars and cloud kitchens.
              </p>
              <div className="rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.07] p-4 flex items-start gap-3 max-w-2xl">
                <TrendingUp size={20} className="text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-black text-emerald-300">100% commission-based · Uncapped earnings</p>
                  <p className="text-xs text-white/55 font-medium mt-1 leading-relaxed">
                    Earn commission on every restaurant you close. No cap on earnings, flexible field schedule and full demo support from our team. The exact commission plan is confirmed during the interview.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <a
                  href="#open-roles"
                  className="inline-flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-black font-black text-sm px-6 py-3.5 rounded-xl transition-colors"
                >
                  View open sales roles <ArrowRight size={16} />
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
                <span className="inline-flex items-center gap-1.5"><MapPin size={13} className="text-amber-400" /> Nairobi · Mombasa · Kisumu · Eldoret · Remote</span>
                <span className="inline-flex items-center gap-1.5"><Clock size={13} className="text-amber-400" /> Immediate start</span>
                <span className="inline-flex items-center gap-1.5"><Briefcase size={13} className="text-amber-400" /> 3 open roles</span>
              </div>
            </div>

            <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-6 space-y-5">
              <h2 className="text-base font-black text-white">Why sell ManiPOS?</h2>
              <ul className="space-y-3 text-sm text-white/60 font-medium">
                {[
                  'Built for Kenyan and East African restaurants with M-Pesa, QR ordering, KDS, inventory and offline mode in one platform.',
                  'Restaurants start with a 14-day free trial, an easy door-opener for demos.',
                  'QR table ordering, guest call-service-team and shift handover set us apart from basic POS apps.',
                  'You get a product demo environment, brochure, pricing guidance and onboarding support.',
                  'Commission paid monthly after the restaurant’s payment clears.',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <CheckCircle2 size={15} className="text-emerald-400 mt-0.5 shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section id="open-roles" className="px-5 sm:px-6 py-16 sm:py-20 scroll-mt-20">
          <div className="max-w-6xl mx-auto space-y-8">
            <div className="max-w-3xl space-y-3">
              <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
                Open roles
              </div>
              <h2 className="text-3xl sm:text-4xl font-black leading-tight">Commission-based sales jobs</h2>
              <p className="text-white/55 text-sm sm:text-base font-medium leading-relaxed">
                We are hiring self-driven sales people who know their local restaurant market. Choose the role that fits your experience and apply below.
              </p>
            </div>

            <div className="space-y-4">
              {roles.map((role) => (
                <article key={role.id} className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-6 sm:p-7 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                    <div>
                      <h3 className="text-xl font-black text-white">{role.title}</h3>
                      <div className="flex flex-wrap gap-2 mt-2 text-[11px] font-bold text-white/55">
                        <span className="rounded-full border border-amber-400/25 bg-amber-400/10 px-3 py-1 text-amber-300">{role.type}</span>
                        <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1 inline-flex items-center gap-1"><MapPin size={11} /> {role.location}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openRole(role.id)}
                      className="shrink-0 inline-flex items-center justify-center gap-2 bg-amber-400 hover:bg-amber-300 text-black font-black text-xs px-4 py-2.5 rounded-xl cursor-pointer"
                    >
                      Apply for this role <ArrowRight size={14} />
                    </button>
                  </div>
                  <p className="text-sm text-white/60 font-medium leading-relaxed">{role.summary}</p>
                  <div className="grid md:grid-cols-2 gap-5 pt-1">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-wider text-amber-400 mb-2">What you&apos;ll do</p>
                      <ul className="space-y-1.5 text-xs text-white/55 font-medium">
                        {role.responsibilities.map((item) => (
                          <li key={item} className="flex items-start gap-2"><span className="text-amber-400">•</span><span>{item}</span></li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-wider text-amber-400 mb-2">What we&apos;re looking for</p>
                      <ul className="space-y-1.5 text-xs text-white/55 font-medium">
                        {role.requirements.map((item) => (
                          <li key={item} className="flex items-start gap-2"><span className="text-amber-400">•</span><span>{item}</span></li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-xs text-white/50 font-medium">
                    <strong className="text-white">Compensation:</strong> 100% commission-based with uncapped commission on every closed restaurant deal. Exact commission plan discussed in the interview. No basic salary.
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="px-5 sm:px-6 py-16 sm:py-20 border-y border-white/[0.06] bg-white/[0.02]">
          <div className="max-w-6xl mx-auto grid md:grid-cols-3 gap-4">
            {[
              { title: 'Apply online', desc: 'Send your details and tell us which restaurants or territory you can reach.' },
              { title: 'Intro call', desc: 'A short conversation about your sales experience, targets and commission expectations.' },
              { title: 'Demo & offer', desc: 'Practice a ManiPOS demo with our team. If it is a fit, we share the commission plan and get started.' },
            ].map((item) => (
              <div key={item.title} className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-5 space-y-2">
                <h3 className="text-base font-black text-white">{item.title}</h3>
                <p className="text-sm text-white/50 font-medium leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="apply" className="px-5 sm:px-6 py-16 sm:py-20 scroll-mt-20">
          <div className="max-w-3xl mx-auto space-y-8">
            <div className="text-center space-y-3">
              <div className="inline-block bg-amber-400/10 text-amber-400 font-bold text-xs px-4 py-1.5 rounded-full uppercase tracking-wider border border-amber-400/20">
                Apply now
              </div>
              <h2 className="text-3xl sm:text-4xl font-black">Join the ManiPOS sales team</h2>
              <p className="text-white/55 text-sm sm:text-base font-medium">
                Submit your application below. We review applications as they arrive and contact shortlisted candidates within a few days.
              </p>
            </div>

            <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-5 sm:p-8">
              {!submitted ? (
                <form onSubmit={handleApply} className="space-y-4">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] font-black uppercase tracking-wider text-white/45 mb-1.5">Full Name *</label>
                      <input
                        type="text"
                        required
                        value={form.fullName}
                        onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                        placeholder="Your full name"
                        className="w-full bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-black uppercase tracking-wider text-white/45 mb-1.5">Email *</label>
                      <input
                        type="email"
                        required
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        placeholder="you@example.com"
                        className="w-full bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] font-black uppercase tracking-wider text-white/45 mb-1.5">Phone / WhatsApp *</label>
                      <input
                        type="tel"
                        required
                        value={form.phone}
                        onChange={(e) => setForm({ ...form, phone: e.target.value })}
                        placeholder="+254 700 000 000"
                        className="w-full bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-black uppercase tracking-wider text-white/45 mb-1.5">City / Territory *</label>
                      <input
                        type="text"
                        required
                        value={form.city}
                        onChange={(e) => setForm({ ...form, city: e.target.value })}
                        placeholder="e.g. Nairobi, Mombasa, Kisumu, Eldoret, Remote"
                        className="w-full bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] font-black uppercase tracking-wider text-white/45 mb-1.5">Role *</label>
                      <select
                        required
                        value={form.role}
                        onChange={(e) => setForm({ ...form, role: e.target.value })}
                        className="w-full bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-sm text-white font-semibold focus:outline-none"
                      >
                        <option value="" className="bg-slate-900">Select a role</option>
                        {roles.map((role) => (
                          <option key={role.id} value={role.title} className="bg-slate-900">{role.title}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-black uppercase tracking-wider text-white/45 mb-1.5">Sales Experience</label>
                      <select
                        value={form.experience}
                        onChange={(e) => setForm({ ...form, experience: e.target.value })}
                        className="w-full bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-sm text-white font-semibold focus:outline-none"
                      >
                        <option value="" className="bg-slate-900">Select experience</option>
                        <option value="No sales experience yet" className="bg-slate-900">No sales experience yet</option>
                        <option value="Less than 1 year" className="bg-slate-900">Less than 1 year</option>
                        <option value="1–3 years" className="bg-slate-900">1–3 years</option>
                        <option value="3–5 years" className="bg-slate-900">3–5 years</option>
                        <option value="5+ years" className="bg-slate-900">5+ years</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase tracking-wider text-white/45 mb-1.5">LinkedIn / CV Link (optional)</label>
                    <input
                      type="url"
                      value={form.linkedin}
                      onChange={(e) => setForm({ ...form, linkedin: e.target.value })}
                      placeholder="https://linkedin.com/in/yourname or Google Drive CV link"
                      className="w-full bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase tracking-wider text-white/45 mb-1.5">Why are you a good fit? (optional)</label>
                    <textarea
                      rows={4}
                      value={form.coverNote}
                      onChange={(e) => setForm({ ...form, coverNote: e.target.value })}
                      placeholder="Tell us about your sales experience, restaurants or areas you can reach, and why you want to sell ManiPOS."
                      className="w-full bg-white/[0.05] border border-white/[0.1] focus:border-amber-400/60 rounded-xl px-4 py-3 text-sm text-white font-semibold placeholder:text-white/25 focus:outline-none resize-y"
                    />
                  </div>

                  {error && <p className="text-rose-400 text-xs font-bold">{error}</p>}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full bg-amber-400 hover:bg-amber-300 text-black font-black text-sm py-4 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? <Loader2 size={17} className="animate-spin" /> : <Send size={16} />}
                    {submitting ? 'Submitting application…' : 'Submit Application'}
                  </button>
                  <p className="text-[11px] text-white/35 font-medium text-center">
                    After submitting, you can also email your CV to{' '}
                    <a href={`mailto:${EMAIL}?subject=${encodeURIComponent('Sales team application at ManiPOS')}`} className="text-amber-400 hover:text-amber-300">
                      {EMAIL}
                    </a>
                    {' '}with the role in the subject line.
                  </p>
                </form>
              ) : (
                <div className="py-10 text-center space-y-4">
                  <div className="w-16 h-16 bg-emerald-400/10 border border-emerald-400/30 rounded-2xl flex items-center justify-center mx-auto">
                    <CheckCircle2 size={32} className="text-emerald-400" />
                  </div>
                  <h3 className="text-xl font-black text-white">Application received!</h3>
                  <p className="text-white/55 text-sm font-medium max-w-md mx-auto">
                    Thank you, {form.fullName.split(' ')[0] || 'there'}. Our team will review your application for <strong className="text-white">{form.role}</strong> and contact you if you are shortlisted.
                  </p>
                  <a
                    href={`mailto:${EMAIL}?subject=${encodeURIComponent(`Sales application for ${form.role} by ${form.fullName}`)}`}
                    className="inline-flex items-center gap-2 text-xs font-black text-amber-400 hover:text-amber-300"
                  >
                    <Mail size={14} /> Email your CV to {EMAIL}
                  </a>
                </div>
              )}
            </div>

            <div className="text-center text-xs text-white/40 font-medium">
              Questions? Call or WhatsApp{' '}
              <a href="tel:+254786530713" className="text-white/70 hover:text-amber-400 inline-flex items-center gap-1"><Phone size={11} /> {PHONE_DISPLAY}</a>
              {' '}or email{' '}
              <a href={`mailto:${EMAIL}`} className="text-white/70 hover:text-amber-400">{EMAIL}</a>.
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.06] py-10 px-5 sm:px-6">
        <div className="max-w-6xl mx-auto space-y-4 text-center">
          <p className="text-sm font-extrabold text-white">ManiPOS · Restaurant POS &amp; Management System for Kenya &amp; East Africa</p>
          <div className="flex flex-wrap justify-center gap-5 text-xs font-bold text-white/50">
            <a href="/" className="hover:text-amber-400">Home</a>
            <a href="/#modules" className="hover:text-amber-400">Features</a>
            <a href="/#pricing" className="hover:text-amber-400">Pricing</a>
            <a href="/blog" className="hover:text-amber-400">Blog</a>
            <a href="/careers" className="hover:text-amber-400">Careers</a>
          </div>
          <p className="text-[11px] text-white/30 font-semibold pt-2 border-t border-white/[0.05]">
            © {new Date().getFullYear()} ManiPOS. A product of Pepper Tribe Ltd. All rights reserved.
          </p>
        </div>
      </footer>
    </div>
  );
}

export default CareerPage;
