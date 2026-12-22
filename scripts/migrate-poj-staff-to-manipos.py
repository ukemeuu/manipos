#!/usr/bin/env python3
"""One-time migration: pojmanagement.com (POJ Supabase) staff -> ManiPOS.

- Imports POJ Auth users into ManiPOS Auth preserving password hashes, so the
  SAME email + password keeps working on manipos.com (tenant slug potofjollof).
- Syncs POJ profiles into ManiPOS staff_access (role, job title, phone,
  annual/sick leave limits, emergency contacts, auth_uid link, source ids).
- Imports any leave requests / salary advances missing in ManiPOS.
- After this runs, pojmanagement.com / the POJ Supabase project are no longer
  needed for sign-in.

Usage:
    SUPABASE_ACCESS_TOKEN=... python3 scripts/migrate-poj-staff-to-manipos.py [--only email@example.com]

Password hashes are fetched and forwarded in memory only; they are never printed.
"""

import argparse
import json
import os
import ssl
import sys
import urllib.error
import urllib.request
import urllib.parse

try:
    import certifi

    SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    _bundle = next(
        (
            path
            for path in (
                os.environ.get("SSL_CERT_FILE"),
                "/etc/ssl/cert.pem",
                "/etc/ssl/certs/ca-certificates.crt",
                "/opt/homebrew/etc/ca-certificates/cert.pem",
                "/usr/local/etc/openssl/cert.pem",
            )
            if path and os.path.exists(path)
        ),
        None,
    )
    SSL_CONTEXT = ssl.create_default_context(cafile=_bundle) if _bundle else ssl.create_default_context()

TOKEN = os.environ.get("SUPABASE_ACCESS_TOKEN", "")
API = "https://api.supabase.com/v1"
POJ_REF = "bfrvzwmckuiafkgwemdt"
MANI_REF = os.environ.get("SUPABASE_PROJECT_REF", "ptaqejtyhdbhmhrhuxcj")
MANI_URL = f"https://{MANI_REF}.supabase.co"
TARGET_SLUG = "potofjollof"


def mgmt(method, path, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        f"{API}{path}",
        data=data,
        method=method,
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=120, context=SSL_CONTEXT) as res:
            body = res.read().decode()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode()


def query(ref, sql):
    status, body = mgmt("POST", f"/projects/{ref}/database/query", {"query": sql})
    if status not in (200, 201) or isinstance(body, str):
        raise RuntimeError(f"SQL failed ({status}): {str(body)[:300]}")
    return body


def sql_str(v):
    if v is None:
        return "NULL"
    return "'" + str(v).replace("'", "''") + "'"


def normalize_role(role, job_title):
    r = str(role or "").lower().strip()
    jt = str(job_title or "").lower()
    if r in ("admin", "superadmin", "owner"):
        return "admin"
    if r == "manager":
        return "manager"
    if r == "accountant" or "accountant" in jt:
        return "accountant"
    if r == "chef" or "chef" in jt:
        return "chef"
    if r in ("receiver", "stock_controller", "store_clerk", "expense_clerk", "cashier", "waiter", "kds"):
        return r
    return "staff"


def auth_request(method, path, service_key, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        f"{MANI_URL}/auth/v1{path}",
        data=data,
        method=method,
        headers={
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60, context=SSL_CONTEXT) as res:
            body = res.read().decode()
            return res.status, (json.loads(body) if body else {})
    except urllib.error.HTTPError as err:
        raw = err.read().decode()
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = {"message": raw[:200]}
        return err.code, parsed


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", default="", help="Migrate a single email (pilot run)")
    args = parser.parse_args()
    if not TOKEN:
        sys.exit("SUPABASE_ACCESS_TOKEN is not set")

    status, keys = mgmt("GET", f"/projects/{MANI_REF}/api-keys")
    if status != 200 or isinstance(keys, str):
        sys.exit(f"Could not load ManiPOS API keys: {status}")
    service_key = next(
        (k.get("api_key") or k.get("key") for k in keys if str(k.get("name", "")).lower().startswith("service_role")),
        None,
    )
    if not service_key:
        sys.exit("service_role key not found in API keys response")

    mani_url = MANI_URL
    restaurant_rows = query(MANI_REF, f"select id, name, slug from public.restaurants where slug = {sql_str(TARGET_SLUG)} limit 1;")
    if not restaurant_rows:
        sys.exit(f"Target restaurant slug '{TARGET_SLUG}' not found in ManiPOS")
    restaurant = restaurant_rows[0]
    restaurant_id = restaurant["id"]
    print(f"Target tenant: {restaurant['name']} ({restaurant_id})")

    poj_users = query(
        POJ_REF,
        """
        select id::text as id, lower(email) as email, encrypted_password,
               coalesce(raw_user_meta_data, '{}'::jsonb) as meta,
               email_confirmed_at is not null as confirmed,
               deleted_at is not null as deleted,
               (created_at at time zone 'Africa/Nairobi')::date::text as created_date
        from auth.users order by email;
        """,
    )
    poj_profiles = query(
        POJ_REF,
        """
        select id::text as id, full_name, role, annual_leave_limit, sick_leave_limit,
               email, email_address, staff_id, status, title, phone_number,
               emergency_contact_name, emergency_contact_phone, gender, job_title
        from public.profiles;
        """,
    )
    profiles_by_id = {p["id"]: p for p in poj_profiles}
    profiles_by_email = {}
    for p in poj_profiles:
        for e in (p.get("email"), p.get("email_address")):
            if e:
                profiles_by_email[str(e).lower()] = p

    # Existing ManiPOS auth users (by email) and staff_access rows.
    _, auth_list = auth_request("GET", "/admin/users?page=1&per_page=1000", service_key)
    mani_auth_by_email = {
        str(u.get("email", "")).lower(): u for u in (auth_list.get("users") or []) if u.get("email")
    }
    mani_staff = query(
        MANI_REF,
        f"""
        select id::text as id, lower(email) as email_key, source_poj_id, auth_uid::text as auth_uid
        from public.staff_access where restaurant_id = {sql_str(restaurant_id)};
        """,
    )
    staff_by_email = {r["email_key"]: r for r in mani_staff if r.get("email_key")}
    staff_by_poj = {r["source_poj_id"]: r for r in mani_staff if r.get("source_poj_id")}

    only = args.only.lower().strip()
    summary = {"auth_created": 0, "auth_updated": 0, "auth_skipped_no_password": 0, "staff_updated": 0, "staff_inserted": 0, "failures": []}

    for user in poj_users:
        email = str(user.get("email") or "").lower().strip()
        if not email or (only and email != only):
            continue
        profile = profiles_by_id.get(user["id"]) or profiles_by_email.get(email) or {}
        meta = user.get("meta") or {}
        full_name = profile.get("full_name") or meta.get("full_name") or meta.get("name") or email.split("@")[0]
        role = normalize_role(profile.get("role") or meta.get("role"), profile.get("job_title"))
        status_val = str(profile.get("status") or "").lower()
        is_active = status_val not in ("inactive", "suspended", "deleted", "disabled") and not user.get("deleted")

        mani_uid = None
        existing_auth = mani_auth_by_email.get(email)
        password_hash = user.get("encrypted_password") or ""
        if not password_hash:
            summary["auth_skipped_no_password"] += 1
            print(f"  {email}: no password hash in POJ — skipping Auth import (staff row sync only)")
        else:
            payload = {
                "email": email,
                "password_hash": password_hash,
                "email_confirm": True,
                "user_metadata": {
                    "full_name": full_name,
                    "name": full_name,
                    "poj_user_id": user["id"],
                },
                "app_metadata": {
                    "provider": "email",
                    "providers": ["email"],
                    "tenant_id": restaurant_id,
                    "tenant_name": restaurant["name"],
                    "tenant_slug": restaurant["slug"],
                    "role": role,
                },
                # Fired/left staff (inactive in POJ) stay inactive in ManiPOS:
                # ban their Auth user so password sign-in is refused outright.
                "ban_duration": "none" if is_active else "876000h",
            }
            if existing_auth and existing_auth["id"] != user["id"]:
                # GoTrue silently ignores password_hash on UPDATE for existing
                # users, so the imported POJ password would not take effect.
                # Recreate the ManiPOS user with the POJ UUID + password hash.
                auth_request("DELETE", f"/admin/users/{existing_auth['id']}", service_key)
                existing_auth = None
            if existing_auth:
                code, resp = auth_request("PUT", f"/admin/users/{existing_auth['id']}", service_key, payload)
                if code in (200, 201):
                    mani_uid = existing_auth["id"]
                    summary["auth_updated"] += 1
                else:
                    summary["failures"].append(f"{email}: auth update failed {code} {str(resp)[:160]}")
                    continue
            else:
                code, resp = auth_request("POST", "/admin/users", service_key, {**payload, "id": user["id"]})
                if code not in (200, 201):
                    # Retry without forcing the POJ UUID (e.g. UUID owned by another email).
                    code, resp = auth_request("POST", "/admin/users", service_key, payload)
                if code in (200, 201):
                    mani_uid = resp.get("id") or (resp.get("user") or {}).get("id")
                    summary["auth_created"] += 1
                else:
                    summary["failures"].append(f"{email}: auth create failed {code} {str(resp)[:160]}")
                    continue

        # staff_access sync
        staff_email = str(profile.get("email") or profile.get("email_address") or email).lower()
        existing_staff = staff_by_email.get(staff_email) or staff_by_poj.get(str(profile.get("id") or user["id"]))
        annual = profile.get("annual_leave_limit")
        sick = profile.get("sick_leave_limit")
        common_sets = [
            f"name = {sql_str(full_name)}",
            f"email = {sql_str(staff_email)}",
            f"role = {sql_str(role)}",
            f"active = {'true' if is_active else 'false'}",
            f"auth_uid = {sql_str(mani_uid) if mani_uid else 'auth_uid'}",
            f"job_title = coalesce({sql_str(profile.get('job_title'))}, job_title)",
            f"phone = coalesce({sql_str(profile.get('phone_number'))}, phone)",
            f"staff_code = coalesce({sql_str(profile.get('staff_id'))}, staff_code)",
            f"title = coalesce({sql_str(profile.get('title'))}, title)",
            f"gender = coalesce({sql_str(profile.get('gender'))}, gender)",
            f"emergency_contact_name = coalesce({sql_str(profile.get('emergency_contact_name'))}, emergency_contact_name)",
            f"emergency_contact_phone = coalesce({sql_str(profile.get('emergency_contact_phone'))}, emergency_contact_phone)",
            f"annual_leave_limit = coalesce({annual if isinstance(annual, int) else 'NULL'}, annual_leave_limit, 21)",
            f"sick_leave_limit = coalesce({sick if isinstance(sick, int) else 'NULL'}, sick_leave_limit, 15)",
            f"source_poj_id = {sql_str(str(profile.get('id') or user['id']))}",
            f"source_poj_user_id = {sql_str(str(user['id']))}",
            f"hire_date = least(coalesce({sql_str(user.get('created_date'))}::date, hire_date), coalesce(hire_date, {sql_str(user.get('created_date'))}::date))" if user.get("created_date") else "hire_date = hire_date",
        ]
        common_sets = [s for s in common_sets if s != "auth_uid = auth_uid" or mani_uid]
        if existing_staff:
            query(MANI_REF, f"update public.staff_access set {', '.join(common_sets)} where id = {sql_str(existing_staff['id'])};")
            existing_staff["auth_uid"] = mani_uid or existing_staff.get("auth_uid")
            summary["staff_updated"] += 1
        else:
            cols = ["restaurant_id", "name", "email", "role", "active", "auth_uid", "job_title", "phone", "staff_code", "title", "gender",
                    "emergency_contact_name", "emergency_contact_phone", "annual_leave_limit", "sick_leave_limit", "source_poj_id", "source_poj_user_id", "hire_date"]
            vals = [
                sql_str(restaurant_id), sql_str(full_name), sql_str(staff_email), sql_str(role),
                "true" if is_active else "false", sql_str(mani_uid) if mani_uid else "NULL",
                sql_str(profile.get("job_title")), sql_str(profile.get("phone_number")), sql_str(profile.get("staff_id")),
                sql_str(profile.get("title")), sql_str(profile.get("gender")),
                sql_str(profile.get("emergency_contact_name")), sql_str(profile.get("emergency_contact_phone")),
                str(annual) if isinstance(annual, int) else "21", str(sick) if isinstance(sick, int) else "15",
                sql_str(str(profile.get("id") or user["id"])), sql_str(str(user["id"])),
                sql_str(user.get("created_date")) if user.get("created_date") else "NULL",
            ]
            query(MANI_REF, f"insert into public.staff_access ({', '.join(cols)}) values ({', '.join(vals)});")
            summary["staff_inserted"] += 1
        print(f"  {email}: auth={'ok' if mani_uid else 'skipped'} staff={'updated' if existing_staff else 'inserted'}")

    if only:
        print("SUMMARY (pilot):", json.dumps(summary))
        return

    # --- Import missing leave requests -------------------------------------
    def parse_dates(raw):
        if isinstance(raw, list):
            return [str(x) for x in raw]
        if isinstance(raw, str):
            inner = raw.strip()
            if inner.startswith("{") and inner.endswith("}"):
                inner = inner[1:-1]
            if not inner:
                return []
            return [p.strip().strip('"') for p in inner.split(",") if p.strip()]
        return []

    existing_leave_src = {
        r["source_poj_id"]
        for r in query(MANI_REF, "select source_poj_id from public.leave_requests where source_poj_id is not null;")
    }
    poj_leaves = query(
        POJ_REF,
        "select id::text as id, name, email, leave_type, dates, status, user_id::text as user_id from public.leave_requests order by created_at;",
    )
    staff_by_email_fresh = {
        r["email_key"]: r["id"]
        for r in query(MANI_REF, f"select id::text as id, lower(email) as email_key from public.staff_access where restaurant_id = {sql_str(restaurant_id)} and email is not null;")
    }
    leave_inserted = 0
    for lr in poj_leaves:
        if str(lr["id"]) in existing_leave_src:
            continue
        dates = sorted(parse_dates(lr.get("dates")))
        if not dates:
            continue
        email = str(lr.get("email") or "").lower()
        leave_type = "Sick Leave" if "sick" in str(lr.get("leave_type") or "").lower() else "Annual Leave"
        status = str(lr.get("status") or "Pending").strip().capitalize()
        staff_id = staff_by_email_fresh.get(email)
        query(
            MANI_REF,
            f"""
            insert into public.leave_requests
              (restaurant_id, staff_id, staff_name, staff_email, leave_type, start_date, end_date, days_count, status, dates, source_poj_id)
            values ({sql_str(restaurant_id)}, {sql_str(staff_id) if staff_id else 'NULL'}, {sql_str(lr.get('name') or email)},
                    {sql_str(email) if email else 'NULL'}, {sql_str(leave_type)}, {sql_str(dates[0])}, {sql_str(dates[-1])},
                    {len(dates)}, {sql_str(status)}, {sql_str(json.dumps(dates))}::jsonb, {sql_str(str(lr['id']))});
            """,
        )
        leave_inserted += 1
    print(f"Leave requests imported: {leave_inserted}")

    # --- Import missing salary advances ------------------------------------
    existing_adv_src = {
        r["source_poj_id"]
        for r in query(MANI_REF, "select source_poj_id from public.salary_advances where source_poj_id is not null;")
    }
    poj_advances = query(
        POJ_REF,
        "select id::text as id, name, email, amount, status from public.salary_advances order by created_at;",
    )
    adv_inserted = 0
    for adv in poj_advances:
        if str(adv["id"]) in existing_adv_src:
            continue
        email = str(adv.get("email") or "").lower()
        staff_id = staff_by_email_fresh.get(email)
        status = str(adv.get("status") or "Pending").strip().capitalize()
        query(
            MANI_REF,
            f"""
            insert into public.salary_advances
              (restaurant_id, staff_id, staff_name, staff_email, amount, status, source_poj_id)
            values ({sql_str(restaurant_id)}, {sql_str(staff_id) if staff_id else 'NULL'}, {sql_str(adv.get('name') or email)},
                    {sql_str(email) if email else 'NULL'}, {float(adv.get('amount') or 0)}, {sql_str(status)}, {sql_str(str(adv['id']))});
            """,
        )
        adv_inserted += 1
    print(f"Salary advances imported: {adv_inserted}")
    print("SUMMARY:", json.dumps(summary))


if __name__ == "__main__":
    main()
