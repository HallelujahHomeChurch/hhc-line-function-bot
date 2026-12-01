# hhc-line-function-bot

LINE webhook service for routing selected church bot requests to controlled functions.

## What It Does

- Fastify webhook server with LINE signature validation.
- Multiple bot profiles in one service, each on its own webhook path.
- Per-profile access policy, wake words, message type filtering, and function toggles.
- LangChain/LangGraph tool-calling agent for `helper`, using a profile-selected DeepSeek or OpenAI model; the public `main` profile remains provider-free.
- Action catalog that separates user functions, admin actions, and system actions.
- Policy gate and admin action registry for natural-language admin operations.
- Server-owned tool allowlists, live Account authorization, strict schemas, and existing write confirmations around every helper tool call.
- LINE Quick Reply suggestions for clarification and result selection.
- Postback-based selection state for multi-result flows, currently used by PPT and sheet music search.
- Numeric selections remain available in direct chat. In groups, use the requester-bound Quick Reply buttons; bare `1`, `2`, `3` do not wake the Bot.
- Server-owned latest defaults and focused clarification only for genuine ambiguity or missing business input.
- Friendly intro/help replies for `小哈`, `小哈可以幹嘛`, `help`, and related prompts without exposing internal function names or backing services.
- Requester-scoped helper checkpoints plus explicit text/resource memories and typed domain handlers.
- Requester-scoped short context retained for explicit follow-ups; group text requires a fresh invocation, known Bot quote or button.
- Long-running task handoff: slow turns can reply with a "check result" postback instead of using LINE push quota.
- Free Wikipedia-only lookup: Chinese Wikipedia first, English fallback, then source-bounded summary generation.
- Catalog-driven resource search foundation: OneDrive-style sources can be registered as catalog sources and indexed into a unified item table abstraction. User-facing lookup functions do not expose whether data came from OneDrive, Notion, PostgreSQL, or a future source.
- Optional Redis backend for sessions, cache, recent errors, rate limiting, and one-time registration invite codes.
- Per-profile access policy with PostgreSQL-backed user/group registration.
- Shared public help (`/help`, `幫助`, `說明`, `功能`, `可以做什麼`), account identity, and login surfaces.
- Direct-chat admin commands authorized by the linked HHC account and Account roles.
- HHC account linking from the exact direct-chat phrases `登入`, `登入帳戶`, `登入 HHC 帳戶`, `連結帳戶`, `綁定帳戶`, or `login`; signed completion messages and the rollback-only LINE `accountLink` event finalize locally without entering the LLM router.
- Admin natural language for selected management actions such as invite-code creation.
- Minimal `/healthz`, data-layer `/readyz`, and admin-only `/diag` diagnostics.
- Destructive admin-action confirmation infrastructure through `/confirm <code>`.
- Function handlers:
  - `find_ppt_slides`: searches a configured presentation folder, fuzzy-matches `.pptx`, `.ppt`, `.key`, and `.odp` names, and returns 24 hour sharing links.
  - `download_weekly_paper`: resolves the bound Account subject and fresh member access, offers only authorized general/children content editions, and discovers the latest or specified issue through the protected member endpoint. It returns an exact website entry for available online/PDF formats; membership and policy requirements provide next steps without exposing denied issues.
  - `update_own_profile`: collects first and last name in direct chat, previews them, and updates only the linked caller's HHC Account after explicit confirmation.
  - `query_schedule`: one user-facing service-schedule query that selects configured sources without exposing them.
  - `query_knowledge`: searches admin-registered, profile-shared Notion knowledge with grounded hybrid retrieval.
  - `find_sheet_music`: canonical sheet-music lookup for configured pop and hymn sheet sources.
  - `find_resource`: generic authorized church catalog lookup for non-schedule, non-slide, non-sheet-music resources such as future weekly report audio.
  - `query_wikipedia`: reads a matching Wikipedia introduction and returns a source-bounded summary.
  - `query_public_web`: searches a freshly supplied public question and displays source citations.
  - `save_schedule`: previews and manages the helper profile's shared canonical text-only service schedules with one-year retention.
  - `save_resource`: validates, scans, confirms, publishes, and indexes authorized LINE attachments.

The helper production profile enables the controlled church lookup functions, structured schedule management, `retrieve_memory`, and write-gated `save_memory`/`save_resource`. Registered sources receive profile-global reads. A configured write outside that public read projection requires the same Account response to report `administrator: true`; a function explicitly listed in `permissionRequiredFunctions` instead requires its name in Account `allowedFunctions`. Local grant and role-capability rows no longer expand effective functions.

Disabled, unknown, unclear, or explicitly denied actions are denied. There is no Azure OpenAI chat fallback in this version.

Helper OpenAI requests may use an optional dedicated `OPENAI_PROXY_URL` CONNECT
transport; it is off by default and does not change any other client or system proxy.
See [provider operations](docs/runbooks/helper-provider-comparison.md).
Helper supports an explicitly configured, default-off OpenAI-to-DeepSeek model-call
fallback. It preserves scoped context and existing budgets without replaying tools.
See [fallback operations](docs/runbooks/helper-provider-failover.md).

## Architecture

The service is one modular monolith. `src/transport/line/webhook-routes.ts` owns signed LINE ingress, access, commands, postbacks, and exceptional deterministic workflows. `src/runtime/profile-runtime.ts` selects exactly one profile runtime: `src/helper-agent/runtime.ts` for helper or `src/runtime/main-runtime.ts` for provider-free main.

Helper uses one LangChain `createAgent` composition in `src/helper-agent/agent.ts`. `src/helper-agent/state.ts` owns checkpoint scope and lifetime; `src/helper-agent/policy-gateway.ts` owns strict validation and live authorization; `src/runtime/action-executor.ts` owns side effects. Capability metadata lives in `src/capabilities/catalog.ts`. Attachment intake remains isolated in `src/transport/line/attachment-intake.ts`.

Run `pnpm architecture:check` to enforce dependency direction. Production construction requires PostgreSQL and Redis and never silently falls back to in-memory stores; tests use explicit builders under `src/testing`.

## Local Setup

```powershell
pnpm install
Copy-Item .env.example .env
# Edit .env with real local values. Do not commit it.
pnpm dev
```

Set the LINE webhook URL per bot profile, for example:

- `/api/line/webhook/helper`
- `/api/line/webhook/main`
- `/api/line/webhook/slides`

Provider auth callbacks are not exposed by this service. LINE webhook traffic should only use the canonical profile paths above.

Local development starts only the webhook service. Semantic generation and
embeddings use the configured remote providers; attachment
scanning runs in production ACA workloads.

In production, the public API Gateway forwards those webhook paths through Dapr service invocation to app id `hhc-line-function-bot`. The bot Container App therefore keeps Dapr enabled on HTTP app port 3000 while its own ingress remains internal.

Public web sheet-music research is retired. Sheet-music lookup searches the authorized internal catalogs only. The attachment worker accepts LINE message content only; public-page reading and external binary imports are removed. Deployment and rollback have no SearXNG dependency.

Health and readiness:

```text
GET /healthz
GET /readyz
```

`/healthz` is minimal liveness. `/readyz` checks only Postgres and Redis. Use admin direct-chat `/diag` for detailed dependency status.

## Bot Profiles

Production profiles are configured by the checked-in [`config/profiles.json`](config/profiles.json) file. The image loads it through `PROFILE_CONFIG_PATH=/app/config/profiles.json`; its root is always a JSON array, even when only one profile is active.

`PROFILE_CONFIG_PATH` is the only supported profile source. Legacy `BOT_PROFILES_JSON` and `BOT_PROFILES_BASE64_JSON` are rejected in every environment, so profile personality and function policy cannot drift through an env var or ACA secret edit.

Each profile controls:

- LINE channel secret and access token, preferably through env references.
- Webhook path. It must be the canonical `/api/line/webhook/{profileName}` path.
- Direct and group access policy.
- Optional registration flow.
- Wake keywords and mention handling.
- Enabled functions.
- Optional HHC Account presentation and the permission-required subset of enabled functions.
- HHC account binding for administrator authorization.

The checked-in [`config/profiles.json`](config/profiles.json) is the sole complete
production example and source of truth. It contains the managed `helper` and public
direct-only `main` profiles; each has separate LINE credential secret references.
Provision both credential pairs in ACA before deployment and require
`pnpm config:validate` to pass.
Profile names must use lowercase letters, numbers, dash, or underscore. The `webhookPath` must match the profile name exactly; for example, profile `helper` must use `/api/line/webhook/helper`.

`channelSecretEnv` and `channelAccessTokenEnv` resolve LINE credentials from ACA secrets at startup. Admin authorization is not profile configuration: the bot calls account-api through Dapr and trusts the linked account's `admin` role. The helper profile loads its checked-in [`PERSONA.md`](config/agents/helper/PERSONA.md) and [`MEMORY.md`](config/agents/helper/MEMORY.md) through restricted profile-relative paths. These files define behavior and memory policy only; runtime conversation and saved memory never write back to them. Legacy LINE admin settings and static allowlists are rejected.

`accountLink` keeps only public display copy plus environment references in the
profile file. The bot runtime resolves each canonical `@` LINE account ID and
the shared LINE Developers Provider ID; account-link-enabled profiles with
different Provider IDs fail startup. These identifiers are injected only into
the bot container, not attachment, catalog, probe, or assurance jobs.
Production profiles also declare `permissionRequiredFunctions` explicitly; it
must contain unique known functions and remain a subset of `enabledFunctions`.

## Access Control

Profiles can choose separate policies for direct chat and groups:

- `directAccessPolicy: "managed"`: registered DB users and Account-authorized admins can use functions. If `registration.enabled=true`, unknown direct users receive a registration prompt.
- `directAccessPolicy: "public"`: any direct user can use the profile. The official `main` profile uses this direct-only policy.
- `directAccessPolicy: "blocked"`: direct users are blocked except slash diagnostics such as `/whoami` and admin authorization checks.
- `groupAccessPolicy: "managed"`: groups must be added through DB access management.
- `groupAccessPolicy: "blocked"`: group events are ignored.

Registration is profile-scoped. The current intended split is:

- `helper`: managed direct users, managed groups, invite-code registration enabled.
- `main`: public direct users, groups blocked, registration disabled, and provider-free, with Weekly Paper download plus Account-authorized `/profile` name updates.

Users and groups register with the same command:

```text
/registry <code>
```

Admins create one-time invite codes with `/invite-code-create`. The reply includes a standalone `/registry <code>` line that can be copied to a user or group. When the code is used within its TTL, the direct user or current group is opened immediately. Display names are resolved through the LINE SDK; users should not type names into the registration command.

An already registered `helper` group can bind its assigned media collection with the Admin Console's
one-time code: `/media-sync <code>`. The binding code expires after 60 minutes and is consumed only
when the atomic group-to-collection binding succeeds.

After registration commits, the bot recomputes the new user or group's effective access and offers up to three deterministic, currently authorized read examples as LINE Quick Replies. The preferred order is the next service schedule, sheet music, then presentation slides; unavailable reads are replaced by the next authorized read. Registration replies never print the LINE user or group ID.

If a managed group has not been opened yet, the bot stays quiet for normal group chatter. When someone addresses the bot with a wake word or mention, it replies with a short registration prompt instead of silently ignoring the request.

When any profile enables registration, configure:

```text
DATABASE_URL=...
DATABASE_SSL=true
REDIS_URL=...
REGISTRATION_INVITE_CODE_TTL_MINUTES=60
CONFIRMATION_TTL_MINUTES=5
```

PostgreSQL stores active user/group/admin principals and audit events. Redis stores short-lived one-time registration codes, confirmation codes, sessions, cache, recent errors, and rate-limit counters.
If upgrading from the old pending-request registration flow, review `docs/sql/drop-legacy-access-registration.sql` before manually dropping legacy tables.

Function toggles are profile-scoped:

- `enabledFunctions` means profile-global functions for that bot profile only.
- Ordinary users receive profile-global read functions that do not require Account permission.
- `permissionRequiredFunctions` is the explicitly Account-granted subset of `enabledFunctions`; Account must return its names in `allowedFunctions` even for administrators. A configured write omitted from the public effective projection is available only when the same Account response reports `administrator: true`. Only the currently requested restricted tools or pending continuations are sent to Account API, and denied or unavailable permissions fail closed before handler execution.
- `main/update_own_profile` is the single self-service exception: Account resolves the caller's bound LINE identity and active state at confirmation, and accepts only first/last-name updates. It is not an RBAC permission.
- Access principals and group registration still authorize the LINE source. Historical user/group grant and role-capability tables remain for rollback compatibility but do not add functions.
- The retired `/function-grant`, `/function-user-grant`, revoke/list variants, and matching natural-language actions are hidden or rejected. Function permissions are managed by HHC Account.
- Admin actions are not `enabledFunctions` and cannot be granted to groups. They are gated separately by admin identity, source policy, and audit rules.

The application resolves this authority once and projects the exact effective capability set plus direct-only public account login into `/help`, natural-language capability introduction, and Quick Replies. `/help` lists every currently effective read and write; its command section is source-, registration-, and capability-aware, so group help omits `/whoami` and protected memory commands are hidden unless currently usable. Onboarding Quick Replies are capped at three. Ordinary users never see internal function names or implementation services, and a write is omitted unless it is effective for that requester in that LINE source. Identity-only introduction uses the current profile's configured identity line; helper remains `我是小哈，家教會的小幫手。`

`main` sets `allowedProviders: []` and uses narrow direct handlers without an agent or provider call. It can execute an explicit `download_weekly_paper` request, while one of the exact `/profile`, `修改個人資料`, `修改姓名`, or `更新姓名` intents may enter the shared first-name/last-name collection and preview flow. The profile update rechecks live Account permission at confirmation and never executes from routing alone. Weekly access uses Dapr to call `hhc-web-api` for current member qualification, edition grants and legal acceptance, then discovers one exact authorized edition. Multiple grants prompt an explicit edition choice; interface language never selects content language. The LINE URI action uses the fixed `https://www.alive.org.tw/zh-Hant/literature-ministry` entry with bounded series, content language, issue and mode selectors. No asset URL or content body is returned to the bot. Login continuation retains those selectors; legal confirmation returns to the same edition/issue. Deploy the member-access producer and exact website/Account legal-return support before this consumer; the website reader flag remains independent.

## Routing

The helper profile has one semantic path: `src/helper-agent/runtime.ts` constructs the effective tool set and invokes the sole LangChain/LangGraph agent in `src/helper-agent/agent.ts`. Helper explicitly selects its DeepSeek or OpenAI provider, response model and summary model in profile configuration. The shipped profile selects OpenAI `gpt-6-luna` with explicitly configured DeepSeek fallback; see [provider deployment and rollback](docs/runbooks/helper-provider-comparison.md). The main profile uses `src/runtime/main-runtime.ts` and makes zero model and embedding requests.

LINE ingress validates the signature, profile, access, engagement, commands, postbacks, and deterministic attachment/selection flows before `src/runtime/profile-runtime.ts` dispatches the turn. There is no compatibility agent, semantic fallback, shadow route, generic pending-function engine, or model router.

Helper read tools have separate authority and source types:

- `get_official_schedule`: formal schedules. Omitted date/period means the domain resolves the latest valid canonical schedule.
- `find_presentation`, `find_sheet_music`, and `find_resource`: the latest authorized catalog/provider evidence.
- `search_knowledge`: current promoted knowledge snapshots.
- `search_saved_notes`: only notes visible to this requester/source; a note never becomes an official schedule.
- `query_wikipedia`: the fixed Wikipedia client, without arbitrary web access.

`src/helper-agent/policy-gateway.ts` validates strict arguments, source policy, current capability enablement, and live Account authorization on every call. Typed model evidence is capped at 2,000 characters or 10 records and excludes internal identifiers, URLs, prompts, provider payloads, and temporary links. The transport renders authoritative domain reply data separately.

Helper side effects are proposal tools. The SDK agent prepares a validated scoped draft and continues normal conversation; LINE shows the server-rendered preview. Opaque requester/source-scoped approval state permits one-shot confirmation, cancellation or a newly validated revision. Questions do not consume the draft. A current draft can be read, revised by an exact unique text replacement, previewed again, or cancelled through scoped tools; these tools are omitted from ordinary turns without a draft. They recheck current authorization and policy, and retain exact server content across model summaries. Approval is one-shot and `src/runtime/action-executor.ts` rechecks authorization, policy, argument hash, domain revision, idempotency, and durable job state before commit. A committed result is persisted before LINE reply and can be recovered without re-execution if delivery fails.

Pasted schedules can contain several months, emoji, reminders and unrelated announcements. The helper organizes structured `entries` while retaining `content` for comparison. Schedule tool identifiers come from the current profile registry; assignee names do not select the domain. The full preview includes every included month, and one approval publishes those monthly records atomically. Other months remain unchanged. Recoverable preparation results allow another authorized attempt within the existing turn budget. Exact structured draft edits preserve untouched entries; invalid edits revoke the old approval without discarding the draft.

Thread IDs are HMAC-derived from profile, LINE source, and requester. Direct threads expire after 30 minutes idle; group/room threads after 15 minutes. `/reset` and `忘記這段對話` delete only that requester's current checkpoint. In groups, use `/reset`, quote the Bot with `忘記這段對話`, or explicitly say `小哈，忘記這段對話`. Each new turn invalidates historical tool payloads and re-queries current facts. At about 8K input tokens old tool outputs clear while retaining the two newest; at about 16K the same selected provider creates a bounded summary while retaining six recent messages; at 24K after reduction the run stops and asks the requester to narrow or reset. Normal turns allow four model and four tool calls.

An internal sheet-music miss returns not-found with local query refinements. No public search, page-reading or external-import proposal tool is exposed. Normal turns allow four model and four tool calls.

`pnpm eval:agent`, `pnpm eval:sdk-agent`, and `pnpm eval:kernel` run the same 19-case deterministic fake-model evaluator. `pnpm eval:sdk-agent --live` is the manual ten-case bounded DeepSeek suite and prints only aggregate case/call/token/latency fields. `pnpm eval:kernel:integration` owns disposable Redis/PostgreSQL dependencies and verifies checkpoint restart, expiry, and cleanup.

## Time Zone

Set `TIME_ZONE` for all calendar date range decisions, including `今天`, `明天`, `後天`, and upcoming service schedule queries. The default is `Asia/Taipei`.

Each profile may declare `schedulePolicy.meetingReferences` with central Meeting keys and aliases used by imported roster documents. These references contain no weekdays or start/end times. Fixed meeting timing comes from operations-api `/priv/operations/meeting-occurrences` over the existing Dapr sidecar, with a 3-second request timeout and at most 60 seconds of caching. `下一場` shares this resolver across synchronized, saved, and live roster sources; cancelled or missing referenced occurrences are ineligible, and moved occurrences retain their original roster identity while displaying the resolved date. API failure does not fall back to invented fixed meeting times. Independent saved schedules that are not mapped to a church Meeting retain their explicit document dates. Personnel assignments and `schedulePolicy.domains` remain in the roster domain. Deploy the Operations private occurrence contract before this consumer; migrate any external profile files from `meetingWindows` to `meetingReferences` by retaining only keys and aliases.

## State

Redis and PostgreSQL have explicit ownership:

- Redis stores restart-safe requester-scoped sessions, one-shot postbacks, webhook deduplication, recent errors, rate limits, and long-running/durable review results. Without Redis these guarantees are process-local.
- PostgreSQL stores access/audit, catalog/schedule/knowledge/memory data, the official LangGraph checkpoint, and `agent_sdk_threads` TTL metadata. Helper same-thread execution uses a dedicated PostgreSQL advisory-lock pool. Each shared runtime pool keeps max2 with a two-second connection/checkout timeout; finite job owners may override it with their remaining deadline. This bounds pool queueing, not SQL execution or time spent holding the thread lock.
- Helper checkpoint idle TTL is fixed at 30 minutes for direct chat and 15 minutes for group/room. Cleanup runs every five minutes. Policy/tool-contract changes and explicit reset delete the checkpoint before reuse.
- Long-running and reviewed action results are keyed by opaque ID and can be read only by the same profile, LINE source, and requester.
- Selection and attachment sessions remain narrow deterministic state owned by their transport/capability flows. Schedule ambiguity and helper follow-up remain in the requester checkpoint and require a fresh authorized tool call.

Run the disposable state gate with Docker/Compose available:

```powershell
pnpm eval:kernel:integration
```

## Catalog Sources

`catalog_sources` and `catalog_items` are created automatically when `DATABASE_URL` is configured; local single-process development falls back to the in-memory catalog store. `catalog_sources` is the durable source registry and records publication revision, health, last-attempt/success/failure watermarks, and active item count. Full and delta syncs publish item changes, tombstones, cursor, revision, and health atomically; a failed refresh leaves the prior successful snapshot intact and marks it stale instead of reporting a false not-found. Startup and the catalog sync job run an idempotent seed step from environment-backed roots such as `GRAPH_PPT_FOLDER_ITEM_ID`, `GRAPH_POP_SHEET_FOLDER_ITEM_ID`, and `NOTION_SERVICE_DATABASE_ID`; the seed only creates missing rows and does not overwrite existing DB-owned source state such as `enabled`, `rootLocation`, or capabilities.

Item kinds are data values, not a closed TypeScript enum. Existing values include `ppt_slide`, `pop_sheet`, `hymn_sheet`, `church_document`, `church_image`, and `church_other`; a future folder such as weekly report audio can add `weekly_report_audio` by adding a seed/source row plus resolver aliases without schema changes.

Binary files are not stored in PostgreSQL by this abstraction. Catalog items store metadata and a storage reference. Temporary Graph sharing links are generated only when replying to a lookup result.

The `xiaoha_database` source is a manual catalog source used for LINE attachment saves. It writes accepted files to OneDrive subfolders (`文件`, `圖片`, `其他`) and immediately upserts metadata into `catalog_items`; the scheduled sync job skips it. Items saved to this source receive a 90-day `expiresAt`. Formal synced sources such as slides, sheet music, service schedules, and future weekly report audio do not receive this TTL.

Run a catalog sync locally with:

```powershell
pnpm catalog:sync
```

The catalog command is retained for archived recovery only. Production scheduled
indexing is retired; do not restart it as part of normal Harness operation:

```text
node dist/tools/sync-catalog.js
```

The webhook service should stay on `node dist/index.js`; do not run recurring sync work inside the long-lived LINE webhook process.

The catalog command owns a cooperative 540-second work deadline starting before
PostgreSQL bootstrap. Only its Graph/Notion instances disable SDK retries and use
job cancellation; existing API, admin, worker and other tool defaults are unchanged.
Notion uses a streaming fetch owner that joins actual headers/body cancellation,
including late requests hidden by the SDK timeout. On stop, the job pool ends
active queries through public client shutdown; each client and queued acquisition
uses the remaining native connection timeout. Finalization waits for actual work,
provider bodies, physical client end events and the idempotent pool close.

Each catalog-owned PG client also sets a positive server `statement_timeout` at
startup, using the remaining work budget at client birth (at most 540 seconds).
The job setting overrides DSN/startup options for this parameter while preserving
other options; the shared two-second checkout default does not replace that remaining job deadline; global PG settings are unchanged. A stuck
server statement therefore has a server-side timeout even after local socket close.
This is per statement from server receipt, not an absolute job/transaction deadline:
later statements restart the timer, and a multi-statement batch has no single total
budget. Long-running SQL can now fail with statement timeout; failed transactions
still need rollback, and a lost COMMIT acknowledgement remains uncertain.

Owner abort does not become delta reset, embedding_pending, failure bookkeeping
or another source attempt. Completed snapshots/cursors and revision fences remain
authoritative; cancellation during COMMIT is not proof of rollback. The catalog
command creates no Redis client. Knowledge transaction failures preserve the original
error; if rollback also fails, both are reported in AggregateError (including for
API callers), while single-error identity and SQL/release behavior stay unchanged.

The work deadline is not a hard 540/600-second process or backend-zero guarantee.
MSAL token acquisition can still ignore caller cancellation; PG shutdown can start
independently while the command continues awaiting that real auth result. Driver,
OS and remote provider teardown are separate phases. No invocation/admission
ceiling is inferred from the pool size, schedule or per-execution parallelism.
Historical CI39364412921 proved that local close alone left a server backend
waiting on a held lock; the original failure and CI39365416308 negative invariant
remain evidence, not cancellation certificates. The server-timeout tests keep the
fixture lock held through actual backend exit and separately observe server timeout
SQLSTATE 57014, aborted transaction state, rollback, local close and backend exit.
These observations do not certify C2/C4 finite-backend or a global PG maximum of
eight. Startup, idle-session lifetime, OS/driver teardown, retry and manual/CI overlap
still have no proven overall bound and cannot be assumed to contribute zero connections.

## Agent Runtime And Memory

`src/helper-agent/runtime.ts` is the only helper runtime. It projects the effective capabilities before entering `src/helper-agent/state.ts`, then builds authority-specific reads, proposal-only writes, with public sheet-music research retired. Every protected tool call asks Account again; checkpoint content never grants permission or source freshness.

The checked-in helper `PERSONA.md` and `MEMORY.md` are read-only prompt policy. Runtime conversation stays in short-lived requester checkpoints. Long-term text memory remains explicit, previewed, confirmed, PostgreSQL-backed, and 30-day retained. Group-visible memory requires an authorized requester and explicit group sharing; normal group chat is never ingested or used for named-member profiling.

Read results preserve success, not-found, ambiguity, unavailable, source type, freshness, and revision as applicable. Official schedules, saved notes, knowledge, Wikipedia, and catalog resources stay separate. A temporary sharing link is generated only after current authorization and storage-reference validation and is never checkpointed or remembered.

Writes pause for authoritative review and resume through `src/helper-agent/review.ts`; `src/runtime/action-executor.ts` performs the only commit. Admin `/last-agent-turns`, `/last-errors`, and `/last-routes` contain only allowlisted metadata and opaque support IDs.

Useful memory commands:

```text
/memories
/forget-memory <id>
/memory-status
```

`/memories` requires effective `retrieve_memory`; `/forget-memory <id>` requires effective `save_memory` authority in the current LINE scope. `/memory-status` is admin-only. Set `REDIS_URL` for cross-replica workflow state and `DATABASE_URL` for durable access, memory, catalog, and helper checkpoints.

## OneDrive And Graph

Graph access uses app-only Microsoft 365 auth. Configure the main drive id and folder ids/paths through env vars:

- `GRAPH_DRIVE_ID`
- `GRAPH_PPT_FOLDER_ITEM_ID`
- `GRAPH_POP_SHEET_DRIVE_ID` when the pop sheet source is on another drive
- `GRAPH_POP_SHEET_FOLDER_ITEM_ID`
- `GRAPH_HYMN_SHEET_FOLDER_ITEM_ID`
- `GRAPH_XIAOHA_DOCUMENT_FOLDER_ITEM_ID`
- `GRAPH_XIAOHA_IMAGE_FOLDER_ITEM_ID`
- `GRAPH_XIAOHA_OTHER_FOLDER_ITEM_ID`
- `SHEET_MUSIC_ALLOWED_EXTENSIONS`

Catalog sync recursively scans each registered OneDrive source. Cross-drive shortcuts must register the resolved remote drive and folder item ids as the source root.

## Notion Service Schedule

For the current HHC media service schedule database, use these property mappings:

- `NOTION_DATE_PROPERTY=聚會日期`
- `NOTION_MEETING_PROPERTY=聚會場次`
- `NOTION_ROLE_PROPERTY=服事崗位`
- `NOTION_PERSON_PROPERTY=服事人員`

`NOTION_SERVICE_DATABASE_ID` can be the database id. The app resolves the queryable Notion data source internally.

The production catalog sync job also registers the media team service schedule as a Notion `schedule` source and writes rows into the PostgreSQL `schedule_items` read model. Notion database reads follow every result cursor before syncing, so the read model is not limited to the first page. `query_schedule` checks that read model before any live Notion fallback, so users only ask for a service schedule; they never need to choose Notion or PostgreSQL. LINE-created schedules remain separate write-controlled schedule records and do not write back to Notion.

Schedule lookup combines SDK-provided arguments with a storage-neutral field interpreter and the profile's declarative domain resolver. `query_schedule` remains the only user-facing schedule function. The handler executes one generic domain loop over canonical or saved-schedule bindings, so media, morning prayer, street service, children's Sunday, prayer meeting, and future domains reuse the same flow without SDK branches. `save_schedule` binds previews to the domain key and revision, applies the domain write policy, and rejects confirmation if that contract changed. Notion publication first normalizes the complete source and then atomically replaces the visible snapshot; validation or publication failure leaves the prior snapshot visible.

## Dynamic Knowledge Sources

`query_knowledge` answers from profile-shared pages or databases registered by an admin. An admin adds a shared page by saying `加入知識來源 <page URL> 名稱 <display name>` in direct chat; optional bounded `aliases`, `topics`, and `sampleQueries` improve routing, while `expiresAt` makes it temporary. Administrator core, lifecycle, and routing fields are staged separately from the promoted last-known-good snapshot. A one-time schema marker preserves an intentionally staged permanent (`NULL`) expiry across later startup migrations. Remote fetch, chunking, and embedding preparation finish before one atomic publication replaces documents, chunks, embeddings, lifecycle/core fields, routing metadata, sync health, and the staging revision. A failed synchronization therefore preserves the complete previous live snapshot, and a failure from an older revision cannot mark a newer ready publication failed. Re-adding a disabled or expired source does not reactivate it before successful publication. A source that has never synchronized successfully is never routed or searched. Sources default to permanent, can be listed/synchronized/enabled/disabled, and destructive removal requires `/confirm <code>`. The page must first be shared with the configured integration.

Knowledge synchronization preserves page hierarchy, tables, lists, properties, and order in PostgreSQL. It chunks by heading, stores full-text data, and uses pgvector plus the existing Azure AI Services `text-embedding-3-small` deployment for hybrid retrieval. Exact title/date/ordinal evidence outranks semantic similarity. Embedding failure atomically publishes the complete lexical snapshot as `embedding_pending`. In helper agent mode, `query_knowledge` returns at most eight authorized excerpts with a generic knowledge source kind and does not make its former nested answer-generation call. Internal source/document/section IDs and titles stay out of SDK tool output. Expired temporary sources leave search immediately and are purged after 30 days.

Configure `EMBEDDING_PROVIDER=azure_openai`, `AZURE_OPENAI_EMBEDDING_API_KEY`, `AZURE_OPENAI_EMBEDDING_ENDPOINT=https://bible-text-embedding-resource.cognitiveservices.azure.com/`, `AZURE_OPENAI_EMBEDDING_DEPLOYMENT=text-embedding-3-small`, `AZURE_OPENAI_EMBEDDING_API_VERSION=2024-10-21`, `EMBEDDING_MODEL=text-embedding-3-small`, `EMBEDDING_BATCH_SIZE=16`, and `EMBEDDING_TIMEOUT_MS=30000`. Production deployment reuses the Bible Azure AI Services account and copies an account key directly into a workload-scoped ACA secret without printing or rotating it. The embedding model and its 1536 dimensions are a fixed contract; `EMBEDDING_DIMENSIONS` and retired direct-OpenAI settings are rejected. PostgreSQL must already have the `vector` extension; the app validates it but never installs extensions.

Helper follow-up state is the requester-scoped LangGraph checkpoint described above. It may remember prior questions and bounded tool evidence, but it never grants authority; every later tool is rebuilt and authorized from the current profile/source/requester. Schedule and knowledge follow-ups therefore ask their handlers again with current arguments instead of treating stored content as authoritative. `main` has no agent checkpoint or task frame.

## LINE Attachment Save Gate

Production profiles still allow text messages only unless `allowedMessageTypes` is explicitly expanded. When a profile allows `image` or `file`, the webhook does not immediately download, upload, or save the attachment. Direct chat stores a requester/source-scoped pending attachment session and asks `要我幫忙保存這個檔案嗎？` with `是` and `否` quick replies. Groups first require the requester-scoped two-minute upload activation described above; without it the attachment is ignored without a reply or session.

After opt-in, the bot offers exactly four purposes: `投影片`, `流行歌譜`, `詩歌歌譜`, and `小哈資料庫`. It checks the selected target's write capability, asks the requester to enter a title, and then creates a metadata-only preview with `保存` and `取消`. It does not download or scan the binary during these stages. Only after the requester replies `保存` does the bot atomically claim the pending attachment and persist one opaque work ID in a Redis-backed enqueue outbox. A successful queue send advances that record to `queued`; an ambiguous queue/Redis failure is reported as a scheduled retry, never as a successful queue handoff. The event-driven `hhc-line-bot-attachment-worker` execution leases one queue message and claims the work with a bounded token lease. Expired pre-publication claims are reclaimable and stale claim tokens cannot mutate newer work. A `publishing` lease is not reclaimed: once it expires, the work becomes an observable `publication_abandoned` terminal failure because publication may already have committed externally.

The worker downloads the LINE source only until it has durably recorded a non-secret upload descriptor and Asset identity. Redelivery with an Asset identity uses Asset get/wait/grant/download only and validates the persisted checksum, size, and detected MIME before Graph publication. If Asset completion won but recording the identity did not, the worker first replays Asset create with the same work ID and descriptor so Asset idempotency can recover the existing object without another source download. Concurrent duplicate confirmations cannot publish the same session twice. Work completion/failure first wins the fenced terminal state transition and atomically records the bounded requester-job update to apply. Queue deliveries acknowledge only durable completed, permanent-failure, and missing outcomes; transient dependencies, pending scans, and legitimate claim/publication contention remain unacknowledged. The concrete policy is a 10-minute scan deadline, 14-minute publication deadline, 30-minute replica timeout, 1-minute acknowledgement margin, 32-minute queue visibility, 35-minute claim lease, and 90-minute work/job retention. OneDrive upload and catalog upsert remain one logical commit.

The attachment binary is fetched outbound from the finite attachment worker through the LINE Content API; it is not part of the inbound webhook JSON. API Gateway, Dapr, and Fastify webhook body limits therefore remain unchanged.

Supported attachment targets in this flow:

- `投影片`: writes to the `ppt_slides` OneDrive root and indexes `ppt_slide`.
- `流行歌譜`: writes to the `pop_sheet_music` OneDrive root and indexes `pop_sheet`.
- `詩歌歌譜`: writes to the `hymn_sheet_music` OneDrive root and indexes `hymn_sheet`.
- `小哈資料庫` / `教會資料`: writes to `xiaoha_database` subfolders and indexes `church_document`, `church_image`, or `church_other` with 90-day retention.

The finite attachment Job uses a dedicated managed identity to consume the queue and call Asset API through internal ingress. It creates an idempotent `line.group.file` asset, waits for Asset's durable scan result, downloads only a clean granted asset, verifies its persisted descriptor again, then publishes through the existing Graph and catalog path. Pending scans and transient Asset failures leave the queue delivery unacknowledged for retry; infected, invalid, or permanent Asset failures transition durably before acknowledgement. The Job does not receive storage keys, queue connection strings, ClamAV configuration, LINE channel secrets, Account authorization, LLM keys, Notion credentials, or observability secrets. Asset API owns malware scanning, signature freshness, and EICAR assurance.

## Runtime Secrets

Do not commit real `.env` files. In Azure Container Apps, store only real credentials in ACA secrets:

- `LINE_HELPER_CHANNEL_SECRET` and `LINE_HELPER_CHANNEL_ACCESS_TOKEN`
- `DEEPSEEK_API_KEY`
- `AZURE_OPENAI_EMBEDDING_API_KEY`
- `DATABASE_URL` and `REDIS_URL`
- `NOTION_TOKEN`
- `GRAPH_CLIENT_SECRET`
- `ATTACHMENT_SCAN_QUEUE_URL` as the queue-scoped bot producer secret
- Asset and Operations internal HTTPS requests use the canonical `X-HHC-Caller-App-Id: hhc-line-function-bot` header without Entra access tokens. Queue/storage and Graph credentials remain independent.

`config/profiles.json` is intentionally non-sensitive and is packaged in the image. Do not set `BOT_PROFILES_JSON` or `BOT_PROFILES_BASE64_JSON`; the runtime rejects both.

## Governance

The app assigns a request id to each handled LINE event and includes it in route observer logs, recent route diagnostics, and recent error records. Basic per-source rate limiting is enabled by default:

Media Sync binding-code creation, group binding, and binding removal also commit an exact central Audit event to `audit_outboxes` in the same PostgreSQL transaction as the owned mutation. The separate dispatcher posts only the released `hhc-line-function-bot` catalog fixture through Dapr; existing local access/audit history remains independent. Dispatch is dark by default:

```text
AUDIT_DISPATCH_ENABLED=false
AUDIT_APP_ID=audit-log
# AUDIT_TOKEN is required only when dispatch is enabled.
```

`AUDIT_TOKEN` is a private caller credential and must never become a human permission, profile capability, or checked-in value. The Admin actor that issues a one-time binding code remains the accountable Account user for the later code-consumption binding event; the LINE user/group identifiers are not copied into central Audit metadata.

Production enables this dispatcher only through the bot system identity's single `Key Vault Secrets User` grant on its own Audit token; the token value is never copied into the manifest or release configuration.

- `RATE_LIMIT_ENABLED=true`
- `RATE_LIMIT_WINDOW_MS=60000`
- `RATE_LIMIT_MAX_REQUESTS=20`
- `RATE_LIMIT_GROUP_MAX_REQUESTS=100`
- `LAST_ERRORS_MAX_ENTRIES=20`

Automatic Media Sync intake in registered, bound helper groups does not consume conversation rate-limit quota. Bulk images and files remain silent and use the existing durable sync pipeline. Explicit manual image/file saves retain their conversation rate limit and Account authorization checks.

When Redis is configured, rate limits use atomic Redis counters. Recent routes and errors are sanitized before storage and do not include raw user text, function queries, invite codes, LINE reply tokens, credential URLs, or secrets. After the first successful controlled function in a profile/source/requester scope, an atomic 365-day marker emits one allowlisted `first_success` product event containing only the action and `success` result class. Registration, clarification, result-class, write-completion, latency, and retry events follow the same no-raw-content rule; telemetry failure never changes the reply.

## Smoke Testing

Use the signed webhook smoke tool for local or deployed webhook checks:

```powershell
pnpm smoke:webhook --url http://localhost:3000/api/line/webhook/helper --secret PLACEHOLDER_LINE_CHANNEL_SECRET --text "小哈"
```

Operational details are in `docs/runbooks/production-operations.md`.

## GitHub pull request and release flow

`main` is protected by a no-bypass GitHub ruleset. Every change—including changes made by administrators or automated agents—must use a pull request and pass the required `PR CI` check. No approving review is required, so an agent may enable auto-merge and GitHub will squash the PR after CI succeeds.

`.github/workflows/ci.yml` runs for every pull request targeting `main`, including documentation-only changes. It installs dependencies and runs formatting, typecheck, lint, tests, production-profile validation, the SDK agent eval, the SDK acceptance gate, the owned real-dependency integration gate, and TypeScript compilation. A validation failure blocks the PR and does not create a production deployment.

`.github/workflows/release.yml` runs only after app, build, or deployment inputs are merged to `main`, or through an explicit manual dispatch. It does not repeat the pnpm validation suite. It authenticates to Azure through the main-only `production-actions` environment OIDC credential, builds the production image with `az acr build`, and publishes these ACR tags:

```text
alive.azurecr.io/alive/hhc-line-function-bot:<branch>-<githubRunId>
alive.azurecr.io/alive/hhc-line-function-bot:latest
```

Bot deployment is manifest-driven: `aca.containerapp.yaml` owns the bot's Dapr, ingress, probe, scale, resource, mount, and environment-variable structure, while `scripts/deploy-aca.sh` owns environment-specific values, secret-reference names and values, image selection, rendering, apply order, and rollout verification. It applies and verifies Dapr configuration. The Terraform-owned attachment Job uses the same immutable runtime image and a dedicated managed identity for ACR, queue consumption, and internal Asset API access.

Documentation-only merges do not trigger `Production Release`. GitHub Actions is the sole CI/CD system for this repository; the former Azure DevOps pipeline and its YAML definition have been removed.

Agents should create a `codex/*` branch, push it, open a PR, and request auto-merge. They must not push directly to `main`, force push the protected branch, or add a ruleset bypass. A failed `PR CI` run is a validation failure; a failed post-merge `Production Release` run is a distinct production build or deployment failure.

### R5.0 release assurance status

R4.1 production verification and R5.0 production acceptance describe the prior controlled-agent release. The authorized helper SDK redesign requires a new PR, release, and production acceptance; it does not add SaaS or a local model.

For a reviewed maintenance window, dispatch `Production Release` with `public_expectation=maintenance` (the default is `normal`). The deployment requires the Gateway's active traffic to be in maintenance mode and its exact maintenance response; it still runs all existing internal, Account, worker-definition, provider-isolation, and rollback gates plus the three private HTTP probes. Its report is explicitly `private_verified_public_pending`, never a passed public release. The separate `public_acceptance` job exits with `PUBLIC_ACCEPTANCE_PENDING` / code 42 while maintenance remains on. After all serving dependencies are restored and the Gateway is deliberately reopened, **rerun failed jobs in that same run**: only acceptance and the downstream OpenAPI publisher repeat; deployment, migrations, and the successful build job do not. Acceptance pins the original immutable artifact, run, commit, revision, image, and Redis namespace/cutoff across the API and workers, then requires the original complete signed-empty helper/main webhook checks to return 200. An unrelated 503, missing receipt, changed fence, or changed revision fails closed. Public acceptance failure does not automatically roll back an internally accepted deployment.

The release updates the catalog Job before normally resuming its schedule. If no execution belongs to this deployment, it starts exactly one owned bootstrap; an ambiguous start is never retried automatically. The gate reads every available execution page, verifies the actual execution image and deployment start time, rejects unknown states or old active images, and waits for all current executions to end naturally with a fresh success. It never stops an execution. A manual/scheduled race may produce at most two concurrent catalog executions: pool 2 each plus the finite attachment Job's pool 2 stays within the existing LINE Jobs connection budget of 6 (inside the platform's 48-connection Jobs reserve). It does not change pools, cron, or resource sizes. The deferred public gate rechecks this new-image catalog evidence without starting another execution. Other held Jobs remain under the maintenance owner's normal restoration procedure; catalog must not receive an additional manual start from that procedure.

`Production Release` records its provider-free deployment transaction in `artifacts/release-assurance/report.json`. The `hhc-line-bot-release-probe` sends separately signed empty `events: []` webhooks through the public gateway to `helper` and `main`. It records the explicit `gateway_helper_signed_empty_webhook` and `gateway_main_signed_empty_webhook` checks, while the report attests `providerRequests: { deepseek: 0, embedding: 0 }`. These checks prove the Gateway→Dapr→selected-profile route, configured signature acceptance, and empty-batch early return. They do not prove LINE platform delivery, LINE Console secret correctness, reply-token behavior, or provider availability during normal turns; the provider count is an attestation for this provider-free release path, not runtime telemetry. The weekly `hhc-line-bot-periodic-assurance` job writes `artifacts/release-assurance/periodic-report.json` with dependency evidence independent of release acceptance. Its Asset check uses a fixed tiny clean-text payload with a unique assurance owner and restricted visibility, grants only service read, verifies downloaded bytes, and always revokes and owner-verifies the exact soft-delete. Cleanup failure fails the assurance. It does not publish a public URL or touch LINE, Graph, or the catalog.

Before the first production write, release requires the human-recorded
`LINE_PROVIDER_CONSOLE_VERIFIED_ID` to equal the provider ID already configured
for every account-link-enabled profile. This is a checkpoint, not repository
proof of LINE Console ownership. After the target revision is ready, the
`account_preflight` gate calls Account through the bot's Dapr sidecar. It checks
that every `permissionRequiredFunctions` entry has its exact derived RBAC
record, that a disposable identity remains unbound, and that an unknown binding
challenge is rejected. The gate never creates a permission or binding and its
output contains function names and bounded outcomes only. Failure uses the
existing known-good revision-copy rollback. Public forged-caller rejection is
owned by API Gateway smoke; neither check proves LINE delivery or a real-device
reply.

The accepted baseline is production release [30237001171](https://github.com/HallelujahHomeChurch/hhc-line-function-bot/actions/runs/30237001171), which deployed revision `hhc-line-function-bot--0000149` with all 15 release checks passing, and weekly assurance [30237568728](https://github.com/HallelujahHomeChurch/hhc-line-function-bot/actions/runs/30237568728), whose seven dependency checks passed. Both reports attest zero DeepSeek and zero embedding requests.

## Verification

```powershell
pnpm format:check
pnpm typecheck
pnpm lint
pnpm test
pnpm config:validate
pnpm eval:admin
pnpm eval:agent
pnpm eval:retrieval-product
pnpm eval:kernel
pnpm eval:kernel:integration
pnpm build
```

Optional live helper agent check:

```powershell
pnpm eval:sdk-agent --live
```

Helper slow text and confirmation operations use a four-second inline budget, then return “查看結果” while the operation continues. Result retention is thirty minutes; retrieval rechecks requester scope and every recorded capability dependency. This budget starts at the agent operation, not webhook receipt, and in-process work is not restartable after a container restart.

Weekly Paper downloads in the main profile honor the Website API public-access switch. When the API returns `bulletin_disabled`, the bot rechecks the linked Account’s current LINE function permission. An active authorized account receives only the fixed website entry, where website login and current bulletin access policy are checked again. Unbound users are directed to the existing `登入` binding flow; inactive or unauthorized accounts receive an access-denied explanation. Account failures return an unavailable response without a button. No private PDF URL or bulletin content is sent through LINE. Previously delivered PDF links are denied by Asset API after grant revocation completes; downloaded or cached copies cannot be recalled.

### Account nickname rollout

`main` selects the one-field nickname flow only when the current Account authorization response declares `nickname_write_enabled: true`. Missing/false retains the legacy two-field flow. Every continuation and confirmation rechecks Account authority; a mode change invalidates the old preview. The profile client accepts the exact legacy response or the known additive nickname response, and rejects unrelated identity/private fields. Deploy this consumer before enabling nickname writes in Account; do not infer installed-consumer readiness from local tests.

Collection managers can inspect receipt-window synchronization status through the
read-only [status API](docs/media-sync-status.md). Counts deduplicate each source
across automatic/manual publication and never claim a LINE sharing batch total.

### Conversational rate limits

Ordinary group conversation is checked for admission before consuming dialogue quota.
The default requester allowance is 20 admitted turns per 60 seconds, independently
scoped to profile, chat, and requester. `RATE_LIMIT_GROUP_MAX_REQUESTS` separately
bounds each group's admitted turns (default 100 per window). Bound automatic media
sync does not consume either conversational bucket; manual uploads retain their
existing authorization. Anonymous group registration/binding commands share a
bounded anonymous bucket and do not open requester conversation state.

Redis atomically creates/repairs bucket expiry and claims at most one warning attempt
per exhausted bucket/window. Delivery can fail after the claim; the warning is not
retried. The legacy group key remains the group resource bucket and direct-user keys
are unchanged, so rolling upgrades preserve their counts until natural expiry.
Old replicas still use the old group-wide limit and notification behavior until drained;
requester fairness and notification guarantees apply only after all replicas upgrade.
The in-memory implementation is for single-process operation and tests.

### Webhook recovery and uncertain operations

Ordinary events use owner-fenced receipts on the existing Redis key namespace.
A two-minute lease is renewed while the process is alive. Pre-dispatch admission
failures can be retried; once execution starts, a lost lease is uncertain and cannot
re-run the handler. Terminal deduplication lasts seven days. Legacy receipts remain
recognized during rolling deployment; drain in-flight turns before rollback.

Agent and approval turns persist their event-to-job association before dispatch.
The long-running reply is a result handle, not a durable worker queue. If a process
crashes after dispatch, the result becomes uncertain when its execution lease ends.
A handler exception or result-store outage does not prove the write was rolled back.
The result button asks for operational reconciliation instead of inviting another
write. Successful business results and LINE delivery are tracked separately; an
unknown reply result does not retry the action or reuse the reply token.

### Conversation continuity

Admitted requester supplements can continue before the first answer. Text, buttons,
accepted replies and explicit quotes share generation fences; active conversations
do not reset at 64 messages. Separate accepted messages are processed sequentially
and may receive separate replies. Short-term context still expires after 15/30
minutes in groups/direct chat, with explicit lifecycle context on reuse.

Checkpoints retain safe delivered reply text rather than an unselected model
answer. An explicit public group read quote can trigger a fresh authorized lookup
for another requester, with only the explicitly quoted public reply's safe excerpt
to identify old list items; private history, notes and approvals stay isolated.
Group text requires a fresh explicit invocation: a Bot mention, a valid known Bot
quote, or a conservative vocative such as `小哈，幫我找…`. A leading name followed
by commentary (such as `小哈今天又亂回`) does not qualify. Active windows, drafts,
attachment sessions and numeric selections never admit unaddressed text. Ambient
messages stop before quota, system actions, model calls, errors and waiting jobs.
Member/unknown quotes cannot wake the helper; there is no model admission decision.
Once explicitly addressed, safe quote understanding and requester isolation remain.
For free-text follow-ups, reply to the Bot message or invoke it again; finite
choices use existing buttons. A quote never approves or cancels an action.
`get_conversation_state` reports current scoped work and finite media counts; an
unknown outcome is never reported as completed. See the
[implementation plan](docs/superpowers/plans/2026-10-17-line-context-continuity.md)
for advisor findings, tests and acceptance limits.

### Runtime state migration recovery

The receipt/publication-journal v2 rollout must not automatically downgrade to a
legacy runtime or mixed worker set. Release snapshots compare the prior
`LINE_RUNTIME_STATE_CONTRACT` and worker digests before production mutation. A
failed first migration retains the current workloads and reports rollback failed;
recovery requires a compatible forward release. Once a healthy matching v2 set is
established, normal reviewed digest rollback remains available. Keep lifecycle
controls disabled until older worker revisions and finite executions are drained.

Catalog-sync and attachment Jobs use a separate Key Vault reference
`hhc-line-jobs-database-url` for the shared `hhc_line_jobs` login (cap6). The
API and persistent attachment worker keep their runtime login. Periodic
assurance and release probe do not open PG pools. Provision
the capped credential and narrow secret-read access for both Job identities
with admission paused before release; metadata preflight rejects a missing
credential. This source change does not provision credentials or permissions.

### Archived helper lifecycle

Production uses `LINE_HARNESS_HANDOFF=true`: signed helper events are relayed to
Harness after legacy unsend processing. Public main and old search/media
management routes are unavailable. OneDrive search, schedule and memory features
are archived; the shared library and existing deadlines are unchanged.

The attachment app scales from its work queue only. Meeting cron windows, pulse
consumption and the warmer scheduler are removed. The old catalog-sync Job is
retired through the existing deployment transaction; rollback restores its saved
manifest. The main service still purges expired knowledge/memory records, and
retained Asset/Graph lifecycle, queue recovery and webhook cleanup remain owned
until their existing obligations are discharged. No bulk deletion is performed.

Redis full/partial/stale loss requires the [bounded recovery procedure](docs/runbooks/redis-loss-recovery.md). The offline planner does not authorize replay; signed-event cutoff and a consistent new namespace retire old one-shot authority while unknown effects remain quarantined. The default recovery configuration is inactive.

Normal releases build and deploy in the existing production job. The one-time
maintenance admission is complete and is not a permanent manual/PG approval gate.
Production remains main-only through the protected `production-actions`
environment, scoped OIDC trust, PR CI and the existing deployment concurrency.

Release success requires the target image, healthy traffic, PG/Redis readiness,
Account contract, Dapr/ingress, bounded worker definitions/bootstrap and signed
empty Gateway smoke checks. `catalog_job` verifies the retired Job is absent.
See the production operations runbook.

### Optional bounded group history

Phase B is disabled by default. Same-group members (including later joiners) may read only that group's enabled shared history; no cross-group or private checkpoint disclosure is allowed. See [activation, migration, evidence and restore gates](docs/runbooks/group-history.md). No production collection is enabled by this source change.

### Group conversation follow-up

A fresh explicit address is required for each group text: `小哈，幫我查…`, a bounded greeting such as `Hi 小哈`, a self mention, a valid Bot quote, or a scoped button. Third-person mentions and a previous conversation window do not grant admission. Direct chat does not require a wake word.

Capability questions use the same deterministic menu classifier. Finite domain choices use existing requester-bound one-shot buttons. Structured missing-input replies and unbuttoned questions ending in `?` or `？` include a short quote/reinvoke instruction; ordinary final answers and approval previews are unchanged. This is presentation, not a semantic admission classifier. Model wording without a question mark still relies on the existing prompt instruction; real-provider UX needs separate acceptance.

Active bound group images/files continue through LINE media sync before conversational quota. That burst-protection fix is retained. Non-sync group attachments also bypass chat quota, while the existing requester upload intent, save permission, size validation and worker controls still govern manual intake. Unrelated attachments remain silent. Manual bound video/audio opt-in replies use the same scoped group buttons as image/file replies.

## Helper conversation and saved notes

Helper supports general explanation, analysis, comparison, planning, writing, translation
and organization without a topic-specific function or automatic saving. Follow-ups retain
only the admitted requester's short-lived context; group messages still need invocation,
a valid Bot quote or a scoped button. No additional classifier or web search is enabled.

Ask to list saved notes, show one note in full, replace a unique original phrase, or delete
a note. Changes and deletions (including `/forget-memory`) require a preview and explicit
confirmation, current Account permission and ownership/admin authority. Updates preserve
the original 30-day expiry and reject concurrent revisions. Whole-note replacement requires
user-provided content; truncated search excerpts never reconstruct authoritative text.
Group previews are visible to the group even when later note retrieval is private.

See [P0–P2 acceptance and rollback](docs/runbooks/helper-conversation-notes-acceptance.md).

### Explicit public web search

Send `小哈，公開搜尋：台南本週展覽` (or the same prefix in direct chat). Only the
new question after the colon goes to public search; private notes, quotes and conversation
history are not sent. General conversation does not automatically search. The current
limits default to 60 searches per direct user and 300 shared per group per Asia/Taipei day.
Full administrators can change both limits or disable search at Admin Console → Helper search settings
(`/operations/helper-search`). Settings persist in PostgreSQL, take effect on new reservations,
and never reset Redis usage. Groups do not consume direct-user quotas.
A timeout or unknown completion consumes the reserved quota; there is no automatic retry.

Search results include clickable sources and are retained for ten minutes in the current
requester's source. To save one, send the displayed `小哈，保存搜尋結果 <result ID>`
line and confirm the complete preview. Existing Account write permissions apply. Reset,
expiry or revoked access prevents recovering the result. Group replies and previews are
visible to group members. Saved notes still expire after thirty days.

The OpenAI-only search adapter uses the existing API key and scoped proxy, with no
provider fallback. It requires Redis and PostgreSQL quote state and fails closed when
they are unavailable. See [search bounds and cost observation](docs/runbooks/helper-public-search.md).

### Transport failure evidence

HTTP ingress and the fixed internal Account, Asset, Audit and Operations clients
retain validated request/trace correlation without depending on span sampling.
Failures and operations taking at least two seconds emit fixed-field status,
phase and duration records; internal JSON-body failures are recorded separately.
No raw URL, headers, exception text, profile/member identity or provider payload
is logged. Provider SDKs and signed upload/download targets do not receive this
internal trace context. This is best-effort log correlation, not an OTLP exporter
or durable audit; background calls without an ingress context start independent
unsampled correlation roots.

Runtime PostgreSQL pools tag `application_name` with `CONTAINER_APP_REVISION`.
ASCII names up to 63 bytes are exact; longer names use a 46-byte prefix and a
16-hex SHA-256 suffix. Invalid nonprintable/non-ASCII names use `revision-` plus
the same hash; outside Azure, configured application names remain unchanged.
Runtime-owned pressure timers log fixed global `waitingCount`, `totalCount` and
`idleCount` only while checkout waiters exist, every 15 seconds and on shutdown.
These counters do not attribute a wait to one request. LINE does not currently
record individual PostgreSQL query or checkout durations; HTTP/job outcomes and
global pool pressure must not be presented as complete query causality.

### Candidate Asset workload authentication (L1)

`ASSET_WORKLOAD_AUTH_ENABLED` defaults to `false`. The API composition root,
attachment worker and periodic assurance adapter accept the same optional
`ASSET_WORKLOAD_AUTH_AUDIENCE` and explicit `ASSET_WORKLOAD_AUTH_CLIENT_ID`.
Enabling requires a fixed private HTTPS Asset origin; the existing Azure identity
SDK obtains/caches an audience-bound token with a two-second acquisition budget.
Only internal requests receive `X-HHC-Workload-Authorization`. Acquisition failure,
expired/malformed tokens and redirects never fall back to caller-header trust.
Binary upload paths strip service credentials, including echoed upload headers.

The attachment queue identity remains separate. AS2 must map each app/job identity
to its reviewed LINE caller; the verified original principal is request provenance,
not a new durable audit field. Existing owner and service-grant subjects remain
`hhc-line-function-bot`. No scope/profile/namespace expansion is included.

This is a disabled candidate dependent on Asset AS2 and verified I1 issuer,
audience, principal and role mapping. Roll back the consumer to legacy only while
that caller's reviewed Asset legacy route remains accepted; never disable token
validation as a fallback for an invalid token. No enablement or live probe was run.

J2 characterization retains the existing 35-minute work lease, 32-minute queue
visibility, 10-minute scan deadline, 14-minute publication deadline, finite worker,
durable retry/outbox and unknown-publication protections. Lifecycle tests cover
lease loss, readiness, queue acknowledgement and repair. Job DB budget changes
remain in existing PR #166; this transport adds no queue, table, scanner, replica or
provider work. Live job capacity and savings remain unverified.

### Verified Asset readiness compatibility

The Asset reader accepts optional version-1 `processingReadiness` and `safetyEvidence` before workload transport is enabled. Unknown/null versions, states or contradictory lifecycle metadata fail closed. LINE requires actual malware-scan evidence and the existing nonempty signature; trusted bulletin derivation is never a scan substitute. Legacy responses without these optional fields keep their existing validation. This is a reader-only follow-up to the default-off workload transport; no runtime setting is enabled. Producer candidate: Asset AS4 `498165f1231ff6082c33d2ebcfc5b5d7aabd13ab`. Live principal, renewal and lifecycle acceptance remain rollout gates.

### Dedicated booking accounts

The vehicle and venue accounts use separate signed relays at
`/api/line/webhook/booking-vehicle` and `/api/line/webhook/booking-venue`.
Each requires its own versioned `BOOKING_VEHICLE_CHANNEL_SECRET` and
`BOOKING_VEHICLE_BOT_ID`, or the corresponding `BOOKING_VENUE_*` pair.
An absent pair leaves that endpoint disabled. The relay verifies the raw body
signature and configured destination before forwarding the unchanged signed
batch to the matching private Harness endpoint. It requires no reply token
credential. Resource admission, binding, replies, and optional LIFF journeys
belong to the corresponding Harness profile. Configure and verify each
recipient independently before assigning its LINE Developers webhook.

Release configuration uses the protected environment variable `BOOKING_RELAY_BOT_IDS` with a JSON object mapping each enabled `vehicle` or `venue` to its destination Bot ID. Before enabling a route, bind its ACA secret reference `booking-vehicle-channel-secret` or `booking-venue-channel-secret` to the same pinned version of the corresponding Harness signing secret. Remove its entry to close the route independently. The Azure Container App name selects the private target: `hhc-line-function-bot` forwards to `hhc-line-harness-api`, and `hhc-line-function-bot-test` forwards to `hhc-line-harness-api-test`. An unrecognized app name cannot enable booking. Provision separate test channel identities and signing secrets.
