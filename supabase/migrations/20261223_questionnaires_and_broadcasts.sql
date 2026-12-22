-- ============================================================================
-- ManiPOS · Questionnaire forms (Typeform-style) for guests & staff,
-- responses dashboard data, and broadcast log (23 Dec 2026)
-- ============================================================================

create table if not exists public.questionnaire_forms (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  slug text not null,
  title text not null,
  description text,
  audience text not null default 'both' check (audience in ('guests', 'staff', 'both')),
  questions jsonb not null default '[]'::jsonb,
  accent_color text,
  is_active boolean not null default true,
  created_by text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists questionnaire_forms_slug_key
  on public.questionnaire_forms (restaurant_id, lower(slug));

create table if not exists public.questionnaire_responses (
  id uuid primary key default gen_random_uuid(),
  form_id uuid not null references public.questionnaire_forms(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  respondent_name text,
  respondent_email text,
  respondent_phone text,
  source text not null default 'link',
  answers jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists questionnaire_responses_form_idx
  on public.questionnaire_responses (form_id, created_at desc);

create table if not exists public.questionnaire_broadcasts (
  id uuid primary key default gen_random_uuid(),
  form_id uuid not null references public.questionnaire_forms(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp', 'link')),
  recipient_count integer not null default 0,
  sent_by text,
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.questionnaire_forms enable row level security;
alter table public.questionnaire_responses enable row level security;
alter table public.questionnaire_broadcasts enable row level security;

-- Forms: tenants manage their own; the public form page (anon) may read
-- ACTIVE forms by slug so guests/staff can open the link.
drop policy if exists "tenant read questionnaire forms" on public.questionnaire_forms;
create policy "tenant read questionnaire forms"
  on public.questionnaire_forms for select to anon, authenticated
  using (restaurant_id = public.current_tenant_id() or is_active = true);

drop policy if exists "tenant insert questionnaire forms" on public.questionnaire_forms;
create policy "tenant insert questionnaire forms"
  on public.questionnaire_forms for insert to anon, authenticated
  with check (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant update questionnaire forms" on public.questionnaire_forms;
create policy "tenant update questionnaire forms"
  on public.questionnaire_forms for update to anon, authenticated
  using (restaurant_id = public.current_tenant_id())
  with check (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant delete questionnaire forms" on public.questionnaire_forms;
create policy "tenant delete questionnaire forms"
  on public.questionnaire_forms for delete to anon, authenticated
  using (restaurant_id = public.current_tenant_id());

-- Responses: anyone may submit to an active form; only the tenant reads them.
drop policy if exists "tenant read questionnaire responses" on public.questionnaire_responses;
create policy "tenant read questionnaire responses"
  on public.questionnaire_responses for select to anon, authenticated
  using (restaurant_id = public.current_tenant_id());

drop policy if exists "public insert questionnaire responses" on public.questionnaire_responses;
create policy "public insert questionnaire responses"
  on public.questionnaire_responses for insert to anon, authenticated
  with check (
    exists (
      select 1 from public.questionnaire_forms f
      where f.id = public.questionnaire_responses.form_id
        and f.restaurant_id = public.questionnaire_responses.restaurant_id
        and f.is_active = true
    )
  );

drop policy if exists "tenant read questionnaire broadcasts" on public.questionnaire_broadcasts;
create policy "tenant read questionnaire broadcasts"
  on public.questionnaire_broadcasts for select to anon, authenticated
  using (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant insert questionnaire broadcasts" on public.questionnaire_broadcasts;
create policy "tenant insert questionnaire broadcasts"
  on public.questionnaire_broadcasts for insert to anon, authenticated
  with check (restaurant_id = public.current_tenant_id());
