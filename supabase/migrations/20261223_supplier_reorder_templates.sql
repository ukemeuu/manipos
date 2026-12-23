-- ============================================================================
-- ManiPOS · Supplier recurring reorder templates: save a supplier's usual
-- restock lines once, then one-click "Reorder" autogenerates a Purchase Order
-- (shared with the supplier via email/WhatsApp). (23 Dec 2026)
-- ============================================================================

create table if not exists public.supplier_reorder_templates (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  supplier_name text not null,
  lines jsonb not null default '[]'::jsonb,
  notes text,
  is_active boolean not null default true,
  created_by text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists supplier_reorder_templates_supplier_key
  on public.supplier_reorder_templates (restaurant_id, lower(supplier_name));

create index if not exists supplier_reorder_templates_tenant_idx
  on public.supplier_reorder_templates (restaurant_id, is_active);

alter table public.supplier_reorder_templates enable row level security;

drop policy if exists "tenant read supplier reorder templates" on public.supplier_reorder_templates;
create policy "tenant read supplier reorder templates"
  on public.supplier_reorder_templates for select to anon, authenticated
  using (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant insert supplier reorder templates" on public.supplier_reorder_templates;
create policy "tenant insert supplier reorder templates"
  on public.supplier_reorder_templates for insert to anon, authenticated
  with check (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant update supplier reorder templates" on public.supplier_reorder_templates;
create policy "tenant update supplier reorder templates"
  on public.supplier_reorder_templates for update to anon, authenticated
  using (restaurant_id = public.current_tenant_id())
  with check (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant delete supplier reorder templates" on public.supplier_reorder_templates;
create policy "tenant delete supplier reorder templates"
  on public.supplier_reorder_templates for delete to anon, authenticated
  using (restaurant_id = public.current_tenant_id());
