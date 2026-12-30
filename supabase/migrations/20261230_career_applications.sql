-- ============================================================================
-- ManiPOS careers page — commission-based sales team applications
-- Public visitors can submit an application; only authenticated staff can read.
-- ============================================================================

create table if not exists public.career_applications (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  phone text,
  city text,
  role text not null,
  experience text,
  linkedin_url text,
  cover_note text,
  status text not null default 'new' check (status in ('new', 'reviewing', 'interview', 'hired', 'rejected')),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists career_applications_created_idx
  on public.career_applications (created_at desc);

alter table public.career_applications enable row level security;

drop policy if exists "career_applications_public_insert" on public.career_applications;
create policy "career_applications_public_insert"
  on public.career_applications
  for insert
  to anon, authenticated
  with check (true);

drop policy if exists "career_applications_authenticated_read" on public.career_applications;
create policy "career_applications_authenticated_read"
  on public.career_applications
  for select
  to authenticated
  using (true);

grant insert on public.career_applications to anon, authenticated;
grant select on public.career_applications to authenticated;
grant all on public.career_applications to service_role;
