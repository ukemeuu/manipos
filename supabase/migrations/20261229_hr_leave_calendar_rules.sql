-- ============================================================================
-- Per-tenant leave calendar rules:
--   1) sick leave requires a doctor's sick note upload
--   2) annual leave blocks dates already booked/requested by another staff member
--   3) annual leave must be applied a minimum number of days in advance
-- Rules are configurable per tenant and enforced in the database on new
-- leave requests. Pot of Jollof is enabled for all three rules.
-- ============================================================================

alter table public.hr_policies
  add column if not exists sick_leave_doctor_note_required boolean not null default false,
  add column if not exists block_booked_leave_dates boolean not null default false,
  add column if not exists annual_leave_min_notice_days integer not null default 0;

-- Ensure every existing tenant has a policy row.
insert into public.hr_policies (restaurant_id)
select id from public.restaurants
on conflict (restaurant_id) do nothing;

-- Tick all three leave calendar rules for Pot of Jollof Kitchen.
update public.hr_policies
set sick_leave_doctor_note_required = true,
    block_booked_leave_dates = true,
    annual_leave_min_notice_days = 14,
    require_doctor_note = true,
    sick_note_threshold_days = 0,
    updated_at = now(),
    updated_by = 'ManiPOS calendar rules'
where restaurant_id = (
  select id from public.restaurants
  where lower(slug) = 'potofjollof'
  limit 1
);

create or replace function public.enforce_leave_calendar_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_policy public.hr_policies%rowtype;
  v_today date;
  v_note_required boolean;
  v_conflict public.leave_requests%rowtype;
begin
  select * into v_policy
  from public.hr_policies
  where restaurant_id = new.restaurant_id
  limit 1;

  if not found then
    return new;
  end if;

  -- Rule 1: Sick leave doctor's note upload (mandatory when enabled).
  if lower(coalesce(new.leave_type, '')) like '%sick%' then
    v_note_required :=
      coalesce(v_policy.sick_leave_doctor_note_required, false)
      or (
        coalesce(v_policy.require_doctor_note, false)
        and coalesce(new.days_count, 0) > coalesce(v_policy.sick_note_threshold_days, 0)
      );
    if v_note_required and coalesce(nullif(trim(new.pdf_url), ''), '') = '' then
      raise exception 'A doctor''s sick note upload is required for sick leave.' using errcode = '23514';
    end if;
  end if;

  if lower(coalesce(new.leave_type, '')) like '%annual%' then
    v_today := (now() at time zone 'Africa/Nairobi')::date;

    -- Rule 2: Minimum advance notice for annual leave.
    if coalesce(v_policy.annual_leave_min_notice_days, 0) > 0 then
      if new.start_date < (v_today + coalesce(v_policy.annual_leave_min_notice_days, 0)) then
        raise exception 'Annual leave must be applied at least % day(s) in advance.',
          v_policy.annual_leave_min_notice_days using errcode = '23514';
      end if;
    end if;

    -- Rule 3: Block dates already booked or requested by another staff member.
    if coalesce(v_policy.block_booked_leave_dates, false) then
      select l.* into v_conflict
      from public.leave_requests l
      where l.restaurant_id = new.restaurant_id
        and l.id is distinct from new.id
        and lower(coalesce(l.status, 'pending')) in ('pending', 'approved')
        and l.start_date <= new.end_date
        and l.end_date >= new.start_date
        and not (
          (new.staff_id is not null and l.staff_id = new.staff_id)
          or (new.staff_email is not null and lower(coalesce(l.staff_email, '')) = lower(new.staff_email))
          or (new.staff_id is null and new.staff_email is null and lower(coalesce(l.staff_name, '')) = lower(coalesce(new.staff_name, '')))
        )
      order by l.created_at asc
      limit 1;

      if found then
        raise exception 'Those dates are already booked by another staff member (% to %). Please choose different dates.',
          v_conflict.start_date, v_conflict.end_date using errcode = '23514';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_leave_calendar_rules on public.leave_requests;
create trigger trg_enforce_leave_calendar_rules
  before insert on public.leave_requests
  for each row
  execute function public.enforce_leave_calendar_rules();

grant execute on function public.enforce_leave_calendar_rules() to service_role;
