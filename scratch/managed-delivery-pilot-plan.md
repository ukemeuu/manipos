# ManiEats Managed Delivery Pilot — Build Plan

**Strategy:** Free kitchen listing + zero-commission orders dashboard (wedge) → ManiPOS manages rider pickup/dispatch → convert busy kitchens to full POS.
**Pilot scope:** 1 zone (Kilimani–Lavington–Westlands–Kileleshwa, ~3–5km radius) · 15–25 kitchens from outreach list · 5–10 vetted boda riders · **prepaid orders only** · 4-week pilot.
**Success metrics (weekly):** cost per drop, on-time %, orders/rider/hour, repeat-customer rate. Expand zone only if cost/drop < delivery fee charged.

**Sandbox rule:** All work on branch `feature/managed-delivery`. Nothing merges to `main` (production) until Phase 8 gates pass. Test against a Cloudflare branch preview build + isolated Supabase test project with Daraja **sandbox** (shortcode 174379). Feature flag `managed_delivery_enabled` per tenant, default OFF — pilot tenants only.

---

## Phase 0 — Sandbox setup (Days 1–2)
- [ ] Create branch `feature/managed-delivery`; confirm Cloudflare Pages branch preview builds from it
- [ ] Create separate Supabase **test** project; link CLI (`supabase link --project-ref <test>`), apply all migrations from `supabase/migrations/`
- [ ] Seed test tenant `pilotdemo` via `scripts/onboard-tenant.mjs` (restaurant + settings + menu + whatsapp channel row with sandbox paybill)
- [ ] Preview env: `VITE_MPESA_ENABLED=true` (Daraja sandbox), test Supabase URL/anon key
- [ ] Create 3 test rider records (Phase 1 schema) + 1 test customer flow accounts
- [ ] Gate: preview URL loads microsite for `pilotdemo`, test STK push succeeds with sandbox phone

## Phase 1 — Data model (Days 2–4) `[migration]`
New tables:
- [ ] `riders` — platform-level (NOT tenant-bound): id, full_name, phone (unique), mpesa_number, vehicle_type, plate_number, id_doc_verified, licence_verified, zone (text), status (active/suspended), default_pay_per_drop, created_at
- [ ] `dispatch_events` — audit trail: order_id, rider_id nullable, event (assigned/picked_up/delivered/failed/returned), actor_type (staff/rider/system), metadata jsonb, created_at
- [ ] Rider session tokens: `rider_sessions` (rider_id, token_hash, expires_at) for rider PWA auth

`pos_orders` additions (additive, nullable):
- [ ] `rider_id` FK → riders, `rider_name`/`rider_phone` snapshots (survive rider deletion)
- [ ] `delivery_status`: `unassigned | assigned | picked_up | delivered | failed` (separate from kitchen `status` — do NOT overload kitchen statuses; existing buckets/RBAC depend on them)
- [ ] `dispatched_at`, `picked_up_at`, `delivered_at`, `pickup_code` (6-digit, generated at dispatch)
- [ ] Persist at microsite checkout (currently missing): `delivery_fee`, `delivery_zone_id`, customer `delivery_lat/lng`
- [ ] `tracking_token_hash` (signed per-order token for public tracking page)

`delivery_fees` additions:
- [ ] `rider_id` FK (nullable), keep existing manual flow working

RLS:
- [ ] Riders: platform table — service-role only; all rider access via SECURITY DEFINER RPCs scoped by session token (rider sees only own/available-zone orders)
- [ ] `pos_orders` public tracking read: column-scoped view or RPC `get_public_order_tracking(token)` returning only status/timestamps/rider first name/plate — never full order PII

Gate: migrations apply cleanly on test project; existing e2e microsite-order spec still passes against preview.

## Phase 2 — Restaurant dispatch board (Days 4–7)
File focus: `src/components/manipos/LiveOrdersView.jsx`, `src/lib/permissions.js`, migration for `role_permissions`.
- [ ] Permissions: add `assign_riders`, `view_dispatch` keys (DB + client defaults: admin/manager/cashier)
- [ ] On Ready orders (delivery mode): rider dropdown/list of active riders in tenant zone with phone + WhatsApp/call links
- [ ] **Assign / Dispatch button**: sets `rider_id` + snapshots, `delivery_status=assigned`, `dispatched_at`, generates `pickup_code`; writes `dispatch_events` row
- [ ] Dispatch slip print extended with pickup code + rider name/phone (template exists at `src/lib/posPrintService.js` PACKER/DISPATCH SLIP)
- [ ] Order drawer: delivery timeline (accepted→ready→assigned→picked→delivered with timestamps), rider contact, delivered/failed actions for staff override
- [ ] Bulk Complete must NOT skip delivery orders in `assigned/picked_up` states (guard + warning)

Gate: unit tests for status timestamps; manual test on preview with `pilotdemo`.

## Phase 2B — Courier provider abstraction + Glovo On-Demand (parallel with Phase 3)
Design rule: the dispatch board never talks to a courier API directly. One provider interface, three implementations — `glovo` (Glovo On-Demand), `internal` (our rider pool, Phase 3), `whatsapp` (manual wa.me fallback, exists today as a pattern).

**Glovo surface (verified against LaaS Partners API v2 spec):**
- Auth: `POST /oauth/token` `{grantType:client_credentials, clientId, clientSecret}` + header `glovo-app-type: b2b` → bearer token (cached, refreshed on 401)
- Quote: `POST /v2/laas/quotes` (pickup **must** be an Address Book entry) → 10-minute quote `{quoteId, quotePrice, currencyCode, distanceInMeters, estimatedTimeOfDelivery}`
- Confirm: `POST /v2/laas/quotes/{quoteId}/parcels` `{contact{name,phone}, pickupOrderCode}` → `{trackingNumber, orderCode, status, fee}` (final fee only after DELIVERED; quote fee excludes VAT)
- Track: `GET /v2/laas/parcels/{trackingNumber}` (+ `/status`, `/courier-contact`, courier position; webhooks available via Webhooks Management API — phase 2, poll every 30–60s in v1)
- Hosts: stage `https://ondemand-stageapi.glovoapp.com` · prod `https://ondemand-api.glovoapp.com`
- Status map: CREATED/ACTIVATED/ACCEPTED/WAITING_FOR_PICKUP → `assigned`; PICKED/WAITING_FOR_DELIVERY → `picked_up`; DELIVERED → `delivered`; CANCELLED/REJECTED/RETURNED → `failed`

**Account structure (decision): ONE platform account for ManiPOS — not one Glovo account per restaurant.**
ManiPOS signs up separately as a POS platform (distinct from the existing Pot of Jollof Ltd merchant account, which stays untouched). Glovo issues ManiPOS one Client/API key pair; every restaurant becomes a pickup **Address Book** entry (outlet) under that client — the same model POS integrators like UpMenu/Revo use. ManiPOS is billed centrally by Glovo and rebills restaurants via the delivery fee / monthly statement (tracked in `delivery_fees`). Per-restaurant "bring your own keys" is a later enterprise option only (edge function can select per-tenant credentials then) — onboarding friction and coverage/pricing control make it the wrong default.
- [ ] Sign Glovo On-Demand/LaaS **platform/integrator** contract for Pepper Tribe Ltd (separate from Pot of Jollof Ltd merchant account); confirm per-drop pricing by zone/city + VAT treatment + volume terms
- [ ] Obtain API key/secret (Glovo Web App → Settings → API Credentials); set Supabase secrets `GLOVO_API_KEY`, `GLOVO_API_SECRET`, `GLOVO_ENVIRONMENT=stage`
- [ ] Register each pilot restaurant/branch as an Address Book pickup address (`createAddress` action, needs street address + lat/lng ≥5dp); store UUID on tenant settings (`glovo_pickup_address_book_id`, per branch)
- [ ] **Automatic pickup at dispatch time:** Request Rider needs no address typing — the button resolves pickup from the order's `restaurant_id`/`branch_id` → stored Address Book UUID (quote API mandates Address Book id). If missing, button shows "Complete Glovo pickup setup" and one-click registers from existing tenant address/coords (`pos_channels.store_lat/lng`), geocode-assist if absent. Delivery address + coordinates come from the guest checkout payload.
- [ ] Certify on stage (quote → confirm → simulate statuses via Delivery Simulation endpoints), then switch secret env to production
- [ ] Pot of Jollof: optionally register as the first outlet under the ManiPOS platform account to dogfood; keep the existing direct account until parity, then retire/keep for non-ManiPOS orders

**Code (scaffolded, env-gated):**
- [x] `supabase/functions/glovo-dispatch/index.ts` — token cache, actions: quote/confirmQuote/create/status/parcel/courier/courierPosition/trackingUrl/cancel/createAddress/listAddresses; tenant-JWT required; normalised responses
- [x] `src/lib/deliveryProviders.js` — `glovoQuote`, `glovoCreateDelivery`, `glovoStatus`, `glovoCourier`, `glovoCancel`, `glovoRegisterPickupAddress`, `whatsappDispatchLink`
- [ ] **Request Rider button** (after Phase 1 columns land): on Ready delivery orders in Live Orders — opens provider sheet listing live Glovo quote (fee+ETA, 10-min expiry countdown) vs internal rider vs WhatsApp; Confirm writes `delivery_provider='glovo'`, tracking number, `delivery_status` per map; fee variance auto-logged to `delivery_fees` on DELIVERED (customer fee vs Glovo final fee)
- [ ] Poller: while `delivery_status=assigned/picked_up` and provider=glovo, poll status every 45s in Live Orders + fetch courier contact/position for the customer tracking page (Phase 4); webhook migration in v2
- [ ] Other providers behind same interface (later): Sendy/other local courier APIs, Bolts/Uber where available — each as a new edge-function namespace + `deliveryProviders` entry, no UI changes

Gate: stage-environment end-to-end (quote → confirm → simulated picked/delivered → fee reconciliation row) on preview before production keys.

## Phase 3 — Rider PWA (Days 7–12)
New route: `?page=rider` (standalone PWA page, phone-first; reuses installed-PWA shell)
- [ ] Rider login: phone + PIN issued by ops (hashed, rate-limited lockout) → session token; logout
- [ ] **Available jobs**: orders in rider's zone with `delivery_status=unassigned` AND kitchen status `Ready` (name/address masked until accepted: area + distance only)
- [ ] Accept job → `assigned` (+event); job card shows restaurant address, customer address, "Navigate" (Google Maps directions link), call buttons (restaurant + customer)
- [ ] **Picked up**: enter/confirm pickup code shown by kitchen → `picked_up` (+ts, event)
- [ ] **Delivered**: confirm button (+ optional photo upload to existing `receipts` bucket) → `delivered` (+ts, event); auto-creates `delivery_fees` payout row (provider=`Internal Rider (<name>)` for tracker compatibility, `customer_charged` = order delivery_fee, `cost_amount` = rider pay, `pos_order_id`)
- [ ] Earnings view: today's drops, completed pay total, pending payout status
- [ ] Location sharing (v1): while a job is `picked_up`, browser geolocation updates `riders.last_lat/lng` every ~30s (consent prompt on accept); stale after delivery

Gate: rider RPC isolation tests (rider A cannot read/complete rider B's job; anonymous cannot call tracking RPC without token).

## Phase 4 — Customer tracking + notifications (Days 10–14)
- [ ] Public tracking page `?page=track&order=<id>&t=<token>`: timeline (Confirmed → Preparing → Ready → On its way → Delivered) driven by kitchen `status` + `delivery_status`; rider first name, vehicle plate, call button; last-known-location map (OpenStreetMap embed or Google Maps embed) when available
- [ ] Token issued at checkout (stored hashed on order); wrong/missing token → generic "order not found" (no existence leak)
- [ ] Replace static success-modal stage strip with real stages; keep modal linking to tracking page ("Track your order")
- [ ] WhatsApp to customer on `dispatched` and `delivered` (template via existing whatsapp-campaign edge function refactored into `send-order-whatsapp` callable from status-change client calls; fallback: wa.me deep link for staff if API fails)
- [ ] WhatsApp to restaurant on rider pickup/delivery (ops visibility)

Gate: e2e — place order on preview microsite → track with token shows live stages as test staff/rider advance them.

## Phase 5 — Payments & rider payouts (Days 12–15)
- [ ] Pilot tenants: `managed_delivery_enabled=true` + `payment_policy='prepaid'` on settings; microsite checkout for managed tenants hides manual-paybill "Mark Paid" path — STK confirmed (callback `Paid`) before kitchen fires (order still created `Pending`, dispatch board blocks Assign until `payment_status='Paid'`)
- [ ] No COD in pilot (explicit checkout copy: "Prepaid — M-Pesa")
- [ ] Daily payout sheet: riders grouped by day from `delivery_fees` (this week's drops × rate + peak guarantee adjustments), export CSV; ops pays via M-Pesa (manual bulk paybill list v1; Daraja B2C via licensed partner as v2 — do NOT hold funds in-app)
- [ ] Mark payout rows `payment_status='Paid'` with transaction code; rider earnings view reflects it
- [ ] Refund/failed-delivery matrix in code: failed before pickup → order back to Ready; failed after pickup → staff resolution required (redispatch or refund via ops)

Gate: sandbox STK end-to-end on preview (order → STK sandbox callback → Paid → dispatchable).

## Phase 6 — Zone pricing correctness (Days 5–7, parallel)
- [ ] Fix microsite checkout to persist `pos_orders.delivery_fee` + `delivery_zone_id` (fee currently line-item only → tracker reconciles microsite orders as KES 0 charged)
- [ ] Align bracket config: settings UI writes `{from_km,to_km,rate}` but matcher expects `{min_km,max_km,fee}` — pick one schema, migrate UI + matcher + tests
- [ ] Configure pilot zone polygons/fees in Delivery Areas (Kilimani/Lavington/Westlands/Kileleshwa) + max delivery radius in checkout (orders outside zone: clear error, no order created)
- [ ] Honor `free_delivery_over` in checkout OR remove the setting from UI (currently stored, never consumed — pick one)

## Phase 7 — Ops & onboarding (Days 14–18, parallel with pilot prep)
- [ ] Platform dispatch dashboard (admin-only view): today's deliveries by zone, Ready-but-unassigned ageing list, rider online/available flags, cost/drop today
- [ ] Rider onboarding checklist (in-app admin form): ID, licence, vehicle/plate photo, M-Pesa number, zone, agreed per-drop rate, signed independent-contractor terms (ops process, stored links on rider record)
- [ ] Kitchen onboarding playbook: free listing → URL/QR → menu import (from existing POS tenant or manual menu builder) → test order → go-live
- [ ] Support playbooks (docs): late delivery, customer unreachable, wrong address, food-quality dispute, rider incident/accident reporting, refund authority matrix

## Phase 8 — Sandbox test gates (before any prod merge)
- [ ] Unit tests (vitest): status timestamp stamping, assignment guards (no assign before Ready/Paid), payout-row creation on delivered, fee persistence, bracket matching
- [ ] E2E (playwright vs preview URL + test Supabase, service-key assertions like existing `microsite-order.spec.js`): full lifecycle order→pay(sandbox)→accept→ready→assign→pickup(code)→delivered→payout row; tracking token access (valid/invalid); rider isolation; wrong pickup code rejected
- [ ] Load sanity: 20 concurrent orders across 5 test kitchens, dispatch board responsiveness
- [ ] Rollback plan: flag off (`managed_delivery_enabled=false`) removes rider UI/tracking links tenant-wide; migrations are additive/nullable so prod rollback is code-only
- [ ] **Go/no-go review:** all gates green + manual run-through on preview by Mike

## Phase 9 — Pilot launch (Weeks 3–6)
- [ ] Apply migrations to prod Supabase (additive only), deploy `main` merge, enable flag ONLY for pilot tenants
- [ ] Onboard 15–25 kitchens (outreach list), publish listing URLs, print QR codes for in-store
- [ ] Contract 5–10 riders (per-drop pay + lunch/dinner peak guarantees), zone = pilot area only
- [ ] Daily ops review in week 1 (cost/drop, on-time %, orders/rider/hour, repeat rate); fix pricing/zones fast
- [ ] **Expand/pause criteria:** expand to next zone only if cost/drop ≤ fee charged AND on-time ≥85% for 2 consecutive weeks; pause dispatch (flag off) if either breaches for a week

## Phase 10 — Convert kitchens to POS (ongoing)
- [ ] In-dispatch-dashboard upgrade prompt when a kitchen passes ~15 orders/day sustained
- [ ] One-click POS enable on the same tenant (existing provisioning flow): menu/staff transfer, hardware bundle offer (touchscreen + printer)
- [ ] POS-converted kitchens keep managed delivery as an add-on module (future paid tier)

## Explicitly out of pilot scope
Native rider app · live GPS map v2 (share-location link only in v1) · COD · automatic B2C payouts · multi-zone dispatch · restaurant-owned riders (use Delivery Fee Tracker manual flow as today)
