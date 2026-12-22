-- ============================================================================
-- ManiPOS · Stock operation rights (usage tracker / restock) + operation log
-- Admins grant per staff account via dropdown: closing stock / usage /
-- restock / all. (23 Dec 2026)
-- ============================================================================

alter table public.staff_access
  add column if not exists can_usage_tracker boolean not null default false,
  add column if not exists can_restock boolean not null default false;

create table if not exists public.stock_operation_logs (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  operation_type text not null check (operation_type in ('usage', 'restock')),
  business_date date not null default current_date,
  submitted_by uuid,
  submitted_by_name text,
  lines jsonb not null default '[]'::jsonb,
  total_value numeric(14,2) not null default 0,
  notes text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists stock_operation_logs_tenant_date_idx
  on public.stock_operation_logs (restaurant_id, business_date desc);

alter table public.stock_operation_logs enable row level security;

drop policy if exists "tenant read stock operation logs" on public.stock_operation_logs;
create policy "tenant read stock operation logs"
  on public.stock_operation_logs for select to anon, authenticated
  using (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant insert stock operation logs" on public.stock_operation_logs;
create policy "tenant insert stock operation logs"
  on public.stock_operation_logs for insert to anon, authenticated
  with check (restaurant_id = public.current_tenant_id());
