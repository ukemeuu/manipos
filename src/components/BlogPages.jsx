import React, { useEffect, useMemo } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, Clock, BookOpen, MessageCircle, Share2, CheckCircle2, Sparkles } from 'lucide-react';
import {
  getPublishedPosts,
  getScheduledPosts,
  getPostBySlug,
  getAnyPostBySlug,
  formatPostDate,
  BLOG_AUTHOR,
} from '../content/blogPosts';

const SITE_URL = 'https://manipos.com';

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

function useSeo({ title, description, canonical, image, type = 'website', jsonLd = null, prependSite = false }) {
  useEffect(() => {
    const fullTitle = prependSite ? `${title} | ManiPOS` : title;
    document.title = fullTitle;
    upsertMeta('name', 'description', description);
    upsertLink('canonical', canonical);
    upsertMeta('property', 'og:title', fullTitle);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:url', canonical);
    upsertMeta('property', 'og:type', type);
    upsertMeta('name', 'twitter:title', fullTitle);
    upsertMeta('name', 'twitter:description', description);
    if (image) {
      upsertMeta('property', 'og:image', image);
      upsertMeta('name', 'twitter:image', image);
    }
    if (jsonLd) setStructuredData('blog-page-jsonld', jsonLd);
    window.scrollTo(0, 0);
  }, [title, description, canonical, image, type, jsonLd, prependSite]);
}

function slugifyHeading(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 64);
}

function BlogChrome({ children }) {
  return (
    <div className="min-h-screen bg-[#0d0d0d] text-white font-sans antialiased selection:bg-amber-400 selection:text-black">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#0d0d0d]/90 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-3">
          <a href="/" className="text-xl font-black tracking-tight text-white">ManiPOS</a>
          <nav className="flex items-center gap-4 sm:gap-6 text-xs sm:text-sm font-semibold text-white/60">
            <a href="/" className="hover:text-amber-400 transition-colors">Home</a>
            <a href="/#pricing" className="hidden sm:inline hover:text-amber-400 transition-colors">Pricing</a>
            <a href="/blog" className="text-amber-400">Blog</a>
            <a href="/#signup" className="bg-amber-400 hover:bg-amber-300 text-black font-black text-xs px-3.5 py-2 rounded-xl transition-colors">
              Start free trial
            </a>
          </nav>
        </div>
      </header>
      {children}
      <footer className="border-t border-white/[0.06] py-10 px-5 sm:px-6 mt-16">
        <div className="max-w-6xl mx-auto space-y-4 text-center">
          <p className="text-sm font-extrabold text-white">ManiPOS · Restaurant POS &amp; Management System for Kenya &amp; East Africa</p>
          <div className="flex flex-wrap justify-center gap-5 text-xs font-bold text-white/50">
            <a href="/" className="hover:text-amber-400">Home</a>
            <a href="/#features" className="hover:text-amber-400">Features</a>
            <a href="/#pricing" className="hover:text-amber-400">Pricing</a>
            <a href="/blog" className="hover:text-amber-400">Blog</a>
            <a href="/#signup" className="hover:text-amber-400">Request a demo</a>
          </div>
          <p className="text-[11px] text-white/30 font-semibold pt-2 border-t border-white/[0.05]">
            © {new Date().getFullYear()} ManiPOS. A product of Pepper Tribe Ltd. All rights reserved.
          </p>
        </div>
      </footer>
    </div>
  );
}

function PostCard({ post, featured = false }) {
  return (
    <article className={`group rounded-3xl border border-white/[0.08] bg-white/[0.03] hover:border-amber-400/40 hover:bg-white/[0.05] transition-all overflow-hidden flex flex-col ${featured ? 'md:col-span-2 md:flex-row' : ''}`}>
      <a href={`/blog/${post.slug}`} className="block relative shrink-0">
        <div
          className={`${featured ? 'h-48 md:h-full md:w-72' : 'h-36'} flex items-center justify-center`}
          style={{ background: `linear-gradient(135deg, ${post.accent || '#f59e0b'}33, rgba(255,255,255,0.02))` }}
        >
          <span className="text-5xl" role="img" aria-label="article">📰</span>
        </div>
      </a>
      <div className="p-6 flex flex-col flex-1">
        <div className="flex flex-wrap items-center gap-2 text-[10px] font-black uppercase tracking-wider">
          <span className="px-2.5 py-1 rounded-full bg-amber-400/10 text-amber-400 border border-amber-400/20">{post.category}</span>
          <span className="text-white/35 inline-flex items-center gap-1"><CalendarDays size={11} />{formatPostDate(post.publishedAt)}</span>
          <span className="text-white/35 inline-flex items-center gap-1"><Clock size={11} />{post.readTime}</span>
        </div>
        <h3 className={`mt-3 font-black leading-snug ${featured ? 'text-2xl sm:text-3xl' : 'text-lg'}`}>
          <a href={`/blog/${post.slug}`} className="hover:text-amber-400 transition-colors">{post.title}</a>
        </h3>
        <p className="text-white/50 text-sm font-medium leading-relaxed mt-2 flex-1">{post.excerpt}</p>
        <a href={`/blog/${post.slug}`} className="mt-4 inline-flex items-center gap-1.5 text-amber-400 text-xs font-black uppercase tracking-wider group-hover:gap-2.5 transition-all">
          Read article <ArrowRight size={14} />
        </a>
      </div>
    </article>
  );
}

export function BlogListPage() {
  const now = useMemo(() => new Date(), []);
  const posts = useMemo(() => getPublishedPosts(now), [now]);
  const upcoming = useMemo(() => getScheduledPosts(now), [now]);
  const [featured, ...rest] = posts;

  const canonical = `${SITE_URL}/blog`;
  const title = 'ManiPOS Blog — Restaurant POS, Payments & Profit Guides for Kenya';
  const description =
    'Practical guides for Kenyan restaurant owners: POS system prices in Kenya, choosing restaurant POS software in Nairobi, inventory management, M-Pesa payments and profit growth.';

  useSeo({
    title,
    description,
    canonical,
    image: `${SITE_URL}/manipos_african_hero.png`,
    type: 'website',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Blog',
      name: 'ManiPOS Blog',
      url: canonical,
      description,
      publisher: { '@type': 'Organization', name: 'ManiPOS', url: SITE_URL },
      blogPost: posts.map((p) => ({
        '@type': 'BlogPosting',
        headline: p.title,
        description: p.description,
        datePublished: p.publishedAt,
        url: `${SITE_URL}/blog/${p.slug}`,
        author: { '@type': 'Organization', name: BLOG_AUTHOR },
      })),
    },
  });

  return (
    <BlogChrome>
      <main className="max-w-6xl mx-auto px-5 sm:px-6 pt-14 pb-8">
        <section className="space-y-4 max-w-3xl">
          <div className="inline-flex items-center gap-2 bg-amber-400/10 border border-amber-400/20 text-amber-400 text-[11px] font-black px-4 py-1.5 rounded-full uppercase tracking-wider">
            <BookOpen size={13} /> ManiPOS Blog
          </div>
          <h1 className="text-4xl sm:text-5xl font-black leading-tight tracking-tight">
            Restaurant POS insights for <span className="text-amber-400">Kenya &amp; East Africa</span>
          </h1>
          <p className="text-white/55 text-base sm:text-lg font-medium leading-relaxed">
            Clear, practical guides on POS system pricing, restaurant software, M-Pesa payments, inventory and profit — written for café, restaurant and cloud-kitchen owners in Nairobi, Mombasa, Kisumu and across the region.
          </p>
        </section>

        {featured ? (
          <section className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-5">
            <PostCard post={featured} featured />
            {rest.map((post) => (
              <PostCard key={post.slug} post={post} />
            ))}
          </section>
        ) : (
          <p className="mt-10 text-white/50 text-sm">New articles are on the way — check back soon.</p>
        )}

        {upcoming.length > 0 && (
          <section className="mt-14 rounded-3xl border border-white/[0.07] bg-white/[0.02] p-6 sm:p-7">
            <h2 className="text-lg font-black flex items-center gap-2">
              <Sparkles size={16} className="text-amber-400" /> Coming next week
            </h2>
            <p className="text-white/40 text-xs font-semibold mt-1">Scheduled articles — publishing automatically on their dates.</p>
            <ul className="mt-4 space-y-2.5">
              {upcoming.map((post) => (
                <li key={post.slug} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-bold text-white/75">{post.title}</span>
                  <span className="text-[11px] font-bold text-white/35 uppercase tracking-wider">{formatPostDate(post.publishedAt)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-14 rounded-3xl bg-gradient-to-br from-amber-400 to-amber-500 text-black p-7 sm:p-9 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div>
            <h2 className="text-2xl font-black leading-tight">See how ManiPOS works for your restaurant</h2>
            <p className="text-black/65 text-sm font-semibold mt-1.5 max-w-xl">POS, kitchen display, microsite ordering, M-Pesa &amp; Paystack payments, inventory, HR and guest feedback — one cloud platform.</p>
          </div>
          <a href="/#signup" className="shrink-0 inline-flex items-center justify-center gap-2 bg-black hover:bg-zinc-900 text-white font-black text-sm px-6 py-3.5 rounded-xl transition-colors">
            Start 14-day trial <ArrowRight size={15} />
          </a>
        </section>
      </main>
    </BlogChrome>
  );
}

function renderBlock(block, index) {
  if (!block) return null;
  const key = `b-${index}`;
  switch (block.type) {
    case 'h2':
      return (
        <h2 key={key} id={slugifyHeading(block.text)} className="text-2xl sm:text-3xl font-black leading-tight pt-6 scroll-mt-24">
          {block.text}
        </h2>
      );
    case 'h3':
      return (
        <h3 key={key} id={slugifyHeading(block.text)} className="text-xl font-black leading-snug pt-3 scroll-mt-24">
          {block.link ? <a href={block.link} className="hover:text-amber-400 underline decoration-amber-400/40 underline-offset-4">{block.text}</a> : block.text}
        </h3>
      );
    case 'ul':
      return (
        <ul key={key} className="space-y-2.5">
          {(block.items || []).map((item, i) => (
            <li key={i} className="flex items-start gap-2.5 text-white/70 text-[15px] leading-relaxed font-medium">
              <CheckCircle2 size={17} className="text-emerald-400 shrink-0 mt-0.5" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      );
    case 'ol':
      return (
        <ol key={key} className="space-y-3">
          {(block.items || []).map((item, i) => (
            <li key={i} className="flex items-start gap-3 text-white/70 text-[15px] leading-relaxed font-medium">
              <span className="w-6 h-6 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-400 text-xs font-black flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
              <span>{item}</span>
            </li>
          ))}
        </ol>
      );
    case 'quote':
      return (
        <blockquote key={key} className="border-l-2 border-amber-400 pl-4 py-1 text-white/80 text-lg font-bold leading-relaxed">
          “{block.text}”
        </blockquote>
      );
    case 'callout':
      return (
        <div key={key} className="rounded-2xl border border-amber-400/25 bg-amber-400/[0.07] p-5">
          {block.title && <p className="text-amber-400 text-xs font-black uppercase tracking-wider mb-1.5">{block.title}</p>}
          <p className="text-white/75 text-sm sm:text-[15px] font-medium leading-relaxed">{block.text}</p>
        </div>
      );
    case 'cta':
      return (
        <div key={key} className="rounded-3xl bg-gradient-to-br from-amber-400 to-amber-500 text-black p-6 sm:p-8 not-prose">
          <h3 className="text-2xl font-black leading-tight">{block.title}</h3>
          {block.text && <p className="text-black/70 text-sm font-semibold mt-2 leading-relaxed">{block.text}</p>}
          <div className="flex flex-wrap gap-3 mt-5">
            {block.primaryLabel && (
              <a href={block.primaryHref || '/#signup'} className="inline-flex items-center gap-2 bg-black hover:bg-zinc-900 text-white font-black text-xs px-5 py-3 rounded-xl transition-colors">
                {block.primaryLabel} <ArrowRight size={14} />
              </a>
            )}
            {block.secondaryLabel && (
              <a href={block.secondaryHref || '/#pricing'} className="inline-flex items-center gap-2 bg-black/10 hover:bg-black/20 text-black font-black text-xs px-5 py-3 rounded-xl border border-black/15 transition-colors">
                {block.secondaryLabel}
              </a>
            )}
          </div>
        </div>
      );
    case 'p':
    default:
      return <p key={key} className="text-white/70 text-[15px] sm:text-base leading-relaxed font-medium">{block.text}</p>;
  }
}

export function BlogPostPage({ slug = '' }) {
  const now = useMemo(() => new Date(), []);
  const anyPost = useMemo(() => getAnyPostBySlug(slug), [slug]);
  const post = useMemo(() => getPostBySlug(slug, now), [slug, now]);
  const publishedPosts = useMemo(() => getPublishedPosts(now), [now]);
  const related = publishedPosts.filter((p) => p.slug !== slug).slice(0, 2);
  const canonical = `${SITE_URL}/blog/${slug}`;
  const scheduled = Boolean(anyPost && !post);

  useSeo({
    title: post ? post.metaTitle || post.title : 'Article coming soon | ManiPOS Blog',
    description: post ? post.description : 'This ManiPOS article is coming soon.',
    canonical,
    image: `${SITE_URL}/manipos_african_hero.png`,
    type: 'article',
    jsonLd: post
      ? {
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: post.title,
          description: post.description,
          datePublished: post.publishedAt,
          dateModified: post.publishedAt,
          author: { '@type': 'Organization', name: BLOG_AUTHOR, url: SITE_URL },
          publisher: { '@type': 'Organization', name: 'ManiPOS', url: SITE_URL, logo: { '@type': 'ImageObject', url: `${SITE_URL}/favicon.png` } },
          mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
          keywords: (post.keywords || []).join(', '),
          articleSection: post.category,
          inLanguage: 'en-KE',
        }
      : null,
  });

  if (!post) {
    return (
      <BlogChrome>
        <main className="max-w-2xl mx-auto px-5 sm:px-6 py-24 text-center space-y-4">
          <BookOpen size={40} className="mx-auto text-amber-400" />
          <h1 className="text-3xl font-black">{scheduled ? 'This article publishes soon' : 'Article not found'}</h1>
          <p className="text-white/50 text-sm font-medium">
            {scheduled ? 'It is scheduled for next week. In the meantime, browse the latest ManiPOS guides for Kenyan restaurants.' : 'The article you are looking for may have moved.'}
          </p>
          <a href="/blog" className="inline-flex items-center gap-2 bg-amber-400 text-black font-black text-xs px-5 py-3 rounded-xl">
            <ArrowLeft size={14} /> Back to the blog
          </a>
        </main>
      </BlogChrome>
    );
  }

  const toc = (post.blocks || []).filter((b) => b.type === 'h2');
  const titleParts = [];
  if (anyPost) titleParts.push(post.title);

  return (
    <BlogChrome>
      <main className="max-w-6xl mx-auto px-5 sm:px-6 pt-10 pb-8">
        <a href="/blog" className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-white/45 hover:text-amber-400 transition-colors">
          <ArrowLeft size={13} /> All articles
        </a>

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_260px] gap-10">
          <article className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-black uppercase tracking-wider">
              <span className="px-2.5 py-1 rounded-full bg-amber-400/10 text-amber-400 border border-amber-400/20">{post.category}</span>
              <span className="text-white/40 inline-flex items-center gap-1"><CalendarDays size={11} />{formatPostDate(post.publishedAt)}</span>
              <span className="text-white/40 inline-flex items-center gap-1"><Clock size={11} />{post.readTime}</span>
              <span className="text-white/40">By {BLOG_AUTHOR}</span>
            </div>

            <h1 className="mt-4 text-3xl sm:text-4xl lg:text-[2.65rem] font-black leading-[1.12] tracking-tight">{post.title}</h1>
            <p className="mt-4 text-white/60 text-lg font-medium leading-relaxed">{post.excerpt}</p>

            <div className="mt-7 space-y-5">
              {(post.blocks || []).map(renderBlock)}
            </div>

            <div className="mt-10 pt-6 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-bold text-white/40">Found this helpful? Share it with another restaurant owner.</p>
              <div className="flex items-center gap-2">
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(`${post.title} ${canonical}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-black hover:bg-emerald-500/25 transition-colors"
                >
                  <MessageCircle size={13} /> WhatsApp
                </a>
                <a
                  href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(post.title)}&url=${encodeURIComponent(canonical)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-white/70 text-xs font-black hover:bg-white/10 transition-colors"
                >
                  <Share2 size={13} /> Share
                </a>
              </div>
            </div>
          </article>

          <aside className="space-y-5 lg:sticky lg:top-24 lg:self-start">
            {toc.length > 0 && (
              <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
                <p className="text-[10px] font-black uppercase tracking-widest text-white/40 mb-3">In this article</p>
                <ul className="space-y-2">
                  {toc.map((h, i) => (
                    <li key={i}>
                      <a href={`#${slugifyHeading(h.text)}`} className="text-xs font-bold text-white/65 hover:text-amber-400 leading-snug block">
                        {h.text}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-2xl border border-amber-400/25 bg-amber-400/[0.07] p-5 space-y-3">
              <p className="text-sm font-black text-white leading-snug">Try ManiPOS free for 14 days</p>
              <p className="text-xs text-white/55 font-medium leading-relaxed">Restaurant POS, KDS, microsite ordering, M-Pesa, inventory and reports — built for Kenyan restaurants.</p>
              <a href="/#signup" className="inline-flex items-center gap-1.5 bg-amber-400 hover:bg-amber-300 text-black font-black text-xs px-4 py-2.5 rounded-xl transition-colors">
                Start free trial <ArrowRight size={13} />
              </a>
            </div>
          </aside>
        </div>

        {related.length > 0 && (
          <section className="mt-16 pt-10 border-t border-white/[0.07]">
            <h2 className="text-2xl font-black mb-5">More guides for Kenyan restaurants</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {related.map((p) => (
                <PostCard key={p.slug} post={p} />
              ))}
            </div>
          </section>
        )}
      </main>
    </BlogChrome>
  );
}
