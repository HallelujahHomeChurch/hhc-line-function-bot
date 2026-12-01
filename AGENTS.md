# AGENTS.md

## Startup Context

- This repo is `hhc-line-function-bot`, a TypeScript/Fastify LINE webhook service.
- `helper` uses one LangChain/LangGraph agent with a profile-selected OpenAI or DeepSeek model and server-owned tools.
- `main` is a deterministic provider-free runtime for public and self-service functions.
- Runtime behavior is controlled by bot profiles, capability toggles, access policy, and state stores.
- Group context is requester-scoped and short-lived; never feed raw whole-group chat into the model. Explicit public group read references carry a server-produced safe locator plus only the explicitly quoted public Bot reply's safe excerpt and require a fresh read under the current requester; never share checkpoints, saved notes, drafts or approvals. An explicitly quoted, already-admitted safe member message may supply only that message in the same group; it must not wake the Bot by itself or grant authority.
- Public `/healthz` is minimal liveness. Public `/readyz` checks only Postgres and Redis. Detailed dependency status belongs in admin-only direct-chat `/diag`.
- Keep public repo safety in mind: never commit real `.env` files, tokens, IDs, or secrets.

Read these first when starting work:

1. `README.md` for product behavior, configuration, commands, and deployment context.
2. `docs/architecture-context.md` for request flow, boundaries, and debug entry points.
3. `src/transport/line/webhook-routes.ts` for signed ingress, access checks, commands, and exceptional workflows.
4. `src/runtime/profile-runtime.ts`, `src/runtime/main-runtime.ts`, and `src/helper-agent/runtime.ts` for profile dispatch.
5. `src/helper-agent/agent.ts`, `state.ts`, `policy-gateway.ts`, `read-tools.ts`, `write-tools.ts`, and `review.ts` for model, context, authority, tools, and server approval.
6. `src/runtime/action-executor.ts` and `src/capabilities/catalog.ts` for side effects and capability metadata.
7. `src/transport/line/attachment-intake.ts`, `src/state/*`, `src/cache/*`, and `src/redis.ts` for deterministic workflow state.
8. `src/__tests__/*` before changing behavior; tests are the executable map.

## Production retirement boundary

With `LINE_HARNESS_HANDOFF=true`, old search/media management and normal helper/main functions are archived. Preserve signed helper relay, unsend, retained file deadlines, queue recovery and cleanup. Do not restore the retired catalog schedule, meeting cron, warm pulses or knowledge embedding backfill. The older capability documentation below describes retained source/recovery behavior, not active product features.

The optional `booking-vehicle` and `booking-venue` paths are signed relays only. Keep their distinct channel signatures, destination checks, and fixed Harness targets outside the legacy function catalog. Booking resource admission and user interactions belong to Harness and Operations.

## Current Product Shape

- One service can host multiple LINE bot profiles on canonical webhook paths, for example `/api/line/webhook/helper`.
- Profile names must be lowercase URL-safe names, and `webhookPath` must equal `/api/line/webhook/{profileName}`. Do not reintroduce `/line/{profile}/webhook`.
- Each profile has its own LINE credential references, access policy, wake-word behavior, and enabled functions.
- The intended split is:
  - `helper`: managed direct users/groups, registration enabled, profile-selected OpenAI or DeepSeek SDK agent.
  - `main`: public direct users, groups blocked, registration disabled, provider-free, with protected member Weekly Paper access and Account-authorized own-profile updates.
- Access registration is profile-scoped. Do not make user/group registration global unless the user explicitly asks.
- Administrator authority comes from a current linked Account administrator role and is rechecked for each protected operation. Legacy bootstrap or allowlist fields should not be reintroduced.
- Production profile source is `config/profiles.json`, loaded from `PROFILE_CONFIG_PATH=/app/config/profiles.json`. It must use `channelSecretEnv` and `channelAccessTokenEnv`; do not put real LINE credentials or user IDs in the file.
- The LINE bot must not expose provider OAuth callback routes. Do not add `/api/line/llm-auth/*`; use API keys from ACA/local secrets for remote providers.
- Optional `OPENAI_PROXY_URL` is a helper OpenAI-only CONNECT transport. Never set global proxy/dispatcher settings or reuse Codex/other agent credentials. Proxy support alone does not enable provider fallback.
- Optional helper `agent.fallback` is default-off, OpenAI-to-DeepSeek only, with both providers explicitly allowed. It uses scoped PostgreSQL pins and a Redis circuit; never reset budgets, replay tools, or infer authority during provider switching. See `docs/runbooks/helper-provider-failover.md`.
- Remote API providers `openai` and `deepseek` are profile-scoped; `main` intentionally keeps an empty provider allowlist. Provider switching and Luna Chat Completions requirements are in `docs/runbooks/helper-provider-comparison.md`.
- Helper persona and memory rules come from `config/agents/helper/PERSONA.md` and `MEMORY.md`, loaded through restricted profile-relative paths. Treat them as read-only prompt policy and never append runtime content. Keep house-church quote/golden-sentence behavior out of the persona; it should become a separate function if needed.

## Function Surface

The first-class functions are:

- `find_ppt_slides`: search configured `.pptx`, `.ppt`, `.key`, or `.odp` presentation files and return temporary sharing links.
- `query_schedule`: query configured service schedule sources and return a focused service list without exposing the source.
- `find_sheet_music`: search the catalog-backed pop and hymn sheet-music sources and return temporary sharing links.
- `find_resource`: search authorized general church catalog sources without competing with explicit schedule, slide, or sheet-music intent.
- `query_wikipedia`: query Wikipedia for supported factual lookups.
- `query_public_web`: explicit fresh public questions only, bounded OpenAI Responses web search, server-delivered citations, atomic Redis quotas and scoped ten-minute result records. See `docs/runbooks/helper-public-search.md`.
- `query_knowledge`: query admin-registered, profile-shared Notion knowledge through PostgreSQL full-text plus pgvector retrieval and a grounded LLM answer; do not create travel/SOP-specific variants.
- `save_schedule`: preview and manage profile-shared structured service schedules with one-year retention.
- `save_resource`: controlled LINE image/file attachment intake with purpose, validation, ClamAV scanning, confirmation, OneDrive publication, catalog upsert, and audit. It is enabled on `helper`, but write-function policy keeps it Account-admin/permission only.
- `save_memory`: explicit 30-day text memory with preview/confirmation. It is enabled on `helper`, but only Account-authorized requesters can write and explicitly create group-visible memory in a registered group.
- `retrieve_memory`: query visible explicit text memories in the current LINE source. It is enabled as a profile-global read function on `helper`.
- `update_own_profile`: direct-only nickname update (legacy first/last-name collection until Account enables nickname writes) for the linked active caller, using exact intents, deterministic required-field collection, preview, a live Account binding check, and explicit confirmation. It is self-service only on provider-free `main` and never creates task or memory state.
- Intro/help behavior is not a normal function execution path; keep it friendly and do not expose implementation details such as OneDrive or Notion to ordinary users.
- User functions, admin actions, and system actions are separate action kinds. Do not add management behavior to `enabledFunctions`.
- Admin natural language is direct-chat only. It may route to selected admin actions, currently invite-code creation, after admin identity and source policy checks.
- Admin actions must go through the action catalog, policy gate, admin action registry, audit, and sanitized route observability.
- Destructive admin actions must use `/confirm <code>`. `security_change` actions such as invite-code creation remain admin direct-only and audited unless explicitly reclassified.

When adding or changing a function:

- Add or update the function definition.
- Include capability metadata: `displayName`, `shortDescription`, `examples`, `requires`, `scope`, `sideEffectLevel`, `allowedSources`, `requiredSlots`, `resourcePolicy`, `memoryPolicy`, and `clarificationPrompt`.
- Every helper function must provide a bounded intent list and semantic tool description. Keep authority and validation in the server-owned tool adapter and handler schema.
- Read handlers must return a structured `agentResult` envelope for success, not-found, ambiguity, and unavailable outcomes. Expose only bounded safe evidence and reply data to the SDK model.
- Arbitrary administrator-added knowledge domains—including trips, SOPs, policies, and ministry material—must reuse dynamic-source metadata plus `query_knowledge`; do not add per-domain adapters or capabilities. Add a source adapter only for a genuinely new storage/API technology behind the existing product capability, and add a new capability contract only for genuinely separate product behavior. Never add function-specific branches to the helper SDK wrapper or top-level workflow flow.
- Add it to `CAPABILITY_CATALOG` and update the owning helper read/write tool or narrow `main` handler.
- Keep missing-value behavior in the schema/domain contract or the narrow deterministic `main` flow.
- Add postback/numeric selection behavior if multiple results are possible.
- Add tests for enabled, disabled, unclear, deny, missing-slot, and multi-result cases.
- Add SDK tests for tool visibility, strict arguments, authorization recheck, bounded evidence, checkpoint isolation, and write preview behavior. Add direct-handler tests when `main` is affected.
- Update README and this file if the behavior changes how agents should work.

When adding or changing an admin action:

- Add the action name and metadata to the action catalog.
- Add or update policy tests for auth, source policy, side effect, and confirmation behavior.
- Register the handler in the admin action registry instead of adding execution logic to `server.ts`.
- Add admin router/eval cases and run `pnpm eval:admin`.
- Add observability tests that verify `/last-routes` does not expose raw messages or secrets.
- Keep telemetry, last routes, and last errors sanitized by construction.

## Architecture Map

- `src/index.ts`: load configuration, create the production runtime, and listen.
- `src/bootstrap/create-production-runtime.ts`: sole production composition root.
- `src/transport/line/webhook-routes.ts`: signed LINE ingress, access/engagement checks, commands, postbacks, deterministic attachment and selection flows, then profile dispatch.
- `src/runtime/profile-runtime.ts`: maps one profile name to one runtime.
- `src/runtime/main-runtime.ts`: deterministic Weekly Paper and own-profile behavior with zero model or embedding calls.
- `src/helper-agent/runtime.ts`: helper turn construction, effective capability projection, review resume, authoritative result selection, and bounded error response.
- `src/helper-agent/agent.ts`: the sole `createAgent` composition and context/call middleware.
- `src/helper-agent/state.ts`: HMAC thread scope, 30-minute direct and 15-minute group idle TTL, reset, cleanup, and same-thread serialization.
- `src/helper-agent/policy-gateway.ts`: strict arguments, source policy, per-call authorization, bounded typed projection, and tool budget.
- `src/helper-agent/read-tools.ts`: separate authority-specific read tools; legacy sheet-music research is retired. Explicit public search uses its own restricted capability.
- `src/helper-agent/write-tools.ts` and `review.ts`: ordinary SDK draft tools and opaque one-shot server approval state.
- `src/runtime/action-executor.ts`: live authorization, policy/revision checks, idempotent execution, and durable result persistence.
- `src/capabilities/catalog.ts`: canonical capability metadata and definitions.
- `src/transport/line/attachment-intake.ts`: the only executable LINE attachment intake path.
- `src/architecture/dependency-rules.ts`: enforced import direction used by `pnpm architecture:check`.
- `src/testing/*`: explicit in-memory construction for tests; production code must not import it.

The retired SDK compatibility wrapper, turn-state engine, generic pending/slot/resolution orchestration, factory-array module registry, and semantic router are absent. Do not recreate them. Helper ambiguity and follow-up stay in the requester checkpoint and make a fresh authorized tool call. `main` keeps only its narrow profile-update session.

## Access And Admin Model

- Ordinary users should use natural language, `/registry <code>`, `/help`, or `/whoami`.
- Slash admin commands are gated by the linked Account administrator role or DB-managed admin principals.
- Natural-language admin actions are gated the same way and must not run in groups.
- `adminDirectOnly` means admin commands should only run from direct chat except explicitly group-scoped commands.
- Registration is invite-code based:
  - Admins create one-time codes with `/invite-code-create`.
  - Admins may also create one-time codes through direct-chat natural language.
  - The reply must include a standalone `/registry <code>` line for copy/paste.
  - A direct user or group sends `/registry <code>` and is opened immediately.
  - Display names come from the LINE SDK, not typed command arguments.
  - Do not reintroduce pending approval commands or admin group self-registration.
- Use `/help` for public command/function help.
- Use `/help admin` for common grouped admin commands and `/help admin all` for advanced diagnostics.
- Prefer consistent names such as `/user-remove`, `/group-remove`, `/access-list`, and `/invite-code-create`.
- Do not bring back old `allow-*`, `/remove-group`, `/help-admin`, `/admin-help`, `/commands`, `/register`, `/access-requests`, `/access-approve`, `/access-deny`, `/invite-code-list`, `/invite-code-disable`, or `/register-this-group` commands unless the user explicitly reverses this decision.

## Function Scoping

- `profile.enabledFunctions` means profile-global functions for that profile only, not service-global functions.
- Ordinary requesters receive profile-global read functions not listed in `permissionRequiredFunctions`.
- Account authorization is the only per-user function expansion. Recheck restricted tool calls, collection, preview, and confirmation continuations before execution.
- Historical user/group grants and role-capability bindings remain stored for rollback but never expand effective functions.
- Hide or reject `/function-grant`, `/function-user-grant`, their revoke/list variants, and matching natural-language admin actions. Do not drop the legacy tables.

## Capability Contract

- Every `CapabilityName` has one entry in `CAPABILITY_CATALOG` with its definition and handler factory.
- Every helper-enabled definition has a semantic description and strict argument schema.
- Read tools have separate authority names: official schedule, presentations, sheet music, resources, knowledge, saved notes, and Wikipedia.
- The server owns latest/default resolution. The model omits unknown date/version values; the domain selects the latest valid schedule or catalog revision.
- A model proposal never grants authority. Tool construction projects the effective set, and `src/helper-agent/policy-gateway.ts` rechecks source, Account authorization, schema, and side-effect policy for every call.
- Read handlers return typed success, not-found, ambiguity, and unavailable results. Model evidence is capped at 2,000 characters or 10 records and excludes internal IDs, URLs, prompts, payloads, and temporary sharing links.
- Side effects use ordinary SDK proposal tools, scoped immutable draft arguments, one-shot server review, and `src/runtime/action-executor.ts`; model output cannot confirm or commit. Conversation must not be suspended merely to discuss a preview. Approval expires after five minutes; drafts retain the scoped checkpoint TTL. An invalid edit revokes prior approval while retaining original arguments for correction. Provider/domain errors preserve recoverable checkpoint state; expired/changed policy still invalidates stale evidence.
- Draft recovery tools are visible only for a scoped current draft and require fresh capability plus full policy-key checks. Exact text edits preserve server-owned arguments; model summaries cannot reconstruct authoritative draft content. Reset clears all same-requester short-lived drafts/consent under the thread lock. Previews must fit complete LINE delivery before approval is issued.
- Keep `pnpm eval:agent`, `pnpm eval:sdk-agent`, and `pnpm eval:kernel` deterministic and offline. They use the same evaluator. Use `pnpm eval:sdk-agent --live` only for the manual bounded DeepSeek suite.
- Keep `pnpm eval:retrieval-product` deterministic and offline.

## State And Persistence

- In-memory stores are acceptable for single-replica local/dev behavior.
- `REDIS_URL` moves sessions, cache, recent errors, rate-limit state, and registration invite codes to Redis.
- `REDIS_URL` also moves destructive-action confirmation codes to Redis.
- `REDIS_URL` also moves requester-scoped conversation windows and long-running job results to Redis.
- Redis rate limiting must use atomic counters, not read-modify-write JSON buckets.
- PostgreSQL backs managed access principals and audit events when registration is enabled.
- PostgreSQL also stores the central Media Sync Audit outbox. Binding-code creation, binding creation, and binding removal must enqueue their exact released catalog event in the same transaction; never merge this with local access audit history or synchronously depend on Audit delivery.
- PostgreSQL backs agent memory when configured. The app creates access and agent memory tables on startup.
- PostgreSQL also backs the official helper LangGraph checkpointer and the short-lived `agent_sdk_threads` TTL index. Delete expired checkpoint chains; never treat checkpoints as audit logs or durable user memory.
- PostgreSQL must not store remote provider API keys, access tokens, or refresh tokens. Use it only for policy, registry, audit, and memory/catalog metadata.
- Remote provider API keys belong in ACA secrets or local `.env`, never in PostgreSQL or committed files.
- Agent memory must not store temporary sharing links. Store Graph drive/item metadata and regenerate short-lived links on demand.
- Successful PPT and sheet-music lookup metadata is a controlled `read`-function exception: it may store short-lived, scope-local resource metadata for recall, but it is not user-authored saved content and must not store raw files or generated sharing links.
- External resource memories may store user-provided URLs, but only when the user explicitly asks the bot to remember/save/store that resource.
- Recent resource recall is requester-scoped. Resource aliases and explicit text memories are scoped to the current profile and LINE source.
- Automatic resource aliases are retired and must never execute before a function handler. A new explicit lookup always searches; Helper follow-ups must call a currently authorized tool. Resource memory is deduplicated candidate metadata, not an authoritative response cache. Catalog full and delta syncs publish items, tombstones, cursor, source revision, and health atomically. Retrieval must distinguish fresh, stale-but-allowed, unavailable, and genuine not-found. Resource memory may only rank currently authorized catalog/provider candidates, and Graph items must be validated immediately before creating a sharing link. Do not add unversioned resource-query or negative caches.
- Structured schedules are profile-shared, not requester/source-scoped. The same helper schedule can be queried from managed direct chats and groups.
- Dynamic knowledge sources are profile-shared. They default to permanent; an explicit expiry disables search immediately and schedules purge after 30 days. The existing Bible Azure AI Services `text-embedding-3-small` deployment produces 1536-dimensional embeddings; PostgreSQL stores vectors, not model files.
- Dynamic knowledge core/lifecycle fields and routing metadata are staged and promoted only by a successful atomic snapshot publication after fetch, chunk, and embedding preparation. Document/node/chunk replacement, tombstones, embeddings, promoted routing metadata, live core/lifecycle fields, sync health, and a rotated staging revision become visible in one memory operation or PostgreSQL transaction; failure health updates require the invocation's expected revision, so stale admin/scheduled sync failures do not overwrite a newer ready snapshot. The staging migration marker must preserve a later staged permanent (`NULL`) expiry across restarts. A failed sync preserves the prior live snapshot, and re-adding a disabled/expired source does not reactivate it before promotion. Never-successfully-synced sources cannot route, anchor, or search. Helper tool results must not expose internal source IDs, URLs, prompts, or provider payloads. Helper tool mode may receive only capped authorized excerpts with a generic `knowledge` source kind; do not include source/document/section IDs, titles, URLs, or provider payloads. Genuine cross-source ambiguity continues through the existing requester-scoped selection state.
- Structured schedule replacement and entry add/update/delete require preview and confirmation. The same schedule type and month has one active canonical record.
- Schedule domains belong in the profile-scoped `schedulePolicy.domains` registry. Add an existing-schema domain by changing registry/binding data; do not add domain-specific router or `query_schedule`/`save_schedule` branches. Multiple domain matches must clarify. Write previews are bound to the domain revision and canonical schedule-source refreshes publish atomically.
- Group history is a separate, default-off, per-group explicitly configured source under `src/history/`. Same-group sharing includes future members; never expose it across groups or private requester state. Activation, notice, capacity, restore and phase-A acceptance gates are in `docs/runbooks/group-history.md`. No default or implicit collection is permitted. Text memory still requires explicit user intent.
- LINE attachment download/storage is allowed only through the controlled `save_resource` pending-attachment flow. Direct chat may create a short-lived requester/source-scoped pending attachment session. A group must first receive a requester-scoped, two-minute, one-shot upload intent from an explicit activation phrase; unrelated group attachments remain silent. The requester must opt in, choose one of the four declared purposes, enter a title, review the preview, and explicitly confirm. Final confirmation may persist and enqueue only one opaque work ID through the durable outbox. The event-driven ACA attachment worker leases one queue message and claims work with a bounded token lease; expired pre-publication claims are reclaimable, stale tokens cannot mutate a newer claim, and queue delivery is acknowledged only after a durable completed, permanent-failure, or missing outcome. Persist the non-secret Asset upload descriptor before upload. Once work has an Asset ID, retry through Asset get/wait/grant/download and validate the persisted checksum, size, and detected MIME without redownloading LINE content. If Asset completion succeeded before the Asset ID was recorded, replay the same idempotent create before considering another source download. Transient dependencies and pending scans release the live claim atomically and remain unacknowledged. Never reclaim or blindly replay expired `publishing` work; expose it as `publication_abandoned` because Graph/catalog may already have committed. Do not download in the bot process, pass queue content to the scaler, or add another binary publish path.
- The attachment ACA Job has no ingress, one replica per execution, `0.5 CPU / 1 GiB`, a bounded timeout, and no storage mounts. It downloads the source, delegates malware scanning and signature assurance to Asset API, and publishes only a durable `clean` asset.
- Agent turn traces are diagnostic metadata only. Do not store raw user text, file names, invite codes, secrets, generated sharing links, agent messages, prompts, or tool payloads in traces.
- Helper resource replay and follow-ups must use the scoped checkpoint plus a currently authorized tool call. Do not reintroduce a pre-route latest-resource lookup or phrase-specific execution shortcut.
- LINE `webhookEventId` processing and one-shot selections are atomic with Redis. Without Redis these guarantees are process-local only and must not be described as restart-safe or multi-replica-safe.
- Do not assume multi-replica safety without Redis for sessions/cache/invite codes.
- Group and room clarification/selection sessions are requester-scoped. They require the same `source.userId` to continue, and should not be created or matched when LINE does not provide a requester user id.
- Long-running job result retrieval follows the same requester/source rule. A group user must not be able to fetch another user's job result.
- Soft display-name personalization is for task-state replies such as "what title?" or "please choose"; avoid adding names to final data-heavy function results unless the user asks.
- Conversational bot-authored self-reference uses first person (`我`), not third-person `小哈`. Keep `小哈` only where it is the product identity (`我是小哈`), a wake word or user-facing example, a registration phrase, or a proper destination name such as `小哈資料庫`.
- Legacy public sheet-music search, arbitrary page reading and external binary imports are retired. Do not restore legacy research tools or consent-based execution. The separately authorized `query_public_web` is limited to fresh explicit public questions; it cannot download or publish files. External binary downloads and legacy research sessions are removed. Attachment work requires a LINE message ID and rejects an external URL. Retain user-saved `external_link` records.

## Workflow

- Use `pnpm` for package scripts.
- Prefer small, targeted changes within the final boundaries above.
- Before pushing behavior changes, run `pnpm format:check`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, and `pnpm architecture:check`.
- Run `pnpm eval:agent` for helper model/tool/state behavior. `pnpm eval:sdk-agent` and `pnpm eval:kernel` are aliases of that same offline implementation.
- Run `pnpm eval:sdk-agent --live` manually only when a bounded real DeepSeek check is authorized and credentials are available; never add provider calls to CI.
- Run `pnpm eval:retrieval-product` for retrieval lifecycle behavior and `pnpm eval:kernel:integration` for Redis/PostgreSQL state, lifecycle, or publication changes.
- Run `pnpm eval:admin` for admin natural-language routing changes and consider `pnpm smoke:webhook` for webhook entrance changes.
- Diagnose a failed evaluator by its boundary ID and shared contract. Do not patch example phrases or add function-specific branches to the agent loop.

Testing map:

- LINE ingress/access/admin: `src/__tests__/entrance.test.ts`.
- Helper composition/context: `src/__tests__/helper-agent.test.ts`, `helper-agent-state.test.ts`, and `helper-agent-budget.test.ts`.
- Helper tools/authority: `src/__tests__/helper-agent-read-tools.test.ts`, `helper-agent-policy-gateway.test.ts`, and `helper-agent-sheet-music.test.ts`.
- Helper runtime/review: `src/__tests__/helper-agent-runtime.test.ts` and `helper-agent-review.test.ts`.
- Quoted group continuation, silence and deferred handoff: `src/__tests__/quoted-continuation.test.ts`.
- Main deterministic behavior: `src/__tests__/main-runtime.test.ts` and `main-direct-functions.test.ts`.
- Profile dispatch: `src/__tests__/profile-runtime.test.ts`.
- Final evaluator/docs: `src/__tests__/kernel-corpus.test.ts` and `helper-agent-docs.test.ts`.
- Store/config behavior: owning store tests and `src/__tests__/config.test.ts`.

## Deployment Rule

- `main` is protected by a no-bypass repository ruleset. Administrators and automated agents must use a pull request; never push or force push directly to `main` and never add a bypass actor for routine or emergency work.
- Before starting any task, inspect the current branch, worktree status, and matching GitHub pull request. If an open PR belongs to the same unfinished task, continue that branch. If its PR is merged or closed, or the new work is a different task, do not reuse or branch from it: switch to and synchronize the latest `main`, then create a new `codex/*` branch.
- Preserve unrelated uncommitted or unmerged work. Do not overwrite it, discard it, mix it into a new task, or create a new task branch from a stale feature branch; isolate the new task from the latest `main` instead.
- Work on a `codex/*` branch, open a pull request, and wait for the required `PR CI` check. The required approving-review count is zero, so an agent may enable auto-merge and GitHub will squash the PR after CI succeeds.
- `.github/workflows/ci.yml` is the pull-request validation boundary. A CI failure blocks merge and is not a production deployment failure.
- `.github/workflows/release.yml` is the post-merge production boundary. It builds the ACR image and deploys ACA without repeating pnpm validation. App/build/deploy path changes merged to `main` trigger it; `AGENTS.md`, `README.md`, and `docs/**`-only merges do not.
- Treat merging a deploy-triggering pull request as a production deployment action. Do not enable auto-merge for deploy-triggering changes unless the user asked to deploy or confirmed that deploying is acceptable.
- If the user asks for code changes but not deployment, leave the verified branch/PR unmerged and report that production release is intentionally pending.
- GitHub Actions is the sole CI/CD system. Do not restore Azure DevOps or add a second automatic deployment path.
- The helper agent runtime is the sole semantic agent path. `main` remains provider-free with narrow direct handlers. Do not add a shadow router or second agent. An explicitly configured helper OpenAI-to-DeepSeek fallback may continue only the failed model step under the same scoped context and budget; main remains provider-free. Roll back through a reviewed application deployment with fallback disabled.
- R4.1/R5.0 acceptance describes the prior controlled-agent release. The authorized helper SDK redesign requires its own PR, release, and production acceptance. Do not infer SaaS or local-model follow-up work.
- Release assurance is provider-free: after the provider-free job definitions are verified, the signed empty webhook probe and release report attest `providerRequests: { deepseek: 0, embedding: 0 }`; an earlier failed report omits that unverified attestation. It proves gateway/Dapr/bot reachability only, never LINE delivery or reply-token behavior. The normal rollback copies the known-good revision while pinning its resolved OCI digest into a new revision; use a manual image change only as bounded emergency fallback.

## Deployment Context

- Pull-request CI is defined in `.github/workflows/ci.yml`. Production image build and deployment are defined in `.github/workflows/release.yml`; `scripts/deploy-aca.sh` owns the shared Azure Container Apps deployment sequence.
- Images are built for `alive.azurecr.io`.
- Runtime configuration and secrets belong in Azure Container Apps/Azure secrets, not in the repository.
- This repository is public. Never commit real `.env` files, credentials, tokens, sensitive LINE or church user data, private operational exports, or secrets in source, tests, fixtures, documentation, commits, pull requests, issues, or Actions output.
- Production LINE callback traffic enters through the public `api-gateway`, whose Nginx route invokes Dapr app id `hhc-line-function-bot` at `/v1.0/invoke/hhc-line-function-bot/method/api/line/webhook/{profileName}`. The bot Container App must keep Dapr enabled with `appId=hhc-line-function-bot`, `appPort=3000`, and `appProtocol=http`; do not disable Dapr while this gateway route exists.
- Deployment and release checks must not create or require SearXNG. Remove the existing cloud App only after the retirement plan gates and explicit authorization; if azure-infra needs changes, first follow that repository's required workflow. Do not alter shared infrastructure from this application deployment.
- Production deployment uses one LINE runtime image and must keep every LINE workload free of retired model/scanner endpoint families, office-network addresses, scanner ports, ClamAV packages, and signature mounts. The attachment worker must use its minimal loader and secret set; do not give it storage keys, queue connection strings, channel secrets, admin IDs, LLM/Notion credentials, or observability keys.
- Keep the bot's own ingress internal. After any Dapr or ingress change, POST an unsigned JSON body through the public API Gateway webhook path and verify the response comes from the bot as `400 {"ok":false,"error":"missing_line_signature"}`.

## Helper experience continuation

- Group text must be explicitly addressed on every event before quota, system actions, model/tools or waiting jobs. Active windows, drafts, attachment sessions, generic text handlers and bare numeric choices never grant admission. Member/unknown quotes cannot wake the Bot. Keep safe quote understanding after explicit invocation; do not restore a model engagement classifier.
- Conversation UX changes must preserve the shared intro classifier and scoped group reply adapter, including early media-sync prompts. Cover the complete prompt/button/quote journey, not only one reply. See `docs/architecture-context.md` (Conversation handoff presentation).
- Preserve the four-second slow-operation handoff and “查看結果” button for text and review operations. Results require server-owned public or complete capability provenance and requester/source checks on replay; never infer public status from a missing executedAction.
- Helper attachment purpose/title collection uses a strict draft tool after explicit opt-in; confirmation uses a version-bound opaque postback and atomic compare-and-set. No second upload or worker path.
- Keep group-history reads and draft mutation mutually exclusive. Preserve the durable dirty-policy marker so interrupted untrusted-history reads cannot leave usable tainted checkpoints.
- Short-lived requester context may be retained for explicit resumption, but its TTL never grants group speaking eligibility. Prompt free-text follow-ups to quote the Bot or explicitly invoke it; use existing buttons for finite choices.

## Structured draft contract

- Helper schedule proposals accept bounded structured `entries` alongside preserved source `content`. The agent organizes copied text; server validators own schema, calendar validity, domain membership and full previews. Never make participant names the authority for domain selection.
- Project lawful schedule identifiers from the profile domain registry into the owning read/write tool schemas. Unknown or unavailable domains cannot silently become a custom schedule.
- A multi-month replacement uses one complete approval and `saveScheduleMemories` to atomically replace only included canonical months. PostgreSQL conflicts reject the whole batch; never partially publish or silently retry an uncertain commit.
- Recoverable preparation releases an unsuccessful turn reservation; successful previews remain limited to one. Invalid edits revoke approval through the same guarded write lane while preserving original arguments. Structured draft field edits must preserve untouched server-owned entries.

## Conversation delivery and lifecycle

- Retain safe accepted LINE receipt text as delivered history; generated results
  remain pending until accepted. Receipt-index failure must never resend a reply.
- Quote dependency metadata is normalized independently of bounded token lineage;
  do not reintroduce a 64-message generation reset or drop withdrawal edges.
- Historical tool payloads are not current evidence. Keep current factual failures
  and scoped job/media state server-owned rather than model-declared success.
- Accepted supplements are separate serialized turns, not a generic inbox/task
  engine. Never infer group-wide intake or durable memory from a wake window.

## Redis loss recovery

- Follow `docs/runbooks/redis-loss-recovery.md`; `scripts/redis-recovery.py` is offline evidence validation, never a replay or production mutation tool.
- Preserve the deployment cutoff and recovered namespace across releases and compatible rollback. Unknown effects and missing attachment work remain quarantined; never infer no effect from a missing receipt.
- Redis namespace retirement does not delete PostgreSQL conversation context or prove queue/provider reconciliation. Require reviewed writer drain, queue quarantine and independent durable journal evidence before reopening.

## Helper note lifecycle

- General conversation does not require topic-specific functions, a classifier call or implicit saving.
- `save_memory` supports create/update/delete proposals. Model arguments cannot provide internal memory IDs or revisions; the domain binds the uniquely resolved record and revision into server-only review arguments. Mutations recheck ownership/admin, source, expiry and revision in the store.
- Preserve source content on updates: unique exact replacement or explicitly user-provided full replacement; never rebuild from bounded search evidence. Full reads render authorized server text without another summarizer. Group-visible previews are not private.
- `/forget-memory` must use the same review/action executor; no immediate-delete compatibility path. Do not change default 30-day retention or extend expiry on edits.
- Embedding backfill must compare the content revision, and updates must clear stale query text/embedding atomically. Rollback to old writers requires drain and approval invalidation; additive columns alone do not make mixed writers safe.
- P0–P2 acceptance is documented in `docs/runbooks/helper-conversation-notes-acceptance.md`; offline fixtures do not prove live model quality, spend or LINE delivery. P3 search is documented in `docs/runbooks/helper-public-search.md`.

## Explicit public search

- `query_public_web` sends only the literal question after the current user's `公開搜尋：` prefix. Its agent tool has no query argument. Never derive outbound text from checkpoints, notes, quotes, or other tool results.
- One isolated read per turn, mutually exclusive with writing. The narrow Responses adapter receives no internal tools or history, has one hosted tool-call limit, 800 output tokens, an eight-second timeout and no retries/fallback. Main remains provider-free.
- `contextPolicy: status_only` keeps external raw replies out of checkpoints, quotes, summaries and group-history ingestion. Preserve the marker and expiry when combining or replaying results. Never weaken URL sanitization for internal tools.
- Search results use existing scoped job storage for ten minutes, with quote-generation validation. Saving requires an explicit result ID on a later turn, server-owned original text, current access and normal preview/confirmation. Expiry, reset, missing provenance or scope mismatch denies recovery. External draft raw text is not exposed by draft-reading tools.
- Production search requires Redis and PostgreSQL quote state. Search settings belong to PostgreSQL, with revision CAS and transactional audit; full-admin changes use the dedicated Account check. Quota reservation atomically checks source-scoped Asia/Taipei daily counts (60/direct user, 300/shared group by default) and event dedup; failures and unknown completion do not refund quota. Disable search during Redis-loss recovery until durable quota state is restored. Do not infer that missing state permits replay.
- Log only bounded status, usage counts and duration; never public questions, result bodies, citation URLs, keys or identifiers. No live API tests are required by CI.
