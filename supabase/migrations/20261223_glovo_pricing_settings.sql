-- ============================================================================
-- ManiPOS · Glovo-powered delivery pricing settings (23 Dec 2026)
-- Customer delivery fee = Glovo fee + VAT% on the Glovo fee + ManiPOS markup.
-- ============================================================================

alter table public.restaurant_settings
  add column if not exists use_glovo_pricing boolean not null default false,
  add column if not exists glovo_markup_kes numeric(10,2) not null default 50,
  add column if not exists glovo_vat_percent numeric(5,2) not null default 16;
