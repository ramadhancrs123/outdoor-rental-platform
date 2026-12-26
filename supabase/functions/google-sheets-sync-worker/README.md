# Akasha Google Sheets Sync Worker

One-way operational data replication from the Akasha Outdoor Supabase tenant to
the `AKASHA OUTDOOR - DATA HUB` workbook. Supabase remains the source of truth.
Google Sheets is a reporting and operational analysis surface only; edits in
Sheets are never written back to Supabase.

## Runtime

- Edge Function: `google-sheets-sync-worker`
- Runtime: Supabase Edge Functions / Deno
- Imports: `@supabase/supabase-js@2.118.0`, `jose@6.3.1`
- OAuth scope: `https://www.googleapis.com/auth/spreadsheets`
- Schedule: existing `pg_cron` every 15 minutes; incremental batches of up to 50 deliveries. This change does not alter the schedule or add cron jobs.
- Durable queue: `app_private.spreadsheet_sync_queue`
- Tenant: `usaha.slug = 'akasha-outdoor'`
- Workbook timezone: `Asia/Jakarta`

## Data contracts

The worker exports only these whitelisted datasets:

| Dataset                  | Source                                             | Live rows (26 Dec 2026) | Export policy |
| ------------------------ | -------------------------------------------------- | ---------------------: | ------------- |
| RENTALS                  | `penyewaan` + `v_admin_rental_detail`              |                      5 | Schedule, status, totals and fulfilment counts; no renter name or phone |
| RENTAL_DETAILS           | `detail_penyewaan`                                 |                     11 | Item IDs, quantities, tariff and duration snapshots |
| PAYMENTS                 | `pembayaran` + `v_admin_payment_detail`            |                      1 | Rental payment amount, type, method and related transaction IDs |
| RETAIL_PAYMENTS          | `penjualan_pembayaran` + `penjualan`               |                      3 | Retail payment amount, type, method, status and sale number |
| FINANCE_LEDGER           | `transaksi_keuangan`                               |                      9 | Recorded amount, direction, date, status and source references |
| FINANCE_ACCOUNTS         | `akun_keuangan` + opening balance and movements   |                      3 | Account name, role, currency, opening amount, incoming, outgoing and current ledger balance |
| FINANCE_ACCOUNT_MOVEMENTS| `pergerakan_akun_keuangan` + transaction/account references |             11 | Per-account movements and transfer counterparty; no free-form internal notes |
| INVENTORY_UNITS          | `unit_barang` + `v_admin_unit_detail`              |                    317 | Unit code, item/variant, status and rental assignment; no serial number or internal note |
| STOCK_SNAPSHOT           | `stok_barang` + item/variant labels                |                      5 | Quantity, item status and inventory mode; no acquisition cost |
| STOCK_MOVEMENTS          | `pergerakan_stok`                                  |                     10 | Quantity delta and source references |
| SMART_BOOKINGS           | Private Smart Booking read model                    |                      5 | Reservation workflow, customer and booking details; no personal access codes |

The live status snapshot reports 380 rows across the 11 datasets on 26 December
2026. Counts are read from current source tables, not inferred from append-only
delivery history. The RENTALS dataset does not export renter names or phone
numbers; the separately authorized SMART_BOOKINGS reservation report includes
the customer name and phone needed for reservation operations. The worker never
exports personal access codes, service-role credentials, secret keys, unit
serial numbers, free-form internal notes, or internal acquisition cost.

## Delivery guarantees

1. Source triggers enqueue lightweight delivery records in the same database
   transaction as source mutations. They do not make network requests.
2. The queue is tenant-scoped and independent of `public.outbox_event`.
3. Pending events for the same source row are coalesced. Workers claim records
   using `FOR UPDATE SKIP LOCKED`.
4. A stable row registry provides deterministic row allocation. Updates
   overwrite the same row; they do not append duplicates.
5. Deletions clear the mapped row while keeping its registry mapping, avoiding
   row shifts that could invalidate mappings for other records.
6. Google writes use RAW values and bounded batch updates. A retry repeats the
   same row upsert, making the operation idempotent.
7. A database lease enforces single-flight execution across cron ticks. The
   lease expires after ten minutes if a worker process is terminated; later
   ticks may acquire it after expiry. Concurrent ticks return `202 worker_busy`.
8. Stale queue processing locks are recovered after five minutes. Failed
   deliveries use exponential retry backoff capped at one hour.
9. `SYNC_STATUS` is refreshed after a worker run from a read-only,
   service-role-only database snapshot. The dashboard formulas derive from this
   tab.

## Authentication and secrets

Required Edge Function Secrets:

- `GOOGLE_SHEETS_SPREADSHEET_ID`
- `GOOGLE_SERVICE_ACCOUNT_JSON`

Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge
Functions.

The Vault secret `google_sheets_sync_hmac_secret` authenticates internal
Postgres-to-Edge-Function calls. The SQL scheduler signs
`timestamp + nonce + request path` using HMAC-SHA256. The request carries only
the signature, timestamp and nonce—not the Vault secret. The verifier enforces a
five-minute timestamp window and single-use nonce. Nonces older than two days
are purged daily.

The worker has `verify_jwt=false` because it uses this independent HMAC request
authentication. Never call it with an unsigned public request. Do not put Google
service-account JSON, private keys, OAuth access tokens, the Vault secret, or
the service-role key into SQL, pg_net request headers, logs, source control, or
Sheets.

The database gateway and status snapshot RPCs are executable only by
`service_role`; `anon` and `authenticated` have no execute permission.

## Worker modes

- `probe`: verifies Google metadata access and performs a temporary write/clear
  in `SYNC_STATUS!Z1000`. Does not consume queue data.
- `initial`: idempotently seeds source rows, then processes up to five batches.
- `process`: processes one bounded incremental batch. This is the cron mode.
- `reconcile`: only allowed when the queue is clear; reseeds current source rows
  for a full comparison/rebuild pass.

Internal invocation is made by
`app_private.invoke_google_sheets_sync(mode, limit)`. Do not invoke the worker
directly with a manually constructed unsigned request.

## Local validation and deployment

From the repository root:

```sh
npx deno check --config supabase/functions/google-sheets-sync-worker/deno.json \
  supabase/functions/google-sheets-sync-worker/index.ts
npx deno fmt --check supabase/functions/google-sheets-sync-worker
npx deno lint --config supabase/functions/google-sheets-sync-worker/deno.json \
  supabase/functions/google-sheets-sync-worker/index.ts
```

Deploy the function with the Supabase CLI or the connected Supabase deployment
tool. Database changes must be added as ordered migration files and applied
through the normal migration workflow.

## Operations and rollback

Monitor:

- `app_private.spreadsheet_sync_queue` grouped by `status` and `dataset`
- `app_private.spreadsheet_sync_run` for run outcomes and batch counts
- `app_private.spreadsheet_row_registry` for stable row mappings
- `cron.job` and `cron.job_run_details` for scheduler health
- Edge Function logs for OAuth, Google API and projection errors
- `SYNC_STATUS` and `DASHBOARD` for operator visibility

To pause outbound writes, set
`app_private.spreadsheet_integration_config.enabled = false`. Scheduled ticks
become no-ops, and already queued data remains durable. Re-enable the flag to
resume delivery. To stop scheduler invocations as well, unschedule
`google-sheets-sync-worker` after disabling the integration. Do not drop the
queue, row registry, delivery history, or source triggers as a first response to
an incident.

The integration is one-way. There is no Google Apps Script, no external generic
webhook endpoint, and no Google-to-Supabase write path.
