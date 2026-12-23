# AKASHA ASSISTANT — Product, Architecture & Implementation Direction

**Document type:** Product and technical implementation specification
**Status:** STAGE I BACKEND IN PROGRESS; STAGE II FRONTEND AND ADDITIVE DATABASE-FIRST WORKSPACES IMPLEMENTED LOCALLY BY EXPLICIT PRODUCT-OWNER DIRECTION; NOT YET DEPLOYED
**Version:** 2.1
**Date:** 2026-12-22
**Repository:** PROJECT-SYSTEM/rental-outdoor/rental-admin/
**Primary product:** Rental Admin — Akasha Outdoor operational workspace
**Audience:** Product owner, systems architect, frontend/backend engineers, database engineer, QA

---

## 1. Executive Summary

Akasha Assistant is the AI-powered operational and business decision workspace inside Rental Admin. It is not a generic chatbot and must not become a parallel source of business data.

It combines four capabilities in one admin-facing experience:

1. **Operational Assistant** — helps admins inspect and complete daily work across inventory, rental, returns, maintenance, and AKASHA SMART BOOKING.
2. **Business Intelligence** — turns trusted operational and financial read models into understandable metrics, trends, and anomalies.
3. **Decision Consultant** — helps admins evaluate procurement, asset lifecycle, pricing, packages, supplier, marketing, and financial feasibility decisions.
4. **AI Agent Orchestrator** — coordinates bounded workflows and specialized agents, with explicit human approval for consequential actions.

The system must remain provider-flexible but deliberately simple. During development, the supported providers are Google Gemini API and OpenRouter. For production, the provider can be switched to TokenKoding.id after its adapter and production credentials are validated. An authorized admin explicitly selects one active provider and model for the current Usaha; there is no task-based model router, automatic provider selection, or silent provider fallback. Business calculations and authorization remain independent of the selected model.

A critical finance policy is fixed by this specification:

> **All operating costs must be funded from the finance account named exactly “Kas Operasional” in the active Usaha. Financial feasibility and available operating cash must use the balance of this account only. Other accounts must never be silently substituted or aggregated as available operating cash.**

The first implementation priority is a secure assistant foundation and read-only operational intelligence. Business analytics must be established before the system offers consequential business recommendations. Inventory reconciliation and approval-based actions follow on top of trusted domain contracts.

This document defines the product scope, architectural boundaries, decision rules, data concepts, security posture, provider strategy, financial rule, implementation stages, and validation criteria. Section 17.3 records the verified local implementation progress separately from the remaining work.

---

## 2. Product Outcomes

Akasha Assistant should make the admin team faster and more confident by reducing the time required to find, correlate, interpret, and act on business information.

### 2.1 Primary outcomes

- Admins can ask operational questions in natural Indonesian and receive evidence-backed answers.
- Admins can work with AKASHA SMART BOOKING without manually opening several views to assemble a queue.
- Admins can reconcile database inventory with physical stock and record discrepancies with traceable evidence.
- Admins can understand rental demand, capacity utilization, product performance, booking conversion, and asset condition.
- Admins can evaluate whether procurement or another business decision is justified using explicit metrics and scenario comparisons.
- Admins can review proposed actions and approve or reject them; AI cannot bypass that boundary.
- Owners and admins can review previous business decisions and later evaluate their actual outcomes.
- AI expenditure is measured and observable; admins explicitly control the selected provider and model.

### 2.2 Product principles

1. **Database facts are authoritative for recorded business state.** AI must not invent stock, booking status, balances, dates, or financial outcomes.
2. **Physical facts require physical observation.** A database snapshot cannot prove that an item is physically present in a warehouse.
3. **Deterministic calculations precede AI interpretation.** Counts, rates, totals, eligibility, financial balances, and scenario arithmetic belong to domain services or analytical SQL/RPC.
4. **AI explains; trusted backend code decides and executes.** The model may request an approved tool, but the application controls the tool registry, authorization, validation, and execution.
5. **Human approval is a backend-enforced control.** A UI confirmation alone is not sufficient authorization.
6. **Tenant and role boundaries are mandatory.** Every request, tool result, proposal, conversation, and business record is scoped to the authenticated user and active Usaha.
7. **No silent financial fallback.** Operating cash means the balance in Kas Operasional only.
8. **Admin-controlled provider selection.** The admin selects one provider and model for the current Usaha. Provider switching must not change domain rules or data contracts; there is no task-based model routing.
9. **Low-cost by default.** Avoid model calls when a deterministic query or cached, sufficiently fresh result answers the question.
10. **Explain uncertainty.** Recommendations must identify missing data, assumptions, confidence, freshness, and material risks.
11. **Compact and mobile-first.** The assistant should fit the daily work of operational admins, not require long prompts or technical knowledge.
12. **Auditability is separate from chat history.** Business events and approvals must remain auditable even if conversations expire or are deleted.

---

## 3. Product Experience and Surfaces

### 3.1 Availability and placement

- A floating Akasha Assistant entry point is available on authenticated main admin pages.
- It is not shown on login pages, public customer pages, or the separate investor portal surface.
- It must follow the active Usaha selected by the existing tenant context.
- The assistant must not obscure primary page actions, the mobile bottom navigation, QR scanner controls, or focused operational workspaces.
- On desktop, use a compact floating launcher and a right-side dialog/panel.
- On mobile, use a near-full-height dialog or bottom sheet with a persistent input area and safe-area-aware spacing.
- The launcher and dialog must respect keyboard visibility, focus management, escape/close behavior, reduced motion, and accessibility semantics.

### 3.2 Three user modes

The single assistant experience provides three primary modes.

| Mode | Purpose | Typical output |
|---|---|---|
| **Assistant** | Quick operational help and information retrieval | Answer, compact summary, navigable records |
| **Konsultasi** | Evidence-based business decision support | Metrics, alternatives, scenarios, recommendation, risks |
| **Agent & Tasks** | Multi-step workflows with persisted state | Task progress, findings, approval requests, execution result |

Modes are views over shared conversations, identity, tenant context, tools, and audit contracts. They must not become separate permission systems.

A separate top-level **Data & Analisis** workspace is not a fourth AI mode. It is a database-first surface that calls fixed tenant-scoped Supabase RPCs directly. Inventory tables, product/status counts, and the initial procurement evidence/simulation must not invoke an LLM or consume model tokens. Returning to AI Assistant is an explicit user action.

### 3.3 Context-aware entry

The assistant may receive safe page context such as page identifier, selected entity identifier, current filter period, or selected booking reference. This context is a convenience hint, not authority.

- The backend must independently validate the target record and tenant.
- Do not automatically attach full customer profiles, phone numbers, payment records, or internal notes to every prompt.
- The user must be able to start a general conversation without sharing the current page context.
- Show the data period and freshness for answers based on operational records.

### 3.4 Structured response cards

Chat text alone is not sufficient for complex results. Use typed UI blocks, including:

- Inventory summary and unit lists.
- Inventory discrepancy report.
- Reconciliation checklist and progress.
- Smart Booking priority queue.
- Booking availability projection.
- Rental readiness checklist.
- Return monitoring list.
- Maintenance review card.
- Procurement analysis and scenario comparison.
- Kas Operasional financial feasibility card.
- Business insight card.
- Decision proposal and approval card.
- Agent task status and result.

For deterministic inventory browsing and the initial procurement evidence workspace, the response is rendered as a database table or structured analysis directly from SQL/RPC output; no chat response card or provider call is required.

Every structured card must have a clear source, relevant date range, freshness timestamp, and navigation to the underlying page or record where appropriate.

---

## 4. Functional Capability Map

### 4.1 Operational Intelligence

The assistant should answer operational questions and assemble actionable work queues across:

- Inventaris and physical unit records.
- Rental, assigned units, and upcoming pickup.
- Pengembalian and overdue items.
- Pemeriksaan and maintenance.
- AKASHA SMART BOOKING.
- Procurement and purchase receiving.
- Selected finance views required for operating decisions.

Daily Operational Brief is a primary feature. It summarizes tasks due today, work requiring attention, upcoming pickups and returns, booking review queues, units awaiting inspection, active maintenance, and other verified operational exceptions.

The brief must be tenant-timezone aware, generated from deterministic read models, and display when the underlying data was checked. It should not imply a task is overdue unless the business date, deadline, tolerance policy, and workflow status support that conclusion.

### 4.2 Inventory Intelligence

Read-only capabilities:

- Count serialized units by product, variant, location, and operational status.
- Distinguish ready, rented, inspection-pending, maintenance, damaged, lost, inactive, and sold states.
- Read unit identity, location, condition summary, and relevant operational context.
- Read current rental assignment and related return/inspection/maintenance facts.
- Read quantity-managed stock separately from serialized inventory.
- Explain status and availability differences without conflating the two inventory modes.

The active-stock definition must follow the existing domain policy. Inactive and sold units are not active operational capacity. Any current migration or database deployment state must be verified before it is treated as live truth.

### 4.3 AKASHA SMART BOOKING Intelligence

Smart Booking is a first-class assistant domain, not a secondary integration.

The existing repository contains admin read models and services for booking summary, calendar, listing, detail, availability projection, conversion, workflow status, confirmation/DP, change resolution, and checkout. Reuse those domain contracts rather than recreating booking business logic.

#### Booking Copilot

It can identify and prioritize:

- Newly received bookings.
- Bookings awaiting admin review or confirmation.
- Pickups approaching in the business timezone.
- Pending customer change requests.
- Pending cancellation requests.
- Bookings ready for checkout.
- Booking details requiring admin action.
- Bookings whose availability projection needs review.

Priority must be explainable and deterministic. Use explicit due windows, workflow state, pickup date, pending requests, and other validated signals. Do not fabricate a risk reason.

#### Availability Intelligence

For a selected booking or period, explain:

- Requested product, variant, package, and quantity.
- Current ready capacity.
- Current rental assignments.
- Maintenance and inspection constraints.
- Potential returns before pickup, when reliable data supports that projection.
- Other-variant capacity where the booking policy permits alternatives.
- Quantity-managed stock availability.

Always distinguish:
- Current availability.
- Projected availability for the requested pickup period.
- Potential availability dependent on expected returns.
- Confirmed operational allocation.

**Smart Booking is an intent/request workflow and does not itself reserve stock.** Availability projections are not a guarantee. Final checkout must revalidate capacity using the existing trusted booking/rental command. The assistant must preserve this contract in all explanations.

#### Booking Conversion Intelligence

Analyze booking cohorts through received, reviewed, acknowledged/confirmed, ready-for-checkout, cancelled/expired, and fulfilled/converted states.

Metrics should include:
- Booking volume by created cohort and pickup period.
- Conversion rate with a clearly defined denominator and cohort maturity.
- Cancellation and expiry rate.
- Pending change-request rate and resolution time.
- Conversion by product, variant, package, and requested period where attribution is reliable.
- Demand that could not be fulfilled only where a reason is explicitly captured or otherwise proven.

Do not infer that an unconverted booking was lost due to stock shortage merely because its item was unavailable at a later check. Smart Booking does not currently provide historical inventory reservation/availability history; historical stock-blocking analysis requires explicit evidence capture before it can be reported as fact.

#### Booking communication assistance

The assistant may draft concise customer-facing WhatsApp messages using the validated booking record and approved communication templates. Initially this is draft/copy-only. Sending messages, changing a booking, confirming DP, approving customer changes, or checking out a booking remains an explicit admin action through the existing workflow and trusted command.

### 4.4 Inventory Reconciliation

Inventory reconciliation compares an explicit physical observation with an identified system snapshot.

#### Session scope

Admin can start a session for:
- All eligible inventory.
- One location.
- One category.
- One product or variant.

A session must record its tenant, scope, initiator, snapshot timestamp, start/end timestamps, status, and the state required to interpret observed results.

#### Observation methods

1. **QR scanning** — scan physical unit QR and resolve the unit through the existing trusted inventory lookup.
2. **Manual serialized check** — mark expected unit found/not found, record its observed location and condition, and add notes.
3. **Quantity stock check** — enter the observed physical quantity for quantity-managed stock.
4. **Unrecognized physical item** — record a found item that has no matching system unit, without inventing a unit identity.

Prevent duplicate scans within a session. A duplicate observation must be surfaced and resolved rather than counted twice.

#### Comparison rules

- A ready unit expected at the selected location but not observed becomes a discrepancy candidate, not an automatic loss.
- A rented unit is expected to be outside the warehouse; it must be compared with its active assignment and rental/return lifecycle, not marked missing merely because it was not found in storage.
- A unit found in a warehouse while recorded as rented requires verification of return/handover state before correction.
- A unit recorded under maintenance must be assessed against maintenance status and its physical observation.
- Inactive and sold units are excluded from active operational stock checks unless the session explicitly audits archived/historical assets.
- Quantity-managed stock is compared by product/variant/location and cannot be represented as serialized unit identity.
- A stale snapshot or changed unit record must prevent an old observation from overwriting newer system state.

#### Result and resolution

The backend produces discrepancy types such as:
- Expected but not found.
- Found at an unexpected location.
- Unexpected physical item.
- Condition mismatch.
- Status/lifecycle mismatch.
- Quantity mismatch.
- Duplicate observation.
- Unable to verify.

The assistant explains findings and proposes next steps. It does not independently decide that an item is lost, ready, damaged, or returned.

Corrections use existing trusted inventory commands where they fit. If an appropriate command or audit contract does not exist, that gap must be designed before exposing the action. Every correction requires explicit admin review, reason, expected-current-state guard, idempotency, audit, and post-action verification.

### 4.5 Business Decision Consultant

The Konsultasi mode supports business decisions through evidence collection, deterministic calculations, scenario modeling, AI interpretation, and an explainable recommendation.

It must support:
- Procurement and additional stock decisions.
- Asset repair, replacement, or retirement.
- Rental tariff review.
- Package creation and improvement.
- Inventory allocation and capacity planning.
- Supplier comparison.
- Promotion/marketing opportunities.
- Smart Booking conversion and demand analysis.
- Operational cash feasibility.
- Operational priorities.

A consultation is not a transaction. Recommendations must not mutate stock, prices, bookings, account balances, or purchase records.

### 4.6 Procurement Intelligence

Procurement Intelligence must answer both:
1. What products or components may need more capacity?
2. Is acquiring them now justified?

Analyze at product and variant level where the source data supports it. Package demand must be decomposed to historical component usage using transaction snapshots or historically valid component records, not blindly using the current package composition for older transactions.

#### Demand and utilization evidence

Potential metrics:
- Rental count and quantity by product/variant.
- Assigned unit-days or unit-hours.
- Peak concurrent demand by date/window.
- Ready/serviceable capacity over the same period.
- Utilization rate with a clearly defined denominator.
- Reservation request volume and status distribution.
- Confirmed booking pipeline.
- Completed rental volume.
- Trend windows: 30, 90, 180, and 365 days, subject to sufficient data.
- Seasonal/weekday/weekend demand distribution.
- Retail sales velocity for sale-managed stock.
- Current quantity stock and confirmed inbound stock.
- Maintenance/inspection downtime and repair frequency.
- Acquisition cost, last purchase cost, supplier, and receiving history where available.

Do not treat all requested bookings as completed rental demand. Keep distinct:
- Actual fulfilled rental demand.
- Booking request demand.
- Confirmed/ready booking pipeline.
- Potential or unconfirmed demand.
- Retail sell-through demand.

#### Rental asset procurement model

Serialized rental assets require a capacity model, not a retail reorder-point formula.

Estimate:
- Expected concurrent demand in the target period.
- Existing serviceable capacity over that same period.
- Units that are unavailable due to maintenance, inspection, damage, or other valid states.
- Expected returns before pickup, only when return timing and completion confidence are adequately supported.
- Approved safety buffer or capacity reserve.
- Incremental units needed under each scenario.

Averages alone are insufficient. Evaluate peak concurrent demand, weekend/seasonal spikes, and the requested forecast window. If status history is incomplete, disclose that utilization is approximate or unavailable instead of manufacturing historical capacity-days.

#### Retail stock procurement model

Quantity-managed products intended for sale may use a reorder-point model:

- Sales velocity.
- Lead-time demand.
- Approved safety stock.
- Current sellable stock.
- Confirmed inbound quantity.
- Existing valid purchase commitments.
- Supplier lead-time reliability.

The model must not mix retail sale stock with serialized rental asset capacity.

#### Procurement feasibility output

Compare scenarios such as:
- No purchase.
- Small/limited purchase.
- Medium purchase.
- Larger capacity expansion.

For each scenario show:
- Suggested quantity and how it was calculated.
- Estimated acquisition cost and source of the unit cost.
- Capacity or replenishment effect.
- Expected benefit and constraints.
- Payback or return estimate only if the necessary revenue, cost, utilization, and period assumptions are available.
- Cash impact on Kas Operasional.
- Risks, assumptions, data gaps, and confidence.

Do not claim guaranteed utilization, revenue, or payback. If cost, lead time, demand, or financial data is missing, show an explicit incomplete analysis and request the missing evidence through the UI.

### 4.7 Asset Lifecycle Intelligence

Compare repair, continued use, replacement, or retirement using:
- Acquisition cost and date when available.
- Maintenance/repair history and actual costs.
- Inspection history and condition decisions.
- Downtime and lost capacity where measurable.
- Rental use and expected future demand.
- Replacement cost from verified purchase history or an explicitly labeled estimate.
- Safety and operational constraints.

The assistant may recommend an evaluation or scenario, but only an authorized admin and existing maintenance/inventory workflows can change asset status.

### 4.8 Rental Pricing and Package Intelligence

Pricing analysis may evaluate rental frequency, utilization, tariff snapshots, realized discounts, revenue attribution coverage, acquisition/maintenance costs, and seasonality.

Do not claim price elasticity without historical price variation and demand observations sufficient to support it.

Package analysis may identify commonly co-rented products, component demand, capacity constraints, package performance, and candidate combinations. Use historical transaction snapshots for historical component interpretation. Suggested packages and price changes remain proposals for admin review.

### 4.9 Financial Feasibility

This domain must apply the Kas Operasional policy in Section 8 without exception.

Possible analysis:
- Can the business fund a proposed purchase or operating expense now?
- What is the estimated remaining operating cash after the proposal?
- How does a phased purchase compare with immediate purchase?
- What known obligations or committed expenses affect the decision?
- What minimum reserve is required, if the owner/admin has configured one?
- Which scenarios leave the operating account below its approved reserve?

A current account balance is not the same as uncommitted cash. Only verified, outstanding obligations should reduce available cash. Do not infer commitments from drafts or proposals unless their workflow state explicitly makes them binding.

---

## 5. Akasha Decision Engine

The Decision Engine is the deterministic business-analysis layer. It is separate from the LLM and provider adapters.

### 5.1 Responsibilities

- Resolve and validate the requested decision scope.
- Load tenant-authorized domain data.
- Calculate approved business metrics.
- Normalize units, periods, timezone, currencies, and status categories.
- Generate scenarios using versioned and testable business rules.
- Return structured facts, calculation inputs, outputs, assumptions, and data-quality warnings.
- Produce a versioned result that the AI can explain but cannot silently alter.

### 5.2 Conceptual pipeline

    Admin request
        -> Intent/task classification
        -> Scope and period resolution
        -> Authorized data collection
        -> Deterministic Metric Engine
        -> Scenario Engine
        -> Structured evidence package
        -> AI explanation/recommendation
        -> Admin review

If the deterministic calculation cannot be completed, the assistant must not fabricate a number to keep the conversation flowing.

### 5.3 Metric definitions and data-quality rules

Each metric must have:
- Stable identifier and definition.
- Unit and aggregation behavior.
- Source tables/RPC/read model.
- Tenant and time-period semantics.
- Exclusions and status policy.
- Calculation version.
- Data freshness.
- Known coverage limitations.

Metric definitions must be versioned. Changes to formulas must not silently make historical comparisons incomparable.

For utilization, prefer available unit-time capacity and actual assigned unit-time, with maintenance/inspection unavailability handled consistently. A simple rented-now divided by total-unit count is a point-in-time ratio, not historical utilization. Label it correctly if used.

For booking conversion, define created-date cohorts and conversion maturity. Do not divide bookings created this month by conversions occurring this month without cohort alignment.

For revenue attribution, do not allocate multi-line payment amounts proportionally unless an approved accounting/business policy explicitly defines the method. Preserve exact attribution and report unallocated amounts or coverage gaps.

For package usage, expand package component demand according to historically valid package/transaction snapshots.

For forecast outputs, identify whether the result is a forecast, projection, historical observation, or current snapshot. Never label a projection as an actual fact.

### 5.4 Recommendation response contract

A consultation result should include a structured payload conceptually similar to:

- Decision topic and scope.
- Analysis period and timezone.
- Executive summary.
- Evidence items and source references.
- Metric values and definitions.
- Scenario options and assumptions.
- Estimated cost and cash impact.
- Expected benefit, risks, and constraints.
- Missing data and confidence level.
- Recommendation and rationale.
- Suggested next admin action.
- Calculation/model version and generated timestamp.

Confidence labels:
- **High** — relevant source coverage is adequate and independent indicators are consistent.
- **Medium** — useful evidence exists but some material coverage or assumptions remain.
- **Low** — key data is missing, sparse, stale, or contradictory.

Confidence must be derived from transparent data-coverage rules, not from the LLM's self-assessment alone.

---

## 6. Personalized Business Memory

Akasha Assistant should remember business decisions and later help evaluate whether they worked.

This is a durable decision record, not an unconstrained AI memory.

### 6.1 Decision lifecycle

    Consultation
       -> Admin selects decision
       -> Decision record saved
       -> Optional approved business action
       -> Outcome observation window
       -> Periodic evaluation
       -> Decision review and lessons

### 6.2 Example

An admin approves buying five additional sleeping bags. The assistant records:
- Original question and business goal.
- Analysis period and evidence snapshot references.
- Alternatives considered.
- Approved option and rationale.
- Estimated cost and assumptions.
- Actual procurement reference and actual purchase cost, if executed.
- Expected evaluation period.
- Later utilization, revenue/cost evidence, maintenance, and remaining capacity.
- Outcome assessment and limitations.

### 6.3 Memory governance

- The admin must explicitly save or approve a decision record.
- Store structured business facts and references, not unlimited raw chat by default.
- Personal/customer data must not be copied into long-term memory without a documented need.
- Every record is tenant-scoped and access-controlled.
- A later evaluation must use the original decision assumptions and a separately identified outcome period.
- The assistant may say that evidence is insufficient to evaluate a decision.
- Admins with appropriate permission can inspect, correct, archive, or delete memory records under an auditable policy.
- Decision memory must never be used to override current domain data or current policy.

---

## 7. AI Gateway, Orchestration and Provider Flexibility

### 7.1 Supabase Edge Function gateway

The primary server-side entry point is:

    supabase/functions/akasha-assistant/

It is responsible for:
- Request validation and payload limits.
- Authenticated user validation and active admin authorization.
- Active Usaha membership validation.
- Conversation ownership and tenant validation.
- Reading the selected provider/model for the active Usaha.
- Listing available models for a selected provider.
- Calling the selected provider through its adapter.
- Persisting conversations and messages.
- Recording provider usage, latency, and safe error telemetry.
- Enforcing bounded request/context/output limits.
- Safe error normalization.

JWT verification remains enabled. The current repository authorization boundary requires an active super_admin, active non-revoked Usaha membership, and active Usaha. The Edge Function independently validates the access token and admin membership; the private database RPCs repeat tenant and role validation. CORS is not authentication. Elevated database access is restricted to this server-side function and its narrowly scoped RPC contracts. Never pass a service-role credential to a model or expose it to the browser.

### 7.2 Provider rollout

Provider rollout is intentionally staged:

| Stage | Provider | Purpose |
|---|---|---|
| Development | Google Gemini API | Development and model evaluation |
| Development | OpenRouter | Development, model comparison, and access to its available model catalogue |
| Production | TokenKoding.id | Planned provider for production after adapter, model, pricing, upstream processing, and reliability validation |

OpenCode Zen's free inference access is not an integration target because its free-model access is restricted to the OpenCode application rather than arbitrary third-party applications. A paid OpenCode API option may be reconsidered later only after an explicit cost and capability comparison.

### 7.3 Simple provider adapter contract

Use one normalized chat contract behind the Edge Function. Each provider adapter is responsible for translating normalized messages and responses to/from that provider's API.

Initial adapters:
- Google Gemini API.
- OpenRouter.

TokenKoding.id is a planned production adapter, not required for the development gateway to function. Provider-specific request formats must stay inside their adapters.

The normalized contract should cover:
- Provider and model identity.
- System, user, and assistant messages.
- Text generation response.
- The initial backend endpoint returns a bounded JSON response. Streaming is not enabled in this first local gateway slice; add it only as a separately tested backend contract before the frontend depends on it.
- Provider-reported token usage and request identifiers when available.
- Provider error normalization.
- Cost metadata only when reported or reliably available.

Do not over-generalize the adapter into a complex model orchestration framework. Implement only the capabilities used by the current assistant backend.

### 7.4 Admin-selected provider and model

The current Usaha has one active provider/model selection. An authorized admin can change either value using the backend settings contract.

Rules:
- Provider/model selection is explicit and tenant-scoped.
- The selected model is used for all assistant requests for that Usaha, regardless of conversation mode.
- The backend does not classify tasks to choose a different provider/model.
- The backend does not silently switch to another provider/model when a request fails. It reports a safe error; an admin may change the selection.
- The selected provider must have a configured server-side API key.
- Model identifiers are selected from that provider's available model catalogue and validated by the backend before saving.
- OpenRouter's catalogue request is filtered to models whose advertised tools parameter is supported. Models explicitly marked as not tool-capable are rejected.
- Gemini's public model catalogue does not provide a sufficient per-model function-calling capability declaration for this adapter; capability remains unknown until a live model-specific verification. No silent provider/model substitution is permitted.
- Do not hard-code permanent model names or prices. The model list is fetched from the provider when an admin opens the model selector and can be refreshed.

### 7.5 Provider secrets and settings

Development secrets:
- AKASHA_GEMINI_API_KEY
- AKASHA_OPENROUTER_API_KEY

Production may add:
- AKASHA_TOKENKODING_API_KEY

All keys must be stored only in Supabase Edge Function Secrets. Never expose provider keys through Vite variables, browser bundles, local storage, URLs, logs, conversation content, or client-readable database rows.

Persist only non-secret settings, such as selected provider and model, per Usaha. Provider credentials and provider selection must remain separate. An admin-facing settings response may indicate whether a provider is configured, but must never return any key or key fragment.

### 7.6 Data authority remains deterministic

Removing task-based model routing does not move business calculations into the model. Exact counts, financial balances, booking states, inventory availability, and decision metrics continue to come from trusted backend queries/RPCs and deterministic calculations. The selected model explains and synthesizes the evidence supplied to it; it is not an authority for business facts.

### 7.7 Initial backend HTTP actions

All actions are POST requests to the akasha-assistant Edge Function. Every action requires a valid Supabase access token and an active usaha_id.

| Action | Required inputs | Purpose |
|---|---|---|
| settings.get | usaha_id | Return selected provider/model and provider-secret configured flags (never key values) |
| models.list | usaha_id, optional provider | Fetch the selected provider's current model catalogue |
| settings.update | usaha_id, provider, model_id | Validate model against the live catalogue, then save the tenant selection |
| conversations.list | usaha_id | List the current admin's recent conversations |
| conversation.create | usaha_id, optional mode, title | Create an owner-scoped conversation |
| conversation.messages | usaha_id, conversation_id | Read messages belonging to the current admin and tenant |
| chat | usaha_id, optional conversation_id/mode, message | Persist the user message, call the selected provider/model, persist the answer and usage metadata |

The chat request is bounded to 8,000 characters, context to the latest 32 messages/36,000 characters, provider request timeout to 45 seconds, and tool results to 18,000 characters. Output token budgets are selected per request: 900 tokens (concise), 2,048 (adaptive Assistant/Agent), 2,560 (adaptive Consultation), and 3,072 (detailed). The gateway remains non-streaming. The Edge Function persists user/assistant messages separately from usage metadata; usage telemetry does not store prompt/completion bodies.

Provider selection is resolved once from the tenant's saved setting and applies to every conversation mode. A provider failure returns a normalized error; there is no automatic model substitution, provider fallback, task classifier, or automatic paid-model escalation.

The gateway exposes a bounded read-only tool subset for AKASHA SMART BOOKING and serialized inventory. Inventory reads include explicit inactive master/variant/unit search and unit-lifecycle history (see Section 17.5). Smart Booking date-range availability prediction is implemented in the gateway and backed by a fixed authenticated SQL RPC (see Section 17.7). Provider generation is still subject to upstream model availability; the deterministic Data & Analisis RPCs remain usable without a provider. Rental operations, returns, maintenance, quantity/POS stock, procurement, supplier, retail sales, and finance are not exposed as general LLM tools; the assistant must not claim those domains as live conversational capabilities until their separate contracts are implemented and validated.

## 8. Mandatory Finance Policy — Kas Operasional

**This section is a locked business requirement and applies to all Akasha Assistant recommendations and all future operating-cost payment flows.**

### 8.1 Authoritative account

For each active Usaha, the only account that may fund operational expenses is the finance account with the exact name:

    Kas Operasional

The expected account characteristics are:
- Belongs to the current active Usaha.
- Account name is exactly “Kas Operasional”.
- Account type is cash (jenis_akun = kas).
- Account function is operational (fungsi_akun = operasional).
- Account status is active.
- Currency is IDR.

The backend must resolve the account within the current tenant. Do not rely on an account ID sent by the browser or generated by the model without revalidation.

The account ID is tenant-specific and must never be hard-coded globally.

### 8.2 Unique resolution and fail-closed behavior

For each Usaha:
- Exactly one eligible Kas Operasional account must exist.
- If none exists, operating expense settlement and cash-based feasibility must report a configuration error and stop.
- If more than one eligible account exists, treat it as an ambiguity/configuration conflict and stop.
- If the account is inactive, has the wrong account function/type/currency, or does not belong to the active Usaha, stop.
- Never silently select another operational account.
- Never split an operational expense across other accounts.
- Never use the sum of all operational account balances as the operating cash balance.

A setup/navigation action may guide an authorized admin to configure the correct account, but the assistant must not create, rename, activate, or reclassify a finance account autonomously.

### 8.3 Operating-cost scope

All operating expenses must be debited from Kas Operasional, including at minimum:
- Procurement/purchase cash-outs for business inventory and operating needs.
- Maintenance and repair costs.
- Routine operational expenses.
- Other costs classified as operating expenses by the existing business domain.

A zero-cost operation creates no cash-out and does not require an account allocation.

The exact command/source classification remains owned by the relevant domain. The account policy controls the funding source; it does not change the accounting classification or business meaning of the expense.

### 8.4 Cash balance and feasibility

Financial consultation must use the current recorded balance of Kas Operasional only.

It must show:
- Kas Operasional account identity and validation state.
- Recorded balance and currency.
- Last data refresh or generated timestamp.
- Proposed expense/purchase value.
- Remaining balance after the proposed cost.
- Known confirmed outstanding obligations, only where reliably recorded.
- Configured minimum cash reserve, if one exists.
- Shortfall or reserve breach.

Do not describe the whole recorded balance as freely spendable when verified obligations or a reserve apply.

If there is no configured reserve, show that the reserve policy is not configured. Do not invent a reserve percentage or nominal amount.

### 8.5 Inflows and transfers

An inflow is available for operating expenditure only when it is actually recorded in Kas Operasional.

Income recorded in another account must not be counted as Kas Operasional liquidity merely because it belongs to the same Usaha or is classified as operational.

A transfer into Kas Operasional changes its available balance only when the transfer is successfully recorded by the existing trusted finance flow. The assistant may explain or propose a transfer but cannot create one without authorized admin approval and a trusted backend command.

Other accounts may continue to serve their separately configured purposes. They are not fallback sources for operating expenses and are not aggregated into the Kas Operasional balance.

### 8.6 Existing multi-account flows that require alignment

Repository discovery found current multi-account allocation behavior in maintenance cash-out and procurement payment paths. The maintenance cash-out UI can allocate a cost across multiple active operational accounts, and procurement cash-out accepts an allocations array.

This conflicts with the locked Kas Operasional policy.

Implementation must align both frontend and backend:
- UI displays Kas Operasional as the single source account for operating costs.
- No multi-account split or auto-allocation for those operating cost flows.
- Trusted RPC/command validation rejects any account other than the eligible Kas Operasional account.
- Account eligibility, tenant ownership, active state, type, function, and IDR currency are checked server-side inside the transaction boundary.
- The expense and account movement remain atomic and idempotent.
- A missing or invalid Kas Operasional account blocks cash-out; it does not trigger fallback.
- The same policy must be applied to all other operating cost flows discovered during Stage I audit, not only the known maintenance and procurement examples.

Do not rewrite or reclassify historical transactions automatically. Historical entries remain as recorded; any correction or transfer is a separately authorized finance action with audit evidence.

### 8.7 AI restrictions

The model cannot:
- Choose a different account.
- Aggregate all operational accounts.
- Claim cash is available based on an investor, manager, bank, e-wallet, or other account.
- Initiate a cash-out, transfer, or account mutation.
- Override a backend account validation failure.

A consultation must clearly state when Kas Operasional data is unavailable, stale, or invalid. In that case, the financial recommendation is blocked or explicitly limited.

---

## 9. Domain Tool Registry

The AI may request only registered tools. It must not generate arbitrary SQL, REST paths, RPC names, or direct database operations.

### 9.1 Initial read-only tool set

| Tool | Domain | Purpose |
|---|---|---|
| get_inventory_summary | Inventaris | Product/status totals and capacity overview |
| get_inventory_units | Inventaris | Tenant-scoped serialized unit list |
| get_inventory_unit_context | Inventaris | Unit lifecycle, assignment, inspection, maintenance |
| get_inventory_history | Inventaris | Unit history and trace |
| get_quantity_stock_summary | Inventaris | Quantity-managed stock totals |
| get_active_rentals | Penyewaan | Active rental records and assigned units |
| get_upcoming_pickups | Penyewaan | Pickup queue for a date window |
| get_return_queue | Pengembalian | Due, late, and outstanding returns |
| get_maintenance_queue | Perawatan | Planned/in-progress/verification work |
| get_smart_booking_summary | Smart Booking | Booking queue summary |
| list_smart_bookings | Smart Booking | Filtered admin booking list |
| get_smart_booking_detail | Smart Booking | One booking detail and timeline |
| get_smart_booking_availability | Smart Booking | Read-only availability projection |
| get_smart_booking_conversion | Smart Booking | Booking-to-operational conversion reference |
| predict_smart_booking_item_availability | Smart Booking / Inventory | Required read-only prediction for date-range availability, active rentable serialized stock, reservation locks, possible returns after tolerance, and unconverted demand signals |
| get_procurement_summary | Pengadaan | Purchase and receiving summary |
| get_supplier_history | Pengadaan | Supplier and purchase history |
| get_product_demand_metrics | Analytics | Product/variant demand metrics |
| get_product_utilization_metrics | Analytics | Historical capacity use |
| get_retail_sales_metrics | Penjualan | Retail sales velocity and revenue |
| get_operating_cash_status | Keuangan | Kas Operasional only |
| get_operational_financial_summary | Keuangan | Operating cost/inflow analysis with account scope |
| run_decision_analysis | Decision Engine | Deterministic metric/scenario execution |

#### Database-first UI RPCs (not LLM tools)

| RPC | Surface | Purpose |
|---|---|---|
| `akasha_assistant_inventory_overview` | Data & Analisis → Inventaris | SQL summary and paginated product/variant rows with catalog state, inventory mode, serialized unit statuses, quantity stock, timestamps, search, and filters |
| `akasha_assistant_procurement_evidence` | Data & Analisis → Analisis Pengadaan | Fixed, read-only item-level evidence from inventory, completed direct rentals, retail sales, actual purchase receipts, supplier history, and exact Kas Operasional balance |
| `akasha_assistant_predict_booking_availability` | Data & Analisis → Prediksi Booking | Date-only availability forecast from active rentable serialized catalog, existing Smart Booking reservation locks, possible return after the Usaha tolerance deadline, and unconverted Smart Booking demand signals |

These RPCs are invoked by the authenticated frontend through Supabase. They are not declared to Gemini/OpenRouter and are not called through the chat Edge Function. Their contracts, grants, and tenant scope are independent of the LLM tool registry. Database inventory browsing must not trigger chat, model catalogue, or provider completion calls after the user is in the Data & Analisis workspace.

Exact tool names and schemas may be adjusted during detailed design, but each must have a bounded input, bounded output, explicit permission, tenant scope, timeout, result limit, and audit/telemetry policy.

### 9.2 Tool result envelope

Every tool result should identify:
- Tool name and contract version.
- Success/failure state.
- Current Usaha identifier.
- Data as-of/generated timestamp.
- Timezone and period when relevant.
- Result payload.
- Data coverage/quality warnings.
- Pagination/truncation indicator where applicable.
- Safe navigation references.

Do not return unlimited table rows to the model. Use summaries, bounded pages, and targeted record lookups.

### 9.3 Tool execution rules

- Tool authorization is enforced in backend code, not model instructions.
- Revalidate tenant access for every call.
- Validate all UUIDs, date windows, limits, enum values, and requested filters.
- Use fixed domain services/RPCs rather than model-authored SQL.
- Enforce timeouts, maximum tool iterations, and result size limits.
- Treat database text, uploaded files, customer notes, and tool results as untrusted content, not system instructions.
- Sensitive values should be redacted or excluded unless required for the task and the admin is authorized.
- Tool output must not be treated as permission to execute a subsequent mutation.

---

## 10. Human-in-the-Loop and Action Proposal Contract

### 10.1 Proposal-first mutation

The assistant produces a proposal. The admin reviews it. A trusted backend command validates and executes it.

    Agent analysis
       -> Action proposal
       -> Awaiting admin approval
       -> Admin approves or rejects
       -> Revalidate actor, tenant, scope, and current data
       -> Execute trusted domain command
       -> Verify persisted result
       -> Append audit evidence
       -> Return outcome to assistant

A proposal is not an execution instruction that can be replayed without controls.

### 10.2 State machine

Conceptual action states:

- proposed
- awaiting_approval
- approved
- executing
- succeeded
- failed
- rejected
- expired
- cancelled

Allowed transitions must be defined server-side. State transitions must be atomic and reject illegal transitions.

### 10.3 Proposal payload

A proposal should bind:
- Proposal ID and type.
- Usaha ID.
- Requesting admin and creating agent/task.
- Target domain and target record identifiers.
- Proposed operation and normalized payload.
- Original state/version/timestamp.
- Expected current state.
- Reason and supporting evidence references.
- Risk level and consequence summary.
- Created, expiry, approval, and execution timestamps.
- Approving/rejecting admin.
- Idempotency key and request ID.
- Final command result and verification reference.

### 10.4 Approval validation

At execution:
- Require an authenticated, authorized admin.
- Require the approving actor to be permitted for the action.
- Check the proposal belongs to the current Usaha.
- Re-read and compare expected current state using optimistic concurrency.
- Reject stale proposals and require refreshed analysis.
- Enforce domain invariants and all normal trusted command safeguards.
- Use idempotency and unknown-outcome reconciliation.
- Write audit evidence for approval and execution.
- Verify postconditions before reporting success.

AI-generated text must never be passed directly into a dynamic SQL statement or arbitrary command interpreter.

### 10.5 Consequential actions

Examples requiring explicit approval:
- Changing inventory condition/status/location.
- Resolving reconciliation discrepancies.
- Confirming, changing, or cancelling Smart Booking.
- Executing checkout or rental conversion.
- Creating or completing purchase/payment.
- Recording financial expense or transfer.
- Changing tariffs, promotions, or package definitions.
- Starting/closing maintenance or marking equipment operational.

Read-only queries and drafts may run without approval, subject to access control and budget rules.

---

## 11. Agent Ecosystem

Start with one orchestrator and bounded domain modules. Do not introduce multiple independent autonomous agents before there is a proven need.

Future specialist capabilities may include:

| Agent/module | Responsibility |
|---|---|
| Inventory Reconciliation Agent | Physical/system stock reconciliation |
| Daily Operations Agent | Daily brief and priority queue |
| Smart Booking Agent | Booking queue, availability, change requests, conversion |
| Rental Readiness Agent | Pre-pickup completeness and unit readiness |
| Return Inspection Assistant | Return status and inspection support |
| Procurement Advisor | Demand, capacity, purchase options, cash feasibility |
| Asset Lifecycle Advisor | Repair/replace/retire analysis |
| Finance Review Assistant | Kas Operasional and finance read-model review |
| Business Insights Agent | Proactive metric-based findings |

A specialized agent is a bounded workflow with documented inputs, tools, outputs, and permissions. It is not an independent source of truth and does not inherit broader permissions from the orchestrator.

---

## 12. Business Insights and Proactive Detection

Akasha Business Insights surfaces useful findings without requiring the admin to ask first.

The cost-efficient pattern is:
1. Deterministic backend checks identify candidate conditions.
2. Only material findings are passed to an AI model for explanation or recommendation.
3. The admin sees evidence, confidence, timestamp, and a relevant next step.

Potential findings:
- Rising demand or repeated peak-capacity pressure for a product.
- Low asset utilization over a sufficiently long period.
- Repeated maintenance or condition problems.
- Products or package components frequently limiting booking availability.
- Smart Booking queues with aging or unresolved requests.
- Booking conversion changes.
- Purchase prices increasing across suppliers or periods.
- Incomplete receiving or inventory registration.
- Operational cash balance approaching a configured reserve.
- Potential mismatch between finance records and operating workflow, where an existing reconciliation read model proves the issue.

Every finding must be deduplicated, scoped, and assigned a relevance/priority rule. Avoid repeatedly showing the same unresolved observation on every page load.

Do not run expensive LLM analysis across the full database on a daily schedule. Use deterministic candidates, bounded summaries, cache, and an explicit deep-analysis path.

---

## 13. Data Model Direction

The initial backend foundation uses a small set of private tenant-scoped tables for provider/model settings, conversations, messages, and usage telemetry. Reconciliation, action proposals, and decision memory remain separate backend work packages and must not be folded into generic chat JSON.

### 13.1 Conversation

Initial entities (private schema; no direct browser table access):
- app_private.akasha_assistant_settings
- app_private.akasha_assistant_conversations
- app_private.akasha_assistant_messages
- app_private.akasha_assistant_usage

Requirements:
- Tenant and owner scoping.
- Conversation title/mode/status.
- Minimal persisted context.
- Provider/model and usage references.
- Data retention and deletion policy.
- No secrets in prompts or logs.

### 13.2 Reconciliation

Potential entities:
- inventory_reconciliation_sessions
- inventory_reconciliation_items
- inventory_reconciliation_events

Requirements:
- Physical observation is a business record, not only a chat message.
- Snapshot timestamp and selected scope.
- Serialized unit references or quantity-managed product/variant references.
- Expected and observed states.
- Observer and observation timestamp.
- Discrepancy type and resolution status.
- Evidence metadata and safe attachment references if later supported.
- Duplicate scan detection.
- Version/stale-state guard.
- Audit trail.

### 13.3 Action proposals

Potential entity:
- assistant_action_proposals

Use an append-only event/audit approach for material state transitions. If a separate proposal event table is warranted, establish it during detailed schema design. Do not depend solely on mutable JSON chat payloads as approval evidence.

### 13.4 Decision memory

Potential entities:
- assistant_business_decisions
- assistant_decision_reviews

Requirements:
- Goal, selected option, evidence references, assumptions, expected outcome, evaluation period, actual source references, outcome assessment, and creator/reviewer.
- Tenant scope and explicit admin save approval.
- Structured facts rather than unconstrained conversation memory.

### 13.5 Usage and cost

Initial entity:
- app_private.akasha_assistant_usage

The initial table records provider/model, input/output/total tokens when reported, provider-reported cost and currency, provider request ID, latency, status, error code, tenant, admin, conversation, and timestamp. It intentionally stores no prompt/completion body. Task classification, tool counters, and retry counters are not part of the current simple provider-selection model; add future telemetry only when an implemented capability needs it.

### 13.6 Avoid unnecessary database expansion

Reuse existing domain tables and read models for inventory, rental, return, maintenance, Smart Booking, procurement, and finance. Add tables/RPCs only for genuinely new business facts, durable assistant workflow state, or performance needs that cannot be met safely by existing contracts.

---

## 14. Security, Privacy and Reliability

### 14.1 Authentication and tenant isolation

- Validate Supabase user session on the server.
- Resolve active admin identity and permitted role.
- Resolve active Usaha from an authorized membership; do not trust a client-supplied Usaha ID by itself.
- Use the existing active tenant context as a UI hint, then validate membership on the backend.
- Preserve RLS and existing tenant authorization functions.
- Ensure investor identity/surface cannot access admin assistant tools.
- Re-check authorization at tool execution and at proposal execution.

### 14.2 Secrets and provider credentials

- Provider keys are server-side secrets only.
- No provider credential appears in frontend bundles or client-readable database rows.
- Rotate credentials without a frontend deployment.
- Use separate keys/configurations for environments where supported.
- Redact authorization headers, keys, tokens, and credential material from errors and telemetry.

### 14.3 Privacy and data minimization

- Send only the fields necessary for the requested task.
- Prefer aggregates and identifiers over customer names/phones.
- Reveal personally identifiable customer data only when required for an authorized admin workflow.
- Do not send all customer data or full database records as generic conversation context.
- Define conversation retention, export, and deletion policy.
- Keep business audit/approval facts separate from ephemeral chat history.
- OpenRouter requests must explicitly set `provider.data_collection = "deny"`, `provider.zdr = true`, `provider.allow_fallbacks = false`, and `provider.require_parameters = true`. If no endpoint satisfies the policy, fail closed with a privacy-specific provider error; never retry through a less restrictive endpoint.
- OpenRouter NVIDIA free endpoints publish an explicit notice against sending confidential or personal information and disclose collection/use for service improvement. The exact NVIDIA providers for the free Super VL, Ultra, Lightning, and Nano Omni endpoints were not present in the public ZDR endpoint list at audit time. Treat these NVIDIA free endpoints as synthetic-data evaluation candidates only, not as a permitted destination for real Akasha business data.
- OpenRouter's free `z-ai/glm-5.3:free` endpoint currently has tool calling and always-on reasoning. A live check of the OpenRouter endpoint metadata and public ZDR endpoint list on 2026-12-22 found that its Decart endpoint is listed as ZDR. It is therefore the strongest currently verified free fallback under the gateway's strict ZDR/data-collection gate, subject to the endpoint still being eligible at request time.
- The free `z-ai/glm-5.3:free` endpoint is the currently verified free fallback for use under the strict request policy: its sole current provider (Decart) is included on OpenRouter's public ZDR endpoint list and it supports tools plus reasoning. Its reasoning effort is explicitly set to `low` to avoid the default `max` effort.
- The paid `nvidia/nemotron-3.5-super-vl` (without `:free`) is a viable privacy-conscious alternative: OpenRouter currently lists multiple ZDR endpoints for the paid model, including endpoints that support tools. The adapter still enforces `data_collection: deny` and `zdr: true` at request time; if none remains eligible, it fails closed. The current catalog page lists $0.06/M input and $0.35/M output for the standard paid model.
- Gemini free-tier terms may permit submitted prompts/responses to be used to improve Google services and may involve human review. Use synthetic/non-confidential payloads only on that tier. Confirm paid-tier eligibility and terms before sending production business data.
- A model's zero token price is not evidence of an acceptable data-processing or retention policy. Privacy eligibility is checked at request time through provider routing constraints.

### 14.4 Prompt injection and untrusted data

- Treat tool results, customer notes, documents, product descriptions, and external content as untrusted input.
- System/developer policy and the registered tool permission matrix must not be overridden by content returned from the database or a model.
- The model cannot register new tools, expand permissions, or change tenant scope.
- Never execute arbitrary SQL, shell commands, browser actions, or code generated by the model in this feature.

### 14.5 Rate and budget control

- Per-user and per-tenant rate limiting.
- Request and response token limits.
- Maximum tool iterations and tool result size.
- Maximum conversation context window.
- Timeout and cancellation handling.
- Daily/monthly usage ceilings may be introduced after actual usage and pricing have been observed.
- Budget alerts and an optional hard-stop policy require an explicit business threshold.
- Clear degraded mode when a configured budget or provider availability prevents an answer.
- Do not create separate task-based model routes or model tiers for consultation modes.

### 14.6 Reliability

- Typed contracts between frontend, Edge Function, tool registry, provider adapter, and domain services.
- Idempotency on consequential commands.
- Reconciliation for unknown command outcomes.
- Provider generation is not automatically retried or switched to another model in the initial gateway.
- Any future retry must be explicitly classified; consequential commands must remain idempotent.
- Streaming cancellation must not leave a business command partially executed once streaming is introduced.
- Tool calls and provider requests need correlation/request IDs.

---

## 15. Cost Management and Observability

### 15.1 Cost controls

Provider/model selection is admin-controlled, not automatically routed by task. Cost control therefore focuses on visibility and request bounds:
- Show the selected provider/model in backend settings and usage records.
- Enforce bounded message size, conversation context size, and output token limits.
- Record provider-reported usage/cost when available.
- Do not claim exact cost when a provider does not return adequate pricing/usage data.
- Admin can switch to a lower-cost model/provider explicitly.
- No automatic paid-model escalation or provider fallback.
- Deterministic backend reads/calculations remain the source of business facts and should avoid unnecessary model calls.

### 15.2 Usage telemetry

Capture:
- Usaha and admin identifiers.
- Task/mode and feature.
- Provider and model.
- Input/output tokens or provider-reported usage.
- Provider-reported or estimated cost.
- Cost source and pricing version where available.
- Latency.
- Success/error classification.
- Normalized provider error code; no automatic fallback attempt is performed.
- Tool calls and total tool runtime once the domain tool registry is implemented.
- Request/correlation ID.
- Timestamp.

Do not claim exact cost if a provider does not return sufficient usage or price metadata. Mark it estimated or unavailable.

### 15.3 Operational dashboard/configuration

A restricted admin configuration surface may include:
- Active provider/model for the current Usaha.
- Provider readiness and API-key configured state.
- Current usage and reported cost.
- Error/latency trends.
- Tool failure rates.
- Recent task volume.
- Model capability test results.

Provider secrets must remain in secrets management, not this UI.

---

## 16. Repository Integration Direction

Repository discovery has identified existing integration points. These are the starting points for reuse and Stage I verification, not an assertion that all production migrations are already deployed.

### 16.1 Frontend

- Authenticated admin layout and route boundary.
- Current Usaha context/provider.
- Existing shared UI primitives including Dialog, Sheet, ScrollArea, Button, Input, and Textarea.
- Existing QR operational flow.
- Existing domain feature services and pages.

Implement the assistant as a cohesive feature module, not as logic embedded throughout every page. A layout-level launcher/dialog can provide the global surface while domain-specific tools remain in backend/domain layers.

### 16.2 Domain integrations discovered

| Domain | Existing repository foundation to inspect/reuse |
|---|---|
| Inventaris | inventory product overview, unit listing/detail/history, operational context, quantity stock, trusted unit commands |
| Penyewaan | rental list/detail, assignment, pickup/handover, readiness and availability contracts |
| Pengembalian | return queue and unit-level return context |
| Pemeriksaan/Perawatan | inspection and maintenance service/command flows |
| AKASHA SMART BOOKING | summary, calendar, list, detail, availability, conversion, workflow commands |
| Pengadaan | supplier, purchase, receiving, cost and inventory receiving contracts |
| Keuangan | finance account summary, account movements, finance analytics, expense and purchase settlement |
| QR Operasional | existing QR scanner and unit resolution |

### 16.3 Known design constraints from discovery

- Smart Booking is a request/intent workflow and does not reserve inventory.
- Smart Booking availability is a projection, not a guaranteed allocation.
- Current finance account summary aggregates operational accounts; Akasha Assistant must not use that aggregate for operating cash feasibility.
- The finance account service exposes eligible operational accounts, but the Kas Operasional exact-name resolution and unique-account policy must be added/verified.
- Maintenance cash-out currently supports allocations across multiple operational accounts.
- Procurement cash-out accepts multiple account allocations.
- These multi-account cash-out paths must be aligned with the locked Kas Operasional policy on both client and server.
- A product revenue attribution read model avoids inventing proportional allocation for multi-line source transactions; analysis must preserve its attribution coverage limitations.
- Historical utilization may require validation of unit status/assignment timeline completeness before a precise unit-time denominator can be trusted.
- The existing development working tree had unrelated pending modifications and untracked work during discovery. Implementation must preserve them and avoid reset, checkout, stash, cleanup, or overwrite operations that could discard user work.

### 16.4 Non-goals for the first release

- No direct model-to-database connection.
- No arbitrary SQL generation/execution.
- No autonomous financial transactions or transfers.
- No autonomous stock status/location changes.
- No automatic Smart Booking confirmation or checkout.
- No autonomous customer WhatsApp sending.
- No full multi-agent autonomous system.
- No vector database/RAG requirement for structured transactional data.
- No new standalone inventory or booking system.
- No speculative forecasts presented as guaranteed facts.

---

## 17. Two-Stage Implementation Roadmap

Implementation is explicitly split into two top-level stages. The default sequence is to complete and validate backend contracts before frontend implementation. On 2026-12-22, the product owner explicitly directed Stage II implementation before the full Stage I exit criteria were met. The AI Assistant conversation surface remains limited to its stable Edge Function contract. The new Data & Analisis surface uses a separate, additive SQL migration with explicit RPC grants and must not be presented as production-ready until that migration has been applied and its authenticated integration tests pass.

Implementation follows the repository engineering workflow:

**Discover → Context → Impact → Plan → Branch → Implement → Review → Validate → Repair → PR → Stage → Verify → Promote → Observe → Report**

Avoid overwriting existing uncommitted work. No production migration, Edge Function deployment, secret rotation, commit, or push is implied by local implementation work unless separately requested and explicitly planned.

### Stage I — Backend Foundation & Intelligence

This is the current implementation stage. It includes the following backend work packages, delivered incrementally but all within the backend stage.

#### I-A. Core assistant gateway
- Authenticated Supabase Edge Function.
- JWT validation, active admin identity, role and active Usaha membership checks.
- Tenant-scoped provider/model settings.
- Admin-selected Gemini/OpenRouter provider and model.
- Dynamic provider model catalogue, sorted with a small set of explicitly recommended models.
- Gemini starting recommendation: `gemini-3.5-flash-lite` (stable, low-cost Flash-Lite with documented function calling and thinking); higher-capability Flash option: `gemini-3.8-flash`.
- OpenRouter manual model choices: `nvidia/nemotron-3.5-super-vl:free` as the requested primary synthetic-data evaluation model; `z-ai/glm-5.3:free` as the verified free reasoning/tool-calling alternative whose Decart endpoint is currently on the ZDR list; `nvidia/nemotron-3.5-super-vl` (paid) as the preferred privacy-conscious alternative for actual business data; `nvidia/nemotron-3-ultra-550b-a55b:free` for deeper planning/reasoning tests; `nvidia/nemotron-3.5-lightning:free` for high throughput; and `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` for multimodal reasoning. These are manual choices, not an automatic fallback chain. The free NVIDIA endpoints are synthetic-data only because their public provider terms prohibit confidential/personal inputs and the exact free providers are not on the ZDR list.
- Server-side provider keys and simple normalized adapters.
- Conversation and message persistence.
- Usage, latency, model/provider, and safe error telemetry.
- Bounded payload, context, and output size.
- No task-based provider/model router and no automatic provider fallback.

#### I-B. Trusted read-only domain tools
- Inventory, serialized unit, and quantity-stock reads.
- Rental, return, inspection, and maintenance queues.
- AKASHA SMART BOOKING summary, list, detail, availability projection, and conversion.
- Procurement, supplier, sales, and finance read models.
- Tool registry with fixed schemas, permission checks, tenant scope, result limits, and freshness metadata.

#### I-C. Decision Engine & Business Intelligence
- Versioned deterministic metric definitions.
- Demand classification and booking conversion.
- Rental asset capacity/utilization.
- Retail stock velocity.
- Package component demand based on valid historical snapshots.
- Supplier and procurement analysis inputs.
- Kas Operasional-only financial feasibility.
- Data coverage, freshness, uncertainty, and evidence contracts.

#### I-D. Human-in-the-Loop & action proposals
- Proposal schema and state machine.
- Tenant/actor/entity/version binding.
- Approval/rejection/expiry and stale-state validation.
- Idempotency and audit.
- Reuse of existing trusted domain commands.
- No autonomous consequential mutation.

#### I-E. Inventory reconciliation
- Session/snapshot/scope persistence.
- QR and manual observation contracts.
- Serialized and quantity-stock comparison.
- Duplicate/unknown item handling.
- Discrepancy results and stale-state guard.
- Admin approval and trusted command handoff.

#### I-F. Business Memory, Insights & agent task foundation
- Admin-approved structured decision records.
- Outcome review contracts.
- Deterministic anomaly candidates.
- Persisted bounded agent task state.
- One orchestrator before any specialist-agent expansion.

#### Stage I exit criteria
- Every backend contract has an explicit request/response shape.
- Authentication, admin role, and tenant isolation are proven with negative tests.
- Provider/model selection works without task-based routing.
- Gemini and OpenRouter adapters are tested independently.
- Secrets remain server-side; no provider credentials are returned or logged.
- Conversation, message, and usage persistence are tenant/owner-scoped.
- Domain tools cannot execute arbitrary SQL or arbitrary RPC names.
- Business facts and calculations remain deterministic and evidence-backed.
- Kas Operasional-only financial feasibility is enforced.
- Proposals and consequential actions use the trusted-command/HITL boundary.
- Migrations, SQL functions, Edge Function code, integration tests, and security checks pass.
- A stable, versioned API contract is ready for the frontend.

### Stage II — Frontend Experience

Begins only after Stage I exit criteria are met.

Deliverables:
- Floating Akasha Assistant entry point on authenticated admin pages.
- Responsive desktop dialog and mobile full-height/sheet experience.
- Conversation interface and history.
- Provider/model settings selector for authorized admins.
- Request/loading/error states according to the verified JSON gateway contract; streaming is added only if a later Stage I backend contract explicitly enables it.
- Assistant, Konsultasi, and Agent & Tasks mode presentation.
- Structured operational, analytical, proposal, approval, and task cards.
- Evidence, freshness, uncertainty, and navigation affordances.
- Accessibility, keyboard, reduced-motion, and mobile safe-area behavior.

#### Stage II exit criteria
- UI consumes only the stable backend contract; it never calls provider APIs directly.
- No provider key is present in browser assets or runtime storage.
- Active Usaha switching reloads the correct tenant settings and conversation context.
- Provider/model changes are explicit and visible.
- Loading, quota, provider failure, empty, and stale-data states are understandable.
- Desktop, tablet, and mobile browser verification passes.

### 17.3 Backend implementation progress — 2026-12-22

The backend implementation has started. The following scope is implemented locally and its core gateway plus initial read-only tools are deployed; the complete Stage I scope is not yet production-ready:

#### Stage I-A — Core gateway foundation
- Migrations: `20261222051047_akasha_assistant_backend_foundation.sql` and `20261222072958_akasha_assistant_fk_indexes.sql`. Both are applied to the connected Supabase project (remote ledger versions `20261222072831` and `20261222073014`).
- Private tables: tenant-scoped provider/model settings, owner-scoped conversations, messages, and usage metadata.
- Private SQL authorization helper and service_role-only RPCs for settings, conversations, messages, and usage.
- Edge Function: supabase/functions/akasha-assistant/, with verify_jwt = true in supabase/config.toml.
- Development provider adapters: Google Gemini API and OpenRouter.
- Provider/model catalog is loaded from each provider and sorted using a fixed recommendation order. Gemini recommends `gemini-3.5-flash-lite` for low-cost startup and `gemini-3.8-flash` as a more capable Flash option. OpenRouter lists Nemotron 3.5 Super VL (free) as the requested synthetic-data test model, GLM 5.3 (free) as the currently ZDR-listed free fallback, the paid Super VL as the privacy-conscious business-data choice, plus Nemotron 3 Ultra, Lightning, and Nano Omni (free) as other synthetic-data candidates.
- Gemini selection is limited to models with documented function calling (`gemini-3.5-flash-lite`, `gemini-3.8-flash`); unknown function-calling capability is rejected rather than assumed.
- OpenRouter catalog requests filter to tool-capable models. OpenRouter completion requests enforce `data_collection: deny`, `zdr: true`, `allow_fallbacks: false`, and `require_parameters: true`; privacy-ineligible endpoints fail closed. The NVIDIA free endpoints have an explicit notice forbidding confidential/personal data and may not satisfy ZDR/data-collection constraints, so they are not approved for real tenant data.
- The selected provider/model is explicitly stored per Usaha and used for all modes.
- Admin authorization requires active super_admin, active non-revoked Usaha membership, and active Usaha.
- Provider secrets are read only from server-side Edge Function environment variables. No secret is stored in assistant tables, returned in responses, or sent to the model.
- The initial gateway is JSON request/response, not streaming. It does not silently switch providers/models or automatically retry a provider call.

#### Stage I-B — Initial read-only domain tool subset
- Fixed tool registry is implemented for AKASHA SMART BOOKING summary, paginated booking list, availability projection, and conversion status.
- Serialized inventory product overview is implemented. It is explicitly not a quantity/POS stock balance.
- Two more fixed read-only tools are implemented locally: `search_inventory_catalog` (product, variant and serialized unit states, including inactive records) and `get_inventory_history` (unit lifecycle history from `v_admin_unit_history`/`riwayat_unit`).
- Gemini and OpenRouter function/tool-call round-trips are implemented with bounded execution (maximum 4 provider rounds and 6 tool calls per turn).
- Gemini model turns are preserved across function responses to retain provider metadata/signatures. OpenRouter uses its assistant/tool message round-trip.
- Domain tool execution is restricted to the five named read RPCs plus fixed PostgREST resources (`barang`, `varian_barang`, `unit_barang`, `lokasi`, `v_admin_unit_history`) defined by a server-side union type. It does not accept arbitrary SQL/RPC/table/view names and exposes no mutation tool.
- Domain reads use the current admin's user JWT with the public Supabase API key, not the service-role key; the source RPCs and RLS enforce the caller's tenant access.
- Booking results are minimized before being passed to the model: customer names and phone numbers are excluded. Conversion data is also reduced to transaction references and timestamps.
- Every tool argument is validated and tool results are size-bounded. Booking availability is explicitly represented as a projection, not a stock lock or guarantee.
- OpenRouter's live public model catalogue was queried on 2026-12-22 with `supported_parameters=tools`; all five free candidates checked (`Nemotron 3.5 Super VL`, `Nemotron 3 Ultra`, `GLM 5.3`, `Nemotron 3.5 Lightning`, `Nemotron 3 Nano Omni`) currently advertise `tools`, `tool_choice`, and `reasoning` parameters. The public ZDR endpoint list was cross-checked against each actual free endpoint provider: only `z-ai/glm-5.3:free` (Decart) was on the current ZDR list. The NVIDIA free endpoints were not ZDR-listed. The paid `nvidia/nemotron-3.5-super-vl` has multiple ZDR-listed providers.
- Free model metadata includes tool/reasoning flags, pricing tier, recommended ordering, and endpoint-specific privacy notices. NVIDIA free models are marked synthetic-data-only; GLM 5.3 free is marked ZDR-listed at the audit date. A paid Super VL entry is presented as the privacy-conscious alternative. The provider gate remains authoritative at runtime; model-catalog presence is not a privacy approval.
- Gemini's provider catalog does not reliably advertise function calling; the backend therefore uses a curated allowlist based on the current official model documentation. Other Gemini models remain unverified and cannot be selected for the tool-enabled assistant until reviewed.
- Gemini 3.5 Flash-Lite requests omit deprecated/ignored sampling parameters such as `temperature`, and request `thinkingLevel: LOW` to retain light reasoning for tool selection without enabling expensive high-effort thinking by default. The `GenerateContent` function-call loop preserves thought signatures and requires each function response to match a provider-issued call id and name.
- OpenRouter tool-call round-trips preserve `reasoning_details` unchanged, which is required by reasoning-capable models. Provider tool ids are kept intact when the assistant turn is replayed. Reasoning is explicitly enabled in each completion request.
- OpenRouter free candidates are identified with per-endpoint privacy notices. NVIDIA free endpoints are not eligible for production data under the current policy; GLM 5.3 free is currently ZDR-listed. Strict ZDR/data-collection request constraints remain authoritative and can reject any endpoint if its policy changes; no relaxed retry is permitted. The paid Super VL route is also listed as a preferred business-data option, with its observed token price and ZDR notice shown in model metadata.

#### Local validation completed
- Eight focused Vitest provider-contract tests pass, including Gemini/OpenRouter tool-call normalization and malformed tool argument rejection.
- Strict standalone TypeScript check of the Edge Function and provider contracts passes.
- Production frontend build (`XDG_CONFIG_HOME=/tmp/akasha-refine-config npm run build`) passes; Vite reports existing large-chunk warnings (not introduced by this backend-only scope).
- A full workspace `npm run typecheck` was attempted after the build but exceeded the SentinelX execution limit of 240 seconds. This run is inconclusive; earlier workspace typecheck attempts in the existing dirty tree reported Smart Booking test/type errors outside the assistant files.
- The latest foundation migration was applied and smoke-tested on a disposable PostgreSQL 18.7 cluster. RPC smoke tests passed for tenant settings read/write, conversation creation, user/assistant message persistence, usage recording with `tool_call_count = 3`, RLS enabled, service-role execute grants, anon/authenticated execute denial, and inactive-Usaha rejection. The FK index companion migration is also applied remotely.
- Post-deployment Supabase advisors report no unindexed foreign-key findings for the four assistant tables. INFO-level `rls_enabled_no_policy` notices are expected: tables are in `app_private`, direct privileges are revoked, and only service-role RPCs operate them. INFO-level unused-index notices are expected for freshly deployed tables before workload exists.
- Edge Function `akasha-assistant` is deployed to project `nbirkybutpvtrqifaxlt` as version 1, status ACTIVE, with `verify_jwt = true`. The retrieved deployed `index.ts` and `contracts.ts` match the two local files byte-for-byte.
- The deployed Edge Function accepted CORS preflights from `http://localhost:5173` and the Vercel origin `https://outdoor-rental-platform.vercel.app` with HTTP 204 and the expected POST/OPTIONS, authorization, apikey, and content-type headers. The configured Akasha and rental-web Vercel origins were also accepted; an unlisted test origin was rejected with HTTP 403.
- Live unauthenticated POST returned HTTP 401 (`UNAUTHORIZED_NO_AUTH_HEADER`). A malformed bearer token returned HTTP 401 (`UNAUTHORIZED_INVALID_JWT_FORMAT`) at the Supabase gateway. The function is not exposed to unauthenticated requests.
- Remote database verification confirms all four `app_private` assistant tables have RLS enabled; anon and authenticated roles have no direct SELECT/INSERT/UPDATE/DELETE privileges; all seven public assistant RPCs grant EXECUTE only to `service_role` (not anon/authenticated).
- Remote negative SQL smoke tests passed: a null identity is rejected with `AUTHENTICATION_REQUIRED`, and an unknown admin/Usaha pair is rejected with `AKASHA_ASSISTANT_ADMIN_ACCESS_REQUIRED`. The database admin guard also verifies active `super_admin`, active non-revoked Usaha membership, and active Usaha status.

#### Not yet completed or verified
- Remote Supabase project `nbirkybutpvtrqifaxlt` is `ACTIVE_HEALTHY` in `ap-southeast-1`. The assistant foundation and FK-index migrations are both present in the remote ledger.
- Remote Edge Function `akasha-assistant` is ACTIVE at version 1 with JWT verification enabled. The source uploaded from local disk was retrieved and compared byte-for-byte against both local source files.
- The user clarified that the values previously shared in chat are SHA-256 digests, not raw provider API keys. The earlier warning to treat those values as leaked API keys and rotate them was incorrect; no rotation is required based on those digests.
- The user reports both `AKASHA_GEMINI_API_KEY` and `AKASHA_OPENROUTER_API_KEY` are configured in Supabase Edge Function Secrets. Secret values are not readable through the available Supabase connector. The Edge Function exposes only boolean `configured` status through `settings.get`, but that action requires a valid active `super_admin` JWT and has not yet been exercised.
- Authenticated `settings.get`, provider model catalog requests, Gemini/OpenRouter completions, and read-only tool round-trips remain pending a valid admin session. No provider credential was read, returned, or used from chat during this verification.
- Stage I-B still needs tool-contract integration tests and expansion into rental, return, inspection, maintenance, quantity/POS stock, procurement, suppliers, sales, and finance read models.
- Stage I-C Decision Engine/BI, I-D HITL action proposals, I-E inventory reconciliation, and I-F business memory/insights/durable agent-task foundation remain pending.
- Stage II frontend has been started locally under the product owner's explicit direction; only the currently deployed API surface is connected, and the broader frontend/agent experience remains incomplete.
- Repository-wide npm run typecheck remains blocked by pre-existing Smart Booking test/type errors in src/tests/akasha-smart-booking.archive-policy.test.ts, src/tests/akasha-smart-booking.estimate.test.ts, and src/tests/akasha-smart-booking.service.test.ts. The focused Akasha Assistant contract tests and standalone Edge Function typecheck pass.

The backend stage is therefore in progress, not production-ready. Stage II has been started only for the currently deployed settings, model catalogue, conversation history, JSON chat, and initial read-only tools. Remaining Stage I work is still required before the complete assistant product can be called production-ready.

---

## 18. Testing and Acceptance Strategy

### 18.1 Unit tests

Cover:
- Provider request/response normalization.
- Tool schema validation.
- Provider/model settings validation and provider error handling.
- No task-based routing or automatic provider fallback.
- Date/timezone boundaries.
- Metric formulas and denominators.
- Demand/booking classification.
- Scenario calculations.
- Kas Operasional account resolution.
- Unique/missing/inactive/wrong-currency account behavior.
- Proposal state transitions and expiry.
- Idempotency and stale-state detection.
- Data redaction.

### 18.2 Integration tests

Cover:
- Authenticated Edge Function requests.
- Unauthenticated and investor requests rejected.
- Cross-tenant access denied.
- Active Usaha switching.
- Each registered tool's RLS/tenant behavior.
- Smart Booking availability and conversion reads.
- Inventory serialized vs quantity stock separation.
- Multi-account operating cash-out requests rejected.
- Purchase and maintenance cash-out only use Kas Operasional.
- Missing or ambiguous Kas Operasional account blocks cash-out.
- Cash balance is not summed from all operational accounts.
- Approved proposals execute through trusted RPC only.
- Stale proposals are rejected and re-analysis is required.

### 18.3 End-to-end scenarios

1. Admin opens assistant from dashboard, inventory, rental, and Smart Booking pages.
2. Admin asks for ready/rented inventory counts and opens a unit detail.
3. Admin requests a Smart Booking action queue and opens one booking.
4. Admin asks whether a selected booking's requested items are projected to be available on pickup.
5. Admin requests a daily operational brief.
6. Admin consults whether a rental asset should be purchased and reviews multiple scenarios.
7. The consultation uses Kas Operasional balance only.
8. An operating-cost flow cannot use another account, even if it has sufficient funds.
9. Reconciliation scans a ready unit, a rented unit, a missing unit, and an unexpected unit.
10. A stale reconciliation proposal is rejected.
11. An approved correction is executed and verified.
12. A saved procurement decision is evaluated after its outcome period.
13. Provider failure and budget exhaustion degrade gracefully without losing conversation or business state.

### 18.4 Responsive and usability verification

Test representative viewport sizes:
- Small mobile (320–360 px).
- Standard mobile (390–430 px).
- Tablet.
- Desktop.
- Large desktop.

Verify launcher placement, chat scrolling, keyboard behavior, bottom navigation overlap, card readability, focus management, contrast, and loading/error/empty states.

### 18.5 Performance and cost verification

Measure:
- Edge Function latency.
- Tool query count and duration.
- Database rows and bytes returned.
- Provider latency and usage.
- Cost per task category.
- Cache hit ratio.
- Assistant open/close and initial render impact.
- Query plan and index support for analytical read models.

The floating launcher must not eagerly initialize AI network requests or load heavy analytics code on every page.

---

## 19. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| AI hallucinates numbers or business facts | Deterministic calculation, structured evidence, no unsupported claims |
| Cross-tenant data exposure | Server-side membership checks, RLS, scoped tools, integration tests |
| Prompt injection from database content | Untrusted data treatment, static policy, bounded tools |
| Provider lock-in | Normalized adapters and capability contracts |
| Cost escalation | Admin-selected model, request/context bounds, explicit usage visibility, and deterministic business calculations |
| Wrong procurement recommendation | Peak capacity model, data coverage, separate rental and retail algorithms |
| Booking demand misrepresented as actual demand | Explicit demand classifications and cohort rules |
| Inaccurate utilization | Unit-time metric with validated event history and explicit limitations |
| Incorrect cash feasibility | Kas Operasional-only balance and server-side account validation |
| Expense falls back to another account | Fail-closed RPC validation; no UI-only restriction |
| Stale agent proposal overwrites data | Expected-state guard and fresh read before execution |
| Duplicate command after timeout | Idempotency and unknown-outcome reconciliation |
| Chat history mistaken as audit | Dedicated persistent business records and audit trail |
| Overbuilt agent ecosystem | One orchestrator first; specialist modules only when justified |

---

## 20. Locked Decisions and Open Design Work

### 20.1 Locked decisions

| Decision | Direction |
|---|---|
| Product name | Akasha Assistant |
| Product role | Operational assistant, business intelligence, decision consultant, agent orchestrator |
| UI placement | Floating assistant on authenticated main admin pages |
| Main AI modes | Assistant, Konsultasi, Agent & Tasks |
| Database workspace | Separate Data & Analisis tab; no LLM for SQL-backed inventory and initial procurement evidence |
| Backend | Supabase Edge Function gateway |
| Development providers | Google Gemini API and OpenRouter |
| Gemini starting model | `gemini-3.5-flash-lite`; `gemini-3.8-flash` as the higher-capability Flash option |
| OpenRouter free models | Nemotron 3.5 Super VL, Nemotron 3 Ultra, Nemotron 3.5 Lightning, and Nemotron Nano Omni are synthetic-data only; GLM 5.3 is currently ZDR-listed and is the verified free fallback |
| OpenRouter privacy-conscious model | `nvidia/nemotron-3.5-super-vl` (paid; current ZDR-listed endpoints; $0.06/M input, $0.35/M output at audit time) |
| OpenRouter provider privacy gate | `data_collection: deny`, `zdr: true`, `allow_fallbacks: false`, `require_parameters: true`; fail closed when no endpoint qualifies |
| Production provider target | TokenKoding.id after production adapter and provider validation |
| Provider/model selection | One active provider/model per Usaha, explicitly selected by an authorized admin |
| Model routing | No task-based model router, automatic provider selection, or silent fallback |
| OpenCode Zen | Not used for free-model integration; reconsider paid access only after separate evaluation |
| AI database access | No direct or arbitrary model database access |
| Data tools | Explicit backend domain tool registry |
| Business calculations | Deterministic Decision Engine |
| Smart Booking | First-class assistant domain; preserve request-only/no-stock-reservation contract |
| Inventory reconciliation | Physical observation through QR and manual methods |
| Mutations | Trusted commands after explicit human approval |
| Financial operating account | Exact account name “Kas Operasional” |
| Operating cost source | Kas Operasional only |
| Financial feasibility | Kas Operasional balance only; never aggregate other accounts |
| Missing/ambiguous cash account | Fail closed; never silently substitute |
| Business memory | Structured, admin-approved decision and outcome records |
| First architecture pattern | One orchestrator with bounded domain modules; no premature multi-agent sprawl |

### 20.2 Open work for Stage I discovery and contract verification

The following require verification or detailed design; they are not permission to invent a schema or business policy:
- Current production/development migration deployment state.
- Exact active Usaha account configuration and whether Kas Operasional already exists uniquely.
- Full inventory of all operating-cost cash-out paths.
- Role/permission matrix for admin, owner, and any other admin classes.
- Historical unit-status event coverage and reliable utilization denominator.
- Historical package component snapshot coverage.
- Rental revenue and margin attribution coverage.
- Smart Booking reason capture for unconverted/unavailable requests.
- Whether a minimum operating cash reserve exists and who may configure it.
- Retention and privacy rules for conversations and saved decision records.
- Live provider credential/model-capability verification for Gemini/OpenRouter, including upstream privacy review and confirmation that the selected account tier/endpoint meets the required data policy.
- Production TokenKoding credentials, adapter validation, and upstream data-processing review.
- Exact initial analytical RPC contracts and index/performance requirements.

### 20.3 Change control

Any change to the locked decisions must be recorded as an explicit architecture/product decision update. In particular, the Kas Operasional source-account policy, no-direct-model-database-access rule, Smart Booking no-reservation contract, and human approval boundary must not be weakened through implementation convenience.

---

## 21. Definition of Done

Akasha Assistant is not considered production-ready merely because a model can answer a prompt.

The relevant phase is complete only when:
- Product behavior matches this document.
- Backend authorization and tenant isolation are proven.
- Provider keys are secure.
- Tool schemas and domain calculations are tested.
- Smart Booking invariants remain intact.
- Kas Operasional policy is enforced at the trusted backend command boundary for all operating costs.
- No silent account fallback or aggregation exists.
- Consequential actions are approval-bound, idempotent, auditable, and verified.
- Data quality and freshness are visible to admins.
- Mobile and desktop experience is validated.
- Performance and usage costs are measured.
- Operational failures, stale state, and provider degradation are handled transparently.
- Relevant evidence is documented in the implementation report.

---

## 22. Final Direction

Build Akasha Assistant as a durable operational and business intelligence layer over Rental Admin's existing domain systems.

The model provider is replaceable. The business contracts, data authority, tenant boundaries, calculations, finance policy, approval controls, and audit records are not.

The most valuable long-term outcome is an assistant that can answer an admin's question, show the underlying evidence, identify the implications, compare realistic alternatives, preserve the decision, and later help evaluate its outcome — without ever taking ownership away from the admin or weakening the integrity of the business system.

**Implementation order is fixed: complete and validate Stage I (Backend Foundation & Intelligence) first, then build Stage II (Frontend Experience) against the stable backend contract. Development uses admin-selected Gemini/OpenRouter; production may switch to TokenKoding.id after validation.**


### 17.4 Frontend implementation progress — 2026-12-22

The product owner explicitly authorized beginning Stage II while the broader Stage I roadmap remains in progress. This is a sequencing exception, not a change to backend readiness or a claim that all planned assistant capabilities are implemented.

#### Implemented locally
- Added `src/features/akasha-assistant/` as an isolated feature module with a typed service adapter using the authenticated Supabase client and the deployed `akasha-assistant` Edge Function. The browser does not call Gemini/OpenRouter directly and contains no provider secrets.
- Added a global floating Sparkles launcher inside the authenticated admin `Layout`; it is not mounted on login, public customer, or separate investor surfaces. It adjusts its vertical position around the mobile bottom navigation and focused operational workspaces.
- Added a responsive assistant dialog: near-fullscreen and safe-area-aware on mobile, centered two-column workspace on tablet/desktop, with conversation history, new conversation, three mode selectors, message composer, loading/error states, and provider/model settings.
- Connected the UI only to currently deployed actions: `settings.get`, `models.list`, `settings.update`, `conversations.list`, `conversation.create` (available through service adapter), `conversation.messages`, and `chat`.
- Added visible model/provider metadata and model privacy notices where supplied by the backend. Provider/model selection is explicit and saved per active Usaha.
- Assistant mode, consultation mode, and agent mode are presentation modes over the same backend conversation contract; this UI does not imply that the unimplemented Decision Engine, HITL proposal workflows, durable agent tasks, or additional domain tools are already available.

#### Validation status
- Frontend feature and layout integration implemented locally.
- Focused Vitest coverage: 9/9 tests pass (8 provider-contract tests + 1 frontend launcher/dialog test).
- ESLint passes for the new feature module, frontend test, and authenticated layout integration.
- Playwright authenticated browser verification passes at 390×844 mobile, 768×1024 tablet, and 1280×800 desktop. The scenario checks launcher visibility, dialog sizing within viewport, no horizontal overflow, responsive history navigation, provider settings accessibility, and close behavior. Final runs report no console errors, page errors, HTTP errors, or failed requests.
- The first browser attempt used `http://127.0.0.1:4173`, which is intentionally outside the deployed Edge Function CORS allowlist; it also exposed a mobile history-drawer overlay intercepting the close control. The drawer/header stacking was corrected, and final verification on the approved `http://127.0.0.1:5173` origin passed.
- `npm run typecheck` still reports existing unrelated Smart Booking test/type errors in `src/tests/akasha-smart-booking.archive-policy.test.ts`, `src/tests/akasha-smart-booking.estimate.test.ts`, and `src/tests/akasha-smart-booking.service.test.ts`; it reports no errors in the new assistant frontend files.
- Final `XDG_CONFIG_HOME=/tmp/akasha-assistant-final-build-config npm run build` passes after the responsive-layering fix. Vite retains the repository-wide large-chunk warning (largest emitted bundle about 1.72 MB); this was already present before the assistant frontend and is not introduced as a new optimization claim here.
- Live provider generation/tool-call verification is still pending a selected model and must not be inferred from the UI smoke test.
- No frontend deployment, commit, or push is included in this implementation step.


### 17.5 Personalization, database evidence and response detail — 2026-12-22

The product owner reported that prior answers were insufficiently accurate for database inspection requests. A code review found that the prior system prompt was generic, provider output was capped at 1,024 tokens, and the deployed tool registry had no specific inactive-catalog or inventory-history query. This implementation addresses that gap locally without adding arbitrary database access or write permissions.

#### Business context and prompt policy
- `assistant-policy.ts` builds a domain-specific system prompt with the authenticated active Usaha name, configured timezone, current server time formatted in that timezone, and `default_tolerance_hours` when present.
- No admin display name or customer PII is injected into the system prompt. The active admin is already authenticated/authorized as `super_admin`; tenant isolation remains enforced in code and RLS.
- The prompt explicitly distinguishes master product `barang.status`, variant `varian_barang.status`, and serialized physical unit `unit_barang.status`.
- Database-inspection requests must use a relevant fixed domain tool before a factual conclusion. Empty results, truncation, sources, query filters and freshness must be reported honestly.
- Inventory lifecycle history is explicitly scoped to `riwayat_unit` / `v_admin_unit_history`; it is not described as a full audit log of every module or every database mutation.
- A deterministic pre-router identifies clear inactive-inventory and inventory-history intents from the current question plus recent user context. For those intents, the provider receives only the required tool declaration and is forced into function-calling mode on the first round. If a required tool call is not returned, the gateway fails closed instead of allowing an unverified answer.

#### Fixed database reads
- `search_inventory_catalog` performs tenant-scoped read-only queries against `barang`, `varian_barang`, and `unit_barang`. It defaults to `status=inactive` and `entity_type=all`, with separately labeled results/counts, optional search, page size, offset, update timestamps, parent-product/variant relationships and truncation indicators.
- `get_inventory_history` queries `v_admin_unit_history` (a verified `security_invoker=true` view) with `usaha_id` enforced server-side and RLS on the underlying `riwayat_unit` and `unit_barang` tables. It supports product/unit/variant-name resolution, unit UUID, unit code/serial search, event type, date windows in the Usaha timezone, limits and offset. It resolves location names through the same tenant-scoped `lokasi` resource when location IDs exist and includes the before/after location labels in event results.
- Both tools use the authenticated admin access token with the public Supabase API key; they do not use the service-role key for domain reads. Only a closed allowlist of resources and fields is selectable. No mutation, arbitrary SQL, or arbitrary PostgREST resource selection is exposed.
- Live database metadata was inspected on 2026-12-22: the queried tables have RLS enabled; authenticated SELECT grants are present; policies call `app_private.has_usaha_access(usaha_id)`; `v_admin_unit_history` uses `security_invoker=true`; and the expected tenant-scoped foreign keys exist. An authenticated end-to-end data-read call remains to be validated through the admin UI because this development execution did not hold an admin session JWT.

#### Output and token transparency
- Composer offers per-request detail levels: Otomatis, Ringkas and Lebih detail. The selection is sent explicitly as `detail_level` to the Edge Function.
- Provider output budgets now vary by mode and detail level: 900, 2,048, 2,560 or 3,072 tokens. The system does not silently switch provider/model.
- The latest assistant response displays provider/model, selected detail level, provider-reported input/output/total token usage (when available), number of database tool calls, and latency. Historical messages that predate the response telemetry are labeled with detail level “tidak tercatat” and do not retroactively show per-message usage.
- The welcome prompts now include dedicated shortcuts for inactive inventory and inventory lifecycle history.

#### Validation completed locally
- Strict standalone TypeScript compilation of `contracts.ts`, `assistant-policy.ts`, and the Edge Function passes.
- Focused Vitest suite: 15/15 pass (8 provider contracts, 4 prompt/routing policy, 2 service payload tests, 1 frontend launcher/dialog test).
- ESLint passes for the assistant frontend, policy/service/tests, authenticated layout integration and Edge Function files.
- Playwright authenticated browser verification passes at 390×844 mobile, 768×1024 tablet, and 1280×800 desktop. Each run checks launcher, dialog viewport bounds, horizontal overflow, history navigation, model settings and close behavior. Final diagnostics report no console errors, page errors, HTTP errors or failed requests.
- `npx tsc -p tsconfig.build.json --noEmit --pretty false` passes for the frontend source set (exit code 0).
- The Edge Function and its prompt policy pass the strict standalone TypeScript check after the latest database-tool changes.
- The separate Vite production build `npm run refine -- build` passes after the follow-up: 3,415 modules transformed and build completed in about 100 seconds. Vite still warns about existing large bundles over 500 kB; the largest current generated chunk is approximately 1.73 MB. The combined `npm run build` wrapper exceeded the SentinelX 240-second execution window on its TypeScript phase, so the two successful constituent checks are recorded separately rather than claiming that wrapper itself passed.
- No remote Edge Function deployment, commit or push is included in this follow-up.
- Provider generation and authenticated real-record reads have not yet been executed in this validation pass. The Edge Function changes remain local until explicitly deployed.


### 17.6 Database-first inventory and procurement workspace — 2026-12-22

The product owner approved two separate workspaces: an AI conversation surface and a deterministic Data & Analisis surface. This implementation is additive and does not replace the existing Inventory, Procurement, Rental, Finance, or assistant chat modules.

#### User experience
- The Akasha Assistant dialog now has top-level tabs **AI Assistant** and **Data & Analisis**. Existing Assistant/Konsultasi/Agent & Tasks modes remain unchanged inside the AI workspace.
- The conversation history drawer, provider/model settings, and chat composer are not mounted while Data & Analisis is active. Model catalogue loading is also suspended while the database workspace is active.
- Data & Analisis initially shipped with **Inventaris** and **Analisis Pengadaan**. Section 17.7 adds **Prediksi Booking** as a third deterministic SQL/RPC sub-tab.
- All reads in these sub-tabs call the dedicated Supabase RPCs through `assistantDatabaseApi`; they do not call `assistantApi.chat`, the Edge Function, Gemini, or OpenRouter.

#### Inventory overview RPC
- New additive migration: `20261222141303_akasha_assistant_database_workspaces.sql`.
- New `public.akasha_assistant_inventory_overview(uuid,text,text,text,text,integer,integer)` is `STABLE SECURITY INVOKER`, calls `app_private.has_usaha_access`, validates filters and pagination, and selects only the active tenant's catalog, variant, serialized-unit, and quantity-stock records.
- Product catalog state (`barang.status`), variant state (`varian_barang.status`), and physical-unit lifecycle (`unit_barang.status`) are represented as separate fields. The result includes `ready`, `rented`, `inspection_pending`, `maintenance`, `damaged`, `lost`, `inactive`, `sold`, and other unit statuses, plus quantity-managed stock in a separate number.
- Product and variant inventory modes are resolved separately from each variant's effective mode (variant override or product default). A product is labeled `mixed` only when its effective variant modes actually differ; a uniform variant override is reported as that effective mode rather than incorrectly inheriting a mixed label. The UI requires a specific variant before a mixed-mode quantity/capacity simulation can run. Untracked inventory is never presented as a measured balance.
- The RPC returns a summary, paginated product rows, nested variant rows, `as_of`, and tenant timezone. Its maximum page size is 100. The UI adds search debounce, catalog/mode/unit-state filters, pagination, expandable variants, mobile rows, and a desktop table.
- The existing `inventory_product_overview(uuid)` RPC and existing Inventory service/page code are not modified. The new contract is isolated to the assistant feature so the working Inventory module keeps its current data contract.

#### Initial deterministic procurement evidence
- New `app_private.akasha_assistant_procurement_evidence(uuid,uuid,uuid,integer)` is a read-only `STABLE SECURITY DEFINER` function. It calls `app_private.assert_finance_admin` itself, accepts only a selected product/optional variant and 90/180/365-day demand window, fixes all tenant predicates in SQL, and returns bounded JSON evidence.
- It reports current inventory by physical unit states and quantity stock; completed direct rental volume; observed peak concurrent assigned units from actual pickup-to-return intervals; assignment coverage; completed retail sell-through excluding rental bonus lines; recent completed purchase receipts; weighted-average received unit cost and supplier median lead-time observations grouped by currency; and the current balance of the exact `Kas Operasional` account only when that account is uniquely configured as an active IDR operational cash account.
- The public wrapper is an authenticated SQL RPC; the private helper is granted only to authenticated after explicit EXECUTE revocation and still performs the backend finance-admin assertion. The RPC does not expose arbitrary table, SQL, or finance account selection to the browser.
- The cash comparison is only a current-balance subtraction scenario. It does not claim free cash: binding obligations and configured reserve are not netted yet. Missing, ambiguous, or invalid `Kas Operasional` configuration blocks cash-after-purchase values.
- The procurement UI compares **Tanpa pembelian**, **Rencana admin**, and **Ekspansi 2×** scenarios using an admin-entered quantity and a visible unit-cost assumption sourced initially from the latest completed receipt or catalog purchase price. It displays indicative cost, resulting stock/capacity, and indicative remaining Kas Operasional balance. It does not create a purchase draft, adjust inventory, or execute a payment.

#### Explicit analytical limitations
- Historical unit-time utilization is not calculated because the validated historical capacity denominator and complete unit-time state timeline are not yet available. The shown peak is an observed peak of assigned-unit intervals with actual completed pickup/return timestamps, not a utilization percentage or forecast.
- Package component demand is excluded pending verification of historically valid package/transaction snapshots.
- Smart Booking pipeline is excluded; it remains a request workflow and is not treated as stock reservation or completed rental demand.
- Confirmed inbound commitments are not subtracted from the procurement quantity scenario. Draft purchases are not counted as stock received.
- Supplier lead-time values are descriptive observations from purchase-date to completed receipt; they are not a guaranteed supplier SLA or confidence score.
- No automatic recommended purchase quantity, ROI, payback, price elasticity, future revenue, or purchase recommendation is generated in this first deterministic surface. The UI provides evidence and scenario comparison only. The full Decision Engine and AI explanation/recommendation layer remain Stage I-C work.

#### Validation and deployment boundary
- The migration passes PostgreSQL grammar parsing (9 top-level statements) and both PL/pgSQL function bodies pass a PL/pgSQL parser check. Remote DDL was not applied; the local Supabase database service is not running in this environment, so function compilation against the target database engine and schema has not been executed.
- Focused assistant tests: 22/22 pass (8 provider contracts, 4 policy/routing, 2 chat-service payload, 3 database RPC service, 3 database workspace, 2 assistant launcher/dialog integration).
- ESLint and `git diff --check` pass for the assistant-specific files, tests, authenticated layout integration, and browser scenario.
- Frontend TypeScript check `npx tsc -p tsconfig.build.json --noEmit --pretty false` passes. Full `npm run build` passes (TypeScript + Vite), with 3,417 modules transformed; a subsequent Vite build after the final UI adjustment also passes. The repository still reports large-chunk warnings, with the largest emitted chunk about 1.766 MB.
- Existing Inventory, Supplier/Procurement, and Rental read-side regression suites pass 27/27 tests when run serially (`inventaris.test.tsx` 15/15, `pemasok.test.tsx` 6/6, `penyewaan.test.tsx` 6/6); these module implementation files were not changed by this feature.
- Authenticated Playwright browser scenario passes at 390×844 mobile, 768×1024 tablet, and 1280×800 desktop. It exercises both AI and database workspaces, inventory and procurement sub-tabs, confirms the dialog fills the viewport, and confirms that the database workspace emits zero assistant chat/completion requests. All three runs report no console errors, page errors, HTTP errors, or request failures.
- The app-bar navigation scenario also passes on mobile, desktop, and the focused mobile `/penyewaan/walk-in` workflow: five bottom-navigation slots remain, AI Assistant opens exactly one dialog, Notification is no longer duplicated in the bottom navigation, and the floating launcher is hidden/shown according to navigation context. Diagnostics report no console errors, page errors, HTTP errors, or failed requests.
- SQL and both PL/pgSQL bodies pass parser-level syntax checks (9 statements). This is not a substitute for compilation or execution on the target PostgreSQL instance; real RPC execution and authenticated tenant-bound record reads remain deployment-gate tests.
- The migration and frontend are local only. No Supabase migration application, Edge Function deployment, commit, push, or Vercel deployment was performed.


### 17.7 Smart Booking availability prediction and remote deployment — 2026-12-23

This section supersedes the earlier local-only deployment boundary in Section 17.6 for the migrations and Edge Function explicitly listed below. The frontend remains local; no Vercel deployment was performed.

#### Remote migrations
- Applied to Supabase project `nbirkybutpvtrqifaxlt` in `ap-southeast-1`:
  - remote version `20261222233547` — `akasha_assistant_database_workspaces`;
  - remote version `20261222233953` — `akasha_assistant_booking_availability_prediction`;
  - remote version `20261222234432` — `akasha_assistant_booking_date_only_contract`.
- The date-only contract migration removes the initial timestamp-overload contract and replaces it with `date` parameters because the current Smart Booking customer workflow records pickup/return dates without guaranteed exact times. Forecast boundaries are interpreted in the active Usaha timezone and use the beginning of the pickup date, consistent with the existing Smart Booking availability projection.

#### Prediction contract
- `public.akasha_assistant_predict_booking_availability(uuid,date,date,text,numeric,integer,integer)` is `STABLE SECURITY INVOKER`; its private implementation `app_private.akasha_assistant_predict_booking_availability(...)` is `STABLE SECURITY DEFINER` and calls `app_private.assert_finance_admin` before reading tenant data.
- Remote metadata confirms `authenticated EXECUTE=true` and `anon EXECUTE=false` for both wrappers. The public wrapper delegates to the guarded private function. The RPC accepts bounded search, date range, requested quantity, and pagination; it does not accept arbitrary table names, arbitrary SQL, or mutation commands.
- Forecast population contains active products and active variants only when effectively rentable and in `serialized` inventory mode. Products without variants are represented at product level. Quantity-managed and untracked products are not treated as individually rentable serialized units.
- The RPC reuses the existing `app_private.akasha_smart_booking_component_availability` projection to resolve ready units, confirmed reservation locks, and rental units whose `tolerance_deadline` (or scheduled return plus the Usaha default tolerance) is no later than the forecast pickup boundary. Ready stock and possible returns remain separate; possible returns are never promoted to guaranteed ready inventory.
- The result also exposes different-variant readiness and direct, non-archived, unconverted Smart Booking request quantities as demand signals. These requests are not reservation locks, do not reserve stock, and are not added to available capacity. Package-line demand is excluded pending a validated package-component contract.
- Every result is explicitly `is_guaranteed=false`; the output explains that late physical returns, handover, and inspection may still prevent a unit from becoming ready for the requested date. The predictor never creates a reservation, allocates a physical unit, or mutates inventory.

#### Conversational tool contract
- `predict_smart_booking_item_availability` is available to the Edge Function tool registry and is selected deterministically for clear natural-language availability requests that contain an item/booking context and a date or date range. Ambiguous dates are not guessed; the assistant should request the missing date boundary.
- When the router identifies this intent, the provider's first turn is forced to call only the predictor. After the data response, the provider is asked to produce the final explanation without additional tool calls. This prevents repeated reads and tool loops after the authoritative result is already available.
- Gemini transient HTTP 503 responses are retried once with a bounded delay. No automatic provider/model fallback is enabled because provider selection remains a per-Usaha business setting.

#### Live verification
- Authenticated production RPC test was executed from the browser with the current admin session. For the 25–26 December 2026 test interval, the server returned timezone `Asia/Jakarta`, default tolerance 10 hours, 76 matching active rentable product/variant rows, and the first 10 rows with pagination (`has_more=true`). No inactive, non-rentable, or non-serialized rows appeared in that sample. Invalid quantity zero is rejected by the test scenario. Browser diagnostics showed no console errors, page errors, HTTP errors, or failed requests.
- The observed live sample included Bandana / Slayer with five ready units, zero potential returns, and zero reservation locks. The current live rental dataset inspected during this check contained five completed rentals and no active/return-in-progress rentals. Consequently, the non-zero potential-return branch is implemented by reusing the existing projection but could not be demonstrated against a currently active rental record without altering production business data; no synthetic booking or rental rows were inserted.
- The customer-facing date-only predictor UI was verified against live data at 390×844 mobile and 1280×800 desktop. It shows pickup/return date, quantity, status, ready-now, potential-return, and the non-guarantee warning. Its browser scenario confirmed zero assistant chat/completion requests; the RPC is called directly from the authenticated Supabase client.
- The provider/model settings endpoint was verified using the live admin session: Gemini and OpenRouter both report configured, with the selected model currently `gemini-3.8-flash`; the model catalogue reports tool-calling support for the selected model.
- Natural-language generation/tool-call tests against Gemini were attempted. Edge Function v7 logs show upstream Google Generative Language API HTTP 503 `UNAVAILABLE` on the forced-tool turn after the bounded retry. Edge Function v9 later reports `PROVIDER_TIMEOUT` after the 60-second forced-tool timeout. No successful final AI answer or completed live predictor tool round-trip has yet been captured. Therefore, the SQL prediction and UI are verified, while end-to-end LLM explanation of a live prediction is still unverified. No model setting was changed and no OpenRouter fallback was silently selected.
- Edge Function `akasha-assistant` is ACTIVE at version 9 with `verify_jwt=true`. The deployed bundle contains the predictor and procurement-evidence tools, deterministic pre-routing, bounded provider retry/timeout handling, and the mandatory final-response-without-extra-tools policy. The function's provider error logging records upstream host, status, stage timeout and error class only, not prompts, user records, or secrets.

#### Remaining acceptance gates and limits
- Validate a non-zero potential-return scenario only when a legitimate active rental exists in production or in an isolated fixture database. Do not manufacture production rentals or unit assignments for testing.
- Verify a successful Gemini completion/tool round-trip after the upstream 503/timeout condition clears, or after the product owner authorizes a different tool-capable model. The deterministic Data & Analisis predictor and procurement evidence RPC are independently available.
- Demand forecast is not yet a statistical forecast. It is an observed current availability projection plus overlapping unconverted direct Smart Booking demand signals. It does not predict customer conversion probability, seasonality, package demand, or future availability beyond the selected date range.
- The full procurement Decision Engine, package-component demand, pending inbound commitments, cash obligations/reserves, supplier SLAs, repair/replace/retire recommendations, pricing intelligence, approval workflows, and business decision memory remain separate Stage I-C/I-D/I-F work. The current procurement surface remains evidence plus an admin-entered scenario simulator, not an automatic purchase recommendation.
- Frontend changes are local in the existing worktree. No Vercel deployment, commit, or push was performed.


### 17.8 Procurement evidence tool and current LLM acceptance status — 2026-12-23

#### Conversational procurement evidence tool
- Added `get_procurement_evidence` to the Edge Function tool registry. The deterministic intent router requires this tool for a clear item-specific purchase/reorder/restock decision request, while concept-only questions (for example, an explanation of EOQ) do not trigger an unnecessary database read.
- The tool accepts one product name or one variant name/internal code and an optional 90/180/365-day lookback. It resolves records only from active catalog entries using the authenticated user RPC `akasha_assistant_inventory_overview`; it refuses ambiguous names and requests a more exact product/variant rather than selecting a candidate silently. It also refuses to continue if the search result is truncated by the 25-row resolution bound.
- For an unambiguous active product/variant, the tool calls the authenticated, finance-admin-guarded `akasha_assistant_procurement_evidence` RPC. The model receives a bounded evidence package containing current inventory, completed direct rental history, observed peak assigned-unit concurrency, assignment coverage, completed retail sell-through, completed receipt/vendor history, exact Kas Operasional state, and explicit data-quality flags.
- The system prompt now requires the model to separate recorded facts from assumptions and to state which metrics are missing. The model must not invent forecast demand, an optimal purchase quantity, ROI/payback, supplier SLA or freely spendable cash where the evidence does not support those calculations. The tool remains read-only: it cannot draft a purchase, change inventory, or execute a payment.
- The procurement tool and prompt policy are deployed in Edge Function version 9. JWT verification remains enabled.

#### Provider generation investigation
- Live model-catalog calls for the authenticated admin succeeded. Gemini returned 54 models; its catalogue currently marks `gemini-3.5-flash-lite` and the selected `gemini-3.8-flash` as supporting tool calling. OpenRouter returned 360 models; the local catalogue marks `z-ai/glm-5.3:free` as a tool-capable ZDR-listed candidate, subject to the runtime `zdr` and `data_collection=deny` enforcement. Several free NVIDIA endpoints remain explicitly incompatible with production-data privacy policy and must not be used for customer/business data.
- The stored production setting remains Gemini / `gemini-3.8-flash`. It was not changed during testing.
- A successful provider generation has not yet been demonstrated. A forced procurement tool attempt on v7 returned 503 `UNAVAILABLE`; a forced-tool attempt on v9 reached the 60-second deadline and returned `PROVIDER_TIMEOUT`. A separate simple, no-tool chat smoke on v9 also returned 502 `PROVIDER_UNAVAILABLE`; Edge logs show Google `generativelanguage.googleapis.com` returned HTTP 503 `UNAVAILABLE`, the bounded retry ran once, and the retry also failed. This isolates the blocker to the current Gemini generation service path and not only to function calling or the new procurement tool. Google documents Gemini 503 as temporary service overload/unavailability and recommends bounded backoff/retry: [Gemini API 503 guidance](https://discuss.ai.google.dev/t/handling-429-503-errors-from-the-gemini-api/124640).
- Edge Function v8 briefly exposed an invalid Gemini integer-enum declaration for the procurement lookback parameter; v9 removed that enum from the provider-facing JSON schema and keeps the accepted values (90, 180, 365) enforced server-side. Gemini's function-calling schema documents `enum` as string values, including examples where integer enum values are represented as strings: [Gemini function-calling schema](https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/models/function-calling). Current live chat requests now fail with provider 503/timeout rather than the earlier 400 schema rejection; the final model-to-tool-to-answer round-trip remains unverified.
- The backend must not silently switch the per-Usaha provider/model because the locked design explicitly uses one admin-selected model and no task router/fallback. Testing `gemini-3.5-flash-lite` or `z-ai/glm-5.3:free` requires an explicit model-setting change by the product owner. No such change has been performed.

#### Additional validation
- Focused assistant suite after the procurement tool changes: 24/24 tests pass (8 provider contracts, 4 policy/routing, 2 chat-service payload tests, 4 database RPC service tests, 4 database workspace tests, and 2 launcher/dialog integration tests).
- Existing Inventory, Supplier/Procurement and Rental regression suites pass 27/27 tests when run serially (`inventaris.test.tsx` 15/15, `pemasok.test.tsx` 6/6, `penyewaan.test.tsx` 6/6). No implementation file in those three operational modules was modified by this Akasha Assistant work.
- Strict standalone TypeScript for the Edge Function, frontend build TypeScript, ESLint, and `git diff --check` pass in the latest local validation pass. The repository-wide build retains its previously recorded large-bundle warning.
- Authenticated production tests have separately verified inventory overview, procurement evidence, booking availability predictor, live model settings/catalogue, and responsive predictor UI. The direct procurement-evidence live sample for Bandana / Slayer returned 5 ready physical units, 2 completed rental units over the 180-day lookback, an observed peak of 1 assigned unit, 100% assignment coverage for those recorded completed rentals, no completed retail sell-through, no purchase receipt/supplier history for that product, and a valid Kas Operasional state. These figures are only the selected product's observed records, not a forecast or an optimal purchase recommendation.
- No production inventory, booking, rental, purchase or payment records were inserted or modified to manufacture a positive potential-return scenario.
- Supabase function metadata confirms the three public assistant data RPC wrappers are `SECURITY INVOKER`, grant `EXECUTE` to `authenticated`, and deny it to `anon`. Their private implementation helpers are `SECURITY DEFINER`, grant `EXECUTE` only to `authenticated` (not `anon`), and the procurement helper re-runs `app_private.assert_finance_admin`. The project Security Advisor still reports project-wide warnings for existing `SECURITY DEFINER` RPCs and private tables without per-table RLS policies; the new assistant public wrappers are not among the flagged public SECURITY DEFINER entries. Those existing project-wide findings were not modified as part of this feature.
- No model setting was changed, no Vercel deployment was performed, and no commit or push was made.


### 17.9 Live provider/model acceptance testing — 2026-12-23

#### Candidate selection and privacy constraints
- An authenticated live catalogue read again confirmed Gemini `gemini-3.5-flash-lite` and `gemini-3.8-flash` as tool-calling-capable. OpenRouter `z-ai/glm-5.3:free` is also listed as a tool-calling candidate, but its request is accepted only with the Edge Function's runtime `data_collection=deny` and `zdr=true` provider constraints; OpenRouter documents these as provider privacy/Zero Data Retention filters.
- Free NVIDIA endpoints remain excluded because their collection/training restrictions are incompatible with production business data. A paid NVIDIA candidate was not exercised; it could incur provider charges and was unnecessary after Gemini 3.5 Flash Lite passed the critical flows.

#### Live authenticated generation results
- OpenRouter `z-ai/glm-5.3:free`: one basic-generation attempt was rejected by the provider with HTTP 429 `PROVIDER_RATE_LIMITED` (about 0.6 seconds). No OpenRouter generation or production-data tool round-trip succeeded; no fallback endpoint was silently attempted.
- Gemini `gemini-3.5-flash-lite`: in the authenticated production session, the usage ledger recorded 9 successful requests with 13 domain-tool calls and one failed request with `PROVIDER_EMPTY_RESPONSE`. The successful requests covered basic generation, serialized inventory overview, item-specific procurement evidence, inventory lifecycle history, a focused Smart Booking prediction, and a two-turn conversation that first inspected operational readiness (3 tool calls) and then returned a focused availability prediction (1 tool call). Average reported request latency for the successful set was approximately 7.5 seconds; this is a small sample and not a performance SLA.
- The focused prediction for Bandana / Slayer on 25–26 December 2026 returned 5 units ready now, zero potential returns before pickup after the 10-hour default Usaha tolerance, zero confirmed reservation locks, and zero unconverted Smart Booking demand signals. The answer explicitly stated that ready/potential-return figures are not a physical guarantee and that final handover still requires actual return and inspection. The model used the dedicated prediction tool (one tool call); no booking or inventory mutation was made.
- The inventory overview response distinguished active product/catalog state from physical-unit lifecycle and returned five ready units for that sample. Procurement evidence returned historical rental/sales/vendor/cash evidence with limitations and did not initiate a purchase. Inventory lifecycle history returned 18 events across five units for the selected 180-day query window. All four domain tool workflows were read-only.
- One larger multi-domain conversation using the same model encountered a provider empty response after prior successful detailed tool responses. A new isolated focused prediction and a separate two-turn conversation then passed. This is recorded as an intermittent provider response failure, not misreported as a clean 100% success rate.

#### Model-setting restoration and deployment boundary
- Each temporary model test verified restoration of the original `gemini-3.8-flash` setting. After the candidate comparison, the product owner's explicit authorization to replace a non-working model was applied: `settings.update` selected Gemini / `gemini-3.5-flash-lite` as the active production model for the current Usaha, and an independent `settings.get` read confirmed the persisted value.
- The new active selection was then tested without reverting it: basic generation succeeded, followed by a focused Smart Booking prediction with one domain-tool call. Both responses identified provider `gemini` and model `gemini-3.5-flash-lite`; the predictor quality checks passed. The final authenticated browser run reported no console errors, page errors, HTTP errors or request failures.
- `akasha-assistant` remains ACTIVE at Edge Function v9 with `verify_jwt=true`; no Edge Function deployment or migration was needed for this model selection. No provider key, secret, or credential was rotated.
- `gemini-3.5-flash-lite` is now the selected, live-tested model. OpenRouter free remains rate-limited, and a paid provider has not been tested.
- Browser verification used the authenticated local admin application on the approved origin and reported zero console errors, page errors, HTTP errors, or request failures for the successful focused and multi-turn runs. The latest catalogue verification also completed without diagnostics.
- The focused assistant Vitest suite, frontend TypeScript check, ESLint, browser-scenario syntax checks, and `git diff --check` were rerun after this test pass; see the recorded terminal run/report for the final command result. No Vercel frontend deployment, commit, or push was performed.
