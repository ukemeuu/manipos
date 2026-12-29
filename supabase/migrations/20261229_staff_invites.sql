-- Staff self-registration invite links (admin emails a 24-hour sign-up link).
-- Raw tokens are never stored: only SHA-256 hashes are kept here.

create table if not exists public.staff_invites (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  token_hash text not null unique,
  name text not null,
  email text not null,
  role text not null default 'staff',
  job_title text,
  phone text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists staff_invites_restaurant_email_idx
  on public.staff_invites (restaurant_id, lower(email));

create index if not exists staff_invites_expires_idx
  on public.staff_invites (expires_at);

alter table public.staff_invites enable row level security;

-- Only the service role (edge functions) may read or write invitations.
grant select, insert, update, delete on public.staff_invites to service_role;
