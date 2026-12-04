-- ============================================================================
-- ManiPOS · Purchase Order Input VAT / Tax Tracking (04 Dec 2026)
-- ============================================================================

alter table public.purchase_orders
  add column if not exists is_taxable boolean not null default false,
  add column if not exists tax_rate numeric(5,2) not null default 16,
  add column if not exists tax_amount numeric(12,2) not null default 0;
