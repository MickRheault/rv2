# Reconciliation Reports & Unresolved Candidates — API & Operations Handoff

Related design artifacts:
- Spec: [2026-10-31-reconciliation-reports-change-proposals-spec.md](./specs/2026-10-31-reconciliation-reports-change-proposals-spec.md) (Issue [#201](https://github.com/MickRheault/rv2/issues/201))
- Spec: [2026-11-11-agent-proposal-list-and-reject-spec.md](./specs/2026-11-11-agent-proposal-list-and-reject-spec.md) (Issue [#217](https://github.com/MickRheault/rv2/issues/217))
- Spec: [2026-11-25-rental-offer-calendar-eligibility-and-overlap-policy-spec.md](./specs/2026-11-25-rental-offer-calendar-eligibility-and-overlap-policy-spec.md) (Issue [#245](https://github.com/MickRheault/rv2/issues/245), originates from [#244](https://github.com/MickRheault/rv2/issues/244))
- Architecture Decision Record: [ADR 0017: Reconciliation Reports, Unresolved Candidates, and Staged-vs-Completed Crawl Separation](./adr/0017-reconciliation-reports-and-unresolved-candidates.md)
- Architecture Decision Record: [ADR 0019: Narrow Agent-Authenticated Proposal Listing and Rejection](./adr/0019-narrow-agent-proposal-listing-and-rejection.md)
- Architecture Decision Record: [ADR 0021: Calendar Eligibility and Overlap Policy on Standalone Rental Offers](./adr/0021-rental-offer-calendar-eligibility-and-overlap-policy.md)
- Architecture Decision Record: [ADR 0022: Verified Price on Request Lifecycle in Change Proposals](./adr/0022-verified-price-on-request-change-proposals.md) (#266 / #267 / #268 / #269)

---

## 1. Overview & Privacy Boundary

Complete Reconciliation Reports (`reconciliationReport.schemaVersion = 1`) let automated ingestion agents submit a shop's full inventory accounting inside a Change Proposal—even when `items` is empty (`[]`)—without fabricating placeholder rates or hiding unresolved motorcycles inside `shop_agent_configs.extraction_hints`.

**Production Base URL**: `https://www.globalmotorentals.com` (all `/api/agent/*` routes require `Authorization: Bearer <AGENT_API_KEY>`).

**Strict Privacy Rule**: Reconciliation Reports, Reconciliation Entries, Unresolved Candidates, and audit events are private administrative records. Database tables enforce RLS (`public.is_admin()` only, zero `anon` policies), external source text is rendered strictly as escaped plain text, external URLs are restricted to `http:` / `https:` schemes without server-side fetching, and public shop/motorcycle pages, `/api/v1/*`, AI chat, and MCP tools expose zero report or candidate fields.

---

## 2. Supported Routes

### Agent Endpoints (`Authorization: Bearer <AGENT_API_KEY>`)

| Method & Path | Purpose |
| --- | --- |
| `GET /api/agent/change-proposals` | Deterministically list Change Proposals (`ORDER BY created_at DESC, id ASC`) with pagination metadata (`proposals`, `totalCount`, `limit`, `offset`, `hasMore`, `nextOffset`). Defaults to `?status=pending`; supports `?status=pending \| reviewing \| applied \| partially_applied \| rejected \| acknowledged \| superseded \| all`, optional `?shopId=<uuid>`, `?limit=1..100` (default `50`), and `?offset=0..100000` (default `0`). Returns `400` on invalid query parameters and `401` on missing/invalid bearer key. |
| `POST /api/agent/change-proposals` | Stage a Change Proposal with actionable `items[]` (`add`, `update`, `delist`) and an optional `reconciliationReport` (`schemaVersion: 1`), or legacy reportless `items[]`. Returns `201` on creation (`proposalStatus`, `reportId`, `reportDigest`, `serverCounts`, `summaryCounts`, `coverageStatus`, `reconciliationStatus`, `applicationStatus`), `200` on identical `(shopId, agentRunId)` replay (`replayed: true`), `409` on divergent replay, `413` if raw body exceeds `2 MB`, and `400` on validation errors. |
| `GET /api/agent/change-proposals/:id` | Read back a persisted Change Proposal (`proposalId`, `shopId`, `agentRunId`, `sourceUrl`, `status`, `version`, `coverageStatus`, `reconciliationStatus`, `applicationStatus`, `summaryCounts`, `notes`, `createdAt`, `updatedAt`, `reviewedAt`), `items` (with `status`), `report` (including `report.reportDigest` and `report.serverCounts`), `itemLinks`, `decisionEvents`, shop `candidates`, and paginated `entries` + `entriesPagination` (`?entriesLimit=1..500&entriesOffset=0..100000`, default `limit = 200`; `400` on invalid bounds, `404` if not found). |
| `POST /api/agent/change-proposals/:id/reject` | Narrow, rejection-only endpoint that moves a `pending` Change Proposal to `status: 'rejected'` (`{ expectedVersion, reason }` or `{ expectedVersion, notes }`, raw body `<= 64 KB`). Marks pending mutable items `'rejected'`, reverts linked `ready_for_proposal` candidates to `'open'`, and appends a `proposal_decision_events` row (`decision = 'reject'`, `actor_id = null`, `metadata: { actorType: 'agent', authMethod: 'agent_api_key', rejectedItemCount }`). Structurally incapable of approving items or mutating live catalog/shop tables; rejects `approvedItemIds`, `action`, `items`, `itemIds`, or unknown keys with `400`. Returns `404` if unknown UUID, `409` (`{ error, currentStatus, currentVersion }`) on stale `expectedVersion`, non-`pending` status, or repeated rejection retry without duplicating decision events, and `413` if body exceeds `64 KB`. |
| `GET /api/agent/tasks` | Fetch due shop crawl tasks enriched with baseline inventory, shop profile, and paginated prior `unresolvedCandidates` (`?candidatesLimit=1..200&candidatesOffset=0..100000`, default `limit = 50`; optional `?shopId=<uuid>&limit=1..50&minUrgency=<num>`). Excludes `resolved_applied` candidates and never writes candidate backlogs into `extractionHints`. |
| `POST /api/agent/tasks/:id/status` | Record crawl completion (`status: 'success' \| 'partial' \| 'failed'`), advance `shop_agent_configs.last_run_at` across all outcomes so partial/failed crawls consume their scheduled slot without infinite retries, and upsert a single `crawl_runs` row per `(shop_id, agent_run_id)` linked to any staged proposal's `proposal_id`, `coverage_status`, and `reconciliation_status`. Returns `409` if explicit `coverageStatus: 'complete'` or `reconciliationStatus: 'complete'` contradicts the linked report, `404` if task UUID is not found, and `413` if body exceeds `64 KB`. |

### Admin Endpoints (Authenticated Admin Session)

| Method & Path | Purpose |
| --- | --- |
| `GET /api/admin/change-proposals` | List Change Proposals filtered by `status` (`all \| pending \| acknowledged \| applied \| partially_applied \| rejected \| superseded`), exposing `coverageStatus`, `reconciliationStatus`, `applicationStatus`, `version`, `summaryCounts`, and `serverCounts`. |
| `GET /api/admin/change-proposals/:id` | Fetch full Change Proposal detail: `proposal`, actionable/legacy `items` hydrated with live `baseline_data`, `report`, paginated `entries` + `entriesPagination` (`?entriesLimit=1..500&entriesOffset=0..100000`, default `limit = 200`) hydrated with live baseline specs/rates on `unchanged` entries, `itemLinks`, shop `candidates`, `candidateEvents`, and `decisionEvents`. |
| `POST /api/admin/change-proposals/:id/apply` | Approve/reject actionable `items[]` (`{ approvedItemIds, expectedVersion, notes? }`) or acknowledge a report-only proposal (`{ action: 'acknowledge', expectedVersion, notes? }`). Enforces positive-integer `expectedVersion` (`400` if missing/invalid, `409` on version conflict) and full apply-time revalidation (`shop_id` ownership, positive integer-day rate tiers + currency, category/condition catalogs, geodata immutability, and `original_data` concurrency). Never executes report entries. |
| `PATCH /api/admin/unresolved-candidates/:id` | Admin candidate decision (`{ action: 'dismiss' \| 'exclude' \| 'reopen', reason, expectedVersion }`). Requires non-empty `reason` for `dismiss`/`exclude` and positive-integer `expectedVersion` (`409` on conflict), records an append-only `unresolved_candidate_events` entry, and recomputes the shop's latest non-superseded report proposal `reconciliation_status` when applicable. |
| `GET /api/admin/crawler-logs` | List `crawl_runs` filtered by `?status=all\|success\|partial\|failed`, `?shopId=<uuid>`, `?limit=1..100` (default `50`), and `?offset=0..100000` (default `0`), returning `status`, `coverageStatus`, `reconciliationStatus`, `proposalId`, and `proposalSummaryCounts`. |

---

## 3. Orthogonal Status Dimensions & Candidate Lifecycle

### 3.1 Change Proposal Status Dimensions

1. **`status` (`proposal_status` — Review Queue Lifecycle)**:
   - `pending`: Needs reviewer action (actionable items awaiting approval, OR report-only submission with `partial`/`failed` coverage or `unresolved` reconciliation).
   - `reviewing`: Transient atomic CAS lock held while `apply` executes.
   - `applied`: All actionable items applied (`application_status = 'applied'`).
   - `partially_applied`: Subset of actionable items applied (`application_status = 'partially_applied'`).
   - `rejected`: Proposal rejected (`application_status = 'rejected'` or `'not_applicable'` for report-only).
   - `acknowledged`: Report-only proposal (`items: []`, `application_status = 'not_applicable'`) reviewed and acknowledged—or auto-acknowledged at staging when `coverage_status = 'complete'` and `reconciliation_status = 'complete'`. Never described as `"inventory updated"`.
   - `superseded`: Prior `pending` proposal automatically replaced when a newer `agentRunId` stages a report for the same `(shopId, scope.branch, scope.catalogType, scope.services)`.
2. **`coverage_status`**: `'complete' | 'partial' | 'failed' | 'unknown'` (`'unknown'` only for legacy reportless proposals).
   - `coverage.status = 'complete'` is rejected (`400`) if `coverage.discoveryComplete !== true` or any required page (`role` in `'catalog' | 'pricing'` defaults `required: true`) has `status !== 'processed'`.
3. **`reconciliation_status`**: `'complete' | 'unresolved' | 'unknown'`.
   - `'complete'` iff `coverage_status === 'complete'`, `discoveryComplete === true`, zero report entries have `disposition === 'unresolved'`, zero shop `unresolved_candidates` remain in `open` or unapplied `ready_for_proposal` state, zero mutable items on the proposal were rejected, and every active GMR baseline motorcycle for the shop is accounted for.
4. **`application_status`**: `'pending' | 'not_applicable' | 'applied' | 'partially_applied' | 'failed' | 'rejected'`.

### 3.2 Unresolved Candidate State Machine

- **`open`**: Active unresolved blocker returned in `GET /api/agent/tasks`. Remains `open` across proposal acknowledgments, rejections, supersedings, partial-crawl absences, and mixed-proposal approvals. On a `complete` catalog run where a prior `open` candidate is absent from `entries[]`, the server records a `complete_catalog_absence` audit event and keeps the candidate `open` until explicitly dispositioned.
- **`ready_for_proposal`**: Set when a follow-up run stages a `ready_change` `add` item linked to the candidate (by explicit `candidateId` or unambiguous `brand::model::year-yearTo::variant` identity key). Reverts to `open` if the proposal is superseded, the item is rejected, or `apply` fails.
- **`resolved_applied`**: Terminal resolved state reached when the linked `add` item is applied in `POST /api/admin/change-proposals/:id/apply`, recording `resolved_motorcycle_id`. Omitted from future `GET /api/agent/tasks` candidate backlogs.
- **`dismissed`**: Set by an admin with mandatory `reason`. Agents cannot overwrite `dismissed` back to `open`; if a later crawl observes divergent issues or evidence on a `dismissed` candidate, `state` stays `'dismissed'` and `flagged_for_review` becomes `true`.
- **`excluded`**: Set by an admin with mandatory `reason` (or re-observed without silent overwrite). Can be reopened by an admin via `action: 'reopen'`.

---

## 4. Canonical Digest & Idempotency Rules

- **Canonical JSON Serialization (RFC-8785 Compatible)**:
  - Objects serialize keys in deterministic UTF-8 code-unit lexicographical order recursively; arrays preserve element order; strings use standard JSON escaping.
  - `reportDigest` = `'sha256:' + hex(SHA-256(canonicalJson(normalizedReconciliationReport)))`.
  - `payloadDigest` = `'sha256:' + hex(SHA-256(canonicalJson({ shopId, sourceUrl, items, reportDigest, learnedConfig })))`.
- **Semantic Idempotency on `(shopId, agentRunId)`**:
  - Staging a new-format proposal with the same `(shopId, agentRunId)` and identical `payloadDigest` returns HTTP `200` (`replayed: true`) with the original `proposalId`, `proposalStatus`, `reportId`, `reportDigest`, `serverCounts`, and status dimensions without duplicating items, candidates, or events.
  - Staging a different payload under an existing `(shopId, agentRunId)` returns HTTP `409 Conflict`.

---

## 5. Payload, Field, URL & Pagination Limits

| Bound | Limit | Failure Response |
| --- | --- | --- |
| Raw request body (`POST /api/agent/change-proposals`) | `<= 2,097,152` bytes (`2 MB`) | `413 Payload Too Large` (never silently truncated) |
| Raw request body (`POST /api/agent/change-proposals/:id/reject`) | `<= 65,536` bytes (`64 KB`); `reason` / `notes` `1..4,000` chars | `413 Payload Too Large` / `400 Bad Request` |
| Raw request body (`POST /api/agent/tasks/:id/status`) | `<= 65,536` bytes (`64 KB`); `metadata <= 16,384` bytes | `413 Payload Too Large` / `400 Bad Request` |
| `limit` (`GET /api/agent/change-proposals`) | `1..100` (default `50`), `offset` `0..100000` (default `0`) | `400 Bad Request` |
| `items[]` length | `<= 500` | `400 Bad Request` |
| `reconciliationReport.entries[]` length | `<= 1,000` | `400 Bad Request` |
| `reconciliationReport.coverage.pages[]` length | `<= 500` | `400 Bad Request` |
| `entry.evidence[]` length | `<= 20` per entry (`>= 1` required) | `400 Bad Request` |
| `entry.issues[]` length | `<= 20` per `unresolved` entry (`>= 1` required) | `400 Bad Request` |
| Text fields (`snippet`, `observation`, `detail`, `reason`, `nextAction`, `limitations[]`, `extractionHints`, `error`) | `<= 4,000` chars | `400 Bad Request` |
| URLs (`sourceUrl`, `page.url`, `evidence.sourceUrl`, `evidence.linkedUrl`, `discoveredSourceUrl`) | `<= 2,048` chars, strictly `http:` or `https:` | `400 Bad Request` |
| `entriesLimit` (`GET .../change-proposals/:id`) | `1..500` (default `200`), `entriesOffset` `0..100000` | `400 Bad Request` |
| `candidatesLimit` (`GET /api/agent/tasks`) | `1..200` (default `50`), `candidatesOffset` `0..100000` | `400 Bad Request` |
| `limit` (`GET /api/admin/crawler-logs`) | `1..100` (default `50`), `offset` `0..100000` | Out-of-range integers clamped to range (`200`); non-integer or invalid `status` returns `400 Bad Request` |

Supported `schemaVersion: 1` issue codes (unknown codes fail with `400`):
`PRICE_UNVERIFIED`, `BRANCH_CONFLICT`, `SOURCE_ACCESS_FAILED`, `PRICING_NOT_REPRESENTABLE`, `IDENTITY_UNRESOLVED`, `TAXONOMY_UNRESOLVED`, `REQUIRED_FIELD_UNVERIFIED`, `OTHER`.

---

## 6. Legacy Compatibility & Known Limitations

- **Legacy Callers (`reconciliationReport` omitted)**:
  - Continue working unchanged: non-empty `items[]` (including legacy `action: 'unchanged'`) stage with `coverage_status = 'unknown'` and `reconciliation_status = 'unknown'`, and preserve legacy `last_run_at` / `crawl_runs` side effects. Empty `items: []` without a valid `reconciliationReport` remains invalid (`400`).
- **New-Format Callers (`reconciliationReport.schemaVersion = 1`)**:
  - Must provide non-empty `agentRunId`.
  - `items[]` may be `[]` (report-only) or contain actionable mutations (`add`, `update`, `delist`) only; `action: 'unchanged'` inside `items[]` is rejected (`400`) in favor of `reconciliationReport.entries[]` with `disposition: 'unchanged'`.
  - Source-absence `delist` items require `coverage.status = 'complete'` and `coverage.discoveryComplete = true` plus a `ready_change` entry with `source_absence` evidence.
  - Agents must call `POST /api/agent/tasks/:id/status` when the crawl finishes so `last_run_at` and `crawl_runs` are updated for the `(shopId, agentRunId)` run.
- **Known Limitations**:
  - `"Price on request"` listings are intentionally never published as public motorcycles; every motorcycle `add` (and any `update` supplying `rates`) requires verified positive integer-day rate tiers (`ratePerDay > 0`) and explicit `currency`.
  - `availabilityBasis` in `schemaVersion: 1` is strictly `'supplier_catalog_not_live_stock'`; catalog reconciliation never represents date-specific booking stock.

---

## 7. Concrete Examples: Ride On Barcelona (`53529565-40d9-41f5-98e4-d2ed1f1d7ffd`)

### 7.1 Stage Report-Only Crawl With Unresolved BMW R 1250 GS

`POST /api/agent/change-proposals`

```json
{
  "shopId": "53529565-40d9-41f5-98e4-d2ed1f1d7ffd",
  "sourceUrl": "https://rideon.es/flota/",
  "agentRunId": "rideon-bcn-2026-11-01-r1",
  "items": [],
  "reconciliationReport": {
    "schemaVersion": 1,
    "scope": {
      "branch": "Barcelona",
      "catalogType": "branch",
      "services": ["daily_rental"],
      "availabilityBasis": "supplier_catalog_not_live_stock"
    },
    "coverage": {
      "status": "partial",
      "discoveryComplete": false,
      "limitations": [
        "BMW R 1250 GS card displays BARCELONA badge but links to https://rideon.es/madrid/ without verified Barcelona daily rates."
      ],
      "pages": [
        {
          "url": "https://rideon.es/flota/",
          "role": "catalog",
          "required": true,
          "status": "processed"
        },
        {
          "url": "https://rideon.es/madrid/",
          "role": "pricing",
          "required": true,
          "status": "not_processed",
          "reason": "Cross-branch Madrid URL conflicts with Barcelona label"
        }
      ]
    },
    "entries": [
      {
        "entryKey": "honda-pcx-125",
        "brand": "Honda",
        "model": "PCX 125",
        "existingMotorcycleId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "disposition": "unchanged",
        "proposalItemRefs": [],
        "comparedAttributes": ["rates", "year", "engineCapacityCc", "conditions"],
        "evidence": [
          {
            "sourceUrl": "https://rideon.es/flota/",
            "kind": "structured_observation",
            "observation": "Honda PCX 125cc: 1-3d EUR 35/day, 4+d EUR 29/day, EUR 300 deposit"
          }
        ]
      },
      {
        "entryKey": "bmw-r-1250-gs",
        "brand": "BMW",
        "model": "R 1250 GS",
        "existingMotorcycleId": null,
        "disposition": "unresolved",
        "proposalItemRefs": [],
        "issues": [
          {
            "code": "PRICE_UNVERIFIED",
            "detail": "Rental price not verified."
          },
          {
            "code": "BRANCH_CONFLICT",
            "detail": "Displayed Barcelona label links to Madrid."
          }
        ],
        "nextAction": "Resolve branch conflict and obtain verified pricing before proposing an addition.",
        "evidence": [
          {
            "sourceUrl": "https://rideon.es/flota/",
            "linkedUrl": "https://rideon.es/madrid/",
            "kind": "card_text",
            "snippet": "BMW R 1250 GS — BARCELONA"
          }
        ]
      }
    ]
  }
}
```

Response (`201 Created`):

```json
{
  "success": true,
  "replayed": false,
  "proposalId": "d92f8b14-6c10-4b4f-9f0c-54a83d2e1101",
  "proposalVersion": 1,
  "proposalStatus": "pending",
  "reportId": "7a811e0c-2299-4d40-98a0-1c82b6f10002",
  "reportVersion": 1,
  "serverCounts": {
    "readyActionableItems": 0,
    "accountedDiscoveredModels": 2,
    "unresolvedModels": 1,
    "unchangedModels": 1,
    "excludedModels": 0,
    "duplicateModels": 0,
    "pagesProcessed": 1,
    "pagesFailed": 0,
    "pagesNotProcessed": 1,
    "add": 0,
    "update": 0,
    "delist": 0,
    "unchanged": 0
  },
  "summaryCounts": {
    "add": 0,
    "update": 0,
    "delist": 0,
    "unchanged": 1,
    "unresolved": 1,
    "excluded": 0,
    "duplicate": 0
  },
  "itemsCount": 0,
  "coverageStatus": "partial",
  "reconciliationStatus": "unresolved",
  "applicationStatus": "not_applicable",
  "reportDigest": "sha256:6b8c4e..."
}
```

### 7.2 Complete Crawl Slot Bookkeeping

`POST /api/agent/tasks/10000000-0000-4000-8000-000000000001/status`

```json
{
  "status": "partial",
  "agentRunId": "rideon-bcn-2026-11-01-r1",
  "metadata": {
    "pagesVisited": 1
  }
}
```

Response (`200 OK`, `task` and `crawlRun` abbreviated to reconciliation fields):

```json
{
  "success": true,
  "task": {
    "id": "10000000-0000-4000-8000-000000000001",
    "shop_id": "53529565-40d9-41f5-98e4-d2ed1f1d7ffd",
    "last_run_at": "2026-11-01T10:00:05.000Z",
    "last_error": null,
    "consecutive_errors": 0,
    "last_coverage_status": "partial",
    "last_reconciliation_status": "unresolved"
  },
  "crawlRun": {
    "id": "b1920c31-9e12-4331-81a9-7a0091ee0012",
    "shop_id": "53529565-40d9-41f5-98e4-d2ed1f1d7ffd",
    "proposal_id": "d92f8b14-6c10-4b4f-9f0c-54a83d2e1101",
    "agent_run_id": "rideon-bcn-2026-11-01-r1",
    "status": "partial",
    "coverage_status": "partial",
    "reconciliation_status": "unresolved"
  },
  "status": "partial",
  "coverageStatus": "partial",
  "reconciliationStatus": "unresolved"
}
```

### 7.3 Subsequent Agent Task Readback (`GET /api/agent/tasks?shopId=53529565-40d9-41f5-98e4-d2ed1f1d7ffd`)

Response (`200 OK`, `tasks[0]` baseline arrays/shop fields omitted for brevity; `unresolvedCandidates` shown in full):

```json
{
  "success": true,
  "count": 1,
  "tasks": [
    {
      "taskId": "10000000-0000-4000-8000-000000000001",
      "shopId": "53529565-40d9-41f5-98e4-d2ed1f1d7ffd",
      "providerName": "Ride On - Alquiler moto Barcelona",
      "targetUrl": "https://rideon.es/flota/",
      "extractionHints": "Initial hints",
      "unresolvedCandidates": {
        "items": [
          {
            "candidateId": "3f41a9e0-88d1-4a7b-92c4-0b1e2d3c4f5a",
            "identityKey": "bmw::r-1250-gs::any-single::base",
            "brand": "BMW",
            "model": "R 1250 GS",
            "year": null,
            "year_to": null,
            "variantLabel": null,
            "state": "open",
            "flaggedForReview": false,
            "currentIssues": [
              { "code": "PRICE_UNVERIFIED", "detail": "Rental price not verified." },
              { "code": "BRANCH_CONFLICT", "detail": "Displayed Barcelona label links to Madrid." }
            ],
            "nextAction": "Resolve branch conflict and obtain verified pricing before proposing an addition.",
            "latestEvidence": [
              {
                "sourceUrl": "https://rideon.es/flota/",
                "linkedUrl": "https://rideon.es/madrid/",
                "kind": "card_text",
                "snippet": "BMW R 1250 GS — BARCELONA",
                "observedAt": null,
                "contentHash": null
              }
            ],
            "resolutionReason": null,
            "originatingRunId": "rideon-bcn-2026-11-01-r1",
            "latestRunId": "rideon-bcn-2026-11-01-r1",
            "updatedAt": "2026-11-01T10:00:00.000Z"
          }
        ],
        "total": 1,
        "limit": 50,
        "offset": 0,
        "hasMore": false,
        "nextOffset": null
      }
    }
  ]
}
```

### 7.4 Enumerate & Reject Pending Change Proposals (`#217`)

#### Step 1 — List Pending Proposals (`GET /api/agent/change-proposals?status=pending&limit=50&offset=0`)

Response (`200 OK`):

```json
{
  "success": true,
  "proposals": [
    {
      "id": "d92f8b14-6c10-4b4f-9f0c-54a83d2e1101",
      "shopId": "53529565-40d9-41f5-98e4-d2ed1f1d7ffd",
      "shopName": "Ride On - Alquiler moto Barcelona",
      "shopSlug": "ride-on-alquiler-moto-barcelona",
      "shopUrl": "/shop/spain/barcelona/ride-on-alquiler-moto-barcelona",
      "agentRunId": "rideon-bcn-2026-11-01-r1",
      "sourceUrl": "https://rideon.es/flota/",
      "status": "pending",
      "coverageStatus": "partial",
      "reconciliationStatus": "unresolved",
      "applicationStatus": "not_applicable",
      "version": 1,
      "summaryCounts": {
        "add": 0,
        "update": 0,
        "delist": 0,
        "unchanged": 1,
        "unresolved": 1,
        "excluded": 0,
        "duplicate": 0
      },
      "serverCounts": {
        "readyActionableItems": 0,
        "accountedDiscoveredModels": 2,
        "unresolvedModels": 1,
        "unchangedModels": 1,
        "excludedModels": 0,
        "duplicateModels": 0,
        "pagesProcessed": 1,
        "pagesFailed": 0,
        "pagesNotProcessed": 1,
        "add": 0,
        "update": 0,
        "delist": 0,
        "unchanged": 0
      },
      "hasReconciliationReport": true,
      "createdAt": "2026-11-01T10:00:00.000Z",
      "reviewedAt": null
    }
  ],
  "totalCount": 1,
  "limit": 50,
  "offset": 0,
  "hasMore": false,
  "nextOffset": null
}
```

> **Note on draining a pending queue while rejecting**: When rejecting proposals in a batch, either page through the full `status=pending` snapshot first to collect `(id, version)` pairs before rejecting, or repeatedly fetch `?status=pending&limit=50&offset=0` until `proposals` is empty (`[]`), since each rejected proposal immediately leaves the `status=pending` result set.

#### Step 2 — Reject a Pending Proposal (`POST /api/agent/change-proposals/d92f8b14-6c10-4b4f-9f0c-54a83d2e1101/reject`)

Request:

```json
{
  "expectedVersion": 1,
  "reason": "Owner requested cancellation of outstanding proposals; rebuild with native rental pricing."
}
```

Response (`200 OK`):

```json
{
  "success": true,
  "proposalId": "d92f8b14-6c10-4b4f-9f0c-54a83d2e1101",
  "status": "rejected",
  "version": 2,
  "coverageStatus": "partial",
  "reconciliationStatus": "unresolved",
  "applicationStatus": "not_applicable",
  "rejectedItemCount": 0,
  "reviewedAt": "2026-11-11T10:30:00.000Z",
  "notes": "Owner requested cancellation of outstanding proposals; rebuild with native rental pricing."
}
```

#### Error & Retry Semantics (`POST /api/agent/change-proposals/:id/reject`)

| HTTP Status | Condition | Response Body |
| --- | --- | --- |
| `400 Bad Request` | Invalid UUID in path, malformed/non-object JSON, missing/non-positive-integer `expectedVersion`, missing/blank/>4000-char `reason`/`notes`, conflicting `reason` vs `notes`, or forbidden/unknown keys (`approvedItemIds`, `action`, `items`, `itemIds`, etc.) | `{ "error": "..." }` |
| `401 Unauthorized` | Missing or invalid `Authorization: Bearer <AGENT_API_KEY>` | `{ "error": "Unauthorized. Valid Bearer AGENT_API_KEY required." }` |
| `404 Not Found` | Proposal UUID does not exist | `{ "error": "Proposal not found: <id>" }` |
| `409 Conflict` | Stale `expectedVersion`, non-`pending` status (`applied`, `partially_applied`, `acknowledged`, `superseded`, `reviewing`), or **repeated rejection retry** (`status === 'rejected'`) | `{ "error": "...", "currentStatus": "rejected", "currentVersion": 2 }` |
| `413 Payload Too Large` | Raw UTF-8 request body exceeds `65,536` bytes (`64 KB`) | `{ "error": "..." }` |
| `500 Internal Server Error` | Unexpected server/database failure (rolled back best-effort; internal error strings are never exposed) | `{ "error": "Internal server error rejecting proposal" }` |

If an agent retries `POST /api/agent/change-proposals/:id/reject` on a proposal that was already rejected, the server returns `409 Conflict` with `"currentStatus": "rejected"` and `"currentVersion": <n>` without inserting a duplicate `proposal_decision_events` row or overwriting the original rejection reason. Callers treating `"currentStatus": "rejected"` as terminal can safely confirm audit details via `GET /api/agent/change-proposals/:id`.

---

## 8. Coexisting Calendar-Restricted Rental Offers & Private Evidence Provenance (`#245` / `#244`)

### 8.1 Calendar Eligibility (`calendarEligibility`) & Overlap Policy (`overlapPolicy`)

Standalone offers in `proposedData.offers[]` (and returned on `GET /api/agent/tasks` baselines and `/api/v1/motorcycles*` / MCP responses) support optional structured calendar eligibility and tri-state overlap policy:

- **`calendarEligibility`** (`null` = unrestricted; forbidden on `extensions[]`):
  ```json
  {
    "kind": "weekend",
    "startDay": "saturday",
    "endDay": "sunday",
    "startTime": null,
    "endTime": null,
    "timezoneBasis": "shop_local"
  }
  ```
  - Preserve unspecified pickup/return hours as `null` — **never** fabricate hours (e.g. `09:00`–`18:00`) or equate a 2-day weekend package to 48 hours unless the supplier explicitly states those times.
  - Because `calendarEligibility` participates in duplicate detection, an unrestricted `2-day package (€215)` and a Saturday–Sunday `Weekend package (€260)` coexist cleanly on the same motorcycle (even without distinct `supplierLabel` values).
- **`overlapPolicy`**: `'unknown' | 'alternative' | 'replaces_standard' | null`
  - Defaults to `'unknown'` when `calendarEligibility` is non-null.
  - **Must be `null`** when `calendarEligibility` is `null` (non-null `overlapPolicy` on an unrestricted offer fails with `400 Bad Request`).
  - **Never infer** `'replaces_standard'` or `'alternative'` from price, specificity, or label; leave as `'unknown'` unless explicitly verified.
- **Legacy Compatibility & Concurrency**:
  - Calendar-restricted offers are excluded from legacy `rates[]` / `rental_rate_tiers` projections and duration-only price filters (`durationDays`, `minPrice`/`maxPrice`).
  - Legacy `rates[]`-only proposal updates targeting a motorcycle that holds any calendar-restricted offer return **`409 Conflict`** at staging and apply time.
  - Stale-state concurrency digests (`originalData.offers` vs live `rental_offers`) include both `calendarEligibility` and `overlapPolicy`; concurrent edits to either field trigger `409 Conflict` on apply.
  - `originalData.offers` records the prior state, not a new tariff. Preserve stored overlapping daily bands exactly (for example 1+, 7–30 and 30+ days). For offer replacements, omitting this field lets staging capture the live offers. Do not send an empty array to mean “capture”. Approval compares the snapshot with the live prices and rejects a mismatch. `proposedData.offers` must still pass all current pricing rules.

### 8.2 Private Evidence Provenance (`evidence[].provenance`)

Each `ReconciliationEvidenceRecord` inside `reconciliationReport.entries[].evidence[]` supports an optional private `provenance` field:

- `'supplier_explicit'` — directly observed on the supplier's published page/table (omitted or `null` provenance is interpreted as supplier-explicit while the `provenance` property remains absent on readback).
- `'owner_approved_interpretation'` — reflects an explicit owner-approved rule/mapping (for example, mapping a supplier's `"Weekend"` column to `Saturday–Sunday` with `overlapPolicy: 'unknown'` and `startTime: null, endTime: null` per an approved policy decision).
- Any other non-null value fails validation with `400 Bad Request`.
- **Privacy boundary**: `evidence[].provenance` is stored strictly inside private reconciliation JSONB records for admin review and is never exposed on public motorcycle pages, `/api/v1/*`, AI chat, or MCP responses.

---

## 9. Verified "Price on request" Motorcycle Lifecycle (`#266` / `#267` / `#268` / `#269`)

When a rental shop advertises a verified motorcycle without publishing a numeric rate, ingestion agents may stage an `add` or a distinct pricing-only `update` inside a new-format Change Proposal (`reconciliationReport.schemaVersion = 1`), reconcile unchanged on-request crawls quietly, and restore newly published tariffs on the same listing later.

### 9.1 Explicit Intent & Payload Contract (`POST /api/agent/change-proposals`)

Set `pricingMode: "price_on_request"` and a structured `priceOnRequest` verification object on `proposedData`:

```json
{
  "clientItemId": "add-scoopy-110-on-request",
  "entityType": "motorcycle",
  "action": "add",
  "brandName": "Honda",
  "modelName": "Scoopy 110",
  "proposedData": {
    "brand": "Honda",
    "model": "Scoopy 110",
    "categoryId": "<valid-scooter-category-uuid>",
    "engineCapacityCc": 110,
    "sourceUrl": "https://wheelie-saigon.com/scooter-motorcycle-rental-hcmc-daily-weekly-or-monthly/",
    "pricingMode": "price_on_request",
    "priceOnRequest": {
      "basis": "quote_invitation",
      "quotePrompt": "Honda Scoopy 110 — Contact us on WhatsApp for daily/monthly quote"
    }
  }
}
```

Two qualifying `priceOnRequest.basis` paths are supported:

1. **`"quote_invitation"`**:
   - Requires non-empty `priceOnRequest.quotePrompt`.
   - Linked `ready_change` entry must carry `supplier_explicit` (or omitted provenance) model-linked evidence with `kind` in `quote_invitation | price_on_request | contact_for_price` (or `observation.pricingBasis = "quote_invitation"`).
   - `coverage.status` must not be `'failed'`, and any cited page present in `coverage.pages` must have `status: 'processed'`.
2. **`"complete_pricing_check"`**:
   - Requires non-empty `priceOnRequest.checkedSources[]` (valid `http(s)` URLs) and non-empty `priceOnRequest.checkSummary`.
   - Requires `coverage.status === 'complete'`, `coverage.discoveryComplete === true`, all required/catalog/pricing pages `'processed'`, and every URL in `checkedSources[]` present as `'processed'` in `coverage.pages`.
   - Linked `ready_change` entry must carry `supplier_explicit` (or omitted provenance) model-linked evidence with `kind` in `pricing_check | complete_pricing_check | no_published_price | price_on_request` (or `observation.pricingBasis = "complete_pricing_check"`).

### 9.2 Strict Refusal Rules (`400 Bad Request`)

- **Missing intent / empty offers alone**: Omitting `pricingMode` or sending `offers: []` / `rates: []` without `pricingMode: "price_on_request"` continues to fail validation.
- **Legacy reportless proposals**: `pricingMode: "price_on_request"` is rejected without `reconciliationReport`.
- **Zero, negative, fabricated, placeholder, or contradictory prices**: Any non-empty `offers[]` or `rates[]`, or any non-null scalar price field (`rental_rate_per_day`, `dailyRate`, `price`, `amount`, `monthlyRate`, etc.) alongside `pricingMode: "price_on_request"` is rejected. Monthly-only, hourly-only, and package-only tariffs must be submitted as normal `'published'` Rental Offers.
- **Failed crawls, ambiguous matches, generic text, or conflicting evidence**: Any disqualifying evidence `kind` (`published_price`, `conflicting_price`, `numeric_tariff`, `monthly_tariff`, `ambiguous_match`, `uncertain_identity`, `blocked_page`, `crawl_failed`, `incomplete_check`, `source_access_failed`), numeric pricing inside `evidence[].observation`, ambiguity/conflict flags in `observation`, duplicate non-duplicate entries sharing the same model identity, or evidence that does not link to the entry's model name is rejected.

### 9.3 Replacing Existing Prices (`#268`), Repeat Crawls & Restoring Rates (`#269`)

- **Replacing existing prices (`#268`)**:
  - Set `action: "update"`, `entityId: "<existing-motorcycle-id>"`, `pricingMode: "price_on_request"`, and `priceOnRequest` (`quote_invitation` or `complete_pricing_check`) linked to a `ready_change` entry with `existingMotorcycleId`.
  - **Pricing-only guard**: Non-pricing fields (`categoryId`, `year`, `yearTo`, `engineCapacityCc`, `sourceUrl`, `conditions`, `specifications_details`, `description`, `photos`, `availability_status`, `features`) are rejected (`400`) on `price_on_request` updates; metadata-only updates without `pricingMode: "price_on_request"` never clear pricing.
  - **No-op & stale-baseline checks**: Staging against an already on-request motorcycle fails with `400` (use `unchanged` instead). Staging captures live `original_data.offers`, `rates`, `rental_rate_per_day`, and identity; concurrent rate edits before approval fail with `409 Conflict`, and replaying an applied proposal is rejected so subsequently restored rates can never be wiped.
  - **In-place atomic clear & non-destructive rollback**: Approval clears only `rental_offers` (with cascaded extensions), `rental_rate_tiers`, `rental_rate_per_day = NULL`, and `rental_rate_currency = NULL` while preserving listing ID, URL, shop, visibility, photos, description, specs, features, and conditions. Rollback on failure restores prior pricing without overwriting concurrent unrelated edits.
- **Repeat crawls & rate restoration (`#269`)**:
  - Repeat crawls of an approved on-request motorcycle submit `disposition: "unchanged"` with `existingMotorcycleId` and non-price `comparedAttributes` (e.g., `["brand", "model", "engineCapacityCc", "pricingMode"]`), reconciling cleanly without duplicates or spurious `PRICE_UNVERIFIED` flags. Failed or ambiguous checks remain `unresolved`.
  - When supplier tariffs appear later, stage a normal `update` with `proposedData.offers[]` on the same `entityId`. Staging captures `original_data.offers = []` and `original_data.pricingMode = "price_on_request"` so admin review displays **Price on request → Exact supplier terms** and concurrent edits trigger `409 Conflict`.
  - **Candidate transitions**: Applying an on-request `add` or a pricing-restoring `update` transitions matching open pricing-only candidates (`PRICE_UNVERIFIED` / `PRICING_NOT_REPRESENTABLE`) through `open -> ready_for_proposal -> resolved_applied` (reverting to `open` on rejection or failure), while preserving unrelated blockers (`IDENTITY_UNRESOLVED`, `TAXONOMY_UNRESOLVED`, etc.) and admin `dismissed` candidates.
- **Rider-facing display**: Shop fleet tables (`MotorcycleTable`), bike detail pages (`MotorcycleDetails`), search cards (`MotorcycleCard`), and AI chat (`list_motorcycles` / `get_motorcycle`) render **Price on request** (never `$0` or free) when unpriced, exclude on-request listings from `knownPriceOnly` and numeric price-range queries, and immediately expose restored verbatim offers (without fabricating daily rates from monthly/hourly/package offers) after approval.

