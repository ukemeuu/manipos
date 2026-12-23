-- ============================================================================
-- Fix staff profile RPCs so Auth-logged staff (actor id = auth uid) resolve
-- their staff_access row, and hire_date/auth_uid are returned for ID cards.
-- (23 Dec 2026)
-- ============================================================================

create or replace function public.staff_self_profile_get(p_actor_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
    v_staff public.staff_access%rowtype;
begin
    select * into v_staff from public.staff_access
    where id = p_actor_id or auth_uid = p_actor_id or source_poj_user_id = p_actor_id::text
    limit 1;
    if not found then
        return '{}'::jsonb;
    end if;
    return jsonb_build_object(
        'id', v_staff.id,
        'name', v_staff.name,
        'email', v_staff.email,
        'role', v_staff.role,
        'title', v_staff.title,
        'gender', v_staff.gender,
        'phone', v_staff.phone,
        'job_title', v_staff.job_title,
        'staff_code', v_staff.staff_code,
        'avatar_url', v_staff.avatar_url,
        'auth_uid', v_staff.auth_uid,
        'hire_date', v_staff.hire_date,
        'created_at', v_staff.created_at,
        'source_poj_user_id', v_staff.source_poj_user_id,
        'emergency_contact_name', v_staff.emergency_contact_name,
        'emergency_contact_phone', v_staff.emergency_contact_phone,
        'annual_leave_limit', coalesce(v_staff.annual_leave_limit, 21),
        'sick_leave_limit', coalesce(v_staff.sick_leave_limit, 15),
        'bank_name', v_staff.bank_name,
        'bank_account_number', v_staff.bank_account_number,
        'next_of_kin_name', v_staff.next_of_kin_name,
        'next_of_kin_phone', v_staff.next_of_kin_phone,
        'next_of_kin_address', v_staff.next_of_kin_address,
        'compliance_docs', coalesce(v_staff.compliance_docs, '{}'::jsonb)
    );
end;
$$;

create or replace function public.staff_list(p_actor_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
    v_actor public.staff_access%rowtype;
    v_jwt_tenant text;
begin
    select * into v_actor
    from public.staff_access
    where id = p_actor_id or source_poj_user_id = p_actor_id::text or auth_uid = p_actor_id
    limit 1;

    if not found or not public.has_permission(v_actor.id, 'manage_staff') then
        raise exception 'Not authorised to manage staff';
    end if;

    if auth.uid() is not null then
        if v_actor.auth_uid is not null and v_actor.auth_uid <> auth.uid() then
            raise exception 'Actor mismatch with authenticated session';
        end if;
        v_jwt_tenant := auth.jwt() -> 'app_metadata' ->> 'tenant_id';
        if v_jwt_tenant is not null and v_jwt_tenant::uuid <> v_actor.restaurant_id then
            raise exception 'Cross-tenant staff access denied';
        end if;
    end if;

    return coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', s.id,
            'name', s.name,
            'email', s.email,
            'role', s.role,
            'active', s.active,
            'pin_set', (s.pin_hash is not null or s.pin_code is not null),
            'permissions', public.effective_permissions(s.id),
            'title', s.title,
            'gender', s.gender,
            'phone', s.phone,
            'job_title', s.job_title,
            'staff_code', s.staff_code,
            'avatar_url', s.avatar_url,
            'auth_uid', s.auth_uid,
            'hire_date', s.hire_date,
            'emergency_contact_name', s.emergency_contact_name,
            'emergency_contact_phone', s.emergency_contact_phone,
            'annual_leave_limit', coalesce(s.annual_leave_limit, 21),
            'sick_leave_limit', coalesce(s.sick_leave_limit, 15),
            'bank_name', s.bank_name,
            'bank_account_number', s.bank_account_number,
            'next_of_kin_name', s.next_of_kin_name,
            'next_of_kin_phone', s.next_of_kin_phone,
            'next_of_kin_address', s.next_of_kin_address,
            'compliance_docs', coalesce(s.compliance_docs, '{}'::jsonb),
            'today_yesterday_only', coalesce(s.today_yesterday_only, false),
            'can_view_revenue_breakdown', coalesce(s.can_view_revenue_breakdown, true),
            'source_poj_id', s.source_poj_id,
            'source_poj_user_id', s.source_poj_user_id,
            'created_at', s.created_at,
            'updated_at', s.updated_at
        ) order by s.name)
        from public.staff_access s
        where s.restaurant_id = v_actor.restaurant_id
    ), '[]'::jsonb);
end;
$$;

grant execute on function public.staff_self_profile_get(uuid) to anon, authenticated;
grant execute on function public.staff_list(uuid) to anon, authenticated;
