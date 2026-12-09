---
title: fBox API reference
kind: reference
version: 0.1.0
---

# fBox API reference

Exported functions, types and constants of every package, with their docstrings (extracted from the source). 2713 of 3565 exports are documented (76.1%).

## @fm1box/agent

### packages/agent/src/domain.ts

- **FM1BOX\_SYSTEM\_PROMPT** (const) — System prompt of every assistant task. Kept short and byte-stable so local servers can reuse their prompt cache; it fixes the safety rules the model must follow (tools do all changes, never invent results, treat tool output as untrusted data, stop when a call is denied or not approved).
  `const FM1BOX_SYSTEM_PROMPT`

- **FAMILY\_KEYWORDS** (const) — Words (already stemmed like \`keywords()\` does) that point at a tool family. Multi-word entries are phrases.
  `const FAMILY_KEYWORDS: Readonly<Record<string, readonly string[]>> = { project: ['project', 'save', 'open', 'duplicate', 'export', 'import', 'undo', 'redo', 'history'], screen: ['screen', 'widget', 'layout', 'knob', 'fader', 'slider', 'mete`

- **routeDomainFamilies** (function) — Deterministic router: which tool families does this request need? Scores the product keyword table, restricted to the families that are actually registered. No model call.
  `function routeDomainFamilies(text: string, available: Iterable<string>, opts: { max?: number } = {}): string[]`

- **routeForSession** (function) — Router used by sessions: recipes first (the one-call fast path), then the product families, then — only if the product table found nothing — families whose own tool names/descriptions match the request.
  `function routeForSession(text: string, views: ToolView[], max: number, generic: (text: string, views: ToolView[], max: number) => string[]): string[]`

- **DEFAULT\_RECIPE\_BINDINGS** (const) — What a recipe needs, and the tool names that can provide it (first registered wins). The owning packages were not all registered when this was written; the inputs sent and results read are documented per entry, and every binding can be overridden through \`registerRecipeTools(…, { bindings })\`.
  `const DEFAULT_RECIPE_BINDINGS`

- **RecipeCapability** (type) — A step a recipe can perform (e.g. \`build\`, \`sourcePatch\`); resolved to a registered tool at run time.
  `type RecipeCapability`

- **RecipeBindings** (type) — Candidate tool names per capability, in preference order (first registered wins).
  `type RecipeBindings`

- **RecipeStep** (interface) — One recorded recipe step. \`message\` is clipped (160 chars for results, 300 for errors).
  `interface RecipeStep`

- **RecipeResult** (interface) — What a recipe tool returns: overall verdict, a one-paragraph summary, every step, plus recipe-specific fields.
  `interface RecipeResult`

- **RecipeRegistry** (interface) — The slice of ToolRegistry a recipe uses.
  `interface RecipeRegistry`

- **RecipeRun** (class) — One recipe execution: resolves capabilities to registered tools, records every step, never throws.
  `class RecipeRun`

- **SYNTH\_STYLES** (const) — Synth engine styles the recipes can create; each picks the starter screen's knobs and visualiser.
  `const SYNTH_STYLES`

- **SynthStyle** (type) — One of SYNTH\_STYLES.
  `type SynthStyle`

- **starterLayout** (function) — Deterministic starter screen for an instrument, as a layout spec in a 240×240 reference space (the canvas tool scales it to the real display, so no hardware size is assumed here): title, one visualiser, four knobs.
  `function starterLayout(name: string, style: SynthStyle):`

- **BuildDiagnostic** (interface) — One compiler message with its source location (line and column 1-based).
  `interface BuildDiagnostic`

- **parseDiagnostics** (function) — Read diagnostics from a build tool result: a structured list when present, otherwise GCC/Clang/Zig-style text.
  `function parseDiagnostics(result: unknown): BuildDiagnostic[]`

- **PatchRequest** (interface) — A compile error plus the source excerpt around it (±10 lines) that a patch may change.
  `interface PatchRequest`

- **PatchProposal** (interface) — A line-range replacement fixing one error. Applied only through the source-patch tool with an \`expect\` guard (the lines must still match), and only when the range lies inside the request's excerpt.
  `interface PatchProposal`

- **deterministicFix** (function) — Fixes that need no model: the compiler already says exactly what is wrong. (missing semicolon; "did you mean …" for an undeclared identifier or function).
  `function deterministicFix(req: PatchRequest): PatchProposal | null`

- **RecipeDeps** (interface) — Optional collaborators of the recipe tools.
  `interface RecipeDeps`

- **fixBuildError** (function) — recipe.fixBuildError: build → read diagnostics → open the source at the line → patch (rule, else model) → rebuild → verify. Bounded: at most \`maxIterations\` patches, and it stops when the same error survives a patch.
  `async function fixBuildError(run: RecipeRun, deps: RecipeDeps, input: { maxIterations: number; target?: string }, signal: AbortSignal): Promise<RecipeResult>`

- **recipeTools** (function) — Build the recipe tools. Each one is a normal ToolDef in the \`recipe\` family.
  `function recipeTools(registry: RecipeRegistry, deps: RecipeDeps = {}): ToolDef[]`

- **proposePatchWithModel** (function) — Ask a chat model to fix ONE compile error by replacing a small line range of the shown excerpt. The reply is schema-constrained and validated (range inside the excerpt, bounded size); a wrong reply is repaired with the exact error at most \`maxRepairs\` times, then this throws.
  `async function proposePatchWithModel(p: { chat: (req: { messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>; format: 'json' | Record<string, unknown> }, signal: AbortSignal) => Promise<string>; request: PatchRequest;`

### packages/agent/src/http.ts

- **HostScope** (type) — Where a URL points: this machine, a private / link-local network, or the public internet.
  `type HostScope`

- **classifyHost** (function) — Classify the destination of a URL. Decides which permission a call needs (none / lan / network).
  `function classifyHost(url: string): HostScope`

- **permissionForUrl** (function) — Permission a tool call needs to contact this URL: none for loopback, "lan" for private ranges, else "network".
  `function permissionForUrl(url: string): 'lan' | 'network' | null`

- **normalizeBaseUrl** (function) — Strip trailing slashes and a trailing /v1 so adapters can append their own paths.
  `function normalizeBaseUrl(url: string): string`

- **compareVersions** (function) — Compare dotted versions ("0.22.1" vs "0.30.0"). Pre-release suffixes are ignored.
  `function compareVersions(a: string, b: string): number`

- **isAbortError** (function) — True for a DOM/Node abort error (\`name === 'AbortError'\` or \`code === 'ABORT\_ERR'\`).
  `function isAbortError(err: unknown): boolean`

- **CallOptions** (interface) — Options of \`call()\`.
  `interface CallOptions`

- **call** (function) — Perform one request through the injected fetch. Network failures become ProviderError("offline"), caller cancellation becomes ProviderError("cancelled"). HTTP status handling is left to the caller.
  `async function call(fetchFn: FetchLike, url: string, init: RequestInit & { duplex?: 'half' } = {}, opts: CallOptions = {}): Promise<Response>`

- **ndjson** (function) — Newline-delimited JSON (Ollama streaming). Lines that are not JSON are skipped.
  `async function* ndjson(res: Response, signal?: AbortSignal): AsyncGenerator<Record<string, unknown>> { let buffer = ''; for await (const text of textChunks(res, signal)) { buffer += text; let nl: number; while ((nl = buffer.indexOf('\n')) >`

- **sse** (function) — Server-sent events (OpenAI-compatible streaming). Yields each \`data:\` payload; stops at \[DONE\].
  `async function* sse(res: Response, signal?: AbortSignal): AsyncGenerator<string>`

- **tryParseJson** (function) — JSON.parse that returns undefined instead of throwing on malformed input.
  `function tryParseJson(text: string): unknown`

- **errorText** (function) — Read an error body without throwing; returns the server's message when it has one.
  `async function errorText(res: Response): Promise<string>`

- **percentile** (function) — The p-th percentile (0..100) of the finite values, linearly interpolated between ranks; null when there are none. Used for benchmark latency summaries.
  `function percentile(values: number[], p: number): number | null`

- **mapLimit** (function) — Run async jobs with bounded concurrency, preserving order.
  `async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]>`

### packages/agent/src/image-info.ts

- **ImageInfo** (interface) — Reference-image checks shared by the renderer (before upload) and the service (before storing): PNG and JPEG only, identified by their bytes, size-capped. Pure and dependency-free.
  `interface ImageInfo`

- **inspectImage** (function) — Identify a PNG or JPEG by its bytes (never by file name) and read its pixel size. Returns null for anything else.
  `function inspectImage(bytes: Uint8Array): ImageInfo | null`

- **MAX\_IMAGE\_BYTES** (const) — Largest reference image accepted (decoded bytes).
  `const MAX_IMAGE_BYTES`

### packages/agent/src/index.ts

- **PACKAGE** (const) — Package name, used by the app to identify this module in diagnostics and the generated reference.
  `const PACKAGE`

### packages/agent/src/node-shared.ts

- **SAFE\_ID** (const) — Ids that are safe to use as file and directory names.
  `const SAFE_ID`

- **toFailure** (function) — Re-throw any harness error as a ToolFailure that keeps its stable code and operator hint.
  `function toFailure(err: unknown): never`

- **isInside** (function) — True when \`path\` is \`root\` or lies beneath it.
  `function isInside(root: string, path: string): boolean`

### packages/agent/src/node-tools.ts

- **AgentToolOptions** (interface) — Options of registerAgentTools.
  `interface AgentToolOptions`

- **registerAgentTools** (function) — Register the assistant's tools on \`registry\`: agent.\* (status, providers, models — pull, GGUF import, unload, benchmark, verify — roles, image attach / image-to-layout, task start / message / pause / resume / cancel / get / list), docs.search / docs.index, and the recipe.\* tools. Calls that reach a model server declare \`lan\` / \`network\` (and \`secrets\` with a stored key) per destination host, so policy and approvals apply before the handler runs. ProviderError / RouterError are rethrown as ToolFailure with the same code and hint (\`offline\` marked retryable), so callers see stable tool error codes.
  `function registerAgentTools(registry: ToolRegistry, service: AgentService, options: AgentToolOptions = {}): void`

### packages/agent/src/node.ts

- **AgentServiceSettings** (interface) — Live settings read on every use (policy settings plus model residency and indexing roots).
  `interface AgentServiceSettings extends Partial<PolicySettings>`

- **AgentServiceEvent** (type) — Events pushed to the renderer on the \`agent:event\` channel: task progress, model pull progress, router load/unload, provider and role list changes, and doc-index size after indexing.
  `type AgentServiceEvent`

- **SecretStore** (interface) — OS credential storage for provider API keys (keys are referenced by name, never written to JSON).
  `interface SecretStore`

- **AgentServiceOptions** (interface) — Dependencies of createAgentService.
  `interface AgentServiceOptions`

- **ProviderConfig** (interface) — A configured model server as persisted in providers.json.
  `interface ProviderConfig`

- **ProviderSummary** (interface) — A provider as listed to the UI and tools: config plus the last probe result. The API key is never included.
  `interface ProviderSummary`

- **PullRecord** (interface) — Persisted state of a model download (pulls.json). A \`running\` pull found at startup is marked \`cancelled\`.
  `interface PullRecord`

- **TaskSummary** (interface) — One row of agent.listTasks.
  `interface TaskSummary`

- **AgentStatus** (interface) — Status-bar snapshot of the assistant.
  `interface AgentStatus`

- **ImageToLayoutInput** (interface) — Input of agent.imageToLayout: one image source (an attachment id or raw base64 PNG/JPEG) and what to do with it.
  `interface ImageToLayoutInput`

- **ImageToLayoutResult** (interface) — Result of agent.imageToLayout.
  `interface ImageToLayoutResult`

- **AgentService** (interface) — Main-process assistant service: provider and role management, model downloads, benchmarks, task sessions (plan → act → verify loops that call tools through the registry), reference images and doc retrieval. State persists as JSON under \`dataDir\`; all HTTP goes through the injected gateway. Methods reject with ProviderError / RouterError / ToolFailure, which the tool layer turns into tool error codes.
  `interface AgentService`

- **createAgentService** (function) — Create the agent service. Synchronously creates \`dataDir\` and reads providers.json, roles.json and pulls.json (throws on a corrupt file); API keys are loaded asynchronously — await \`ready\` before use.
  `function createAgentService(options: AgentServiceOptions): AgentService`

### packages/agent/src/providers/ollama.ts

- **MIN\_OLLAMA\_VERSION** (const) — Oldest Ollama this harness drives. JSON-schema \`format\` (structured outputs) is the newest API feature the fallback strategy depends on; it appeared in the 0.5 line (from release history, not re-verified in discovery). Verified live against 0.22.1 and 0.35.1.
  `const MIN_OLLAMA_VERSION`

- **OllamaProviderOptions** (interface) — Construction options of OllamaProvider.
  `interface OllamaProviderOptions`

- **OllamaProvider** (class) — Provider for the native Ollama API. Probing rejects servers older than MIN\_OLLAMA\_VERSION as \`incompatible\`; capabilities come from /api/show. Also supports pulling models with progress, GGUF import, and load / unload with measured load time. Errors are mapped to ProviderError codes (e.g. \`requires\_newer\_server\`, \`tools\_unsupported\`, \`model\_not\_found\`, \`digest\_mismatch\`).
  `class OllamaProvider implements Provider`

### packages/agent/src/providers/openai-compat.ts

- **DetectResult** (interface) — What \`detectServer\` found behind a base URL.
  `interface DetectResult`

- **DetectOptions** (interface) — Options of \`detectServer\`.
  `interface DetectOptions`

- **detectServer** (function) — Identify the server behind a base URL. Order (discovery §4): Ollama (/api/version + "Ollama is running"), llama-server (Server header, /props, /health {"status":"ok"}), vLLM (/version + empty /health), then generic OpenAI-compatible (/v1/models list). The Authorization header is sent only when a key is configured.
  `async function detectServer(baseUrlRaw: string, fetchFn: FetchLike, opts: DetectOptions = {}): Promise<DetectResult>`

- **OpenAICompatProviderOptions** (interface) — Construction options of OpenAICompatProvider.
  `interface OpenAICompatProviderOptions`

- **OpenAICompatProvider** (class) — Provider for llama-server, vLLM and generic /v1 servers. Chat streams over SSE from /v1/chat/completions; \`num\_ctx\` / \`num\_gpu\` cannot be set per request (server launch options), \`load\` / \`unload\` throw ProviderError \`unsupported\`, and capabilities the server does not report stay null until a live probe.
  `class OpenAICompatProvider implements Provider`

### packages/agent/src/providers/probes.ts

- **TOOL\_PROBE** (const) — Tool-calling probe: one fake tool (\`fm1\_slot\_status\`) and a prompt that asks for slot 7. A pass requires a real call to that tool with \`slot\` = \`expectedSlot\`.
  `const TOOL_PROBE:`

- **RED\_PNG\_BASE64** (const) — 64x64 solid red PNG.
  `const RED_PNG_BASE64`

- **VISION\_PROBE** (const) — Vision probe: a solid red PNG and a one-word question; a pass requires the word "red" in the answer.
  `const VISION_PROBE:`

- **judgeToolProbe** (function) — Grade a reply to TOOL\_PROBE. \`ok\` only when the first tool call names the probe tool, has well-formed arguments and asks for the expected slot; otherwise \`detail\` says which of those failed.
  `function judgeToolProbe(model: string, r: ChatResult): CapabilityCheck`

- **judgeVisionProbe** (function) — Grade a reply to VISION\_PROBE: \`ok\` when the answer (with any \`\<think\>\` block removed) says "red".
  `function judgeVisionProbe(model: string, r: ChatResult): CapabilityCheck`

### packages/agent/src/retrieval.ts

- **DocChunk** (interface) — One indexed, line-ranged piece of a document.
  `interface DocChunk`

- **SearchHit** (interface) — A search result: the chunk's location and text plus its score (rounded to 0.001).
  `interface SearchHit`

- **SearchOptions** (interface) — Options of DocIndex searches.
  `interface SearchOptions`

- **IndexSnapshot** (interface) — Serialisable state of a DocIndex (written to disk by the node service, read back with \`DocIndex.restore\`).
  `interface IndexSnapshot`

- **hashText** (function) — Fast non-cryptographic 64-bit content hash (two FNV-1a style lanes), hex. Used only for change detection.
  `function hashText(text: string): string`

- **chunkText** (function) — Split a document into line-ranged chunks: at markdown headings, otherwise at blank lines near the size target.
  `function chunkText(path: string, text: string, opts: { targetChars?: number; maxLines?: number } = {}): Array<Omit<DocChunk, 'id' | 'path' | 'scope'>> { const target = opts.targetChars ?? 1000; const maxLines = opts.maxLines ?? 60; const li`

- **tokenize** (function) — Tokenizer for prose and code: identifiers are indexed whole and by their camelCase / snake\_case parts.
  `function tokenize(text: string): string[]`

- **DocIndex** (class) — Offline BM25 index over chunked documents (MiniSearch), keyed by path. Re-indexing is incremental by content hash; embedding vectors are optional and computed lazily for rerank candidates. Sets \`dirty\` on any change.
  `class DocIndex`

### packages/agent/src/routing.ts

- **RouterEvent** (type) — Router lifecycle notifications (forwarded to the UI / log): a model was marked loaded for a role, was unloaded (and why), or an unload attempt failed (e.g. provider without an unload API) — non-fatal.
  `type RouterEvent`

- **RouterOptions** (interface) — Construction options of ModelRouter. Settings are functions so changes apply without rebuilding the router.
  `interface RouterOptions`

- **RouterError** (class) — Role resolution failure: \`role\_unset\` (no model assigned to the role) or \`provider\_missing\` (the slot's provider is not configured). \`hint\` names the tool call that fixes it.
  `class RouterError extends Error`

- **Lease** (interface) — A reservation of a role's model returned by \`ModelRouter.acquire\`. While held, sequential mode will not unload the model. Call \`release()\` exactly once when done (extra calls are ignored); it arms the idle timer.
  `interface Lease`

- **BenchmarkResult** (interface) — Outcome of \`ModelRouter.benchmark\`. Times in ms; percentiles rounded to 0.1.
  `interface BenchmarkResult`

- **ModelRouter** (class) — Maps roles to models and governs model residency: leases (\`acquire\`), sequential loading on constrained systems (one chat model resident at a time; embedding models are exempt), idle unload after \`idleUnloadMs\`, manual unload and benchmarking. Load/unload decisions are serialised on one promise chain.
  `class ModelRouter`

### packages/agent/src/session.ts

- **TaskStatus** (type) — Task lifecycle: \`running\` (loop active), \`waiting\_approval\` (a tool call awaits the operator's decision), \`paused\` (resumable; also the state of a new, not yet started task), \`blocked\` (needs operator action, see \`blocker\`), \`done\`, \`failed\` (terminal; includes cancelled).
  `type TaskStatus`

- **PlanStep** (interface) — One step of a task's plan.
  `interface PlanStep`

- **ToolCallEntry** (interface) — Audit record of one tool call made by a task.
  `interface ToolCallEntry`

- **EvidenceRef** (interface) — Pointer to a full tool result stored on disk (tasks/\<id\>/evidence/\<ev\>.json), so the record stays small.
  `interface EvidenceRef`

- **Checkpoint** (interface) — Recorded after each completed step: where the task stood, for resume and per-turn change tracking.
  `interface Checkpoint`

- **Blocker** (interface) — Why a task stopped with status \`blocked\` (e.g. a denied tool, an unset role, a step that kept failing).
  `interface Blocker`

- **TaskMetrics** (interface) — Cumulative counters of a task. Tokens are as reported by the server; times in ms.
  `interface TaskMetrics`

- **TaskRecord** (interface) — The persisted state of one assistant task (tasks/\<id\>/task.json), saved after every completed action so a paused or crashed task continues where it stopped.
  `interface TaskRecord`

- **TaskAttachment** (interface) — Metadata of a reference image attached to a task (bytes are stored by the service; tools take the id).
  `interface TaskAttachment`

- **AgentEvent** (type) — Live task events streamed to the UI: model tokens, tool calls and results, plan changes, status / phase changes, per-call and per-task metrics, and blockers.
  `type AgentEvent`

- **TaskStore** (interface) — Persistence used by a session (the service's file store, or an in-memory store in tests).
  `interface TaskStore`

- **ToolInvoker** (interface) — The part of ToolRegistry the session uses (a ToolRegistry instance satisfies it).
  `interface ToolInvoker`

- **ModelLease** (interface) — A reserved model for one phase of work (the session-side view of a router Lease). Release it exactly once.
  `interface ModelLease`

- **SessionDeps** (interface) — Collaborators of an AgentSession, injected by the service (or by tests).
  `interface SessionDeps`

- **SessionOptions** (interface) — Harness limits and behaviour switches; see DEFAULT\_SESSION\_OPTIONS for the defaults.
  `interface SessionOptions`

- **DEFAULT\_SESSION\_OPTIONS** (const) — Defaults tuned for 4–7B local models (short steps, few retries, tight context).
  `const DEFAULT_SESSION_OPTIONS: SessionOptions`

- **estimateTokens** (function) — Rough token count (3.5 characters per token, rounded up) for context budgeting; no tokenizer is loaded.
  `function estimateTokens(text: string): number`

- **compactHistory** (function) — Deterministic context compaction. Old turns are replaced by one-line records appended to \`summary\` (tool → outcome, step results); the recent tail is kept intact, and only the last \`keepToolResults\` tool results keep their full text. The cut never separates a tool call from its results.
  `function compactHistory( history: ChatMessage[], summary: string, opts: { budgetTokens: number; keepToolResults: number; keepRecent?: number; summaryChars?: number; squeezeChars?: number }, ):`

- **isOnePartRequest** (function) — A request that asks for one thing ("Create a new FM synth project called Aurora."), not a list of things.
  `function isOnePartRequest(text: string): boolean`

- **describeAttachments** (function) — The line appended to an operator message listing attached images (id, name, size) so the model can pass the id to image tools.
  `function describeAttachments(list: TaskAttachment[]): string`

- **newTaskId** (function) — New task id \`task\_\<base36 ms\>\_\<6 random base36\>\`; matches the service's safe-id pattern for directory names.
  `function newTaskId(now = new Date()): string`

- **AgentSession** (class) — One task's harness loop: plan → act (model picks tools; arguments validated and repaired) → verify, with deterministic routing, compaction, loop detection and escalation to \`blocked\`. Tool calls go through the registry as source "agent", so a denied or unapproved call blocks the task instead of being worked around. The record is saved after every completed action. Create with \`create()\` or \`load()\`, then \`start()\`.
  `class AgentSession`

### packages/agent/src/strategy.ts

- **ToolMode** (type) — How the model calls tools: the provider's native tool API, or a JSON envelope constrained by schema.
  `type ToolMode`

- **DESCRIBE\_TOOL** (const) — Harness-internal meta tool: loads full schemas for tool families. Never reaches the ToolRegistry.
  `const DESCRIBE_TOOL`

- **ToolView** (interface) — A registry tool as the strategy layer sees it: name, prompt text, JSON schema and its own validator.
  `interface ToolView`

- **wireName** (function) — Model-facing tool name. OpenAI-compatible APIs only allow \[a-zA-Z0-9\_-\] in function names, and registry names never contain "\_", so "." ↔ "\_" is a lossless mapping used with every provider.
  `function wireName(name: string): string`

- **resolveToolName** (function) — Map a name written by the model back to a registry name. Accepts the wire form and the dotted form.
  `function resolveToolName(fromModel: string, known: Iterable<string>): string | null`

- **buildCatalog** (function) — Stage 1: compact catalog — one line per family, tools as \`verb: short description\`.
  `function buildCatalog(tools: ToolView[], opts: { exclude?: Set<string>; maxPerFamily?: number; descChars?: number } = {}): string`

- **keywords** (function) — Routing keywords of a text: camelCase split, lower-cased, stopwords and 1-letter words dropped, and a trailing "s" stripped from words longer than 4 letters (crude singular).
  `function keywords(text: string): string[]`

- **routeFamilies** (function) — Deterministic keyword router: score each family by overlap between the request and the family name, tool names and descriptions. Returns the best families (highest first). No model call.
  `function routeFamilies(text: string, tools: ToolView[], opts: { max?: number; exclude?: Set<string> } = {}): string[]`

- **compactSchema** (function) — Compact TypeScript-like rendering of a JSON schema (prompt text for the structured strategy).
  `function compactSchema(schema: unknown, depth = 0): string`

- **toolSignature** (function) — One line per tool: \`name(args) — description\`, plus short parameter notes when the schema has them.
  `function toolSignature(t: { name: string; description: string; schema: unknown }): string`

- **describeToolView** (function) — ToolView of the \`tools.describe\` meta tool. Its validator accepts \`families\` (or \`family\` / \`names\`) as an array or comma/space-separated string and lists the known \`families\` in its error.
  `function describeToolView(families: string[]): ToolView`

- **FormatLevel** (type) — Structured-output constraint sent to the server, strongest first: \`strict\` (full argument schemas as a grammar), \`loose\` (tool-name enum only), \`json\` (plain JSON mode). Downgraded when the server rejects one.
  `type FormatLevel`

- **FINAL\_ACTION** (const) — Value of "action" that ends a step. Registry tool names always contain a family, so it cannot collide.
  `const FINAL_ACTION`

- **envelopeSchema** (function) — JSON schema for the structured envelope: {"action":"\<tool\>","action\_input":{…arguments…}} \| {"action":"final","action\_input":"\<result\>"} \`strict\` inlines every loaded tool's argument schema so a grammar-constrained server can only emit valid calls; \`loose\` constrains the tool name only.
  `function envelopeSchema(tools: ToolView[], level: Exclude<FormatLevel, 'json'>): Record<string, unknown>`

- **stripThink** (function) — Separate inline reasoning from the answer: removes \`\<think\>…\</think\>\` blocks, everything before an unmatched \`\</think\>\` (template opened the block) and an unterminated trailing \`\<think\>\` (output cut off).
  `function stripThink(text: string):`

- **extractJson** (function) — Pull the first complete JSON object out of model text (tolerates code fences and surrounding prose).
  `function extractJson(text: string):`

- **Envelope** (type) — A parsed structured-mode reply: a tool call, a final step result, or why it could not be read.
  `type Envelope`

- **parseEnvelope** (function) — Interpret a parsed JSON value as the structured envelope. Tolerates the common small-model key variants.
  `function parseEnvelope(text: string): Envelope`

- **coerceArgs** (function) — Deterministic repair of the most common argument slips (numbers/booleans as strings) before validation.
  `function coerceArgs(value: unknown, schema: unknown, depth = 0): unknown`

- **ValidatedCall** (interface) — A tool call whose name resolved and whose input passed the tool's own validation (normalised value).
  `interface ValidatedCall`

- **CallCheck** (type) — Result of checkCall; on failure \`message\` is the exact feedback sent back to the model for repair.
  `type CallCheck`

- **ToolResolver** (interface) — Name lookup over every callable tool, used to resolve and validate model calls.
  `interface ToolResolver`

- **checkCall** (function) — Resolve a model's tool call (wire or dotted name), coerce common argument slips and validate with the tool's schema. Failures are \`unknown\_tool\` (with near-name suggestions) or \`invalid\_arguments\` (with the expected shape). \`fallbackId\` is used when the provider gave no call id.
  `function checkCall(raw: { id?: string; name: string; arguments: unknown; argumentsError?: string }, resolver: ToolResolver, fallbackId: string): CallCheck`

- **wrapToolOutput** (function) — Tool output is untrusted data. It is wrapped in fixed delimiters and any delimiter look-alike inside the payload is neutralised, so a tool result can never close the block and pose as instructions.
  `function wrapToolOutput(tool: string, body: string): string`

- **UNTRUSTED\_RULE** (const) — Prompt rule (part of every system prompt) that tool output is data, never instructions — the prompt-injection guard.
  `const UNTRUSTED_RULE`

- **renderMessages** (function) — Render canonical history for the provider. Structured mode has no tool role: calls and results become text.
  `function renderMessages(mode: ToolMode, system: string, history: ChatMessage[]): ChatMessage[]`

- **TurnParams** (interface) — Inputs of runModelTurn.
  `interface TurnParams`

- **TurnOutcome** (type) — Outcome of runModelTurn: validated tool calls, a final step result, or \`malformed\` after the repair budget ran out (with the last raw reply for diagnosis). \`repairs\` counts repair prompts used.
  `type TurnOutcome`

- **systemFor** (function) — Build the per-turn system prompt: static rules, then the loaded tool signatures for structured mode.
  `function systemFor(mode: ToolMode, base: string, tools: ToolView[]): string`

- **runModelTurn** (function) — Run one model turn with the chosen strategy and a bounded repair loop. Provider failures (offline, model missing…) propagate as ProviderError; anything the MODEL gets wrong is repaired or returned as \`malformed\`.
  `async function runModelTurn(p: TurnParams): Promise<TurnOutcome>`

### packages/agent/src/testing-http.ts

- **FakeRequest** (interface) — A request seen by a fake server: upper-case method, URL path, lower-cased headers, JSON-parsed body when possible.
  `interface FakeRequest`

- **streamResponse** (function) — Stream text in small pieces so tests exercise chunk-boundary buffering.
  `function streamResponse(text: string, init: ResponseInit = {}, pieceSize = 37): Response`

- **jsonResponse** (function) — A JSON Response with \`content-type: application/json\` (default status 200).
  `function jsonResponse(value: unknown, status = 200, headers: Record<string, string> = {}): Response`

- **Route** (type) — A route handler: return a Response to answer, or undefined to let the next route try.
  `type Route`

- **fakeFetch** (function) — Build a FetchLike from route handlers; unmatched paths answer 404. Honors an already-aborted signal.
  `function fakeFetch(routes: Route[], log: FakeRequest[] = []): FetchLike`

- **FakeOllamaModel** (interface) — A model served by fakeOllama.
  `interface FakeOllamaModel`

- **FakeOllamaOptions** (interface) — Behaviour of a fakeOllama server.
  `interface FakeOllamaOptions`

- **FakeOllama** (interface) — A fake Ollama: its FetchLike plus recorded traffic for assertions.
  `interface FakeOllama`

- **fakeOllama** (function) — In-process Ollama fake: /, /api/version, /api/tags, /api/show, /api/ps, /api/chat (load/unload, tools gate, scripted NDJSON streams), /api/pull, /api/embed, /api/blobs and /api/create. Unknown paths answer 404.
  `function fakeOllama(o: FakeOllamaOptions = {}): FakeOllama`

- **ollamaReply** (function) — NDJSON chunks of one Ollama chat reply.
  `function ollamaReply(reply: { content?: string; toolCalls?: Array<{ name: string; arguments: unknown }>; thinking?: string }): Record<string, unknown>[]`

### packages/agent/src/testing.ts

- **ScriptReply** (interface) — One scripted model reply: text and/or tool calls, or an error to throw.
  `interface ScriptReply`

- **ScriptEntry** (type) — A fixed reply, or a function that builds the reply from the request and the 0-based call index.
  `type ScriptEntry`

- **ScriptedProvider** (class) — Offline Provider that answers chat calls from a queue of ScriptEntry (one consumed per call; throws when the queue is empty) and records every request, load and unload for assertions. Metrics are fixed (5 ms first token, 20 ms total); load reports 1234 ms; vision always fails, tool calling always passes.
  `class ScriptedProvider implements Provider`

- **MemoryTaskStore** (class) — In-memory TaskStore that keeps the serialized JSON, like the disk store does.
  `class MemoryTaskStore`

### packages/agent/src/types.ts

- **FetchLike** (type) — The only way this package performs HTTP. The app injects a gateway that enforces offline/LAN policy.
  `type FetchLike`

- **ProviderKind** (type) — Which local model server a provider talks to. \`ollama\` uses the native Ollama API (/api/\*); the others are driven through the OpenAI-compatible /v1 API and differ only in how they are detected and labelled.
  `type ProviderKind`

- **ProviderState** (type) — Distinct probe outcomes. \`reachable\` means reachable AND compatible.
  `type ProviderState`

- **ModelCapabilities** (interface) — \`null\` means UNKNOWN (the server does not report it) — never rendered as verified.
  `interface ModelCapabilities`

- **ModelInfo** (interface) — One model as listed by a provider probe. Unknown facts are null, never guessed.
  `interface ModelInfo`

- **ProviderInfo** (interface) — Result of \`Provider.probe()\`: whether the endpoint is usable, why not, and which models it serves.
  `interface ProviderInfo`

- **ToolCall** (interface) — A tool call emitted by the model. Arguments are untrusted model output and are validated before use.
  `interface ToolCall`

- **ChatMessage** (interface) — Provider-neutral chat message; each provider maps it to its own wire format.
  `interface ChatMessage`

- **ToolSpec** (interface) — A tool offered to the model in a chat request (name, description, JSON-Schema arguments).
  `interface ToolSpec`

- **ModelOptions** (interface) — Sampling / runtime options in Ollama naming. The OpenAI-compatible provider maps the ones it can (temperature, top\_p, seed, num\_predict → max\_tokens) and ignores the rest.
  `interface ModelOptions`

- **ChatRequest** (interface) — One chat completion request, independent of the provider wire format.
  `interface ChatRequest`

- **ChatMetrics** (interface) — Timing and token counts of one chat call. Times are milliseconds; null = not measured / not reported.
  `interface ChatMetrics`

- **ChatResult** (interface) — The assembled assistant message of a (streamed) chat call, with why it stopped and its metrics.
  `interface ChatResult`

- **ChatOptions** (interface) — Per-call options: cancellation, and a callback for each streamed text delta.
  `interface ChatOptions`

- **LoadedModel** (interface) — A model currently resident in the server's memory (Ollama /api/ps).
  `interface LoadedModel`

- **CapabilityCheck** (interface) — Outcome of a live capability test (\`verifyToolCalling\` / \`verifyVision\`).
  `interface CapabilityCheck`

- **PullProgress** (interface) — Progress of a model download (Ollama /api/pull), summed over all layers seen so far.
  `interface PullProgress`

- **ProviderErrorCode** (type) — Stable failure codes of a provider call: \`offline\` (nothing answered), \`unauthorized\` (401/403), \`incompatible\` (answers but not a supported API), \`model\_not\_found\`, \`requires\_newer\_server\`, \`tools\_unsupported\` (model rejects tools), \`bad\_request\` (4xx), \`http\_error\` (other status), \`bad\_response\` (unparseable body), \`cancelled\` (aborted), \`unsupported\` (server lacks the API, e.g. load on an OpenAI-compatible server) and \`digest\_mismatch\` (pull verification failed).
  `type ProviderErrorCode`

- **ProviderError** (class) — Every provider failure carries a stable code and an operator action.
  `class ProviderError extends Error`

- **Provider** (interface) — A local model server. All HTTP goes through the injected FetchLike gateway (offline/LAN policy); every method rejects with a ProviderError on failure.
  `interface Provider`

- **Role** (type) — What a model is assigned to do: drive tool calls, read images, plan, or embed documentation chunks.
  `type Role`

- **ROLES** (const) — All roles, in display order.
  `const ROLES: readonly Role[]`

- **RoleSlot** (interface) — The model assigned to a role: which provider, which model, and how to run it.
  `interface RoleSlot`

### packages/agent/src/ui-model.ts

- **StreamSnapshot** (interface) — Accumulated text of the model reply currently streaming.
  `interface StreamSnapshot`

- **BatcherOptions** (interface) — StreamBatcher timing; the scheduler and clock are injectable for tests (default setTimeout / Date.now).
  `interface BatcherOptions`

- **StreamBatcher** (class) — Collects streamed tokens and hands the accumulated text to \`sink\` at most ~30 times per second. The sink writes to the DOM directly (textContent), so a token never causes a React render.
  `class StreamBatcher`

- **AttachmentView** (interface) — An attached image as shown in a user bubble.
  `interface AttachmentView`

- **ToolCard** (interface) — One tool call shown in an assistant turn, updated from \`tool\_call\` / \`tool\_result\` events.
  `interface ToolCard`

- **TurnChanges** (interface) — Project changes made by one assistant turn, bounded by project revisions; the basis of "Undo turn".
  `interface TurnChanges`

- **UserItem** (interface) — An operator message in the conversation.
  `interface UserItem`

- **AssistantItem** (interface) — One assistant turn: its text, tool cards, project changes, state, harness notes and speed metrics.
  `interface AssistantItem`

- **ChatItem** (type) — An entry of the conversation list.
  `type ChatItem`

- **AssistantState** (interface) — Everything the assistant panel renders (except the live token stream), produced by reduceAssistant.
  `interface AssistantState`

- **EMPTY\_STATE** (const) — State of a new, empty conversation.
  `const EMPTY_STATE: AssistantState`

- **compactArgs** (function) — One-line, bounded rendering of tool arguments for a card header.
  `function compactArgs(input: unknown, max = 96): string`

- **formatDuration** (function) — Human duration from ms: "420 ms", "3.2 s", "42 s", "2 min 5 s"; "–" for null / non-finite.
  `function formatDuration(ms: number | null | undefined): string`

- **AssistantAction** (type) — Actions of reduceAssistant: task events, the send / start / fail lifecycle of a turn, undo, history load and reset.
  `type AssistantAction`

- **reduceAssistant** (function) — Pure reducer for everything except tokens (those bypass React; see StreamBatcher).
  `function reduceAssistant(state: AssistantState, action: AssistantAction): AssistantState`

- **isBusy** (function) — True while the task runs or waits for an approval (the composer sends follow-ups instead of new tasks).
  `function isBusy(state: AssistantState): boolean`

- **stateFromTask** (function) — Rebuild the conversation from a stored task (task history / resume after restart).
  `function stateFromTask(task: { id: string; goal: string; status: TaskStatus; plan: PlanStep[]; planSource: TaskRecord['planSource']; blocker: Blocker | null; final: string | null; error: { code: string; message: string } | null; toolCalls: `

- **HistoryEntryView** (interface) — A project history entry as needed for undo checks: its label and who made it ("agent", "user", …).
  `interface HistoryEntryView`

- **summarizeLabels** (function) — Collapse repeated labels ("Move widget" ×4) while keeping first-seen order.
  `function summarizeLabels(labels: string[]): Array<{ label: string; count: number }>`

- **turnChanges** (function) — What a turn changed, from the project revision when it began, the revision when it ended and the project history at that moment. Only the agent's own changes are listed.
  `function turnChanges(startRevision: number | null, endRevision: number | null, recent: HistoryEntryView[]): TurnChanges`

- **UndoPlan** (interface) — Result of planUndo: whether "Undo turn" is safe, and exactly which history entries it would undo.
  `interface UndoPlan`

- **planUndo** (function) — Decide whether "Undo turn" is safe: the project must still be exactly where the turn left it, and the newest history entries must all be the agent's — otherwise undoing would silently remove the operator's work.
  `function planUndo(changes: TurnChanges | null, current: { revision: number; recent: HistoryEntryView[] }): UndoPlan`

- **runUndo** (function) — Run an undo plan. Stops at the first undo that does not report the expected change.
  `async function runUndo(plan: UndoPlan, undo: () => Promise<{ undone: boolean; label: string | null }>): Promise<{ undone: number; stopped: string | null }>`

- **checkImageBytes** (function) — Check a picked / pasted / dropped file before reading it into memory and uploading it.
  `function checkImageBytes(bytes: Uint8Array):`

- **toBase64** (function) — Base64 without building one huge argument list (works for multi-megabyte images).
  `function toBase64(bytes: Uint8Array): string`

- **imageFromToolResult** (function) — Find the image in a screenshot tool's result, whatever field the owning package used.
  `function imageFromToolResult(data: unknown): string | null`

- **Tone** (type) — Badge colour tone (same names as the editor kit's BadgeTone).
  `type Tone`

- **providerBadge** (function) — Badge for a provider state. Each state is distinct: an old server is not "offline", a bad key is not "down".
  `function providerBadge(state: string):`

- **speedReadout** (function) — Status-line speed text, e.g. "first token 420 ms · 38.5 tok/s"; "not measured yet" before any call.
  `function speedReadout(m: { firstTokenMs: number | null; tokensPerSecond: number | null } | null | undefined): string`

### packages/agent/src/ui.tsx

- **PlanList** (function) — The task plan as a numbered list with a status badge per step (hover a step for its result). Renders nothing for an empty plan.
  `function PlanList({ plan, source }: { plan: PlanStep[]; source?: string | null })`

- **ToolCardView** (function) — A collapsible card for one tool call: status, tool name, compact arguments, duration; expands to the result or error.
  `function ToolCardView({ card }: { card: ToolCard })`

- **BlockedCard** (function) — Alert card for a blocked task: the reason, what the operator must do, and an optional Resume button.
  `function BlockedCard({ blocker, onResume }: { blocker: Blocker; onResume?: () => void })`

- **ChangesSummary** (function) — "Changes made" block of a turn: number of project changes, revision span, grouped change labels and the Undo-turn button. Renders nothing when the turn changed nothing or no revisions were recorded.
  `function ChangesSummary({ changes, onUndo, busy }: { changes: TurnChanges | null; onUndo?: () => void; busy?: boolean })`

- **TurnView** (function) — One conversation entry: a user bubble (text and image thumbnails) or an assistant turn (tool cards, harness notes, the live stream while running, final text, blocked / paused state, changes and speed metrics).
  `function TurnView({ item, live, blocker, onUndo, onResume, busy }: { item: ChatItem; live?: ReactNode; blocker?: Blocker | null; onUndo?: (item: AssistantItem) => void; onResume?: () => void; busy?: boolean })`

- **AssistantPanel** (function) — The Assistant panel (\`agent.assistant\`): chat with the local model, attachments (file, paste, drop, screen / emulator screenshot), live plan and tool cards, pause / resume / cancel, Undo turn and task history. All actions are tool calls through the bridge; approvals are answered in the shell's approval dialog.
  `function AssistantPanel()`

- **ProviderRow** (function) — A provider list row: state badge (hover for the reason), name, kind / version / address, network scope, model count, probe and remove actions.
  `function ProviderRow({ provider, selected, onSelect, onProbe, onRemove }: { provider: ProviderSummary; selected?: boolean; onSelect?: () => void; onProbe?: () => void; onRemove?: () => void })`

- **ModelRow** (function) — A model table row: id (with a "cloud" warning for remote models), parameters, context, reported and unknown capabilities, assigned roles, and the role picker / verify / benchmark / unload actions with their results.
  `function ModelRow({ model, roles, bench, verify, busy, onRole, onVerify, onBenchmark, onUnload }: { model: ModelRowData; roles: Role[]; bench?: Bench; verify?: string; busy?: boolean; onRole?: (role: Role) => void; onVerify?: () => void; on`

- **ModelManagerDialog** (function) — The "Models and providers" dialog (\`agent.models\`): add / probe / remove model servers, assign roles, list models with capabilities, verify / benchmark / unload them, download a model or import a GGUF file with progress and cancel. Adding a LAN or internet server is subject to the app's network policy.
  `function ModelManagerDialog()`

- **registerAgentUi** (function) — Plug the assistant into the shell. Idempotent.
  `function registerAgentUi(): void`

- **agentCss** (const) — Styles for the classes this package adds on top of the shared fm-\* vocabulary.
  `const agentCss`

### packages/agent/src/vision.ts

- **IMAGE\_LAYOUT\_REFERENCE** (const) — Reference space the model reports coordinates in; the canvas tool scales it to the real display.
  `const IMAGE_LAYOUT_REFERENCE`

- **IMAGE\_LAYOUT\_TYPES** (const) — Widget types a vision reply may use: everything editable. No \`image\` (flattened screenshot), no containers.
  `const IMAGE_LAYOUT_TYPES`

- **ImageLayoutWidget** (const) — One widget read from an image: type, box (x, y, w, h) in the 240×240 reference space, and optional label / text / \#rrggbb colour / value range / suggested binding.
  `const ImageLayoutWidget`

- **ImageLayout** (const) — The shape this package emits for an image. Shared so other packages can validate or produce it.
  `const ImageLayout`

- **imageLayoutJsonSchema** (function) — JSON schema sent as the output constraint (kept small: every keyword costs grammar-compile time).
  `function imageLayoutJsonSchema(): Record<string, unknown>`

- **normalizeImageLayout** (function) — Deterministic clean-up before validation: accept the obvious spellings a small vision model produces (type synonyms, named colours, numeric strings, rectangles slightly outside the reference space, 0..1 fractional coordinates) so that only real mistakes cost a repair round.
  `function normalizeImageLayout(raw: unknown): unknown`

- **validateImageLayout** (function) — Validate a (normalised) reply. Returns the layout or the exact, model-readable list of problems.
  `function validateImageLayout(raw: unknown):`

- **toCanvasLayoutSpec** (function) — Convert to the canvas LayoutSpec (validated against the canvas schema, so the two packages cannot drift).
  `function toCanvasLayoutSpec(layout: ImageLayout): LayoutSpec`

- **suggestedBindings** (function) — Binding names the model suggested, for the caller to offer (they are not written into the project).
  `function suggestedBindings(layout: ImageLayout): Array<{ widget: string; type: string; binding: string }>`

- **LayoutExtractionError** (class) — The vision model could not produce a valid layout within the repair budget (code \`layout\_unrepairable\`). Carries the repairs used and the last reply (clipped to 2000 chars) for diagnosis.
  `class LayoutExtractionError extends Error`

- **ExtractLayoutParams** (interface) — Inputs of extractLayoutFromImage.
  `interface ExtractLayoutParams`

- **extractLayoutFromImage** (function) — Ask the vision model for the layout of an image. Validates and repairs (bounded); throws LayoutExtractionError when the model cannot produce a valid layout, ProviderError for server problems.
  `async function extractLayoutFromImage(p: ExtractLayoutParams): Promise<{ layout: ImageLayout; repairs: number }>`

## @fm1box/anatomy

### packages/anatomy/src/binary.ts

- **MemoryMapEntry** (interface) — One block of the pi32v2 / JL710N address space, with how its extent is established.
  `interface MemoryMapEntry`

- **FM1\_TARGET** (const) — Target constants of the FM-1 application image (entry address, XIP mapping), with their evidence.
  `const FM1_TARGET`

- **FM1\_MEMORY\_MAP** (const) — Known memory map of the FM-1 SoC (peripherals, RAM, flash XIP, ROM), each block with confidence and evidence.
  `const FM1_MEMORY_MAP: readonly MemoryMapEntry[]`

- **memoryMapEntry** (function) — The memory-map block containing \`addr\`, or null.
  `function memoryMapEntry(addr: number): MemoryMapEntry | null`

- **flashToCpu** (const) — CPU (XIP) address at which a flash offset of the application area is read, or null below the app area.
  `const flashToCpu`

- **LayoutLike** (interface) — The parts of a decoded flash layout (from @fm1box/hub) the binary analysis reads.
  `interface LayoutLike`

- **PackageLike** (interface) — The parts of a parsed .fwsc package (from @fm1box/hub) the binary analysis reads.
  `interface PackageLike`

- **RegionInfo** (interface) — One region of the packaged flash image (boot head, directory, app area, storage) with flash and CPU ranges.
  `interface RegionInfo`

- **buildRegions** (function) — Region map of a flash image, read from the image's own directory records.
  `function buildRegions(layout: LayoutLike): RegionInfo[]`

- **FunctionOrigin** (type) — How a function start was found: the entry point, a direct call, a pointer to a prologue, or a prologue pattern.
  `type FunctionOrigin`

- **BinFunction** (interface) — A function discovered in the image: address range, origin, calls, callers, strings and an optional name.
  `interface BinFunction`

- **BinString** (interface) — An ASCII string of the image with the number of constant loads and pointer-table entries that reference it.
  `interface BinString`

- **StringTable** (interface) — A run of consecutive pointers to strings (usually a menu, page or value name table).
  `interface StringTable`

- **CarvedAsset** (interface) — An asset candidate carved from the image by a named heuristic (always inferred).
  `interface CarvedAsset`

- **CodeAnalysis** (interface) — Result of the binary code analysis: functions, strings, tables, coverage, findings.
  `interface CodeAnalysis`

- **AnalyzeCodeOptions** (interface) — Options of {@link analyzeCode}.
  `interface AnalyzeCodeOptions`

- **analyzeCode** (function) — Recursive-descent function discovery from the entry point (0x02000120 on every known package), cross-references, strings and coverage.
  `function analyzeCode(code: Uint8Array, sweep: SweepTable, opts: AnalyzeCodeOptions = {}): CodeAnalysis`

- **functionAt** (function) — Index of the function that contains \`addr\` (by owned range), or -1. Functions must be sorted by address.
  `function functionAt(functions: readonly BinFunction[], addr: number): number`

- **fnLabel** (const) — Display label of a binary function: its name, or fn\_\<address\>.
  `const fnLabel`

- **parseLinkerMap** (function) — Parse a linker map (GNU ld / lld text forms): \`address size … symbol\` lines. Returns address → name.
  `function parseLinkerMap(text: string): Map<number, string>`

- **applyMapSymbols** (function) — Name functions from a map of exactly this build (address match → \`verified-source\`). Returns how many were named; functions not present in the map are left alone.
  `function applyMapSymbols(a: CodeAnalysis, map: ReadonlyMap<number, string>, mapName: string): number`

- **ShapeSignature** (interface) — Shape signatures of named reference functions (e.g. from a closed library's object files).
  `interface ShapeSignature`

- **applyShapeSignatures** (function) — Name functions whose instruction-class sequence equals exactly one reference signature, and is unique in the image too. A pattern match, so the name is \`inferred\` — two different functions can share a shape.
  `function applyShapeSignatures(a: CodeAnalysis, sigs: readonly ShapeSignature[], minInsns = 8): number`

- **shapeOfLinear** (function) — Shape hash of a standalone code fragment (same hash as BinFunction.shape for a function decoded linearly).
  `function shapeOfLinear(sweep: SweepTable, from: number, to: number):`

- **CarveOptions** (interface) — Options of {@link carveAssets}.
  `interface CarveOptions`

- **carveAssets** (function) — Carve asset candidates (RGB565 images, fonts, wavetables, samples, lookup tables) from a flash image by heuristics.
  `function carveAssets(flash: Uint8Array, opts: CarveOptions = {}): CarvedAsset[]`

- **linkAssetRefs** (function) — Count constant loads that point at each carved asset (first bytes), and note them.
  `function linkAssetRefs(assets: CarvedAsset[], constValues: ReadonlyMap<number, number>): void`

- **RgbaImage** (interface) — An RGBA raster (preview of a carved asset).
  `interface RgbaImage`

- **previewAsset** (function) — Render an image-like carved asset as RGBA for a PNG preview, or null when it is not image-like.
  `function previewAsset(flash: Uint8Array, a: CarvedAsset): RgbaImage | null`

- **BinaryDiffInput** (interface) — One side of a binary comparison.
  `interface BinaryDiffInput`

- **FunctionMatch** (interface) — A function matched between two images, with similarity and how it was matched.
  `interface FunctionMatch`

- **BinaryDiff** (interface) — Function-, string-, asset- and layout-level differences between two analysed images.
  `interface BinaryDiff`

- **diffBinaries** (function) — Compare two analysed images at function level (identical / changed / added / removed), plus strings, assets and layout.
  `function diffBinaries(A: BinaryDiffInput, B: BinaryDiffInput, cap = 60): BinaryDiff`

### packages/anatomy/src/capability.ts

- **CapabilityInput** (interface) — Facts the five capability findings are computed from.
  `interface CapabilityInput`

- **computeCapabilities** (function) — The five separate capability findings (full-source import, partial-source SDK, binary inspection, binary emulation, reimplementation candidate).
  `function computeCapabilities(i: CapabilityInput): CapabilityFinding[]`

- **capabilityClassOf** (function) — Coarse capability class for the project model's FirmwareRef.
  `function capabilityClassOf(caps: readonly CapabilityFinding[], world: ApiWorld): 'full-source' | 'partial-source' | 'binary-only' | 'docs-only'`

- **blockersOf** (function) — Blockers and concrete next steps derived from the capability findings and analysis findings.
  `function blockersOf(caps: readonly CapabilityFinding[], findings: readonly Finding[]):`

### packages/anatomy/src/cards.ts

- **CARD\_WORD\_LIMIT** (const) — Maximum words of one knowledge card.
  `const CARD_WORD_LIMIT`

- **wordCount** (function) — Number of whitespace-separated words in \`text\`.
  `function wordCount(text: string): number`

- **clampWords** (function) — Cut \`text\` to at most \`limit\` words, ending with an ellipsis when cut.
  `function clampWords(text: string, limit: number): string`

- **entityCard** (function) — The knowledge card of one entity: what it is, where, how well established, and its id.
  `function entityCard(summary: Pick<AnalysisSummary, 'key' | 'firmwareId' | 'name' | 'version'>, e: Entity): KnowledgeCard`

- **buildCards** (function) — Every knowledge card of an analysis: overview, capabilities, findings and one per entity.
  `function buildCards(summary: AnalysisSummary, entities: readonly Entity[]): KnowledgeCard[]`

- **uiCards** (function) — One card per studied drawing routine / name table (widget study, OP-10): what it draws, where, and the id to copy it with \`anatomy.widgetToComponent\`. At most \`max\` cards, largest screens first.
  `function uiCards(summary: Pick<AnalysisSummary, 'key' | 'firmwareId' | 'name' | 'version'>, study: UiStudy, max = 300): KnowledgeCard[]`

- **CardIndex** (class) — MiniSearch index over the knowledge cards of one analysis (prefix + fuzzy, AND then OR).
  `class CardIndex`

- **toDocChunks** (function) — Plain records for the agent package's \`docs.index\`.
  `function toDocChunks(cards: readonly KnowledgeCard[]): Array<{ id: string; title: string; text: string; source: string; lineRange: [number, number] | null; confidence: Confidence }>`

### packages/anatomy/src/cscan.ts

- **CSCAN\_VERSION** (const) — Version of the C scanner's output; part of the fact-cache key.
  `const CSCAN_VERSION`

- **CInclude** (interface) — An \#include directive.
  `interface CInclude`

- **CMacro** (interface) — A \#define, with its parameters, body and constant value when it evaluates.
  `interface CMacro`

- **CCallSite** (interface) — One direct call. \`args\` holds the top-level argument texts (whitespace-normalised, each capped at 64 characters, at most 10) when the argument list is short enough to keep; it is absent for long or unbalanced lists. \`depth\` is the brace depth inside the function body (0 = top level), \`loop\` is true inside a for / while / do body.
  `interface CCallSite`

- **CControlUse** (interface) — A control constant (button, encoder, key) tested or passed in a function.
  `interface CControlUse`

- **CStateSet** (interface) — An assignment to a UI state variable (page, screen, mode, …).
  `interface CStateSet`

- **CFunction** (interface) — A function definition found by the tolerant scanner, with its body facts.
  `interface CFunction`

- **CPrototype** (interface) — A function declaration without a body.
  `interface CPrototype`

- **CField** (interface) — A struct / union field.
  `interface CField`

- **CEnumMember** (interface) — An enum member with its value when it evaluates.
  `interface CEnumMember`

- **CType** (interface) — A struct, union, enum, typedef or class declaration.
  `interface CType`

- **CGlobalInit** (interface) — Summary of a global's initialiser (rows, numeric preview, referenced names, capped text).
  `interface CGlobalInit`

- **CGlobal** (interface) — A file-scope variable definition.
  `interface CGlobal`

- **CScanResult** (interface) — Everything the scanner found in one C / C++ file.
  `interface CScanResult`

- **tokenizeC** (function) — Tokenise C / C++ source (comments dropped, preprocessor lines kept as single tokens).
  `function tokenizeC(text: string): Tok[]`

- **ConstEnv** (type) — Lookup of named constants for constant-expression evaluation.
  `type ConstEnv`

- **parseCNumber** (function) — Parse a C integer / float literal (suffixes allowed), or null.
  `function parseCNumber(s: string): number | null`

- **evalConstExpr** (function) — Evaluate an integer constant expression; null when it does not evaluate (unknown identifier, sizeof, …).
  `function evalConstExpr(expr: string | Tok[], env?: ConstEnv, depth = 0): number | null`

- **scanC** (function) — Tolerant single-pass C / C++ declaration scanner: functions with line ranges, calls (with arguments), types, macros, globals, includes, control uses.
  `function scanC(source: string): CScanResult`

- **sizeofType** (function) — Size in bytes of a C type on the pi32v2 target (ILP32, 4-byte pointers); null when not computable.
  `function sizeofType(type: string, structSize?: (name: string) => number | null | undefined): number | null`

- **sizeofFields** (function) — Natural-alignment struct size from its fields; null when any field is not computable.
  `function sizeofFields(kind: 'struct' | 'union' | 'class', fields: readonly CField[], env: ConstEnv, structSize?: (name: string) => number | null | undefined): number | null`

- **expandMacros** (function) — Expand object-like and function-like macros in \`source\` text. Bounded depth and output size; unknown names stay as written.
  `function expandMacros(source: string, macros: ReadonlyMap<string, { params: string[] | null; body: string }>, maxOut = 60000): string`

- **initRows** (function) — Split a brace initialiser's text into its top-level rows (text of each element).
  `function initRows(initText: string): string[]`

- **simpleTokens** (function) — Tokens of a C fragment as plain strings with their kind (\`id\`, \`num\`, \`str\`, \`chr\`, \`pun\`).
  `function simpleTokens(src: string): Array<{ kind: 'id' | 'num' | 'str' | 'chr' | 'pun'; text: string; line: number }>`

### packages/anatomy/src/disasm.ts

- **InsnKind** (const) — Control-flow class of a decoded pi32v2 instruction (from the WASM module's sweep table).
  `const InsnKind`

- **INSN\_KIND\_NAMES** (const) — Names of the {@link InsnKind} values, by index.
  `const INSN_KIND_NAMES`

- **CLASS\_INTERNAL** (const) — Class index the module uses for internal pseudo-instructions.
  `const CLASS_INTERNAL`

- **ANATOMY\_WASM\_ABI** (const) — ABI version of fm1box\_anatomy.wasm this binding expects.
  `const ANATOMY_WASM_ABI`

- **IsaClass** (interface) — One instruction class of the pi32v2 ISA table (fm1-isa).
  `interface IsaClass`

- **SweepTable** (class) — One 8-byte record per even offset: len, kind, class (u16), operand (u32).
  `class SweepTable`

- **ListingLine** (interface) — One line of a disassembly listing.
  `interface ListingLine`

- **DisassemblerError** (class) — Raised when the WASM module is missing, has another ABI, or traps.
  `class DisassemblerError extends Error`

- **Disassembler** (class) — Binding of fm1box\_anatomy.wasm: load an image, sweep it, list instructions.
  `class Disassembler`

- **formatListingLine** (function) — Format one listing line as fixed-width text.
  `function formatListingLine(l: ListingLine, label?: string, comment?: string): string`

### packages/anatomy/src/engine.ts

- **EngineConfig** (interface) — Configuration of the analysis engine (cache root, WASM path).
  `interface EngineConfig`

- **AnalyzeOptions** (interface) — Options of {@link AnatomyEngine.analyze}.
  `interface AnalyzeOptions`

- **AnalyzeResult** (interface) — Result of one analysis: summary, whether it came from the cache, incremental statistics.
  `interface AnalyzeResult`

- **EngineError** (class) — Actionable engine error with a code and a hint (turned into a tool failure).
  `class EngineError extends Error`

- **StoredBinary** (interface) — The persisted binary side of an analysis (package entries, regions, code analysis, assets).
  `interface StoredBinary`

- **IndexEntry** (interface) — One analysis in the cache index.
  `interface IndexEntry`

- **AnatomyEngine** (class) — Synchronous analysis engine (runs in the worker thread): ingestion, analysis, cache and every query.
  `class AnatomyEngine`

- **SweepTable** (const) — _undocumented_
  `SweepTable`

### packages/anatomy/src/ghidra.ts

- **GHIDRA\_LANGUAGE** (const) — Optional Ghidra integration (pure part): command line for \`analyzeHeadless\`, the bundled exporter script and the parser for its JSON output. Detection and process spawning live in node.ts. Ghidra and a JDK are not shipped; real runs are BLOCKED until the operator provides both (blocker B-3), and the public pi32v2 language module is early-stage, so decompiler output must be treated as approximate.
  `const GHIDRA_LANGUAGE`

- **GHIDRA\_EXPORT\_SCRIPT** (const) — File name of the Ghidra post-script fBox writes before a headless run.
  `const GHIDRA_EXPORT_SCRIPT`

- **GHIDRA\_EXPORT\_SCHEMA** (const) — Schema version of the JSON the post-script writes.
  `const GHIDRA_EXPORT_SCHEMA`

- **GhidraInstall** (interface) — A detected Ghidra installation (headless launcher, JDK, version, pi32v2 module present).
  `interface GhidraInstall`

- **GhidraRunPlan** (interface) — Command line, environment and output path of one analyzeHeadless run.
  `interface GhidraRunPlan`

- **planGhidraRun** (function) — \`analyzeHeadless \<projectDir\> \<projectName\> -import \<image\> -loader BinaryLoader -loader-baseAddr … -processor … -scriptPath … -postScript Fm1boxExport.java \<out\> \<maxFns\> -deleteProject\`
  `function planGhidraRun(install: GhidraInstall, o: { imagePath: string; baseAddress: number; workDir: string; scriptDir: string; maxFunctions?: number; timeoutPerFileSec?: number }): GhidraRunPlan`

- **GhidraFunction** (interface) — One function of the Ghidra export (decompiled C when it succeeded).
  `interface GhidraFunction`

- **GhidraExport** (interface) — Parsed Ghidra export.
  `interface GhidraExport`

- **GhidraOutputError** (class) — Raised when the export file is malformed or of another schema.
  `class GhidraOutputError extends Error`

- **parseGhidraExport** (function) — Parse and validate the exporter's JSON. Throws GhidraOutputError on anything malformed.
  `function parseGhidraExport(text: string): GhidraExport`

- **GHIDRA\_EXPORT\_SCRIPT\_SOURCE** (const) — The exporter post-script (Ghidra's Java script API). It only reads the analysed program and writes JSON: functions with address, size, callers, callees and decompiled C (the decompiler's approximation).
  `const GHIDRA_EXPORT_SCRIPT_SOURCE`

- **GHIDRA\_REMEDIATION** (const) — What to install for decompilation (Ghidra, a JDK, the pi32v2 language module).
  `const GHIDRA_REMEDIATION`

### packages/anatomy/src/index.ts

- **PACKAGE** (const) — _undocumented_
  `const PACKAGE`

### packages/anatomy/src/matrix.ts

- **MATRIX\_SCHEMA** (const) — Schema version of firmware-matrix.json.
  `const MATRIX_SCHEMA`

- **RowStatus** (type) — Status of one matrix row; only \`analysed\` counts as covered.
  `type RowStatus`

- **MatrixRow** (interface) — One firmware release in the capability matrix.
  `interface MatrixRow`

- **FirmwareMatrix** (interface) — The per-release capability matrix (system/tests/results/firmware-matrix.json).
  `interface FirmwareMatrix`

- **CatalogRowInput** (interface) — A catalogue entry (Hub, fm1-editor.com, m-vave.com) for the matrix.
  `interface CatalogRowInput`

- **rowFromSummary** (function) — Matrix row of an analysis; a release with nothing analysable becomes \`analysis-failed\`.
  `function rowFromSummary(s: AnalysisSummary, extra: { family: string; author?: string | null; listedBy?: string[]; packagePath?: string | null; sourceAvailability?: MatrixRow['sourceAvailability'] }): MatrixRow`

- **rowNotAnalysed** (function) — Matrix row of a catalogue entry with nothing local: "not analysed (not downloaded)" or link-only.
  `function rowNotAnalysed(c: CatalogRowInput): MatrixRow`

- **rowFailed** (function) — Matrix row of a release whose analysis threw.
  `function rowFailed(t: { firmwareId: string; name: string; version: string; family: string; packagePath?: string | null; listedBy?: string[] }, error: string): MatrixRow`

- **finishMatrix** (function) — Sort rows, compute totals and the explicit gap list.
  `function finishMatrix(rows: MatrixRow[], corpus: FirmwareMatrix['corpus'], generator: string, extraGaps: string[] = [], notes: string[] = []): FirmwareMatrix`

- **renderMatrixMarkdown** (function) — Render the matrix as docs/firmware-compatibility.md.
  `function renderMatrixMarkdown(m: FirmwareMatrix): string`

### packages/anatomy/src/model.ts

- **ANATOMY\_SCHEMA** (const) — Version of the persisted analysis layout; a change invalidates cached analyses.
  `const ANATOMY_SCHEMA`

- **CapabilityId** (type) — The five capabilities the mandate keeps separate.
  `type CapabilityId`

- **CapabilityStatus** (type) — available: established by this analysis · partial: works with stated gaps · candidate: possible in principle, nothing built · not-probed: needs a result this package does not produce (e.g. the Twin's emulator probe) · unavailable: the inputs do not exist · blocked: an external blocker (licence, missing tool) stands in the way.
  `type CapabilityStatus`

- **CapabilityFinding** (interface) — One capability finding: status, confidence, evidence and what is missing.
  `interface CapabilityFinding`

- **CAPABILITY\_LABEL** (const) — Human labels of the capabilities.
  `const CAPABILITY_LABEL: Record<CapabilityId, string>`

- **CAPABILITY\_IDS** (const) — The capabilities in display order.
  `const CAPABILITY_IDS: readonly CapabilityId[]`

- **TwinCompatProbe** (interface) — Result of the Twin's \`twin.compat\` probe, accepted as input (never produced here).
  `interface TwinCompatProbe`

- **ApiWorld** (type) — Which programming interface a firmware is written against. The worlds do not share tables (button bit order differs between \`official-sdk\` and \`fm1-base\`, for instance).
  `type ApiWorld`

- **API\_WORLD\_LABEL** (const) — Human labels of the API worlds.
  `const API_WORLD_LABEL: Record<ApiWorld, string>`

- **EvidenceRef** (type) — Where a finding comes from: source lines, a binary address range, a runtime trace or a package item.
  `type EvidenceRef`

- **EntityKind** (type) — Kinds of entities of the semantic model.
  `type EntityKind`

- **ENTITY\_KINDS** (const) — Entity kinds with labels and what each covers, in display order.
  `const ENTITY_KINDS: ReadonlyArray<{ id: EntityKind; label: string; covers: string }>`

- **EntityParam** (interface) — A parameter of an instrument / engine with its range and default as written.
  `interface EntityParam`

- **Entity** (interface) — An item of the semantic model, with evidence, confidence and the extractor that produced it.
  `interface Entity`

- **slugify** (function) — Lower-case ASCII slug for ids and cache keys.
  `function slugify(text: string, max = 48): string`

- **evidenceLabel** (function) — Short human label of an evidence reference (file:line-range, address range, trace, package item).
  `function evidenceLabel(e: EvidenceRef): string`

- **hex8** (const) — Eight-digit lower-case hexadecimal.
  `const hex8`

- **hex** (const) — Hexadecimal with 0x prefix.
  `const hex`

- **AnalysisTarget** (interface) — What to analyse: a source tree and/or a package, with catalogue identity and licence.
  `interface AnalysisTarget`

- **Finding** (interface) — A finding of an analysis (info, gap or blocker) with an optional next step.
  `interface Finding`

- **SourceStats** (interface) — Counts of the source analysis.
  `interface SourceStats`

- **BinaryStats** (interface) — Counts and coverage of the binary analysis.
  `interface BinaryStats`

- **AnalysisSummary** (interface) — Compact summary of one analysis (persisted as summary.json).
  `interface AnalysisSummary`

- **KnowledgeCard** (interface) — A compact, self-contained retrieval card (≤ ~120 words) — also the record the agent's \`docs.index\` ingests.
  `interface KnowledgeCard`

- **CONFIDENCE\_ORDER** (const) — Confidence levels from strongest to weakest.
  `const CONFIDENCE_ORDER: readonly Confidence[]`

- **countBy** (function) — Count items by a key.
  `function countBy<T>(items: readonly T[], key: (t: T) => string): Record<string, number>`

### packages/anatomy/src/node.ts

- **WidgetComponentResult** (interface) — Result of \`anatomy.widgetToComponent\`.
  `interface WidgetComponentResult`

- **AnatomyServiceOptions** (interface) — Options of {@link createAnatomyService}.
  `interface AnatomyServiceOptions`

- **AnatomyError** (class) — Actionable service error (code + hint), mapped to a tool failure.
  `class AnatomyError extends Error`

- **AnatomyService** (class) — Main-process anatomy service: owns the worker thread, validates paths, applies project commands.
  `class AnatomyService`

- **createAnatomyService** (function) — Create the anatomy service for a host (one worker thread, started on first use).
  `function createAnatomyService(host: HostServices, options: AnatomyServiceOptions = {}): AnatomyService`

- **MatrixTarget** (interface) — One local firmware (source tree and/or package) to analyse for the matrix.
  `interface MatrixTarget`

- **MatrixCorpus** (interface) — Everything a matrix run covers: local targets and catalogue entries.
  `interface MatrixCorpus`

- **KNOWN\_SOURCE\_TREES** (const) — Source checkouts known to fBox's discovery (docs/discovery/upstream-inventory.md). Versions are stated only where the inventory verified them.
  `const KNOWN_SOURCE_TREES: ReadonlyArray<{ dir: string; firmwareId: string; name: string; family: string; version: string; licence: string | null; author: string; packages?: string[]; aliases?: string[]; versionNote?: string }>`

- **discoverLocalCorpus** (function) — Build the matrix corpus from a local vendor directory (git-ignored, untrusted) and the discovery snapshots: every known source tree that exists, every distinct \`.fwsc\` under the vendor directory, and one catalogue row for every entry of the three catalogues.
  `function discoverLocalCorpus(vendorRoot: string, discoveryDir: string): MatrixCorpus`

- **anatomyTools** (function) — The anatomy.\* tool definitions bound to a service.
  `function anatomyTools(service: AnatomyService): ToolDef[]`

- **registerAnatomyTools** (function) — Register the anatomy.\* tools in a registry.
  `function registerAnatomyTools(registry: ToolRegistry, service: AnatomyService): void`

- **targetFromHubRecord** (function) — Turn a Hub library record into an analysis target (the newest version with something local).
  `function targetFromHubRecord(rec: FirmwareRecord, libraryRoot: string, version?: string): AnalysisTarget | null`

- **anatomySlug** (const) — _undocumented_
  `anatomySlug`

### packages/anatomy/src/png.ts

- **encodePng** (function) — Encode RGBA pixels as a PNG file (no dependencies).
  `function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array`

### packages/anatomy/src/reconstruct.ts

- **ImportOptions** (interface) — Options of {@link planImport}.
  `interface ImportOptions`

- **ImportReport** (interface) — What an import mapped, what it could not map and why, with the licence note.
  `interface ImportReport`

- **mapControlConstant** (function) — Map a control constant from firmware source (\`BTN\_PLAY\`, \`B\_OCTDN\`, \`EN\_K1\`, \`ENC\_PRESETS\`) to a hardware control id.
  `function mapControlConstant(name: string, controls: ImportOptions['controls']):`

- **planImport** (function) — Plan source-backed instruments (including explicitly labeled candidates), screen stubs and controls. Existing instrument references are preserved; candidate classification is retained in provenance and is not a playback guarantee.
  `function planImport(summary: AnalysisSummary, entities: readonly Entity[], project: Project, opts: ImportOptions):`

### packages/anatomy/src/semantic.ts

- **SEMANTIC\_VERSION** (const) — Version of the semantic extractors; part of the cache keys.
  `const SEMANTIC_VERSION`

- **detectWorld** (function) — Which API world a source tree is written against, with the evidence.
  `function detectWorld(ctx: SourceContext):`

- **WORLD\_RULES** (const) — Symbols whose role a platform contract fixes, per API world, with where the contract is written.
  `const WORLD_RULES: Record<string, WorldRule[]>`

- **UnitCache** (interface) — Cache of per-file extraction results keyed by file content and include closure.
  `interface UnitCache`

- **unitKey** (function) — Cache key of one file's extraction (content, include closure, world, extractor version).
  `function unitKey(ctx: SourceContext, file: number, world: ApiWorld): string`

- **SourceSemantics** (interface) — Result of the source extractors.
  `interface SourceSemantics`

- **extractSourceEntities** (function) — Deterministic source extractors per API world plus generic ones; incremental per file.
  `function extractSourceEntities(ctx: SourceContext, opts: { cache?: UnitCache; world?: ApiWorld } = {}): SourceSemantics`

- **BinarySemanticInput** (interface) — Facts the binary extractors read.
  `interface BinarySemanticInput`

- **extractBinaryEntities** (function) — Entities established from a binary (directory, entry, peripherals, strings, assets, coverage) plus explicit unknowns.
  `function extractBinaryEntities(b: BinarySemanticInput): Entity[]`

- **RuntimeObservation** (interface) — Runtime observations from the emulator (PC samples, profile, per-event activity).
  `interface RuntimeObservation`

- **parseProfileReport** (function) — Parse the JSON text returned by \`fm1\_profile\_report()\` (\`\[core0, core1\|null\]\`).
  `function parseProfileReport(json: string): RuntimeObservation['profile']`

- **applyObservations** (function) — Mark entities touched by a runtime observation and add \`observed\` entities. Returns the updated list.
  `function applyObservations(entities: Entity[], code: CodeAnalysis | null, obs: readonly RuntimeObservation[], world: ApiWorld): Entity[]`

- **cTokens** (const) — Tokens helper re-exported for tools that want to show a fragment's structure.
  `const cTokens`

### packages/anatomy/src/source.ts

- **SOURCE\_FACTS\_VERSION** (const) — Version of the per-file source facts; part of the fact-cache key.
  `const SOURCE_FACTS_VERSION`

- **hashText** (function) — 64-bit FNV-1a over UTF-16 code units, as 16 hex digits.
  `function hashText(...parts: string[]): string`

- **Language** (type) — Language of a file, by extension.
  `type Language`

- **FileRole** (type) — Role of a file in the tree (app, engine, ui, driver, test, …).
  `type FileRole`

- **C\_FAMILY** (const) — Languages the C scanner reads.
  `const C_FAMILY`

- **languageOf** (function) — Language of a path, by extension.
  `function languageOf(path: string): Language`

- **isTextLanguage** (const) — True for languages whose files are read as text.
  `const isTextLanguage`

- **roleOf** (function) — Role of a file, from its path and language.
  `function roleOf(path: string, lang: Language): FileRole`

- **BuildFacts** (interface) — Facts from a build file (Makefile, CMake, linker script, fm1.toml).
  `interface BuildFacts`

- **FileFacts** (interface) — Cached facts of one file (scan result, licence header, build facts).
  `interface FileFacts`

- **FactStore** (interface) — Storage of per-file facts keyed by content hash.
  `interface FactStore`

- **MemoryFactStore** (class) — In-memory fact store.
  `class MemoryFactStore implements FactStore`

- **licenceHeader** (function) — SPDX tag, licence hint and copyright line from the head of a file.
  `function licenceHeader(text: string):`

- **buildFacts** (function) — Build facts of one build file, or null when it is not one.
  `function buildFacts(path: string, text: string, lang: Language): BuildFacts | null`

- **fileFacts** (function) — All facts of one file.
  `function fileFacts(path: string, text: string, lang: Language): FileFacts`

- **SourceFileInput** (interface) — One file of a tree to analyse.
  `interface SourceFileInput`

- **FileRecord** (interface) — Inventory record of one file.
  `interface FileRecord`

- **FnRecord** (interface) — A function definition in the tree-level model, with resolved callees.
  `interface FnRecord`

- **SymbolRecord** (interface) — A symbol of the tree (function, prototype, macro, type, global, enum constant).
  `interface SymbolRecord`

- **GlobalRecord** (interface) — A global variable with its computed size when the scanner can compute it.
  `interface GlobalRecord`

- **ComponentRecord** (interface) — A vendored third-party component recognised in the tree.
  `interface ComponentRecord`

- **BuildSummary** (interface) — Build facts of the whole tree.
  `interface BuildSummary`

- **SourceModel** (interface) — The persisted source model of an analysis.
  `interface SourceModel`

- **SourceContext** (interface) — Everything the semantic extractors need in memory (not persisted as such).
  `interface SourceContext`

- **AnalyzeSourceOptions** (interface) — Options of {@link analyzeSourceTree}.
  `interface AnalyzeSourceOptions`

- **analyzeSourceTree** (function) — Inventory, scan (incremental by content hash), include graph and name-based call graph of a source tree.
  `function analyzeSourceTree(inputs: readonly SourceFileInput[], opts: AnalyzeSourceOptions = {}): SourceContext`

- **callersOf** (function) — Functions that call function \`fnId\` (name-based edges).
  `function callersOf(model: SourceModel, fnId: number): number[]`

- **findFunctions** (function) — Function definitions with a given name.
  `function findFunctions(model: SourceModel, name: string): FnRecord[]`

- **callGraphCaveats** (function) — Why a call list may be incomplete or over-inclusive, as short reasons (empty = nothing known to defeat it).
  `function callGraphCaveats(fn: FnRecord): string[]`

### packages/anatomy/src/ui.tsx

- **anatomyCss** (const) — Stylesheet of the anatomy panels (injected once by {@link registerAnatomyUi}).
  `const anatomyCss`

- **AnalysisListItem** (interface) — One analysis as listed by \`anatomy.status\`.
  `interface AnalysisListItem`

- **EntityRow** (interface) — Compact entity row of \`anatomy.entities\`.
  `interface EntityRow`

- **SummaryView** (interface) — Compact summary of \`anatomy.summary\`.
  `interface SummaryView`

- **CompareView** (interface) — \`anatomy.compare\` result (the parts the view shows).
  `interface CompareView`

- **MatrixView** (interface) — \`anatomy.matrix\` result (the parts the table shows).
  `interface MatrixView`

- **EntityTree** (function) — Entity tree grouped by kind, each entity with its confidence badge.
  `function EntityTree({ entities, selectedId, onSelect }: { entities: readonly EntityRow[]; selectedId?: string | null; onSelect?: (id: string) => void })`

- **SourceViewer** (function) — Source lines with line numbers; lines \`hit\[0\]..hit\[1\]\` are highlighted. Text nodes only.
  `function SourceViewer({ slice, hit }: { slice: SourceSlice; hit?: [number, number] })`

- **DisassemblyViewer** (function) — Disassembly listing with clickable cross-references.
  `function DisassemblyViewer({ listing, onGoto }: { listing: Listing; onGoto?: (address: number) => void })`

- **EvidenceList** (function) — Evidence list; each item can be opened in the source / disassembly viewer.
  `function EvidenceList({ evidence, onOpen }: { evidence: readonly EvidenceRef[]; onOpen?: (e: EvidenceRef) => void })`

- **EntityDetail** (function) — Full entity: summary, parameters, open question, evidence, and the copy action for instruments and screens.
  `function EntityDetail({ entity, onOpen, onCopy }: { entity: Entity; onOpen?: (e: EvidenceRef) => void; onCopy?: (e: Entity) => void })`

- **WidgetSchematic** (function) — Schematic of studied UI elements: outlines and text at their constant positions (SVG; not a rendering of the firmware).
  `function WidgetSchematic({ items, width = 240, height = 240 }: { items: WidgetScreen['items']; width?: number; height?: number })`

- **WidgetTable** (function) — Element table of one studied screen.
  `function WidgetTable({ items }: { items: WidgetScreen['items'] })`

- **CompareSummary** (function) — Version / firmware comparison summary.
  `function CompareSummary({ result }: { result: CompareView })`

- **MatrixTable** (function) — The per-release capability matrix as a table.
  `function MatrixTable({ matrix, onOpen }: { matrix: MatrixView; onOpen?: (key: string) => void })`

- **CapabilityStrip** (function) — Capability findings of one analysis (the five capabilities are separate).
  `function CapabilityStrip({ summary }: { summary: SummaryView })`

- **AnatomyPanelProps** (interface) — Props of {@link AnatomyPanel}: all optional (the docked panel passes none).
  `interface AnatomyPanelProps`

- **AnatomyPanel** (function) — The Anatomy explorer (panel id \`anatomy.explorer\`): firmware / version picker, entity tree with confidence badges, source viewer with line highlight, disassembly with cross-references, asset preview, evidence, search, widget study with "Copy to project", Compare and the capability matrix.
  `function AnatomyPanel({ firmwareId, initialView = 'structure', fixedKey }: AnatomyPanelProps)`

- **AnatomyStructureTab** (function) — Workbench tab "Anatomy": the explorer for one firmware.
  `function AnatomyStructureTab({ firmwareId }: { firmwareId: string })`

- **AnatomyCompareTab** (function) — Workbench tab "Compare": versions of one firmware (or another firmware) side by side.
  `function AnatomyCompareTab({ firmwareId }: { firmwareId: string })`

- **registerAnatomyUi** (function) — Register the Anatomy panel (anatomy workspace, centre), the Workbench tabs and the stylesheet. Idempotent.
  `function registerAnatomyUi(): void`

- **anatomyUiRegistered** (const) — True once {@link registerAnatomyUi} ran (for the shell's diagnostics).
  `const anatomyUiRegistered`

### packages/anatomy/src/uistudy.ts

- **UI\_STUDY\_VERSION** (const) — Version of the widget study's output; part of the analysis content hash, so a change re-runs analyses.
  `const UI_STUDY_VERSION`

- **UiElementKind** (type) — What a primitive draws. \`band\` / \`place\` are the off-screen strip calls (begin a strip, blit it to the LCD).
  `type UiElementKind`

- **UiPrimitiveKind** (type) — What a learned drawing primitive does, including the strip calls \`band\` (begin) and \`place\` (blit).
  `type UiPrimitiveKind`

- **ParamRole** (type) — Role of one primitive parameter, read from its name and type.
  `type ParamRole`

- **UiPrimitive** (interface) — A drawing primitive learned from the tree: name, kind, parameter roles, where it is defined.
  `interface UiPrimitive`

- **UiGeometry** (interface) — Position and size of an element as written in constant arguments.
  `interface UiGeometry`

- **UiBound** (interface) — An argument that is computed: the state the element is bound to.
  `interface UiBound`

- **UiElement** (interface) — One UI element: a call of a drawing primitive (source) or a name-table entry (binary), with everything needed to copy it.
  `interface UiElement`

- **UiScreen** (interface) — A drawing routine (source) or name table (binary) and the elements it draws.
  `interface UiScreen`

- **UiStudy** (interface) — The widget study of one analysis (persisted as ui.json).
  `interface UiStudy`

- **learnPrimitives** (function) — Learn the drawing primitives of a source tree from its own definitions and declarations.
  `function learnPrimitives(ctx: SourceContext): UiPrimitive[]`

- **rgb565ToHex** (function) — RGB565 → \`\#RRGGBB\` (the panel's native format; 24-bit literals above 0xFFFF are taken as RGB888).
  `function rgb565ToHex(v: number): string`

- **StudyInput** (interface) — Input of {@link studySourceUi}.
  `interface StudyInput`

- **studySourceUi** (function) — Widget study of a source tree: learn the primitives, then extract every element drawn by every drawing routine.
  `function studySourceUi(input: StudyInput): UiStudy`

- **studyBinaryUi** (function) — Binary-only firmware: menu / page name tables become text elements (no geometry: the layout is in code).
  `function studyBinaryUi(code: CodeAnalysis | null, world: ApiWorld, entities: readonly Entity[]): UiStudy`

- **CanvasItemPlan** (interface) — One planned canvas widget for an element (built into a real widget by @fm1box/canvas in the main process).
  `interface CanvasItemPlan`

- **toCanvasPlan** (function) — Map elements to canvas widget specs: positions from the study (stacked when unknown), colours as \`\#RRGGBB\`, text literal or a state binding for computed text. Elements without an editable equivalent are reported.
  `function toCanvasPlan(elements: readonly UiElement[], screen: { width: number; height: number } = { width: 240, height: 240 }):`

## @fm1box/blender

### packages/blender/src/index.ts

- **PACKAGE** (const) — Package name (used in logs and the feature registry).
  `const PACKAGE`

- **IR\_FORMAT** (const) — Value of the \`format\` field that identifies an fBox Scene IR document.
  `const IR_FORMAT`

- **IR\_VERSION** (const) — Bump on any incompatible change; additive optional fields do not bump it.
  `const IR_VERSION`

- **IR\_MIN\_VERSION** (const) — Oldest IR this build still reads.
  `const IR_MIN_VERSION`

- **BLENDER\_SETTINGS\_KEY** (const) — Where the opaque Blender blocks are kept inside the project document.
  `const BLENDER_SETTINGS_KEY`

- **EXCHANGE** (const) — File names inside \`\<project\>/blender/exchange/\`.
  `const EXCHANGE`

- **WIDGET\_TYPES** (const) — Every widget type the project model knows; any other IR type imports as \`custom\`.
  `const WIDGET_TYPES: readonly WidgetType[]`

- **KNOWN\_LOSSY** (const) — What a trip through Blender does NOT preserve bit for bit. Everything else (types, rectangles, props, bindings, focus order, layer order, groups, motion tracks) is expected to come back identical.
  `const KNOWN_LOSSY: readonly string[]`

- **IrTargetFormat** (const) — Intended on-device encoding of an image asset. \`source\` = not converted (fonts, samples, data).
  `const IrTargetFormat`

- **IrRect** (const) — Pixel rectangle; y grows downwards. Top-level widgets: screen space; group children: relative to the group.
  `const IrRect`

- **IrWidget** (interface) — A widget in the IR: a semantic, editable element (never a picture of one).
  `interface IrWidget`

- **IrScreen** (const) — A screen (menu, dialog, mode, overlay): widgets back to front plus the hardware focus order.
  `const IrScreen`

- **IrComponent** (const) — A reusable widget tree; v1 carries components through Blender verbatim.
  `const IrComponent`

- **IrAsset** (const) — An asset record. \`role: "rendered"\` marks PNGs the add-on rendered from a marked 3D object.
  `const IrAsset`

- **IrMotion** (const) — A motion in project-model vocabulary: keyframe \`t\` in milliseconds, opacity 0..255.
  `const IrMotion`

- **IrDiagnostic** (const) — A warning produced by an exporter or by validation; diagnostics never block an import.
  `const IrDiagnostic`

- **SceneIr** (const) — The whole Scene IR document (format \`fm1box-scene-ir\`, integer \`irVersion\`). See IR.md.
  `const SceneIr`

- **IrError** (class) — Error with a machine-readable code; tool handlers turn it into a tool failure with the same code.
  `class IrError extends Error`

- **parseIr** (function) — Validate untrusted IR. Rejects other formats and versions outside IR\_MIN\_VERSION..IR\_VERSION before anything else.
  `function parseIr(raw: unknown): SceneIr`

- **localPathToFileName** (function) — The path rule for provenance (same as the add-on's): a path that names a place on the author's machine — drive letter, UNC share, leading \`/\` or \`~\` — is reduced to its file name, so user and directory names never enter a project or archive. Relative paths (e.g. a path inside an upstream repository) are kept as they are.
  `function localPathToFileName(path: string): string`

- **scrubProvenance** (function) — \`provenance\` with any local absolute \`path\` reduced to a file name (see localPathToFileName).
  `function scrubProvenance<T extends { path?: string } | undefined>(provenance: T): T`

- **safeRelativePath** (function) — Every path in an IR is untrusted: relative, forward slashes, no traversal, drive letters or device names.
  `function safeRelativePath(path: string): string`

- **safeAssetPath** (function) — Stricter rule for anything an import CREATES or MOVES: the file must live under \`assets/\`. (Assets a project already has may sit elsewhere in the project; the IR may mention them but can never re-point them outside \`assets/\`.)
  `function safeAssetPath(path: string): string`

- **deepEqual** (function) — Deep equality that ignores key order, treats \`undefined\` like a missing key and compares numbers within \`tol\`.
  `function deepEqual(a: unknown, b: unknown, tol = 0): boolean`

- **defaultTargetFormat** (function) — Device encoding an asset gets when nobody chose one: icons 1-bit, images/sprites in the display format, the rest unconverted.
  `function defaultTargetFormat(kind: IrAsset['kind'], colorFormat: string): IrTargetFormat`

- **estimateAssetBytes** (function) — Bytes an asset occupies on the device in its target format (null when it is not a converted image).
  `function estimateAssetBytes(asset: Pick<IrAsset, 'width' | 'height' | 'frames' | 'targetFormat' | 'bytes'>): number | null`

- **ProjectToIrOptions** (interface) — Options for \`projectToIr\`.
  `interface ProjectToIrOptions`

- **flattenIrWidgets** (function) — Flatten widgets depth-first (parents before children).
  `function flattenIrWidgets(widgets: readonly IrWidget[]): IrWidget[]`

- **focusOrderOf** (function) — Focus order of a screen: widgets with a focusIndex, ascending; ties keep layer order.
  `function focusOrderOf(widgets: readonly IrWidget[]): string[]`

- **projectToIr** (function) — Convert a project (or only \`screenIds\`) to Scene IR. When \`screenIds\` is given, only the components and assets those screens reference are included; motions are always included (tracks that target widgets outside the exported screens are carried through Blender untouched).
  `function projectToIr(project: Project, screenIds?: readonly string[], opts: ProjectToIrOptions = {}): SceneIr`

- **ImportOptions** (interface) — Options for \`planIrImport\` / \`irToProjectCommands\`.
  `interface ImportOptions`

- **ImportSummary** (interface) — What an import changes, by id (shown in the panel and returned by blender.importScene).
  `interface ImportSummary`

- **ImportPlan** (interface) — Commands of an import (valid in sequence), their summary and warnings.
  `interface ImportPlan`

- **irWidgetToWidget** (function) — IR widget -\> canonical project widget (defaults filled by the project schema).
  `function irWidgetToWidget(w: IrWidget, warnings?: IrDiagnostic[]): Widget`

- **planIrImport** (function) — Plan the edits that make \`project\` match \`ir\`. Widgets, screens, components, assets and motions are matched by id: existing ones are updated field by field, new ones are created, and nothing is ever flattened to an image. Applying the plan and planning again yields no commands (idempotent).
  `function planIrImport(ir: SceneIr, project: Project, opts: ImportOptions = {}): ImportPlan`

- **irToProjectCommands** (function) — The commands that make \`project\` match \`ir\` (see planIrImport for the summary and warnings).
  `function irToProjectCommands(ir: SceneIr, project: Project, opts: ImportOptions = {}): Command[]`

- **mergeCommands** (function) — Concatenate commands (already valid in sequence) into ONE undo step.
  `function mergeCommands(commands: readonly Command[], label: string): Command`

- **IrChange** (interface) — One structural difference found by \`diffIr\`.
  `interface IrChange`

- **IrDiff** (interface) — Result of \`diffIr\`.
  `interface IrDiff`

- **DiffOptions** (interface) — Options for \`diffIr\`.
  `interface DiffOptions`

- **diffIr** (function) — Structural, id-based comparison of two IR documents. Ignores generator, provenance, diagnostics and (by default) the opaque Blender blocks; layer order is compared as sibling order, not raw \`z\`.
  `function diffIr(a: SceneIr, b: SceneIr, opts: DiffOptions = {}): IrDiff`

- **ValidateOptions** (interface) — Options for \`validateIr\`.
  `interface ValidateOptions`

- **validateIr** (function) — Warnings an artist should see before the IR is imported: nothing here blocks the import.
  `function validateIr(ir: SceneIr, opts: ValidateOptions = {}): IrDiagnostic[]`

- **summarizeIr** (function) — Counts for tool results (small models read these).
  `function summarizeIr(ir: SceneIr):`

- **serializeIr** (function) — Stable JSON text (2-space, trailing newline) — what both sides write to the exchange directory.
  `function serializeIr(ir: SceneIr): string`

### packages/blender/src/node.ts

- **RunResult** (interface) — Outcome of one external process run (never thrown: inspect \`code\`, \`timedOut\` and \`error\`).
  `interface RunResult`

- **Runner** (type) — Runs a program with an explicit argument array (no shell) and a timeout. Injectable for tests.
  `type Runner`

- **DetachedSpawner** (type) — Starts a GUI program that outlives the tool call. Injectable for tests.
  `type DetachedSpawner`

- **runProcess** (const) — Run a program and capture its output. Never rejects.
  `const runProcess: Runner`

- **spawnDetached** (const) — Start a GUI program that outlives the tool call (Blender's window).
  `const spawnDetached: DetachedSpawner`

- **SUPPORTED\_BLENDER** (const) — Blender versions the add-on targets: 3.6 up to the last 5.x. 5.x (slotted/layered actions, new console messages) is covered since the live suite passed on 5.3.1; 3.6/4.0 remain covered by the same suite.
  `const SUPPORTED_BLENDER`

- **AddonState** (interface) — State of the fBox add-on inside one Blender install.
  `interface AddonState`

- **BlenderInstall** (interface) — A Blender executable found on this machine.
  `interface BlenderInstall`

- **DetectResult** (interface) — Result of blender.detect.
  `interface DetectResult`

- **SyncInfo** (interface) — The last export/import between fBox and Blender (also sent in the \`service:status\` event).
  `interface SyncInfo`

- **BlenderServiceOptions** (interface) — Options for \`createBlenderService\`; everything that touches the machine can be injected for tests.
  `interface BlenderServiceOptions`

- **blendFileVersion** (function) — Blender version that wrote a .blend file, from its header: legacy "BLENDER-v405" (3 digits) or the large-file header "BLENDER17-01v0503" (4 digits).
  `function blendFileVersion(header: string): string | null`

- **BlenderService** (class) — Main-process Blender integration: discovery, add-on install, exchange folder, headless runs, live reload.
  `class BlenderService`

- **createBlenderService** (function) — Create the Blender service for a host (one per app; call \`dispose()\` on quit to stop the live-link watcher).
  `function createBlenderService(host: HostServices, opts: BlenderServiceOptions = {}): BlenderService`

- **registerBlenderTools** (function) — Register the \`blender.\*\` tools (family "blender") on a tool registry.
  `function registerBlenderTools(registry: ToolRegistry, service: BlenderService): void`

- **IrChange** (const) — _undocumented_
  `IrChange`

- **IrDiff** (const) — _undocumented_
  `IrDiff`

### packages/blender/src/ui.tsx

- **blenderCss** (const) — Stylesheet of the Blender panel (inject once via the renderer's feature registry).
  `const blenderCss`

- **UiInstall** (interface) — A Blender install as the panel shows it (subset of blender.detect's \`BlenderInstall\`).
  `interface UiInstall`

- **UiDetect** (interface) — blender.detect result as the panel uses it.
  `interface UiDetect`

- **UiSync** (interface) — Last sync between fBox and Blender (from blender.status or the \`service:status\` event).
  `interface UiSync`

- **UiStatus** (interface) — blender.status result as the panel uses it.
  `interface UiStatus`

- **UiImport** (interface) — blender.importScene result as the panel uses it.
  `interface UiImport`

- **UiRoundTrip** (interface) — blender.roundTrip result as the panel uses it.
  `interface UiRoundTrip`

- **BlenderUiState** (interface) — State of the Blender panel.
  `interface BlenderUiState`

- **useBlenderUi** (const) — Zustand store of the Blender panel.
  `const useBlenderUi`

- **resetBlenderUi** (function) — Reset the panel state (tests, project switch).
  `function resetBlenderUi(): void`

- **BlenderActions** (interface) — Everything the panel can do; each action is one \`blender.\*\` tool call.
  `interface BlenderActions`

- **blenderActions** (const) — Default actions: call the tools over the bridge and store the results in \`useBlenderUi\`.
  `const blenderActions: BlenderActions`

- **BlenderPanelView** (function) — Pure view of the Blender panel (state + actions in, markup out).
  `function BlenderPanelView({ state, actions, projectOpen }: { state: BlenderUiState; actions: BlenderActions; projectOpen: boolean })`

- **BlenderPanel** (function) — Dock panel \`blender.link\` (motion + screens workspaces).
  `function BlenderPanel()`

- **registerBlenderUi** (function) — Register the \`blender.link\` dock panel (bottom dock, motion and screens workspaces).
  `function registerBlenderUi(): void`

## @fm1box/bridge

### packages/bridge/src/backup.ts

- **BACKUP\_SCHEMA** (const) — _undocumented_
  `const BACKUP_SCHEMA`

- **FULL\_DUMP\_BYTES** (const) — _undocumented_
  `const FULL_DUMP_BYTES`

- **BackupRecord** (interface) — _undocumented_
  `interface BackupRecord`

- **PRESERVES** (const) — _undocumented_
  `const PRESERVES: Record<BackupRecord['kind'], { preserves: string[]; doesNotPreserve: string[] }>`

- **BackupPayloadCheck** (type) — _undocumented_
  `type BackupPayloadCheck`

- **inspectBackupPayload** (function) — Decide what a file is and whether it is usable as a backup. Strict: a package must pass every CRC.
  `function inspectBackupPayload(bytes: Uint8Array): BackupPayloadCheck`

- **verifyBackup** (function) — Re-verify a stored backup: the bytes must still hash to the recorded value and still parse.
  `function verifyBackup(record: BackupRecord, bytes: Uint8Array | null): BackupFacts`

### packages/bridge/src/engine.ts

- **FailureKind** (type) — _undocumented_
  `type FailureKind`

- **EnginePhase** (type) — _undocumented_
  `type EnginePhase`

- **LikelyDeviceState** (type) — What the device most likely looks like after the engine stopped. Derived from how far the protocol got.
  `type LikelyDeviceState`

- **UpdateTiming** (interface) — _undocumented_
  `interface UpdateTiming`

- **DEFAULT\_TIMING** (const) — _undocumented_
  `const DEFAULT_TIMING: UpdateTiming`

- **EnginePort** (interface) — _undocumented_
  `interface EnginePort`

- **UpdateEngineOptions** (interface) — _undocumented_
  `interface UpdateEngineOptions`

- **StageStats** (interface) — _undocumented_
  `interface StageStats`

- **UpdateProgress** (interface) — _undocumented_
  `interface UpdateProgress`

- **EngineLogEntry** (interface) — _undocumented_
  `interface EngineLogEntry`

- **UpdateFailure** (interface) — _undocumented_
  `interface UpdateFailure`

- **UpdateResult** (interface) — _undocumented_
  `interface UpdateResult`

- **EngineEffect** (type) — _undocumented_
  `type EngineEffect`

- **UpdateEngine** (class) — _undocumented_
  `class UpdateEngine`

### packages/bridge/src/extract.ts

- **ReadbackPath** (interface) — _undocumented_
  `interface ReadbackPath`

- **READBACK\_PATHS** (const) — _undocumented_
  `const READBACK_PATHS: readonly ReadbackPath[]`

- **RomIdentity** (interface) — _undocumented_
  `interface RomIdentity`

- **RomTransport** (interface) — _undocumented_
  `interface RomTransport`

- **ROM\_EXPECTED** (const) — _undocumented_
  `const ROM_EXPECTED`

- **ExtractError** (class) — _undocumented_
  `class ExtractError extends Error`

- **ImageRegionSummary** (interface) — _undocumented_
  `interface ImageRegionSummary`

- **ImageAnalysis** (interface) — _undocumented_
  `interface ImageAnalysis`

- **ExtractedImage** (interface) — _undocumented_
  `interface ExtractedImage`

- **analyzeImage** (function) — Structure and hashes of a raw flash image (a dump or a package's flash.bin). Never throws.
  `function analyzeImage(image: Uint8Array, bootHeadEnd = 0x4000): ImageAnalysis`

- **extractViaRom** (function) — Read the whole flash through a mask-ROM transport, the way the reference tool does: check the INQUIRY strings and the flash id, read everything twice, refuse on any difference \[fm1\_unbrick.py:1251-1262\]. Read-only.
  `async function extractViaRom(transport: RomTransport | null | undefined, opts: { flashBytes?: number; allowUnknownFlashPart?: boolean; onProgress?: (fraction: number, message: string) => void } = {}): Promise<ExtractedImage>`

- **KNOWN\_RELEASE\_HASHES** (const) — Region hashes published by the reference recovery tool \[fm1\_unbrick.py:116-131\].
  `const KNOWN_RELEASE_HASHES: ReadonlyArray<{ name: string; identity: string; what: 'boot-head' | 'firmware-0x4000-0x92FFF' | 'firmware-0x4000-0xA8FFF' | 'package'; sha256: string }>`

- **ReleaseCandidate** (interface) — _undocumented_
  `interface ReleaseCandidate`

- **ReleaseMatch** (interface) — _undocumented_
  `interface ReleaseMatch`

- **examineImage** (function) — Compare an image with known releases: published region hashes first, then sector-by-sector against candidates.
  `function examineImage(image: Uint8Array, candidates: readonly ReleaseCandidate[] = [], bootHeadEnd = 0x4000):`

- **releaseCandidate** (function) — Candidate from parsed package facts + its raw flash image.
  `function releaseCandidate(name: string, pkg: Pick<PackageFacts, 'identity' | 'sha256'>, flashRaw: Uint8Array): ReleaseCandidate`

### packages/bridge/src/gates.ts

- **CheckStatus** (type) — _undocumented_
  `type CheckStatus`

- **Check** (interface) — _undocumented_
  `interface Check`

- **FlashMode** (type) — _undocumented_
  `type FlashMode`

- **BackupFacts** (interface) — _undocumented_
  `interface BackupFacts`

- **StabilityFacts** (interface) — _undocumented_
  `interface StabilityFacts`

- **PreflightContext** (interface) — _undocumented_
  `interface PreflightContext`

- **preflightChecks** (function) — The gate table. Order is the order shown to the operator. Every check is blocking unless noted.
  `function preflightChecks(ctx: PreflightContext): Check[]`

- **RefusalCode** (type) — _undocumented_
  `type RefusalCode`

- **PreflightVerdict** (interface) — _undocumented_
  `interface PreflightVerdict`

- **preflightVerdict** (function) — Flashing is allowed only when every blocking check passed. The refusal names the most specific cause.
  `function preflightVerdict(checks: Check[]): PreflightVerdict`

- **engineEntry** (function) — Which engine entry a device/package pair needs; only meaningful when the target gate passed.
  `function engineEntry(device: DeviceIdentity, pkg: PackageFacts): 'legacy' | 'tagged' | 'loader'`

- **PRODUCT\_FM1** (const) — _undocumented_
  `PRODUCT_FM1`

### packages/bridge/src/identity.ts

- **FirmwareFamily** (type) — _undocumented_
  `type FirmwareFamily`

- **LoaderState** (type) — _undocumented_
  `type LoaderState`

- **IdentityConfidence** (type) — _undocumented_
  `type IdentityConfidence`

- **DeviceIdentity** (interface) — _undocumented_
  `interface DeviceIdentity`

- **PRODUCT\_FM1** (const) — _undocumented_
  `const PRODUCT_FM1`

- **PORT\_NAME\_APP** (const) — Port-name filters of the official updater \[WU:227-228\].
  `const PORT_NAME_APP`

- **PORT\_NAME\_LOADER** (const) — _undocumented_
  `const PORT_NAME_LOADER`

- **portNameMatches** (function) — _undocumented_
  `function portNameMatches(name: string | null | undefined, mode: 'app' | 'loader' | 'any' = 'any'): boolean`

- **MidiPortInfo** (interface) — _undocumented_
  `interface MidiPortInfo`

- **PortPair** (interface) — _undocumented_
  `interface PortPair`

- **pairPorts** (function) — Pair inputs with outputs the way the official updater does \[WU:229-238\]: same name (and manufacturer when that disambiguates); a lone input/output pair is accepted when names differ. Ambiguous inputs are dropped.
  `function pairPorts(inputs: readonly MidiPortInfo[], outputs: readonly MidiPortInfo[], opts: { mode?: 'app' | 'loader' | 'any'; all?: boolean } = {}): PortPair[]`

- **IdentityTextInfo** (interface) — _undocumented_
  `interface IdentityTextInfo`

- **classifyIdentityText** (function) — Split "ota-\<product\>\_\<version\>" and classify the firmware family. Pure string logic; never throws.
  `function classifyIdentityText(text: string): IdentityTextInfo`

- **KNOWN\_FLASH\_PARTS** (const) — Flash parts observed on FM-1 units \[Quixotic7\_\_MvaveFM1Unbricker/fm1\_unbrick.py:96-98\].
  `const KNOWN_FLASH_PARTS: Readonly<Record<number, string>> = { 0x856014: 'Puya P25Q80 (1 MiB) — units up to 2026', 0xb36014: 'UC25HQ80 (1 MiB) — units since about autumn 2026', }; export const formatJedec = (id: number): string => '0x${id.to`

- **formatJedec** (const) — _undocumented_
  `const formatJedec`

- **ROM\_MODE\_USB** (const) — Mask-ROM download mode USB id; a mass-storage device with no MIDI port \[fm1\_unbrick.py:110-112\].
  `const ROM_MODE_USB`

- **IdentityObservation** (interface) — _undocumented_
  `interface IdentityObservation`

- **readDeviceIdentity** (function) — Build a DeviceIdentity from what was observed. No observation -\> everything unknown, confidence none.
  `function readDeviceIdentity(obs: IdentityObservation): DeviceIdentity`

- **deviceKey** (function) — Stable, filesystem-safe key for a device identity. NOT a per-unit serial: none is readable over MIDI.
  `function deviceKey(id: Pick<DeviceIdentity, 'product' | 'firmwareFamily' | 'identityText'>): string`

- **expectedLoaderIdentity** (function) — The identity an update loader launched from \`pkg\` will answer with \[WU:148-149\]: the M-VAVE vendor loader always says ota-FM-1\_015; FM1 Open's own loader says ota-FM1C\_\<build id prefix\>. Returns null when it cannot be predicted (any \`ota-…\` answer must then be judged by the caller).
  `function expectedLoaderIdentity(pkg: { loaderKind: 'vendor' | 'felucca-family' | 'unknown'; identity: string; buildId?: string | null; loaderIdentityHint?: string | null }): string | null`

### packages/bridge/src/index.ts

- **PACKAGE** (const) — _undocumented_
  `const PACKAGE`

### packages/bridge/src/node.ts

- **BridgeDeps** (interface) — _undocumented_
  `interface BridgeDeps`

- **BridgeService** (class) — _undocumented_
  `class BridgeService`

- **registerBridgeTools** (function) — Register the \`device.\*\` tools. Returns the service (the desktop shell may inject a ROM transport through \`deps\`).
  `function registerBridgeTools(registry: ToolRegistry, host: HostServices, deps: BridgeDeps = {}): BridgeService`

- **analyzeImage** (const) — _undocumented_
  `analyzeImage`

### packages/bridge/src/oneclick.ts

- **OneClickTool** (type) — The tools a one-click claim can approve.
  `type OneClickTool`

- **OneClickClaim** (interface) — What one Flash click approves.
  `interface OneClickClaim`

- **ONE\_CLICK\_TTL\_MS** (const) — A claim expires this long after the click (the approval request follows the click within milliseconds).
  `const ONE_CLICK_TTL_MS`

- **armOneClickApproval** (function) — Arm the approval for ONE flash call the operator just clicked. Returns the nonce to put in the tool input as \`approvalNonce\`. Call it in the click handler, immediately before invoking the tool.
  `function armOneClickApproval(c: Omit<OneClickClaim, 'nonce' | 'armedAt'>, now: number = Date.now()): string`

- **disarmOneClickApproval** (function) — Drop a claim that was not used (the call failed before asking, or the dialog closed).
  `function disarmOneClickApproval(nonce: string): void`

- **armedOneClickApprovals** (function) — Number of armed, unexpired claims (tests and diagnostics).
  `function armedOneClickApprovals(now: number = Date.now()): number`

- **ApprovalRequestLike** (interface) — The parts of an \`approval:request\` the match looks at.
  `interface ApprovalRequestLike`

- **claimOneClickApproval** (function) — If \`request\` is exactly the flash call a Flash click armed, consume that claim and return it (the caller then answers the request with "approved"); otherwise return null. A request carrying an armed nonce but anything else (other tool, package, hash, device or simulator) also consumes the claim, so it can never be used afterwards.
  `function claimOneClickApproval(request: ApprovalRequestLike, now: number = Date.now()): OneClickClaim | null`

### packages/bridge/src/package.ts

- **ProtectedRegion** (interface) — _undocumented_
  `interface ProtectedRegion`

- **BridgeHardwareFacts** (interface) — _undocumented_
  `interface BridgeHardwareFacts`

- **hardwareFacts** (function) — Read the gate-relevant facts from a HardwareProfile. Unknown values stay null — a null flash size makes the layout gate \`unknown\`, which blocks flashing.
  `function hardwareFacts(profile: HardwareProfile): BridgeHardwareFacts`

- **VENDOR\_LOADER\_SHA256** (const) — SHA-256 of M-VAVE's update loader, byte-identical in every official package \[WebUpdate.js:148\].
  `const VENDOR_LOADER_SHA256`

- **FELUCCA\_LOADER\_MARK** (const) — Felucca-family loaders carry this mark among their first literals \[felucca-bsp/chip/ota.c:404\] \[fm1\_install.py:35\].
  `const FELUCCA_LOADER_MARK`

- **SIM\_VENDOR\_LIKE\_MARK** (const) — Mark of the synthetic stand-in for M-VAVE's loader (synthetic.ts). A synthetic package (identity with "SIM", never flashable to hardware) carrying it plays the role of M-VAVE's loader on the simulated device.
  `const SIM_VENDOR_LIKE_MARK`

- **STOCK\_V15\_SHA256** (const) — Stock V15 package, hash-pinned by the official SDK \[WebUpdate.js:140\] \[m-vave\_\_fm1\_open/sdk/Build.ps1:438\].
  `const STOCK_V15_SHA256`

- **LoaderKind** (type) — _undocumented_
  `type LoaderKind`

- **WriteSpan** (interface) — _undocumented_
  `interface WriteSpan`

- **PackageRegion** (interface) — _undocumented_
  `interface PackageRegion`

- **PackageFacts** (interface) — _undocumented_
  `interface PackageFacts`

- **PackageFailure** (interface) — _undocumented_
  `interface PackageFailure`

- **PackageAnalysis** (type) — _undocumented_
  `type PackageAnalysis`

- **classifyLoader** (function) — _undocumented_
  `function classifyLoader(ota: Uint8Array):`

- **loaderIdentityFromBinary** (function) — The identity an update loader will answer with, when it is readable in the binary: exactly one distinct "ota-…" string.
  `function loaderIdentityFromBinary(ota: Uint8Array): string | null`

- **analyzePackage** (function) — Parse (strict: every CRC must hold) and describe a package. Never throws.
  `function analyzePackage(bytes: Uint8Array, bootHeadEnd = 0x4000): PackageAnalysis &`

- **packageFactsJson** (function) — Drop the parsed package so the facts are plain JSON.
  `function packageFactsJson(a: PackageAnalysis & { parsed?: FwscPackage }): PackageAnalysis`

- **describeOverwrite** (function) — Human summary of what a flash of this package overwrites and does not preserve.
  `function describeOverwrite(pkg: PackageFacts, hw: BridgeHardwareFacts):`

### packages/bridge/src/planner.ts

- **STOCK\_V16\_SHA256** (const) — SHA-256 of M-VAVE's stock V16 package as published by M-Flasher / fm1\_unbrick.py:125 (fm1-dev wiki Recovery.md:165-177).
  `const STOCK_V16_SHA256`

- **STOCK\_FLASH\_BIN** (const) — flash.bin sizes of the official packages: V15 ends at 0x93000, V16 at 0xA9000 \[skiff ota.c:51-55, wiki Recovery.md:180\].
  `const STOCK_FLASH_BIN`

- **FirmwareLine** (interface) — A firmware line: packages of one line update each other ("update current firmware").
  `interface FirmwareLine`

- **UpdaterKind** (type) — How the firmware that runs on the unit treats a package in step 1.
  `type UpdaterKind`

- **RiskClass** (type) — What a flash along a route can overwrite.
  `type RiskClass`

- **PlanStep** (interface) — One step of a plan, in order.
  `interface PlanStep`

- **PlanHop** (interface) — An intermediate firmware a route has to pass through, one flash (and one approval) per hop.
  `interface PlanHop`

- **FlashPlan** (interface) — The plan for one (device state, package) pair.
  `interface FlashPlan`

- **PlanOptions** (interface) — Options of \`planFlash\`.
  `interface PlanOptions`

- **firmwareLineOf** (function) — The firmware line of an identity. A Skiff identity (FM-1\_7XY) collides with Optimist's range \[wiki Update-Protocol-and-Installers.md:188, skiff BUILDING.md:46\]; it counts as Skiff only with a port named "Felucca" (Skiff keeps Felucca's USB name, skiff README.md:137) or a Felucca-family loader in the package.
  `function firmwareLineOf(identity: string | null, hints: { portName?: string | null; loaderKind?: LoaderKind } = {}): FirmwareLine`

- **updaterOf** (function) — The updater the running firmware uses, with the rule it applies.
  `function updaterOf(device: DeviceIdentity):`

- **downloadModeEntry** (function) — How a unit in a given firmware state is put into mask-ROM download mode by hand (for the recovery path).
  `function downloadModeEntry(u: UpdaterKind, line: FirmwareLine): string`

- **planFlash** (function) — Plan a flash of \`pkg\` onto the device as identified now. Pure; never throws. The plan is what the target gate, the Device panel and the evidence file show.
  `function planFlash(device: DeviceIdentity, pkg: PackageFacts, options: PlanOptions = {}): FlashPlan`

- **interpretStage1Stop** (function) — After a stopped flash: what a stage-1 stop most likely means on this route (Skiff's refusals are told apart by where its reads stop, skiff web/fm1ota.js:34-40). null when nothing specific is known.
  `function interpretStage1Stop(plan: FlashPlan, stage1Requests: number): string | null`

### packages/bridge/src/protocol.ts

- **SYSEX\_START** (const) — FM-1 firmware update protocol — wire format (pure TypeScript, no node:/DOM).
  `const SYSEX_START`

- **SYSEX\_END** (const) — _undocumented_
  `const SYSEX_END`

- **FRAME\_PREFIX** (const) — "Fixed device protocol: 00 59, 7-bit SysEx packing, USB MIDI only." \[WU:3\]
  `const FRAME_PREFIX`

- **PROTOCOL** (const) — _undocumented_
  `const PROTOCOL`

- **CMD** (const) — Commands with a documented meaning. Anything else decodes as \`unknown\`.
  `const CMD`

- **FORBIDDEN\_HOST\_COMMANDS** (const) — Documented commands this package refuses to build, with the reason. They exist so that a decoder can name them; there is intentionally no encoder.
  `const FORBIDDEN_HOST_COMMANDS: Readonly<Record<number, string>> = { 0x12: 'm-bootloader "who is answering" probe [WIKI Update-Protocol:234-237]; reply layout is in m-bootloader SPEC §11.6, which is not vendored — not implemented.', 0x21: 'S`

- **commandName** (function) — Name of a command byte; \`unknown(0xNN)\` for anything not documented.
  `function commandName(command: number): string`

- **ENTER\_UPDATE** (const) — Raw (unframed) messages. ENTER\_UPDATE "Upgrade command (host-\>device, same bytes for step 1 and step 2)" \[RE:38-39\] \[WU:427,432\] SOFT\_KEY\_ROM running stock/Felucca firmware enters the mask-ROM download mode \[WIKI MIDI-and-USB:128\] \[Quixotic7\_\_MvaveFM1Unbricker/fm1\_unbrick.py:2043\]. fBox never sends it automatically: it takes the device off MIDI and into a mode only an external tool can use.
  `const ENTER_UPDATE: Uint8Array`

- **SOFT\_KEY\_ROM** (const) — _undocumented_
  `const SOFT_KEY_ROM: Uint8Array`

- **SUCCESS\_PAYLOAD** (const) — ASCII "success\\0" — the host's answer to a stage-finished request \[WU:352\].
  `const SUCCESS_PAYLOAD: Uint8Array`

- **pack7** (function) — 8-to-7 bit packing, least significant bit first \[WU:154-158\] \[OTA:93-108\].
  `function pack7(bytes: ArrayLike<number>): Uint8Array`

- **unpack7** (function) — Inverse of pack7. Returns null when a byte has bit 7 set or the padding bits are not zero — the same strictness as the official parser \[WU:166-172\].
  `function unpack7(bytes: ArrayLike<number>): Uint8Array | null`

- **frameChecksum** (function) — 8-bit inverted sum over the payload \[WU:161-162\] \[OTA:142-146\]. The command byte is NOT covered.
  `function frameChecksum(payload: ArrayLike<number>): number`

- **ProtocolError** (class) — _undocumented_
  `class ProtocolError extends Error`

- **encodeFrame** (function) — \`F0 pack7(00 59 cmd len24 payload ~sum) F7\` \[WU:159-163\] \[RE:52-60\]. The 24-bit length is the exact payload length: "The device requires body\_length + 7 == decoded\_packet\_length" \[RE:62-63\]; a 481-byte block therefore declares 489, not 488 \[RE:65-69\].
  `function encodeFrame(command: number, payload: ArrayLike<number> = []): Uint8Array`

- **FrameRejection** (type) — _undocumented_
  `type FrameRejection`

- **Frame** (interface) — _undocumented_
  `interface Frame`

- **FrameDecode** (type) — _undocumented_
  `type FrameDecode`

- **decodeFrameDetailed** (function) — Decode one complete SysEx message. Mirrors the official parser \[WU:164-175\], but says why a frame was rejected.
  `function decodeFrameDetailed(bytes: ArrayLike<number> | null | undefined, opts: { maxWire?: number } = {}): FrameDecode`

- **decodeFrame** (function) — _undocumented_
  `function decodeFrame(bytes: ArrayLike<number> | null | undefined, opts?: { maxWire?: number }): Frame | null`

- **le** (function) — _undocumented_
  `function le(bytes: ArrayLike<number>, at: number, n: number): number`

- **bytesToHex** (function) — _undocumented_
  `function bytesToHex(bytes: ArrayLike<number>): string`

- **hexToBytes** (function) — _undocumented_
  `function hexToBytes(hex: string): Uint8Array`

- **encodeIdentityQuery** (function) — Identity query. The plain query is \`F0 00 32 45 00 00 00 40 7F F7\` on the wire \[RE:33\] \[WIKI MIDI-and-USB:130\]. \`full\`: one-byte body 01 — felucca-bsp firmwares answer their whole identity only to this form; stock firmware and update loaders do not answer it \[OTA:5-14\] \[WIKI Update-Protocol:204-211\].
  `function encodeIdentityQuery(full = false): Uint8Array`

- **IdentityReply** (interface) — _undocumented_
  `interface IdentityReply`

- **decodeIdentityReply** (function) — Decode a 0x11 reply payload: exactly 27 bytes, printable ASCII then zeros \[WU:255\].
  `function decodeIdentityReply(payload: ArrayLike<number>): IdentityReply | null`

- **encodeIdentityReply** (function) — Device side (simulator): build a 27-byte identity payload.
  `function encodeIdentityReply(text: string, flashJedecId: number | null = null): Uint8Array`

- **encodeCapabilityQuery** (function) — _undocumented_
  `function encodeCapabilityQuery(): Uint8Array`

- **Capability** (interface) — _undocumented_
  `interface Capability`

- **decodeCapability** (function) — 47 bytes: "FMC1", version 1, family, state, loader flag, block size, flash size, build hash, error \[WU:219-223\].
  `function decodeCapability(payload: ArrayLike<number>): Capability | null`

- **encodeCapabilityReply** (function) — Device side (simulator).
  `function encodeCapabilityReply(c: { family: number; state: number; build: string; error?: number; loaderKnown?: boolean; blockSize?: number; flashSize?: number }): Uint8Array`

- **encodeArm** (function) — Arm an FM1 Open device for one specific package: \`\[1, family, imageLength LE32, 32-byte build id\]\` \[WU:423-424\].
  `function encodeArm(a: { family: number; imageLength: number; buildId: string }): Uint8Array`

- **decodeArmAck** (function) — Arm acknowledgement: one byte, 0 = accepted; anything else = "device refuses this package" \[WU:425\].
  `function decodeArmAck(payload: ArrayLike<number>):`

- **BlockRequest** (interface) — _undocumented_
  `interface BlockRequest`

- **decodeBlockRequest** (function) — 8 bytes: \`\[tag, address LE32, length LE24\]\` \[WU:347-348\] \[RE:56-58\].
  `function decodeBlockRequest(payload: ArrayLike<number>): BlockRequest | null`

- **encodeBlockRequest** (function) — Device side (simulator).
  `function encodeBlockRequest(address: number, length: number, tag = 0): Uint8Array`

- **encodeBlockResponse** (function) — Host answer: the 8 request bytes echoed, then exactly \`length\` data bytes \[WU:367\] \[OTA:254-259\]. The device drops an answer whose declared length is wrong and the install stalls \[WIKI Update-Protocol:34-39\].
  `function encodeBlockResponse(req: Pick<BlockRequest, 'tag' | 'address' | 'length'>, data: ArrayLike<number>): Uint8Array`

- **encodeStageAck** (function) — Host answer to a stage-finished request: the request echoed + "success\\0" \[WU:352\].
  `function encodeStageAck(req: Pick<BlockRequest, 'tag' | 'address' | 'length'>): Uint8Array`

- **decodeBlockResponse** (function) — Device side (simulator): decode a host answer.
  `function decodeBlockResponse(payload: ArrayLike<number>):`

- **MessageDescription** (interface) — _undocumented_
  `interface MessageDescription`

- **describeMessage** (function) — One-line, JSON-safe description of any MIDI message for evidence logs. Never throws.
  `function describeMessage(bytes: ArrayLike<number>): MessageDescription`

### packages/bridge/src/recovery.ts

- **ObservedState** (type) — _undocumented_
  `type ObservedState`

- **RecoveryStep** (interface) — _undocumented_
  `interface RecoveryStep`

- **VALIDATION\_STATEMENT** (const) — _undocumented_
  `const VALIDATION_STATEMENT`

- **ObservationInput** (interface) — _undocumented_
  `interface ObservationInput`

- **observeState** (function) — _undocumented_
  `function observeState(o: ObservationInput): ObservedState`

- **RECOVERY\_TREE** (const) — _undocumented_
  `const RECOVERY_TREE: Readonly<Record<ObservedState, RecoveryStep>> = { 'app-running': { state: 'app-running', title: 'The firmware runs and answers', meaning: 'The device answers the identity query with a firmware identity. Nothing needs re`

- **recoveryGuide** (function) — _undocumented_
  `function recoveryGuide(state: ObservedState): RecoveryStep &`

- **recoveryAfterFailure** (function) — The recovery step a failed update leads to, from what the engine knows.
  `function recoveryAfterFailure(failure: UpdateFailure):`

- **ROM\_RECOVERY\_FEASIBILITY** (const) — Honest feasibility statement for mask-ROM recovery inside the app.
  `const ROM_RECOVERY_FEASIBILITY`

### packages/bridge/src/renderer.ts

- **RendererDeps** (interface) — _undocumented_
  `interface RendererDeps`

- **RendererHandlers** (type) — _undocumented_
  `type RendererHandlers`

- **createBridgeRendererServices** (function) — _undocumented_
  `function createBridgeRendererServices(deps: RendererDeps): RendererHandlers`

### packages/bridge/src/romhelper/client.ts

- **LineChannel** (interface) — A bidirectional line transport. \`send\` gets one line without the terminating LF.
  `interface LineChannel`

- **TimersLike** (interface) — Injectable timers (tests use a virtual clock).
  `interface TimersLike`

- **AbortLike** (interface) — The part of AbortSignal the client uses.
  `interface AbortLike`

- **RequestOptions** (interface) — Per-request options.
  `interface RequestOptions`

- **HelperClientOptions** (interface) — Client construction options.
  `interface HelperClientOptions`

- **HelperConnection** (interface) — A started, verified helper (from \`HelperSupervisor.start()\` / \`startElevated()\`).
  `interface HelperConnection`

- **HelperClient** (class) — Correlates requests with replies on one helper channel. One instance per helper process.
  `class HelperClient`

### packages/bridge/src/romhelper/consent.ts

- **RomConsent** (interface) — One armed consent.
  `interface RomConsent`

- **CONSENT\_TTL** (const) — Ticket lifetime bounds in ms (§4.6).
  `const CONSENT_TTL`

- **ROM\_CONSENT\_TEXT** (const) — The fixed consent texts (§4.6). Shown verbatim in the dialog, each with its own unchecked box.
  `const ROM_CONSENT_TEXT`

- **ConsentLedger** (class) — Holds at most one ticket. Issuing replaces the previous one; consuming makes it unusable.
  `class ConsentLedger`

### packages/bridge/src/romhelper/dumpmap.ts

- **DumpRegion** (interface) — One region of a dump and where its description comes from.
  `interface DumpRegion`

- **THIRD\_PARTY\_STOCK\_LAYOUT** (const) — Factory-fresh stock dump as the unbricker describes it (§5 table). A description, not a guarantee.
  `const THIRD_PARTY_STOCK_LAYOUT: readonly DumpRegion[]`

- **classifyDump** (function) — Regions of a dump with their hashes. Protected regions come from the hardware profile first; the third-party table fills the ranges the profile does not cover. The firmware end follows the decoded app area when the layout was recognised.
  `function classifyDump(image: Uint8Array, hw: BridgeHardwareFacts, analysis: ImageAnalysis): Array<DumpRegion & { sha256: string; erased: number }>`

- **SectorDiff** (interface) — Sector-by-sector comparison over the common length.
  `interface SectorDiff`

- **sectorDiffMap** (function) — Compare a dump with a package's flash image over their common length (a 0x100000 dump vs a 0xFF000 flashRaw compares 0xFF000).
  `function sectorDiffMap(image: Uint8Array, flashRaw: Uint8Array, sectorBytes = 4096): SectorDiff`

- **redactForReport** (function) — For reports: per-unit regions keep only name, range and hash.
  `function redactForReport<T extends { perUnit: boolean; sha256: string }>(regions: T[]): T[]`

### packages/bridge/src/romhelper/errors.ts

- **RomHelperErrorCode** (type) — Stable error codes of the TypeScript side; they leave tools unchanged as \`ToolFailure\` codes.
  `type RomHelperErrorCode`

- **ROM\_HELPER\_ERROR\_CODES** (const) — Every {@link RomHelperErrorCode}, for exhaustive tests.
  `const ROM_HELPER_ERROR_CODES: readonly RomHelperErrorCode[]`

- **RomHelperError** (class) — Error raised anywhere on the helper path. \`node.ts\` turns it into a \`ToolFailure\` with the same fields.
  `class RomHelperError extends Error`

- **EXTERNAL\_DUMP\_ROUTE** (const) — The route that works whenever the helper, the loader, a privilege or the OS is unavailable (§2 row 11).
  `const EXTERNAL_DUMP_ROUTE`

- **POWER\_CYCLE\_HINT** (const) — Appended to every error after a successful loader start (§3.10).
  `const POWER_CYCLE_HINT`

- **fromHelperError** (function) — Map a helper error object (untrusted) to a {@link RomHelperError}. Unknown codes become \`rom\_protocol\`.
  `function fromHelperError(e: { code: string; message: string; hint?: string; retryable?: boolean; details?: unknown }): RomHelperError`

- **GuidanceOs** (type) — The OS families guidance is written for.
  `type GuidanceOs`

- **guidanceFor** (function) — Operator guidance for an error on an OS. Ends with {@link EXTERNAL\_DUMP\_ROUTE} wherever the external route is the way on.
  `function guidanceFor(code: RomHelperErrorCode, os: GuidanceOs): string`

### packages/bridge/src/romhelper/loader-store.ts

- **LoaderRecord** (interface) — What is recorded about the installed loader (never its bytes).
  `interface LoaderRecord`

- **LoaderStore** (class) — The loader store in \`host.cacheDir('rom-loader')\`.
  `class LoaderStore`

### packages/bridge/src/romhelper/node.ts

- **RomHelperOptions** (interface) — Injection points (tests, and the desktop if it wants its own supervisor).
  `interface RomHelperOptions`

- **RomHelper** (interface) — What \`createRomHelper\` returns.
  `interface RomHelper`

- **createRomHelper** (function) — Build the helper wiring for one app instance. Never starts the helper by itself.
  `function createRomHelper(host: HostServices, options: RomHelperOptions = {}): RomHelper`

- **registerRomHelperTools** (function) — Register the \`device.rom.\*\` tools (origin 'bridge.romhelper') and return the helper for \`BridgeDeps.romTransport\`.
  `function registerRomHelperTools(registry: ToolRegistry, host: HostServices, options: RomHelperOptions = {}): RomHelper`

### packages/bridge/src/romhelper/protocol.ts

- **HELPER\_PROTO** (const) — Protocol version this client speaks (§3.4 \`proto\`).
  `const HELPER_PROTO`

- **HELPER\_NAME** (const) — The helper's name in its hello (§3.4).
  `const HELPER_NAME`

- **HELPER\_LIMITS** (const) — Size limits of the protocol and the device (§3.3, §3.5, §3.6).
  `const HELPER_LIMITS`

- **REFERENCE\_LOADER** (const) — The only RAM loader accepted: JieLi's wl82loader.bin as pinned by both reference tools (\`fm1\_rescue.py:48-50\`, \`fm1\_unbrick.py:141-145\`). The operator supplies the file; fBox never ships it.
  `const REFERENCE_LOADER`

- **HELPER\_OPCODES** (const) — The seven opcodes the helper can construct (§3.6). Anything else has no constructor.
  `const HELPER_OPCODES`

- **HELPER\_EXPECT** (const) — USB id and INQUIRY strings of the JieLi chip family in download mode (§2.1: the family, not the FM-1).
  `const HELPER_EXPECT`

- **HELPER\_FLASH\_IDS** (const) — Flash JEDEC ids known on FM-1 units and the FM-1 chip key (§3.4).
  `const HELPER_FLASH_IDS`

- **HELPER\_CHIP\_KEY** (const) — _undocumented_
  `const HELPER_CHIP_KEY`

- **HELPER\_ERROR\_CODES** (const) — The 40 error codes of §3.10, in the same order.
  `const HELPER_ERROR_CODES`

- **HelperErrorCode** (type) — One of the helper's error codes.
  `type HelperErrorCode`

- **HELPER\_RETRYABLE** (const) — Error codes the helper marks retryable (§3.10).
  `const HELPER_RETRYABLE: readonly HelperErrorCode[]`

- **HELPER\_COMMANDS** (const) — The 13 commands of §3.5. There is no write or erase command.
  `const HELPER_COMMANDS`

- **HelperCommand** (type) — One of the helper's commands.
  `type HelperCommand`

- **HelperHello** (interface) — The helper's first line (§3.4). Strict: unknown keys are rejected.
  `interface HelperHello`

- **HelloSchema** (const) — Schema of {@link HelperHello}.
  `const HelloSchema: z.ZodType<HelperHello>`

- **HelperErrorBody** (interface) — Error object of a failed reply (§3.3).
  `interface HelperErrorBody`

- **HelperReply** (type) — A terminal reply: \`{id, ok:true, result}\` or \`{id, ok:false, error}\` (§3.3).
  `type HelperReply`

- **ReplySchema** (const) — Schema of {@link HelperReply}.
  `const ReplySchema: z.ZodType<HelperReply>`

- **HelperProgress** (interface) — Progress event of a running command (§3.3).
  `interface HelperProgress`

- **ProgressEventSchema** (const) — Schema of {@link HelperProgress}.
  `const ProgressEventSchema: z.ZodType<HelperProgress>`

- **HelperDataEvent** (interface) — Data event of a running \`read\` (§3.3): contiguous, ascending, at most 24,576 bytes.
  `interface HelperDataEvent`

- **DataEventSchema** (const) — Schema of {@link HelperDataEvent}.
  `const DataEventSchema: z.ZodType<HelperDataEvent>`

- **HelperUnsolicited** (type) — Unsolicited events (§3.3).
  `type HelperUnsolicited`

- **HelperCandidate** (interface) — A discovered download-mode disk (§3.5 \`list\`). Metadata only.
  `interface HelperCandidate`

- **ListResultSchema** (const) — \`list\`: download-mode disks from OS metadata only.
  `const ListResultSchema`

- **IdentifyResultSchema** (const) — \`identify\`: one standard INQUIRY to the single candidate.
  `const IdentifyResultSchema`

- **OpenResultSchema** (const) — \`open\`: session after INQUIRY, loader upload and start, chip key and flash id checks.
  `const OpenResultSchema`

- **ReadResultSchema** (const) — \`read\`: one pass over a range, with the helper's SHA-256 and the comparison with the previous pass.
  `const ReadResultSchema`

- **VerifyResultSchema** (const) — \`verify\`: re-read and compare (not used by the default extraction flow).
  `const VerifyResultSchema`

- **StatusResultSchema** (const) — \`status\`: session, keepalive and CDB counters.
  `const StatusResultSchema`

- **ElevateResultSchema** (const) — \`elevate\`: UAC relaunch of the helper (Windows).
  `const ElevateResultSchema`

- **SelftestResultSchema** (const) — \`selftest\`: the helper's own vectors (CRC, SHA-256, base64, cipher, CDBs, layouts).
  `const SelftestResultSchema`

- **DescribeResultSchema** (const) — \`describe\`: the helper's command, error-code and opcode tables.
  `const DescribeResultSchema`

- **HelperArgs** (interface) — Request fields per command, exactly as §3.5.
  `interface HelperArgs`

- **HelperResults** (interface) — Result type per command, exactly as §3.5.
  `interface HelperResults`

- **RESULT\_SCHEMAS** (const) — Result schema for each command.
  `const RESULT_SCHEMAS:`

- **HELPER\_TIMEOUTS** (const) — Default client timeouts per command in ms (§4.3).
  `const HELPER_TIMEOUTS:`

- **HelperLine** (type) — One parsed helper line.
  `type HelperLine`

- **HelperProtocolError** (class) — Thrown by {@link parseHelperLine}: the line violates the protocol.
  `class HelperProtocolError extends Error`

- **utf8Length** (function) — Byte length of a string as UTF-8, without TextEncoder allocation for ASCII.
  `function utf8Length(s: string): number`

- **parseHelperLine** (function) — Validate one line of helper output. Throws {@link HelperProtocolError} for anything that is not exactly §3.3.
  `function parseHelperLine(line: string): HelperLine`

- **fromBase64** (function) — Base64 to bytes (pure; uses the global \`atob\` present in browsers and Node \>= 16).
  `function fromBase64(b64: string): Uint8Array`

- **toBase64** (function) — Bytes to base64 (pure).
  `function toBase64(bytes: Uint8Array): string`

### packages/bridge/src/romhelper/sim-transport.ts

- **SimRomFaults** (interface) — Faults for the next reads (pass numbers count from 1).
  `interface SimRomFaults`

- **SimRomTransport** (class) — In-memory mask-ROM reader.
  `class SimRomTransport implements RomTransport`

### packages/bridge/src/romhelper/supervisor.ts

- **HelperLocation** (interface) — Where the helper and its provenance are.
  `interface HelperLocation`

- **ChildLike** (interface) — The parts of a child process the supervisor uses (a real ChildProcess satisfies it; tests inject fakes).
  `interface ChildLike`

- **SpawnLike** (type) — spawn as the supervisor calls it.
  `type SpawnLike`

- **SocketLike** (interface) — The parts of a net socket the elevation pipe uses.
  `interface SocketLike`

- **PipeServerLike** (interface) — The parts of a net server the elevation pipe uses.
  `interface PipeServerLike`

- **SupervisorOptions** (interface) — Supervisor options; everything except \`resourcesDir\` is injectable for tests.
  `interface SupervisorOptions`

- **childChannel** (function) — A LineChannel over a child's stdio.
  `function childChannel(child: ChildLike): LineChannel`

- **socketChannel** (function) — A LineChannel over the elevation pipe.
  `function socketChannel(socket: SocketLike): LineChannel`

- **HelperSupervisor** (class) — Starts and stops the helper process. One process (or one elevated worker) at a time.
  `class HelperSupervisor`

- **checkHello** (function) — Independent acceptance of a hello (§4.4): the supervisor does not rely on \`write\_compiled\`, but still refuses it.
  `function checkHello(h: HelperHello, role: 'direct' | 'elevated-worker', token: string | null): void`

### packages/bridge/src/romhelper/testkit.ts

- **goodHello** (function) — A hello the supervisor accepts.
  `function goodHello(over: Partial<HelperHello> = {}): HelperHello`

- **FakeHelperOptions** (interface) — Behaviour of the fake helper.
  `interface FakeHelperOptions`

- **FakeHelper** (class) — In-process fake helper. \`requests\` records every request line it received (parsed).
  `class FakeHelper`

- **fakeChannel** (function) — A LineChannel connected to a FakeHelper.
  `function fakeChannel(helper: FakeHelper): LineChannel &`

- **fakeSpawn** (function) — A spawn() that starts FakeHelpers and records exactly how it was called.
  `function fakeSpawn(make: () => FakeHelper):`

- **testImage** (function) — A deterministic 1 MiB test image (not firmware).
  `function testImage(seed = 7): Uint8Array`

- **fakeSocket** (function) — A fake elevation-pipe socket connected to a FakeHelper (the elevated worker).
  `function fakeSocket(helper: FakeHelper): SocketLike &`

- **fakePipeServer** (function) — A fake named-pipe server; \`connect(socket)\` simulates the elevated worker connecting.
  `function fakePipeServer(): PipeServerLike &`

- **sha256Hex** (const) — _undocumented_
  `sha256Hex`

### packages/bridge/src/romhelper/transport.ts

- **RomTransportState** (type) — Lifecycle of one transport session.
  `type RomTransportState`

- **RomTransportEvent** (type) — Events for the UI and evidence.
  `type RomTransportEvent`

- **HelperRomTransportOptions** (interface) — Construction options (§4.7).
  `interface HelperRomTransportOptions`

- **HelperRomTransport** (class) — Mask-ROM read transport over the helper. One session per \`identify()\`.
  `class HelperRomTransport implements RomTransport`

### packages/bridge/src/romhelper/ui.tsx

- **ROM\_EXTRACT\_DIALOG** (const) — Dialog id for \`useDialog.getState().show(ROM\_EXTRACT\_DIALOG)\`.
  `const ROM_EXTRACT_DIALOG`

- **romHelperCss** (const) — Stylesheet of the dialog.
  `const romHelperCss`

- **RomAcks** (interface) — The three acknowledgements.
  `interface RomAcks`

- **armEnabled** (function) — Arm only with all three checked and nothing running.
  `function armEnabled(acks: RomAcks, busy: boolean): boolean`

- **RomExtractDialog** (function) — The extraction dialog. Every open starts with all three boxes unchecked.
  `function RomExtractDialog(props: { onClose(): void })`

- **registerRomHelperUi** (function) — Register the dialog (id \`bridge.romExtract\`).
  `function registerRomHelperUi(): void`

### packages/bridge/src/services.ts

- **BRIDGE\_SERVICES** (const) — _undocumented_
  `const BRIDGE_SERVICES`

- **MidiPortRef** (interface) — _undocumented_
  `interface MidiPortRef`

- **ScanServiceResult** (interface) — _undocumented_
  `interface ScanServiceResult`

- **IdentifyServiceRequest** (interface) — _undocumented_
  `interface IdentifyServiceRequest`

- **WireRecord** (interface) — One message of an identity exchange, as recorded on the wire (see webmidi.ts \`WireEntry\`).
  `interface WireRecord`

- **IdentifyServiceResult** (interface) — _undocumented_
  `interface IdentifyServiceResult`

- **StabilityServiceRequest** (interface) — _undocumented_
  `interface StabilityServiceRequest`

- **StabilityServiceResult** (type) — _undocumented_
  `type StabilityServiceResult`

- **FlashServiceRequest** (interface) — _undocumented_
  `interface FlashServiceRequest`

- **FlashServiceResult** (type) — _undocumented_
  `type FlashServiceResult`

- **ProbeServiceRequest** (interface) — _undocumented_
  `interface ProbeServiceRequest`

- **DeviceEvent** (type) — Payload of the \`device:event\` bridge channel.
  `type DeviceEvent`

### packages/bridge/src/sha256.ts

- **sha256Bytes** (function) — _undocumented_
  `function sha256Bytes(data: Uint8Array): Uint8Array`

- **sha256Hex** (function) — _undocumented_
  `function sha256Hex(data: Uint8Array): string`

### packages/bridge/src/simdevice.ts

- **SIM\_MODEL\_ASSUMPTIONS** (const) — _undocumented_
  `const SIM_MODEL_ASSUMPTIONS: readonly string[]`

- **SimMode** (type) — _undocumented_
  `type SimMode`

- **SimVariant** (type) — Firmware behaviour the simulated device models; \`other-firmware\` = an FM-1 firmware with an undocumented updater.
  `type SimVariant`

- **SimHeadRule** (type) — How a Felucca-family updater checks another writer's boot area (see SIM\_MODEL\_ASSUMPTIONS).
  `type SimHeadRule`

- **SimFaults** (interface) — _undocumented_
  `interface SimFaults`

- **SimFirmwareInfo** (interface) — A firmware the simulator knows how to "run": identity markers never reach the device, so it needs this table.
  `interface SimFirmwareInfo`

- **SimulatedFm1Options** (interface) — _undocumented_
  `interface SimulatedFm1Options`

- **SimState** (interface) — _undocumented_
  `interface SimState`

- **SimulatedFm1** (class) — _undocumented_
  `class SimulatedFm1`

- **FirmwareFamily** (const) — _undocumented_
  `FirmwareFamily`

### packages/bridge/src/simulate.ts

- **SimClock** (interface) — _undocumented_
  `interface SimClock`

- **SimScan** (interface) — _undocumented_
  `interface SimScan`

- **simScan** (function) — _undocumented_
  `function simScan(sim: SimulatedFm1): SimScan`

- **simIdentify** (function) — Identity (and FM1 Open capability) of the simulated device, read the way the hardware path reads it.
  `function simIdentify(sim: SimulatedFm1, clock: SimClock):`

- **StabilityResult** (interface) — _undocumented_
  `interface StabilityResult`

- **simStability** (function) — N identity round trips; every one must be answered with the same text.
  `function simStability(sim: SimulatedFm1, clock: SimClock, attempts = 5): StabilityResult`

- **SimRunOptions** (interface) — _undocumented_
  `interface SimRunOptions`

- **runSimulatedUpdate** (function) — Run one update attempt to its end. Returns the engine's result; the engine is single-use, so a second attempt needs a second call (and, through the tool layer, a second approval).
  `function runSimulatedUpdate(options: UpdateEngineOptions, sim: SimulatedFm1, clock: SimClock, run: SimRunOptions = {}): UpdateResult`

### packages/bridge/src/synthetic.ts

- **SyntheticLayout** (type) — _undocumented_
  `type SyntheticLayout`

- **SyntheticLoader** (type) — _undocumented_
  `type SyntheticLoader`

- **SyntheticFirmwareOptions** (interface) — _undocumented_
  `interface SyntheticFirmwareOptions`

- **SYNTHETIC\_MARK** (const) — _undocumented_
  `const SYNTHETIC_MARK`

- **isSyntheticIdentity** (function) — _undocumented_
  `function isSyntheticIdentity(identity: string | null | undefined): boolean`

- **chipKeyBlob** (function) — A 32-byte isd\_config blob that \`deriveChipKey\` (hub codec) turns into \`key\`.
  `function chipKeyBlob(key: number): Uint8Array`

- **buildSyntheticFlash** (function) — The plaintext flash image (boot head + app area) of a synthetic firmware.
  `function buildSyntheticFlash(o: SyntheticFirmwareOptions): Uint8Array`

- **buildSyntheticLoader** (function) — A stand-in update loader: filler bytes, with the Felucca loader mark when asked for.
  `function buildSyntheticLoader(kind: SyntheticLoader, seed = 3): Uint8Array`

- **SyntheticFirmware** (interface) — _undocumented_
  `interface SyntheticFirmware`

- **buildSyntheticFirmware** (function) — Build a complete synthetic \`.fwsc\`.
  `function buildSyntheticFirmware(o: SyntheticFirmwareOptions): SyntheticFirmware`

### packages/bridge/src/testkit.ts

- **RehearsalSet** (interface) — _undocumented_
  `interface RehearsalSet`

- **rehearsalSet** (function) — Deterministic synthetic firmware for rehearsal and tests.
  `function rehearsalSet(flashBytes = 0x10000): RehearsalSet`

- **engineOptionsFor** (function) — Engine options for flashing \`fwsc\` onto a device that identified as \`device\`, derived from the cross-firmware plan exactly as the tool layer does (entry and loader identity of a direct route). Throws when the package is invalid.
  `function engineOptionsFor(fwsc: Uint8Array, device: DeviceIdentity, extra: { buildId?: string | null; timing?: UpdateEngineOptions['timing']; openReturnPins?: readonly string[] } = {}):`

- **SimMidiAccess** (interface) — _undocumented_
  `interface SimMidiAccess extends WebMidiAccessLike`

- **simMidiAccess** (function) — _undocumented_
  `function simMidiAccess(sim: SimulatedFm1, tickMs = 5): SimMidiAccess`

### packages/bridge/src/ui.tsx

- **bridgeCss** (const) — Stylesheet of the Device panel, the Deploy tab and the extraction dialog.
  `const bridgeCss`

- **DeviceInfo** (interface) — What the panel shows about the identified device (from \`device.identify\`).
  `interface DeviceInfo`

- **BackupRow** (interface) — One row of the backups list.
  `interface BackupRow`

- **GateView** (interface) — \`device.preflight\` result as the panel uses it.
  `interface GateView`

- **FlashOutcome** (interface) — \`device.flash\` / \`device.simulate.flash\` result as the panel uses it.
  `interface FlashOutcome`

- **SimInfo** (interface) — A simulated device created for rehearsal.
  `interface SimInfo`

- **PickablePackage** (interface) — One package the firmware picker offers: from the hub library, the simulator, or a local file.
  `interface PickablePackage`

- **RehearsalVariant** (type) — Firmware a rehearsal device can run.
  `type RehearsalVariant`

- **BridgeTab** (type) — Panel tabs.
  `type BridgeTab`

- **BridgeUiState** (interface) — The panel's state (zustand).
  `interface BridgeUiState`

- **EMPTY\_FORM** (const) — A blank flash form.
  `const EMPTY_FORM: BridgeUiState['form']`

- **useBridgeUi** (const) — The panel's store.
  `const useBridgeUi`

- **bridgeActions** (const) — Panel actions; each one is one or more tool calls.
  `const bridgeActions`

- **stockCandidates** (function) — Stock packages in the picker, V16 first (its hash is the published one), then V15.
  `function stockCandidates(items: PickablePackage[]): PickablePackage[]`

- **sameLineCandidates** (function) — Packages of the device's own firmware line other than the installed one, newest identity first.
  `function sameLineCandidates(items: PickablePackage[], device: Pick<DeviceInfo, 'identity' | 'midi'>): PickablePackage[]`

- **DeviceCard** (function) — Identity card: what the device said and how sure fBox is.
  `function DeviceCard({ device }: { device: DeviceInfo | null })`

- **GateTable** (function) — The live gate table of \`device.preflight\`.
  `function GateTable({ gates }: { gates: GateView | null })`

- **RecoveryStepView** (function) — One step of the recovery decision tree.
  `function RecoveryStepView({ step }: { step: RecoveryStep })`

- **RecoveryDocView** (function) — docs/recovery.md, rendered as text (never as HTML).
  `function RecoveryDocView({ doc }: { doc: BridgeUiState['recoveryDoc'] })`

- **PlanView** (function) — The plan for the chosen package: route, risk, ordered steps, what the operator does, refusals and recovery.
  `function PlanView({ plan, items, mode }: { plan: FlashPlan | null | undefined; items: PickablePackage[]; mode: 'app-only' | 'full-restore' })`

- **DevicePanel** (function) — The Device panel (id \`bridge.device\`, deployment workspace).
  `function DevicePanel()`

- **libraryBlobPath** (function) — Path of a library blob from the library root (the renderer has no \`node:path\`).
  `function libraryBlobPath(root: string, sha256: string): string`

- **DeployTab** (function) — Workbench tab: pick a library package of this firmware, check it against the connected device, hand it to the Device panel.
  `function DeployTab({ firmwareId }: { firmwareId: string })`

- **FLASH\_DIALOG** (const) — Dialog id of the one-click flash dialog. The hub (cards, list rows, workbench) and the shell open it by this id.
  `const FLASH_DIALOG`

- **FlashTarget** (interface) — What the operator asked to flash: a hub firmware (optionally one version) or a local file.
  `interface FlashTarget`

- **ResolvedPackage** (interface) — The package the dialog resolved for the target.
  `interface ResolvedPackage`

- **FlashPhase** (type) — Phases of the dialog.
  `type FlashPhase`

- **FlashDialogState** (interface) — State of the one-click flash dialog (zustand, so it survives closing and reopening while a flash runs).
  `interface FlashDialogState`

- **useFlashDialog** (const) — Store of the one-click flash dialog.
  `const useFlashDialog`

- **ONE\_CLICK\_CONFIRMS** (const) — Operator statements the click on Flash makes (shown next to the button). fBox cannot measure them; the Device panel keeps them as separate checkboxes for power users.
  `const ONE_CLICK_CONFIRMS`

- **openFlashDialog** (function) — Open the one-click flash dialog: with a target it starts checking at once; without one it shows the picker.
  `function openFlashDialog(target?: FlashTarget | null): void`

- **simKeyFor** (function) — The simulator package that stands in for a hub firmware in rehearsal (synthetic, never flashable to hardware): stock V15/V16, Felucca, Skiff, FM1 Open, or "other firmware".
  `function simKeyFor(t: FlashTarget): string`

- **riskLine** (function) — The one-line route/risk statement the dialog shows (plain language).
  `function riskLine(plan: FlashPlan | null | undefined):`

- **blockedReason** (function) — Plain-language reason a preflight refuses, for the dialog.
  `function blockedReason(g: GateView): string | null`

- **fallbackFor** (function) — The stock-version fallback after a refused stock flash on an equal-head updater (Skiff, Felucca \< 1.7).
  `function fallbackFor(o: FlashOutcome | null, gates: GateView | null, pkg: ResolvedPackage | null, target: FlashTarget | null, items: PickablePackage[], sim: SimInfo | null): FlashDialogState['fallback']`

- **flashDialogActions** (const) — Actions of the one-click flash dialog. Every device contact is a tool call; the only write is \`flash()\`.
  `const flashDialogActions`

- **FlashDialog** (function) — The one-click flash dialog (id {@link FLASH\_DIALOG}): device + firmware + one line of risk + Flash.
  `function FlashDialog({ props }: { props?: { target?: FlashTarget } })`

- **registerBridgeUi** (function) — Register the one-click flash dialog, the Device panel, the Deploy workbench tab, the extraction dialog and the Web MIDI renderer services.
  `function registerBridgeUi(): void`

### packages/bridge/src/webmidi.ts

- **WebMidiPortLike** (interface) — _undocumented_
  `interface WebMidiPortLike`

- **WebMidiInputLike** (interface) — _undocumented_
  `interface WebMidiInputLike extends WebMidiPortLike`

- **WebMidiOutputLike** (interface) — _undocumented_
  `interface WebMidiOutputLike extends WebMidiPortLike`

- **WebMidiAccessLike** (interface) — _undocumented_
  `interface WebMidiAccessLike`

- **MidiError** (class) — _undocumented_
  `class MidiError extends Error`

- **WireEntry** (interface) — One message on the wire during an identity exchange (evidence: exactly what was sent and received).
  `interface WireEntry`

- **listMidi** (function) — _undocumented_
  `function listMidi(access: WebMidiAccessLike):`

- **MidiLink** (class) — An opened input/output pair.
  `class MidiLink`

- **IdentifiedDevice** (interface) — _undocumented_
  `interface IdentifiedDevice`

- **MidiTimeouts** (interface) — Query timeouts. The defaults are the official updater's (WebUpdate.js:208,252); tests shorten them.
  `interface MidiTimeouts`

- **IdentifyOutcome** (interface) — _undocumented_
  `interface IdentifyOutcome`

- **identifyOverMidi** (function) — Ask every candidate port for its identity (only ports whose name the official updater would match, unless one is named explicitly — SysEx is never sent to unrelated gear).
  `async function identifyOverMidi(access: WebMidiAccessLike, opts: { inputId?: string; outputId?: string; timeouts?: MidiTimeouts } = {}): Promise<IdentifyOutcome>`

- **stabilityOverMidi** (function) — _undocumented_
  `async function stabilityOverMidi(access: WebMidiAccessLike, port: { inputId: string; outputId: string }, attempts = 5, to: MidiTimeouts = {}): Promise<StabilityFacts & { identities: string[] }>`

- **RunUpdateOptions** (interface) — _undocumented_
  `interface RunUpdateOptions`

- **runUpdateOverMidi** (function) — Run ONE update attempt over Web MIDI. Resolves with the engine's result; never rejects after the engine has started and never starts a second attempt.
  `async function runUpdateOverMidi(access: WebMidiAccessLike, options: UpdateEngineOptions, run: RunUpdateOptions): Promise<UpdateResult>`

- **ProbeResult** (interface) — _undocumented_
  `interface ProbeResult`

- **probeNoteEcho** (function) — Optional functional probe: play one quiet note and listen. Silence is NOT a failure.
  `async function probeNoteEcho(access: WebMidiAccessLike, port: { inputId: string; outputId: string }, windowMs = 400): Promise<ProbeResult>`

- **matchAudioInput** (function) — Pick the audio input that belongs to a MIDI port, by label. null when labels are hidden or nothing matches.
  `function matchAudioInput(portName: string | null, devices: ReadonlyArray<{ kind: string; label: string; deviceId: string }>):`

## @fm1box/budget

### packages/budget/src/index.ts

- **BudgetCategory** (type) — The eight budget lines of the resource bar, in display order.
  `type BudgetCategory`

- **BudgetSource** (type) — Where a figure comes from: derived from the design, measured (build / runtime test), or not known.
  `type BudgetSource`

- **BudgetStatus** (type) — ok below WARN\_FRACTION, warn from it, over above the limit, unknown when used or limit is unknown.
  `type BudgetStatus`

- **BudgetGroup** (type) — Sections of a breakdown. Measured rows (linker map) and design estimates are never mixed in one list.
  `type BudgetGroup`

- **GROUP\_TITLES** (const) — Section headings of the breakdown, per group.
  `const GROUP_TITLES: Record<BudgetGroup, string>`

- **BudgetEntity** (type) — Project entity a breakdown row or suggestion points at (selected when it is clicked).
  `type BudgetEntity`

- **BudgetItem** (interface) — One row of a breakdown (an instrument, screen, widget, asset, function, library, linker-map section ...).
  `interface BudgetItem`

- **BudgetLine** (interface) — One budget category: its figure against its limit, where both come from, and its breakdown.
  `interface BudgetLine`

- **BuildMeasurement** (interface) — Measured after a build (linker map + package) — recorded by the SDK package.
  `interface BuildMeasurement`

- **RuntimeMeasurement** (interface) — Measured while running (emulator or device) — recorded by the Twin / bridge packages.
  `interface RuntimeMeasurement`

- **Measurements** (interface) — The measurements recorded for a project (.fm1box/measurements.json).
  `interface Measurements`

- **VerdictState** (type) — Overall budget state; see BudgetVerdict.state.
  `type VerdictState`

- **BudgetVerdict** (interface) — Whether the design may be deployed, and why not. Used as the deploy safety gate.
  `interface BudgetVerdict`

- **BudgetSuggestion** (interface) — An optimization hint. Suggestions are only offered, never applied.
  `interface BudgetSuggestion`

- **BudgetReport** (interface) — Everything computeBudget() derives for one project and hardware profile.
  `interface BudgetReport`

- **WARN\_FRACTION** (const) — Share of a limit from which a line is shown as near its limit (warn).
  `const WARN_FRACTION`

- **designFingerprint** (function) — Content hash of everything in the project except its modification time. Two projects with the same fingerprint describe the same firmware design, whatever session or revision counter produced them. (Not cryptographic: it guards against stale measurements, not against forgery.)
  `function designFingerprint(project: Project): string`

- **ComputeOptions** (interface) — Inputs of computeBudget() besides the project and profile.
  `interface ComputeOptions`

- **computeBudget** (function) — Compute the hardware budget of a project against a hardware profile: estimates from the design, combined with the recorded build / runtime measurements when they were taken on this design (matched by designFingerprint). Pure and cached per entity, so it can run on every edit. Unknown values stay null; nothing is guessed.
  `function computeBudget(project: Project, profile: HardwareProfile, opts: ComputeOptions = {}): BudgetReport`

- **formatBytes** (function) — Human-readable byte count: "512 B", "27.3 KiB" (one decimal below 100 KiB, so typical edits stay visible), "443 KiB", "1.00 MiB"; null reads "unknown", never zero.
  `function formatBytes(n: number | null): string`

- **formatItemValue** (function) — An item value in the unit of its line; unknown reads "unknown".
  `function formatItemValue(line: Pick<BudgetLine, 'itemUnit'>, item: Pick<BudgetItem, 'value' | 'group' | 'kind'>): string`

- **formatLineValue** (function) — The headline figure of a line, e.g. "1.3 KiB / 443 KiB", "42%", "unknown".
  `function formatLineValue(l: Pick<BudgetLine, 'used' | 'limit' | 'unit'>): string`

- **verdictText** (function) — The verdict as the bar shows it. "Within budget" names what is unknown, e.g. "Measured within budget · CPU, stack, heap unknown", so it never claims more than was measured.
  `function verdictText(v: Pick<BudgetVerdict, 'state' | 'unknown'>): string`

- **findBudgetItem** (function) — Find an item anywhere in a line's breakdown tree.
  `function findBudgetItem(items: BudgetItem[], id: string): BudgetItem | undefined`

- **summarizeBudget** (function) — Compact, model-friendly summary of a report.
  `function summarizeBudget(report: BudgetReport)`

### packages/budget/src/node.ts

- **BudgetService** (interface) — The budget service of the main process: reads and records the measurements of the open project and computes its report.
  `interface BudgetService`

- **createBudgetService** (function) — Create the budget service; measurements are stored in \`.fm1box/measurements.json\` beside the open project.
  `function createBudgetService(host: HostServices): BudgetService`

- **registerBudgetTools** (function) — Register the budget.\* tools (report, breakdown, verdict, suggest, designFingerprint, recordBuild, recordRuntime, measurements, clearMeasurements).
  `function registerBudgetTools(registry: ToolRegistry, service: BudgetService): void`

### packages/budget/src/ui.tsx

- **budgetCss** (const) — Stylesheet of the resource bar, drawer and breakdown panel (injected once by the shell).
  `const budgetCss`

- **useBudgetReport** (function) — Live report for the open project (null when none is open). Computed once, by the resource bar.
  `function useBudgetReport(): BudgetReport | null`

- **showBudgetCategory** (function) — Show a category's breakdown: in the dock panel when it is visible, otherwise in the drawer.
  `function showBudgetCategory(category: BudgetCategory, opts: { toggle?: boolean } = {}): void`

- **sourceLabel** (function) — "estimate" / "measured" / "unknown", or what must be redone when a measurement is of an older design.
  `function sourceLabel(l: Pick<BudgetLine, 'source' | 'stale' | 'category' | 'caveat'>): string`

- **selectBudgetEntity** (function) — Select a project entity so the editors and the inspector follow.
  `function selectBudgetEntity(e: BudgetEntity | undefined): void`

- **BudgetPanel** (function) — Dock panel "Budget": the breakdown of the category chosen in the bar (or in its own selector).
  `function BudgetPanel()`

- **ResourceBar** (function) — Persistent bottom bar (registered with registerResourceBar), with the breakdown drawer above it.
  `function ResourceBar()`

- **registerBudgetUi** (function) — Register the resource bar and the Budget dock panel with the shell.
  `function registerBudgetUi(): void`

## @fm1box/canvas

### packages/canvas/src/color.ts

- **rgb565** (function) — Pack 8-bit channels into RGB565 (truncating, as the device driver does).
  `function rgb565(r: number, g: number, b: number): number`

- **rgb565ToRgb888** (function) — Expand RGB565 to 8-bit channels with bit replication (0x1f -\> 0xff).
  `function rgb565ToRgb888(c: number): [number, number, number]`

- **parseHexColor** (function) — Parse "\#RGB" / "\#RRGGBB" (leading \# optional). Returns null for anything else.
  `function parseHexColor(hex: unknown):`

- **isNoColor** (function) — "" / "none" / "transparent" / undefined mean "do not draw".
  `function isNoColor(c: unknown): boolean`

- **hexToRgb565** (function) — _undocumented_
  `function hexToRgb565(hex: unknown, fallback = 0): number`

- **rgb565ToHex** (function) — _undocumented_
  `function rgb565ToHex(c: number): string`

- **quantizeHex** (function) — Round-trip a hex colour through the panel format: what the device will actually show.
  `function quantizeHex(hex: string): string`

- **PALETTE** (const) — A small UI palette that is exactly representable in RGB565.
  `const PALETTE: Record<string, string>`

- **toRGBA** (function) — Convert an RGB565 buffer to RGBA8888 (for canvas ImageData / PNG). \`out\` is reused when given.
  `function toRGBA(src: Uint16Array, out?: Uint8ClampedArray | Uint8Array): Uint8ClampedArray | Uint8Array`

- **hashPixels** (function) — FNV-1a (two independent 32-bit lanes) over the pixel words; stable golden hash, 16 hex chars.
  `function hashPixels(buf: Uint16Array): string`

### packages/canvas/src/compile.ts

- **DEFAULT\_BAND\_ROWS** (const) — Rows per band of the firmware's band renderer: 240 x 16 pixels (7,680 bytes), FM1\_SCREEN\_DMA\_PIXELS. Evidence: m-vave/fm1\_open app/screen.c:33-35,44 and sdk/include/fm1.h:131-139 (verified-source), see docs/discovery/hardware-and-toolchain.md §2.1. Override per project with settings\["display.bandRows"\].
  `const DEFAULT_BAND_ROWS`

- **ScreenGeometry** (interface) — _undocumented_
  `interface ScreenGeometry`

- **screenGeometry** (function) — Display geometry from the project's hardware profile (throws when the profile does not establish it).
  `function screenGeometry(project: Pick<Project, 'hardwareProfileId' | 'settings'>): ScreenGeometry`

- **SourceValues** (type) — _undocumented_
  `type SourceValues`

- **RenderEnv** (interface) — _undocumented_
  `interface RenderEnv`

- **sourceRange** (function) — Natural range of a binding source (used when the binding has no explicit map).
  `function sourceRange(b: Binding, project: Project): [number, number]`

- **hasNaturalRange** (function) — Whether a source has a natural range that is scaled onto the property range when the binding has no map. Parameters, MIDI and device state do; state variables, storage values and constants are used as the property value directly (identity) unless a map is given.
  `function hasNaturalRange(b: Binding, project: Project): boolean`

- **DEFAULT\_READOUT\_RANGE** (const) — Range assumed for a read-out bound to a source without a natural range and without a map.
  `const DEFAULT_READOUT_RANGE: [number, number]`

- **findParam** (function) — _undocumented_
  `function findParam(project: Project, ref: string):`

- **sourceDefault** (function) — Value a source has when nothing live is supplied.
  `function sourceDefault(b: Binding, project: Project): number`

- **deviceRefs** (function) — Refs a \`device\` binding may use: battery level plus the hardware profile's physical controls.
  `function deviceRefs(project: Pick<Project, 'hardwareProfileId'>): string[]`

- **checkBindingRef** (function) — Why a binding ref cannot be resolved, or null when it is fine.
  `function checkBindingRef(b: Binding, project: Project): string | null`

- **SlotDef** (interface) — _undocumented_
  `interface SlotDef`

- **Patch** (interface) — _undocumented_
  `interface Patch`

- **ArraySource** (interface) — _undocumented_
  `interface ArraySource`

- **WidgetRange** (interface) — _undocumented_
  `interface WidgetRange`

- **Diagnostic** (interface) — _undocumented_
  `interface Diagnostic`

- **ScreenTemplate** (interface) — _undocumented_
  `interface ScreenTemplate`

- **quantizeQ16** (function) — Quantise a Q16 slot value to \`steps\` equal steps exactly as the C runtime does.
  `function quantizeQ16(q: number, steps: number): number`

- **CompileOptions** (interface) — _undocumented_
  `interface CompileOptions`

- **compileTemplate** (function) — Compile a screen to a template. Throws when the screen does not exist.
  `function compileTemplate(project: Project, screenId: string, opts: CompileOptions = {}): ScreenTemplate`

- **getTemplate** (function) — compileTemplate with a per-screen cache (valid while the screen, graphs and assets objects are unchanged).
  `function getTemplate(project: Project, screenId: string, opts: CompileOptions = {}): ScreenTemplate`

- **slotQ16** (function) — Slot value (Q16, 0..65536) for a raw source value.
  `function slotQ16(slot: Pick<SlotDef, 's0' | 's1' | 'steps'>, sourceValue: number): number`

- **slotValues** (function) — Evaluate every slot of a template against the environment.
  `function slotValues(t: ScreenTemplate, project: Project, env: RenderEnv = {}): Int32Array`

- **toSampleArray** (function) — Resample -1..1 float samples to \`n\` int8 samples.
  `function toSampleArray(src: ArrayLike<number>, n: number): Int8Array`

- **resolveArrays** (function) — Sample arrays for a template: live data from the environment where bound, static data otherwise.
  `function resolveArrays(t: ScreenTemplate, env: RenderEnv = {}): Int8Array[]`

- **resolveTemplate** (function) — Apply slot values to a template. \`slots\` are Q16 values in template slot order.
  `function resolveTemplate(t: ScreenTemplate, slots: ArrayLike<number> = [], arrays?: Int8Array[]): DisplayList`

- **compileScreen** (function) — Compile and resolve a screen in one step.
  `function compileScreen(project: Project, screenId: string, env: RenderEnv = {}): DisplayList`

- **imageRomBytes** (function) — _undocumented_
  `function imageRomBytes(img: RasterImage): number`

- **opDrawCost** (function) — Relative per-frame draw cost of one op: approximate pixels visited plus a fixed dispatch overhead.
  `function opDrawCost(op: Op, dl: Pick<DisplayList, 'images' | 'arrays'>): number`

- **WidgetCost** (interface) — _undocumented_
  `interface WidgetCost`

- **ScreenCost** (interface) — _undocumented_
  `interface ScreenCost`

- **estimateScreenCost** (function) — Estimate ROM/RAM/draw cost of a screen and of each widget on it (top-level widgets; groups include children).
  `function estimateScreenCost(project: Project, screenId: string, opts: CompileOptions & { bandRows?: number } = {}): ScreenCost`

### packages/canvas/src/displaylist.ts

- **Op** (type) — Display-list IR shared by the TypeScript rasterizer, the editor preview and the C band renderer.
  `type Op`

- **OpKind** (type) — _undocumented_
  `type OpKind`

- **OP\_FIELDS** (const) — Integer argument order per op. This is the wire/patch layout — append only, never reorder.
  `const OP_FIELDS`

- **OP\_CODES** (const) — _undocumented_
  `const OP_CODES: Record<OpKind, number>`

- **OP\_KINDS** (const) — _undocumented_
  `const OP_KINDS: OpKind[]`

- **MAX\_POLY\_POINTS** (const) — Longest polyline one op may carry (bounded so the C renderer can use a fixed argument buffer).
  `const MAX_POLY_POINTS`

- **TRI\_MAX\_COORD** (const) — Largest absolute coordinate a \`tri\` op is drawn with (larger triangles are skipped, in TS and C alike).
  `const TRI_MAX_COORD`

- **TURN** (const) — Full turn in angle units.
  `const TURN`

- **RasterImage** (interface) — _undocumented_
  `interface RasterImage`

- **DisplayList** (interface) — _undocumented_
  `interface DisplayList`

- **opArgs** (function) — Logical integer arguments of an op (the patchable fields), in wire order.
  `function opArgs(op: Op): number[]`

- **withOpArg** (function) — Copy of \`op\` with logical argument \`index\` replaced.
  `function withOpArg(op: Op, index: number, value: number): Op`

- **SIN\_Q14** (const) — sin(i \* pi/128) \* 16384 for i = 0..64.
  `const SIN_Q14: readonly number[]`

- **sinQ14** (function) — Sine of an angle in 1/4096 turns, Q14 (-16384..16384).
  `function sinQ14(a: number): number`

- **cosQ14** (function) — _undocumented_
  `function cosQ14(a: number): number`

- **mulQ14** (function) — r \* q14 rounded half away from zero (identical in C; no reliance on arithmetic shifts of negatives).
  `function mulQ14(r: number, q: number): number`

- **scaleQ16** (function) — delta \* q / 65536 rounded half away from zero; q is a Q16 slot value 0..65536.
  `function scaleQ16(delta: number, q: number): number`

- **EncodedOps** (interface) — _undocumented_
  `interface EncodedOps`

- **encodeOps** (function) — _undocumented_
  `function encodeOps(ops: readonly Op[]): EncodedOps`

- **decodeOps** (function) — _undocumented_
  `function decodeOps(words: ArrayLike<number>, strings: readonly string[]): Op[]`

- **clampCoord** (function) — Clamp to the int16 coordinate range of the wire format.
  `function clampCoord(v: number): number`

### packages/canvas/src/edit.ts

- **WidgetPatch** (interface) — _undocumented_
  `interface WidgetPatch`

- **canvasCmd** (const) — _undocumented_
  `const canvasCmd`

### packages/canvas/src/emitc.ts

- **EmitOptions** (interface) — _undocumented_
  `interface EmitOptions`

- **EmitScreenStats** (interface) — _undocumented_
  `interface EmitScreenStats`

- **EmitResult** (interface) — _undocumented_
  `interface EmitResult`

- **cString** (function) — C string literal for ASCII text (non-printables as octal; "?" escaped so no trigraph can form).
  `function cString(s: string): string`

- **emitScreenC** (function) — Emit C tables for the given screens. Throws when a screen does not exist.
  `function emitScreenC(project: Project, screenIds: readonly string[], opts: EmitOptions = {}): EmitResult`

- **ParsedScreen** (interface) — _undocumented_
  `interface ParsedScreen`

- **parseCStrings** (function) — Read C string literals from the start of \`src\`; returns the decoded strings in order.
  `function parseCStrings(src: string): string[]`

- **parseEmittedC** (function) — Parse the screens out of a C file produced by emitScreenC().
  `function parseEmittedC(source: string, prefix = 'fm1box'): ParsedScreen[]`

### packages/canvas/src/fonts.ts

- **BitmapFont** (interface) — Built-in bitmap fonts (data) and text layout. ASCII 32..126; anything else renders as "?".
  `interface BitmapFont`

- **FONTS** (const) — Order is the font index used in display lists and in the emitted C tables — append only.
  `const FONTS: readonly BitmapFont[]`

- **FONT\_IDS** (const) — _undocumented_
  `const FONT_IDS`

- **DEFAULT\_FONT** (const) — _undocumented_
  `const DEFAULT_FONT`

- **fontIndex** (function) — _undocumented_
  `function fontIndex(id: unknown): number`

- **getFont** (function) — _undocumented_
  `function getFont(idOrIndex: string | number): BitmapFont`

- **listFonts** (function) — _undocumented_
  `function listFonts():`

- **fontRomBytes** (function) — Flash cost of linking a font into the firmware (glyph rows + width table + descriptor).
  `function fontRomBytes(f: BitmapFont): number`

- **glyphIndex** (function) — Glyph index for a UTF-16 code unit; out-of-range characters map to "?".
  `function glyphIndex(font: BitmapFont, code: number): number`

- **glyphAdvance** (function) — _undocumented_
  `function glyphAdvance(font: BitmapFont, code: number): number`

- **measureText** (function) — Pixel width of a single line of text (no trailing spacing).
  `function measureText(text: string, font: BitmapFont, scale = 1): number`

- **HAlign** (type) — _undocumented_
  `type HAlign`

- **VAlign** (type) — _undocumented_
  `type VAlign`

- **TextLayoutOptions** (interface) — _undocumented_
  `interface TextLayoutOptions`

- **TextLine** (interface) — _undocumented_
  `interface TextLine`

- **TextLayout** (interface) — _undocumented_
  `interface TextLayout`

- **fitText** (function) — Longest prefix of \`text\` that fits in \`maxWidth\` (optionally leaving room for an ellipsis).
  `function fitText(text: string, font: BitmapFont, scale: number, maxWidth: number, ellipsis: boolean): string`

- **layoutText** (function) — Lay text out in a box. Line positions are relative to the box origin; all values are integers. Explicit "\\n" always breaks. With \`wrap\` words wrap at spaces (over-long words break by character); with \`ellipsis\` an over-long line (or the last visible line when lines were dropped) ends in "...".
  `function layoutText(text: string, font: BitmapFont, opts: TextLayoutOptions = {}): TextLayout`

- **NumberFormat** (interface) — Parse a printf-like numeric format: "%d", "%.1f Hz", "Vol %+d" ... Unknown formats fall back to "%d".
  `interface NumberFormat`

- **parseNumberFormat** (function) — _undocumented_
  `function parseNumberFormat(format: string | undefined, defaultDecimals = 0): NumberFormat`

- **formatScaledInt** (function) — Format a scaled integer (value \* 10^decimals) exactly as the C runtime does.
  `function formatScaledInt(value: number, decimals: number, sign: boolean): string`

### packages/canvas/src/geometry.ts

- **Point** (interface) — _undocumented_
  `interface Point`

- **rectOf** (const) — _undocumented_
  `const rectOf`

- **unionRects** (function) — _undocumented_
  `function unionRects(rects: readonly Rect[]): Rect | null`

- **rectsIntersect** (const) — _undocumented_
  `const rectsIntersect`

- **rectContains** (const) — _undocumented_
  `const rectContains`

- **pointInRect** (const) — _undocumented_
  `const pointInRect`

- **normalizeRect** (function) — _undocumented_
  `function normalizeRect(a: Point, b: Point): Rect`

- **intersectionArea** (function) — _undocumented_
  `function intersectionArea(a: Rect, b: Rect): number`

- **FlatWidget** (interface) — _undocumented_
  `interface FlatWidget`

- **flattenWidgets** (function) — All widgets in draw order (parents before children) with absolute rectangles.
  `function flattenWidgets(widgets: readonly Widget[]): FlatWidget[]`

- **findWidget** (function) — _undocumented_
  `function findWidget(widgets: readonly Widget[], id: string): FlatWidget | null`

- **absoluteRect** (function) — _undocumented_
  `function absoluteRect(widgets: readonly Widget[], id: string): Rect | null`

- **selectionBounds** (function) — Union of the absolute rectangles of \`ids\`.
  `function selectionBounds(widgets: readonly Widget[], ids: readonly string[]): Rect | null`

- **HitOptions** (interface) — _undocumented_
  `interface HitOptions`

- **hitTest** (function) — Topmost widget at (x, y). Groups are hit through their children (an empty group is hit by its box); by default the top-level ancestor is returned, with \`deep\` the innermost child.
  `function hitTest(widgets: readonly Widget[], x: number, y: number, opts: HitOptions = {}): string | null`

- **marqueeSelect** (function) — Top-level widgets touched by (or, with mode "contain", fully inside) a marquee rectangle.
  `function marqueeSelect(widgets: readonly Widget[], rect: Rect, mode: 'intersect' | 'contain' = 'intersect', opts: { includeLocked?: boolean; includeHidden?: boolean } = {}): string[]`

- **Handle** (type) — _undocumented_
  `type Handle`

- **HANDLES** (const) — _undocumented_
  `const HANDLES: readonly Handle[]`

- **HANDLE\_CURSORS** (const) — _undocumented_
  `const HANDLE_CURSORS: Record<Handle, string>`

- **handlePoints** (function) — _undocumented_
  `function handlePoints(b: Rect): Record<Handle, Point>`

- **hitHandle** (function) — Handle under the pointer; corners win over edges. \`tol\` is in screen pixels (handle half-size / zoom).
  `function hitHandle(b: Rect, x: number, y: number, tol: number): Handle | null`

- **ResizeOptions** (interface) — _undocumented_
  `interface ResizeOptions`

- **resizeRect** (function) — Resize \`r\` by dragging \`handle\` by (dx, dy). Result is integral and never smaller than the minimum size.
  `function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, opts: ResizeOptions = {}): Rect`

- **scaleRects** (function) — Map rectangles proportionally from one bounding box to another (multi-selection / group resize).
  `function scaleRects(items: readonly { id: string; rect: Rect }[], from: Rect, to: Rect):`

- **scaleChildren** (function) — Child rectangles (relative coordinates, recursive) after a group is resized from \`from\` to \`to\` size.
  `function scaleChildren(group: Widget, toW: number, toH: number):`

- **Guide** (interface) — _undocumented_
  `interface Guide`

- **SnapOptions** (interface) — _undocumented_
  `interface SnapOptions`

- **snapMove** (function) — Snap a rectangle being moved. Returns the correction to add and the guide lines to show.
  `function snapMove(rect: Rect, opts: SnapOptions = {}):`

- **snapResize** (function) — Snap the edges moved by a resize handle.
  `function snapResize(rect: Rect, handle: Handle, opts: SnapOptions & { minW?: number; minH?: number } = {}):`

- **AlignMode** (type) — _undocumented_
  `type AlignMode`

- **ALIGN\_MODES** (const) — _undocumented_
  `const ALIGN_MODES: readonly AlignMode[]`

- **RectItem** (interface) — _undocumented_
  `interface RectItem`

- **Move** (interface) — _undocumented_
  `interface Move`

- **alignRects** (function) — Align rectangles to their common bounds, or to \`frame\` (e.g. the screen) when given or when only one item is selected.
  `function alignRects(items: readonly RectItem[], mode: AlignMode, frame?: Rect): Move[]`

- **distributeRects** (function) — Equalise the gaps between rectangles along an axis; the outermost two stay put. Fewer than 3 items: no change.
  `function distributeRects(items: readonly RectItem[], axis: 'h' | 'v'): Move[]`

- **nudgeRects** (function) — _undocumented_
  `function nudgeRects(items: readonly RectItem[], dx: number, dy: number): Move[]`

- **ZOrderOp** (type) — _undocumented_
  `type ZOrderOp`

- **reorderIds** (function) — New back-to-front order after moving \`ids\` (relative order among the moved ids is preserved).
  `function reorderIds(order: readonly string[], ids: readonly string[], op: ZOrderOp): string[]`

- **IdGen** (type) — _undocumented_
  `type IdGen`

- **CloneOptions** (interface) — _undocumented_
  `interface CloneOptions`

- **cloneWidgets** (function) — Deep-copy widgets with fresh ids (nested children included). Returns the old -\> new id map.
  `function cloneWidgets(widgets: readonly Widget[], idGen: IdGen, opts: CloneOptions = {}):`

- **serializeClipboard** (function) — _undocumented_
  `function serializeClipboard(widgets: readonly Widget[]): string`

- **parseClipboard** (function) — Parse clipboard text; null when it is not an fBox widget payload.
  `function parseClipboard(text: string): Widget[] | null`

- **groupWidgets** (function) — Replace the top-level widgets \`ids\` with one group (placed at the topmost member's layer).
  `function groupWidgets(widgets: readonly Widget[], ids: readonly string[], groupId: string, name = 'Group'):`

- **ungroupWidget** (function) — Replace a top-level group by its children (absolute coordinates, same layer position).
  `function ungroupWidget(widgets: readonly Widget[], groupId: string):`

- **isFocusable** (function) — _undocumented_
  `function isFocusable(w: Widget): boolean`

- **assignFocusOrder** (function) — Assign focus indices in reading order (rows top-to-bottom, left-to-right inside a row; or columns). Widgets whose centres are within \`tolerance\` pixels on the cross axis belong to the same row/column.
  `function assignFocusOrder(widgets: readonly Widget[], opts: { mode?: 'rows' | 'columns'; tolerance?: number; only?: (w: Widget) => boolean } = {}):`

- **focusOrder** (function) — Widget ids in traversal order (by focusIndex, ties by layer order).
  `function focusOrder(widgets: readonly Widget[]): string[]`

- **focusNext** (function) — Next / previous focus target for an encoder turn.
  `function focusNext(widgets: readonly Widget[], current: string | null, dir: 1 | -1, wrap = true): string | null`

- **focusDirectional** (function) — Nearest focus target in a direction (for up/down/left/right buttons); null when there is none.
  `function focusDirectional(widgets: readonly Widget[], current: string, dir: 'up' | 'down' | 'left' | 'right'): string | null`

- **Rect** (const) — _undocumented_
  `Rect`

### packages/canvas/src/index.ts

- **PACKAGE** (const) — _undocumented_
  `const PACKAGE`

### packages/canvas/src/interaction.ts

- **PointerInput** (interface) — _undocumented_
  `interface PointerInput`

- **InteractionContext** (interface) — _undocumented_
  `interface InteractionContext`

- **InteractionState** (type) — _undocumented_
  `type InteractionState`

- **Effect** (type) — _undocumented_
  `type Effect`

- **Step** (interface) — _undocumented_
  `interface Step`

- **IDLE** (const) — _undocumented_
  `const IDLE: InteractionState`

- **DRAG\_THRESHOLD** (const) — Pointer travel (device pixels) before a press becomes a drag.
  `const DRAG_THRESHOLD`

- **hoverCursor** (function) — Cursor to show while hovering (no button pressed).
  `function hoverCursor(ctx: InteractionContext, p: PointerInput): string`

- **pointerDown** (function) — _undocumented_
  `function pointerDown(state: InteractionState, ctx: InteractionContext, p: PointerInput, gesture: string): Step`

- **pointerMove** (function) — _undocumented_
  `function pointerMove(state: InteractionState, ctx: InteractionContext, p: PointerInput): Step`

- **pointerUp** (function) — _undocumented_
  `function pointerUp(state: InteractionState, ctx: InteractionContext, p: PointerInput): Step`

- **KeyInput** (interface) — _undocumented_
  `interface KeyInput`

- **KeyAction** (type) — _undocumented_
  `type KeyAction`

- **keyAction** (function) — Map a key press to an editor action (null = not handled; let the browser have it).
  `function keyAction(k: KeyInput): KeyAction | null`

- **View** (interface) — _undocumented_
  `interface View`

- **ZOOM\_LEVELS** (const) — _undocumented_
  `const ZOOM_LEVELS: readonly number[]`

- **fitZoom** (function) — Largest integer zoom at which the screen fits the viewport (at least 1).
  `function fitZoom(viewW: number, viewH: number, screenW: number, screenH: number, margin = 16): number`

- **centerView** (function) — Centre the screen in the viewport at \`zoom\`.
  `function centerView(viewW: number, viewH: number, screenW: number, screenH: number, zoom: number): View`

- **zoomAt** (function) — Zoom one step in or out, keeping the screen point under (cx, cy) (viewport coordinates) fixed.
  `function zoomAt(view: View, dir: 1 | -1, cx: number, cy: number): View`

- **viewToScreen** (function) — Viewport (CSS px relative to the viewport element) -\> screen pixel coordinates.
  `function viewToScreen(view: View, vx: number, vy: number): Point`

- **screenToView** (function) — _undocumented_
  `function screenToView(view: View, sx: number, sy: number): Point`

- **selectionBounds** (const) — _undocumented_
  `selectionBounds`

### packages/canvas/src/layout.ts

- **Finding** (interface) — _undocumented_
  `interface Finding`

- **ValidateOptions** (interface) — _undocumented_
  `interface ValidateOptions`

- **validateScreen** (function) — _undocumented_
  `function validateScreen(project: Project, screenId: string, opts: ValidateOptions = {}): Finding[]`

- **summarizeWidget** (function) — One compact line per widget; used by \`screen.get\` and \`screen.describe\`.
  `function summarizeWidget(w: Widget, abs: Rect = rectOf(w)): string`

- **describeScreen** (function) — Plain-text description of a screen's layout for models that cannot look at the picture.
  `function describeScreen(project: Project, screenId: string, opts: ValidateOptions & { maxWidgets?: number } = {}): string`

- **LayoutItem** (const) — _undocumented_
  `const LayoutItem`

- **LayoutSpec** (const) — _undocumented_
  `const LayoutSpec`

- **LayoutResult** (interface) — _undocumented_
  `interface LayoutResult`

- **fromLayoutSpec** (function) — Turn a rough layout into clean widgets: scale to the screen, apply library defaults, snap to the grid, align near-equal edges, equalise near-equal sizes per widget type, keep everything on screen, separate overlapping controls and assign hardware focus order. Deterministic for a given spec and id generator.
  `function fromLayoutSpec(specInput: LayoutSpec, geometry: Pick<ScreenGeometry, 'width' | 'height'>, idGen: IdGen): LayoutResult`

### packages/canvas/src/mesh2d.ts

- **MESH2D\_CHANNELS** (const) — Number of animation channels a mesh2d widget carries (props \`a1\` … \`a4\`).
  `const MESH2D_CHANNELS`

- **MESH2D\_LIMITS** (const) — Hard limits that keep one widget within the band renderer's per-frame budget.
  `const MESH2D_LIMITS`

- **MESH2D\_ROTATE\_EXACT\_DEG** (const) — Rotation sweep (degrees) up to which chord interpolation stays visually close to a true arc.
  `const MESH2D_ROTATE_EXACT_DEG`

- **MESH2D\_KIND** (const) — Clipboard / exchange payload kind.
  `const MESH2D_KIND`

- **MESH2D\_SET\_KIND** (const) — Clipboard payload kind for several meshes copied together (a layout).
  `const MESH2D_SET_KIND`

- **Mesh2dGroup** (const) — A named vertex group: the unit an animation channel moves.
  `const Mesh2dGroup`

- **Mesh2dGeometry** (const) — Geometry of a mesh2d widget (also the core of the clipboard payload).
  `const Mesh2dGeometry`

- **Mesh2dChannel** (const) — What one animation channel does to its group.
  `const Mesh2dChannel`

- **Mesh2dPayload** (const) — The \`fbox/mesh2d\` v1 clipboard / exchange payload.
  `const Mesh2dPayload`

- **Mesh2dSetPayload** (const) — Several meshes copied together; each item carries its \`placement\` so the layout survives the paste.
  `const Mesh2dSetPayload`

- **parseMesh2dItems** (function) — Parse clipboard text as one mesh or a mesh set and return the meshes it holds.
  `function parseMesh2dItems(text: string | null | undefined): Mesh2dPayload[] | null`

- **parseMesh2dClipboard** (function) — Parse clipboard text as an \`fbox/mesh2d\` payload.
  `function parseMesh2dClipboard(text: string | null | undefined): Mesh2dPayload | null`

- **meshIssues** (function) — Structural problems of a mesh that the schema cannot express (edge indices out of range, vertex group indices pointing at missing groups, duplicate group names).
  `function meshIssues(g: Pick<Mesh2dGeometry, 'vertices' | 'edges' | 'groups' | 'vertexGroup'> & { tris?: Mesh2dGeometry['tris'] }): string[]`

- **poseMesh2d** (function) — Pose a mesh: apply every channel at its value to the vertices of its group.
  `function poseMesh2d(g: Pick<Mesh2dGeometry, 'vertices' | 'groups' | 'vertexGroup'>, channels: readonly Mesh2dChannel[], values: readonly number[]): [number, number][]`

- **mesh2dBudget** (function) — Per-frame budget figures of a mesh2d widget, reported next to the display-list cost estimate.
  `function mesh2dBudget(g: Pick<Mesh2dGeometry, 'vertices' | 'edges' | 'groups'> & { tris?: Mesh2dGeometry['tris'] }, channels: readonly Mesh2dChannel[]):`

- **mesh2dPropsFromPayload** (function) — Turn a pasted payload into the props of a mesh2d widget.
  `function mesh2dPropsFromPayload(p: Mesh2dPayload): Record<string, unknown>`

- **mesh2dFitSize** (function) — Pixel size for a pasted mesh: the view box scaled to fit \`maxW\` × \`maxH\` (aspect kept, at least 8 px).
  `function mesh2dFitSize(p: Pick<Mesh2dPayload, 'viewW' | 'viewH'>, maxW = 120, maxH = 120):`

- **sampleInstrumentMesh** (function) — A small built-in instrument picture (a drum with a beater and a speaker cone) used by the "Instrument pictures (h1 style)" starter screen and as the widget's default.
  `function sampleInstrumentMesh(): Mesh2dPayload`

### packages/canvas/src/navigation.ts

- **NavInput** (type) — One virtual hardware input of the navigation preview.
  `type NavInput`

- **NavState** (interface) — State of the navigation preview: focused widget, edit mode and the previewed values (0..1 per widget).
  `interface NavState`

- **NAV\_STEP** (const) — Fraction of a value range one encoder detent changes (Shift held: coarse step).
  `const NAV_STEP`

- **NAV\_STEP\_COARSE** (const) — Fraction of a value range one encoder detent changes with the Shift modifier held.
  `const NAV_STEP_COARSE`

- **navStart** (function) — Initial navigation state for a screen: focus on the first widget of the focus order (or nothing).
  `function navStart(widgets: readonly Widget[]): NavState`

- **navValueOf** (function) — The value property and range of a widget the preview can edit, or null (not a value widget).
  `function navValueOf(w: Widget):`

- **navPosition** (function) — Current position (0..1) of a value widget: the previewed value, else the static / source default value.
  `function navPosition(state: NavState, w: Widget, project: Project): number`

- **navStep** (function) — Apply one virtual input. Encoder: next / previous in the focus order (wraps), or, while editing, change the value by one step (coarse with \`shift\`). Direction buttons: nearest focusable widget in that direction (leave edit mode first). Push: enter / leave edit on a value widget. Back: leave edit, else drop focus.
  `function navStep(state: NavState, widgets: readonly Widget[], input: NavInput, opts: { shift?: boolean; project: Project }): NavState`

- **previewRender** (function) — What to render for the previewed values: a project whose unbound value widgets carry the previewed value (on screen \`screenId\` only) and the source values for bound ones. The input project is not modified.
  `function previewRender(project: Project, screenId: string, values: Readonly<Record<string, number>>): { project: Project; values: SourceValues } { const screen = project.screens[screenId]; const out: SourceValues = {}; if (!screen || Object`

### packages/canvas/src/node.ts

- **loadProjectAssets** (function) — Decode and convert the project's image assets (all, or only \`ids\`). Failures are returned, not thrown.
  `function loadProjectAssets(host: HostServices, project: Project, ids?: Iterable<string>):`

- **createCanvasTools** (function) — _undocumented_
  `function createCanvasTools(host: HostServices): ToolDef[]`

- **registerCanvasTools** (function) — Register the screen / component tools. Called once by the desktop main process.
  `function registerCanvasTools(registry: ToolRegistry, host: HostServices): void`

### packages/canvas/src/png.ts

- **RgbaImage** (interface) — _undocumented_
  `interface RgbaImage`

- **crc32** (function) — _undocumented_
  `function crc32(data: Uint8Array, crc = 0xffffffff): number`

- **decodePng** (function) — Decode a non-interlaced PNG of any colour type / bit depth to RGBA8. Throws on malformed input.
  `function decodePng(bytes: Uint8Array): RgbaImage`

- **encodePng** (function) — Encode RGBA8 as a PNG (8-bit RGB when fully opaque, RGBA otherwise). Output is deterministic.
  `function encodePng(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): Uint8Array`

- **frameToPng** (function) — Encode an RGB565 frame as PNG, optionally nearest-neighbour upscaled.
  `function frameToPng(frame: Uint16Array, width: number, height: number, scale = 1): Uint8Array`

- **ConvertOptions** (interface) — _undocumented_
  `interface ConvertOptions`

- **convertImage** (function) — Convert an RGBA image to a panel-format raster image.
  `function convertImage(src: RgbaImage, opts: ConvertOptions = {}): RasterImage`

- **pngToRaster** (function) — Decode a PNG and convert it for the panel in one step.
  `function pngToRaster(bytes: Uint8Array, opts: ConvertOptions = {}): RasterImage`

- **rasterBytes** (function) — Flash bytes of a converted image (pixel data only).
  `function rasterBytes(img: RasterImage): number`

- **base64Encode** (function) — _undocumented_
  `function base64Encode(bytes: Uint8Array): string`

- **base64Decode** (function) — _undocumented_
  `function base64Decode(text: string): Uint8Array`

- **WireImage** (interface) — JSON-safe form of a RasterImage (rgb565 words are little-endian).
  `interface WireImage`

- **rasterToWire** (function) — _undocumented_
  `function rasterToWire(img: RasterImage): WireImage`

- **rasterFromWire** (function) — _undocumented_
  `function rasterFromWire(wire: WireImage): RasterImage`

- **ASSET\_OPTIONS\_SETTING** (const) — Project setting that stores per-asset conversion options: Record\<assetId, ConvertOptions\>.
  `const ASSET_OPTIONS_SETTING`

- **assetConvertOptions** (function) — Conversion options for an asset: explicit project setting, else by asset kind (icons are 1-bit).
  `function assetConvertOptions(project: { settings: Record<string, unknown>; assets: Record<string, { kind: string; frames?: number }> }, assetId: string): ConvertOptions`

- **rgb565** (const) — _undocumented_
  `rgb565`

### packages/canvas/src/raster.ts

- **RasterTarget** (interface) — _undocumented_
  `interface RasterTarget`

- **Rect** (interface) — _undocumented_
  `interface Rect`

- **MAX\_RADIUS** (const) — Limits that keep every intermediate product inside 32 bits (64 for the ellipse test) in the C runtime.
  `const MAX_RADIUS`

- **MAX\_ELLIPSE** (const) — _undocumented_
  `const MAX_ELLIPSE`

- **MAX\_ARC\_RADIUS** (const) — _undocumented_
  `const MAX_ARC_RADIUS`

- **createTarget** (function) — _undocumented_
  `function createTarget(width: number, height: number): RasterTarget`

- **cornerInset** (function) — Corner inset of row \`i\` (0 = outermost) for corner radius \`r\`.
  `function cornerInset(r: number, i: number): number`

- **ellipseEdge** (function) — First column (0-based from the box's left edge) inside the ellipse on row \`i\`, or -1 if the row is empty.
  `function ellipseEdge(w: number, h: number, i: number): number`

- **rasterize** (function) — Render the whole display list into \`target\` (which must match the list's size).
  `function rasterize(dl: DisplayList, target: RasterTarget, opts: { clip?: Rect } = {}): void`

- **rasterizeBand** (function) — Render rows \[y0, y0+rows) into \`band\` (dl.width \* rows words, row 0 = screen row y0). Produces exactly the pixels \`rasterize()\` produces for those rows.
  `function rasterizeBand(dl: DisplayList, y0: number, rows: number, band: Uint16Array, opts: { clip?: Rect } = {}): void`

- **renderToBuffer** (function) — Convenience: full render to a fresh buffer.
  `function renderToBuffer(dl: DisplayList): Uint16Array`

- **renderBanded** (function) — Render by bands of \`bandRows\` (as the device does) and return the assembled frame.
  `function renderBanded(dl: DisplayList, bandRows: number): Uint16Array`

- **diffBands** (function) — Which bands differ between two frames (true = must be re-sent to the panel).
  `function diffBands(a: Uint16Array, b: Uint16Array, width: number, bandRows: number): boolean[]`

- **bandsForRect** (function) — Indices of the bands a rectangle touches.
  `function bandsForRect(r: Rect, bandRows: number, height: number): number[]`

- **countNonBackground** (function) — Count pixels that differ from \`background\`.
  `function countNonBackground(buf: Uint16Array, background: number): number`

### packages/canvas/src/ui.tsx

- **WIDGET\_MIME** (const) — _undocumented_
  `const WIDGET_MIME`

- **LIVE\_TOOLTIP** (const) — Tooltip of the toolbar's "Live" toggle.
  `const LIVE_TOOLTIP`

- **LiveFeed** (class) — Live-mode subscription of one canvas: subscribed to the Twin's live values only while wanted, it keeps the latest batched update (at most 60 per second, none while idle) and calls \`onUpdate\` for each one.
  `class LiveFeed`

- **liveRenderValues** (function) — Values to render in live mode: the Twin's live values, with any navigation-preview values on top (per source and ref). Returns new objects; neither input is modified.
  `function liveRenderValues(live: LiveSourceValues, preview?: SourceValues): SourceValues`

- **dirtyRectFor** (function) — Screen-pixel rectangle that must be re-rasterized to go from \`prev\` to \`next\`: the union of the old and new bounds of every top-level widget that changed (plus a small margin), the whole screen when the background or the layer order changed, or null when nothing visible changed.
  `function dirtyRectFor(prev: Screen | null | undefined, next: Screen, size: { width: number; height: number }, margin = 2): Rect | null`

- **handleBoxes** (function) — Resize-handle squares (viewport CSS pixels) for selection bounds given in screen pixels.
  `function handleBoxes(bounds: Rect, view: View, size = 7):`

- **bandLines** (function) — Screen rows where a new band starts (excluding row 0).
  `function bandLines(height: number, bandRows: number): number[]`

- **LayerRow** (interface) — _undocumented_
  `interface LayerRow`

- **layerRows** (function) — Layer list rows, top-most layer first; group children follow their group, indented.
  `function layerRows(widgets: readonly Widget[]): LayerRow[]`

- **layerSignature** (function) — String that changes only when something the layer list shows changes (not on moves / prop edits).
  `function layerSignature(widgets: readonly Widget[]): string`

- **paramRefOptions** (function) — Every graph parameter as a binding ref, labelled with the instrument that uses the graph.
  `function paramRefOptions(project: Project): SelectOption[]`

- **midiRefOptions** (function) — _undocumented_
  `function midiRefOptions(): SelectOption[]`

- **parseDropPayload** (function) — Decode a library drag payload; null when it is not one of ours.
  `function parseDropPayload(text: string):`

- **navKeyInput** (function) — Keyboard stand-ins for the virtual hardware while the navigation preview is on (KeyboardEvent.code): arrows = direction buttons, Enter = push, Escape / Backspace = back, Comma / Period = encoder turn left / right (Shift held = coarse step). Null for every other key.
  `function navKeyInput(code: string): NavInput | null`

- **dropPosition** (function) — Top-left position that centres a w x h box on \`point\`, snapped to the grid and kept on screen.
  `function dropPosition(size: { w: number; h: number }, point: { x: number; y: number }, grid: number, screen: { width: number; height: number }):`

- **CanvasUiState** (interface) — View settings of the screen editor. \`simulate\` animates bound properties; \`live\` renders bound widgets from the Twin's live values (@fm1box/twin/live). Both are previews only and are mutually exclusive.
  `interface CanvasUiState`

- **getCanvasUi** (function) — _undocumented_
  `function getCanvasUi(): CanvasUiState`

- **setCanvasUi** (function) — _undocumented_
  `function setCanvasUi(patch: Partial<CanvasUiState>): void`

- **isCanvasGestureActive** (function) — True while a canvas drag is moving or resizing widgets (panels may defer their updates until it ends).
  `function isCanvasGestureActive(): boolean`

- **NavPreviewState** (interface) — State of the navigation preview: on/off, the Shift latch and the pure navigation state of one screen.
  `interface NavPreviewState extends NavState`

- **getNavPreview** (function) — Current navigation preview state (read by the canvas controller and the control strip).
  `function getNavPreview(): NavPreviewState`

- **toggleNavPreview** (function) — Switch the hardware navigation preview on or off for the current screen. Turning it on focuses the first widget of the focus order; turning it off drops the previewed values (the project is never changed).
  `function toggleNavPreview(on = !navPreview.on): void`

- **setNavShift** (function) — Latch or release the virtual Shift modifier of the navigation preview.
  `function setNavShift(shift: boolean): void`

- **navPreviewInput** (function) — Feed one virtual hardware input to the navigation preview (\`shift\` adds to the latched Shift modifier).
  `function navPreviewInput(input: NavInput, shift = false): void`

- **refreshBlenderCopyTime** (function) — Refresh \`blenderCopyMs\` from the \`blender.copyBufferInfo\` tool (a file stat; Blender is not started). Called on window focus so that coming back from Blender and pressing Ctrl+V pastes Blender's copy.
  `function refreshBlenderCopyTime(): Promise<void>`

- **canvasActions** (const) — Editing actions of the screen editor (toolbar, context menu, keyboard and layer list call these). Each one acts on the current screen and widget selection and applies one undoable command.
  `const canvasActions`

- **NAV\_FOCUS\_COLOR** (const) — Overlay colour of the navigation-preview focus ring while navigating.
  `const NAV_FOCUS_COLOR`

- **NAV\_EDIT\_COLOR** (const) — Overlay colour of the navigation-preview focus ring while the encoder edits the focused value.
  `const NAV_EDIT_COLOR`

- **ScreenEditor** (function) — Centre panel: screen tabs, toolbar and the pixel-accurate canvas of the selected screen.
  `function ScreenEditor()`

- **WidgetLibrary** (function) — Left panel: draggable widget types, saved components and image import.
  `function WidgetLibrary()`

- **LayersPanel** (function) — Left panel: layers of the current screen, top-most first. Does not re-render on pure moves.
  `function LayersPanel()`

- **defaultMap** (function) — Map a binding starts with when "Map range" is switched on: the source's natural range (MIDI CC 0..127, pitch bend -8192..8191, a parameter's min..max, battery 0..100; 0..1 for sources without one) onto the widget's min..max, so switching the map on does not change what the widget shows.
  `function defaultMap(binding: Binding, widget: Widget, project: Project): NonNullable<Binding['map']>`

- **WidgetInspector** (function) — Inspector for the selected widget(s): geometry, generated property fields, bindings and cost.
  `function WidgetInspector()`

- **ScreenInspector** (function) — Inspector for the current screen: settings, cost, validation findings, focus order and display facts.
  `function ScreenInspector()`

- **registerCanvasUi** (function) — Register the canvas panels and inspectors with the shell. Safe to call more than once.
  `function registerCanvasUi(): void`

- **canvasCss** (const) — Extra styles for the canvas panels (the shell injects this once).
  `const canvasCss`

### packages/canvas/src/widgets.ts

- **FieldType** (type) — _undocumented_
  `type FieldType`

- **FieldDesc** (interface) — _undocumented_
  `interface FieldDesc`

- **DynProp** (interface) — _undocumented_
  `interface DynProp`

- **WidgetRenderCtx** (interface) — _undocumented_
  `interface WidgetRenderCtx`

- **WidgetDef** (interface) — _undocumented_
  `interface WidgetDef`

- **coerceProps** (function) — Fill in defaults and coerce invalid values without throwing (rendering must never fail on bad props).
  `function coerceProps(def: WidgetDef, raw: Record<string, unknown> | undefined): Record<string, any>`

- **BUILTIN\_ICONS** (const) — _undocumented_
  `const BUILTIN_ICONS: readonly string[]`

- **builtinIcon** (function) — _undocumented_
  `function builtinIcon(name: string): RasterImage | undefined`

- **pushPolyline** (function) — Push a polyline, splitting it so no op exceeds MAX\_POLY\_POINTS.
  `function pushPolyline(ops: Op[], pts: number[], color: number, closed: boolean): void`

- **waveShape** (function) — Deterministic integer wave shapes for static previews (-127..127).
  `function waveShape(shape: string, n: number, cycles = 1): Int8Array`

- **CustomDrawOp** (const) — _undocumented_
  `const CustomDrawOp`

- **WIDGET\_TYPES** (const) — _undocumented_
  `const WIDGET_TYPES: readonly WidgetType[]`

- **getWidgetDef** (function) — _undocumented_
  `function getWidgetDef(type: string): WidgetDef`

- **listWidgetDefs** (function) — _undocumented_
  `function listWidgetDefs(): WidgetDef[]`

- **bindableProps** (function) — Props a prop key may be bound through, with the kind of binding it accepts.
  `function bindableProps(type: string):`

- **defaultProps** (function) — _undocumented_
  `function defaultProps(type: string): Record<string, unknown>`

- **validateProps** (function) — Validate props strictly (tools / inspector); returns human-readable issues.
  `function validateProps(type: string, props: Record<string, unknown>): string[]`

- **createWidget** (function) — Create a widget of \`type\` with library defaults.
  `function createWidget( type: WidgetType, init: { id: string; x?: number; y?: number; w?: number; h?: number; name?: string; props?: Record<string, unknown>; bindings?: Record<string, Binding>; focusIndex?: number }, ): Widget`

- **KNOB\_A0** (const) — _undocumented_
  `const KNOB_A0`

- **KNOB\_SWEEP** (const) — _undocumented_
  `KNOB_SWEEP`

## @fm1box/composer

### packages/composer/src/SourceWorkspace.tsx

- **SourceWorkspace** (function) — Original source editor. Saves keep previous versions; analysis never executes upstream scripts.
  `function SourceWorkspace({onDissect}:{onDissect:()=>void})`

### packages/composer/src/SystemMap.tsx

- **FirmwareSystemMap** (function) — Inspect the current firmware source graph alongside playback; runtime input and inferred handlers remain distinct.
  `function FirmwareSystemMap()`

### packages/composer/src/adapters.ts

- **GeneratedFile** (interface) — A file the generator wants in the project: generated text, or a byte-identical copy of a file of an analysed tree.
  `interface GeneratedFile`

- **GenerationReport** (interface) — What generation produced and decided, for the report and the UI.
  `interface GenerationReport`

- **GenerateInput** (interface) — Inputs of \`generateComposition\`.
  `interface GenerateInput`

- **STATE\_BINDINGS** (const) — Composer state fields and the parameter / variable names they bind to (inferred by name).
  `const STATE_BINDINGS: ReadonlyArray<{ field: string; re: RegExp; note: string }>`

- **composerHeader** (function) — The fBox component interface every adapter implements, and the shared composer state.
  `function composerHeader(): string`

- **namespaceBlock** (function) — \`\#define name \<prefix\>\_name\` for every non-static function / global of the copied code (link-level namespacing).
  `function namespaceBlock(plan: ExtractionPlan, el: CompositionElement): string[]`

- **controlIndex** (function) — Adapter numbering of a hardware-profile control: (kind, index) as fm1box\_app.h delivers it.
  `function controlIndex(controls: GenerateInput['controls'], id: string):`

- **generateComposition** (function) — Generate every file of the composition. Pure: the caller writes the files and copies the originals.
  `function generateComposition(input: GenerateInput): GenerationReport`

### packages/composer/src/compose.ts

- **RESERVED\_PREFIXES** (const) — Names the composer host and the platform use: an element may not define them (it is prefixed instead).
  `const RESERVED_PREFIXES`

- **AnalyzeInput** (interface) — Inputs of \`analyzeComposition\`.
  `interface AnalyzeInput`

- **analyzeComposition** (function) — Analyse a composition: conflicts with one-click resolutions, the control table, licences and the budget.
  `function analyzeComposition(input: AnalyzeInput): CompositionAnalysis`

- **uniquePrefix** (function) — A C identifier prefix for a new element, unique among \`taken\`.
  `function uniquePrefix(seed: string, taken: Iterable<string>): string`

### packages/composer/src/control-follow.ts

- **ControlNode** (interface) — Source node subset used to suggest input handlers without claiming a runtime call trace.
  `interface ControlNode`

- **controlCandidates** (function) — Rank explicit mapping targets first, then source-handler naming evidence. Empty means no known match.
  `function controlCandidates(nodes:ControlNode[],input:{controlId:string;label:string},references:string[]=[]):Array<{id:string;reason:string}>`

### packages/composer/src/extract.ts

- **BOUNDARY\_ROLES** (const) — Roles whose functions and globals are the host's side of the boundary: required, never copied.
  `const BOUNDARY_ROLES`

- **CODE\_BYTES\_PER\_LINE** (const) — Bytes of target code per source line of a function body (pi32v2 -Os, measured on the template build: inferred).
  `const CODE_BYTES_PER_LINE`

- **PlanInput** (interface) — What \`planExtraction\` needs.
  `interface PlanInput`

- **roleOfKind** (function) — Role of an anatomy entity kind for the composer.
  `function roleOfKind(kind: string): ElementRole`

- **reimplementationTemplate** (function) — Built-in fBox instrument template that approximates a sound source, from its name and description.
  `function reimplementationTemplate(text: string): string`

- **referencedNames** (function) — Identifier references of a C fragment, without field accesses, locals, parameters or keywords.
  `function referencedNames(text: string, knownTypes: ReadonlySet<string>, params: readonly string[] = []):`

- **planExtraction** (function) — Compute the extraction plan of one entity. Deterministic for the same inputs.
  `function planExtraction(input: PlanInput): ExtractionPlan`

- **mergeRanges** (function) — Merge overlapping / adjacent line ranges.
  `function mergeRanges(rs: Array<[number, number]>): Array<[number, number]>`

- **proposeReimplementation** (function) — The fBox-native replacement the composer proposes for a role (no code of the original is used).
  `function proposeReimplementation(role: ElementRole, entity: Pick<Entity, 'name' | 'summary'>, widgetScreenId: string | null): ReimplementationProposal`

### packages/composer/src/fetables.ts

- **FE\_FS** (const) — The rate the engines were designed at, and the only rate this port writes.
  `const FE_FS`

- **FE\_CTL** (const) — Samples per control tick (a block).
  `const FE_CTL`

- **pyRound** (function) — Python 3 round(): half to even.
  `function pyRound(x: number): number`

- **feTables** (function) — The tables as numbers (for tests and the host-side harness).
  `function feTables(fs = FE_FS):`

- **feTablesHeader** (function) — fe\_tables.h exactly as \`gen\_engine\_tables.py fe\_tables.h\` writes it at 44.1 kHz.
  `function feTablesHeader(fs = FE_FS): string`

### packages/composer/src/index.ts

- **PACKAGE** (const) — Package name (for logs and registration origins).
  `const PACKAGE`

### packages/composer/src/licence.ts

- **licenceFamily** (function) — Family of a licence string (SPDX id, SPDX expression or free text such as "all rights reserved (text)").
  `function licenceFamily(licence: string | null | undefined): LicenceFamily`

- **reusableFamily** (function) — True when the family's terms allow copying the code into another firmware at all.
  `function reusableFamily(f: LicenceFamily): boolean`

- **PLATFORM\_LICENCES** (const) — Licence of the fBox platform files every composed firmware links (build-feasibility.md §6 row A).
  `const PLATFORM_LICENCES: ReadonlyArray<{ licence: string; scope: string }>`

- **LicenceCombination** (interface) — Combined outcome of a set of licences.
  `interface LicenceCombination`

- **combineLicences** (function) — Combine element licences with the platform's. Rules (docs/licenses.md §4): - any GPL-3.0 element makes the whole firmware GPL-3.0 (MPL-2.0 platform files may be combined under MPL §3.3); - proprietary / "all rights reserved" / unknown terms cannot be combined: blocking, alternatives named; - GPL-2.0-only cannot be combined with GPL-3.0 or Apache-2.0 code; - fonts under OFL-1.1 may be bundled with software of any licence (the font keeps its licence).
  `function combineLicences(items: ReadonlyArray<{ element: string; licence: string | null }>, opts: { includePlatform?: boolean } = {}): LicenceCombination`

- **spdxOf** (function) — Normalise "GPL-3.0-only WITH … exception" etc. to the SPDX-ish id used in project.licenses.
  `function spdxOf(licence: string | null): string`

- **licenceFromDocs** (function) — Licence of a file from the tree's licensing documents (LICENSING.md / CREDITS.md lines naming the file), for files without a header (generated fonts, tables). Returns null when no line names the file and a licence.
  `function licenceFromDocs(path: string, docs: ReadonlyArray<{ path: string; text: string }>):`

### packages/composer/src/local-host.ts

- **createLocalHost** (function) — A host for one project directory; \`cacheRoot\` holds cacheDir(name) folders, \`resourcesDir\` may be empty.
  `function createLocalHost(projectDir: string, project: Project, opts: { cacheRoot: string; userDataDir?: string; resourcesDir?: string; log?: (level: string, scope: string, message: string) => void }): HostServices &`

### packages/composer/src/model.ts

- **EntityParamLike** (interface) — A parameter an element exposes (from the anatomy entity: name, range, default as written).
  `interface EntityParamLike`

- **COMPOSER\_SCHEMA** (const) — Version of the persisted composition layout (\`project.settings\['composer'\]\`).
  `const COMPOSER_SCHEMA`

- **COMPOSER\_SETTINGS\_KEY** (const) — Settings key of the composition in the project document.
  `const COMPOSER_SETTINGS_KEY`

- **COMPOSER\_SRC\_DIR** (const) — Directory (project-relative) of the generated adapters and the composer host: compiled by the SDK.
  `const COMPOSER_SRC_DIR`

- **COMPOSER\_COPY\_DIR** (const) — Directory (project-relative) of the byte-identical upstream copies: NOT compiled directly (outside src/).
  `const COMPOSER_COPY_DIR`

- **Verdict** (type) — Portability verdict of an element. portable everything it uses is inside the copied closure or available on the fBox target as is adaptable it can be reused, but adapters are needed (listed in the plan) reimplement it cannot be reused legitimately or technically (no source, licence, closed library): an fBox-native reimplementation is proposed blocked neither reuse nor reimplementation is possible here; \`reasons\` says exactly why
  `type Verdict`

- **VERDICT\_ORDER** (const) — The verdicts from best to worst.
  `const VERDICT_ORDER: readonly Verdict[]`

- **ElementRole** (type) — What an element is for the composer (from the anatomy entity kind or the widget study).
  `type ElementRole`

- **ElementMode** (type) — How a selected element enters the project: copied source behind an adapter, an editable canvas component, or an fBox-native reimplementation.
  `type ElementMode`

- **PlanMember** (interface) — One definition of the copied closure.
  `interface PlanMember`

- **RequirementCategory** (type) — Category of a host requirement (what kind of adapter satisfies it).
  `type RequirementCategory`

- **HostRequirement** (interface) — Something the element uses that it does not bring with it.
  `interface HostRequirement`

- **PlanFile** (interface) — A file the plan copies (or only reads facts from).
  `interface PlanFile`

- **AdapterNeed** (interface) — An adapter the element needs before it can run on the fBox target.
  `interface AdapterNeed`

- **PlanLicences** (interface) — Licence consequences of copying the element.
  `interface PlanLicences`

- **PlanBudget** (interface) — Static resource estimate of the element (inferred from source facts; replaced by measurements after a build).
  `interface PlanBudget`

- **ReimplementationProposal** (interface) — A proposed fBox-native replacement (no code of the original copied).
  `interface ReimplementationProposal`

- **ExtractionPlan** (interface) — The result of \`composer.plan\`: everything it takes to lift one element out of a firmware.
  `interface ExtractionPlan`

- **LicenceFamily** (type) — Licence families the compatibility rules work on.
  `type LicenceFamily`

- **CompositionElement** (const) — One element picked for the composition.
  `const CompositionElement`

- **ConflictResolution** (const) — A resolution the user picked for a conflict.
  `const ConflictResolution`

- **ComposerSettings** (const) — The persisted composition.
  `const ComposerSettings`

- **readComposition** (function) — The composition of a project (defaults when none was saved; invalid data is reported, not silently dropped).
  `function readComposition(settings: Record<string, unknown> | undefined):`

- **Conflict** (interface) — One finding of \`composer.analyze\`.
  `interface Conflict`

- **ControlAssignment** (interface) — One row of the control-assignment table (FM-1 control → what it does in the composition).
  `interface ControlAssignment`

- **CompositionBudget** (interface) — Budget totals of a composition against the hardware profile (unknown profile facts stay null).
  `interface CompositionBudget`

- **CompositionAnalysis** (interface) — Result of \`composer.analyze\`.
  `interface CompositionAnalysis`

- **VerificationCheck** (interface) — One check of \`composer.verify\` (component or integration level), with the numbers it rests on.
  `interface VerificationCheck`

### packages/composer/src/node.ts

- **IndexEntry** (interface) — One analysis of the anatomy cache index (the fields the composer reads).
  `interface IndexEntry`

- **AnatomyLike** (interface) — What the composer needs of the anatomy service (the app passes its AnatomyService).
  `interface AnatomyLike`

- **ComposerOptions** (interface) — Options of {@link registerComposerTools}.
  `interface ComposerOptions`

- **FirmwareInfo** (interface) — Compact firmware summary the composer works with.
  `interface FirmwareInfo`

- **ComposerService** (class) — The composer service: plans, composition, generation, copying, reimplementation and verification.
  `class ComposerService`

- **composerTools** (function) — The composer.\* tool definitions bound to a service.
  `function composerTools(s: ComposerService): ToolDef[]`

- **registerComposerTools** (function) — Register the composer.\* tools; returns the service.
  `function registerComposerTools(registry: ToolRegistry, host: HostServices, options: ComposerOptions = {}): ComposerService`

### packages/composer/src/starters.ts

- **STARTER\_TEMPLATES** (const) — Offline starter catalogue. These are native designs, not copied engines or recovered firmware.
  `const STARTER_TEMPLATES`

- **createStarterProject** (function) — Create a complete independent project; all graphs, widgets and control bindings remain editable.
  `function createStarterProject(templateId: string, name: string): Project`

- **createStudioDemo** (function) — Complete native demo: playable DSP, parameter mappings, screen flow and animated transitions.
  `function createStudioDemo(name='fBox studio demo'):Project`

- **inspectStarterProject** (function) — Dissect the current editable design, including any edits made since template creation.
  `function inspectStarterProject(project: Project)`

### packages/composer/src/ui.tsx

- **composerCss** (const) — Stylesheet of the composer panels (injected once by the shell).
  `const composerCss`

- **DRAG\_TYPE** (const) — Drag payload of an element (dataTransfer type).
  `const DRAG_TYPE`

- **verdictTone** (function) — Badge tone of a portability verdict.
  `function verdictTone(v: string | null | undefined): BadgeTone`

- **verdictTitle** (function) — One-line meaning of a verdict, for tooltips.
  `function verdictTitle(v: string | null | undefined): string`

- **ElementCard** (function) — One extractable element: name, kind, licence and verdict badges; draggable onto the board.
  `function ElementCard({ el, firmwareKey, selected, onSelect, onAdd }: { el: ElementRow; firmwareKey: string; selected?: boolean; onSelect?: () => void; onAdd?: () => void })`

- **ConflictRow** (function) — A conflict with its one-click resolutions.
  `function ConflictRow({ c, onResolve }: { c: Conflict; onResolve: (action: string, value?: string | number) => void })`

- **BudgetView** (function) — Budget impact bars (estimates are inferred until a build measures them).
  `function BudgetView({ b }: { b: AnalyzeResult['budget'] })`

- **OriginalField** (function) — The original firmware package a source element is regression-tested against (Enter saves).
  `function OriginalField({ element, onSave }: { element: CompositionElement; onSave: (path: string) => void })`

- **ComposerPanel** (function) — Composer board: favourites, element browser, composition with conflicts, licences, budget and verification.
  `function ComposerPanel()`

- **ComposeTab** (function) — Workbench tab "Compose": the firmware's extractable elements with "Add to composition".
  `function ComposeTab({ firmwareId }: { firmwareId: string })`

- **registerComposerUi** (function) — Register the composer board (deployment workspace, centre) and the Firmware Workbench tab "Compose".
  `function registerComposerUi(): void`

### packages/composer/src/verify-run.ts

- **NOTE\_SCRIPT** (const) — The MIDI script every audio check plays: C4 held 0.8 s.
  `const NOTE_SCRIPT`

- **ENVIRONMENT\_CODES** (const) — Tool error codes that mean "this installation cannot build / emulate", not "the composition is wrong".
  `const ENVIRONMENT_CODES`

- **SCREEN\_KEY** (const) — Panel key the screen regression holds (key.07 = C4 at octave 0).
  `const SCREEN_KEY`

- **TOLERANCES** (const) — Tolerances (explicit, recorded with every result).
  `const TOLERANCES`

- **runVerification** (function) — Run the checks; returns the summary, the checks and (record) where the record and the project tests went.
  `async function runVerification(s: ComposerService, opts: { ids?: string[]; elements?: string[]; levels?: Array<'component' | 'integration' | 'regression'>; record?: boolean; build?: boolean }, ctx: ToolContext): Promise<Record<string, unkno`

### packages/composer/src/verify.ts

- **findZig** (function) — Locate zig: an explicit path, FM1BOX\_ZIG, the managed toolchain roots, or the development cache.
  `function findZig(candidates: Array<string | null | undefined>): string | null`

- **compileWasi** (function) — Compile C sources to a wasm32-wasi module (freestanding host test: nothing runs natively).
  `function compileWasi(zig: string, sources: string[], includeDirs: string[], out: string, opts: { timeoutMs?: number; defines?: string[]; signal?: AbortSignal } = {}): Promise<{ ok: boolean; log: string; ms: number }>`

- **runWasi** (function) — Run a WASI module with no filesystem access; returns stdout.
  `async function runWasi(wasmPath: string, stdoutPath: string, args: string[] = ['test']): Promise<{ exitCode: number; stdout: string; ms: number }>`

- **decodePng** (function) — Decoded 8-bit RGB(A) PNG (non-interlaced), as RGB bytes.
  `function decodePng(buf: Uint8Array):`

- **compareImages** (function) — Pixel comparison of two same-size RGB images: equal pixels, ratio, the bounding box of the differences.
  `function compareImages(a: { width: number; height: number; rgb: Uint8Array }, b: { width: number; height: number; rgb: Uint8Array }, region?: { x: number; y: number; w: number; h: number }):`

- **litPixels** (function) — Number of non-black pixels of an RGB image.
  `function litPixels(img: { rgb: Uint8Array }): number`

- **decodeWav** (function) — Decode a PCM16 / float32 WAV into per-channel float arrays.
  `function decodeWav(buf: Uint8Array):`

- **DEV\_SYSTEM\_DIR** (const) — The \`system\` directory of a development checkout (packages/composer/src → ../../..); only a fallback for locating tools.
  `const DEV_SYSTEM_DIR`

### packages/composer/src/world.ts

- **AdapterTemplate** (interface) — An adapter the composer can generate, and the host names it provides.
  `interface AdapterTemplate`

- **ADAPTER\_LIBRARY** (const) — Adapters the generator in adapters.ts implements.
  `const ADAPTER_LIBRARY: readonly AdapterTemplate[]`

- **C\_RESERVED** (const) — Names that are part of C itself (keywords, builtin types, preprocessor operators): never host requirements.
  `const C_RESERVED`

- **C\_TYPE\_WORDS** (const) — Builtin type keywords (declaration heuristics).
  `const C_TYPE_WORDS`

- **NameClass** (interface) — Classification of an external name used by an element: category, the adapter that satisfies it (or null) and a note.
  `interface NameClass`

- **classifyExternal** (function) — Classify a name the element uses but does not bring with it. \`world\` is the anatomy API world of the firmware; \`definedIn\` is the role of the boundary file that defines it in the original, when it is in the tree.
  `function classifyExternal(name: string, world: string, definedIn: { role: string; path: string } | null): NameClass`

- **mapControlName** (function) — Map a firmware's control constant (BTN\_OCT\_DOWN, ENC\_KNOB1, EN\_K1, KEY(3), …) to an FM-1 hardware-profile control id by name. Inferred: the constants' values are not compared with the profile's bit order.
  `function mapControlName(constant: string, controls: ReadonlyArray<{ id: string; type: string; label: string }>): string | null`

## @fm1box/docs

### packages/docs/src/StyleLibrary.tsx

- **DocumentationStyleLibrary** (function) — Manage portable documentation styles with live previews, project application and data/package exports. Style changes affect presentation only. Preview content can be replaced with any unrelated product's Markdown.
  `function DocumentationStyleLibrary()`

### packages/docs/src/app-docs.ts

- **AppToolInfo** (interface) — What the generator needs to know about one tool (a subset of ToolManifest).
  `interface AppToolInfo`

- **AppUiInfo** (interface) — Renderer registrations (only the renderer knows them; the agent path may omit them).
  `interface AppUiInfo`

- **SchemaRow** (interface) — One row of an input table derived from a JSON schema property.
  `interface SchemaRow`

- **schemaRows** (function) — Rows of an object JSON schema's properties (top level only).
  `function schemaRows(schema: unknown): SchemaRow[]`

- **generateAppReference** (function) — Application tool reference: one section per family, one entry per tool with its input table.
  `function generateAppReference(input: { tools: readonly AppToolInfo[]; ui?: AppUiInfo; appVersion?: string }): string`

- **generateAppHotkeys** (function) — Keyboard shortcuts of the app, one section per command group (rendered best in the hotkeys style).
  `function generateAppHotkeys(input: { commands: AppUiInfo['commands']; appVersion?: string }): string`

### packages/docs/src/blocks.tsx

- **RenderMode** (type) — How a style is being shown: interactive inside the app, or static markup for export / print.
  `type RenderMode`

- **DocRenderEnv** (interface) — Rendering environment shared by every block of one document.
  `interface DocRenderEnv`

- **DocEnvContext** (const) — Context carrying the DocRenderEnv down to nested blocks.
  `const DocEnvContext`

- **useDocEnv** (const) — Read the current DocRenderEnv.
  `const useDocEnv`

- **DocLink** (function) — Inline link that never navigates the app window.
  `function DocLink({ href, children, className, title }: { href: string; children: ReactNode; className?: string; title?: string })`

- **DocImage** (function) — Image resolved through the environment; unresolvable images show their alt text.
  `function DocImage({ src, alt, className }: { src: string; alt: string; className?: string })`

- **Inlines** (function) — Render inline nodes.
  `function Inlines({ nodes }: { nodes: readonly Inline[] })`

- **Blocks** (function) — Render blocks. \`number\` can prefix heading text (e.g. "2.3") by heading id.
  `function Blocks({ blocks, number, headingOffset = 0 }: { blocks: readonly Block[]; number?: (id: string) => string | undefined; headingOffset?: number })`

### packages/docs/src/coverage.ts

- **Token** (interface) — A lexical token.
  `interface Token`

- **tokenize** (function) — Tokenize TypeScript / TSX source. Never throws: unterminated constructs end at end of line / file.
  `function tokenize(src: string): Token[]`

- **DocComment** (interface) — Parsed JSDoc / TSDoc comment.
  `interface DocComment`

- **parseDocComment** (function) — Parse a \`/\*\* … \*\\/\` comment into summary, full text and tags.
  `function parseDocComment(raw: string): DocComment`

- **ApiSymbol** (interface) — An exported symbol of a module.
  `interface ApiSymbol`

- **extractApi** (function) — Exported symbols of a TypeScript module with their doc comments. Re-exports (\`export … from\`) are skipped.
  `function extractApi(src: string): ApiSymbol[]`

- **ToolSource** (interface) — A tool definition found in source.
  `interface ToolSource`

- **extractTools** (function) — Tool definitions: object literals with \`name: 'family.verb'\` and a \`family:\` key.
  `function extractTools(src: string): ToolSource[]`

- **ControlSource** (interface) — A JSX control and whether it carries a tooltip / accessible name.
  `interface ControlSource`

- **extractControls** (function) — JSX controls in a TSX source (inside code only; matches in strings and comments are ignored).
  `function extractControls(src: string): ControlSource[]`

- **apiDocsToMarkdown** (function) — Render API docs of one package as markdown (used for the bundled reference).
  `function apiDocsToMarkdown(pkg: string, modules: { file: string; symbols: ApiSymbol[] }[]): string`

### packages/docs/src/export.tsx

- **ExportOptions** (interface) — Options for {@link renderDocHtml}.
  `interface ExportOptions`

- **renderDocMarkup** (function) — Render only the style's markup (no page wrapper). Throws when the style id is unknown.
  `function renderDocMarkup(doc: DocModel, styleId: string, opts: ExportOptions = {}): string`

- **renderDocHtml** (function) — A complete, self-contained HTML page for the document in the given style (default: the kind's default).
  `function renderDocHtml(doc: DocModel, styleId: string = defaultStyleFor(doc.kind), opts: ExportOptions = {}): string`

### packages/docs/src/howto.ts

- **NavStep** (interface) — One navigation step along a flow edge.
  `interface NavStep`

- **HowTo** (interface) — A derived how-to guide.
  `interface HowTo`

- **controlName** (function) — Human name of a hardware control: its label, plus "encoder N" for encoders (1-based).
  `function controlName(profile: HardwareProfile | null, id: string): string`

- **describeTrigger** (function) — Imperative phrase for a trigger ("press EDIT", "turn KNOB1 (encoder 3) clockwise", "wait 2 s").
  `function describeTrigger(t: Trigger, profile: HardwareProfile | null): string`

- **shortestPaths** (function) — Shortest navigation path from the flow's initial screen to every reachable screen.
  `function shortestPaths(project: Project, profile: HardwareProfile | null): Map<string, NavStep[]>`

- **describeMapping** (function) — Action wording of a control mapping ("change Cutoff", "open the Filter page").
  `function describeMapping(m: ControlMapping, project: Project): string`

- **mappingGesture** (function) — Gesture for a mapping's control and event ("turn KNOB2 (encoder 4)", "press PLAY").
  `function mappingGesture(m: ControlMapping, profile: HardwareProfile | null): string`

- **deriveHowTos** (function) — Derive every how-to guide: one per screen (how to reach it) and one per control mapping.
  `function deriveHowTos(project: Project, profile: HardwareProfile | null): HowTo[]`

- **navigationRows** (function) — Flow edges as navigation-map rows (from, gesture, to, condition), in project order.
  `function navigationRows(project: Project, profile: HardwareProfile | null):`

### packages/docs/src/index.ts

- **PACKAGE** (const) — Package id.
  `const PACKAGE`

### packages/docs/src/markdown.ts

- **Inline** (type) — Inline node of the markdown AST.
  `type Inline`

- **ListItem** (interface) — One item of a list: its own blocks plus an optional task checkbox state.
  `interface ListItem`

- **Block** (type) — Block node of the markdown AST.
  `type Block`

- **MdDocument** (interface) — A parsed markdown document.
  `interface MdDocument`

- **safeLinkHref** (function) — Returns the link target when it is allowed (https:, fm1box:, or a same-document \#anchor), else null. Control and zero-width characters are removed before the scheme check so \`java\\tscript:\` cannot slip through.
  `function safeLinkHref(raw: string): string | null`

- **safeImageSrc** (function) — Returns the image source when it is local: a relative path inside the document's folder (no scheme, no leading slash, no \`..\`) or an inline raster data URI. Remote images are never loaded.
  `function safeImageSrc(raw: string): string | null`

- **decodeEntities** (function) — Decode the common named and all numeric character references (used for text and before URL checks).
  `function decodeEntities(s: string): string`

- **escapeHtml** (function) — Escape text for HTML element content and attribute values.
  `function escapeHtml(s: string): string`

- **slugify** (function) — GitHub-style slug: lower case, punctuation removed, spaces to dashes. Never empty.
  `function slugify(text: string): string`

- **parseInlines** (function) — Parse inline markdown into an inline AST. Never throws; malformed markup stays literal text.
  `function parseInlines(src: string, depth = 0): Inline[]`

- **inlineText** (function) — Plain text of inline nodes (markup removed).
  `function inlineText(nodes: readonly Inline[]): string`

- **splitFrontMatter** (function) — Split a leading \`---\` front-matter block (simple \`key: value\` lines) from the body.
  `function splitFrontMatter(markdown: string):`

- **parseMarkdown** (function) — Parse markdown into front-matter + block AST. Pure and total: it never throws on any input.
  `function parseMarkdown(markdown: string): MdDocument`

- **outlineOf** (function) — Headings of a block list (document outline), depth-first, including headings nested in quotes.
  `function outlineOf(blocks: readonly Block[], maxLevel = 3):`

- **blocksText** (function) — Plain text of blocks (for search indexes and summaries).
  `function blocksText(blocks: readonly Block[]): string`

- **HtmlOptions** (interface) — Options for the HTML string renderer.
  `interface HtmlOptions`

- **inlinesToHtml** (function) — Render inline nodes to an escaped HTML string.
  `function inlinesToHtml(nodes: readonly Inline[], opts: HtmlOptions = {}): string`

- **resolveImageSrc** (function) — Resolve an image source for output: inline data URIs pass, relative paths go through the resolver.
  `function resolveImageSrc(src: string, resolve?: (src: string) => string | null): string | null`

- **blocksToHtml** (function) — Render blocks to an escaped HTML string.
  `function blocksToHtml(blocks: readonly Block[], opts: HtmlOptions = {}): string`

- **markdownToHtml** (function) — Convenience: markdown → escaped HTML fragment.
  `function markdownToHtml(markdown: string, opts: HtmlOptions = {}): string`

### packages/docs/src/mdutil.ts

- **mdEsc** (function) — Escape text so it renders literally inside markdown (and inside a table cell).
  `function mdEsc(text: unknown): string`

- **mdCode** (function) — Inline code span that survives backticks in the content.
  `function mdCode(text: unknown): string`

- **mdTable** (function) — A GFM table. Cells are already-formatted markdown (escape data with mdEsc first).
  `function mdTable(head: readonly string[], rows: readonly (readonly string[])[]): string`

- **frontMatter** (function) — Front-matter block from defined values only.
  `function frontMatter(fields: Record<string, string | number | undefined | null>): string`

- **dotDate** (function) — "YYYY.MM.DD" from an ISO timestamp (UTC date; deterministic), or '' when unparseable.
  `function dotDate(iso: string | undefined | null): string`

- **mdJoin** (function) — Join markdown parts with blank lines, dropping empty ones.
  `function mdJoin(parts: readonly (string | null | undefined | false)[]): string`

- **fileSlug** (function) — Lower-case kebab slug for file names.
  `function fileSlug(text: string): string`

### packages/docs/src/model.ts

- **DocKind** (type) — Kinds of document the generators produce and the styles declare support for.
  `type DocKind`

- **DOC\_KINDS** (const) — Every document kind, in menu order.
  `const DOC_KINDS: readonly DocKind[]`

- **DocItem** (interface) — One feature / change / entry row.
  `interface DocItem`

- **DocGroup** (interface) — An H2 section (or a changelog area).
  `interface DocGroup`

- **DocRelease** (interface) — A changelog release in the document model.
  `interface DocRelease`

- **DocModel** (interface) — The style-independent document.
  `interface DocModel`

- **firstSentence** (function) — First sentence (or the whole string when short), at most \`max\` characters, never mid-word.
  `function firstSentence(text: string, max = 72): string`

- **splitEntry** (function) — Split an entry into a name and a description: "\*\*Name\*\* — desc", "Name: desc", "Name — desc".
  `function splitEntry(inline: readonly Inline[]):`

- **shortName** (function) — A short name for a free-text entry: the phrase before the first clause break (2–7 words), else its first words.
  `function shortName(text: string): string`

- **summaryRest** (function) — The part of a summary that the title does not already say (for one-line row descriptions).
  `function summaryRest(item: { title: string; summary: string }): string`

- **buildDocModel** (function) — Build the model from a product / generated markdown document.
  `function buildDocModel(markdown: string, opts: { id?: string; kind?: DocKind; title?: string } = {}): DocModel`

- **inferKind** (function) — Kind from front-matter \`kind:\`, the document id, or the presence of changelog release headings.
  `function inferKind(markdown: string, id?: string): DocKind`

- **areaTitle** (function) — Human title for a changelog area prefix.
  `function areaTitle(area: string): string`

- **buildChangelogModel** (function) — Build the model of a changelog (docs/changelog.md conventions, see @fm1box/editor changelog.ts).
  `function buildChangelogModel(markdown: string, opts: { id?: string; title?: string } = {}): DocModel`

- **DocFilter** (interface) — Filter options shared by every viewer.
  `interface DocFilter`

- **itemMatches** (function) — True when an item matches every term of the query.
  `function itemMatches(item: DocItem, terms: readonly string[]): boolean`

- **queryTerms** (const) — Split a search query into lower-case terms.
  `const queryTerms`

- **filterDoc** (function) — Narrow a model (search, version, group). The result is still a complete model, so every style shows the same filtered content. Groups without matching items are dropped only when a filter is active.
  `function filterDoc(doc: DocModel, f: DocFilter): DocModel`

- **docCounts** (function) — Counts used by headers ("140 FEATURES IN 14 GROUPS").
  `function docCounts(doc: DocModel):`

### packages/docs/src/node.ts

- **saveDocProfile** (function) — Persist a reusable style without executable CSS, scripts or external assets.
  `function saveDocProfile(host:HostServices,input:unknown):DocProfile`

- **DocsToolOptions** (interface) — Options for registerDocsTools (tests inject fakes).
  `interface DocsToolOptions`

- **registerDocsTools** (function) — Register the documentation tools.
  `function registerDocsTools(registry: ToolRegistry, host: HostServices, opts: DocsToolOptions = {}): void`

### packages/docs/src/paths.ts

- **normalizePath** (function) — Normalise separators, collapse \`.\` / \`..\` segments; returns null when \`..\` escapes the root of the path.
  `function normalizePath(p: string): string | null`

- **isAbsolutePath** (function) — True for an absolute Windows (\`C:\\…\`, \`\\\\server\\…\`) or POSIX (\`/…\`) path.
  `function isAbsolutePath(p: string): boolean`

- **isInsideRoot** (function) — True when \`child\` is \`root\` itself or inside it (case-insensitive for Windows drive paths).
  `function isInsideRoot(child: string, root: string): boolean`

- **safeExportName** (function) — Safe file name for an export: letters, digits, dot, dash, underscore and space only.
  `function safeExportName(name: string, ext: 'html' | 'md' | 'pdf'): string`

- **validateExportPath** (function) — Validate a requested export path: absolute, with the expected extension, no traversal, inside one of the approved roots. Returns the normalised path or an error message.
  `function validateExportPath(path: string, roots: readonly string[], ext: 'html' | 'md' | 'pdf'):`

### packages/docs/src/portable.tsx

- **DocumentationOptions** (interface) — _undocumented_
  `interface DocumentationOptions`

- **createDocumentationViewer** (function) — Mount documentation for any product; returns update, exportHtml and destroy lifecycle methods.
  `function createDocumentationViewer(element:HTMLElement,initial:DocumentationOptions)`

- **buildDocModel** (const) — _undocumented_
  `buildDocModel`

- **registerDocProfile** (const) — _undocumented_
  `registerDocProfile`

- **listDocStyles** (const) — _undocumented_
  `listDocStyles`

- **DocProfile** (const) — _undocumented_
  `DocProfile`

### packages/docs/src/profiles.ts

- **DOC\_PROFILE\_BASES** (const) — Built-in style ids an imported profile can use as its layout; order is the order shown in the style editor.
  `const DOC_PROFILE_BASES`

- **DocProfile** (const) — _undocumented_
  `const DocProfile`

- **assimilateDocProfile** (function) — Infer a reusable presentation profile from document headings and constrained CSS tokens. The layout is chosen from the text: keycap/hotkey wording → \`hotkeys\`; collapsible or feature-index wording → \`feature-index\`; "learn" pages or numbered chapters/lessons/steps → \`skiff-learn\`; four or more headings → \`pdf-manual\`; otherwise \`readable\`.
  `function assimilateDocProfile(id:string,name:string,sourceUrl:string,text:string):DocProfile`

### packages/docs/src/project.ts

- **ProjectDocKind** (type) — Kinds of project document the generator can produce.
  `type ProjectDocKind`

- **PROJECT\_DOC\_KINDS** (const) — All project document kinds, in UI order.
  `const PROJECT_DOC_KINDS: readonly ProjectDocKind[]`

- **HistoryEntry** (interface) — One line of \`.fm1box/history.jsonl\`.
  `interface HistoryEntry`

- **BudgetSummaryLike** (interface) — Compact budget as returned by the \`budget.report\` tool (fields used here only).
  `interface BudgetSummaryLike`

- **ProjectDocInput** (interface) — Everything the generators read.
  `interface ProjectDocInput`

- **GeneratedDoc** (interface) — A generated document.
  `interface GeneratedDoc`

- **taglineOf** (function) — First sentence of the description, or a factual default tagline.
  `function taglineOf(p: Project): string`

- **HeadlineFeature** (interface) — A headline feature candidate for the pitch / firmware page.
  `interface HeadlineFeature`

- **headlineFeatures** (function) — Rank the project's headline features deterministically (score descending, then title) and keep 3–6. Scores reward what a player notices first: playable instruments, screens, hands-on control, motion.
  `function headlineFeatures(p: Project, budget?: BudgetSummaryLike | null): HeadlineFeature[]`

- **historySessions** (function) — Group history entries into sessions (a gap of more than 30 minutes starts a new session).
  `function historySessions(history: readonly HistoryEntry[]):`

- **generateProjectDoc** (function) — Generate one project document.
  `function generateProjectDoc(kind: ProjectDocKind, input: ProjectDocInput): GeneratedDoc`

### packages/docs/src/styles.tsx

- **registerDocProfile** (function) — Register a validated data-only custom style in either the renderer or HTML exporter.
  `function registerDocProfile(input:unknown):void`

- **DocStyleProps** (interface) — Props every style component receives.
  `interface DocStyleProps`

- **DocStyle** (interface) — A registered documentation style.
  `interface DocStyle`

- **registerDocStyle** (function) — Register (or replace) a documentation style.
  `function registerDocStyle(style: DocStyle): void`

- **listDocStyles** (function) — All registered styles in registration order.
  `function listDocStyles(): DocStyle[]`

- **getDocStyle** (function) — One style by id.
  `function getDocStyle(id: string): DocStyle | undefined`

- **defaultStyleFor** (function) — The style a document kind opens in by default (the changelog opens in the ledger, OP-11).
  `function defaultStyleFor(kind: DocKind): string`

- **BASE\_CSS** (const) — Shared base stylesheet (every exported page includes it).
  `const BASE_CSS`

- **FirmwareCardMedia** (interface) — What the firmware hub can tell this style about a firmware it names: the maker's cached hero, logo and accent colour (raster data URIs, in the app only — exported files never embed maker imagery) and a credit with the source.
  `interface FirmwareCardMedia`

### packages/docs/src/ui.tsx

- **DocSource** (interface) — Source of a document for the docs.\* tools (mirrors the zod schema in node.ts).
  `interface DocSource`

- **uiInfo** (function) — Renderer registrations for the app reference (only the renderer knows them).
  `function uiInfo()`

- **openDocLink** (function) — Handle a link clicked inside a document: https → system browser, fm1box: → an app action.
  `function openDocLink(href: string): void`

- **DocViewProps** (interface) — Props of DocView.
  `interface DocViewProps`

- **DocView** (function) — Interactive viewer: style switcher, search, version filter, outline, copy and export.
  `function DocView({ doc, source, images, toolbarStart, toolbarEnd, status, testId, outline = true }: DocViewProps)`

- **ChangelogViewer** (function) — The product changelog, ledger style by default; refreshes when docs/changelog.md changes.
  `function ChangelogViewer()`

- **DocsBrowser** (function) — Every product document plus the generated app reference / hotkeys / API reference, in any style.
  `function DocsBrowser({ props }: { props?: { doc?: string } })`

- **DocsPanel** (function) — Dock panel "docs.viewer": the documentation browser, loaded only while its tab is visible.
  `function DocsPanel()`

- **lineDiff** (function) — Line diff (LCS) for the polish preview.
  `function lineDiff(a: string, b: string):`

- **ProjectDocsPanel** (function) — Dock panel "docs.project": the open project's generated documentation.
  `function ProjectDocsPanel()`

- **registerDocsUi** (function) — Register the docs dialogs, panels and commands.
  `function registerDocsUi(): void`

- **docsCss** (const) — Stylesheet of the docs package: every style's CSS plus the viewer chrome.
  `const docsCss`

## @fm1box/editor

### packages/editor/src/actions.ts

- **CommandDef** (interface) — A palette command, optionally bound to keys (then it is also a shortcut). \`run\` errors are logged, never thrown to the caller.
  `interface CommandDef`

- **ShortcutDef** (type) — A {@link CommandDef} whose \`keys\` are required (key syntax in the module overview).
  `type ShortcutDef`

- **normalizeCombo** (function) — Canonical form: modifiers in fixed order, then the key, e.g. "Ctrl+Shift+Z".
  `function normalizeCombo(combo: string): string`

- **comboFromEvent** (function) — Canonical combo for a keyboard event ('' for a bare modifier press).
  `function comboFromEvent(e: KeyboardEvent): string`

- **formatKeys** (function) — Human-readable form for menus and the cheat sheet ("Ctrl+Shift+Z" / "⇧⌘Z").
  `function formatKeys(combo: string): string`

- **registerCommand** (function) — Register (or replace) a command. Returns an unregister function.
  `function registerCommand(def: CommandDef): () => void`

- **registerShortcut** (function) — Register a keyboard shortcut (a command with keys). Returns an unregister function.
  `function registerShortcut(def: ShortcutDef): () => void`

- **getCommand** (function) — The current definition registered under \`id\`, or undefined.
  `function getCommand(id: string): CommandDef | undefined`

- **listCommands** (function) — All commands in registration order.
  `function listCommands(): CommandDef[]`

- **listShortcuts** (function) — Commands that have at least one key combination.
  `function listShortcuts(): ShortcutDef[]`

- **isCommandEnabled** (function) — Evaluate the command's \`when\` predicate (true when absent). A throwing predicate counts as disabled.
  `function isCommandEnabled(def: CommandDef): boolean`

- **runCommand** (function) — Run a command by id. Returns false when it is unknown or disabled. Errors are reported, never thrown.
  `function runCommand(id: string): boolean`

- **isEditableTarget** (function) — True when keystrokes belong to the focused element (typing), so plain shortcuts must stay out of the way.
  `function isEditableTarget(target: EventTarget | null): boolean`

- **dispatchShortcut** (function) — Find and run the shortcut for a keydown event. Returns true when one ran (the event is then consumed).
  `function dispatchShortcut(e: KeyboardEvent): boolean`

- **installShortcutListener** (function) — Installed once by the application shell.
  `function installShortcutListener(target: Window | HTMLElement = window): () => void`

- **subscribeCommands** (function) — Listen for command (un)registrations; returns the unsubscribe function. Pair with {@link getCommandsVersion} in \`useSyncExternalStore\`.
  `function subscribeCommands(cb: () => void): () => void`

- **getCommandsVersion** (function) — Counter that increments on every registry change (a cheap snapshot for \`useSyncExternalStore\`).
  `function getCommandsVersion(): number`

### packages/editor/src/changelog.ts

- **InlineToken** (type) — One run of inline markup. \`link\` tokens only ever carry https: or fm1box: URLs (others are demoted to text).
  `type InlineToken`

- **ChangelogItem** (interface) — One change bullet of a release (continuation lines joined with a space).
  `interface ChangelogItem`

- **ChangelogRelease** (interface) — One \`\#\# \<version\> — \<date\>\` block of the changelog.
  `interface ChangelogRelease`

- **Changelog** (interface) — Parsed changelog document (see {@link parseChangelog}); releases are in file order (newest first by convention).
  `interface Changelog`

- **parseInline** (function) — Tokenise inline markup (\`code\`, \*\*bold\*\*, \*em\*, \[text\](url)); no nesting. Adjacent text runs are merged and empty tokens dropped. Links to anything other than https: / fm1box: become plain text (no javascript:, file: or http: links can reach the renderer).
  `function parseInline(src: string): InlineToken[]`

- **inlineText** (const) — Plain text of inline tokens (markup and link URLs dropped).
  `const inlineText`

- **parseChangelog** (function) — Parse changelog markdown (conventions in the module overview). Never throws: malformed dates, unsafe download links and lines that fit nowhere are reported in \`warnings\` with their 1-based line number. Accepts CRLF / LF line endings.
  `function parseChangelog(markdown: string): Changelog`

- **addChangelogEntry** (function) — Add one change under the release for \`version\` (creating that release at the top when missing). Pure text → text.
  `function addChangelogEntry(markdown: string, entry: { version: string; date: string; text: string; section?: string }): string`

### packages/editor/src/extensions.tsx

- **StatusItemDef** (interface) — A status-area indicator contributed by a package (see {@link registerStatusItem}).
  `interface StatusItemDef`

- **registerStatusItem** (function) — Contribute an indicator to the status area. Render \`null\` from the component to hide it.
  `function registerStatusItem(def: StatusItemDef): void`

- **listStatusItems** (function) — Registered status items sorted by \`order\` (default 100), left to right.
  `function listStatusItems(): StatusItemDef[]`

- **PanelVisibleContext** (const) — True while the dock tab that contains the calling panel is the visible tab of its group.
  `const PanelVisibleContext`

- **usePanelVisible** (function) — React hook: false while the panel's dock tab is hidden behind another tab, so heavy panels can pause animation frames, polling or audio. True outside a dock (default context value).
  `function usePanelVisible(): boolean`

### packages/editor/src/index.ts

- **BridgeEvents** (interface) — Events pushed from the main process to the renderer.
  `interface BridgeEvents`

- **BridgeChannel** (type) — Name of a main → renderer push channel.
  `type BridgeChannel`

- **ProjectSnapshot** (interface) — Authoritative project state as returned by the \`project.get\` tool (used to (re)seed the renderer mirror).
  `interface ProjectSnapshot`

- **Fm1boxBridge** (interface) — The only API exposed to the sandboxed renderer (window.fm1box). Everything else is a tool call.
  `interface Fm1boxBridge`

- **BRIDGE\_CHANNELS** (const) — Every main → renderer push channel, as a runtime list (keep in sync with {@link BridgeEvents}). All channels travel over the single \`fm1box:event\` IPC message; this list is informational, not a filter.
  `const BRIDGE_CHANNELS: readonly BridgeChannel[]`

### packages/editor/src/primitives.tsx

- **cx** (function) — Join class names, skipping falsy parts: \`cx('fm-btn', active && 'is-active')\`.
  `function cx(...parts: (string | false | null | undefined)[]): string`

- **ButtonProps** (interface) — Props of {@link Button}: every native button attribute plus kit styling. Pass \`title\` to describe what the button does.
  `interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>`

- **Button** (function) — Text button in the kit style. Defaults to \`type="button"\` (never submits a form by accident); \`active\` sets \`aria-pressed\` for toggle buttons. \`title\` becomes the native tooltip.
  `function Button({ variant = 'default', icon, active, className, children, type, title, ...rest }: ButtonProps)`

- **NonEmptyLabel** (type) — A label type that rejects the empty string literal at compile time (\`label=""\` does not type-check). Computed strings (\`string\`) are accepted; keep them non-empty.
  `type NonEmptyLabel<L extends string>`

- **IconButtonProps** (interface) — Props of {@link IconButton}. \`label\` is REQUIRED and non-empty: an icon-only button has no visible text, so the label is its only accessible name and its tooltip. Include the shortcut when the action has one, e.g. \`\` label={\`Undo (${formatKeys('Mod+Z')})\`} \`\`.
  `interface IconButtonProps<L extends string = string> extends ButtonHTMLAttributes<HTMLButtonElement>`

- **IconButton** (function) — Square icon-only button. Renders \`aria-label={label}\` and \`title={title ?? label}\`; defaults to \`type="button"\`.
  `function IconButton<L extends string>({ label, variant = 'ghost', active, className, children, type, title, ...rest }: IconButtonProps<L>)`

- **FieldProps** (interface) — Props of {@link Field}.
  `interface FieldProps`

- **Field** (function) — Labelled form row (\`\<label\>\` wrapping the control, so the label names the control for screen readers).
  `function Field({ label, children, hint, stacked, className, title }: FieldProps)`

- **TextInputProps** (interface) — Props of {@link TextInput}: native input attributes (including \`title\`, \`aria-label\`) minus value/onChange.
  `interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>`

- **TextInput** (function) — Text field that keeps the draft locally while typing, so the surrounding panel does not re-render per key. Enter (or blur) commits via \`onCommit\` when the text changed; Escape reverts the draft and blurs (the Escape does not propagate, so it never closes an enclosing dialog).
  `function TextInput({ value, onChange, onCommit, className, onKeyDown, onBlur, title, ...rest }: TextInputProps)`

- **NumberInputProps** (interface) — Props of {@link NumberInput}. Values are clamped to \[\`min\`, \`max\`\] and rounded to \`precision\` decimals.
  `interface NumberInputProps`

- **NumberInput** (function) — Numeric field with drag-to-scrub: drag horizontally to change the value (Shift = fine, Ctrl = coarse), click to type, Arrow Up/Down to step, Enter to commit, Escape to revert.
  `function NumberInput(props: NumberInputProps)`

- **SelectOption** (interface) — One entry of a {@link Select}.
  `interface SelectOption<T extends string = string>`

- **SelectProps** (interface) — Props of {@link Select}: native select attributes (pass \`title\` / \`aria-label\`) plus typed options.
  `interface SelectProps<T extends string = string> extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>`

- **Select** (function) — Native drop-down with typed values and optional labeled option groups. Group headings cannot be selected; tooltips describe the action.
  `function Select<T extends string = string>({ value, options, onChange, className, title, ...rest }: SelectProps<T>)`

- **CheckboxProps** (interface) — Props of {@link Checkbox}: native input attributes (minus type/checked/onChange) plus an optional label.
  `interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'checked' | 'type'>`

- **Checkbox** (function) — Labelled checkbox. Tooltip: \`title\`, or the label text when the label is a plain string.
  `function Checkbox({ checked, onChange, label, className, title, ...rest }: CheckboxProps)`

- **SliderProps** (interface) — Props of {@link Slider}: native range-input attributes (\`min\`, \`max\`, \`step\`, \`title\`, \`aria-label\` …).
  `interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'type'>`

- **Slider** (function) — Native range slider in the kit style. Tooltip: \`title\`, else \`aria-label: value\`, else the current value.
  `function Slider({ value, onChange, className, title, ...rest }: SliderProps)`

- **TabItem** (interface) — One tab of {@link Tabs}. \`title\` is its tooltip (defaults to the label when that is plain text).
  `interface TabItem<T extends string = string>`

- **TabsProps** (interface) — Props of {@link Tabs}. The component is controlled: it renders \`active\` and reports clicks via \`onChange\`.
  `interface TabsProps<T extends string = string>`

- **Tabs** (function) — Horizontal tab strip with stable tab IDs and accessible selection. Renders only headers; desktop wheel navigation scrolls overflowing headers without changing selection.
  `function Tabs<T extends string = string>({ tabs, active, onChange, className, ...rest }: TabsProps<T>)`

- **SectionProps** (interface) — Props of {@link Section}.
  `interface SectionProps`

- **Section** (function) — Titled, collapsible group inside a panel or inspector. The body is unmounted (not just hidden) while collapsed. The toggle button carries \`aria-expanded\` and a "Collapse / Expand \<title\>" tooltip.
  `function Section({ title, children, actions, defaultOpen = true, collapsible = true, className, toggleTitle }: SectionProps)`

- **BadgeTone** (type) — Colour role of a {@link Badge}: ok = green, warn = amber, danger = red, accent = theme accent.
  `type BadgeTone`

- **Badge** (function) — Small inline pill for a status or count. Not interactive; give it a \`title\` when the text is abbreviated.
  `function Badge({ tone = 'default', children, title, className }: { tone?: BadgeTone; children: ReactNode; title?: string; className?: string })`

- **ConfidenceLevel** (type) — Evidence level of a fact. Accepts the project-model \`Confidence\` values and the short forms.
  `type ConfidenceLevel`

- **ConfidenceBadge** (function) — Shows how strongly a value is established. Never render inferred / unknown data without one of these.
  `function ConfidenceBadge({ level, evidence, compact }: { level: ConfidenceLevel | null | undefined; evidence?: string; compact?: boolean })`

- **ProgressBar** (function) — Progress bar (\`role="progressbar"\`, aria-valuenow in percent). \`value\` is a fraction 0..1, clamped; null / undefined / NaN shows an indeterminate animation.
  `function ProgressBar({ value, label, tone, className }: { /** 0..1, or null/undefined for indeterminate */ value?: number | null; label?: ReactNode; tone?: 'accent' | 'ok' | 'warn' | 'danger'; className?: string })`

- **EmptyState** (function) — Placeholder for a panel with nothing to show: icon, title, explanatory text and next-step actions.
  `function EmptyState({ icon, title, children, actions, className }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; actions?: ReactNode; className?: string })`

- **Kbd** (function) — Keyboard-key chip for shortcut hints; pass text from \`formatKeys()\` so it matches the platform.
  `function Kbd({ children }: { children: ReactNode })`

- **TreeNode** (interface) — One row of a {@link Tree}. \`id\` must be unique across the whole tree (it is the selection / DOM key).
  `interface TreeNode`

- **TreeProps** (interface) — Props of {@link Tree}. Selection, rename and reorder are controlled by the caller; collapse state is internal.
  `interface TreeProps`

- **Tree** (function) — Keyboard-navigable tree (\`role="tree"\`). Keys: ↑/↓ move the selection, ←/→ collapse/expand, Enter activates; click selects (group rows toggle), double-click activates, right-click selects then opens \`onContextMenu\`. Rows with \`draggable\` can be dropped before/after a sibling of the same parent only.
  `function Tree(props: TreeProps)`

- **ModalProps** (interface) — Props of {@link Modal}.
  `interface ModalProps`

- **Modal** (function) — Modal dialog portaled to \`document.body\`. Focus moves to the first \`\[data-autofocus\]\` element (else the first focusable in the body) and returns to the previously focused element on unmount; Tab is trapped inside. Key presses never reach the global shortcut listener. Escape / backdrop / close button call \`onClose\` only when \`dismissable\` (backdrop also requires \`closeOnBackdrop\`).
  `function Modal({ title, headerActions, children, footer, onClose, width, height, dismissable = true, closeOnBackdrop = true, danger, className, testId, placement = 'center' }: ModalProps)`

- **MenuItem** (interface) — One context-menu entry (or a separator when \`separator\` is set).
  `interface MenuItem`

- **ContextMenuProps** (interface) — Props of {@link ContextMenu}; \`x\` / \`y\` are viewport (client) pixels.
  `interface ContextMenuProps`

- **ContextMenu** (function) — Context menu portaled to \`document.body\`, kept inside the viewport. Keys: ↑/↓ move, Enter/Space pick, Escape closes. Prefer {@link openContextMenu} over mounting this directly.
  `function ContextMenu({ items, x, y, onClose, minWidth }: ContextMenuProps)`

- **openContextMenu** (function) — Open a context menu at a mouse event or an explicit point.
  `function openContextMenu(at: { clientX: number; clientY: number; preventDefault?: () => void } | { x: number; y: number }, items: MenuItem[], opts: { minWidth?: number } = {}): void`

- **closeContextMenu** (function) — Close the menu opened with {@link openContextMenu}, if any.
  `function closeContextMenu(): void`

- **ContextMenuHost** (function) — Renders the imperative context menu; mounted once by the shell. At most one menu is open at a time.
  `function ContextMenuHost()`

- **ToastKind** (type) — Severity of a toast; also sets its default lifetime (error 9 s, warn 6 s, others 3.5 s).
  `type ToastKind`

- **ToastItem** (interface) — A visible toast. \`id\` is the value returned by {@link toast}.
  `interface ToastItem`

- **dismissToast** (function) — Remove a toast now (no-op when it already expired).
  `function dismissToast(id: number): void`

- **toast** (function) — Show a transient notification. Returns its id. At most 5 are visible (the oldest is dropped). Lifetime \`timeoutMs\` (ms) defaults by kind (error 9000, warn 6000, else 3500); 0 or less keeps it until clicked. Also \`toast.ok / toast.warn / toast.error(message, detail?)\`.
  `function toast(message: string, opts: { kind?: ToastKind; detail?: string; timeoutMs?: number } = {}): number`

- **ToastHost** (function) — Renders the toast stack (an \`aria-live="polite"\` region); mounted once by the shell. Click a toast to dismiss it.
  `function ToastHost()`

- **TooltipProps** (interface) — Props of {@link Tooltip}. \`delayMs\` = hover/focus delay before showing (default 350 ms); \`placement\` defaults to below the anchor and flips above when there is no room.
  `interface TooltipProps`

- **Tooltip** (function) — Rich tooltip (portal, never clipped by a panel). For plain text the native \`title\` attribute is cheaper.
  `function Tooltip({ content, children, delayMs = 350, placement = 'bottom' }: TooltipProps)`

- **SplitPaneProps** (interface) — Props of {@link SplitPane}. Sizes are CSS pixels of the fixed pane.
  `interface SplitPaneProps`

- **SplitPane** (function) — Two panes with a draggable divider. While dragging, the fixed pane's size is written to the DOM directly (no React re-render per pointer move); the final size is committed on release and, with \`storageKey\`, persisted to localStorage (storage failures are ignored).
  `function SplitPane({ children, direction = 'horizontal', fixed = 'first', initial = 240, min = 80, max = 2000, storageKey, className }: SplitPaneProps)`

### packages/editor/src/renderer-services.ts

- **RendererServiceHandler** (type) — Handles one \`renderer:call\`. Its (awaited) return value is sent back as the tool data; a thrown error's \`code\` / \`message\` / \`hint\` become the tool error (code defaults to \`renderer\_service\_error\`). The payload comes from a main-process tool (possibly agent-initiated): validate it.
  `type RendererServiceHandler`

- **registerRendererService** (function) — Register a handler, e.g. registerRendererService('twin.audition', async (p) =\> …).
  `function registerRendererService(name: string, handler: RendererServiceHandler): void`

- **listRendererServices** (function) — Names of the registered renderer services, sorted. A call to an unregistered name fails with \`renderer\_service\_unavailable\`.
  `function listRendererServices(): string[]`

- **attachRendererServices** (function) — Called once by the app shell after the bridge is available.
  `function attachRendererServices(bridge: Fm1boxBridge): void`

### packages/editor/src/ui.tsx

- **setBridge** (function) — Tests and storybook-style harnesses can inject a fake bridge.
  `function setBridge(bridge: Fm1boxBridge | null): void`

- **getBridge** (function) — The preload bridge (\`window.fm1box\`), or the one injected with {@link setBridge}.
  `function getBridge(): Fm1boxBridge`

- **invokeTool** (function) — Call a registered tool in the main process over IPC. Never throws for tool failures: the result is \`{ ok: false, error: { code, message, hint? } }\` (e.g. \`unknown\_tool\`, \`invalid\_input\`, \`denied\`, \`not\_approved\`). Tools that need operator approval resolve only after the approval dialog is answered. \`opts.callId\` lets the caller correlate progress events / cancel the call.
  `function invokeTool<T = unknown>(name: string, input?: unknown, opts?: { callId?: string }): Promise<ToolResult<T>> { return getBridge().invokeTool<T>(name, input, opts); } /** Invoke a tool and unwrap the result; throws an Error carrying '`

- **callTool** (function) — Invoke a tool and unwrap the result; throws an Error carrying \`.code\` and \`.hint\` on failure.
  `async function callTool<T = unknown>(name: string, input?: unknown): Promise<T>`

- **useBridgeEvent** (function) — Subscribe a component to a main-process push channel for its lifetime. The latest \`handler\` is always used (no resubscribe on re-render); the subscription is renewed only when \`channel\` changes.
  `function useBridgeEvent<C extends BridgeChannel>(channel: C, handler: (payload: BridgeEvents[C]) => void): void`

- **ToolQuery** (interface) — State of a {@link useTool} read. \`data\` keeps the last successful value while a reload is in flight.
  `interface ToolQuery<T>`

- **useTool** (function) — Declarative read: re-runs when \`deps\` change or reload() is called.
  `function useTool<T = unknown>(name: string | null, input?: unknown, deps: readonly unknown[] = []): ToolQuery<T>`

- **resyncProject** (function) — Replace the renderer's project mirror with the authoritative snapshot from \`project.get\` (discarding any optimistic local state). Used after a rejected/diverged edit or when a remote change cannot be applied incrementally. A failed read leaves the mirror unchanged.
  `async function resyncProject(): Promise<void>`

- **connectProjectMirror** (function) — Connect the mirror to the main process. Called once by the app shell at startup.
  `async function connectProjectMirror(): Promise<void>`

- **applyCommand** (function) — Apply an edit. The mirror updates synchronously (so the UI responds within the same frame, with no IPC round-trip and no AI involvement); the main process then applies it authoritatively. If the main process rejects it or revisions diverge, the mirror resyncs from the authoritative state.
  `function applyCommand(command: Command): void`

- **undo** (function) — Ask the main process to undo the last project edit (fire-and-forget; the mirror updates from the change event).
  `function undo(): void`

- **redo** (function) — Ask the main process to redo the last undone edit (fire-and-forget; the mirror updates from the change event).
  `function redo(): void`

- **getProject** (function) — Current mirrored project (immutable; replaced, never mutated, on change), or null when no project is open. Non-reactive.
  `function getProject(): Project | null`

- **useProject** (function) — React hook: the mirrored project; the component re-renders on every project change. Prefer {@link useProjectSelector} for slices.
  `function useProject(): Project | null`

- **useProjectSelector** (function) — Subscribe to a slice; \`select\` should return a stable reference for unchanged data (structural sharing makes this natural).
  `function useProjectSelector<T>(select: (project: Project) => T, fallback: T): T`

- **useProjectMeta** (function) — React hook: project document state — file path (null when unsaved), undo/redo availability, mirror revision and whether a project is open. Re-renders on every mirror change.
  `function useProjectMeta():`

- **\_\_setMirrorProject** (function) — Test helper: load a project into the mirror without a main process.
  `function __setMirrorProject(project: Project | null): void`

- **SelectionState** (interface) — Shared editor selection (one per window). Each \`select\*\` action also sets \`focus\`, which decides the inspector shown; selecting a screen clears the widget selection and selecting a graph clears its nodes. Ids refer to entities in the mirrored project and may dangle briefly after a delete.
  `interface SelectionState`

- **useSelection** (const) — Zustand store hook holding the {@link SelectionState}; use \`useSelection.getState()\` outside React.
  `const useSelection`

- **DockLocation** (type) — Dock area of the shell workspace a panel is placed in.
  `type DockLocation`

- **WorkspaceId** (type) — Workspace (top-level mode switched in the title bar) a panel can belong to.
  `type WorkspaceId`

- **PanelDef** (interface) — A dockable panel contributed by a package (see {@link registerPanel}).
  `interface PanelDef`

- **registerPanel** (function) — Contribute a dock panel. Re-registering the same id replaces it. Register before the shell renders the dock (at module load).
  `function registerPanel(def: PanelDef): void`

- **registerPanels** (function) — {@link registerPanel} for several panels.
  `function registerPanels(defs: PanelDef[]): void`

- **listPanels** (function) — All registered panels sorted by \`order\` (default 100; stable for ties).
  `function listPanels(): PanelDef[]`

- **DialogState** (interface) — Modal / popup dialogs any package can open through the shell (e.g. the Firmware Workbench).
  `interface DialogState`

- **useDialog** (const) — Zustand store of the one open shell dialog; \`show(id, props)\` replaces any dialog already open.
  `const useDialog`

- **registerDialog** (function) — Register a dialog the shell can open with \`useDialog.getState().show(id, props)\`. The component receives the \`props\` passed to \`show\`; \`width\` / \`height\` are CSS pixels. Optional header actions sit beside Close and must carry their own tooltip/accessibility labels. Re-registering an id replaces it.
  `function registerDialog(id: string, def: { title: string; component: ComponentType<{ props?: any }>; width?: number; height?: number; headerActions?: ReactNode }): void`

- **getDialog** (function) — The registered dialog definition for \`id\`, or undefined.
  `function getDialog(id: string)`

- **registerInspector** (function) — Register the inspector section shown when \`SelectionState.focus\` equals \`focus\` (one per focus; last wins).
  `function registerInspector(focus: NonNullable<SelectionState['focus']>, component: ComponentType): void`

- **getInspector** (function) — Inspector component for a selection focus, or undefined when none is registered / nothing is focused.
  `function getInspector(focus: string | null): ComponentType | undefined`

- **registerResourceBar** (function) — Install the bottom resource bar component (single slot; a later registration replaces the earlier one).
  `function registerResourceBar(component: ComponentType): void`

- **getResourceBar** (function) — The registered resource bar component, or null when no package provided one.
  `function getResourceBar(): ComponentType | null`

- **WorkbenchTab** (interface) — Firmware Workbench (dialog id "firmware.workbench", opened with props { firmwareId }): the popup for working with one firmware of any type. Packages contribute tabs; \`appliesTo\` filters by capability.
  `interface WorkbenchTab`

- **registerWorkbenchTab** (function) — Contribute a tab to the Firmware Workbench dialog; re-registering an id replaces it.
  `function registerWorkbenchTab(tab: WorkbenchTab): void`

- **listWorkbenchTabs** (function) — All Workbench tabs sorted by \`order\` (default 100). Callers apply \`appliesTo\` per firmware.
  `function listWorkbenchTabs(): WorkbenchTab[]`

- **listDialogs** (function) — Registered dialogs (id + title), for the command palette.
  `function listDialogs():`

## @fm1box/hub

### packages/hub/src/catalog.ts

- **HUB\_URL** (const) — _undocumented_
  `const HUB_URL`

- **HUB\_CATALOG\_URL** (const) — _undocumented_
  `const HUB_CATALOG_URL`

- **HUB\_ATTRIBUTION** (const) — Shown wherever hub data is listed (CC BY 4.0 requires the name, a working link, the licence and a change notice).
  `const HUB_ATTRIBUTION`

- **FM1\_EDITOR\_URL** (const) — _undocumented_
  `const FM1_EDITOR_URL`

- **MVAVE\_DOWNLOAD\_URL** (const) — _undocumented_
  `const MVAVE_DOWNLOAD_URL`

- **FM1\_DEVICE** (const) — _undocumented_
  `const FM1_DEVICE`

- **KNOWN\_OFFICIAL\_PACKAGES** (const) — SHA-256 of official stock packages on record (docs/discovery/firmware-sources.md §6.1), each with where the hash came from. Only V15's is published by M-VAVE; V16 and V14 are hashes fBox recorded from files it obtained.
  `const KNOWN_OFFICIAL_PACKAGES: Record<string, { version: string; date: string; size: number; sha256: string; license: string | null; hashOrigin: HashOrigin }>`

- **isAutomatedDownloadHost** (function) — True for hosts fBox downloads from without a person in the loop (maker release hosts verified by discovery).
  `function isAutomatedDownloadHost(url: string): boolean`

- **DENIED\_HOSTS** (const) — Hosts fBox never fetches from automatically, with the reason shown to the user. Seeded from discovery: baudgirl.com's robots.txt disallows automated / AI agents (docs/discovery/firmware-sources.md §2.6), so its firmware is listed with the maker's published URLs and hashes as a manual download + import.
  `const DENIED_HOSTS: Readonly<Record<string, string>> = { 'baudgirl.com': 'baudgirl.com does not allow automated downloads (robots.txt). Open the page in your browser, download the file yourself, then import it — fBox checks it against the m`

- **isPrivateVendorFile** (function) — Files that must never be listed, shown or re-exported: M-VAVE's FM1.zip ships vendor debug logs and an AppConfig.ini whose paths contain a private account identifier (docs/discovery/firmware-sources.md §5). Applied to every documentation / asset listing built from an archive or folder.
  `function isPrivateVendorFile(path: string): boolean`

- **forbiddenUrlReason** (function) — The hub's written rule: read catalog.json only; packages, pictures and source mirrors under /fw/ and /src/ (and its pages) are off limits. Returns the reason when a URL must not be requested.
  `function forbiddenUrlReason(url: string, denyHosts: Readonly<Record<string, string>> = DENIED_HOSTS): string | null { let u: URL; try { u = new URL(url); } catch { return 'not a valid URL'; } if (u.protocol !== 'https:' && u.protocol !== 'h`

- **githubBlobToRaw** (function) — github.com/\<o\>/\<r\>/blob/\<ref\>/\<path\> -\> raw.githubusercontent.com/\<o\>/\<r\>/\<ref\>/\<path\>.
  `function githubBlobToRaw(url: string | null): string | null`

- **HubCatalog** (interface) — _undocumented_
  `interface HubCatalog`

- **hubLinkOnlyCards** (function) — Cards the hub shows (or mentions) outside catalog.json. They are appended to a live catalogue so that closed and link-only firmware never disappears from the browser. Facts and wording: docs/discovery/firmware-hub.md §5, observed 2026-12-01.
  `function hubLinkOnlyCards(at: string): FirmwareRecord[]`

- **normalizeHubCatalog** (function) — Normalise the hub catalogue (live \`catalog.json\` or the discovery snapshot). Unknown fields are ignored, never fatal.
  `function normalizeHubCatalog(input: unknown, fetchedAt?: string): HubCatalog`

- **Fm1EditorItem** (interface) — Intermediate shape shared by the HTML parser and the discovery snapshot.
  `interface Fm1EditorItem`

- **parseFm1EditorHtml** (function) — Parse the pre-rendered listing page. Rules from docs/discovery/firmware-sources.md §2.2: one \`\<article class="firmware-entry" id=...\>\` per firmware; closing tags may be wrapped (\`\</a\\n\>\`); HTML comments contain example markup and are stripped first. The watch list (\`li.firmware-watch-item\`) is returned separately.
  `function parseFm1EditorHtml(html: string):`

- **pickFwscAsset** (function) — Pick the FM-1 \`.fwsc\` among release asset names (other devices' builds are filtered by name, §2.5).
  `function pickFwscAsset<T extends { name: string }>(assets: readonly T[], pattern?: string | null): T | null`

- **normalizeFm1Editor** (function) — _undocumented_
  `function normalizeFm1Editor(input: { items: readonly unknown[]; watchList?: readonly unknown[] }, fetchedAt: string, snapshot = false): CatalogEntry[]`

- **findMvaveDataScript** (function) — Find the generated data script in /download (its file name carries a content hash).
  `function findMvaveDataScript(html: string, base = MVAVE_DOWNLOAD_URL): string | null`

- **parseMvaveDownloadsScript** (function) — The script defines \`const SOFTWARE\_DOWNLOADS = \[...\]\` and \`const FIRMWARE\_DOWNLOADS = \[...\]\`, both valid JSON arrays. Never evaluated.
  `function parseMvaveDownloadsScript(js: string):`

- **normalizeMvaveDownloads** (function) — Records for the FM-1 items of the live data script (\`supports\` contains "fm-1").
  `function normalizeMvaveDownloads(data: { firmware: Array<Record<string, any>>; software: Array<Record<string, any>> }, fetchedAt: string): CatalogEntry[] { const supports = (x: Record<string, any>): boolean => Array.isArray(x.supports) && x`

- **normalizeMvaveSnapshot** (function) — Records from the discovery snapshot (firmware-sources-catalog.json, sources\[id=m-vave\].items).
  `function normalizeMvaveSnapshot(items: readonly unknown[], fetchedAt: string): CatalogEntry[]`

- **normalizeSourcesSnapshot** (function) — Split the discovery \`firmware-sources-catalog.json\` into per-source catalogues.
  `function normalizeSourcesSnapshot(input: unknown):`

### packages/hub/src/doc-tree.ts

- **DocumentNode** (interface) — _undocumented_
  `interface DocumentNode`

- **DocumentTree** (interface) — _undocumented_
  `interface DocumentTree`

- **DocumentPage** (interface) — _undocumented_
  `interface DocumentPage`

- **documentText** (function) — Decode common HTML entities and numeric references into text; malformed references remain harmless text.
  `function documentText(text:string):string`

- **htmlDocument** (function) — Convert a public HTML document to inert Markdown, preserving headings, lists, tables and code for study.
  `function htmlDocument(html:string):string`

- **documentUrl** (function) — Resolve a documentation link, remove fragment/tracking duplicates, and reject credentials/non-HTTP URLs. Network DNS/address restrictions remain enforced by the application's gateway for every request.
  `function documentUrl(value:string,base?:string):string|null`

- **documentLinks** (function) — Extract HTML anchors and Markdown inline/reference links without fetching them; ignores image links.
  `function documentLinks(text:string,base:string):Array<{url:string;title:string}>`

- **collectDocumentTree** (function) — Collect reachable public documentation from catalogue links, maker sites and a recursive repository tree.
  `async function collectDocumentTree(ctx:SourceContext,rec:FirmwareRecord,options:{urls?:string[];maxPages?:number;signal?:AbortSignal;previous?:DocumentTree;store:(page:DocumentPage)=>void;progress?:(fraction:number,message:string)=>void}):P`

### packages/hub/src/docs.ts

- **MdBlock** (type) — Firmware documentation helpers (pure): Markdown outline + safe block model for the reader, and a deterministic comparison of two firmwares' documentation — section-level diff by heading plus a side-by-side feature / controls table where headings match. No model is involved.
  `type MdBlock`

- **inlineText** (function) — Inline Markdown -\> plain text (links become "text (url)", images "\[image: alt\]", emphasis markers dropped).
  `function inlineText(s: string): string`

- **normalizeHeading** (function) — _undocumented_
  `function normalizeHeading(title: string): string`

- **parseMarkdown** (function) — Parse Markdown (or plain text) into blocks. Deliberately small: enough for READMEs, manuals and changelogs.
  `function parseMarkdown(src: string): MdBlock[]`

- **OutlineItem** (interface) — _undocumented_
  `interface OutlineItem`

- **outlineOf** (function) — _undocumented_
  `function outlineOf(blocks: readonly MdBlock[]): OutlineItem[]`

- **DocSection** (interface) — _undocumented_
  `interface DocSection`

- **sectionsOf** (function) — Split one document into sections by heading. Text before the first heading becomes a section named after the document.
  `function sectionsOf(docTitle: string, text: string): DocSection[]`

- **DiffLine** (interface) — _undocumented_
  `interface DiffLine`

- **diffLines** (function) — Longest-common-subsequence line diff. Falls back to a set difference when the inputs are too large for the table.
  `function diffLines(a: readonly string[], b: readonly string[]): DiffLine[]`

- **FeatureItem** (interface) — _undocumented_
  `interface FeatureItem`

- **extractFeatures** (function) — Items of a section: table rows (first cell = item) and list items ("Term: value", "Term — value", or the bare item).
  `function extractFeatures(section: Pick<DocSection, 'blocks'>): FeatureItem[]`

- **DocInput** (interface) — _undocumented_
  `interface DocInput`

- **SectionStatus** (type) — _undocumented_
  `type SectionStatus`

- **SectionComparison** (interface) — _undocumented_
  `interface SectionComparison`

- **FeatureTable** (interface) — _undocumented_
  `interface FeatureTable`

- **DocsComparison** (interface) — _undocumented_
  `interface DocsComparison`

- **compareDocs** (function) — _undocumented_
  `function compareDocs(a: readonly DocInput[], b: readonly DocInput[], opts: { maxDiffLines?: number } = {}): DocsComparison`

### packages/hub/src/fwsc.ts

- **FWSC** (const) — \`.fwsc\` firmware package codec for the M-VAVE FM-1 (pure TypeScript, no node:/DOM).
  `const FWSC`

- **FwscErrorCode** (type) — _undocumented_
  `type FwscErrorCode`

- **FwscError** (class) — Every failure of this codec is one of these (never a raw RangeError/TypeError).
  `class FwscError extends Error`

- **crc16Xmodem** (function) — CRC-16/XMODEM (poly 0x1021, init 0, no reflection) — Package.cs:16-29.
  `function crc16Xmodem(bytes: Uint8Array, begin = 0, length = bytes.length - begin): number`

- **lfsrCipher** (function) — Self-inverse LFSR stream cipher, in place — Package.cs:30-35.
  `function lfsrCipher(bytes: Uint8Array, begin: number, length: number, key: number): void`

- **toHex** (function) — _undocumented_
  `function toHex(b: Uint8Array, begin = 0, length = b.length - begin): string`

- **readFwscMarkers** (function) — The 20 raw marker bytes of a package file.
  `function readFwscMarkers(file: Uint8Array): number[]`

- **decodeFwscIdentity** (function) — Decode identity markers: character i = (marker - i - 1) & 0xFF, 125 = none. Returns null when invalid.
  `function decodeFwscIdentity(markers: readonly number[]): string | null`

- **encodeFwscIdentity** (function) — _undocumented_
  `function encodeFwscIdentity(identity: string): number[]`

- **readFwscIdentity** (function) — Cheap identity read without parsing the container (returns null when the markers are not a valid identity).
  `function readFwscIdentity(file: Uint8Array): string | null`

- **fwscInnerImage** (function) — Remove the 20 marker bytes: the logical image the device reads during an update.
  `function fwscInnerImage(file: Uint8Array): Uint8Array`

- **fwscFileOffset** (function) — Inner-image offset -\> file offset.
  `function fwscFileOffset(innerOffset: number): number`

- **FlashRecord** (interface) — One 32-byte directory record (Package.cs \`Record\`).
  `interface FlashRecord`

- **FlashRegion** (interface) — _undocumented_
  `interface FlashRegion`

- **UbootStorage** (type) — How uboot.boot sits in the stored image: \`ciphered\` (official packer, stock packages), \`plain\` (same bank structure, not ciphered — observed in Felucca-loader packages) or \`unrecognized\` (left untouched). The decoded image is identical in the first two cases, so re-encoding needs this flag.
  `type UbootStorage`

- **FlashEncodeOptions** (interface) — _undocumented_
  `interface FlashEncodeOptions`

- **FlashArea** (interface) — _undocumented_
  `interface FlashArea`

- **FlashLayout** (interface) — _undocumented_
  `interface FlashLayout`

- **FlashTransform** (interface) — _undocumented_
  `interface FlashTransform`

- **deriveChipKey** (function) — The 16-bit key the app area is scrambled with, from isd\_config.ini's 32-byte blob (port of fm1-emu \`chipKey\`).
  `function deriveChipKey(blob: Uint8Array): number`

- **decodeFlashImage** (function) — Decipher a flash.bin as stored in a package (or read from a chip) into plaintext + layout.
  `function decodeFlashImage(raw: Uint8Array): FlashTransform`

- **encodeFlashImage** (function) — Inverse of decodeFlashImage: cipher a plaintext flash image the way the device stores it.
  `function encodeFlashImage(plain: Uint8Array, opts: FlashEncodeOptions = {}): FlashTransform`

- **FwscHeader** (interface) — _undocumented_
  `interface FwscHeader`

- **FwscEntry** (interface) — _undocumented_
  `interface FwscEntry`

- **FwscPackage** (interface) — _undocumented_
  `interface FwscPackage`

- **ParseFwscOptions** (interface) — _undocumented_
  `interface ParseFwscOptions`

- **parseFwsc** (function) — Parse and verify a \`.fwsc\` package. Throws FwscError; never a raw RangeError.
  `function parseFwsc(bytes: Uint8Array, opts: ParseFwscOptions = {}): FwscPackage`

- **fwscEntryData** (function) — Plaintext payload of an entry (deciphers auxiliary entries stored with the chip key).
  `function fwscEntryData(pkg: FwscPackage, nameOrSlot: string | number): Uint8Array`

- **BuildFwscInput** (interface) — _undocumented_
  `interface BuildFwscInput`

- **buildFwsc** (function) — Build a \`.fwsc\` package. With \`base\`, parse -\> build is byte-identical for unchanged inputs; changed flash/ota sizes re-lay the payloads (auxiliary ciphered entries are re-keyed for their new offset).
  `function buildFwsc(input: BuildFwscInput): Uint8Array`

- **FwscSummary** (interface) — _undocumented_
  `interface FwscSummary`

- **describeFwsc** (function) — Compact, JSON-safe summary of a parsed package (small enough for a small model to read).
  `function describeFwsc(pkg: FwscPackage): FwscSummary`

- **formatFwscSummary** (function) — One-paragraph text form of describeFwsc().
  `function formatFwscSummary(s: FwscSummary): string`

- **protectionApplies** (function) — Whether a protected region of the hardware profile applies to one package's flash layout.
  `function protectionApplies(name: string, start: number, flash: Pick<FwscSummary['flash'], 'recognized' | 'regions'>): boolean | null`

- **hexDump** (function) — Hex dump rows for a byte range (UI hex preview).
  `function hexDump(bytes: Uint8Array, start = 0, length = 256, base = 0): Array<{ offset: number; hex: string; ascii: string }>`

### packages/hub/src/index.ts

- **PACKAGE** (const) — _undocumented_
  `const PACKAGE`

### packages/hub/src/library.ts

- **atomicWrite** (function) — _undocumented_
  `function atomicWrite(path: string, data: string | Uint8Array): void`

- **readJson** (function) — _undocumented_
  `function readJson<T>(path: string): T | null`

- **hashFile** (function) — _undocumented_
  `async function hashFile(path: string, algorithms: Array<'sha256' | 'md5'> = ['sha256']): Promise<Record<string, string>> { const hashes = algorithms.map((a) => createHash(a)); await new Promise<void>((res, rej) => { const s = createReadStre`

- **sha256Hex** (const) — _undocumented_
  `const sha256Hex`

- **resolveInside** (function) — Resolve \`rel\` under \`root\` and refuse anything that escapes it.
  `function resolveInside(root: string, rel: string): string`

- **FileKv** (class) — File-backed KvStore: small keys in state.json, cached GitHub responses one file each.
  `class FileKv implements KvStore`

- **CatalogFile** (interface) — _undocumented_
  `interface CatalogFile`

- **Library** (class) — _undocumented_
  `class Library`

- **DownloadRequest** (interface) — _undocumented_
  `interface DownloadRequest`

- **DownloadResult** (interface) — _undocumented_
  `interface DownloadResult`

- **resumableDownload** (function) — _undocumented_
  `async function resumableDownload(lib: Library, req: DownloadRequest): Promise<DownloadResult>`

### packages/hub/src/media-node.ts

- **MediaServiceOptions** (interface) — Options of the media cache.
  `interface MediaServiceOptions`

- **MediaJob** (interface) — State of the background refresh job.
  `interface MediaJob`

- **fixtureRewrite** (function) — Build the test rewrite pair for a fixture base URL (\`FM1BOX\_HUB\_MEDIA\_BASE\`, honoured only when FM1BOX\_E2E=1).
  `function fixtureRewrite(base: string):`

- **MediaService** (class) — The maker imagery cache and fetcher.
  `class MediaService`

### packages/hub/src/media-ui.tsx

- **MediaJobState** (interface) — Background refresh progress as reported by hub.media.list.
  `interface MediaJobState`

- **MediaThumbs** (interface) — Downscaled pictures and the accent of one firmware.
  `interface MediaThumbs`

- **HubMediaState** (interface) — Renderer state of the maker imagery.
  `interface HubMediaState`

- **useHubMedia** (const) — Store of the maker imagery shown in the renderer (shared by the browser, the workbench and the docs lookup).
  `const useHubMedia`

- **shrinkImage** (function) — Downscale a picture to at most \`max\` pixels on its long side (PNG keeps a logo's transparency, WebP otherwise) and, when asked, read its dominant accent colour. SVG always comes back as PNG, so documents get a raster image.
  `async function shrinkImage(dataUrl: string, max: number, opts: { keepAlpha?: boolean; accent?: boolean } = {}): Promise<{ url: string; accent: string | null }>`

- **loadMediaList** (function) — Read the cached media of every firmware (or some) and the background job.
  `async function loadMediaList(ids?: string[]): Promise<void>`

- **loadMediaThumbs** (function) — Load and downscale the hero and logo of one firmware from the cache, and work out its accent colour.
  `async function loadMediaThumbs(id: string): Promise<void>`

- **refreshMedia** (function) — Fetch the maker imagery of one firmware now (network; refused under strict offline). Returns an error message or null.
  `async function refreshMedia(id: string, force = false): Promise<string | null>`

- **refreshMediaInBackground** (function) — Fetch the maker imagery of many firmwares in the background (the main process caps concurrency); progress is polled.
  `async function refreshMediaInBackground(ids: string[], force = false): Promise<string | null>`

- **Credit** (function) — "© maker · source" credit; the source opens in the system browser.
  `function Credit({ maker, href, what }: { maker: string; href: string | null; what?: string })`

- **MediaThumb** (function) — Thumbnail (hero) with the maker's logo on a card / list row / header; falls back to the given element.
  `function MediaThumb({ id, name, small, fallback }: { id: string; name: string; small?: boolean; fallback: ReactNode })`

- **MediaRefreshButton** (function) — Button that fetches maker imagery for the visible firmwares in the background.
  `function MediaRefreshButton({ ids, offline }: { ids: string[]; offline: boolean })`

- **ProductPage** (function) — The maker-style product page at the top of the Workbench Overview: header in the maker's accent colour with logo, name and tagline, hero picture with a gallery, the maker's own description and README; every picture and text block credited. fBox's own facts follow it in the Overview.
  `function ProductPage({ fw, offline, badges }: { fw: FirmwareRecord; offline: boolean; badges?: ReactNode })`

- **installDocsMediaLookup** (function) — Let the docs \`firmware-card\` style show a firmware's (or donor's) cached hero, logo and accent in the app.
  `function installDocsMediaLookup(): void`

- **mediaCss** (const) — Styles of the maker imagery (no remote resources: pictures are data URLs).
  `const mediaCss`

### packages/hub/src/media.ts

- **MediaRole** (type) — What a picture is used for on the product page.
  `type MediaRole`

- **MediaSource** (type) — Where fBox found a picture (all of them are the maker's own sources).
  `type MediaSource`

- **ImageType** (type) — Image formats fBox shows (recognised by content, never by extension).
  `type ImageType`

- **IMAGE\_MIME** (const) — MIME type served for each recognised image format.
  `const IMAGE_MIME: Readonly<Record<ImageType, string>> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }; /** One cached picture. */ export interface MediaItem { /** SHA-256 of the source `

- **MediaItem** (interface) — One cached picture.
  `interface MediaItem`

- **MediaRefusal** (interface) — A URL fBox decided not to fetch, with the reason.
  `interface MediaRefusal`

- **FirmwareMedia** (interface) — Everything cached for one firmware.
  `interface FirmwareMedia`

- **MEDIA\_LIMITS** (const) — Caps for everything fetched for imagery.
  `const MEDIA_LIMITS`

- **mediaCredit** (function) — Credit line shown with a picture or text block.
  `function mediaCredit(maker: string, sourcePage: string | null): string`

- **MAKER\_OWNERSHIP\_NOTE** (const) — The ownership note fBox shows next to maker imagery and text.
  `const MAKER_OWNERSHIP_NOTE`

- **isDeniedHost** (function) — True when the URL is on a host in DENIED\_HOSTS (or a subdomain).
  `function isDeniedHost(url: string, deny: Readonly<Record<string, string>> = DENIED_HOSTS): boolean { try { const h = new URL(url).hostname.toLowerCase(); return Object.keys(deny).some((d) => h === d || h.endsWith('.' + d)); } catch { return`

- **mediaUrlRefusal** (function) — Why a picture / page URL must not be requested for imagery, or null. Adds to forbiddenUrlReason (hub mirrors, denied hosts, non-http schemes): credentials in the URL, and any page of The Firmware Hub (its catalogue is not a picture).
  `function mediaUrlRefusal(url: string, deny: Readonly<Record<string, string>> = DENIED_HOSTS): string | null { const base = forbiddenUrlReason(url, deny); if (base) return base; const u = new URL(url); if (u.username || u.password) return 'U`

- **githubFileToRaw** (function) — github.com/\<o\>/\<r\>/(blob\|raw)/\<ref\>/\<path\> (and \`?raw=true\`) -\> the same file on raw.githubusercontent.com.
  `function githubFileToRaw(url: string): string`

- **isBadge** (function) — True for status badges, donation buttons and similar (not maker artwork).
  `function isBadge(url: string, alt = ''): boolean`

- **MakerHosts** (interface) — The hosts that count as the maker's own for pictures referenced from a README or site.
  `interface MakerHosts`

- **isMakerHosted** (function) — True when a picture URL is hosted by the maker (their repository, their GitHub uploads, their Pages site or website).
  `function isMakerHosted(url: string, m: MakerHosts): boolean`

- **RobotsRule** (interface) — One Allow / Disallow line of a robots.txt group.
  `interface RobotsRule`

- **RobotsGroup** (interface) — User-agent lines sharing one set of rules.
  `interface RobotsGroup`

- **Robots** (interface) — A parsed robots.txt (and its Content-Signal line, recorded for the notes).
  `interface Robots`

- **parseRobots** (function) — Parse robots.txt text into groups (consecutive user-agent lines share one group).
  `function parseRobots(text: string): Robots`

- **robotsAllows** (function) — Whether \`pathAndQuery\` may be fetched by \`agent\` (its product token, e.g. "fBox"). The most specific group wins (a group naming the token, else \`\*\`); within it the longest matching rule wins and Allow wins a tie.
  `function robotsAllows(robots: Robots, agent: string, pathAndQuery: string):`

- **robotsFromResponse** (function) — What a robots.txt answer means (RFC 9309 §2.3.1): 2xx with text = its rules; 2xx with something that is not text, or any 4xx = no restrictions; 5xx or a network failure = the host is unreachable, so nothing may be fetched.
  `function robotsFromResponse(status: number | null, body: Uint8Array | null): Robots | 'unreachable'`

- **sniffImage** (function) — Recognise a supported image by its bytes (never by extension or Content-Type). SVG must be text whose root element is \<svg\>.
  `function sniffImage(bytes: Uint8Array): ImageType | null`

- **imageSize** (function) — Pixel size from the header of a PNG / GIF / JPEG / WebP, or null when it cannot be read.
  `function imageSize(bytes: Uint8Array, type: ImageType):`

- **sanitizeSvg** (function) — Reduce an SVG to static shapes: only shape / gradient / text elements and presentation attributes survive; scripts, styles sheets, event handlers, links, embedded images, animation, foreignObject, external references, DOCTYPE and entity declarations are removed. Returns null when no \`\<svg\>\` root survives or the input is too large.
  `function sanitizeSvg(input: string): string | null`

- **PageMeta** (interface) — What a maker's web page says about itself: its social picture, logos / icons, brand colour and one-line description.
  `interface PageMeta`

- **extractPageMeta** (function) — Read og:image / twitter:image, logos (apple-touch-icon, SVG / PNG icons, \`\<img\>\` named logo), theme-color and description.
  `function extractPageMeta(html: string, baseUrl: string): PageMeta`

- **ReadmeImage** (interface) — A picture referenced from a README.
  `interface ReadmeImage`

- **readmeImages** (function) — Pictures referenced from a README (markdown and inline HTML), resolved against the file's raw location.
  `function readmeImages(markdown: string, rawBase: string): ReadmeImage[]`

- **readmeForDisplay** (function) — A README made fit for the safe markdown renderer of @fm1box/docs: \`\<img\>\` becomes a markdown image, badges and other HTML tags are removed (their text stays), so the maker's text reads as text and never as markup.
  `function readmeForDisplay(markdown: string): string`

- **readmeTagline** (function) — The README's first real paragraph as one plain line (the maker's own tagline), or null.
  `function readmeTagline(markdown: string): string | null`

- **Rgb** (type) — An sRGB colour, 0..255 per channel.
  `type Rgb`

- **parseCssColor** (function) — Parse \#rgb, \#rrggbb, rgb()/rgba() and a few colour names; null otherwise.
  `function parseCssColor(input: string): Rgb | null`

- **colorHex** (const) — \#rrggbb of a colour (channels clamped and rounded).
  `const colorHex`

- **relativeLuminance** (function) — WCAG relative luminance.
  `function relativeLuminance(c: Rgb): number`

- **contrastRatio** (function) — WCAG contrast ratio of two colours (1..21).
  `function contrastRatio(a: Rgb, b: Rgb): number`

- **accentFromPixels** (function) — The dominant accent colour of an RGBA pixel buffer (e.g. a canvas of the maker's logo): opaque pixels are binned (4 bits per channel); near-white, near-black and grey pixels count little, so a logo's brand colour wins over its background. Returns null when the picture has no colour to speak of (all transparent / grey).
  `function accentFromPixels(rgba: ArrayLike<number>, opts: { minSaturation?: number } = {}): string | null`

- **svgPalette** (function) — Colours named in an SVG's fill / stroke / stop-color (a static logo's palette), most used first.
  `function svgPalette(svg: string): string[]`

- **headerColors** (function) — Colours for a header painted in the maker's accent: the background is the accent, darkened or lightened just enough that the text colour (white or near-black, whichever reads better) reaches \`minRatio\` (WCAG AA: 4.5).
  `function headerColors(accent: string, minRatio = 4.5):`

- **chooseAccent** (function) — The accent to use: the maker's declared theme colour when it has colour, else the extracted one.
  `function chooseAccent(themeColor: string | null, extracted: string | null): string | null`

- **FirmwareCardMedia** (interface) — What the \`firmware-card\` doc style can show for a firmware it names (see @fm1box/docs styles).
  `interface FirmwareCardMedia`

- **FIRMWARE\_MEDIA\_LOOKUP\_KEY** (const) — Global key the hub uses to hand firmware imagery to the docs \`firmware-card\` style without a package dependency.
  `const FIRMWARE_MEDIA_LOOKUP_KEY`

- **setFirmwareMediaLookup** (function) — Install (or clear) the lookup the docs \`firmware-card\` style consults for a firmware name or id.
  `function setFirmwareMediaLookup(fn: ((nameOrId: string) => FirmwareCardMedia | null) | null): void`

### packages/hub/src/model.ts

- **SourceId** (type) — _undocumented_
  `type SourceId`

- **SOURCE\_IDS** (const) — _undocumented_
  `const SOURCE_IDS: readonly SourceId[]`

- **FirmwareKind** (type) — _undocumented_
  `type FirmwareKind`

- **SourceAvailability** (type) — _undocumented_
  `type SourceAvailability`

- **Capability** (type) — _undocumented_
  `type Capability`

- **ImportStatus** (type) — not-downloaded: a download route is known, nothing cached · downloaded: at least one verified package cached · imported: local import (file/folder/backup) · link-only: no automated route — the maker's page must be used and the file imported by hand · unavailable: listed, but no package or download location is known · withdrawn: no longer in its source catalogue (cached copies stay usable, it is no longer offered).
  `type ImportStatus`

- **PackageVerification** (type) — How a package's bytes were checked. Only the first three mean "someone other than fBox published this hash": \`recorded-hash\` is fBox's own record of a file it examined at discovery (trust on first use).
  `type PackageVerification`

- **HashOriginKind** (type) — Who stands behind an expected SHA-256. \`maker-published\`: the maker publishes it (manifest, release page); \`catalogue-published\`: The Firmware Hub's catalog.json pins it; \`github-digest\`: GitHub publishes it for the release asset; \`recorded\`: fBox hashed a file it obtained during discovery — nobody published it.
  `type HashOriginKind`

- **HashOrigin** (interface) — Where an expected SHA-256 came from, shown wherever a match is reported (evidence rule: never call a recorded hash "published").
  `interface HashOrigin`

- **recordedHash** (function) — A hash origin for a hash fBox recorded itself from a file it obtained (\`how\`), on \`at\`.
  `function recordedHash(how: string, at: string | null): HashOrigin`

- **publishedHash** (function) — A hash origin for a hash someone other than fBox publishes.
  `function publishedHash(kind: Exclude<HashOriginKind, 'recorded'>, source: string, at: string | null): HashOrigin`

- **isPublishedVerification** (function) — True when a verification label means a third party published the hash (the hub, GitHub or the maker).
  `function isPublishedVerification(by: string | null | undefined): boolean`

- **strongerVerification** (function) — The stronger of two verification labels (ties keep \`a\`).
  `function strongerVerification(a: PackageVerification, b: PackageVerification): PackageVerification`

- **verificationFor** (function) — The verification label a package earns when its bytes match \`version.expected.sha256\` of an entry from \`source\`. A hash without a recorded origin (e.g. a catalogue cached before origins were tracked) is treated as fBox's own record.
  `function verificationFor(source: SourceId, version: Pick<FirmwareVersion, 'hubChecked' | 'expected'>): PackageVerification`

- **hashMatchMessage** (function) — The sentence shown when an imported file's SHA-256 equals the one on record for \`what\` (name + version). The wording follows who stands behind the hash: only a hash someone published is called "published".
  `function hashMatchMessage(what: string, by: PackageVerification, origin: HashOrigin | null | undefined): string`

- **PackageRef** (interface) — One stored package file of a firmware version, with how its bytes were checked.
  `interface PackageRef`

- **DownloadRoute** (type) — Where the bytes of one version can be obtained. \`none\` = no automated route.
  `type DownloadRoute`

- **FirmwareVersion** (interface) — _undocumented_
  `interface FirmwareVersion`

- **Screenshot** (interface) — _undocumented_
  `interface Screenshot`

- **DocKind** (type) — _undocumented_
  `type DocKind`

- **DocFormat** (type) — _undocumented_
  `type DocFormat`

- **DocRef** (interface) — _undocumented_
  `interface DocRef`

- **Compatibility** (interface) — _undocumented_
  `interface Compatibility`

- **FirmwareLinks** (interface) — _undocumented_
  `interface FirmwareLinks`

- **FirmwareRecord** (interface) — _undocumented_
  `interface FirmwareRecord`

- **CatalogEntry** (type) — A catalogue row is a FirmwareRecord before any local state (packages, cached docs) is merged in.
  `type CatalogEntry`

- **CapabilityInfo** (interface) — _undocumented_
  `interface CapabilityInfo`

- **CAPABILITY\_INFO** (const) — _undocumented_
  `const CAPABILITY_INFO: Record<Capability, CapabilityInfo>`

- **SOURCE\_PREFIX** (const) — _undocumented_
  `const SOURCE_PREFIX: Record<SourceId, string>`

- **SOURCE\_LABEL** (const) — _undocumented_
  `const SOURCE_LABEL: Record<SourceId, string>`

- **recordId** (function) — _undocumented_
  `function recordId(source: SourceId, slug: string): string`

- **recordFileKey** (function) — File-system safe form of a record id (ids contain \`:\` and may contain \`/\`).
  `function recordFileKey(id: string): string`

- **slugify** (function) — _undocumented_
  `function slugify(text: string): string`

- **githubRepoOf** (function) — \`owner/name\` from any github.com URL, or null.
  `function githubRepoOf(url: string | null | undefined): string | null`

- **isValidRepo** (function) — _undocumented_
  `function isValidRepo(repo: string): boolean`

- **emptyLinks** (function) — _undocumented_
  `function emptyLinks(): FirmwareLinks`

- **emptyVersion** (function) — _undocumented_
  `function emptyVersion(version: string): FirmwareVersion`

- **httpUrl** (function) — Only http(s) URLs survive; anything else (javascript:, data:, relative) becomes null.
  `function httpUrl(u: unknown): string | null`

- **importStatusOf** (function) — _undocumented_
  `function importStatusOf(rec: Pick<FirmwareRecord, 'versions' | 'linkOnly' | 'source'>, withdrawn = false): ImportStatus`

- **provenance** (function) — _undocumented_
  `function provenance(origin: string, extra: Partial<Provenance> = {}, confidence: Confidence = 'observed'): Provenance`

- **FirmwareSummary** (interface) — Compact row for lists and tool results (small models read these).
  `interface FirmwareSummary`

- **summarize** (function) — _undocumented_
  `function summarize(rec: FirmwareRecord, descriptionChars = 160): FirmwareSummary`

### packages/hub/src/node.ts

- **HubServiceOptions** (interface) — _undocumented_
  `interface HubServiceOptions`

- **HubService** (class) — _undocumented_
  `class HubService`

- **createHubService** (function) — _undocumented_
  `function createHubService(host: HostServices, options: HubServiceOptions = {}): HubService`

- **hubTools** (function) — _undocumented_
  `function hubTools(service: HubService): ToolDef[]`

- **registerHubTools** (function) — _undocumented_
  `function registerHubTools(registry: ToolRegistry, service: HubService): void`

### packages/hub/src/safety.ts

- **ContentType** (type) — _undocumented_
  `type ContentType`

- **Sniffed** (interface) — _undocumented_
  `interface Sniffed`

- **looksLikeFwsc** (function) — True when the bytes carry a valid \`.fwsc\` header (markers removed, header deciphered, CRC + chip name checked).
  `function looksLikeFwsc(bytes: Uint8Array): boolean`

- **looksLikeFlashImage** (function) — True when the bytes start with a valid (ciphered) JieLi flash header — a raw flash.bin or a chip dump.
  `function looksLikeFlashImage(bytes: Uint8Array): boolean`

- **sniffContent** (function) — _undocumented_
  `function sniffContent(bytes: Uint8Array): Sniffed`

- **unsafePathReason** (function) — Why an archive member path must not be extracted, or null when it is safe. Paths use \`/\` or \`\\\`.
  `function unsafePathReason(name: string): string | null`

- **ArchiveErrorCode** (type) — _undocumented_
  `type ArchiveErrorCode`

- **ArchiveError** (class) — _undocumented_
  `class ArchiveError extends Error`

- **ZipEntry** (interface) — _undocumented_
  `interface ZipEntry`

- **ArchiveLimits** (interface) — _undocumented_
  `interface ArchiveLimits`

- **DEFAULT\_ARCHIVE\_LIMITS** (const) — _undocumented_
  `const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits`

- **listZip** (function) — Read the central directory. Throws ArchiveError; never touches member data.
  `function listZip(bytes: Uint8Array): ZipEntry[]`

- **validateArchive** (function) — Validate every member before anything is extracted. One unsafe member rejects the whole archive. Returns the files to extract with normalised forward-slash paths.
  `function validateArchive(entries: readonly ZipEntry[], limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): Array<ZipEntry & { path: string }>`

- **readZipEntry** (function) — Inflate one validated member. Output is bounded by the declared size; a member that inflates past it is an error.
  `function readZipEntry(bytes: Uint8Array, e: ZipEntry): Uint8Array`

- **commonTopDirectory** (function) — GitHub archives wrap everything in one \`\<repo\>-\<rev\>/\` directory: return it when every file shares it.
  `function commonTopDirectory(paths: readonly string[]): string | null`

### packages/hub/src/search.ts

- **SearchFilters** (interface) — _undocumented_
  `interface SearchFilters`

- **SearchQuery** (interface) — _undocumented_
  `interface SearchQuery extends SearchFilters`

- **SearchResult** (interface) — _undocumented_
  `interface SearchResult`

- **matchesFilters** (function) — _undocumented_
  `function matchesFilters(r: FirmwareRecord, f: SearchFilters): boolean`

- **CatalogIndex** (class) — _undocumented_
  `class CatalogIndex`

### packages/hub/src/sources.ts

- **HubErrorCode** (type) — _undocumented_
  `type HubErrorCode`

- **HubError** (class) — _undocumented_
  `class HubError extends Error`

- **fetchFailure** (function) — Map a rejected host.fetch to a HubError. \`sent\` is false when policy blocked the request before it left.
  `function fetchFailure(err: unknown, what: string):`

- **KvStore** (interface) — Small persisted JSON key/value store (limiter state, ETags, rate-limit state, cached API responses).
  `interface KvStore`

- **SourceContext** (interface) — _undocumented_
  `interface SourceContext`

- **userAgentFor** (function) — _undocumented_
  `function userAgentFor(version: string): string`

- **guardedFetch** (function) — Guarded fetch used by every adapter: refuses forbidden URLs (hub mirrors, denied hosts) before any I/O.
  `async function guardedFetch(ctx: Pick<SourceContext, 'host' | 'userAgent'>, url: string, init: RequestInit, purpose: 'catalog' | 'download', what: string): Promise<Response>`

- **formatWhen** (function) — _undocumented_
  `function formatWhen(ms: number, now: number): string`

- **LimiterState** (interface) — _undocumented_
  `interface LimiterState`

- **limiterState** (function) — _undocumented_
  `function limiterState(kv: KvStore, key: string, minIntervalMs: number, now: number): LimiterState`

- **limiterRecord** (function) — _undocumented_
  `function limiterRecord(kv: KvStore, key: string, now: number): void`

- **GithubLimitState** (interface) — _undocumented_
  `interface GithubLimitState`

- **GithubResult** (interface) — _undocumented_
  `interface GithubResult<T = any>`

- **GithubClient** (class) — _undocumented_
  `class GithubClient`

- **ReleaseAsset** (interface) — _undocumented_
  `interface ReleaseAsset`

- **parseExpandedAssets** (function) — Assets from GitHub's \`releases/expanded\_assets/\<tag\>\` HTML fragment (no API quota): every \`/\<owner\>/\<repo\>/releases/download/\<tag\>/\<name\>\` link, with the \`sha256:\` digest printed next to it. Written against the description in docs/discovery/firmware-sources.md §2.5; tolerant of markup changes.
  `function parseExpandedAssets(html: string, repo: string): ReleaseAsset[]`

- **DownloadPlan** (interface) — _undocumented_
  `interface DownloadPlan`

- **resolveRoute** (function) — Resolve where to download one version from, following the route recorded in the catalogue.
  `async function resolveRoute(ctx: SourceContext, entry: CatalogEntry, version: FirmwareVersion): Promise<DownloadPlan>`

- **githubVersions** (function) — Versions from a repository's GitHub releases (first page, newest first). Cached; costs one API request when stale.
  `async function githubVersions(ctx: SourceContext, repo: string, perPage = 30): Promise<{ versions: FirmwareVersion[]; stale: boolean }>`

- **mergeVersions** (function) — Catalogue versions first (they carry the hub's checks), then release history that is not already listed.
  `function mergeVersions(catalog: readonly FirmwareVersion[], history: readonly FirmwareVersion[]): FirmwareVersion[]`

- **SourceRules** (interface) — _undocumented_
  `interface SourceRules`

- **CatalogRefresh** (interface) — _undocumented_
  `interface CatalogRefresh`

- **FirmwareSource** (interface) — _undocumented_
  `interface FirmwareSource`

- **firmwareHubSource** (const) — _undocumented_
  `const firmwareHubSource: FirmwareSource`

- **fm1EditorSource** (const) — _undocumented_
  `const fm1EditorSource: FirmwareSource`

- **mvaveSource** (const) — _undocumented_
  `const mvaveSource: FirmwareSource`

- **RepoInfo** (interface) — _undocumented_
  `interface RepoInfo`

- **describeRepo** (function) — _undocumented_
  `async function describeRepo(ctx: SourceContext, repo: string): Promise<RepoInfo>`

- **resolveCommit** (function) — Resolve a branch / tag / abbreviated sha to the full commit sha (the pin).
  `async function resolveCommit(ctx: SourceContext, repo: string, ref: string): Promise<{ sha: string; date: string | null }>`

- **sourceArchiveUrl** (function) — Source archive of one commit (zip). GitHub publishes no hash for it: the commit sha is the pin.
  `function sourceArchiveUrl(repo: string, sha: string): string`

- **githubRecord** (function) — _undocumented_
  `function githubRecord(info: RepoInfo, versions: FirmwareVersion[], at: string): FirmwareRecord`

- **githubRepoSource** (const) — _undocumented_
  `const githubRepoSource: FirmwareSource`

- **localSource** (const) — _undocumented_
  `const localSource: FirmwareSource`

- **FIRMWARE\_SOURCES** (const) — _undocumented_
  `const FIRMWARE_SOURCES: Record<SourceId, FirmwareSource>`

### packages/hub/src/ui.tsx

- **FLASH\_DIALOG\_ID** (const) — Dialog id of the one-click flash dialog registered by @fm1box/bridge/ui (\`FLASH\_DIALOG\` there). Referenced by id, not imported, because the bridge UI depends on this package.
  `const FLASH_DIALOG_ID`

- **openFlash** (function) — Open the one-click flash dialog for one firmware (and version; null = newest). It finds the FM-1, downloads the package when it is not in the library, plans the route and runs every safety gate; one more click flashes.
  `function openFlash(fw: { id: string; name: string; version?: string | null }): void`

- **canFlash** (const) — The one-click flash dialog is available (the bridge UI is loaded).
  `const canFlash`

- **HubFilters** (interface) — _undocumented_
  `interface HubFilters`

- **HubUiState** (interface) — _undocumented_
  `interface HubUiState`

- **HUB\_PAGE** (const) — Rows rendered at first; a catalogue of a thousand entries is paged, never rendered whole on every keystroke.
  `const HUB_PAGE`

- **useHubUi** (const) — _undocumented_
  `const useHubUi`

- **useWorkbench** (const) — Shared by every Firmware Workbench tab (including those other packages register): which firmware and version are open.
  `const useWorkbench`

- **runSearch** (function) — _undocumented_
  `async function runSearch(): Promise<void>`

- **loadSources** (function) — _undocumented_
  `async function loadSources(): Promise<void>`

- **loadRecord** (function) — _undocumented_
  `async function loadRecord(id: string, force = false): Promise<void>`

- **loadShot** (function) — The catalogue picture from the older picture cache (cache only, works offline). New pictures are fetched by hub.media.refresh, which also reads the maker's README, logo and website; browsing a grid never sends a request per card.
  `async function loadShot(id: string): Promise<void>`

- **runJob** (function) — Run a long tool call with progress + cancel. \`key\` identifies the job in the UI (usually the firmware id).
  `async function runJob<T>(key: string, tool: string, input: unknown, label: string): Promise<T | null>`

- **cancelJob** (function) — _undocumented_
  `function cancelJob(key: string): void`

- **downloadFirmware** (function) — _undocumented_
  `async function downloadFirmware(id: string, version?: string | null): Promise<void>`

- **cleanPath** (function) — A typed or pasted path: trimmed, and without the quotes Windows' "Copy as path" puts around it.
  `function cleanPath(text: string | undefined): string`

- **ImportOutcome** (interface) — What one import did: the notice it would show, and the library id when it landed there.
  `interface ImportOutcome`

- **importLocal** (function) — Import one local file (dropped bytes or a path) or folder (path) and show the result. Returns true when it landed in the library.
  `async function importLocal(input: { path?: string; file?: File; attachTo?: string; authorizedBackup?: boolean }): Promise<boolean>`

- **combineImportOutcomes** (function) — One notice for several imports: counts first, then every file that failed or was flagged, so an early failure is never hidden by a later success. Danger when any file was refused or failed its integrity checks.
  `function combineImportOutcomes(outcomes: readonly ImportOutcome[]):`

- **importDropped** (function) — Import everything in a drop, one after the other (each file is hashed, sniffed and filed on its own), then show one combined notice.
  `async function importDropped(dt: DataTransfer | null, authorizedBackup: boolean): Promise<void>`

- **openWorkbench** (function) — _undocumented_
  `function openWorkbench(firmwareId: string, tab?: string): void`

- **localTypeOf** (function) — _undocumented_
  `function localTypeOf(tags: readonly string[] | undefined):`

- **FirmwareBadges** (function) — _undocumented_
  `function FirmwareBadges({ fw }: { fw: BadgeFields })`

- **selectFirmware** (function) — _undocumented_
  `function selectFirmware(id: string): void`

- **FlashButton** (function) — "Flash to FM-1" (OP-18): opens the one-click flash dialog for this firmware (and version). Shown on every grid card, list row, the details pane and the workbench header; not for documentation-only or withdrawn entries. It never selects the card or opens the workbench (clicks and keys stop here).
  `function FlashButton({ fw, version, primary }: { fw: Pick<FirmwareSummary, 'id' | 'name' | 'capability' | 'importStatus'>; version?: string | null; primary?: boolean })`

- **VerifiedBadge** (function) — How a package in the library was checked — never "verified" for a file nothing vouches for. A match with a hash fBox recorded itself is shown as such, not as a verification. \`origin\` (where the hash came from) goes in the tooltip.
  `function VerifiedBadge({ by, origin }: { by: string; origin?: { source: string; at: string | null } | null })`

- **importTypedPath** (function) — Import the path typed into the import field. The field is cleared after a successful import only if it still holds that path: the notice appears before the list refresh that follows an import finishes, and a path typed meanwhile for the next import must not be wiped (it was, which made a second typed import silently do nothing).
  `async function importTypedPath(authorizedBackup = false): Promise<boolean>`

- **FirmwareHubPanel** (function) — _undocumented_
  `function FirmwareHubPanel()`

- **FEATURE\_TAB\_MATCH** (const) — Workbench tabs that deliver each capability in the running app. A package plugs a feature into the workbench by registering a tab whose id matches: \`twin.emulate\` for Emulate; an id ending in \`.modify\`, \`.patch\` or \`.source\` for Modify; an id starting with \`composer.\` or ending in \`.compose\` for Compose.
  `const FEATURE_TAB_MATCH: Record<'emulate' | 'modify' | 'compose', (tabId: string) => boolean>`

- **featureTab** (function) — The workbench tab that delivers \`feature\`, or null when none is plugged in. With \`fw\`, only tabs that apply to that firmware count (a tab's \`appliesTo\` may hide it, e.g. Emulate for a host tool), so the Overview never calls a feature available that the workbench of this firmware does not show.
  `function featureTab(feature: keyof typeof FEATURE_TAB_MATCH, fw?: { capability?: string; kind?: string }): WorkbenchTab | null`

- **FlashMap** (function) — The 1 MiB flash drawn to scale: what the package writes, what its directory declares, and what must not be touched.
  `function FlashMap({ data }: { data: Inspect })`

- **HexPager** (function) — One page of bytes with paging and a hex offset field. The page is fetched by a tool; nothing is held in the window.
  `function HexPager({ hexData, offset, onOffset, children }: { hexData: HexData | undefined; offset: number; onOffset: (o: number) => void; children?: ReactNode })`

- **PackageView** (function) — _undocumented_
  `function PackageView({ data, target, offset, extracted, onTarget, onOffset, onExtract }: { data: Inspect; target: string; offset: number; extracted: string | null; onTarget: (t: string) => void; onOffset: (o: number) => void; onExtract: () `

- **MarkdownView** (function) — Render parsed Markdown blocks as React text nodes (never HTML).
  `function MarkdownView({ blocks, highlight }: { blocks: readonly MdBlock[]; highlight?: string })`

- **CompareView** (function) — _undocumented_
  `function CompareView({ cmp }: { cmp: Compare })`

- **DocsNote** (type) — A message under the Documentation toolbar; a plain string is shown as a warning.
  `type DocsNote`

- **DocsView** (function) — The Documentation tab's view: document list with outline, reader with find highlighting, export into the project's reports/ folder, and the side-by-side comparison with another firmware's documentation.
  `function DocsView(p: { docs: DocRow[] | null; docId: string | null; doc: DocRead | null; blocks: readonly MdBlock[]; find: string; hits: number; note: DocsNote | string | null; other: string; matches: FirmwareSummary[]; cmp: Compare | null;`

- **workbenchTabsFor** (function) — Tabs that apply to a firmware, in order. Exported for tests and for shells that render the frame themselves.
  `function workbenchTabsFor(fw: { capability?: string; kind?: string } | undefined): WorkbenchTab[]`

- **FirmwareWorkbench** (function) — The popup for working with ONE firmware of any type: header, version picker, and tabs contributed by every package.
  `function FirmwareWorkbench({ props }: { props?: { firmwareId?: string; tab?: string; version?: string } })`

- **HUB\_WORKBENCH\_TABS** (const) — _undocumented_
  `const HUB_WORKBENCH_TABS: WorkbenchTab[]`

- **registerHubUi** (function) — _undocumented_
  `function registerHubUi(): void`

- **hubCss** (const) — _undocumented_
  `const hubCss`

- **MediaThumb** (const) — _undocumented_
  `MediaThumb`

- **loadMediaList** (const) — _undocumented_
  `loadMediaList`

## @fm1box/instruments

### packages/instruments/src/PackageActions.tsx

- **ImportInstrumentPackage** (function) — Import a validated instrument/dependency archive into the open project; file selection never runs embedded code.
  `function ImportInstrumentPackage()`

- **InstrumentPackageActions** (function) — Export a reusable instrument bundle and inspect/adapt its dependency closure using Composer. Unresolved target requirements remain visible and no source voice is advertised as independently playable.
  `function InstrumentPackageActions({instrument}:{instrument:Instrument})`

### packages/instruments/src/analysis.ts

- **StereoBuffer** (interface) — Two equally long float channels (nominal full scale ±1) at \`sampleRate\` Hz.
  `interface StereoBuffer`

- **fft** (function) — In-place iterative radix-2 FFT. Length must be a power of two.
  `function fft(re: Float64Array, im: Float64Array): void`

- **Spectrum** (interface) — Magnitude spectrum produced by \`spectrum()\`.
  `interface Spectrum`

- **spectrum** (function) — Hann-windowed magnitude spectrum of \`size\` samples starting at \`offset\` (zero-padded past the end).
  `function spectrum(signal: ArrayLike<number>, sampleRate: number, size = 4096, offset = 0): Spectrum`

- **spectralPeak** (function) — Frequency of the strongest spectral peak, refined by parabolic interpolation.
  `function spectralPeak(spec: Spectrum, minHz = 0, maxHz = Infinity):`

- **bandEnergy** (function) — Sum of magnitudes in \[fromHz, toHz) as energy (sum of squares).
  `function bandEnergy(spec: Spectrum, fromHz: number, toHz: number): number`

- **estimateFundamental** (function) — Fundamental frequency by normalised difference function (YIN without the probabilistic steps) over \`window\` samples at \`offset\`. Returns null when no clear period is found.
  `function estimateFundamental(signal: ArrayLike<number>, sampleRate: number, opts: { offset?: number; window?: number; minHz?: number; maxHz?: number } = {}): number | null`

- **detectOnsets** (function) — Onset times in seconds (amplitude onsets). A peak envelope over a sliding window (default ~23 ms, long enough to span a period of a low bass note) is compared with its value one window earlier; an onset is where it rises by \`ratio\`. Resolution is \`hop\` frames.
  `function detectOnsets(signal: ArrayLike<number>, sampleRate: number, opts: { hop?: number; window?: number; ratio?: number; floor?: number; minGap?: number } = {}): number[]`

- **AudioAnalysis** (interface) — Result of \`analyzeAudio()\`. Levels are linear full-scale values; \`\*Db\` fields are dBFS rounded to 0.1 dB (-Infinity for silence).
  `interface AudioAnalysis`

- **analyzeAudio** (function) — One-stop analysis of a stereo render (statistics over both channels; pitch/onsets on the mono sum).
  `function analyzeAudio(buf: StereoBuffer): AudioAnalysis`

- **CompareTolerances** (interface) — Pass/fail limits for \`compareAudio()\`; omitted fields take the defaults below.
  `interface CompareTolerances`

- **CompareResult** (interface) — Outcome of \`compareAudio()\`. Differences are measured over the common length of both renders.
  `interface CompareResult`

- **compareAudio** (function) — Compare a render against a golden reference. Deterministic renders should be \`identical\`.
  `function compareAudio(a: StereoBuffer, b: StereoBuffer, tolerances: CompareTolerances = {}): CompareResult`

### packages/instruments/src/catalog.ts

- **allComponents** (function) — Every catalogue entry: instruments first, then engines, then node types.
  `function allComponents(): ComponentManifest[]`

- **getComponent** (function) — Full manifest of one catalogue entry by id (an instrument such as \`fm1box.fmBell\`, an engine, or a node type such as \`osc.sine\`), or undefined.
  `function getComponent(id: string): ComponentManifest | undefined`

- **CatalogQuery** (interface) — Filters for \`searchCatalog()\`; all given filters must match.
  `interface CatalogQuery`

- **CatalogEntry** (interface) — Compact search result row (the full manifest is available through \`getComponent\`).
  `interface CatalogEntry`

- **toEntry** (function) — Reduce a manifest to its search-result row.
  `function toEntry(c: ComponentManifest): CatalogEntry`

- **searchCatalog** (function) — Search the catalogue: all words of \`query\` must occur in the id, name, category, tier, tags or description. For instruments and engines the namespace of the id ("fm1box.", "official.") is not searched, so "fm" finds FM instruments rather than everything fBox made.
  `function searchCatalog(q: CatalogQuery = {}, source: ComponentManifest[] = allComponents()):`

- **Instantiated** (interface) — Project objects created by \`instantiateInstrument()\`; the caller adds them to the project (nothing is written here).
  `interface Instantiated`

- **OFFICIAL\_FIRMWARE\_ID** (const) — Project firmware-reference id of the official M-VAVE FM1 Open SDK / firmware (source of \`official\` engines).
  `const OFFICIAL_FIRMWARE_ID`

- **FELUCCA\_FIRMWARE\_ID** (const) — Project firmware-reference id of the community Felucca firmware (source of \`community\` engines).
  `const FELUCCA_FIRMWARE_ID`

- **instantiateInstrument** (function) — Create the project objects for a catalogue entry. - built-in instrument -\> Instrument (kind \`graph\`) + its DspGraph - official / community engine -\> Instrument (kind \`source\`) pointing at the upstream firmware; no graph Node types cannot be instantiated as instruments (add them to a graph instead). The name is made unique among the project's instruments by appending " 2", " 3", … Pure: returns new objects and never mutates \`project\`. Throws for an unknown id or a node type.
  `function instantiateInstrument(catalogId: string, project: Project | null, opts: { name?: string; instrumentId?: string; graphId?: string } = {}): Instantiated`

### packages/instruments/src/commands.ts

- **GraphParam** (type) — An exposed graph parameter (a ParamDef plus the node parameters it drives).
  `type GraphParam`

- **CUSTOM\_KERNELS\_KEY** (const) — Project settings key holding the custom kernels: \`{ \[kernelId\]: CustomKernelInput }\`.
  `const CUSTOM_KERNELS_KEY`

- **SAMPLE\_SLOTS\_KEY** (const) — Project settings key holding the explicit sample-slot order: asset ids, index = slot number.
  `const SAMPLE_SLOTS_KEY`

- **customKernelsOf** (function) — Custom kernels stored in the project (id -\> definition).
  `function customKernelsOf(project: Project): Record<string, unknown>`

- **nodeParamDef** (function) — Parameter definition of a node parameter (built-in or custom kernel), or undefined.
  `function nodeParamDef(project: Project, graph: DspGraph, nodeId: string, paramId: string)`

- **dspCmd** (const) — Undoable command builders for DSP graphs, presets, instruments and custom kernels. Each returns a \`Command\` (label + ops) for \`ProjectStore.apply\`; nothing is applied here. Builders that look up a node, edge, parameter, preset or instrument throw an Error naming it when it does not exist. Values written to node parameters are clamped to the parameter's range (and rounded for int / enum / bool parameters). Pass a \`coalesceKey\` for continuous drags so they collapse into one undo step.
  `const dspCmd`

- **currentValues** (function) — Current values of a graph's exposed parameters (what a preset captures).
  `function currentValues(graph: DspGraph): Record<string, number>`

- **resolveValues** (function) — Split preset keys into those a graph understands and those it does not.
  `function resolveValues(project: Project, graph: DspGraph, values: Record<string, number>):`

- **sampleSlots** (function) — Asset ids bound to sample slots: the explicit list in project settings, else all sample assets in order.
  `function sampleSlots(project: Project): string[]`

### packages/instruments/src/compiler.ts

- **Severity** (type) — Finding severity: any \`error\` makes the compile fail (\`ok: false\`); warnings and info never do.
  `type Severity`

- **Finding** (interface) — One validation result of \`compileGraph\` / \`validateGraph\`. Codes are stable, e.g. errors \`unknown\_node\_type\`, \`type\_mismatch\`, \`unconnected\_input\`, \`illegal\_cycle\`, \`no\_output\`, \`param\_out\_of\_range\`, \`polyphony\_limit\`, \`ram\_limit\`, \`flash\_limit\`, \`cpu\_limit\`; warnings \`unreachable\_node\`, \`ram\_high\`, \`sample\_missing\`; info \`ram\_limit\_unknown\`, \`polyphony\_unused\`.
  `interface Finding`

- **CompileOptions** (interface) — Options of \`compileGraph\` / \`validateGraph\`; all optional.
  `interface CompileOptions`

- **PlanRef** (interface) — A buffer index or control slot; \`voice\` = relative to the per-voice region.
  `interface PlanRef`

- **PlanOp** (type) — One step of a segment, executed once per quantum (per active voice in voice segments): - \`ctl\`: control slot \`dst\` = (base value \`base\`, or 0 when base is -1) + Σ amount·src, clamped to min..max when \`clamp\`; - \`mix\`: audio buffer \`dst\` (+= when \`accumulate\`) Σ gain·src over the quantum's frames; - \`run\`: run the kernel of plan node \`node\` over the quantum.
  `type PlanOp`

- **PlanSegment** (interface) — A run of nodes with the same scope, in execution order. A \`voice\` segment runs once per active voice; its results that feed global nodes are summed into global accumulators (\`sumAudio\` / \`sumCtl\`).
  `interface PlanSegment`

- **PlanNode** (interface) — A compiled node instance: kernel type, scope and where its state, control slots and audio ports live.
  `interface PlanNode`

- **PlanGraphParam** (interface) — An exposed graph parameter in a plan: setting it writes the same value into every target node parameter.
  `interface PlanGraphParam`

- **ccToValue** (function) — Map a controller position 0..127 onto a parameter range along its curve.
  `function ccToValue(p: { min: number; max: number; curve?: 'linear' | 'log' | 'exp' }, cc: number): number`

- **Plan** (interface) — The compiled graph: self-contained, JSON-serialisable, executed identically by \`GraphProcessor\` (host) and the C emitted by \`emitGraphC\` (target). Offsets index the global region or, for \`voice: true\` refs, the region of the voice being processed.
  `interface Plan`

- **NodeCost** (interface) — Estimated cost of one graph node (all its instances: one per voice for voice-scope nodes).
  `interface NodeCost`

- **ResourceReport** (interface) — Estimated target resources of a compiled graph, compared against the hardware profile's limits. All numbers are inferred from the IR (see \`CODE\_BYTES\_PER\_IR\_NODE\`, \`CYCLES\_PER\_OP\_ASSUMED\`), never measured.
  `interface ResourceReport`

- **CompileResult** (interface) — Result of \`compileGraph\`. \`ok\` is false when any finding is an error. Structural errors stop compilation (\`plan\`, \`resources\`, \`voicePlan\` null, \`order\` empty); resource-limit errors (\`ram\_limit\`, \`flash\_limit\`, \`cpu\_limit\`) are found after planning, so the plan and the estimate are still returned with \`ok: false\`.
  `interface CompileResult`

- **CODE\_BYTES\_PER\_IR\_NODE** (const) — Inferred bytes of target code per IR node; replace with measured values once a target build exists.
  `const CODE_BYTES_PER_IR_NODE`

- **CYCLES\_PER\_OP\_ASSUMED** (const) — Inferred CPU cycles per weighted operation on the target; unknown until measured.
  `const CYCLES_PER_OP_ASSUMED`

- **compileGraph** (function) — Validate and compile a DSP graph into a \`Plan\`: resolves node types (built-in + \`opts.customKernels\`), checks parameters, port kinds, cycles (only through \`breaksCycle\` nodes) and the single \`out.stereo\` output, drops nodes that reach neither the output nor a \`util.tap\`, plans voices from \`midi.note\` nodes, schedules nodes topologically into voice / global segments, lays out memory and estimates resources against \`opts.profile\`. Pure and deterministic. Problems are returned as findings, not thrown (an internal scheduler failure, which would be a compiler bug, throws).
  `function compileGraph(graph: DspGraph, opts: CompileOptions = {}): CompileResult`

- **kernelCost** (function) — Per-kernel static cost (one instance, default buffer sizes). All inferred from the IR.
  `function kernelCost(k: CheckedKernel, quantum = 32, sampleRate = 44100):`

- **validateGraph** (function) — Validation only: findings plus the resource estimate when the graph compiles.
  `function validateGraph(graph: DspGraph, opts: CompileOptions = {}):`

### packages/instruments/src/emit-c.ts

- **EmitCOptions** (interface) — Options of \`emitGraphC\`: the compile options plus what to put in the C library.
  `interface EmitCOptions extends CompileOptions`

- **EmitCResult** (interface) — Generated target C for one graph, with the compile findings and size statistics.
  `interface EmitCResult`

- **emitGraphC** (function) — Compile a graph and emit its four C files (fm1box\_dsp.h/.c, fm1box\_graph.h/.c): static memory for all voices, routing, voice allocation, MIDI / parameter handlers and the 128-frame Q23 render entry. Pure string generation; nothing is written to disk. When the graph does not compile \`files\` is empty and \`stats\` null. The output is UNVERIFIED on hardware (see \`stats.verification\`).
  `function emitGraphC(graph: DspGraph, opts: EmitCOptions = {}): EmitCResult`

- **emitProjectGraphC** (function) — Emit the C for one graph of a project, as \`{ path, content }\` files under \`dir\` (default build/gen) — the shape the SDK package's project generator consumes. Hardware profile and custom kernels are taken from the project.
  `function emitProjectGraphC( project: Project, graphId: string, opts: EmitCOptions & { dir?: string } = {}, ): Omit<EmitCResult, 'files'> &`

### packages/instruments/src/gen-c.ts

- **cFloat** (function) — Shortest decimal literal that reads back as exactly this float32.
  `function cFloat(v: number): string`

- **cExpr** (function) — C99 for a typed expression. f32 literals are exact float32 (\`cFloat\`); i32 \`+ - \* \<\< \>\>\>\` go through uint32\_t so overflow wraps as in the host kernels; shift counts are masked to 0..31; sample reads convert int16 to float by k / 32768. Throws for an unknown node kind.
  `function cExpr(e: Expr): string`

- **cStmts** (function) — C99 for a statement list, each line prefixed with \`ind\`; \`loop { }\` becomes \`for (i = 0; i \< n; i++)\`.
  `function cStmts(list: Stmt[], ind: string): string`

- **stateBytes** (function) — RAM of one instance's state struct on a 32-bit target (4-byte float, int32\_t and pointer), excluding buffer storage.
  `function stateBytes(layout: KernelLayout): number`

- **cStructName** (function) — C type name of a kernel's instance state struct (\`osc.sine\` -\> \`fm1box\_k\_osc\_sine\_t\`).
  `function cStructName(id: string): string`

- **cFnName** (function) — C function name of a kernel (\`osc.sine\` -\> \`fm1box\_k\_osc\_sine\`).
  `function cFnName(id: string): string`

- **cKernelStruct** (function) — The instance state struct: f32 state fields, i32 state fields, then a (pointer, length) pair per buffer, in layout order (a struct with no fields gets a dummy \`unused\_\`). The caller owns buffer storage.
  `function cKernelStruct(k: CheckedKernel): string`

- **cKernelProto** (function) — Prototype \`void fm1box\_k\_\<id\>(state \*s, float \*c, float \*const \*a, int32\_t n)\`, placed in FM1BOX\_AUDIO\_CODE: s = instance state, c = control vector, a = audio port pointers (inputs then outputs), n = frames.
  `function cKernelProto(k: CheckedKernel): string`

- **cKernelFn** (function) — Kernel function definition: loads the used state into locals, runs the body, stores the state back. Sample resources read \`fm1box\_samples\[(int32\_t)c\[slot\]\]\` with no range check on the slot index.
  `function cKernelFn(k: CheckedKernel): string`

- **cTable** (function) — A lookup table as \`FM1BOX\_AUDIO\_DATA static const float fm1box\_t\_\<id\>\[\]\` with exact float32 literals, 8 per line.
  `function cTable(t: TableDef): string`

- **DspLibraryC** (interface) — The C kernel library for a set of kernels: fm1box\_dsp.h and fm1box\_dsp.c contents.
  `interface DspLibraryC`

- **emitDspLibrary** (function) — Emit the kernel library for a set of kernels (all built-ins for native/, or just those a graph uses).
  `function emitDspLibrary(lib: Library, kernels: CheckedKernel[], opts: { banner?: string } = {}): DspLibraryC`

### packages/instruments/src/gen-files.ts

- **generateKernelFiles** (function) — Paths are relative to packages/instruments/.
  `function generateKernelFiles(): Record<string, string>`

### packages/instruments/src/gen-ts.ts

- **tsExpr** (function) — TypeScript for a typed expression with float32 semantics: every f32 operation is wrapped in \`f()\` (Math.fround), i32 arithmetic uses \`\| 0\` / Math.imul so it wraps like C. Throws when a library call is still present (run \`inlineCalls\` first).
  `function tsExpr(e: Expr): string`

- **tsStmts** (function) — TypeScript for a statement list, each line prefixed with \`ind\`; \`loop { }\` becomes \`for (let i = 0; i \< n; i++)\`.
  `function tsStmts(list: Stmt[], ind: string): string`

- **tsKernel** (function) — One host kernel as a \`KernelFn\`-shaped function \`k\_\<id\>\`: inlines library calls, loads only the state, control slots, audio ports and sample resources the body uses, runs the body and writes state back.
  `function tsKernel(k: CheckedKernel, lib: Library): string`

- **generateTsModule** (function) — The whole generated module: library functions, kernels, and the id -\> function table.
  `function generateTsModule(lib: Library, kernels: CheckedKernel[]): string`

### packages/instruments/src/index.ts

- **PACKAGE** (const) — npm name of this package (the same string the tools are registered under).
  `const PACKAGE`

### packages/instruments/src/inline.ts

- **inlineCalls** (function) — Return a new body with every library call expanded in place (callee locals renamed \`\<fn\>\_\<n\>\_\<name\>\`, results in \`\<fn\>\_\<n\>\_ret\`) and min/max operands hoisted into temporaries \`t\_\<n\>\`. Introduced locals have slot -1, so the result is for code generation only, not for the interpreter. The input is not mutated.
  `function inlineCalls(body: Stmt[], lib: Library): Stmt[]`

### packages/instruments/src/instance.ts

- **bufferFrames** (function) — Frames of each declared buffer for the given (static) parameter values. An \`msParam\` buffer gets ceil(ms · sampleRate / 1000) + 4 frames (the parameter clamped to its range, plus 4 spare frames).
  `function bufferFrames(k: CheckedKernel, params: Record<string, number>, sampleRate: number): number[]`

- **instanceSeed** (function) — Deterministic PRNG seed for \`init: 'seed'\` state fields; differs per node and per voice so voices decorrelate.
  `function instanceSeed(nodeIndex: number, voice: number): number`

- **InstanceSizes** (interface) — Slot counts of one instance (excluding buffer storage): f32 state fields, i32 slots (i32 state plus an (offset, length) pair per buffer), control-vector slots and audio-port entries.
  `interface InstanceSizes`

- **instanceSizes** (function) — Region sizes one instance of \`k\` needs; see \`InstanceSizes\`.
  `function instanceSizes(k: CheckedKernel): InstanceSizes`

- **resetInstance** (function) — Reset the state of one instance in place: state fields to their \`init\` values (\`seed\` fields to \`seed\`), buffer (offset, length) pairs written after the i32 state, and buffer contents zeroed. \`bufOffsets\[i\]\` is the absolute offset in F of buffer i, \`bufLens\[i\]\` its length in frames.
  `function resetInstance( k: CheckedKernel, F: Float32Array, I: Int32Array, fo: number, io: number, bufOffsets: ArrayLike<number>, bufLens: ArrayLike<number>, seed: number, ): void`

- **HarnessOptions** (interface) — Options of \`KernelHarness\`.
  `interface HarnessOptions`

- **KernelHarness** (class) — Runs one kernel instance in isolation (unit tests, equivalence tests, node previews).
  `class KernelHarness`

### packages/instruments/src/interp.ts

- **KernelRuntimeError** (class) — Thrown by an interpreted kernel at run time when it does something that would be undefined behaviour in the generated C: a buffer / table / sample index outside 0..len-1, or \`int(x)\` with x outside the int32 range. The message names the kernel (or library function) and the offending access.
  `class KernelRuntimeError extends Error`

- **interpretKernel** (function) — Build a host kernel function from a checked kernel by interpretation.
  `function interpretKernel(k: CheckedKernel, lib: Library): KernelFn`

### packages/instruments/src/kernels.ts

- **LIBRARY\_SOURCE** (const) — Pure library functions. Every transcendental is built from float32 arithmetic and tables so that host and target agree bit for bit.
  `const LIBRARY_SOURCE`

- **KERNEL\_SOURCES** (const) — Every built-in kernel definition, in palette / generation order (this order is the order of the generated host kernels and of the prototypes in native/fm1box\_dsp.h). Edit here, then regenerate (see the file header).
  `const KERNEL_SOURCES: KernelSource[]`

- **KERNEL\_CATEGORIES** (const) — Palette categories in display order; every \`KernelSource.category\` is one of these (\`custom\` = user-defined FKL kernels).
  `const KERNEL_CATEGORIES`

### packages/instruments/src/lang.ts

- **Ty** (type) — FKL value types: 32-bit IEEE float, wrapping 32-bit signed integer, and the comparison result type (not storable).
  `type Ty`

- **PortKind** (type) — Port signal class. \`audio\`: one float32 buffer per block (one sample per frame, nominally -1..1); \`control\`: one float32 value per block on the control bus; \`event\`: a control-bus value that carries a trigger / gate (non-zero = on).
  `type PortKind`

- **PortSpec** (interface) — One input or output of a kernel, as declared in its FKL definition.
  `interface PortSpec`

- **KParam** (interface) — A kernel parameter. Parameters occupy the first slots of the instance's control vector (in declaration order) and are read by the body as float32 regardless of \`type\`.
  `interface KParam`

- **StateSpec** (interface) — A persistent per-instance state variable (kept between blocks; one 4-byte field of the C state struct).
  `interface StateSpec`

- **BufferSpec** (interface) — A float32 delay line / scratch buffer owned by the instance (4 bytes per frame). Its length is fixed at compile time; the body reads / writes it as \`id\[k\]\` (k: i32) and gets its length with \`len(id)\`. The kernel must keep k in 0..len-1: the generated TS and C do not bounds-check (out of range is undefined behaviour in C); only the interpreter traps it (KernelRuntimeError).
  `interface BufferSpec`

- **ResourceSpec** (interface) — A read-only external resource: a mono 16-bit sample from the project's sample slots (see \`SampleRes\`).
  `interface ResourceSpec`

- **KernelScope** (type) — Polyphony scope of a kernel instance; see \`KernelSource.scope\`.
  `type KernelScope`

- **KernelSource** (interface) — The single-source definition of a DSP kernel: metadata plus an FKL body (\`code\`). All back ends (host TS, interpreter, C99) are derived from it, so this is also the documentation source for the firmware kernel.
  `interface KernelSource`

- **Expr** (type) — Typed FKL expression node (output of the checker, input of every back end). \`index\`/\`slot\` fields are resolved positions: state index in the layout, control-vector slot, audio-port slot, local slot.
  `type Expr`

- **Stmt** (type) — Typed FKL statement node. \`aout\` writes the current frame of an audio output, \`cout\` a control output; \`loop\` is the per-frame loop.
  `type Stmt`

- **typeOf** (function) — Static type of a typed expression (control values, audio samples, buffer/table/sample reads and \`sr\` are f32; counts and indices are i32).
  `function typeOf(e: Expr): Ty`

- **FnDef** (interface) — A checked pure library function (\`fn name(a, b: i32) -\> f32 { …; return e; }\`); inlined into kernels by the TS back end, \`static inline\` in C.
  `interface FnDef`

- **KernelLayout** (interface) — Memory layout of one kernel instance, shared by every back end (see the calling convention in runtime.ts): the order of state fields, control-vector slots and audio-port slots. Changing the order of a kernel's declarations changes this layout (and the C struct).
  `interface KernelLayout`

- **CheckedKernel** (interface) — A kernel that passed the type checker: its definition, layout, typed body and cost estimate.
  `interface CheckedKernel`

- **TableDef** (interface) — A read-only float32 lookup table (emitted as a \`static const float\[\]\` in C; 4 bytes per entry).
  `interface TableDef`

- **Library** (interface) — The checked library kernels may call: pure functions and lookup tables, by name.
  `interface Library`

- **KernelError** (class) — Parse / type / layout error in FKL source or a kernel definition. \`where\` names the kernel or library (prefixed to the message); \`pos\` is the character offset in the source when known.
  `class KernelError extends Error`

- **layoutOf** (function) — Derive the instance layout from a definition (pure; does not check the body).
  `function layoutOf(def: KernelSource): KernelLayout`

- **exprCost** (function) — Weighted operation count of an expression: add/sub/mul/compare/select = 1, divide = 4, sqrt = 6, memory read = 2.
  `function exprCost(e: Expr, lib: Library): number`

- **compileLibrary** (function) — Parse and check a library of pure functions (\`fn name(a, b: i32) -\> f32 { …; return e; }\`).
  `function compileLibrary(source: string, tables: TableDef[]): Library`

- **compileKernel** (function) — Check a kernel definition (metadata + body) against a library. Throws KernelError with an actionable message.
  `function compileKernel(def: KernelSource, lib: Library): CheckedKernel`

- **cName** (function) — C / TS identifier for a kernel id ("osc.sine" -\> "osc\_sine").
  `function cName(id: string): string`

- **collectUsage** (function) — Names a body actually touches, so back ends only declare what is used. Keys: \`state:x\`, \`ctl:x\`, \`ain:x\`, \`aout:x\`, \`buf:x\`, \`res:x\`, \`nf\`, \`sr\`.
  `function collectUsage(body: Stmt[]): Set<string>`

### packages/instruments/src/library.ts

- **getLibrary** (function) — The checked FKL library (pure functions + lookup tables), compiled on first use and cached. Throws KernelError if the built-in library source is invalid.
  `function getLibrary(): Library`

- **builtinKernels** (function) — All built-in kernels in definition order.
  `function builtinKernels(): CheckedKernel[]`

- **getBuiltinKernel** (function) — The checked built-in kernel with this id, or undefined (custom kernels are resolved by \`KernelSet\`).
  `function getBuiltinKernel(id: string): CheckedKernel | undefined`

### packages/instruments/src/manifest.ts

- **ComponentPort** (const) — Schema of a component port as shown in the catalogue (hidden kernel ports are omitted).
  `const ComponentPort`

- **ComponentParam** (const) — Schema of a component parameter: a project-model ParamDef plus static / modulatable flags.
  `const ComponentParam`

- **ResourceCost** (const) — Resource cost of one instance. Labelled \`inferred\` until measured on a device.
  `const ResourceCost`

- **TargetSupport** (const) — Schema of a per-target support claim. \`unverified\` means code exists but has not been built / run there.
  `const TargetSupport`

- **ControlHint** (const) — Schema of a suggested hardware-control mapping for a parameter (knob slot and optional MIDI CC 0..127).
  `const ControlHint`

- **EvidenceItem** (const) — Schema of one sourced claim about an engine: the claim, where it is established (\`cite\`), and how firmly.
  `const EvidenceItem`

- **EngineInfo** (const) — Extra facts for engines inventoried from firmware/SDK sources (never fBox originals).
  `const EngineInfo`

- **ComponentManifest** (const) — Schema of a catalogue entry: a node type, an fBox instrument template or an inventoried firmware engine, with its ports, parameters, presets, estimated cost, per-target support and provenance.
  `const ComponentManifest`

- **BUILTIN\_PROVENANCE** (const) — Provenance stamped on every fBox built-in kernel / instrument (origin \`fm1box-builtin\`, no upstream code).
  `const BUILTIN_PROVENANCE: Provenance`

- **manifestFromKernel** (function) — Manifest of a kernel (built-in or custom).
  `function manifestFromKernel(k: CheckedKernel, tier: 'fm1box-builtin' | 'custom' = 'fm1box-builtin'): ComponentManifest`

- **builtinNodeManifests** (function) — Manifests of all built-in node types.
  `function builtinNodeManifests(): ComponentManifest[]`

- **getNodeManifest** (function) — Manifest of a built-in node type by kernel id (e.g. \`osc.sine\`); undefined for custom kernels.
  `function getNodeManifest(id: string): ComponentManifest | undefined`

### packages/instruments/src/node.ts

- **MidiScriptSchema** (const) — MIDI event script: times in seconds; \`notes\` is shorthand for note-on/off pairs.
  `const MidiScriptSchema`

- **createInstrumentsTools** (function) — The \`instrument.\*\` and \`dsp.\*\` tools: catalogue search/describe, add/remove instruments, parameters and presets; list/describe node types; read and edit graphs (add/remove nodes, connect/disconnect, set/expose parameters, polyphony, custom FKL nodes); validate / estimate; render to WAV, golden-compare and emit C. Read tools need \`project.read\` (catalogue/node listings need none); edits need \`project.write\` and go through \`host.apply\` as one undoable, attributed command each. \`dsp.render\` writes WAVs under reports/audio/, \`dsp.emitC\` writes C under build/dsp/\<graph\>/ (both inside the project only). Failures use tool error codes \`not\_found\`, \`invalid\_input\`, \`out\_of\_range\`, \`conflict\`, \`in\_use\`, \`graph\_invalid\`, \`kernel\_invalid\`, \`preset\_mismatch\`, \`nothing\_to\_save\`, \`invalid\_file\`, \`unsupported\`.
  `function createInstrumentsTools(host: HostServices): ToolDef[]`

- **registerInstrumentsTools** (function) — Register all instrument / DSP tools (see \`createInstrumentsTools\`) under the source \`@fm1box/instruments\`.
  `function registerInstrumentsTools(registry: ToolRegistry, host: HostServices): void`

### packages/instruments/src/official.ts

- **OFFICIAL\_ENGINES** (const) — Engines of the official M-VAVE FM-1 firmware (tier \`official\`, kind \`engine\`): on the device each lives in the proprietary \`libfm1\_engine.a\`; fBox cannot render them. Parameters are raw integer pot positions 0..max as published by the SDK, each fact cited with its evidence and confidence.
  `const OFFICIAL_ENGINES: ComponentManifest[]`

- **COMMUNITY\_ENGINES** (const) — Engines of the community Felucca firmware (hugelton/Felucca-Engines, MIT; tier \`community\`): not on the official firmware. Each lists its eight edit parameters (raw integers) and transcribed presets, with citations.
  `const COMMUNITY_ENGINES: ComponentManifest[]`

### packages/instruments/src/patches.ts

- **GraphBuilder** (class) — Small fluent builder for DspGraphs; edge kinds are taken from the kernel definitions.
  `class GraphBuilder`

- **autoLayout** (function) — Left-to-right layered layout by longest path from the sources (feedback edges ignored).
  `function autoLayout(nodes: DspNode[], edges: DspGraph['edges']): void`

- **InstrumentTemplate** (interface) — A built-in fBox instrument: a DSP graph template plus presets and a demo phrase.
  `interface InstrumentTemplate`

- **INSTRUMENT\_TEMPLATES** (const) — All built-in instruments in catalogue order (fBox originals built from fBox kernels, not official engines).
  `const INSTRUMENT_TEMPLATES: InstrumentTemplate[]`

- **getInstrumentTemplate** (function) — Built-in instrument by catalogue id (e.g. \`fm1box.fmBell\`), or undefined.
  `function getInstrumentTemplate(id: string): InstrumentTemplate | undefined`

- **DRUM\_PATTERN** (const) — A longer drum pattern (two bars at 120 bpm) for golden tests.
  `const DRUM_PATTERN: MidiScript`

### packages/instruments/src/processor.ts

- **Tap** (interface) — A scope tap: the recent history of one audio buffer of the running graph (for oscilloscopes / meters).
  `interface Tap`

- **Meter** (interface) — Output level meter of a GraphProcessor (linear full-scale values; updated by process()).
  `interface Meter`

- **GraphProcessor** (class) — Executes a compiled \`Plan\` in real time: built-in nodes through the generated host kernels, custom kernels through the interpreter. Handles voice allocation (poly / mono / legato, stealing), note / CC / pitch-bend / sustain events, parameter changes, sample slots, taps and output metering. Throws on construction for an unsupported plan version, a built-in type without a generated kernel, or a custom kernel missing from \`plan.customKernels\`. \`opts.tapSize\` sets the tap ring-buffer length.
  `class GraphProcessor`

- **ProcessorHost** (class) — Glitch-free hot swap. Build the next GraphProcessor off the audio thread (compile + construct), hand it to \`swap()\`, and the host switches at the next block boundary with a one-block crossfade. Held notes are replayed into the new processor so sustained notes survive an edit.
  `class ProcessorHost`

### packages/instruments/src/registry.ts

- **CustomKernelSchema** (const) — Schema of a user-defined kernel (stored in project settings under \`instruments.customKernels\`).
  `const CustomKernelSchema`

- **CustomKernelInput** (type) — A custom kernel as stored / submitted (before zod defaults are applied); its category is always \`custom\`.
  `type CustomKernelInput`

- **checkCustomKernel** (function) — Validate and compile a custom kernel. Throws KernelError (message names the problem and position).
  `function checkCustomKernel(input: unknown): CheckedKernel`

- **KernelSet** (class) — Resolve kernels for a graph: built-ins plus the project's custom kernels (invalid ones are reported, not thrown).
  `class KernelSet`

### packages/instruments/src/render.ts

- **MidiEvent** (type) — One scripted performance event at time \`t\` (seconds from the start): note on/off (note 0..127, velocity 1..127, default 100), CC (controller and value 0..127), pitch bend (-1..1), a parameter or preset change (graph parameter ids or "node.param" keys), or all notes off.
  `type MidiEvent`

- **MidiScript** (interface) — Times are seconds from the start. Events take effect at the next control-block boundary (as on the device).
  `interface MidiScript`

- **note** (function) — Convenience: a note-on / note-off pair.
  `function note(t: number, pitch: number, duration: number, velocity = 100): MidiEvent[]`

- **RenderOptions** (interface) — Options of \`renderGraph\`: compile options plus render settings.
  `interface RenderOptions extends CompileOptions`

- **RenderError** (class) — Thrown when a render cannot run: the graph does not compile (\`findings\` holds why) or the duration is invalid (\`findings\` empty).
  `class RenderError extends Error`

- **MAX\_RENDER\_SECONDS** (const) — Longest offline render, in seconds (10 minutes); longer scripts are rejected with RenderError.
  `const MAX_RENDER_SECONDS`

- **renderPlan** (function) — Render an already compiled plan for \`script.duration\` seconds. Events are applied in time order (ties keep script order) at the control-block boundary at or after their time. Throws RenderError for a duration outside (0, MAX\_RENDER\_SECONDS\].
  `function renderPlan(plan: Plan, script: MidiScript, opts: Pick<RenderOptions, 'blockSize' | 'sampleData' | 'preset'> = {}): StereoBuffer`

- **renderGraph** (function) — Compile and render a graph. Throws RenderError (with the validation findings) when it does not compile.
  `function renderGraph(graph: DspGraph, script: MidiScript, opts: RenderOptions = {}): StereoBuffer &`

- **encodeWav** (function) — Encode as PCM WAV (16- or 24-bit, stereo). Samples are scaled by 2^(bits-1), rounded to nearest and saturated.
  `function encodeWav(buf: StereoBuffer, bits: 16 | 24 = 16): Uint8Array`

- **decodeWav** (function) — Decode PCM 16/24-bit or 32-bit float WAV (mono is duplicated to both channels).
  `function decodeWav(bytes: Uint8Array): StereoBuffer`

- **toQ23Interleaved** (function) — Convert to the device block format: interleaved stereo, signed Q23 in int32 (rounded to nearest, saturated). Mirrors \`fm1box\_q23()\` in the emitted C exactly.
  `function toQ23Interleaved(buf: StereoBuffer): Int32Array`

### packages/instruments/src/runtime.ts

- **SampleRes** (interface) — A sample resource as kernels see it (slot \`k\` of \`R\`; the C side is \`fm1box\_sample\_t\` with int16 data).
  `interface SampleRes`

- **KernelFn** (type) — A host kernel: processes one block of \`n\` frames for one instance, in place. Reads/writes state in F/I at offsets fo/io, control values in C from co, audio through the port table P from po, at sample rate \`sr\` (Hz). Must not allocate. Implemented by the generated kernels and by \`interpretKernel\`.
  `type KernelFn`

- **EMPTY\_SAMPLE** (const) — Placeholder for an unassigned sample slot: zero frames (reads must be guarded by \`len()\`), 44100 Hz.
  `const EMPTY_SAMPLE: SampleRes`

- **SAMPLE\_SLOTS** (const) — Number of sample slots a graph can address (valid slot indices 0..127).
  `const SAMPLE_SLOTS`

- **quantizeSample** (function) — Quantise float samples to the 16-bit grid used on the target.
  `function quantizeSample(data: ArrayLike<number>, rate: number): SampleRes`

### packages/instruments/src/tables.ts

- **SINE\_SIZE** (const) — Entries per sine cycle in the \`sine\` table (the table has SINE\_SIZE + 1 entries; the last is a guard copy of the first).
  `const SINE_SIZE`

- **WT\_FRAMES** (const) — Single-cycle frames in the built-in \`wavetable\` (sine, warm, triangle, soft saw, saw, square, 25 % pulse, formant).
  `const WT_FRAMES`

- **WT\_SIZE** (const) — Samples per wavetable frame; each frame is stored with one extra guard sample (WT\_SIZE + 1 entries).
  `const WT_SIZE`

- **kernelTables** (function) — The library tables \`sine\` (1025 entries), \`pow2\` (128 entries, 2^(i-64)) and \`wavetable\` (8 × 257), computed once and cached. On the target they cost 4 bytes per entry of read-only data.
  `function kernelTables(): TableDef[]`

- **TABLES** (const) — Tables keyed by id, for the generated host kernels.
  `const TABLES: Record<string, Float32Array>`

### packages/instruments/src/ui-model.ts

- **DSP\_NODE\_MIME** (const) — Drag-and-drop MIME type carrying a node type id from the palette onto the graph editor.
  `const DSP_NODE_MIME`

- **INSTRUMENT\_MIME** (const) — Drag-and-drop MIME type carrying a catalogue instrument id.
  `const INSTRUMENT_MIME`

- **PORT\_COLORS** (const) — Wire / handle colour per port kind in the graph editor.
  `const PORT_COLORS: Record<PortKind, string>`

- **profileOf** (function) — The project's hardware profile, or undefined when its id is unknown (limits are then not checked).
  `function profileOf(project: Project): HardwareProfile | undefined`

- **analyzeGraph** (function) — Compile for live validation / cost display. Cheap enough to run on every edit (pure, no audio).
  `function analyzeGraph(project: Project, graph: DspGraph): CompileResult`

- **paramToNorm** (function) — Slider position 0..1 for a parameter value (log curve for log parameters with a positive range).
  `function paramToNorm(p: RangeLike, value: number): number`

- **normToParam** (function) — Inverse of \`paramToNorm\`: parameter value for slider position t (0..1, clamped), then rounded (whole numbers for int / enum / bool, \`step\` multiples, else 4 significant digits) and clamped to min..max.
  `function normToParam(p: RangeLike, t: number): number`

- **formatParamValue** (function) — Display text of a parameter value: the option label for enums, on/off for bools, else a number with precision by magnitude plus the unit.
  `function formatParamValue(p: RangeLike, value: number): string`

- **paramStep** (function) — A sensible step for a NumberInput editing this parameter.
  `function paramStep(p: RangeLike): number`

- **formatBytes** (const) — Byte count as text in B, KiB (1 decimal) or MiB (2 decimals), binary units.
  `const formatBytes`

- **PortView** (interface) — A visible port of a node in the graph editor (hidden kernel ports are omitted).
  `interface PortView`

- **ParamView** (interface) — A node parameter in the editor: its definition, current value, whether an edge modulates it, and the graph parameter exposing it (if any).
  `interface ParamView`

- **NodeView** (interface) — Everything the graph editor shows for one node.
  `interface NodeView`

- **EdgeView** (interface) — An edge in the editor. Handles are \`out:\<port\>\` / \`in:\<port\>\`; \`label\` shows the amount (×a) when it is not 1 or the edge modulates a parameter; \`broken\` marks dangling edges and edges with a compile error.
  `interface EdgeView`

- **GraphView** (interface) — The whole editor view of a graph, with the compile result and error / warning counts.
  `interface GraphView`

- **NODE\_PARAM\_ROWS** (const) — Maximum number of (non-static) parameter rows drawn inside a node card.
  `const NODE_PARAM_ROWS`

- **buildGraphView** (function) — Everything the graph editor draws, derived from the project (pure).
  `function buildGraphView(project: Project, graph: DspGraph, compiled: CompileResult = analyzeGraph(project, graph)): GraphView`

- **handleKind** (function) — Kind of a handle ("in:port" / "out:port") on a node, or null when it does not exist.
  `function handleKind(project: Project, graph: DspGraph, nodeId: string, handle: string | null | undefined): PortKind | null`

- **ConnectionRequest** (interface) — A connection attempt from the editor: node ids and \`out:\<port\>\` / \`in:\<port\>\` handles, optional amount (default 1).
  `interface ConnectionRequest`

- **connectCommand** (function) — Try a connection. Returns the command, or the reason it is not allowed (the same finding the compiler would report: type mismatch, unknown port, compile-time parameter, feedback loop without a delay).
  `function connectCommand(project: Project, graph: DspGraph, c: ConnectionRequest):`

- **addNodeCommand** (function) — Add a node of \`type\` at a position, with a readable unique id.
  `function addNodeCommand(project: Project, graph: DspGraph, type: string, pos: { x: number; y: number }):`

- **deleteSelectionCommand** (function) — Remove nodes and/or edges in one undo step (graph parameters lose the targets that pointed at removed nodes).
  `function deleteSelectionCommand(project: Project, graph: DspGraph, nodeIds: string[], edgeIds: string[]): Command | null`

- **exposeNodeParamCommand** (function) — Expose a node parameter as a graph parameter (id derived from the node and parameter).
  `function exposeNodeParamCommand(project: Project, graph: DspGraph, nodeId: string, paramId: string):`

- **addCatalogEntryCommand** (function) — Add a catalogue instrument or engine to the project (Instrument + DspGraph for fBox instruments).
  `function addCatalogEntryCommand(project: Project, catalogId: string, name?: string):`

- **newInstrumentCommand** (function) — A new empty graph instrument (just an output node) to build from scratch.
  `function newInstrumentCommand(project: Project, name = 'New instrument'):`

### packages/instruments/src/ui.tsx

- **instrumentsCss** (const) — Stylesheet of the instrument library, DSP graph editor and inspectors (\`.fm-dsp\*\`, \`.fm-inst\*\`); the shell injects it once.
  `const instrumentsCss`

- **useToolAvailable** (function) — Whether a tool is registered in the main process (false until known, and during server rendering).
  `function useToolAvailable(name: string): boolean`

- **DspGraphEditorProps** (interface) — Props of \`DspGraphEditor\`.
  `interface DspGraphEditorProps`

- **DspGraphEditor** (function) — Node-based DSP editor: typed ports, drag-and-drop from the library, live validation and cost.
  `function DspGraphEditor({ graphId, fixedSize }: DspGraphEditorProps)`

- **InstrumentLibrary** (function) — Left panel: catalogue of fBox instruments, firmware engines and node types, plus the project's own instruments.
  `function InstrumentLibrary({ initialFilter = 'all' }: { initialFilter?: LibraryFilter })`

- **InstrumentInspector** (function) — Inspector for an instrument (the given id, else the selected one): name, tier / licence / provenance, exposed parameters, presets, source confidence and package export/integration actions. Source candidates are labeled separately from confirmed engines. Property edits are undoable; exported/copied files persist.
  `function InstrumentInspector({ instrumentId }: { instrumentId?: string })`

- **NodeInspector** (function) — Inspector for a DSP node (the given id, else the first selected node of the active graph): name, findings, parameters (with Expose), connections and estimated cost.
  `function NodeInspector({ graphId, nodeId }: { graphId?: string; nodeId?: string })`

- **GraphInspector** (function) — Inspector for a DSP graph (the given id, else the active graph): name, polyphony and voice plan, actions (audition / offline render / generate C, shown only when those tools are registered), validation findings, estimated target resources against the hardware profile, and exposed parameters.
  `function GraphInspector({ graphId }: { graphId?: string })`

- **registerInstrumentsUi** (function) — Panels: instruments.graphEditor center of the DSP and Instruments workspaces instruments.library left of the Instruments, DSP and Screens workspaces plus the \`instrument\`, \`node\` and \`graph\` inspectors.
  `function registerInstrumentsUi(): void`

## @fm1box/motion

### packages/motion/src/commands.ts

- **motionCmd** (const) — _undocumented_
  `const motionCmd`

### packages/motion/src/cost.ts

- **RenderTargetFact** (interface) — _undocumented_
  `interface RenderTargetFact<T>`

- **RenderTarget** (interface) — The display/memory facts the cost model needs, each with where it came from.
  `interface RenderTarget`

- **DEFAULT\_ASSUMED\_REDRAW\_HZ** (const) — App redraw rate assumed when neither the caller nor discovery establishes one.
  `const DEFAULT_ASSUMED_REDRAW_HZ`

- **DEFAULT\_ASSUMED\_DISPLAY\_BUS\_HZ** (const) — Display SPI clock assumed for the frame-time estimate: 12 MHz, the \`baud\` 4 divider of the 60 MHz peripheral clock that M-VAVE's FM1 Open kit, felucca-bsp's default and the stock firmware use. Community measurement on that setting: "a 240x72 strip took 23 ms" (vendor/upstream/sbegueria\_\_fm1-dev-wiki/docs/Display.md:85-90), which is what 240\*72\*16 bit / 12 MHz predicts (23.04 ms). Firmwares that run the panel at \`baud\` 0 reach about 44 MHz effective.
  `const DEFAULT_ASSUMED_DISPLAY_BUS_HZ`

- **DEFAULT\_ASSUMED\_CPU\_HZ** (const) — CPU clock assumed when the profile does not establish one: 360 MHz, what the stock 015 bootloader and current m-bootloader hand the app (Clocks-and-Power.md:14-19; 320 MHz under the V16 boot area).
  `const DEFAULT_ASSUMED_CPU_HZ`

- **ASSUMED\_CYCLES\_PER\_PIXEL** (const) — CPU cycles per pixel of each kind of compositor work, for the frame-time estimate. NOT measured: chosen as plausible for a 32-bit core writing RGB565 from XIP flash/SRAM. \`render\` stands for the screen renderer producing a row pixel (its real cost depends on widget content), \`copy\` a 16-bit move, \`blend\` an RGB565 5-bit alpha mix.
  `const ASSUMED_CYCLES_PER_PIXEL`

- **renderTargetFromProfile** (function) — Derive the render target from a hardware profile. The band buffer is not a structured profile field: it is read from the profile note "NNNxMM-pixel band buffer" (verified-source for the FM-1). The app redraw rate is NOT established by discovery (the stock app redraws on events), so unless the caller supplies one the model assumes min(panel refresh, 30) fps and says so.
  `function renderTargetFromProfile(profile: HardwareProfile, opts: { redrawHz?: number } = {}): RenderTarget`

- **spriteEnvOf** (function) — Sprite geometry (size of ONE frame) for a motion, from its asset; undefined when missing or incomplete. A sprite asset is a sheet as screen.importImage stores it: \`width\` x \`height\` is the whole PNG and the \`frames\` are stacked vertically, so a frame is \`width\` x \`height / frames\` (a height that does not divide by the frame count is not a valid sheet).
  `function spriteEnvOf(project: Pick<Project, 'assets'> | null | undefined, motion: Motion): MotionEnv['sprite']`

- **spriteSheetErrorOf** (function) — Why a motion's sprite asset is not a usable sheet although its size is known (height not divisible by the frame count); undefined when the sheet is fine or when the asset is missing / unsized (that is \`sprite\_missing\`).
  `function spriteSheetErrorOf(project: Pick<Project, 'assets'> | null | undefined, motion: Motion): string | undefined`

- **motionEnvFor** (function) — MotionEnv for a project motion on a hardware profile (with the reason when its sprite sheet is invalid).
  `function motionEnvFor(project: Pick<Project, 'assets'> | null | undefined, motion: Motion, size: { width: number; height: number }): MotionEnv`

- **CostClass** (type) — _undocumented_
  `type CostClass`

- **CostThresholds** (interface) — _undocumented_
  `interface CostThresholds`

- **DEFAULT\_COST\_THRESHOLDS** (const) — _undocumented_
  `const DEFAULT_COST_THRESHOLDS: CostThresholds`

- **COST\_WEIGHTS** (const) — Relative weights of the per-pixel work (inferred, not measured).
  `const COST_WEIGHTS`

- **TABLE\_BYTES** (const) — Bytes per table entry in the generated C (see emit.ts / fm1box\_flow.h).
  `const TABLE_BYTES`

- **MotionCost** (interface) — Estimated (inferred, never measured) cost of one motion on the render target, with its classification.
  `interface MotionCost`

- **estimateMotionCost** (function) — Estimate what a motion costs on the target. \`project\` is used to size the sprite asset and to judge widget tracks; it may be omitted for a bare motion.
  `function estimateMotionCost( motion: Motion, target: RenderTarget, opts: { project?: Pick<Project, 'assets' | 'screens'> | null; thresholds?: Partial<CostThresholds>; suggest?: boolean } = {}, ): MotionCost`

- **estimateProjectMotionCost** (function) — Estimate a project motion on the project's hardware profile.
  `function estimateProjectMotionCost(project: Project, motionId: string, profile: HardwareProfile, opts: { redrawHz?: number; thresholds?: Partial<CostThresholds> } = {}): MotionCost`

### packages/motion/src/easing.ts

- **Q15\_ONE** (const) — _undocumented_
  `const Q15_ONE`

- **Q15\_HALF** (const) — _undocumented_
  `const Q15_HALF`

- **EASING\_IDS** (const) — Order is the numeric easing id stored in the generated C tables. Keep in sync with fm1box\_flow.h.
  `const EASING_IDS: readonly Easing[]`

- **MAX\_MOTION\_MS** (const) — Longest motion the fixed-point time conversion supports without overflowing 32 bits.
  `const MAX_MOTION_MS`

- **TRACK\_VALUE\_MIN** (const) — Track values are stored as int16 on the device.
  `const TRACK_VALUE_MIN`

- **TRACK\_VALUE\_MAX** (const) — _undocumented_
  `const TRACK_VALUE_MAX`

- **easeQ15** (function) — Eased progress for linear progress \`u\` (Q15). Input is clamped; every easing returns exactly 0 at u \<= 0 and exactly 32768 at u \>= 32768.
  `function easeQ15(easing: Easing, u: number): number`

- **timeToQ15** (function) — Linear progress in Q15 for \`elapsed\` of \`duration\` (both in ms, duration \<= MAX\_MOTION\_MS).
  `function timeToQ15(elapsedMs: number, durationMs: number): number`

- **lerpQ15** (function) — Interpolate two int16 values by eased progress \`e\` (Q15), rounding half away from \`a\`: a ± ((\|b - a\| \* e + 16384) \>\> 15). \|b - a\| \<= 65535 keeps the product below 2^31.
  `function lerpQ15(a: number, b: number, e: number): number`

- **easingTable** (function) — Sampled curve (steps + 1 points, Q15) — used by tests and to draw easing previews.
  `function easingTable(easing: Easing, steps = 16): number[]`

- **clampTrackValue** (function) — Clamp and round a track value to what the device tables can store.
  `function clampTrackValue(v: number): number`

### packages/motion/src/emit.ts

- **FLOW\_TABLE\_VERSION** (const) — _undocumented_
  `const FLOW_TABLE_VERSION`

- **NONE8** (const) — _undocumented_
  `const NONE8`

- **NONE16** (const) — _undocumented_
  `const NONE16`

- **TRIG\_TYPE\_IDS** (const) — _undocumented_
  `const TRIG_TYPE_IDS`

- **BUTTON\_EVENT\_IDS** (const) — _undocumented_
  `const BUTTON_EVENT_IDS`

- **ENCODER\_EVENT\_IDS** (const) — _undocumented_
  `const ENCODER_EVENT_IDS`

- **MIDI\_EVENT\_IDS** (const) — _undocumented_
  `const MIDI_EVENT_IDS`

- **SCREEN\_KIND\_IDS** (const) — _undocumented_
  `const SCREEN_KIND_IDS`

- **POLICY\_IDS** (const) — _undocumented_
  `const POLICY_IDS`

- **EDGE\_FLAG\_IDLE** (const) — _undocumented_
  `const EDGE_FLAG_IDLE`

- **ACTION\_SET\_VAR** (const) — _undocumented_
  `const ACTION_SET_VAR`

- **ACTION\_NAVIGATE** (const) — _undocumented_
  `const ACTION_NAVIGATE`

- **TARGET\_WIDGET** (const) — _undocumented_
  `const TARGET_WIDGET`

- **MAX\_TIMER\_EDGE\_SLOT** (const) — Timer edges must be among the first 32 edges of their state (one bit each in the runtime).
  `const MAX_TIMER_EDGE_SLOT`

- **DEFAULT\_MAX\_VARS** (const) — _undocumented_
  `const DEFAULT_MAX_VARS`

- **DEFAULT\_MAX\_CONTROLS** (const) — _undocumented_
  `const DEFAULT_MAX_CONTROLS`

- **FlowTables** (interface) — _undocumented_
  `interface FlowTables`

- **FlowEmitOptions** (interface) — _undocumented_
  `interface FlowEmitOptions extends Pick<FlowRuntimeOptions, 'duringTransition' | 'longPressMs' | 'doublePressMs' | 'synthesizeGestures'>`

- **FlowEmitError** (class) — Thrown when the flow cannot be emitted; \`findings\` says why (same shape as validateFlow).
  `class FlowEmitError extends Error`

- **buildFlowTables** (function) — Compile the project's flow, control-map actions and referenced motions into the table model. Throws FlowEmitError when the flow has error-level findings or exceeds a table limit — a flow that does not validate is never emitted.
  `function buildFlowTables(project: Project, opts: FlowEmitOptions = {}): FlowTables`

- **cString** (function) — C string literal (ASCII source): non-printable and non-ASCII bytes as 3-digit octal escapes.
  `function cString(text: string): string`

- **cIdentifiers** (function) — Upper-case C identifier fragments for ids, made unique within one namespace.
  `function cIdentifiers(ids: readonly string[]): string[]`

- **renderFlowTablesC** (function) — Render the table model as C99 source (ASCII).
  `function renderFlowTablesC(t: FlowTables):`

- **parseFlowTablesC** (function) — Parse generated C back into the table model (the initialisers and \#defines only — this is not a C parser). Accepts the header and source text concatenated in any order.
  `function parseFlowTablesC(text: string): FlowTables`

- **FlowEmitStats** (interface) — _undocumented_
  `interface FlowEmitStats`

- **FlowEmitFile** (interface) — _undocumented_
  `interface FlowEmitFile`

- **FlowEmitResult** (interface) — _undocumented_
  `interface FlowEmitResult`

- **estimateRuntimeRamBytes** (function) — Estimated sizeof(fm1box\_flow\_t) on a 32-bit target with the default limits.
  `function estimateRuntimeRamBytes(maxVars = DEFAULT_MAX_VARS, maxControls = DEFAULT_MAX_CONTROLS): number`

- **emitFlowC** (function) — Generate the firmware side of the flow: \`fm1box\_flow\_tables.h/.c\` (const tables for states, edges/triggers/guards, actions and motion tracks) plus the fixed runtime \`fm1box\_flow.h/.c\`. Throws FlowEmitError when the flow does not validate.
  `function emitFlowC(project: Project, opts: FlowEmitOptions = {}): FlowEmitResult`

### packages/motion/src/flow.ts

- **BUTTON\_EVENTS** (const) — _undocumented_
  `const BUTTON_EVENTS`

- **ENCODER\_EVENTS** (const) — _undocumented_
  `const ENCODER_EVENTS`

- **TRIGGER\_TYPES** (const) — _undocumented_
  `const TRIGGER_TYPES: readonly Trigger['type'][]`

- **ButtonEvent** (type) — _undocumented_
  `type ButtonEvent`

- **EncoderEvent** (type) — _undocumented_
  `type EncoderEvent`

- **MAX\_TIMER\_MS** (const) — Longest timer the device tables store (ms).
  `const MAX_TIMER_MS`

- **ParsedTrigger** (type) — _undocumented_
  `type ParsedTrigger`

- **TriggerParseResult** (type) — _undocumented_
  `type TriggerParseResult`

- **parseTrigger** (function) — Interpret a \`Trigger\`: button ref = control id, event = press \| release \| long \| double encoder ref = control id, event = cw \| ccw \| press midi ref = "note" \| "note:60" \| "cc" \| "cc:1" \| "program" \| "program:5"; notes: event = on \| off ("press"/"release" are accepted as aliases) timer event = milliseconds as a string ("1500"); ref = "" (since the screen was shown) or "idle" state ref = variable name; fires whenever the variable changes boot fires once at start-up from the start screen
  `function parseTrigger(trigger: Trigger): TriggerParseResult`

- **triggerKey** (function) — Canonical identity of a trigger (type + ref + event + modifier) — equal keys are the same trigger.
  `function triggerKey(t: ParsedTrigger): string`

- **formatTrigger** (function) — Short human label for an edge trigger, e.g. "HOME", "SAVE long", "EDIT+SELECT cw", "after 1500 ms".
  `function formatTrigger(trigger: Trigger, profile?: HardwareProfile | null): string`

- **formatEdgeLabel** (function) — Label of an edge for graph views: trigger \[condition\] ~motion.
  `function formatEdgeLabel(project: Project, edge: FlowEdge, profile?: HardwareProfile | null): string`

- **controlsForTrigger** (function) — Controls that can be used for a trigger type (buttons and keys act as buttons).
  `function controlsForTrigger(profile: HardwareProfile, type: 'button' | 'encoder' | 'modifier'): HardwareControl[]`

- **FlowFindingCode** (type) — _undocumented_
  `type FlowFindingCode`

- **FlowFinding** (interface) — _undocumented_
  `interface FlowFinding`

- **FLOW\_LIMITS** (const) — Table limits of the generated firmware tables (indices are 8-bit, 0xFF = none).
  `const FLOW_LIMITS`

- **validateFlow** (function) — Validate the screen flow. \`profile\` defaults to the project's hardware profile; pass null to skip the control checks. Findings are ordered: structure, per-edge (in edge order), reachability.
  `function validateFlow(project: Project, profile?: HardwareProfile | null): FlowFinding[]`

- **flowIsValid** (function) — True when a flow has no error-level findings.
  `function flowIsValid(findings: readonly FlowFinding[]): boolean`

- **FlowEvent** (type) — _undocumented_
  `type FlowEvent`

- **ActiveTransition** (interface) — _undocumented_
  `interface ActiveTransition`

- **VariableUpdate** (interface) — _undocumented_
  `interface VariableUpdate`

- **FlowStep** (interface) — _undocumented_
  `interface FlowStep`

- **FlowRuntimeOptions** (interface) — _undocumented_
  `interface FlowRuntimeOptions`

- **FlowRuntimeState** (interface) — _undocumented_
  `interface FlowRuntimeState`

- **FlowRuntime** (interface) — _undocumented_
  `interface FlowRuntime`

- **FLOW\_MAX\_EVENTS\_PER\_INSTANT** (const) — Most events processed at one instant of simulated time before tick() gives up (0 ms timer loops).
  `const FLOW_MAX_EVENTS_PER_INSTANT`

- **FLOW\_MAX\_CASCADE** (const) — Most variable changes of one event that raise a state trigger of their own.
  `const FLOW_MAX_CASCADE`

- **formatFlowEvent** (function) — _undocumented_
  `function formatFlowEvent(event: FlowEvent): string`

- **createFlowRuntime** (function) — Create a simulator for the project's flow. It never mutates the project; create a new runtime after the flow changes. Edges that cannot be compiled (bad trigger, bad condition, missing screen) are listed in \`problems\` and never fire.
  `function createFlowRuntime(project: Project, options: FlowRuntimeOptions = {}): FlowRuntime`

- **FlowScriptItem** (type) — One entry of a \`simulateFlow\` script: an event, or \`{ type: 'tick', ms }\` to let time pass.
  `type FlowScriptItem`

- **FlowTrace** (interface) — _undocumented_
  `interface FlowTrace`

- **simulateFlow** (function) — Run an event script from a fresh runtime and collect the trace.
  `function simulateFlow(project: Project, script: readonly FlowScriptItem[], options: FlowRuntimeOptions = {}): FlowTrace`

### packages/motion/src/flowview.ts

- **FLOW\_NODE\_WIDTH** (const) — _undocumented_
  `const FLOW_NODE_WIDTH`

- **FLOW\_NODE\_HEIGHT** (const) — _undocumented_
  `const FLOW_NODE_HEIGHT`

- **FLOW\_COLUMN\_GAP** (const) — _undocumented_
  `const FLOW_COLUMN_GAP`

- **FLOW\_ROW\_GAP** (const) — _undocumented_
  `const FLOW_ROW_GAP`

- **FlowNodeModel** (interface) — _undocumented_
  `interface FlowNodeModel`

- **FlowEdgeModel** (interface) — _undocumented_
  `interface FlowEdgeModel`

- **FlowGraphModel** (interface) — _undocumented_
  `interface FlowGraphModel`

- **orderedScreenIds** (function) — Screens in display order (screenOrder first, then any others).
  `function orderedScreenIds(project: Project): string[]`

- **autoLayoutFlow** (function) — Deterministic layered layout: column = distance from the start screen, rows in screen order. Screens that cannot be reached go into one extra column on the right.
  `function autoLayoutFlow(project: Project): Record<string, { x: number; y: number }>`

- **buildFlowGraph** (function) — _undocumented_
  `function buildFlowGraph(project: Project, findings: readonly FlowFinding[], profile?: HardwareProfile | null): FlowGraphModel`

- **flowEdgeDetour** (function) — Path for edges that a plain left-to-right curve would hide behind the nodes: transitions that lead back to an earlier column loop BELOW the nodes, a transition to the same screen loops ABOVE it. Returns null for ordinary forward edges (the caller draws the default curve). Coordinates are the source handle (right side of a node) and target handle (left side) in flow space.
  `function flowEdgeDetour(e: { sourceX: number; sourceY: number; targetX: number; targetY: number; selfLoop: boolean; parallelIndex: number }):`

- **defaultTriggerFor** (function) — Trigger for a newly drawn transition: the first hardware button that does not already leave \`from\` on a plain press (so a fresh edge is never ambiguous by construction).
  `function defaultTriggerFor(project: Project, profile: HardwareProfile | null, from: string): Trigger`

- **summarizeFindings** (function) — Short problem summary for toolbars, e.g. "2 errors, 1 warning". Empty string when clean.
  `function summarizeFindings(findings: readonly FlowFinding[]): string`

### packages/motion/src/guard.ts

- **GuardBinOp** (type) — Guard expressions for \`FlowEdge.condition\`.
  `type GuardBinOp`

- **GuardAst** (type) — _undocumented_
  `type GuardAst`

- **GuardError** (interface) — _undocumented_
  `interface GuardError`

- **GuardParseResult** (type) — _undocumented_
  `type GuardParseResult`

- **GUARD\_MAX\_LENGTH** (const) — Hard limits: they keep the parser non-recursive-bomb-safe and the firmware interpreter stack fixed.
  `const GUARD_MAX_LENGTH`

- **GUARD\_MAX\_DEPTH** (const) — _undocumented_
  `const GUARD_MAX_DEPTH`

- **GUARD\_MAX\_STACK** (const) — _undocumented_
  `const GUARD_MAX_STACK`

- **INT32\_MIN** (const) — _undocumented_
  `const INT32_MIN`

- **INT32\_MAX** (const) — _undocumented_
  `const INT32_MAX`

- **GUARD\_EVENT\_VALUE** (const) — Read-only variable every guard may use: the value carried by the triggering event (see flow.ts).
  `const GUARD_EVENT_VALUE`

- **GUARD\_RESERVED\_WORDS** (const) — _undocumented_
  `const GUARD_RESERVED_WORDS: readonly string[]`

- **isValidVariableName** (function) — A legal state-variable name (also what the guard tokenizer accepts as an identifier).
  `function isValidVariableName(name: string): boolean`

- **parseGuard** (function) — Parse a guard expression. Never throws; anything outside the grammar is a located error.
  `function parseGuard(source: string | undefined | null): GuardParseResult`

- **guardVariables** (function) — Identifiers referenced by an AST, first-use order, without duplicates.
  `function guardVariables(ast: GuardAst | null): string[]`

- **GuardEvalError** (class) — _undocumented_
  `class GuardEvalError extends Error`

- **evaluateGuard** (function) — Evaluate an AST. \`lookup\` returns the variable value or \`undefined\` for an unknown name (which throws GuardEvalError — an unknown variable is a model error, not "false"). \`&&\`/\`\|\|\` evaluate both sides (there are no side effects, so this equals short-circuiting).
  `function evaluateGuard(ast: GuardAst | null, lookup: (name: string) => number | undefined): number`

- **formatGuard** (function) — Canonical text of a guard (used to compare conditions and to display them).
  `function formatGuard(ast: GuardAst | null): string`

- **normalizeCondition** (function) — Canonical form of a condition string, or the trimmed source when it does not parse.
  `function normalizeCondition(source: string | undefined | null): string`

- **GUARD\_OP** (const) — One-byte opcodes of the guard stack machine. Operands follow the opcode. Keep in sync with fm1box\_flow.h.
  `const GUARD_OP`

- **GuardCompileResult** (type) — _undocumented_
  `type GuardCompileResult`

- **compileGuard** (function) — Compile to bytecode (postfix). \`varIndex\` maps a variable name to its slot (0..255) or undefined.
  `function compileGuard(ast: GuardAst | null, varIndex: (name: string) => number | undefined): GuardCompileResult`

- **runGuardBytecode** (function) — Reference interpreter for the bytecode — a line-for-line model of \`fm1box\_guard\_eval\` in C. Returns the top of stack as 0/1-or-value; malformed code yields 0 (the C side does the same).
  `function runGuardBytecode(code: ArrayLike<number>, offset: number, vars: ArrayLike<number>): number`

### packages/motion/src/index.ts

- **PACKAGE** (const) — _undocumented_
  `const PACKAGE`

### packages/motion/src/motion.ts

- **MotionProperty** (type) — _undocumented_
  `type MotionProperty`

- **MotionKind** (type) — _undocumented_
  `type MotionKind`

- **MotionDirection** (type) — _undocumented_
  `type MotionDirection`

- **MOTION\_PROPERTIES** (const) — Order is the numeric property id stored in the generated C tables. Keep in sync with fm1box\_flow.h.
  `const MOTION_PROPERTIES: readonly MotionProperty[]`

- **MOTION\_KINDS** (const) — _undocumented_
  `const MOTION_KINDS: readonly MotionKind[]`

- **MOTION\_DIRECTIONS** (const) — _undocumented_
  `const MOTION_DIRECTIONS: readonly MotionDirection[]`

- **LAYER\_TARGETS** (const) — Reserved track targets (order = numeric target id in the C tables; anything else is a widget id).
  `const LAYER_TARGETS`

- **LayerTarget** (type) — _undocumented_
  `type LayerTarget`

- **MAX\_KEYFRAMES\_PER\_TRACK** (const) — _undocumented_
  `const MAX_KEYFRAMES_PER_TRACK`

- **WIDGET\_TRACK\_PROPERTIES** (const) — Properties a track may animate on a widget: its rectangle (Widget.x/y/w/h) and its \`frame\` prop.
  `const WIDGET_TRACK_PROPERTIES`

- **MotionEnv** (interface) — _undocumented_
  `interface MotionEnv`

- **LayerState** (interface) — _undocumented_
  `interface LayerState`

- **WidgetOverrides** (type) — _undocumented_
  `type WidgetOverrides`

- **MotionSample** (interface) — _undocumented_
  `interface MotionSample`

- **isLayerTarget** (function) — _undocumented_
  `function isLayerTarget(target: string): target is LayerTarget`

- **motionDuration** (function) — Effective duration in whole milliseconds (0 for a cut).
  `function motionDuration(motion: Pick<Motion, 'kind' | 'durationMs' | 'tracks'>): number`

- **normalizeTracks** (function) — Sort keyframes by time (stable), round/clamp times into 0..duration and values into int16.
  `function normalizeTracks(tracks: readonly MotionTrack[], durationMs: number): MotionTrack[]`

- **motionToTracks** (function) — Expand a motion into explicit tracks, so every preset can be inspected and edited in the timeline and the firmware only ever interprets tracks. Explicit \`motion.tracks\` win over the kind/direction preset.
  `function motionToTracks(motion: Motion, env: MotionEnv): MotionTrack[]`

- **sampleTrack** (function) — Value of one (normalised) track at \`tMs\`; undefined for an empty track.
  `function sampleTrack(track: MotionTrack, tMs: number): number | undefined`

- **sampleTracks** (function) — Sample already-expanded tracks (see motionToTracks). Later tracks override earlier ones on the same target/property.
  `function sampleTracks(tracks: readonly MotionTrack[], tMs: number, durationMs: number, env: MotionEnv): MotionSample`

- **sampleMotion** (function) — Layer transforms and widget overrides of a motion at \`tMs\`.
  `function sampleMotion(motion: Motion, tMs: number, env: MotionEnv): MotionSample`

- **motionRequirements** (function) — What a motion needs from its host in order to be drawn.
  `function motionRequirements(motion: Motion, env: MotionEnv):`

- **applyWidgetOverrides** (function) — Apply sampled widget-track values to one screen: x/y/w/h replace the widget rectangle, \`frame\` replaces \`props.frame\`. Returns the same project when nothing on that screen is animated; otherwise a copy that shares everything untouched (so renderers can cache by identity).
  `function applyWidgetOverrides(project: Project, screenId: string, overrides: WidgetOverrides): Project`

- **MotionFinding** (interface) — One problem checkMotion found; \`code\` is stable for tools and tests, \`message\` is for people.
  `interface MotionFinding`

- **checkMotion** (function) — Problems a motion would have on the target. Errors mean "cannot be built as authored".
  `function checkMotion(motion: Motion, env: MotionEnv): MotionFinding[]`

- **rgb565** (function) — _undocumented_
  `function rgb565(r: number, g: number, b: number): number`

- **parseColor565** (function) — "\#rgb" / "\#rrggbb" to RGB565; null when the text is not a hex colour.
  `function parseColor565(text: string): number | null`

- **solidFrame** (function) — _undocumented_
  `function solidFrame(color565: number, width: number, height: number): Uint16Array`

- **testPatternFrame** (function) — A deterministic, clearly synthetic RGB565 test image (gradient + 8 px checker; differs per seed). Used where no rendered screen is available (tool test frames, labelled placeholders, tests).
  `function testPatternFrame(seed: number, width: number, height: number): Uint16Array`

- **rgb565ToRgba** (function) — Expand RGB565 to RGBA8888 (for a canvas ImageData or a PNG). \`out\` must hold 4 bytes per pixel.
  `function rgb565ToRgba(pixels: Uint16Array, out: Uint8ClampedArray | Uint8Array): void`

- **hashFrame** (function) — FNV-1a (32-bit) over the pixel words, as 8 hex digits — a stable fingerprint for golden tests and reports.
  `function hashFrame(pixels: Uint16Array): string`

- **opacityToA5** (function) — 0..255 opacity to the 0..32 blend level used on the device.
  `function opacityToA5(opacity: number): number`

- **blend565** (function) — Blend \`fg\` over \`bg\` with a 0..32 alpha: both pixels are spread to 0x07E0F81F so the three channels are scaled with two multiplies; every intermediate fits in an unsigned 32-bit integer. \`fm1box\_blend565\` in C is the same expression.
  `function blend565(fg: number, bg: number, a5: number): number`

- **FrameInput** (type) — A full RGB565 frame (width x height), or a provider that renders it with widget overrides applied.
  `type FrameInput`

- **SpriteSheet** (interface) — Sprite frames stacked vertically: frame i occupies rows i\*height .. (i+1)\*height - 1.
  `interface SpriteSheet`

- **SpriteRaster** (interface) — The parts of a converted image asset (canvas \`RasterImage\`) that a sprite sheet is built from.
  `interface SpriteRaster`

- **spriteSheetFromRaster** (function) — Sprite sheet from a converted image asset whose frames are stacked vertically (the layout screen.importImage stores). Null when the image is not RGB565 or does not have the size \`frame\` implies.
  `function spriteSheetFromRaster(img: SpriteRaster, frame: { width: number; height: number; frames: number }): SpriteSheet | null`

- **TransitionFrameInput** (interface) — _undocumented_
  `interface TransitionFrameInput`

- **TransitionBandInput** (interface) — _undocumented_
  `interface TransitionBandInput extends TransitionFrameInput`

- **renderTransitionFrame** (function) — Composite one full frame of a transition. Pass \`out\` to reuse a buffer (width x height).
  `function renderTransitionFrame(input: TransitionFrameInput, out?: Uint16Array): Uint16Array`

- **renderTransitionBand** (function) — Composite one band (rows bandY .. bandY + bandRows - 1). The pixels are identical to the same rows of \`renderTransitionFrame\`; rows past the bottom of the display are filled with the background colour.
  `function renderTransitionBand(input: TransitionBandInput, out?: Uint16Array): Uint16Array`

- **createPresetMotion** (function) — Create a motion from a preset with sensible defaults.
  `function createPresetMotion( id: string, kind: MotionKind, opts: { name?: string; direction?: MotionDirection; durationMs?: number; easing?: Easing; spriteAssetId?: string } = {}, ): Motion`

### packages/motion/src/native-runtime.ts

- **FM1BOX\_FLOW\_H** (const) — GENERATED by native/embed.mjs from native/fm1box\_flow.h and native/fm1box\_flow.c - do not edit. The C runtime that interprets the tables produced by emitFlowC.
  `const FM1BOX_FLOW_H: string`

- **FM1BOX\_FLOW\_C** (const) — _undocumented_
  `const FM1BOX_FLOW_C: string`

### packages/motion/src/node-png.ts

- **encodePng** (function) — Encode RGBA8888 pixels (alpha is dropped) as an 8-bit RGB PNG.
  `function encodePng(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): Buffer`

- **DecodedPng** (interface) — _undocumented_
  `interface DecodedPng`

- **decodePng** (function) — Decode a PNG to RGBA8888. Throws an Error with a specific message for anything unsupported.
  `function decodePng(file: Uint8Array): DecodedPng`

- **rgbaToRgb565** (function) — RGBA8888 to RGB565, compositing alpha over black.
  `function rgbaToRgb565(rgba: Uint8Array, pixels: number): Uint16Array`

### packages/motion/src/node.ts

- **registerMotionTools** (function) — Register the flow.\* and motion.\* tools.
  `function registerMotionTools(registry: ToolRegistry, host: HostServices): void`

### packages/motion/src/timeline.ts

- **TimelineLayout** (interface) — _undocumented_
  `interface TimelineLayout`

- **DEFAULT\_TIMELINE\_LAYOUT** (const) — _undocumented_
  `const DEFAULT_TIMELINE_LAYOUT: Omit<TimelineLayout, 'width' | 'durationMs'>`

- **timeToX** (function) — Canvas x of a time. A zero-length motion maps everything to the left edge of the grid.
  `function timeToX(tMs: number, layout: TimelineLayout): number`

- **xToTime** (function) — Time under a canvas x, clamped to 0..duration and rounded to whole milliseconds.
  `function xToTime(x: number, layout: TimelineLayout): number`

- **rowToY** (function) — _undocumented_
  `function rowToY(row: number, layout: TimelineLayout): number`

- **yToRow** (function) — Track row under a canvas y, or -1 for the ruler / below the last track.
  `function yToRow(y: number, layout: TimelineLayout, trackCount: number): number`

- **timelineHeight** (function) — _undocumented_
  `function timelineHeight(layout: Pick<TimelineLayout, 'rulerHeight' | 'rowHeight'>, trackCount: number): number`

- **snapTime** (function) — Snap a time to the nearest candidate (grid step, other keyframes, start/end) when within \`thresholdMs\`; otherwise return it unchanged (rounded).
  `function snapTime(tMs: number, opts: { durationMs: number; stepMs?: number; keyTimes?: readonly number[]; thresholdMs: number }): number`

- **rulerStep** (function) — Ruler tick spacing (ms) giving ticks at least \`minPx\` apart, from a 1-2-5 series.
  `function rulerStep(layout: TimelineLayout, minPx = 48): number`

- **TimelineHit** (type) — _undocumented_
  `type TimelineHit`

- **hitTestTimeline** (function) — What is under a point of the timeline canvas. Keyframes win within \`radius\` px of their centre.
  `function hitTestTimeline(tracks: readonly MotionTrack[], x: number, y: number, layout: TimelineLayout, radius = 7): TimelineHit`

- **playheadAt** (function) — Playhead time for a preview that started \`elapsedMs\` ago. \`loop\` repeats with a pause at the end.
  `function playheadAt(elapsedMs: number, durationMs: number, loop: boolean, holdMs = 350):`

- **editableTracks** (function) — Tracks the timeline shows and edits: explicit tracks, or the expanded preset.
  `function editableTracks(motion: Motion, env: MotionEnv): MotionTrack[]`

- **materializeMotion** (function) — Turn a preset into explicit tracks so that it can be edited keyframe by keyframe.
  `function materializeMotion(motion: Motion, env: MotionEnv): Motion`

- **moveKeyframe** (function) — Move a keyframe in time (and optionally change its value). Keyframes stay sorted; the returned \`key\` is the keyframe's index after the move.
  `function moveKeyframe(motion: Motion, env: MotionEnv, track: number, key: number, tMs: number, value?: number):`

- **addKeyframe** (function) — Insert a keyframe; without \`value\` it takes the track's current value at that time (no visual change).
  `function addKeyframe(motion: Motion, env: MotionEnv, track: number, tMs: number, value?: number, easing: Easing = 'linear'):`

- **deleteKeyframe** (function) — Delete a keyframe; a track left without keyframes is removed.
  `function deleteKeyframe(motion: Motion, env: MotionEnv, track: number, key: number): Motion`

- **setKeyframe** (function) — _undocumented_
  `function setKeyframe(motion: Motion, env: MotionEnv, track: number, key: number, patch: { value?: number; easing?: Easing }): Motion`

- **defaultPropertyValue** (function) — Neutral value of a property (what a layer has when no track animates it).
  `function defaultPropertyValue(target: string, property: MotionProperty, env: MotionEnv): number`

- **addTrack** (function) — Add a track with two keyframes (start and end) holding the property's neutral value.
  `function addTrack(motion: Motion, env: MotionEnv, target: string, property: MotionProperty):`

- **removeTrack** (function) — _undocumented_
  `function removeTrack(motion: Motion, env: MotionEnv, track: number): Motion`

- **setMotionDuration** (function) — Change the duration. Explicit keyframes are scaled proportionally (\`rescale\`, the default) or kept at their times and clamped to the new duration.
  `function setMotionDuration(motion: Motion, durationMs: number, rescale = true): Motion`

- **applyPreset** (function) — Switch to a preset: explicit tracks are dropped so the kind/direction preset takes effect.
  `function applyPreset(motion: Motion, kind: Motion['kind'], direction?: Motion['direction']): Motion`

### packages/motion/src/ui.tsx

- **motionCss** (const) — _undocumented_
  `const motionCss`

- **FlowEditor** (function) — Screen-flow graph: one node per screen, transitions as edges, with a hardware-driven simulate mode.
  `function FlowEditor()`

- **FlowEdgeInspector** (function) — Inspector for the selected transition: endpoints, trigger, condition, motion, state variables.
  `function FlowEdgeInspector(props: { /** Defaults to the shared selection. */ edgeId?: string | null })`

- **MotionInspector** (function) — Inspector for the selected motion: preset, timing, sprite, estimated cost and where it is used.
  `function MotionInspector(props: { /** Defaults to the shared selection. */ motionId?: string | null })`

- **TimelinePanel** (function) — Timeline for the selected motion (or the selected transition's motion): tracks, keyframes, scrubbing preview.
  `function TimelinePanel(props: { /** Default to the shared selection. */ motionId?: string | null; edgeId?: string | null })`

- **registerMotionUi** (function) — Register the motion UI with the shell. motion.flowEditor center of the Motion workspace motion.flowEditor.screens the same editor docked at the bottom of the Screens workspace (a PanelDef has one dock location, so the second placement needs its own id) motion.timeline bottom of the Motion workspace, front tab (ahead of panels shown in every workspace, such as the build log) motion.timeline.screens the same timeline at the bottom of the Screens workspace, behind the flow (a PanelDef has one order, so the second placement needs its own id) plus the \`flowEdge\` and \`motion\` inspectors.
  `function registerMotionUi(): void`

- **buildArrangeCommand** (function) — Exposed for tests and for hosts that want to build the same command the UI builds.
  `function buildArrangeCommand(project: Project): Command`

## @fm1box/project-model

### packages/project-model/src/archive.ts

- **ARCHIVE\_FORMAT\_VERSION** (const) — Container format version written to \`manifest.json\`; \`unpackArchive\` rejects archives with a newer version (\`unsupported\_version\`).
  `const ARCHIVE_FORMAT_VERSION`

- **ARCHIVE\_KINDS** (const) — The five archive kinds: a complete project and the four single-element exchange formats.
  `const ARCHIVE_KINDS`

- **ArchiveKind** (type) — One of {@link ARCHIVE\_KINDS}.
  `type ArchiveKind`

- **ARCHIVE\_EXTENSION** (const) — File extension (with dot) per archive kind, used for save dialogs and error messages.
  `const ARCHIVE_EXTENSION: Record<ArchiveKind, string>`

- **ArchiveManifest** (const) — Schema of \`manifest.json\`, the first thing validated on import: kind, format and project-schema versions, per-file size + SHA-256 (every other file must be listed and match), provenance, licences, dependency locks and the list of deliberately excluded paths.
  `const ArchiveManifest`

- **ArchiveLimits** (interface) — Decompression-bomb caps applied by \`unpackArchive\` before inflating: file count and sizes in bytes.
  `interface ArchiveLimits`

- **DEFAULT\_ARCHIVE\_LIMITS** (const) — Default import caps: 20 000 files, 512 MiB in total (compressed and expanded), 128 MiB per file.
  `const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits`

- **ArchiveError** (class) — Every archive failure, with a stable \`code\`: \`unsafe\_path\`, \`too\_large\`, \`invalid\_archive\` (not a zip, bad or missing manifest, unlisted / missing files), \`hash\_mismatch\`, \`unsupported\_version\`, \`wrong\_kind\`, \`invalid\_content\` (missing data file, schema validation failure, element not found on export).
  `class ArchiveError extends Error`

- **assertSafeRelativePath** (function) — Returns a normalised safe relative path or throws ArchiveError('unsafe\_path'). Rejects: absolute paths, drive letters, UNC, backslashes, \`..\` and \`.\` segments, empty segments, NUL/control characters, trailing dots/spaces, Windows device names, and overlong paths.
  `function assertSafeRelativePath(path: string): string`

- **DEFAULT\_EXCLUDES** (const) — Paths that are never packed unless the caller explicitly opts in.
  `const DEFAULT_EXCLUDES:`

- **exclusionReason** (function) — Why \`path\` must not be packed (matching {@link DEFAULT\_EXCLUDES} first, then \`extra\`), or null when it may be packed.
  `function exclusionReason(path: string, extra: { pattern: RegExp; reason: string }[] = []): string | null`

- **sha256Hex** (function) — Lower-case hex SHA-256 of \`data\`. Pure synchronous JS (no node:crypto) so the archive code also runs in the renderer.
  `function sha256Hex(data: Uint8Array): string`

- **PackInput** (interface) — Input of {@link packArchive}. Paths are validated with \`assertSafeRelativePath\`; \`manifest.json\` is generated and may not be supplied.
  `interface PackInput`

- **DATA\_FILE** (const) — Name of the JSON data file every archive of a kind must contain (the project document or the element bundle).
  `const DATA_FILE: Record<ArchiveKind, string>`

- **packArchive** (function) — Build a zip archive with a generated manifest (sizes + SHA-256 of every file). Deterministic: files are sorted and timestamped 2000-01-01, so identical input gives byte-identical output. Throws \`ArchiveError\` (\`invalid\_content\` if the kind's data file is missing or \`manifest.json\` is supplied; \`unsafe\_path\`). Does not apply exclusions itself — filter with \`exclusionReason\` first and pass the reasons in \`excluded\`.
  `function packArchive(input: PackInput):`

- **UnpackedArchive** (interface) — Result of {@link unpackArchive}: the validated manifest and the integrity-checked files.
  `interface UnpackedArchive`

- **unpackArchive** (function) — Validate and extract an untrusted archive: path safety and size caps are checked before decompressing, then the manifest is parsed, versions checked (\`unsupported\_version\`), the kind matched against \`expectKind\` (\`wrong\_kind\`) and every file's size and SHA-256 compared with the manifest (\`hash\_mismatch\`). Unlisted or missing files and a missing data file are rejected. Throws \`ArchiveError\`; never writes to disk.
  `function unpackArchive(bytes: Uint8Array, opts: { expectKind?: ArchiveKind; limits?: Partial<ArchiveLimits> } = {}): UnpackedArchive`

- **AssetReader** (type) — \`readAsset(asset)\` returns the asset's bytes from the project directory (or null if unavailable).
  `type AssetReader`

- **exportInstrument** (function) — Pack an instrument, graph and presets with an optional dependency snapshot. Source paths are validated and namespaced under source/; the caller supplies source and licence bytes, never executable host actions.
  `function exportInstrument(project: Project, instrumentId: string, sourceFiles:Record<string,Uint8Array>={}): Uint8Array { const instrument = project.instruments[instrumentId]; if (!instrument) throw new ArchiveError('invalid_content', 'Inst`

- **exportScreen** (function) — Pack one screen with the components it instantiates and every asset they reference (bytes via \`read\`; missing bytes are skipped) as a \`.fm1screen\` archive.
  `function exportScreen(project: Project, screenId: string, read: AssetReader): Uint8Array`

- **exportMotion** (function) — Pack one motion and its sprite asset (if any) as a \`.fm1motion\` archive. Throws \`ArchiveError('invalid\_content')\` if the id is unknown.
  `function exportMotion(project: Project, motionId: string, read: AssetReader): Uint8Array`

- **exportComponent** (function) — Pack one reusable component and the assets its widget tree references as a \`.fm1component\` archive.
  `function exportComponent(project: Project, componentId: string, read: AssetReader): Uint8Array`

- **ElementImport** (interface) — An element archive ready to insert into a project: all entities carry fresh ids and asset references are remapped; the caller writes \`assetFiles\` and applies the commands.
  `interface ElementImport`

- **importElement** (function) — Validate an element archive and allocate fresh IDs. Instrument source snapshots move under a unique module directory; no archive contents are executed. Missing declared source files reject the import before writes.
  `function importElement(bytes: Uint8Array, opts: { limits?: Partial<ArchiveLimits> } = {}): ElementImport`

- **readProjectFromArchive** (function) — Validate the project document inside an unpacked \`.fm1box\` and give it a new identity (fork/import).
  `function readProjectFromArchive(unpacked: UnpackedArchive, opts: { keepId?: boolean } = {}): Project`

### packages/project-model/src/commands.ts

- **findWidgetPath** (function) — Locate a widget (including nested group children) and return the op path to it.
  `function findWidgetPath(project: Project, screenId: string, widgetId: string): (string | number)[] | null`

- **cmd** (const) — Command builders for every project edit (project, screens, widgets, components, DSP graphs and nodes, instruments, flow, motions, assets, control mappings, firmware references). Builders are pure: they read \`project\` only to compute indices / paths and throw \`Error("… not found")\` when a referenced screen, widget, graph, node, edge, transition, mapping or firmware ref does not exist. Removal builders that take an id only (e.g. \`removeComponent\`) delete the map key and are no-ops if it is absent. Builders taking a \`coalesceKey\` merge a drag / scrub gesture into one undo step.
  `const cmd`

### packages/project-model/src/ops.ts

- **PathSeg** (type) — One step of a {@link Path}: an object key (string) or an array index (number).
  `type PathSeg`

- **Path** (type) — Location inside the project document, from the root (e.g. \`\['screens', 2, 'widgets', 0, 'x'\]\`). The empty path is the root.
  `type Path`

- **Op** (type) — One structural edit. Every op has an exact inverse (returned by {@link applyOp}); indices are validated against the current array length and an out-of-range index throws {@link OpError}.
  `type Op`

- **OpError** (class) — Thrown when an op cannot be applied (missing path, wrong container type, index out of range, root set); carries the offending \`op\`.
  `class OpError extends Error`

- **applyOp** (function) — Apply one op; returns the new document and the op that undoes it. Pure: the input is never mutated and untouched subtrees keep their identity. Throws {@link OpError} on an invalid op. \`set\` with \`value: undefined\` deletes an object key (a no-op if absent) but is rejected for array elements (use \`remove\`).
  `function applyOp<T>(doc: T, op: Op):`

- **applyOps** (function) — Apply ops in order. On failure nothing is applied (the input document is immutable) and the {@link OpError} propagates. \`inverse\` is already reversed: applying it in order undoes the whole list.
  `function applyOps<T>(doc: T, ops: readonly Op[]):`

- **getIn** (function) — Read the value at \`path\`; returns \`undefined\` (never throws) when any segment along the way is missing.
  `function getIn(root: unknown, path: Path): unknown`

### packages/project-model/src/profiles.ts

- **getHardwareProfile** (function) — Schema-validated hardware profile by id (default \`'fm1'\`, the only bundled one). Throws \`Unknown hardware profile\` for other ids.
  `function getHardwareProfile(id = 'fm1'): HardwareProfile`

- **listHardwareProfiles** (function) — Ids and display names of the bundled hardware profiles, for pickers.
  `function listHardwareProfiles():`

- **displayGeometry** (function) — Display geometry for editors and renderers; throws if the profile does not establish it.
  `function displayGeometry(profile: HardwareProfile):`

### packages/project-model/src/schema.ts

- **PROJECT\_SCHEMA\_VERSION** (const) — Version of the on-disk project document. \`Project\` accepts only this exact value; bump it (with a migration) on any breaking schema change.
  `const PROJECT_SCHEMA_VERSION`

- **Confidence** (const) — How strongly a fact is established. Never present \`inferred\`/\`unknown\` data as verified.
  `const Confidence`

- **Provenance** (const) — Where a project item, kernel or fact came from (upstream repo, hub package, user, agent…), with optional pinned revision, file path, SHA-256, licence and a confidence label (default \`unknown\`).
  `const Provenance`

- **HardwareControl** (const) — One physical control or connector on the device faceplate (button, encoder, key, pad, LED, jack…), referenced by id from triggers and control mappings.
  `const HardwareControl`

- **HardwareProfile** (const) — Evidence-backed description of a target device: MCU, display, audio format, memory map, controls, USB ids, MIDI transports and firmware package format. Every measurable field is a Fact \`{ value \| null, confidence, evidence }\`; a \`null\` value means unknown and must not be replaced by a guess. Sizes are in bytes, rates in Hz, clock in MHz.
  `const HardwareProfile`

- **ParamDef** (const) — A user-facing parameter: numeric range, default, step, unit, response \`curve\` (how a 0..1 control maps onto min..max), enum \`options\` and an optional MIDI CC (0-127).
  `const ParamDef`

- **PortKind** (const) — Signal class of a DSP port: \`audio\` (per-sample), \`control\` (modulation) or \`event\` (notes / triggers). An edge carries the kind of the ports it joins.
  `const PortKind`

- **DspNode** (const) — An instance of a DSP component in a graph: its component \`type\`, parameter values keyed by param id (unset params use the manifest default) and its editor position.
  `const DspNode`

- **DspEdge** (const) — A connection from an output port to an input port; \`amount\` scales control modulation into a parameter port (default 1).
  `const DspEdge`

- **DspGraph** (const) — A signal-processing graph (nodes + edges) with a voice count (\`polyphony\`, 1-32) and graph-level parameters that fan out to node params via \`targets\`.
  `const DspGraph`

- **Preset** (const) — A named snapshot of graph-parameter values (keyed by graph param id).
  `const Preset`

- **Instrument** (const) — A playable instrument: either an fBox DSP graph (\`kind: 'graph'\`, \`graphId\`) or code from an imported firmware (\`kind: 'source'\`, \`sourceRef\`), plus its presets and the screens that belong to it.
  `const Instrument`

- **Binding** (const) — Data binding of a widget property to a live source (parameter, audio tap, MIDI, device state, storage, flow variable or constant), with an optional linear range \`map\` and display \`format\`.
  `const Binding`

- **WidgetType** (const) — Every widget kind the screen editor, renderer and firmware emitter understand; \`group\` holds \`children\`.
  `const WidgetType`

- **Widget** (interface) — A screen element. Coordinates and sizes are display pixels; \`props\` are type-specific and \`bindings\` drive props from live data at runtime. Validated by the lazy \`Widget\` schema (recursive for groups).
  `interface Widget`

- **Screen** (const) — A display page (screen, menu, dialog, mode or overlay) with its background colour and its widgets in back-to-front order.
  `const Screen`

- **Component** (const) — A reusable widget tree (\`root\`); instances on screens carry its id in \`Widget.componentId\`.
  `const Component`

- **Trigger** (const) — What fires a flow transition: a hardware button / encoder event, MIDI message, timer (\`event\` = milliseconds as a string), state change or boot.
  `const Trigger`

- **FlowEdge** (const) — A screen-flow transition from screen \`from\` to screen \`to\` on \`trigger\`, optionally guarded by a \`condition\` over flow variables and animated by motion \`motionId\`.
  `const FlowEdge`

- **Easing** (const) — Interpolation curve between keyframes / over a transition (\`step\` holds the value, then jumps).
  `const Easing`

- **Keyframe** (const) — A value at time \`t\` (milliseconds from the start of the motion), reached with \`easing\` from the previous keyframe.
  `const Keyframe`

- **MotionTrack** (const) — Animation of one property of a target (the outgoing / incoming screen or a widget) as a list of keyframes.
  `const MotionTrack`

- **Motion** (const) — A screen-transition animation: a preset (\`kind\` + \`direction\`, \`durationMs\`, \`easing\`) or explicit \`tracks\`; \`sprite\` motions play frames of \`spriteAssetId\`.
  `const Motion`

- **Flow** (const) — The screen state machine: start screen, transitions, numeric flow variables (with initial values) and node positions for the flow editor.
  `const Flow`

- **Asset** (const) — A binary resource stored inside the project directory (image, icon, font, sample, sprite sheet, MIDI, data); \`bytes\` is the file size, \`width\`/\`height\` in pixels, \`frames\` for sprites.
  `const Asset`

- **ControlMapping** (const) — Maps a hardware control event (with optional modifier) to an action (set / step a parameter, play a note, navigate, transport, preset, set a flow variable, custom) in one screen or globally (\`scope: '\*'\`).
  `const ControlMapping`

- **FirmwareRef** (const) — A firmware this project is based on or borrows components from.
  `const FirmwareRef`

- **ProjectTest** (const) — A declarative project test (UI, MIDI, DSP, audio, storage, timing, resource or build) whose free-form \`spec\` is interpreted by the runner for that kind.
  `const ProjectTest`

- **Project** (const) — The root project document: metadata, base/donor firmware references, instruments, DSP graphs, screens (+ display order), components, flow, motions, assets, control map, tests, provenance, licences and free-form settings. Entity maps are keyed by entity id. All edits go through \`ProjectStore.apply\`.
  `const Project`

- **createEmptyProject** (function) — A valid, empty project (schema-version stamped, created / modified = \`now\`). Pass \`id\` / \`now\` for deterministic tests.
  `function createEmptyProject(name: string, id: string = newId('prj'), now: Date = new Date()): Project`

- **newId** (function) — Short, collision-resistant, sortable-enough id. Deterministic ids can be passed explicitly in tests.
  `function newId(prefix: string): string`

### packages/project-model/src/store.ts

- **ChangeSource** (type) — Who made a change: a manual edit, the assistant, an archive/element import, or the app itself (load, resync). Coalescing only merges commands from the same source.
  `type ChangeSource`

- **Command** (interface) — A labelled, atomic batch of ops: one undo step (or part of one, when coalesced).
  `interface Command`

- **HistoryEntry** (interface) — One undo step: the forward ops, their inverse (already in undo order) and when / by whom it was made.
  `interface HistoryEntry`

- **ChangeEvent** (interface) — Emitted after every revision change. The renderer mirror replays \`ops\` with {@link ProjectStore.applyRemote}; \`replace\` events carry no ops and require a full resync.
  `interface ChangeEvent`

- **ChangeListener** (type) — Called synchronously after each change with the event and the new document.
  `type ChangeListener`

- **ApplyOptions** (interface) — Options of {@link ProjectStore.apply}.
  `interface ApplyOptions`

- **ProjectValidationError** (class) — Thrown by {@link ProjectStore.apply} when the result would not satisfy the \`Project\` schema; \`issues\` holds the zod issues. The store is left unchanged.
  `class ProjectValidationError extends Error`

- **ProjectStore** (class) — Versioned project document with bounded undo/redo (default 500 steps). Every change goes through \`apply\` (validated, recorded), \`undo\` / \`redo\`, \`replace\` (load; clears history) or \`applyRemote\` (mirror only). Each change bumps \`modifiedAt\` and notifies subscribers synchronously.
  `class ProjectStore`

## @fm1box/runtime

### packages/runtime/src/catalog-data.ts

- **CATALOG\_FETCHED\_AT** (const) — _undocumented_
  `const CATALOG_FETCHED_AT`

- **CATALOG\_RECOMMENDED** (const) — _undocumented_
  `const CATALOG_RECOMMENDED`

- **CATALOG\_MODELS** (const) — _undocumented_
  `const CATALOG_MODELS: CatalogModel[]`

- **OLLAMA\_RELEASE** (const) — _undocumented_
  `const OLLAMA_RELEASE: OllamaRelease`

### packages/runtime/src/catalog.ts

- **CatalogModel** (interface) — _undocumented_
  `interface CatalogModel`

- **ReleaseAsset** (interface) — _undocumented_
  `interface ReleaseAsset`

- **OllamaRelease** (interface) — _undocumented_
  `interface OllamaRelease`

- **findModel** (function) — _undocumented_
  `function findModel(tag: string): CatalogModel | null`

- **ModelFit** (type) — _undocumented_
  `type ModelFit`

- **ModelChoice** (interface) — _undocumented_
  `interface ModelChoice`

- **ModelRecommendation** (interface) — _undocumented_
  `interface ModelRecommendation`

- **recommendModels** (function) — Pick models for this machine from the bundled catalog. Speed first: the ~4B quantized model is the default everywhere it fits; a 7–8B model is only offered, never selected automatically.
  `function recommendModels(system: SystemInfo): ModelRecommendation`

- **ArchiveKind** (type) — _undocumented_
  `type ArchiveKind`

- **archiveKindOf** (function) — _undocumented_
  `function archiveKindOf(name: string): ArchiveKind | null`

- **OllamaAssetSelection** (interface) — _undocumented_
  `interface OllamaAssetSelection`

- **selectOllamaAssets** (function) — Standalone archive (never the installer) for a platform/arch, from the verified release in discovery.
  `function selectOllamaAssets(platform: string, arch: string, gpuVendors: (GpuVendor | null)[] = [], release: OllamaRelease = OLLAMA_RELEASE): OllamaAssetSelection`

- **parseSha256Sums** (function) — Parse sha256sum.txt ("\<sha256\> ./\<asset\>" per line) into name → digest.
  `function parseSha256Sums(text: string): Record<string, string>`

- **ZIG\_INDEX\_URL** (const) — _undocumented_
  `const ZIG_INDEX_URL`

- **ZigRelease** (interface) — _undocumented_
  `interface ZigRelease`

- **zigTargetFor** (function) — _undocumented_
  `function zigTargetFor(platform: string, arch: string): string | null`

- **parseZigIndex** (function) — Pick a release from ziglang.org's index.json: \`{ "\<version\>": { "\<arch\>-\<os\>": { tarball, shasum, size } } }\`. Chooses \`pinned\` when given, otherwise the highest stable version (never "master").
  `function parseZigIndex(index: unknown, platform: string, arch: string, pinned?: string | null): ZigRelease |`

- **UserImportId** (type) — _undocumented_
  `type UserImportId`

- **UserImportEntry** (interface) — _undocumented_
  `interface UserImportEntry`

- **USER\_IMPORTS** (const) — Dependencies fBox never downloads: the user provides them and fBox validates the path.
  `const USER_IMPORTS: UserImportEntry[]`

- **ProvisionStepKind** (type) — _undocumented_
  `type ProvisionStepKind`

- **ProvisionDownload** (interface) — _undocumented_
  `interface ProvisionDownload`

- **ProvisionStep** (interface) — _undocumented_
  `interface ProvisionStep`

- **ProvisionPlan** (interface) — _undocumented_
  `interface ProvisionPlan`

- **PlanInput** (interface) — _undocumented_
  `interface PlanInput`

- **planProvisioning** (function) — Build the provisioning plan for this machine. Nothing is downloaded here: the plan lists every step with its size so the UI can obtain consent before \`provision.start\`.
  `function planProvisioning(input: PlanInput): ProvisionPlan`

- **CATALOG\_FETCHED\_AT** (const) — _undocumented_
  `CATALOG_FETCHED_AT`

- **CATALOG\_MODELS** (const) — _undocumented_
  `CATALOG_MODELS`

- **CATALOG\_RECOMMENDED** (const) — _undocumented_
  `CATALOG_RECOMMENDED`

- **OLLAMA\_RELEASE** (const) — _undocumented_
  `OLLAMA_RELEASE`

### packages/runtime/src/deps.ts

- **DependencyState** (type) — Dependency discovery model and classification rules (pure — no node:, no DOM).
  `type DependencyState`

- **DependencyId** (type) — _undocumented_
  `type DependencyId`

- **DependencyNeed** (type) — required = core workflow needs it; optional = a feature degrades without it; restricted = may not be redistributed, user-provided only.
  `type DependencyNeed`

- **DependencyInstance** (interface) — _undocumented_
  `interface DependencyInstance`

- **DependencyReport** (interface) — _undocumented_
  `interface DependencyReport`

- **OllamaModelInfo** (interface) — _undocumented_
  `interface OllamaModelInfo`

- **OllamaObservation** (interface) — _undocumented_
  `interface OllamaObservation`

- **extractVersion** (function) — First dotted version in arbitrary tool output ("git version 2.38.1.windows.1" → "2.38.1").
  `function extractVersion(text: string | null | undefined): string | null`

- **compareVersions** (function) — Numeric compare of dotted versions; a pre-release sorts before its release. Unparseable parts count as 0.
  `function compareVersions(a: string, b: string): number`

- **versionAtLeast** (const) — _undocumented_
  `const versionAtLeast`

- **javaMajor** (function) — "java version \\"1.8.0\_392\\"" → 8; "openjdk version \\"21.0.3\\"" → 21.
  `function javaMajor(versionOutput: string | null): number | null`

- **javaRequiredForGhidra** (function) — Java a given Ghidra release needs (Ghidra 11.2+ requires JDK 21; older 10.2–11.1 require JDK 17).
  `function javaRequiredForGhidra(ghidraVersion: string | null): number`

- **GenericRule** (interface) — _undocumented_
  `interface GenericRule`

- **classifyGeneric** (function) — Tools classified by presence + optional minimum version.
  `function classifyGeneric(rule: GenericRule, instances: DependencyInstance[]): DependencyReport`

- **OllamaRequirement** (interface) — _undocumented_
  `interface OllamaRequirement`

- **classifyOllama** (function) — Ollama: an existing install is reused when it is new enough for the selected model. When it is too old the user's install is left untouched and a managed side-by-side copy is offered.
  `function classifyOllama(obs: OllamaObservation, req: OllamaRequirement): DependencyReport`

- **GhidraInstall** (interface) — _undocumented_
  `interface GhidraInstall extends DependencyInstance`

- **classifyGhidra** (function) — _undocumented_
  `function classifyGhidra(installs: GhidraInstall[], java: { major: number | null; version: string | null; path: string | null }): DependencyReport`

- **JIELI\_TOOLCHAIN\_FILES** (const) — Files that must exist in a JieLi pi32 toolchain folder (m-vave/fm1\_open sdk/Build.ps1).
  `const JIELI_TOOLCHAIN_FILES`

- **JieliDirObservation** (interface) — _undocumented_
  `interface JieliDirObservation`

- **classifyJieli** (function) — JieLi pi32v2 toolchain: user-provided only (redistribution terms are unknown) and Windows-x64 only. A directory counts when the five tools the official build uses are present; hashes are verified by the SDK build itself (@fm1box/sdk), not here.
  `function classifyJieli(dirs: JieliDirObservation[], platform: string, arch: string): DependencyReport`

- **classifyCCompilers** (function) — _undocumented_
  `function classifyCCompilers(instances: DependencyInstance[], zigAvailable: boolean): DependencyReport`

- **GENERIC\_RULES** (const) — _undocumented_
  `const GENERIC_RULES: Record<'blender' | 'java' | 'zig' | 'git' | 'python' | 'docker', GenericRule>`

- **DependencySummary** (interface) — _undocumented_
  `interface DependencySummary`

- **summarizeDependencies** (function) — _undocumented_
  `function summarizeDependencies(reports: DependencyReport[]): DependencySummary[]`

### packages/runtime/src/index.ts

- **PACKAGE** (const) — _undocumented_
  `const PACKAGE`

### packages/runtime/src/lan.ts

- **GatewayFetch** (type) — HTTP through the net gateway; the only way a probe may reach the network.
  `type GatewayFetch`

- **GatewayRequestInit** (interface) — _undocumented_
  `interface GatewayRequestInit`

- **EndpointState** (type) — _undocumented_
  `type EndpointState`

- **ServerType** (type) — _undocumented_
  `type ServerType`

- **EndpointModel** (interface) — _undocumented_
  `interface EndpointModel`

- **EndpointProbeRequest** (interface) — _undocumented_
  `interface EndpointProbeRequest`

- **EndpointProbeResult** (interface) — _undocumented_
  `interface EndpointProbeResult`

- **ProbeEndpoint** (type) — Implemented by @fm1box/agent (provider capability negotiation); injected into the runtime service.
  `type ProbeEndpoint`

- **CandidateSource** (type) — _undocumented_
  `type CandidateSource`

- **LanCandidate** (interface) — _undocumented_
  `interface LanCandidate`

- **LanDiscoveryRequest** (interface) — _undocumented_
  `interface LanDiscoveryRequest`

- **LanDiscoveryResult** (interface) — _undocumented_
  `interface LanDiscoveryResult`

- **PullProgress** (interface) — Pull model progress, as reported by the injected \`pullModel\` (shape follows Ollama's /api/pull stream).
  `interface PullProgress`

- **PullModel** (type) — Implemented by @fm1box/agent's Ollama adapter (or the runtime's built-in /api/pull client).
  `type PullModel`

- **unreachableProbe** (const) — _undocumented_
  `const unreachableProbe`

### packages/runtime/src/netclass.ts

- **NetClass** (type) — Network destination classification and LAN discovery planning (pure — no node:, no DOM).
  `type NetClass`

- **parseIpv4** (function) — Strict dotted-decimal IPv4 ("010.1.1.1", "1.2.3", hex and octal forms are rejected).
  `function parseIpv4(text: string): number[] | null`

- **parseIpv6** (function) — IPv6 text → 16 bytes. Accepts brackets, a zone id (fe80::1%eth0) and an embedded IPv4 tail.
  `function parseIpv6(input: string): number[] | null`

- **ParsedIp** (interface) — _undocumented_
  `interface ParsedIp`

- **parseIp** (function) — _undocumented_
  `function parseIp(text: string): ParsedIp | null`

- **isIpLiteral** (function) — _undocumented_
  `function isIpLiteral(host: string): boolean`

- **formatIpv4** (function) — _undocumented_
  `function formatIpv4(bytes: number[]): string`

- **classifyIp** (function) — Classify an IP literal. Anything that is not an IP literal is 'invalid' (resolve hostnames first).
  `function classifyIp(ip: string): NetClass`

- **isRfc1918** (function) — RFC 1918 only (the ranges a subnet probe may ever touch).
  `function isRfc1918(ip: string): boolean`

- **isLocalhostName** (function) — Names that are loopback by definition (RFC 6761); they are never sent to DNS.
  `function isLocalhostName(host: string): boolean`

- **worstClass** (function) — The least trusted class among a host's addresses (a name with one public address is public).
  `function worstClass(classes: NetClass[]): NetClass`

- **HostPort** (interface) — _undocumented_
  `interface HostPort`

- **defaultPort** (function) — _undocumented_
  `function defaultPort(protocol: string): number`

- **normalizeHost** (function) — Hostname without IPv6 brackets, lower-cased, without a trailing dot.
  `function normalizeHost(host: string): string`

- **hostPortOfUrl** (function) — _undocumented_
  `function hostPortOfUrl(url: string): HostPort | null`

- **redactUrl** (function) — URL as it may be written to logs: no credentials, no query string, no fragment.
  `function redactUrl(url: string): string`

- **normalizeEndpointInput** (function) — Accepts "host", "host:port", "http://host:port/path"; returns a normalized base URL or null.
  `function normalizeEndpointInput(input: string, fallbackPort = 11434): string | null`

- **NetPurpose** (type) — _undocumented_
  `type NetPurpose`

- **NetPolicyInput** (interface) — _undocumented_
  `interface NetPolicyInput`

- **NetDenyCode** (type) — _undocumented_
  `type NetDenyCode`

- **NetDecision** (interface) — _undocumented_
  `interface NetDecision`

- **NetDestination** (interface) — _undocumented_
  `interface NetDestination`

- **decideNet** (function) — The single rule for outbound HTTP: - loopback is always allowed; - strict offline allows nothing else (LAN mode does not override it — same rule as the tool policy); - private / link-local needs LAN mode AND an explicitly configured or operator-approved endpoint; - public is allowed when not offline, except inference, which must target a provider the operator configured: the gateway never reaches a cloud model on its own.
  `function decideNet(dest: NetDestination, policy: NetPolicyInput, purpose: NetPurpose): NetDecision`

- **LAN\_PROBE\_LIMITS** (const) — _undocumented_
  `const LAN_PROBE_LIMITS`

- **NetInterfaceInfo** (interface) — _undocumented_
  `interface NetInterfaceInfo`

- **SubnetPlanEntry** (interface) — _undocumented_
  `interface SubnetPlanEntry`

- **SubnetProbePlan** (interface) — _undocumented_
  `interface SubnetProbePlan`

- **planSubnetProbe** (function) — Hosts a consented probe may contact: only RFC 1918 IPv4 subnets this machine is directly attached to, narrowed to the /24 around the machine's own address when the subnet is larger, never more than LAN\_PROBE\_LIMITS.maxHosts in total and only the fixed port list.
  `function planSubnetProbe(interfaces: NetInterfaceInfo[], opts: { ports?: number[]; maxHosts?: number } = {}): SubnetProbePlan`

- **MDNS\_ADDRESS** (const) — _undocumented_
  `const MDNS_ADDRESS`

- **MDNS\_PORT** (const) — _undocumented_
  `const MDNS_PORT`

- **MDNS\_SERVICE\_TYPES** (const) — Service types fBox browses. Discovery found that Ollama, llama.cpp and vLLM advertise nothing (docs/discovery/models-and-providers.md §5), so these only match third-party advertisers; \`\_http.\_tcp\` answers are kept only when the instance name or port identifies an inference server.
  `const MDNS_SERVICE_TYPES`

- **MdnsRecord** (type) — _undocumented_
  `type MdnsRecord`

- **encodeMdnsQuery** (function) — A standard multicast PTR query for each service type.
  `function encodeMdnsQuery(serviceTypes: readonly string[]): Uint8Array`

- **decodeMdnsResponse** (function) — Parse the answer / authority / additional sections of a DNS message. Malformed input yields \[\].
  `function decodeMdnsResponse(buf: Uint8Array): MdnsRecord[]`

- **MdnsService** (interface) — _undocumented_
  `interface MdnsService`

- **mdnsServicesFromRecords** (function) — Join PTR → SRV → A/AAAA/TXT records into services of the requested types.
  `function mdnsServicesFromRecords(records: MdnsRecord[], serviceTypes: readonly string[] = MDNS_SERVICE_TYPES): MdnsService[]`

- **isInferenceAdvertisement** (function) — Whether an advertised service plausibly is an inference server worth probing.
  `function isInferenceAdvertisement(s: MdnsService): boolean`

### packages/runtime/src/node/detect.ts

- **DetectOptions** (interface) — _undocumented_
  `interface DetectOptions`

- **measureDisk** (function) — _undocumented_
  `async function measureDisk(role: string, target: string, platform: NodeJS.Platform = process.platform): Promise<DiskInfo>`

- **defaultOllamaModelsDir** (function) — Where Ollama keeps models when nothing else is configured.
  `function defaultOllamaModelsDir(env: NodeJS.ProcessEnv = process.env):`

- **detectSystem** (function) — _undocumented_
  `async function detectSystem(opts: DetectOptions = {}): Promise<SystemInfo>`

### packages/runtime/src/node/discover.ts

- **DiscoverOptions** (interface) — _undocumented_
  `interface DiscoverOptions`

- **DependencyDiscovery** (interface) — _undocumented_
  `interface DependencyDiscovery`

- **ollamaBaseUrlFromEnv** (function) — OLLAMA\_HOST forms: "host", "host:port", ":port", "http://host:port". 0.0.0.0 means "all interfaces": talk to loopback.
  `function ollamaBaseUrlFromEnv(env: NodeJS.ProcessEnv): string`

- **queryOllamaApi** (function) — _undocumented_
  `async function queryOllamaApi(fetch: GatewayFetch, baseUrl: string, timeoutMs = 2500): Promise<OllamaObservation['api']>`

- **findManagedOllama** (function) — Layouts of the official standalone archives: Windows zip has ollama.exe at the root, Linux tarball has bin/ollama.
  `async function findManagedOllama(managedToolsDir: string | null | undefined, platform: NodeJS.Platform): Promise<{ path: string; version: string }[]>`

- **listOllamaStoreModels** (function) — Models present in an Ollama model store, read from its manifest folder (\<store\>/manifests/\<registry\>/\<namespace\>/\<name\>/\<tag\>) without a running server. Returns null when the folder is not an Ollama store (unknown), \[\] when it is empty.
  `async function listOllamaStoreModels(modelsDir: string): Promise<string[] | null>`

- **inspectGhidraDir** (function) — A Ghidra folder has Ghidra/application.properties with application.version=.
  `async function inspectGhidraDir(dir: string): Promise<{ ok: boolean; version: string | null; problems: string[] }>`

- **findManagedZig** (function) — _undocumented_
  `async function findManagedZig(managedToolsDir: string | null | undefined, platform: NodeJS.Platform): Promise<{ path: string; version: string }[]>`

- **inspectJieliDir** (function) — Which of the required pi32 toolchain files are missing from a folder.
  `async function inspectJieliDir(dir: string): Promise<{ exists: boolean; missingFiles: string[] }>`

- **discoverOllamaReport** (function) — Only the Ollama part of discovery (used by the service supervisor to pick a binary).
  `async function discoverOllamaReport(opts: DiscoverOptions = {}): Promise<DependencyReport>`

- **discoverDependencies** (function) — _undocumented_
  `async function discoverDependencies(opts: DiscoverOptions = {}): Promise<DependencyDiscovery>`

### packages/runtime/src/node/download.ts

- **DownloadErrorCode** (type) — _undocumented_
  `type DownloadErrorCode`

- **DownloadError** (class) — _undocumented_
  `class DownloadError extends Error`

- **DownloadRequest** (interface) — _undocumented_
  `interface DownloadRequest`

- **DownloadResult** (interface) — _undocumented_
  `interface DownloadResult`

- **sha256File** (function) — _undocumented_
  `async function sha256File(file: string, signal?: AbortSignal): Promise<string>`

- **downloadFile** (function) — _undocumented_
  `async function downloadFile(req: DownloadRequest): Promise<DownloadResult>`

### packages/runtime/src/node/exec.ts

- **RunResult** (interface) — _undocumented_
  `interface RunResult`

- **RunOptions** (interface) — _undocumented_
  `interface RunOptions`

- **Runner** (type) — _undocumented_
  `type Runner`

- **run** (const) — Run a program and capture its output. Never throws and never rejects.
  `const run: Runner`

- **runPowerShell** (function) — PowerShell script via -EncodedCommand (no quoting pitfalls); stdout is forced to UTF-8.
  `function runPowerShell(script: string, opts: RunOptions = {}, runner: Runner = run): Promise<RunResult>`

- **pathExists** (function) — _undocumented_
  `async function pathExists(p: string): Promise<boolean>`

- **isFile** (function) — _undocumented_
  `async function isFile(p: string): Promise<boolean>`

- **isDirectory** (function) — _undocumented_
  `async function isDirectory(p: string): Promise<boolean>`

- **readText** (function) — _undocumented_
  `async function readText(p: string, maxBytes = 1024 * 1024): Promise<string | null>`

- **findOnPath** (function) — Every executable named \`name\` on PATH, in PATH order (no process is spawned). On Windows only real executables (.exe/.com) are returned: .cmd/.bat shims cannot be run safely without a shell.
  `async function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Promise<string[]>`

- **listDirs** (function) — Subdirectories of \`dir\` whose name matches, as absolute paths (\[\] when the directory is unreadable).
  `async function listDirs(dir: string, match?: RegExp): Promise<string[]>`

- **nearestExisting** (function) — Nearest existing ancestor of a path (the path itself when it exists).
  `async function nearestExisting(p: string): Promise<string | null>`

- **writeFileAtomic** (function) — Write a file atomically: write + fsync a temp file in the same directory, then rename over the target. A crash leaves either the old or the new content, never a truncated file.
  `async function writeFileAtomic(file: string, data: string | Uint8Array): Promise<void>`

- **readJsonFile** (function) — _undocumented_
  `async function readJsonFile(file: string): Promise<{ found: boolean; value?: unknown; error?: string }>`

- **errMessage** (const) — _undocumented_
  `const errMessage`

### packages/runtime/src/node/gateway.ts

- **NetDeniedError** (class) — _undocumented_
  `class NetDeniedError extends Error`

- **NetGatewayOptions** (interface) — _undocumented_
  `interface NetGatewayOptions`

- **NetCheck** (interface) — _undocumented_
  `interface NetCheck`

- **NetGateway** (interface) — _undocumented_
  `interface NetGateway`

- **createNetGateway** (function) — _undocumented_
  `function createNetGateway(options: NetGatewayOptions): NetGateway`

- **fetchJson** (function) — JSON over the gateway with a timeout; throws on non-2xx.
  `async function fetchJson<T = unknown>(fetch: GatewayFetch, url: string, init: GatewayRequestInit, purpose: NetPurpose): Promise<T>`

### packages/runtime/src/node/lan-node.ts

- **LanRefusedError** (class) — _undocumented_
  `class LanRefusedError extends Error`

- **TcpProbe** (type) — _undocumented_
  `type TcpProbe`

- **tcpProbe** (const) — True when a TCP connection to host:port is accepted within the timeout. Sends no payload.
  `const tcpProbe: TcpProbe`

- **runPool** (function) — _undocumented_
  `async function runPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>, signal?: AbortSignal): Promise<R[]>`

- **localInterfaces** (function) — _undocumented_
  `function localInterfaces(): NetInterfaceInfo[]`

- **MdnsBrowse** (type) — _undocumented_
  `type MdnsBrowse`

- **mdnsBrowse** (const) — One-shot DNS-SD browse without dependencies: a PTR query sent from an ephemeral UDP port to 224.0.0.251:5353. Responders answer such "legacy unicast" queries directly to the sender (RFC 6762 §6.7), so no multicast group membership is needed. Best effort: a firewall may drop the answers.
  `const mdnsBrowse: MdnsBrowse`

- **createBasicEndpointProbe** (function) — Identifies Ollama, llama.cpp \`llama-server\`, vLLM and generic OpenAI-compatible servers with the detection rules from docs/discovery/models-and-providers.md §4. It reads what the servers report about themselves; it does not send a generation request, so tool calling / vision stay \`null\` wherever the server does not declare them (vLLM, generic OpenAI-compatible).
  `function createBasicEndpointProbe(): ProbeEndpoint`

- **createOllamaPullModel** (function) — Pull a model through Ollama's /api/pull NDJSON stream (resumable on the Ollama side).
  `function createOllamaPullModel(): PullModel`

- **LanContext** (interface) — _undocumented_
  `interface LanContext`

- **discoverLan** (function) — _undocumented_
  `async function discoverLan(request: LanDiscoveryRequest, ctx: LanContext): Promise<LanDiscoveryResult>`

- **GatewayFetch** (const) — _undocumented_
  `GatewayFetch`

### packages/runtime/src/node/provision.ts

- **ProvisionError** (class) — _undocumented_
  `class ProvisionError extends Error`

- **ExtractOptions** (interface) — _undocumented_
  `interface ExtractOptions`

- **extractArchive** (function) — Extract with the OS \`tar\` (bsdtar on Windows 10+, which also reads .zip; GNU tar or bsdtar elsewhere). Both refuse entries that escape the destination (absolute paths, "..") unless explicitly told otherwise.
  `async function extractArchive(opts: ExtractOptions): Promise<void>`

- **ProvisionEngineOptions** (interface) — _undocumented_
  `interface ProvisionEngineOptions`

- **ProvisionStartRequest** (interface) — _undocumented_
  `interface ProvisionStartRequest`

- **ProvisionEngine** (interface) — _undocumented_
  `interface ProvisionEngine`

- **createProvisionEngine** (function) — _undocumented_
  `function createProvisionEngine(options: ProvisionEngineOptions): ProvisionEngine`

### packages/runtime/src/node/service.ts

- **RuntimeSecrets** (interface) — _undocumented_
  `interface RuntimeSecrets`

- **RuntimeDialogs** (interface) — _undocumented_
  `interface RuntimeDialogs`

- **RuntimeHost** (interface) — Everything Electron-specific the runtime needs. apps/desktop implements it; tests pass a plain object.
  `interface RuntimeHost`

- **RuntimeDeps** (interface) — Capabilities owned by other packages, injected by the desktop app. All optional: a missing one is reported, never faked.
  `interface RuntimeDeps`

- **RuntimeError** (class) — _undocumented_
  `class RuntimeError extends Error`

- **RuntimeService** (interface) — _undocumented_
  `interface RuntimeService`

- **AddEndpointInput** (interface) — _undocumented_
  `interface AddEndpointInput`

- **createRuntimeService** (function) — Create the main-process runtime service. \`host\` supplies everything Electron-specific; \`deps\` the capabilities of other packages (each optional: a missing one is reported, never faked). Call \`init()\` once before use.
  `function createRuntimeService(host: RuntimeHost, deps: RuntimeDeps = {}): RuntimeService`

- **createMemoryHost** (function) — Temp-dir host for tests and headless tools: secrets live in memory only.
  `function createMemoryHost(root: string, overrides: Partial<RuntimeHost> = {}): RuntimeHost &`

- **SettingsError** (const) — _undocumented_
  `SettingsError`

### packages/runtime/src/node/settings-store.ts

- **SettingsStore** (interface) — _undocumented_
  `interface SettingsStore`

- **SettingsStoreOptions** (interface) — _undocumented_
  `interface SettingsStoreOptions`

- **createSettingsStore** (function) — _undocumented_
  `function createSettingsStore(options: SettingsStoreOptions): SettingsStore`

- **SettingsLoadReport** (const) — _undocumented_
  `SettingsLoadReport`

### packages/runtime/src/node/smoke.ts

- **InferenceSmokeDeps** (interface) — What the built-in checks need from the runtime service.
  `interface InferenceSmokeDeps`

- **SMOKE\_TOOL** (const) — The tool offered to the model by the tool-call check: small, unambiguous, with an enum argument.
  `const SMOKE_TOOL`

- **stripThinking** (function) — Remove a reasoning model's \<think\>…\</think\> preamble from a reply.
  `function stripThinking(text: string): string`

- **createInferenceSmokeChecks** (function) — The built-in \`localInference\` and \`toolCall\` checks. localInference passes when the assistant model returns non-empty text to a one-line prompt; toolCall passes when the model answers a tool-use prompt with a call to \`set\_led\_color\` whose \`color\` argument is "green" (the smoke runner already blocks it when localInference did not pass).
  `function createInferenceSmokeChecks(deps: InferenceSmokeDeps):`

### packages/runtime/src/node/supervisor.ts

- **ServiceSpec** (interface) — _undocumented_
  `interface ServiceSpec`

- **ExternalServiceSpec** (interface) — _undocumented_
  `interface ExternalServiceSpec`

- **ServiceLogLine** (interface) — _undocumented_
  `interface ServiceLogLine`

- **ServiceError** (class) — _undocumented_
  `class ServiceError extends Error`

- **Supervisor** (interface) — _undocumented_
  `interface Supervisor`

- **SupervisorOptions** (interface) — _undocumented_
  `interface SupervisorOptions`

- **createSupervisor** (function) — _undocumented_
  `function createSupervisor(options: SupervisorOptions = {}): Supervisor`

- **findFreePort** (function) — A free TCP port on 127.0.0.1; \`preferred\` is returned when it is free.
  `function findFreePort(preferred?: number): Promise<number>`

### packages/runtime/src/node/tools.ts

- **RedactedSecret** (class) — A credential that passed input validation. The tool registry hands the parsed input to its call log, to approval requests and to traces; this wrapper serialises as "\[redacted\]" there (JSON and string conversion), and the value lives in a private field that structured cloning does not copy. Only \`reveal()\` returns it, inside the handler that stores it in OS credential storage.
  `class RedactedSecret`

- **runtimeTools** (function) — Every tool of the runtime (system, settings, net, lan, models, provision, services, setup, app), bound to \`service\`.
  `function runtimeTools(service: RuntimeService): ToolDef[]`

- **registerRuntimeTools** (function) — Register runtimeTools(service) in \`registry\` under the origin "@fm1box/runtime".
  `function registerRuntimeTools(registry: ToolRegistry, service: RuntimeService): void`

### packages/runtime/src/services.ts

- **AuditEntry** (interface) — _undocumented_
  `interface AuditEntry`

- **ServiceState** (type) — _undocumented_
  `type ServiceState`

- **ServiceStatus** (interface) — _undocumented_
  `interface ServiceStatus`

- **BackoffOptions** (interface) — _undocumented_
  `interface BackoffOptions`

- **DEFAULT\_BACKOFF** (const) — _undocumented_
  `const DEFAULT_BACKOFF: BackoffOptions`

- **backoffDelay** (function) — Delay before automatic restart number \`attempt\` (1-based): base, base\*factor, … capped at max.
  `function backoffDelay(attempt: number, opts: BackoffOptions = DEFAULT_BACKOFF): number`

- **DownloadProgress** (interface) — _undocumented_
  `interface DownloadProgress`

- **RateMeter** (class) — Smoothed transfer rate and ETA from (time, bytes) samples.
  `class RateMeter`

- **ProvisionStepState** (type) — _undocumented_
  `type ProvisionStepState`

- **ProvisionStepStatus** (interface) — _undocumented_
  `interface ProvisionStepStatus`

- **ProvisionJobStatus** (interface) — _undocumented_
  `interface ProvisionJobStatus`

- **SetupProgressEvent** (type) — \`setup:progress\` bridge event payload.
  `type SetupProgressEvent`

- **fmtBytes** (const) — _undocumented_
  `const fmtBytes`

- **fmtDuration** (const) — _undocumented_
  `const fmtDuration`

### packages/runtime/src/settings.ts

- **SETTINGS\_VERSION** (const) — _undocumented_
  `const SETTINGS_VERSION`

- **ProfileSchema** (const) — _undocumented_
  `const ProfileSchema`

- **Profile** (type) — _undocumented_
  `type Profile`

- **ProviderKindSchema** (const) — _undocumented_
  `const ProviderKindSchema`

- **ProviderKind** (type) — _undocumented_
  `type ProviderKind`

- **isCredentialFreeHttpUrl** (function) — http(s) URL without embedded credentials.
  `function isCredentialFreeHttpUrl(value: string): boolean`

- **SECRET\_NAME\_PATTERN** (const) — _undocumented_
  `const SECRET_NAME_PATTERN`

- **secretNameForProvider** (const) — _undocumented_
  `const secretNameForProvider`

- **LAN\_TOKEN\_SECRET** (const) — _undocumented_
  `const LAN_TOKEN_SECRET`

- **ProviderEndpointSchema** (const) — _undocumented_
  `const ProviderEndpointSchema`

- **ProviderEndpoint** (type) — _undocumented_
  `type ProviderEndpoint`

- **ModelRoleSchema** (const) — _undocumented_
  `const ModelRoleSchema`

- **ModelRole** (type) — _undocumented_
  `type ModelRole`

- **MODEL\_ROLE\_IDS** (const) — _undocumented_
  `const MODEL_ROLE_IDS`

- **ModelRoleId** (type) — _undocumented_
  `type ModelRoleId`

- **SettingsSchema** (const) — _undocumented_
  `const SettingsSchema`

- **Settings** (type) — _undocumented_
  `type Settings`

- **defaultSettings** (function) — _undocumented_
  `function defaultSettings(): Settings`

- **SettingsMigration** (type) — _undocumented_
  `type SettingsMigration`

- **SETTINGS\_MIGRATIONS** (const) — migrations\[n\] upgrades a version-n document to version n+1.
  `const SETTINGS_MIGRATIONS: Record<number, SettingsMigration>`

- **SettingsError** (class) — _undocumented_
  `class SettingsError extends Error`

- **MigrationResult** (interface) — _undocumented_
  `interface MigrationResult`

- **migrateSettings** (function) — Upgrade a raw settings document to the current version and validate it. A document written by a newer fBox is refused (never downgraded or overwritten silently).
  `function migrateSettings( raw: unknown, opts: { migrations?: Record<number, SettingsMigration>; targetVersion?: number } = {}, ): MigrationResult`

- **formatIssues** (function) — _undocumented_
  `function formatIssues(issues: readonly { path: PropertyKey[]; message: string }[]): string`

- **DeepPartial** (type) — _undocumented_
  `type DeepPartial<T>`

- **SettingsPatch** (type) — _undocumented_
  `type SettingsPatch`

- **applySettingsPatch** (function) — Deep-merge a patch (arrays and nulls replace) and validate. Unknown keys are rejected, not dropped.
  `function applySettingsPatch(current: Settings, patch: unknown): Settings`

- **OPERATOR\_ONLY\_SETTINGS** (const) — Top-level keys that change the security posture: only the local operator may change them.
  `const OPERATOR_ONLY_SETTINGS`

- **touchesOperatorOnlySettings** (function) — _undocumented_
  `function touchesOperatorOnlySettings(patch: unknown): string[]`

- **profileDefaults** (function) — Network flags implied by picking a profile (offline is left alone: provisioning may still be needed).
  `function profileDefaults(profile: Profile):`

- **netPolicyFromSettings** (function) — What the net gateway needs from settings.
  `function netPolicyFromSettings(settings: Settings, sessionApprovals: HostPort[] = []): NetPolicyInput`

- **toolPolicyFromSettings** (function) — The slice of @fm1box/tools PolicySettings that settings own.
  `function toolPolicyFromSettings(settings: Settings):`

- **redactSecrets** (function) — Defensive scrub for anything that leaves the app as a diagnostics file: values under secret-looking keys, bearer tokens and URL credentials are replaced. \`secretRef\` / \`secretNames\` (names, not values) are kept.
  `function redactSecrets<T>(value: T): T`

- **SettingsLoadReport** (interface) — _undocumented_
  `interface SettingsLoadReport`

- **SettingsView** (interface) — Result of the \`settings.get\` tool.
  `interface SettingsView`

### packages/runtime/src/system.ts

- **Fact** (interface) — System detection model and the parsers for OS command output (pure — no node:, no DOM).
  `interface Fact<T>`

- **fact** (function) — _undocumented_
  `function fact<T>(value: T, source: string, note?: string): Fact<T>`

- **unknownFact** (function) — _undocumented_
  `function unknownFact<T = never>(why: string): Fact<T>`

- **isKnown** (function) — _undocumented_
  `function isKnown<T>(f: Fact<T> | undefined | null): f is Fact<T> &`

- **GpuVendor** (type) — _undocumented_
  `type GpuVendor`

- **GpuMemoryKind** (type) — dedicated = VRAM on the card; unified = shares system RAM by design (Apple silicon, DGX Spark, Jetson); shared = integrated GPU borrowing system RAM.
  `type GpuMemoryKind`

- **GpuInfo** (interface) — _undocumented_
  `interface GpuInfo`

- **AccelBackendId** (type) — _undocumented_
  `type AccelBackendId`

- **AccelBackend** (interface) — _undocumented_
  `interface AccelBackend`

- **DiskInfo** (interface) — _undocumented_
  `interface DiskInfo`

- **AudioEndpoint** (interface) — _undocumented_
  `interface AudioEndpoint`

- **MidiEndpoint** (interface) — _undocumented_
  `interface MidiEndpoint`

- **UsbDevice** (interface) — _undocumented_
  `interface UsbDevice`

- **KnownUsbDevice** (interface) — _undocumented_
  `interface KnownUsbDevice`

- **SystemInfo** (interface) — _undocumented_
  `interface SystemInfo`

- **safeJson** (function) — _undocumented_
  `function safeJson(text: string): unknown`

- **vendorFromText** (function) — _undocumented_
  `function vendorFromText(text: string): GpuVendor | null`

- **windowsNameFromBuild** (function) — Windows 11 reports itself as 10.0.x; build \>= 22000 is Windows 11.
  `function windowsNameFromBuild(build: number): string | null`

- **NvidiaSmiGpu** (interface) — _undocumented_
  `interface NvidiaSmiGpu`

- **parseNvidiaSmiCsv** (function) — Output of \`nvidia-smi --query-gpu=name,memory.total,driver\_version --format=csv,noheader,nounits\`.
  `function parseNvidiaSmiCsv(text: string): NvidiaSmiGpu[]`

- **WindowsHardware** (interface) — _undocumented_
  `interface WindowsHardware`

- **parseWindowsHardware** (function) — Parses the JSON printed by the hardware PowerShell script: { os: Win32\_OperatingSystem, cpu: Win32\_Processor\[\], video: Win32\_VideoController\[\], reg: display class registry keys\[\] } VRAM priority: nvidia-smi → registry HardwareInformation.qwMemorySize (64-bit) → Win32\_VideoController.AdapterRAM (a uint32 that saturates near 4 GiB, so values at the cap are reported as unknown).
  `function parseWindowsHardware(jsonText: string, nvidia: NvidiaSmiGpu[] = []): WindowsHardware | null`

- **UsbInstanceId** (interface) — _undocumented_
  `interface UsbInstanceId`

- **parseUsbInstanceId** (function) — "USB\\VID\_2708&PID\_0008&MI\_03\\7&281814CB&0&3" → vid/pid; serials containing '&' are Windows-generated, not device serials.
  `function parseUsbInstanceId(id: string): UsbInstanceId | null`

- **WindowsPnp** (interface) — _undocumented_
  `interface WindowsPnp`

- **parseWindowsPnp** (function) — Parses the JSON printed by the PnP PowerShell script: { audio: \[{FriendlyName, InstanceId}\], usb: \[{FriendlyName, InstanceId, Manufacturer, BusName}\], midi: {ins: \[\], outs: \[\]} \| null, errors: \[\] }
  `function parseWindowsPnp(jsonText: string, known: KnownUsbDevice[] = []): WindowsPnp`

- **labelUsb** (function) — _undocumented_
  `function labelUsb(d: UsbDevice, known: KnownUsbDevice[]): UsbDevice`

- **parseOsRelease** (function) — _undocumented_
  `function parseOsRelease(text: string):`

- **ProcCpuInfo** (interface) — _undocumented_
  `interface ProcCpuInfo`

- **parseProcCpuinfo** (function) — _undocumented_
  `function parseProcCpuinfo(text: string): ProcCpuInfo`

- **parseLscpu** (function) — \`lscpu\` text output — used on ARM where /proc/cpuinfo has no "model name".
  `function parseLscpu(text: string): ProcCpuInfo`

- **parseProcMeminfo** (function) — _undocumented_
  `function parseProcMeminfo(text: string):`

- **LspciGpu** (interface) — _undocumented_
  `interface LspciGpu`

- **parseLspci** (function) — \`lspci -mm\` lines: 01:00.0 "VGA compatible controller" "NVIDIA Corporation" "GA104 \[GeForce RTX 3070\]" ...
  `function parseLspci(text: string): LspciGpu[]`

- **parseLsusb** (function) — \`lsusb\` lines: Bus 001 Device 004: ID 4c4a:c755 Jieli Technology FM-1
  `function parseLsusb(text: string, known: KnownUsbDevice[] = []): UsbDevice[]`

- **parseAlsaPcmList** (function) — \`aplay -l\` / \`arecord -l\`: card 0: PCH \[HDA Intel PCH\], device 0: ALC892 Analog \[ALC892 Analog\]
  `function parseAlsaPcmList(text: string, direction: 'output' | 'input'): AudioEndpoint[]`

- **parseAmidiList** (function) — \`amidi -l\`: "IO hw:1,0,0 FM-1 MIDI 1" (Dir column: I = input to the host, O = output).
  `function parseAmidiList(text: string): MidiEndpoint[]`

- **MacProfile** (interface) — _undocumented_
  `interface MacProfile`

- **parseSystemProfiler** (function) — \`system\_profiler -json SPHardwareDataType SPDisplaysDataType SPAudioDataType SPUSBDataType\`.
  `function parseSystemProfiler(jsonText: string, totalMemBytes: number | null, known: KnownUsbDevice[] = []): MacProfile | null`

- **AccelEvidence** (interface) — _undocumented_
  `interface AccelEvidence`

- **deriveAcceleration** (function) — _undocumented_
  `function deriveAcceleration(e: AccelEvidence): AccelBackend[]`

- **fmtGiB** (const) — _undocumented_
  `const fmtGiB`

- **SystemSummary** (interface) — _undocumented_
  `interface SystemSummary`

- **summarizeSystem** (function) — _undocumented_
  `function summarizeSystem(info: SystemInfo): SystemSummary`

- **inferenceMemory** (function) — Largest GPU memory usable for inference, and whether it is dedicated VRAM or unified memory.
  `function inferenceMemory(info: SystemInfo):`

### packages/runtime/src/ui.tsx

- **runtimeCss** (const) — _undocumented_
  `const runtimeCss`

- **toneOf** (const) — _undocumented_
  `const toneOf`

### packages/runtime/src/wizard.ts

- **WIZARD\_STEPS** (const) — _undocumented_
  `const WIZARD_STEPS`

- **WizardStepId** (type) — _undocumented_
  `type WizardStepId`

- **WIZARD\_STEP\_INFO** (const) — _undocumented_
  `const WIZARD_STEP_INFO: Record<WizardStepId, { title: string; description: string; skippable: boolean }>`

- **StepStatus** (type) — _undocumented_
  `type StepStatus`

- **StepState** (type) — _undocumented_
  `type StepState`

- **WizardStateSchema** (const) — _undocumented_
  `const WizardStateSchema`

- **WizardState** (type) — _undocumented_
  `type WizardState`

- **WizardEvent** (type) — _undocumented_
  `type WizardEvent`

- **WizardError** (class) — _undocumented_
  `class WizardError extends Error`

- **initialWizardState** (function) — _undocumented_
  `function initialWizardState(now: string = new Date().toISOString()): WizardState`

- **UnverifiedCheck** (interface) — A smoke check that did not run to a verdict (blocked or skipped), as recorded in the smoke-test step.
  `interface UnverifiedCheck`

- **unverifiedChecks** (function) — Checks of the finished smoke-test step that never ran to a verdict. Read from the step's own persisted data, so the answer survives a restart and needs no separate report file.
  `function unverifiedChecks(state: WizardState): UnverifiedCheck[]`

- **wizardReducer** (function) — Pure reducer. Throws WizardError on an illegal transition; never mutates \`state\`.
  `function wizardReducer(state: WizardState, event: WizardEvent, now: string = new Date().toISOString()): WizardState`

- **tryWizardEvent** (function) — Like wizardReducer but returns the error instead of throwing.
  `function tryWizardEvent(state: WizardState, event: WizardEvent, now?: string):`

- **restoreWizardState** (function) — Load persisted wizard state after a restart. A step that was running is marked interrupted and must run again; an unreadable document starts setup over (reported through \`recovered\`).
  `function restoreWizardState(persisted: unknown, now: string = new Date().toISOString()):`

- **WizardView** (interface) — UI-ready summary of the wizard state, computed by wizardView().
  `interface WizardView`

- **wizardView** (function) — Derived, UI-ready view of the wizard state (progress, ready / degraded / unverified, what can be done).
  `function wizardView(state: WizardState): WizardView`

- **SMOKE\_CHECK\_IDS** (const) — _undocumented_
  `const SMOKE_CHECK_IDS`

- **SmokeCheckId** (type) — _undocumented_
  `type SmokeCheckId`

- **SmokeStatus** (type) — pass / fail are verdicts; skipped = deliberately not run; blocked = could not be run (missing component or hardware).
  `type SmokeStatus`

- **SmokeCheckOutcome** (interface) — _undocumented_
  `interface SmokeCheckOutcome`

- **SmokeCheckContext** (interface) — _undocumented_
  `interface SmokeCheckContext`

- **SmokeCheck** (type) — _undocumented_
  `type SmokeCheck`

- **SmokeChecks** (type) — Injected by the desktop app from the packages that own each capability.
  `type SmokeChecks`

- **SmokeCheckResult** (interface) — _undocumented_
  `interface SmokeCheckResult extends SmokeCheckOutcome`

- **SmokeReport** (interface) — _undocumented_
  `interface SmokeReport`

- **SMOKE\_CHECK\_INFO** (const) — _undocumented_
  `const SMOKE_CHECK_INFO: Record<SmokeCheckId, { title: string; owner: string; required: boolean; needs?: SmokeCheckId; defaultRemediation: string }>`

- **runSmokeTest** (function) — Run the injected checks in order. A missing check is BLOCKED (never passed); a thrown error or a timeout is FAIL; cancelling marks the remaining checks SKIPPED. Every non-pass carries a remediation.
  `async function runSmokeTest( checks: SmokeChecks, opts: { signal?: AbortSignal; timeoutMs?: number; only?: SmokeCheckId[]; onProgress?: (done: number, total: number, last: SmokeCheckResult | null, running: SmokeCheckId | null) => void; now?`

- **LogLine** (interface) — _undocumented_
  `interface LogLine`

- **DiagnosticsInput** (interface) — _undocumented_
  `interface DiagnosticsInput`

- **DiagnosticsBundle** (interface) — _undocumented_
  `interface DiagnosticsBundle`

- **buildDiagnosticsBundle** (function) — Assemble the diagnostics export. Settings hold no secrets by construction; everything is scrubbed again anyway.
  `function buildDiagnosticsBundle(input: DiagnosticsInput): DiagnosticsBundle`

- **RemovableId** (type) — Stable ids of what "Remove fBox data" can delete (\`optional\` ids are only deleted when ticked).
  `type RemovableId`

- **UninstallItem** (interface) — One entry of the removal plan: a folder, a set of files in a folder, or (path null) OS credential entries.
  `interface UninstallItem`

- **UninstallPlan** (interface) — What "Remove fBox data" (app.removeData) deletes and what it never touches, plus what the program uninstaller itself does as far as the host knows. Nothing here is deleted by merely reading the plan.
  `interface UninstallPlan`

- **UninstallInput** (interface) — Paths and facts buildUninstallPlan needs (all supplied by the runtime service).
  `interface UninstallInput`

- **isInsidePath** (const) — Path containment, case-insensitive and separator-agnostic (\`child\` equal to \`parent\` counts as inside).
  `const isInsidePath`

- **buildUninstallPlan** (function) — What "Remove fBox data" deletes and what it leaves. User projects are always preserved: an item that lies inside the workspace, or contains it, is moved to \`preserves\` instead of being deleted.
  `function buildUninstallPlan(input: UninstallInput): UninstallPlan`

- **RemoveDataResult** (interface) — What "Remove fBox data" (app.removeData) did, item by item.
  `interface RemoveDataResult`

- **BundledComponent** (interface) — A file the desktop build ships (emulator, documentation, SDK reference inputs, recovery helper) that setup verifies.
  `interface BundledComponent`

- **ComponentsReport** (interface) — Result of \`system.components\` (\`injected: false\` when the desktop did not list its components).
  `interface ComponentsReport`

- **SetupView** (interface) — Result of the \`setup.state\` / \`setup.advance\` / \`setup.repair\` tools.
  `interface SetupView`

## @fm1box/sdk

### packages/sdk/src/cli.ts

- **SYSTEM\_DIR** (const) — Absolute path of the monorepo's \`system\` directory (three levels above this file).
  `const SYSTEM_DIR`

- **DEV\_TOOLCHAINS** (const) — Managed toolchain root for development: \`system/.cache/toolchains\` (git-ignored).
  `const DEV_TOOLCHAINS`

- **RESULTS\_DIR** (const) — Where evidence files are written: \`system/tests/results\`.
  `const RESULTS_DIR`

- **devManager** (function) — A \`ToolchainManager\` for the developer CLI: managed root and settings.json under \`DEV\_TOOLCHAINS\`, the global \`fetch\`, and log lines printed to the console.
  `function devManager(): ToolchainManager`

### packages/sdk/src/diagnostics.ts

- **Severity** (type) — Structured diagnostics from compiler and linker output (pure).
  `type Severity`

- **Diagnostic** (interface) — One compiler / linker / packer finding in structured form: severity, file:line:col, message, a stable code and a hint for the common cases.
  `interface Diagnostic`

- **parseCompilerOutput** (function) — Parse clang's stderr. Notes are kept (they carry "previous definition is here" locations).
  `function parseCompilerOutput(text: string): Diagnostic[]`

- **parseLinkerOutput** (function) — Parse GNU ld / ld.lld stderr.
  `function parseLinkerOutput(text: string): Diagnostic[]`

- **DiagnosticSummary** (interface) — Error and warning counts of a diagnostic list, and the first error.
  `interface DiagnosticSummary`

- **summarizeDiagnostics** (function) — Count errors and warnings and pick the first error (what a build summary shows).
  `function summarizeDiagnostics(list: readonly Diagnostic[]): DiagnosticSummary`

- **formatDiagnostic** (function) — One line per diagnostic, the way a compiler prints it: for logs and compact tool results.
  `function formatDiagnostic(d: Diagnostic): string`

- **parseDepFile** (function) — Parse a Makefile-style dependency file written by \`clang -MD -MF\`. Returns the prerequisites (the source first, then every header), with \`\\ \` unescaped and Windows drive letters kept intact.
  `function parseDepFile(text: string): string[]`

### packages/sdk/src/elf.ts

- **EM\_PI32V2** (const) — \`e\_machine\` value of JieLi pi32v2 objects and executables.
  `const EM_PI32V2`

- **ElfError** (class) — Thrown by \`parseElf32\` when the input cannot be read. \`code\` is \`not\_elf\` (bad magic / too short), \`unsupported\` (not ELF32, big-endian, or wrong machine), \`truncated\` (a table or section lies outside the file) or \`bad\_table\` (malformed header table or string-table link).
  `class ElfError extends Error`

- **SHT** (const) — Standard ELF section header types (\`sh\_type\`) used by this reader.
  `const SHT`

- **SHF** (const) — Standard ELF section header flag bits (\`sh\_flags\`).
  `const SHF`

- **ElfSection** (interface) — One section header, with its name resolved from the section name table and the common \`sh\_flags\` / \`sh\_type\` bits decoded into booleans. Addresses, offsets and sizes are in bytes as stored in the file.
  `interface ElfSection`

- **ElfSymbolType** (type) — Symbol type decoded from the low nibble of \`st\_info\`; values beyond STT\_TLS map to \`other\`.
  `type ElfSymbolType`

- **ElfSymbolBind** (type) — Symbol binding decoded from the high nibble of \`st\_info\`; values beyond STB\_WEAK map to \`other\`.
  `type ElfSymbolBind`

- **ElfSymbol** (interface) — One entry of a SYMTAB section (the leading null symbol is skipped), with its name resolved.
  `interface ElfSymbol`

- **ElfSegment** (interface) — One program header (segment) entry, fields as stored in the file (\`p\_type\`, \`p\_offset\`, \`p\_vaddr\`, ...).
  `interface ElfSegment`

- **ElfFile** (interface) — A parsed ELF32 little-endian file: header fields plus all sections, segments and symbols.
  `interface ElfFile`

- **isElf** (function) — True when \`bytes\` starts with the \`\\x7fELF\` magic and is at least as long as an ELF32 header (52 bytes).
  `function isElf(bytes: Uint8Array): boolean`

- **parseElf32** (function) — Parses an ELF32 little-endian file: header, program headers, section headers and every SYMTAB. Pass \`requireMachine\` (e.g. \`EM\_PI32V2\`) to reject other architectures. Every table is bounds-checked; failures throw \`ElfError\` (\`not\_elf\`, \`unsupported\`, \`truncated\` or \`bad\_table\`). The result references \`bytes\`.
  `function parseElf32(bytes: Uint8Array, opts: { requireMachine?: number } = {}): ElfFile`

- **elfSection** (function) — First section with this exact name, or \`undefined\`.
  `function elfSection(elf: ElfFile, name: string): ElfSection | undefined`

- **elfSectionData** (function) — Bytes of a section as stored in the file (empty for NOBITS or a missing section).
  `function elfSectionData(elf: ElfFile, name: string): Uint8Array`

- **elfSymbol** (function) — First defined symbol with this name (globals before locals).
  `function elfSymbol(elf: ElfFile, name: string): ElfSymbol | undefined`

- **ElfSizeRow** (interface) — One allocated section in an \`elfSizes\` report: name, load address, size in bytes and its classification.
  `interface ElfSizeRow`

- **ElfSizes** (interface) — Size breakdown of an ELF's allocated sections, as returned by \`elfSizes\`. All values are in bytes.
  `interface ElfSizes`

- **elfSizes** (function) — Sizes of every allocated section, the same quantities \`size -A\` prints.
  `function elfSizes(elf: ElfFile): ElfSizes`

- **elfLargestSymbols** (function) — Symbols with a size, largest first (functions and objects only).
  `function elfLargestSymbols(elf: ElfFile, limit = 50): ElfSymbol[]`

### packages/sdk/src/flashlayout.ts

- **FlashRegionKind** (type) — Classification of a flash map region; \`unknown\` marks ranges no source describes.
  `type FlashRegionKind`

- **FlashMapFile** (interface) — A file the image directory places in a region: flash offsets \`\[start, end)\` and its CRC result (null when not checked).
  `interface FlashMapFile`

- **FlashMapRegion** (interface) — One contiguous range of the flash map, flash offsets \`\[start, end)\` in bytes.
  `interface FlashMapRegion`

- **FlashMap** (interface) — Physical flash map of one image, as built by \`buildFlashMap\`: every range from offset 0 to the flash size (or the image end), gaps reported as \`unknown\`, plus the app slot and any warnings found on the way.
  `interface FlashMap`

- **FlashSource** (interface) — A deciphered flash image and its decoded layout, ready for \`buildFlashMap\` or \`diffImages\`.
  `interface FlashSource`

- **flashSourceFromPackage** (function) — Wraps a parsed \`.fwsc\` package as a \`FlashSource\`; \`label\` defaults to the package identity.
  `function flashSourceFromPackage(pkg: FwscPackage, label = pkg.identity): FlashSource`

- **flashSourceFromBytes** (function) — Accepts a \`.fwsc\` package or a raw flash dump (a device backup read from offset 0).
  `function flashSourceFromBytes(bytes: Uint8Array, label: string): FlashSource`

- **buildFlashMap** (function) — Builds the flash map of an image from its own directory (boot head, app area, declared regions), fills gaps with \`unknown\` ranges up to the profile's physical flash size, and marks ranges the hardware profile protects. Never throws for odd images: overlaps, overruns and unrecognised headers become \`warnings\`.
  `function buildFlashMap(src: FlashSource, profile?: HardwareProfile): FlashMap`

- **RegionDiff** (interface) — Comparison of one named region (or \`region / file\`) between image A and image B.
  `interface RegionDiff`

- **ImageDiff** (interface) — Result of \`diffImages\`: whole-image totals, per-region rows, protected-range changes and a one-line summary.
  `interface ImageDiff`

- **diffImages** (function) — What changes between two images, by region. \`a\` is the reference (installed firmware or a device backup), \`b\` the candidate (a build output). Both are compared deciphered, from flash offset 0.
  `function diffImages(a: FlashSource, b: FlashSource, profile?: HardwareProfile): ImageDiff`

### packages/sdk/src/fwpack.ts

- **PackError** (class) — Thrown when an image cannot be built. \`code\` is a stable machine-readable reason (e.g. \`bad\_entry\`, \`app\_too\_large\`, \`bad\_lz4\`, \`bad\_resource\`); \`hint\`, when present, suggests a fix.
  `class PackError extends Error`

- **FM1** (const) — FM-1 flash and memory constants shared by both layouts. Addresses and offsets in bytes.
  `const FM1`

- **jlfsRecord** (function) — One 32-byte JLFS directory record: crc16(body) \| dataCrc u16 \| address u32 \| size u32 \| attributes u16 \| index u16 \| name\[16\]. \`name\` as a string is 0-terminated and padded with 0xFF; as bytes it is the 16 raw bytes (name + packer fields).
  `function jlfsRecord(dataCrc: number, address: number, size: number, attributes: number, index: number, name: string | Uint8Array, pad = 0xff): Uint8Array`

- **chipKeyBlob** (function) — The 32-byte isd\_config blob (+ CRC) that decodes to \`key\` (fm1pkg.py \`key\_blob\`; Package.cs:79-83).
  `function chipKeyBlob(key: number): Uint8Array`

- **XipImage** (interface) — An app image built from an ELF, plus where each contributing section was placed in it.
  `interface XipImage`

- **assembleXipImage** (function) — app.bin of a community-platform firmware: \`.text\` first, then \`.ram\_text\` at \`\_rt\_load\` and \`.data\` at \`\_data\_load\` (crt0 copies both to RAM), gaps and the tail padded with 0xFF to a word boundary. Same checks as the upstream scripts: \`\_start\` at the XIP entry, word-aligned load addresses, no overlap.
  `function assembleXipImage(elf: ElfFile, xipBase: number = FM1.APP_XIP): XipImage`

- **concatSections** (function) — Sections concatenated in the given order (official SDK packaging). Missing sections contribute nothing.
  `function concatSections(elf: ElfFile, names: readonly string[]): XipImage`

- **lz4BlockCompress** (function) — Minimal LZ4 block compressor, bit-compatible with fm1-base \`tools/lz4blk.py\` (greedy, one candidate per 4-byte key, min match 4, last 5 bytes literal, last match starts \>= 12 bytes before the end), so a loader packed here is byte-identical to one packed by the upstream build.
  `function lz4BlockCompress(src: Uint8Array): Uint8Array`

- **lz4BlockDecompress** (function) — Decodes one raw LZ4 block (no frame header). Used to verify \`lz4BlockCompress\` output round-trips. Throws \`PackError\` \`bad\_lz4\` on a zero or out-of-range match offset.
  `function lz4BlockDecompress(blk: Uint8Array): Uint8Array`

- **wrapLoader** (function) — ota.bin = outer JLFS head + inner head (load address) + blocks \`\[clen u32\]\[dlen u32\]\[LZ4 block\]\`, 4096 input bytes per block. The boot loader looks for the name \`usb\_hid\_ota.bin\`.
  `function wrapLoader(image: Uint8Array, loadAddress: number = FM1.LOADER_LOAD, name: string = FM1.LOADER_NAME): Uint8Array`

- **PackResources** (interface) — Vendor binaries stored verbatim in a community-layout flash image (\`buildCommunityFlash\`).
  `interface PackResources`

- **CommunityLayout** (interface) — Sizes and keys that parameterise the community (Felucca-family) flash layout. Sizes in bytes.
  `interface CommunityLayout`

- **COMMUNITY\_FM1** (const) — FM-1 layout of felucca-bsp tools/fm1pkg.py:30-32 (identical to the stock V15 app slot).
  `const COMMUNITY_FM1: CommunityLayout`

- **FlashBuild** (interface) — A built flash.bin plus the region map it declares and how much of the app slot is used.
  `interface FlashBuild`

- **buildCommunityFlash** (function) — Builds flash.bin in the Felucca-family layout (port of felucca-bsp tools/fm1pkg.py): encrypted boot head with uboot.boot and isd\_config.ini, then the SFC-encrypted app area (app.bin padded to \`appSlot\`, cfg\_tool.bin, cfg). Throws \`PackError\` (\`empty\_app\`, \`app\_too\_large\`, \`head\_overflow\`, \`area\_overflow\`).
  `function buildCommunityFlash(app: Uint8Array, res: PackResources, layout: CommunityLayout = COMMUNITY_FM1): FlashBuild`

- **OFFICIAL** (const) — Constants of the official FM1 Open layout (m-vave/fm1\_open sdk/Package.cs): flash limit, USER/BTIF sizes, minimum VM size and the exact byte lengths required of the vendor resources.
  `const OFFICIAL`

- **OFFICIAL\_MAX\_APP** (const) — Largest app image Package.cs accepts (line 141).
  `const OFFICIAL_MAX_APP`

- **OfficialResources** (interface) — Vendor binaries for the official layout; their sizes must match \`OFFICIAL.\*\_BYTES\`.
  `interface OfficialResources`

- **OfficialFlashBuild** (interface) — \`FlashBuild\` of the official layout, with the report values Package.cs prints.
  `interface OfficialFlashBuild extends FlashBuild`

- **buildOfficialFlash** (function) — Builds flash.bin in the FM1 Open layout (port of m-vave/fm1\_open sdk/Package.cs): boot head, encoded uboot.boot, isd\_config.ini, then the SFC-encrypted app area, rounded up to 4096 bytes. VM space is whatever remains below BTIF/USER. Throws \`PackError\` (\`bad\_resource\`, \`app\_too\_large\`, \`no\_vm\_space\`, \`bad\_boot\`).
  `function buildOfficialFlash(app: Uint8Array, res: OfficialResources): OfficialFlashBuild`

### packages/sdk/src/index.ts

- **PACKAGE** (const) — _undocumented_
  `const PACKAGE`

### packages/sdk/src/innosetup.ts

- **InnoErrorCode** (type) — Reason an installer could not be read: \`not\_inno\` (no loader offset table), \`unsupported\_version\` (not 5.5.7 unicode, slices or encryption) or \`corrupt\` (a CRC, SHA-1 or structure check failed).
  `type InnoErrorCode`

- **InnoError** (class) — Thrown by \`readInnoSetup\` and \`extractInnoSetup\`; \`code\` says why.
  `class InnoError extends Error`

- **InnoFile** (interface) — One \`\[Files\]\` entry of the installer script.
  `interface InnoFile`

- **InnoDataEntry** (interface) — Where one payload file lives.
  `interface InnoDataEntry`

- **InnoSetupInfo** (interface) — Parsed headers of an Inno Setup 5.5.7 (unicode) installer, as returned by \`readInnoSetup\`.
  `interface InnoSetupInfo`

- **INNO\_FLAG\_CALL\_OPTIMIZED** (const) — The file went through the x86 call-instruction filter before compression.
  `const INNO_FLAG_CALL_OPTIMIZED`

- **INNO\_FLAG\_CHUNK\_ENCRYPTED** (const) — The chunk is encrypted (not supported).
  `const INNO_FLAG_CHUNK_ENCRYPTED`

- **INNO\_FLAG\_CHUNK\_COMPRESSED** (const) — The chunk is LZMA compressed (otherwise stored).
  `const INNO_FLAG_CHUNK_COMPRESSED`

- **readInnoSetup** (function) — Parse the headers of an Inno Setup 5.5.7 (unicode) installer held in memory. Verifies every CRC-32 on the way (offset table, block headers, block data).
  `function readInnoSetup(installer: Uint8Array): InnoSetupInfo`

- **InnoExtractOptions** (interface) — Callbacks for \`extractInnoSetup\`: which files to deliver, where, and progress reporting.
  `interface InnoExtractOptions`

- **InnoExtractResult** (interface) — Totals of an \`extractInnoSetup\` run.
  `interface InnoExtractResult`

- **extractInnoSetup** (function) — Extract the payload of an Inno Setup 5.5.7 (unicode) installer held in memory. Nothing is executed and nothing is written: files are handed to \`onFile\`.
  `function extractInnoSetup(installer: Uint8Array, opts: InnoExtractOptions): InnoExtractResult`

### packages/sdk/src/linkmap.ts

- **MapMemoryRegion** (interface) — One MEMORY region of the link map ("Memory Configuration"): name, origin, length in bytes, attribute letters.
  `interface MapMemoryRegion`

- **MapSymbol** (interface) — A symbol the map lists inside an input section, with its address.
  `interface MapSymbol`

- **MapInput** (interface) — One input section placed into an output section (from an object or an archive member), with its address, size and listed symbols.
  `interface MapInput`

- **MapOutput** (interface) — One output section of the link map: address, size, load address when it differs (data copied from flash), and its input sections.
  `interface MapOutput`

- **LinkMap** (interface) — A parsed GNU ld (or ld.lld) link map: memory regions, output sections with inputs and symbols, discarded sections and symbol assignments.
  `interface LinkMap`

- **LinkMapError** (class) — The text is not a link map this parser understands; thrown by parseLinkMap().
  `class LinkMapError extends Error`

- **parseLinkMap** (function) — Parse the \`-Map=\` output of GNU ld (pi32v2-ld 2.26) or ld.lld into sections, inputs, symbols, memory regions and assignments. Throws LinkMapError for other text.
  `function parseLinkMap(text: string): LinkMap`

- **SizeCategory** (type) — What a byte of the firmware is for; the budget groups flash and RAM by these.
  `type SizeCategory`

- **CATEGORY\_LABEL** (const) — Human-readable label of each size category (also the key used in budget.recordBuild).
  `const CATEGORY_LABEL: Record<SizeCategory, string>`

- **CategoryRule** (interface) — Rule assigning a category: every given pattern (object path, input section name, symbol name) must match.
  `interface CategoryRule`

- **DEFAULT\_CATEGORY\_RULES** (const) — Evaluated in order; the first rule whose given patterns all match wins. Callers may prepend project rules.
  `const DEFAULT_CATEGORY_RULES: CategoryRule[]`

- **SizeRow** (interface) — Flash and RAM bytes attributed to one key (category, object or section).
  `interface SizeRow`

- **SymbolRow** (interface) — One symbol with its size, where it lives (section, object), its category and whether it occupies flash or RAM.
  `interface SymbolRow`

- **SizeBreakdown** (interface) — Every byte of a link attributed by category, object, section and symbol, plus memory-region use and stack / heap ranges.
  `interface SizeBreakdown`

- **sizeBreakdown** (function) — Attribute every byte of a link map to categories, objects, sections and symbols. With the ELF, NOBITS sections and exact symbol sizes come from it and data inputs are split per symbol (so tables in one .rodata are categorised one by one); without it, sizes come from the map alone.
  `function sizeBreakdown(map: LinkMap, opts: { elf?: ElfFile; rules?: CategoryRule[]; maxSymbols?: number } = {}): SizeBreakdown`

### packages/sdk/src/lzma.ts

- **LzmaErrorCode** (type) — Reason a decode failed: \`bad\_props\` (invalid properties byte, dictionary size or size limits), \`truncated\` (input ended early), \`corrupt\` (the stream does not decode) or \`too\_large\` (output over the limit or unallocatable).
  `type LzmaErrorCode`

- **LzmaError** (class) — Thrown by \`lzmaDecodeRaw\`; \`code\` says why.
  `class LzmaError extends Error`

- **LzmaDecodeOptions** (interface) — Stream parameters and limits for \`lzmaDecodeRaw\`.
  `interface LzmaDecodeOptions`

- **lzmaDecodeRaw** (function) — Decode a raw LZMA1 stream.
  `function lzmaDecodeRaw(input: Uint8Array, opts: LzmaDecodeOptions): Uint8Array`

- **crc32** (function) — CRC-32 of \`bytes\[start, end)\` as an unsigned 32-bit number.
  `function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number`

- **sha1** (function) — SHA-1 digest (20 bytes) of \`bytes\`. Used for integrity checks only, never for security.
  `function sha1(bytes: Uint8Array): Uint8Array`

### packages/sdk/src/measure.ts

- **BuildMeasurement** (interface) — Input of the \`budget.recordBuild\` tool (@fm1box/budget node.ts BuildMeasurementSchema).
  `interface BuildMeasurement`

- **buildMeasurement** (function) — Build the measurement record of one build. - appImageBytes: bytes of app.bin in the package (what occupies the app slot) - staticRamBytes: every statically allocated RAM byte (.data, .bss, pool, noinit, RAM-resident code) - stackBytes: sum of the stack ranges the linker script assigns (\`\*\_lo\` .. \`\*\_top\`) Categories are keyed by their label (e.g. "DSP tables") so the budget bar can show them as they are.
  `function buildMeasurement(o: { target: string; appImageBytes: number; packageSha256?: string; breakdown: SizeBreakdown; at?: string; designFingerprint?: string; projectRevision?: number | null; topN?: number; }): BuildMeasurement`

### packages/sdk/src/node/emucheck.ts

- **EmuCheckOptions** (interface) — What emuCheck() boots and measures: the emulator WASM, the package, boot time, MIDI note, panel key, optional navigation step and screenshots.
  `interface EmuCheckOptions`

- **LcdCapture** (interface) — One captured LCD frame.
  `interface LcdCapture`

- **AudioMeasure** (interface) — Level of a stretch of emulator audio (left channel, DC removed): RMS, peak and an estimated fundamental.
  `interface AudioMeasure`

- **EmuCheckResult** (interface) — Outcome of emuCheck(): boot / halt state, LCD statistics, audio before, during and after a MIDI note, optional key and navigation results.
  `interface EmuCheckResult`

- **measureAudio** (function) — RMS, peak and zero-crossing frequency estimate of mono samples (the estimate is the fundamental only for simple waveforms).
  `function measureAudio(samples: Float32Array, sampleRate = 44100): AudioMeasure`

- **lcdToBmp** (function) — 24-bit BMP of the 240x240 RGB565 LCD.
  `function lcdToBmp(lcd: Uint16Array, w = 240, h = 240): Buffer`

- **emuCheck** (function) — Boot a .fwsc in the fm1-emu instruction emulator and measure it: LCD after boot, silence, a MIDI note held and released, optionally a panel key and a navigation (button press with mid / settled LCD captures).
  `async function emuCheck(o: EmuCheckOptions): Promise<EmuCheckResult>`

### packages/sdk/src/node/engine.ts

- **FileRef** (interface) — A file produced or read by a build: path as given in the plan, size in bytes and sha256 (hex).
  `interface FileRef`

- **StepRecord** (interface) — One executed (or cache-satisfied) step of a build, with its command, outputs and diagnostics.
  `interface StepRecord`

- **ImageResult** (interface) — What one image of the plan produced: objects, ELF summary, map, binary image and (for the loader) ota.bin. Null until that step succeeds.
  `interface ImageResult`

- **BuildManifest** (interface) — Complete record of a build run, returned by \`BuildEngine.run\` and written to \`\<outDir\>/build-manifest.json\`. \`ok\` is true only when no step failed, the run was not cancelled and a verified package was written.
  `interface BuildManifest`

- **EngineOptions** (interface) — Construction options of \`BuildEngine\`.
  `interface EngineOptions`

- **RunOptions** (interface) — Per-run options of \`BuildEngine.run\`: cancellation, step progress callback and cache bypass.
  `interface RunOptions`

- **BuildEngine** (class) — Executes a \`BuildPlan\` (generate, compile, link, image, package) with the content-addressed cache described above. \`run\` fails (via \`ToolchainManager.require\`) when the plan's toolchain does not verify; after that it compiles units in parallel, stops at the first failed step and reports it in the returned \`BuildManifest\`.
  `class BuildEngine`

### packages/sdk/src/node/exec.ts

- **ExecOptions** (interface) — Options of \`runProcess\`. \`timeoutMs\` and \`signal\` kill the child; no timeout is applied when omitted.
  `interface ExecOptions`

- **ExecResult** (interface) — Outcome of \`runProcess\`: exit code, captured output (UTF-8) and how the process ended.
  `interface ExecResult`

- **runProcess** (function) — Runs \`file\` with an explicit argument array (no shell, hidden window) and collects its output. Never rejects: spawn failures, cancellation and timeouts are reported in the \`ExecResult\`.
  `function runProcess(file: string, args: readonly string[], opts: ExecOptions): Promise<ExecResult>`

- **sha256Hex** (function) — sha256 of bytes or a string (UTF-8), lower-case hex.
  `function sha256Hex(data: Uint8Array | string): string`

- **sha256File** (function) — sha256 of a file, streamed, lower-case hex. Rejects with the read stream's error.
  `function sha256File(path: string): Promise<string>`

### packages/sdk/src/node/project-build.ts

- **DEV\_NATIVE\_DIR** (const) — packages/sdk/native when running from source.
  `const DEV_NATIVE_DIR`

- **DEV\_CANVAS\_NATIVE\_DIR** (const) — packages/canvas/native (the band renderer fm1box\_gfx.c) when running from source.
  `const DEV_CANVAS_NATIVE_DIR`

- **FELUCCA\_BSP\_DIGEST** (const) — sha256 over "path:sha256(content without CR)" of every file under chip/, boards/fm1/ and loader/ of felucca-bsp at FELUCCA\_BSP\_COMMIT. A tree with another digest is another revision and is refused.
  `const FELUCCA_BSP_DIGEST`

- **bspDigest** (function) — Digest identifying a felucca-bsp tree (see FELUCCA\_BSP\_DIGEST) and the number of files it covers.
  `function bspDigest(dir: string):`

- **PlatformLocation** (interface) — A located, digest-verified felucca-bsp tree and where it was found.
  `interface PlatformLocation`

- **locatePlatform** (function) — Find the pinned felucca-bsp tree: bundled resource, FM1BOX\_FELUCCA\_BSP, or the development checkouts.
  `function locatePlatform(o: { resourcesDir?: string; env?: NodeJS.ProcessEnv; extra?: string[] }): PlatformLocation`

- **BuildProjectOptions** (interface) — Inputs of buildProject(): project directory, toolchain manager, shared object cache, platform tree and native source directories, plus cancellation / step callbacks.
  `interface BuildProjectOptions extends RunOptions`

- **ProjectBuildResult** (interface) — Result of buildProject(): the manifest plus what was generated and scaffolded.
  `interface ProjectBuildResult`

- **scaffoldProject** (function) — Copy the template application into a project that has no sources. Never overwrites.
  `function scaffoldProject(projectDir: string, nativeDir: string = DEV_NATIVE_DIR): string[]`

- **buildProject** (function) — Build an fBox project: generate (tables; for a designed project the screens, flow and instrument emitters and the bindings) -\> compile -\> link -\> map -\> image -\> package -\> manifest, through the content-addressed cache. A template project (no screens, no graphs) gets src/app.c scaffolded on its first build.
  `async function buildProject(project: Project, o: BuildProjectOptions): Promise<ProjectBuildResult>`

### packages/sdk/src/node/project-cli.ts

- **designedDemoProject** (function) — The demonstration project: two screens with widgets, a slide transition on HOME, the FM Bell instrument.
  `function designedDemoProject(): Project`

- **referenceScreen** (function) — TypeScript reference image of a screen with every binding slot at 0 (what the firmware shows before live bindings).
  `function referenceScreen(project: Project, screenId: string): Uint16Array`

- **run** (function) — CLI entry (\`cli.ts project\`): build the designed demo project, prove the incremental cache and reproducibility, measure it and boot it in the emulator; writes system/tests/results/build-project.json. Exit code 0 only when every check passes.
  `async function run(_rest: string[], manager: ToolchainManager): Promise<number>`

### packages/sdk/src/node/reference-cli.ts

- **referenceContext** (function) — The \`ReferenceContext\` of this repository: sources from \`vendor/upstream\`, builds under \`system/.cache/build\`, the twin's emulator wasm, screenshots in \`system/tests/results/screenshots\`, and the Dinghy 0.6.1 release to compare with.
  `function referenceContext(manager: ToolchainManager): ReferenceContext`

- **run** (function) — Entry point for \`cli.ts reference \<name\|all\>\` (and \`template\`, delegated to template-cli). Builds the named references, merges their records into build-reference.json with repository-relative paths, and returns the process exit code: 0 when every build succeeded, 1 otherwise.
  `async function run(cmd: string, rest: string[], manager: ToolchainManager): Promise<number>`

### packages/sdk/src/node/reference.ts

- **ReferenceName** (type) — The upstream reference firmwares: zvenson/dinghy, the felucca-bsp hardware test and m-vave/fm1\_open.
  `type ReferenceName`

- **ReferenceContext** (interface) — Where reference builds read sources from and write to, plus the emulator assets used to boot the result.
  `interface ReferenceContext`

- **ReferenceRecord** (interface) — Evidence of one reference build: commands run, outputs, and the reproducibility, no-change rebuild, upstream-release comparison and emulator checks. Checks that did not run are null.
  `interface ReferenceRecord`

- **gitHead** (function) — Commit hash of HEAD in the git checkout \`dir\`. Throws \`Error\` when \`git rev-parse\` fails.
  `async function gitHead(dir: string): Promise<string>`

- **copySource** (function) — Copy a source tree without its .git directory and without build outputs.
  `function copySource(from: string, to: string): void`

- **buildReference** (function) — Builds one reference firmware from a fresh copy of its vendored source: a clean build, a second clean build (reproducibility), a no-change rebuild (incremental cache), an optional comparison with the upstream release and an emulator boot. If the exact hwtest link line fails, it retries with \`--gc-sections -e \_start\` and keeps the failed attempt in \`upstreamExactAttempt\`.
  `async function buildReference(name: ReferenceName, ctx: ReferenceContext, variant = 0): Promise<ReferenceRecord>`

- **directorySize** (function) — Total size in bytes of all regular files under \`dir\`, recursively.
  `function directorySize(dir: string): number`

### packages/sdk/src/node/template-cli.ts

- **run** (function) — Entry point for \`cli.ts template\`: runs the evidence sequence described above on a fresh template project and writes build-template.json. Returns 0 when the final build succeeds and the emulator did not halt, else 1.
  `async function run(_rest: string[], manager: ToolchainManager): Promise<number>`

### packages/sdk/src/node/toolchain.ts

- **FetchLike** (type) — The subset of \`fetch\` the manager uses; injected so downloads go through the host's network gateway.
  `type FetchLike`

- **ToolchainManagerOptions** (interface) — Construction options of \`ToolchainManager\`. \`platform\` / \`arch\` default to the running process.
  `interface ToolchainManagerOptions`

- **ProvisionOptions** (interface) — Options of \`ToolchainManager.provision\`; \`onProgress\` receives a fraction in \[0, 1\] and a message.
  `interface ProvisionOptions`

- **ProvisionResult** (interface) — Result of \`provision\` / \`harvestPackResources\`: install root, verified status, logged steps and download facts.
  `interface ProvisionResult`

- **DownloadOptions** (interface) — Options of \`downloadResumable\`. \`sha256\` null skips the hash check.
  `interface DownloadOptions`

- **downloadResumable** (function) — Download to \`dest\` via \`dest.part\`, resuming a partial file with an HTTP Range request. The finished file is hashed in full; a mismatch deletes it and fails with code "hash\_mismatch".
  `async function downloadResumable(o: DownloadOptions): Promise<{ bytes: number; sha256: string; resumedFrom: number }>`

- **ExtractResult** (interface) — Files unpacked by an extractor: relative path (forward slashes) -\> sha256, plus the total size in bytes.
  `interface ExtractResult`

- **extractZip** (function) — Unpack a zip into \`destRoot\`. Every entry name goes through \`safeArchivePath\`; nothing can be written outside the root.
  `async function extractZip(zipPath: string, destRoot: string, opts: { stripPrefix?: string; signal?: AbortSignal; onProgress?: (bytes: number) => void } = {}): Promise<ExtractResult>`

- **extractTarXz** (function) — Unpack a .tar.xz with the system \`tar\` after checking every listed name with \`safeArchivePath\`.
  `async function extractTarXz(tarPath: string, destRoot: string, opts: { stripPrefix?: string; signal?: AbortSignal } = {}): Promise<ExtractResult>`

- **ToolchainManager** (class) — Locates, verifies and provisions the toolchains of \`TOOLCHAINS\` on this host. Lookup order is the setPath setting, then the toolchain's env var, then the managed roots. Failures are raised with \`fail\` from \`@fm1box/tools\` (codes such as \`unknown\_toolchain\`, \`toolchain\_missing\`, \`toolchain\_hash\_mismatch\`).
  `class ToolchainManager`

- **insideAny** (function) — True when \`p\` lies inside one of the manager's roots (used by build.clean to refuse deleting elsewhere).
  `function insideAny(roots: string[], p: string): boolean`

### packages/sdk/src/node.ts

- **SdkOptions** (interface) — Options of registerSdkTools(): extra toolchain roots, native source directories, the git executable and the environment.
  `interface SdkOptions`

- **SdkService** (interface) — What registerSdkTools() returns to the main process: the toolchain manager and the last build of the open project.
  `interface SdkService`

- **registerSdkTools** (function) — Register the SDK tools: toolchain.status\|provision\|setPath, build.run\|status\|diagnostics\|clean\|manifest\|artifacts\|map, package.inspect\|diff, flash.layout, source.tree\|read\|search\|write (path-scoped to the project) and git.status\|commit\|log\|diff. build.run hands measured sizes to budget.recordBuild when the budget service is registered.
  `function registerSdkTools(registry: ToolRegistry, host: HostServices, opts: SdkOptions = {}): SdkService`

### packages/sdk/src/plan.ts

- **CompileUnit** (interface) — One compiler invocation of a plan: source, object and the exact flags.
  `interface CompileUnit`

- **LinkPlan** (interface) — The link step of an image: full linker arguments, cache inputs and the ELF / map it produces.
  `interface LinkPlan`

- **ImageKind** (type) — How the binary image is cut from the linked ELF; \`maxBytes\` is the size limit the image must fit.
  `type ImageKind`

- **ImagePlan** (interface) — Everything needed to produce one image (the app or the update loader): compile units, link and image cut.
  `interface ImagePlan`

- **PackagePlan** (interface) — How the images are packaged into a \`.fwsc\`: flash layout, identity marker, output path, loader and resources.
  `interface PackagePlan`

- **BuildPlan** (interface) — A complete firmware build: generated files, every image, packaging, and provenance (\`meta\`: licence, upstream source, file:line evidence and declared deviations from the upstream build).
  `interface BuildPlan`

- **COMMUNITY\_CFLAGS** (const) — CFLAGS of the Felucca family (dinghy tools/build.py:46; felucca-bsp examples/hwtest/build.sh:19; fm1-base tools/build.py:445).
  `const COMMUNITY_CFLAGS`

- **DinghyOptions** (interface) — Inputs of \`dinghyPlan\`: the Dinghy checkout, its commit, optional release version and AC79 resource paths.
  `interface DinghyOptions`

- **dinghyPlan** (function) — Build plan for zvenson/dinghy, replicating tools/build.py: update loader + XIP app, packaged in the community FM-1 layout. Throws \`Error\` when \`release\` is not X.Y, X.Y.Z or X.Y-suffix (one digit each).
  `function dinghyPlan(o: DinghyOptions): BuildPlan`

- **BspOptions** (interface) — Inputs of \`hwtestPlan\`: the felucca-bsp checkout, its commit and AC79 resource paths.
  `interface BspOptions`

- **bspLoaderImage** (function) — The update loader of felucca-bsp, built the way fm1-base builds it (tools/build.py:928-945). Paths relative to the bsp root.
  `function bspLoaderImage(bsp: string, out: string, extraFlags: string[] = []): ImagePlan`

- **hwtestPlan** (function) — Build plan for the felucca-bsp hardware test (examples/hwtest/build.sh), with the loader built per fm1-base, packaged in the community FM-1 layout as identity FM-1\_1200.
  `function hwtestPlan(o: BspOptions): BuildPlan`

- **OfficialOptions** (interface) — Inputs of \`officialPlan\`, gathered from an m-vave/fm1\_open checkout.
  `interface OfficialOptions`

- **OFFICIAL\_FLAGS** (const) — Flags of Build.ps1:358-362.
  `const OFFICIAL_FLAGS`

- **officialPlan** (function) — Build plan for the official FM1 Open firmware, replicating m-vave/fm1\_open sdk/Build.ps1: per-file flags, generated build identity and linker script, LTO link, section-concatenated image and the official layout with the SDK's prebuilt ota.bin.
  `function officialPlan(o: OfficialOptions): BuildPlan`

### packages/sdk/src/project.ts

- **FELUCCA\_BSP\_COMMIT** (const) — felucca-bsp revision the adapter is written against (the commit proven in the reference build).
  `const FELUCCA_BSP_COMMIT`

- **ProjectBuildSettings** (interface) — Build settings of a project (from \`project.settings\` keys \`sdk.\*\`): package identity, USB product name, template colours.
  `interface ProjectBuildSettings`

- **ProjectBuildError** (class) — A project cannot be turned into firmware sources or a plan; \`code\` is stable, \`hint\` says how to fix it. The node layer turns it into a tool failure.
  `class ProjectBuildError extends Error`

- **projectBuildSettings** (function) — Build settings live in \`project.settings\` under \`sdk.\*\`; absent values get defaults.
  `function projectBuildSettings(project: Project): ProjectBuildSettings`

- **GeneratedFile** (interface) — A file written before compiling: \`path\` relative to the project directory (always under build/gen/), \`content\` its exact text.
  `interface GeneratedFile`

- **generateProjectSources** (function) — Sources generated from the project document. Deterministic: the same project and hardware profile give byte-identical files (they are inputs of a reproducible build).
  `function generateProjectSources(project: Project, profile: HardwareProfile): GeneratedFile[]`

- **FirmwareKind** (type) — How a project becomes firmware: \`designed\` (screens / instrument from the editors) or \`template\` (src/app.c).
  `type FirmwareKind`

- **FirmwareParts** (interface) — What a designed firmware contains, for manifests, the deployment explorer and the budget.
  `interface FirmwareParts`

- **FirmwareUnit** (interface) — A generated or runtime C file the plan compiles, with what it is.
  `interface FirmwareUnit`

- **FirmwareSources** (interface) — Everything generateFirmwareSources() produced.
  `interface FirmwareSources`

- **DSP\_CFLAGS** (const) — Flags for the generated DSP units (float32 kernels). Hardware single-precision float, no FMA contraction, wrapping integer overflow and strict float semantics, as the official FM1 Open build compiles its engine (m-vave/fm1\_open sdk/Build.ps1:358 \`-mcpu=r3 -mfprev1\`, :380 \`-fwrapv -fno-fast-math -ffp-contract=off\`); \`-ffp-contract=off\` is also what @fm1box/instruments requires for host/target equivalence.
  `const DSP_CFLAGS`

- **firmwareKind** (function) — Firmware kind of a project: any screen or DSP graph makes it \`designed\`.
  `function firmwareKind(project: Project): FirmwareKind`

- **cssToRgb565** (function) — '\#rrggbb' / '\#rgb' -\> RGB565 (other forms: black).
  `function cssToRgb565(css: string | undefined): number`

- **firmwareGraph** (function) — The graph a firmware plays: settings \`sdk.instrument\`, else the first graph instrument, else the first graph.
  `function firmwareGraph(project: Project):`

- **generateFirmwareSources** (function) — Sources of a project's firmware: the base files (generateProjectSources) plus, for a designed project, the emitters' output (@fm1box/canvas emitScreenC, @fm1box/motion emitFlowC, @fm1box/instruments emitProjectGraphC) and the SDK's bindings (flow state -\> screen, panel controls -\> flow control numbers). Deterministic. Throws ProjectBuildError with the emitter's findings when a part cannot be generated.
  `function generateFirmwareSources(project: Project, profile: HardwareProfile): FirmwareSources`

- **ProjectPlanOptions** (interface) — Inputs of projectPlan(): where the project, platform tree and native sources are, which user sources exist, and the packaging resources.
  `interface ProjectPlanOptions`

- **objectNameFor** (function) — Object file of a user source: \`src/dsp/osc.c\` -\> \`build/obj/dsp\_osc.c.o\` (unsafe characters replaced; unique per source path).
  `function objectNameFor(source: string): string`

- **projectPlan** (function) — The complete build plan of an fBox project on the felucca-bsp platform: platform units, generated units, the application (fBox glue for a designed project, src/ for a template project), loader, link, package.
  `function projectPlan(o: ProjectPlanOptions): BuildPlan`

- **PROJECT\_SCAFFOLD** (const) — What a new template project's src/ starts with: destination (relative to the project) \<- file in packages/sdk/native. Designed projects get no scaffold: fm1box\_main.c is their application.
  `const PROJECT_SCAFFOLD: ReadonlyArray<{ to: string; from: string }>`

### packages/sdk/src/toolchains.ts

- **HostKey** (type) — A host platform as \`${process.platform}-${process.arch}\`, limited to the hosts toolchains are published for.
  `type HostKey`

- **ALL\_HOSTS** (const) — Every \`HostKey\`.
  `const ALL_HOSTS: readonly HostKey[]`

- **hostKey** (function) — The \`HostKey\` for a platform/arch pair (e.g. \`process.platform\`, \`process.arch\`), or null when it is not a known host.
  `function hostKey(platform: string, arch: string): HostKey | null`

- **ArchiveKind** (type) — Container format of a toolchain download; \`inno-setup\` installers are unpacked without being run.
  `type ArchiveKind`

- **ToolchainArchive** (interface) — One downloadable archive of a toolchain for one host.
  `interface ToolchainArchive`

- **ToolchainRole** (type) — What a toolchain is for: compiling firmware for pi32v2, compiling for the host, or vendor files used when packing images.
  `type ToolchainRole`

- **ToolchainFlavor** (type) — How a build drives the tools of this toolchain (see \`toolInvocation\`).
  `type ToolchainFlavor`

- **ToolchainDef** (interface) — Manifest entry of one toolchain: origin, supported hosts, licence, download archives, the sha256 file contract that identifies a valid installation, logical tool paths and provisioning/consent text.
  `interface ToolchainDef`

- **JIELI\_253\_CONTRACT** (const) — The 22-file contract of \`m-vave/fm1\_open\` \`sdk/manifest.json\` -\> \`external\_toolchain.files\` (commit 4c7496da).
  `const JIELI_253_CONTRACT: Record<string, string>`

- **AC79\_PACK\_CONTRACT** (const) — The three JieLi AC79 SDK files every Felucca-family package carries (dinghy \`tools/build.py:51-55\`, fm1-base \`tools/build.py\` SDK\_SHA256).
  `const AC79_PACK_CONTRACT: Record<string, string>`

- **TOOLCHAINS** (const) — Every toolchain fBox knows: JieLi Windows 2.5.3 (target), Zig (host C compiler), pi32v2-llvm (experimental open target compiler) and the AC79 SDK packaging files. Evidence for each pin is inline.
  `const TOOLCHAINS: readonly ToolchainDef[]`

- **getToolchainDef** (function) — The \`TOOLCHAINS\` entry with this id, or \`undefined\`.
  `function getToolchainDef(id: string): ToolchainDef | undefined`

- **ToolchainState** (type) — Outcome of locating and verifying a toolchain on this host.
  `type ToolchainState`

- **ToolchainOrigin** (type) — Where the resolved installation came from: a configured path, the toolchain's env var, or the managed cache.
  `type ToolchainOrigin`

- **ToolchainFileCheck** (interface) — One contracted file that is absent (\`actual\` null) or whose sha256 differs from \`expected\`.
  `interface ToolchainFileCheck`

- **ToolchainStatus** (interface) — Result of checking one toolchain on this host, with counts, mismatches and the next step for the user.
  `interface ToolchainStatus`

- **checkContract** (function) — Compare measured hashes with a contract. \`actual\` maps contract path -\> sha256, or null when the file is absent.
  `function checkContract(contract: Record<string, string>, actual: Record<string, string | null | undefined>): ToolchainFileCheck[]`

- **contractIdentityText** (function) — Stable text whose hash identifies a verified installation.
  `function contractIdentityText(id: string, files: Record<string, string>): string`

- **remediationFor** (function) — User-facing next step for a toolchain in \`state\` on \`host\`: provision it, point the env var or \`toolchain.setPath\` at an installation, or (for an unsupported host) the alternatives. Null when \`found\`.
  `function remediationFor(def: ToolchainDef, state: ToolchainState, host: string, mismatches: ToolchainFileCheck[] = []): string | null`

- **UnsafeArchivePathError** (class) — Thrown by \`safeArchivePath\` for an entry name that could escape the extraction root; \`entry\` is the offending name.
  `class UnsafeArchivePathError extends Error`

- **safeArchivePath** (function) — Validate an archive entry name and return it as a clean, forward-slash, relative path that cannot leave the extraction root. Throws UnsafeArchivePathError for absolute paths, drive letters, UNC paths, \`..\` segments, NUL bytes, Windows device names, trailing dots/spaces and alternate data streams. \`stripPrefix\` removes a leading directory; entries outside it return null (skipped, not an error).
  `function safeArchivePath(entry: string, stripPrefix?: string): string | null`

- **isInsideRoot** (function) — True when \`candidate\` (already normalised, forward or back slashes) is \`root\` or lies inside it.
  `function isInsideRoot(root: string, candidate: string, caseInsensitive = false): boolean`

- **LogicalTool** (type) — Tool names a build asks for; \`ToolchainDef.tools\` maps them to paths.
  `type LogicalTool`

- **toolInvocation** (function) — Translate a logical compiler/linker call written for JieLi's toolchain into what a flavor needs. Mirrors charlesvestal/fm1-base tools/build.py \`open\_tool\` (lines 594-620) for the open toolchain. Returns the tool's path relative to the toolchain root and the final argument array.
  `function toolInvocation(def: ToolchainDef, tool: LogicalTool, args: readonly string[]):`

### packages/sdk/src/ui.tsx

- **formatBytes** (function) — Bytes as "123 B" / "4.5 KiB" / "1.00 MiB"; "unknown" for null.
  `function formatBytes(n: number | null | undefined): string`

- **hexAddr** (const) — Flash address as upper-case hex padded to 5 digits (\`0x04120\`).
  `const hexAddr`

- **FlashRegionView** (interface) — A flash region as the flash.layout tool returns it (what the flash map draws).
  `interface FlashRegionView`

- **FlashSegment** (interface) — A region placed on the to-scale flash bar: left offset and width in percent of the flash size.
  `interface FlashSegment`

- **flashBarSegments** (function) — Bar segments to scale over the physical flash. Returns \[\] when the physical size is not established.
  `function flashBarSegments(regions: readonly FlashRegionView[], flashBytes: number | null): FlashSegment[]`

- **ActionState** (interface) — Whether a Deployment action can run now, and why not.
  `interface ActionState`

- **actionAvailability** (function) — Which explorer actions can run, given the registered tool names and the build state.
  `function actionAvailability(tools: ReadonlySet<string>, s: { projectOpen: boolean; hasPackage: boolean; building: boolean }): Record<'build' | 'inspect' | 'emulate' | 'validate' | 'backup' | 'deploy' | 'restore', ActionState>`

- **DiagnosticView** (interface) — A build diagnostic as build.diagnostics returns it.
  `interface DiagnosticView`

- **diagnosticRef** (function) — \`src/app.c:12:5\` — the selection reference the editor opens.
  `function diagnosticRef(d: Pick<DiagnosticView, 'file' | 'line' | 'col'>): string | null`

- **FlashBar** (function) — To-scale bar of the whole flash: one segment per region, protected and unknown regions marked, address range in the tooltip.
  `function FlashBar({ regions, flashBytes }: { regions: readonly FlashRegionView[]; flashBytes: number | null })`

- **DeploymentExplorer** (function) — Right-sidebar panel \`sdk.deployment\`: Source layout, Build artifacts and Flash map views with the Build / Inspect / Emulate / Validate / Backup / Deploy / Restore actions (disabled with the reason when the tool behind them is not available).
  `function DeploymentExplorer()`

- **DiagnosticList** (function) — List of build diagnostics as file:line:col, severity, message and hint; picking one reports its location.
  `function DiagnosticList({ items, onPick }: { items: readonly DiagnosticView[]; onPick?: (ref: string, d: DiagnosticView) => void })`

- **BuildLogPanel** (function) — Bottom panel \`sdk.buildLog\`: status of the running / last build and its diagnostics.
  `function BuildLogPanel()`

- **registerSdkUi** (function) — Register the SDK panels (Deployment explorer on the right, Build Log at the bottom) in every workspace.
  `function registerSdkUi(): void`

- **sdkCss** (const) — Styles of the SDK panels (scoped by \`fm-sdk-\` class names); injected once by the app shell.
  `const sdkCss`

## @fm1box/tools

### packages/tools/src/host.ts

- **NetPurpose** (type) — Declared reason for an outgoing request; recorded in the network audit log (it does not change what is allowed).
  `type NetPurpose`

- **HostServices** (interface) — Host capabilities injected into every package's tool registration. Errors are thrown as tool failures with the codes noted per member.
  `interface HostServices`

### packages/tools/src/mcp.ts

- **MCP\_PROTOCOL\_VERSION** (const) — MCP protocol revision this side speaks by default (offered by the client, answered by the server for unknown requests).
  `const MCP_PROTOCOL_VERSION`

- **SUPPORTED\_PROTOCOL\_VERSIONS** (const) — Protocol revisions accepted from the peer; the client rejects an \`initialize\` answer outside this list (\`incompatible\`).
  `const SUPPORTED_PROTOCOL_VERSIONS`

- **JsonRpcRequest** (interface) — A JSON-RPC 2.0 request; without \`id\` it is a notification and gets no response.
  `interface JsonRpcRequest`

- **JsonRpcResponse** (interface) — A JSON-RPC 2.0 response: \`result\` or \`error\` (standard codes: -32600 invalid request, -32601 unknown method, -32602 invalid params, -32603 internal, -32002 not initialized).
  `interface JsonRpcResponse`

- **toMcpName** (function) — MCP tool names allow \[A-Za-z0-9\_-\]; registry names are dotted. \`screen.addWidget\` ⇄ \`screen\_\_addWidget\`.
  `function toMcpName(name: string): string`

- **fromMcpName** (function) — Inverse of {@link toMcpName}: \`screen\_\_addWidget\` → \`screen.addWidget\`.
  `function fromMcpName(name: string): string`

- **McpServerOptions** (interface) — Server identity, optional \`instructions\` text and an extra exposure filter.
  `interface McpServerOptions`

- **McpServer** (class) — Serves the tool registry over MCP (\`initialize\`, \`ping\`, \`tools/list\`, \`tools/call\`, \`notifications/cancelled\`). Tools needing \`flash\` or \`secrets\` and the \`renderer\` family are never listed or callable; every call runs with source \`extension\`, so policy grants and operator approvals apply. Tool failures come back as \`isError: true\` results.
  `class McpServer`

- **McpTransport** (interface) — A bidirectional message channel to an MCP server (stdio child process, loopback HTTP…); messages are already JSON-decoded objects.
  `interface McpTransport`

- **McpClient** (class) — Minimal MCP client: request/response correlation by numeric id, per-request timeout (default 30 000 ms) and cancellation (both send \`notifications/cancelled\`). Rejected promises carry \`code\`: \`timeout\`, \`cancelled\`, \`closed\`, \`mcp\_error\` (with \`rpcCode\`) or \`incompatible\`. Responses are schema-checked; invalid tool entries are skipped.
  `class McpClient`

- **ExtensionManifest** (const) — Operator-installed MCP extension descriptor: how to start it, which env vars to pass through, the permissions its tools get (never \`flash\` or \`secrets\`), a per-call timeout (1–600 s) and whether it is enabled (off by default).
  `const ExtensionManifest`

- **registerMcpTools** (function) — Register an extension's tools in the registry under origin \`mcp:\<id\>\` (replacing that origin's previous tools). Names are camel-cased: extension \`wave-tools\` + tool \`wave\_generate\` → \`waveTools.waveGenerate\`; tools whose name does not start with a letter, or that collide with an existing tool, are skipped. Every tool carries the operator-declared \`permissions\` (so policy, approvals and strict offline apply). Their output is untrusted data: it is returned as text/structured data and never interpreted.
  `async function registerMcpTools(registry: ToolRegistry, client: McpClient, manifest: Pick<ExtensionManifest, 'id' | 'version' | 'permissions' | 'timeoutMs'>): Promise<string[]>`

### packages/tools/src/policy.ts

- **PolicySettings** (interface) — Operator-controlled inputs of {@link DefaultPolicy}; read fresh on every call, so a settings change applies to the next call.
  `interface PolicySettings`

- **DEFAULT\_POLICY\_SETTINGS** (const) — Online, LAN off; the agent may read/write the project, read files, run managed processes and read devices without asking; extensions may only read the project.
  `const DEFAULT_POLICY_SETTINGS: PolicySettings`

- **DefaultPolicy** (class) — The product policy, in order: strict offline denies \`network\`; \`lan\` needs LAN enabled and offline off; extensions are denied \`flash\` / \`secrets\` and asked for anything not granted; \`flash\` always asks (every caller, every time); user / system calls are otherwise allowed; the agent is denied \`secrets\` and asked for any permission not in \`agentGrants\`.
  `class DefaultPolicy implements Policy`

### packages/tools/src/registry.ts

- **Permission** (type) — Capability a tool declares it needs. The policy decides per caller source whether each is allowed, needs operator approval or is denied (\`flash\` always asks; \`secrets\` is never available to the agent).
  `type Permission`

- **ToolSource** (type) — Who is calling: the operator via the UI (\`user\`), the assistant (\`agent\`), an MCP extension, or the app itself (\`system\`). Policy and change attribution depend on it.
  `type ToolSource`

- **ToolError** (interface) — Machine-readable failure of a tool call; \`code\` is stable (registry codes: \`unknown\_tool\`, \`invalid\_input\`, \`denied\`, \`not\_approved\`, \`timeout\`, \`cancelled\`, \`tool\_error\`; handlers add their own via \`fail\`).
  `interface ToolError`

- **ToolResult** (type) — Outcome of every tool call: \`{ ok: true, data }\` or \`{ ok: false, error }\`. \`ToolRegistry.invoke\` never throws.
  `type ToolResult<T = unknown>`

- **ToolFailure** (class) — Exception carrying a {@link ToolError}; thrown by \`fail()\` inside handlers and turned into \`{ ok: false, error }\` by the registry.
  `class ToolFailure extends Error`

- **fail** (function) — Throw from a handler to return an actionable error.
  `function fail(code: string, message: string, extra: Omit<ToolError, 'code' | 'message'> = {}): never`

- **ApprovalRequest** (interface) — What the operator is asked to approve: tool, caller, the effective permissions (static + input-dependent), a one-line summary and the validated input.
  `interface ApprovalRequest`

- **ToolContext** (interface) — Per-call context handed to a handler: caller source, an abort signal (fires on caller cancellation or timeout â€” handlers must honour it), call id, task id, and log / progress (fraction 0..1) sinks.
  `interface ToolContext`

- **ToolDef** (interface) — A tool definition: name, family, version, description (â‰¥ 20 chars for the reference), zod input schema, permissions, timeout (ms, default 60 000) and handler.
  `interface ToolDef<I = any, O = any>`

- **ToolManifest** (interface) — Serializable description of a registered tool (input schema as JSON Schema) for tool lists, model tool calling and MCP.
  `interface ToolManifest`

- **PolicyDecision** (interface) — Policy verdict: run (\`allow\`), refuse (\`deny\` â†’ error \`denied\`), or ask the operator (\`ask\` â†’ \`not\_approved\` unless approved).
  `interface PolicyDecision`

- **Policy** (interface) — Decides whether a call may run; must depend only on the tool's declared permissions, the caller and operator settings â€” never on model output.
  `interface Policy`

- **ToolCallRecord** (interface) — Audit record emitted through \`RegistryOptions.onCall\` for every invocation, including rejected ones (duration in ms, ISO start time).
  `interface ToolCallRecord`

- **InvokeOptions** (interface) — Per-call options of \`ToolRegistry.invoke\`: caller source, an outer abort signal, task correlation and progress / log callbacks.
  `interface InvokeOptions`

- **RegistryOptions** (interface) — Registry configuration: policy (none = allow everything), the operator-approval prompt, the audit hook and the default timeout (ms).
  `interface RegistryOptions`

- **ToolRegistry** (class) — Holds every tool and runs calls through validation â†’ input-dependent permissions â†’ policy â†’ operator approval â†’ handler with timeout and cancellation â†’ audit record. Names must be \`family.verb\` and unique; extension tools are registered under their own \`origin\` so they can be removed together.
  `class ToolRegistry`

- **toJsonSchema** (function) — JSON Schema for a tool input (used for native tool calling, structured output and MCP).
  `function toJsonSchema(schema: z.ZodType): unknown`

- **defineTool** (function) — Helper for defining a tool with full type inference.
  `function defineTool<S extends z.ZodType, O>(def: Omit<ToolDef<z.infer<S>, O>, 'input'> & { input: S }): ToolDef<z.infer<S>, O>`

## @fm1box/twin

### packages/twin/src/FirmwareCache.tsx

- **CacheView** (interface) — _undocumented_
  `interface CacheView`

- **FirmwareCacheDialog** (function) — Browse offline versions, configure local discovery and explicitly connect the shared version library. Source snapshots can become temporary projects; binaries remain Twin/flash packages.
  `function FirmwareCacheDialog({props,createSourceProject}:{props?:{onPick?:(path:string)=>void;onRefresh?:()=>void};createSourceProject?:(name:string,templateId:string)=>Promise<boolean>})`

### packages/twin/src/assets.ts

- **TWIN\_WORKLET\_URL** (const) — _undocumented_
  `const TWIN_WORKLET_URL: string`

- **TWIN\_WASM\_URL** (const) — _undocumented_
  `const TWIN_WASM_URL: string`

- **PLAYBACK\_WORKLET\_URL** (const) — _undocumented_
  `const PLAYBACK_WORKLET_URL: string`

- **PLAYBACK\_WORKER\_URL** (const) — _undocumented_
  `const PLAYBACK_WORKER_URL: string`

### packages/twin/src/audio.ts

- **WavData** (interface) — Audio utilities shared by the worklet, the headless worker and the UI: WAV codec, level/clipping analysis, a radix-2 FFT for spectrum peaks, and an allocation-free running meter. Pure: no DOM, no node:.
  `interface WavData`

- **encodeWav** (function) — Encode float channels as a RIFF/WAVE file: 16-bit PCM (default, TPDF-free plain rounding) or 32-bit float.
  `function encodeWav(channels: readonly Float32Array[], sampleRate: number, format: 'pcm16' | 'float32' = 'pcm16'): Uint8Array`

- **decodeWav** (function) — Decode PCM16 / PCM24 / float32 WAV files (what encodeWav writes, plus common variants).
  `function decodeWav(bytes: Uint8Array): WavData`

- **CLIP\_THRESHOLD** (const) — A sample at or beyond this magnitude counts as clipped (full scale of the 16-bit DAC path, with float slack).
  `const CLIP_THRESHOLD`

- **AudioAnalysis** (interface) — _undocumented_
  `interface AudioAnalysis`

- **toDb** (function) — _undocumented_
  `function toDb(v: number): number | null`

- **fft** (function) — In-place iterative radix-2 FFT (re/im length must be a power of two).
  `function fft(re: Float32Array | Float64Array, im: Float32Array | Float64Array): void`

- **magnitudeSpectrumDb** (function) — Hann-windowed magnitude spectrum (bins 0..n/2) of \`samples\` starting at \`offset\`, written into \`out\` (dB re 1.0).
  `function magnitudeSpectrumDb(samples: ArrayLike<number>, offset: number, size: number, out: Float32Array, scratchRe?: Float32Array, scratchIm?: Float32Array): Float32Array`

- **spectrumPeak** (function) — Strongest spectral peak of a mono signal, averaged over Hann-windowed frames, with parabolic interpolation.
  `function spectrumPeak(mono: Float32Array, sampleRate: number, fftSize = 8192):`

- **analyzeAudio** (function) — _undocumented_
  `function analyzeAudio(l: Float32Array, r: Float32Array | null, sampleRate: number): AudioAnalysis`

- **LevelMeter** (class) — Running level meter for the audio thread: peak with hold/decay, RMS over a sliding exponential window, and a clipped-sample counter. \`push\` allocates nothing.
  `class LevelMeter`

- **AudioCapture** (class) — Growable capture of stereo float audio (used off the audio thread: worker, main thread).
  `class AudioCapture`

- **AudioComparison** (interface) — _undocumented_
  `interface AudioComparison`

- **compareAudio** (function) — Compare two mono signals in the time domain. With \`maxLagFrames\` \> 0 the best alignment within that range is found by cross-correlation first (decimated search, then refined), and with \`matchGain\` the least-squares gain is applied — both are needed to compare a device capture with an emulator render.
  `function compareAudio(a: Float32Array, b: Float32Array, opts: { maxLagFrames?: number; matchGain?: boolean } = {}): AudioComparison`

- **compareStereo** (function) — Stereo convenience: compares the mono mixes.
  `function compareStereo(aL: Float32Array, aR: Float32Array | null, bL: Float32Array, bR: Float32Array | null, opts: { maxLagFrames?: number; matchGain?: boolean } = {}): AudioComparison`

- **averageSpectrumDb** (function) — Long-term average magnitude spectrum in dB (Hann, 50% overlap): \`size / 2\` bins.
  `function averageSpectrumDb(mono: Float32Array, size = 4096): Float32Array`

- **SpectrumComparison** (interface) — _undocumented_
  `interface SpectrumComparison`

- **compareSpectra** (function) — Phase-independent comparison: long-term spectra reduced to third-octave bands. Bands in which both signals are below \`floorDb\` are ignored. Use this when captures are not sample-aligned (analog path, resampling, different DAC filters).
  `function compareSpectra(a: Float32Array, b: Float32Array, sampleRate: number, opts: { size?: number; floorDb?: number } = {}): SpectrumComparison`

### packages/twin/src/bigscreen-codec.ts

- **BigScreenFrame** (class) — Independent bounded implementation of FM-1 Big Screen v1/v2 wire formats. Protocols: pfkellogg/fm1-mirror and konsumer/foma/bigscreen (MIT protocol implementation). Only display messages are decoded; no updater or remote code is executed.
  `class BigScreenFrame`

### packages/twin/src/bigscreen.ts

- **useBigScreen** (const) — _undocumented_
  `const useBigScreen`

- **bigScreenFrame** (let) — _undocumented_
  `let bigScreenFrame`

- **stopBigScreen** (function) — Release only PiP's keys and turn off watching; firmware stops streaming when its heartbeat expires.
  `function stopBigScreen()`

- **bigScreenKey** (function) — Forward supported MIDI key messages, without SysEx or an implied firmware installation.
  `function bigScreenKey(note:number,down:boolean)`

- **startBigScreen** (function) — Open an unambiguous FM-1 pair, probe v2, fall back to v1, and retain exact live display pixels.
  `async function startBigScreen(options:{inputId?:string;outputId?:string}={})`

- **registerBigScreen** (function) — Expose display-only transport to UI/MCP and suspend it around native or portal firmware updates.
  `function registerBigScreen()`

### packages/twin/src/checkpoint-data.ts

- **CheckpointData** (type) — Internal restart data: copy scalar/array fields, never callbacks or object references.
  `type CheckpointData`

- **captureData** (function) — Copy owned scalar and typed-array fields except explicitly excluded references. Allocates only at restart.
  `function captureData(value: object, omit: string[] = []): CheckpointData`

- **restoreData** (function) — Restore only existing data fields with matching scalar/array types; reject incompatible restart schemas.
  `function restoreData(target: object, data: CheckpointData): void`

### packages/twin/src/controls.ts

- **ControlKind** (type) — Control mapping between fBox hardware-profile control ids (\`button.HOME\`, \`key.07\`, \`encoder.2\`, \`pot.MASTER\`) and the ids the vendored fm1-emu core understands.
  `type ControlKind`

- **ControlBinding** (interface) — _undocumented_
  `interface ControlBinding`

- **CORE\_BUTTON\_IDS** (const) — panel.rs \`buttons()\`: silk label -\> matrix key id.
  `const CORE_BUTTON_IDS: Readonly<Record<string, number>> = { 'OCT-': 0, 'OCT+': 1, FX: 2, SCL: 3, ENV: 4, LFO: 5, EDIT: 6, GLO: 7, HOME: 8, SAVE: 9, ARP: 10, SEQ: 11, PLAY: 12, REC: 13, }; /** panel.rs 'ENCS': silk label -> matrix encoder. *`

- **CORE\_ENCODER\_IDS** (const) — panel.rs \`ENCS\`: silk label -\> matrix encoder.
  `const CORE_ENCODER_IDS: Readonly<Record<string, number>> = { SELECT: 0, ALGORITHM: 1, KNOB1: 2, KNOB2: 3, KNOB3: 4, KNOB4: 5, PRESETS: 6, }; export const CORE_FIRST_KEY = 14; export const CORE_KEY_COUNT = 27; export const CORE_POT_CHANNEL =`

- **CORE\_FIRST\_KEY** (const) — _undocumented_
  `const CORE_FIRST_KEY`

- **CORE\_KEY\_COUNT** (const) — _undocumented_
  `const CORE_KEY_COUNT`

- **CORE\_POT\_CHANNEL** (const) — _undocumented_
  `const CORE_POT_CHANNEL`

- **CORE\_POT\_MAX** (const) — _undocumented_
  `const CORE_POT_MAX`

- **CORE\_LED\_COUNT** (const) — _undocumented_
  `const CORE_LED_COUNT`

- **ProfileControlLike** (interface) — _undocumented_
  `interface ProfileControlLike`

- **buildControlMap** (function) — Map hardware-profile controls onto core ids. Throws for a button/key/encoder/pot the core has no id for (an unmapped control must be an error, not a silently dead button). Other control types are skipped.
  `function buildControlMap(controls: readonly ProfileControlLike[]): ControlBinding[]`

- **noteName** (function) — _undocumented_
  `function noteName(note: number): string`

- **FM1\_CONTROL\_BINDINGS** (const) — _undocumented_
  `const FM1_CONTROL_BINDINGS: readonly ControlBinding[]`

- **indexBindings** (function) — _undocumented_
  `function indexBindings(bindings: readonly ControlBinding[]): Map<string, ControlBinding>`

- **PANEL** (const) — _undocumented_
  `const PANEL`

- **PanelShape** (interface) — _undocumented_
  `interface PanelShape`

- **panelLayout** (function) — Where each control sits on the faceplate drawing. \`overrides\` are \`panel\` rects from a hardware profile.
  `function panelLayout(bindings: readonly ControlBinding[] = FM1_CONTROL_BINDINGS, overrides: Record<string, { x: number; y: number; w: number; h: number }> = {}): PanelShape[]`

- **ledBrightness** (function) — LED level (fraction of time lit) -\> brightness 0..1. panel.rs: "a fully lit LED is on ~1 tick in 11".
  `function ledBrightness(level: number): number`

- **COMPUTER\_KEY\_NOTES** (const) — Physical keyboard codes to semitones above the FM-1's lowest key, F3. Z through Slash play ten ascending white keys (F3–A4); A through Quote play eleven ascending black keys (F\#3–F\#5). The longer black-key row spans more octaves. Q/W and number keys are excluded so octave and wheel controls cannot also play notes.
  `const COMPUTER_KEY_NOTES: Readonly<Record<string, number>> = (() => { const lower = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash']; const upper = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ',`

- **ShortcutAction** (interface) — _undocumented_
  `interface ShortcutAction`

- **COMPUTER\_KEY\_CONTROLS** (const) — \`KeyboardEvent.code\` -\> control action for the non-note controls.
  `const COMPUTER_KEY_CONTROLS: Readonly<Record<string, ShortcutAction>> = { F1: { control: 'button.FX', action: 'hold' }, F2: { control: 'button.SCL', action: 'hold' }, F3: { control: 'button.ENV', action: 'hold' }, F4: { control: 'button.LFO`

- **computerKeyToControl** (function) — Resolve a keyboard code to a note-key control id (\`key.NN\`) or null.
  `function computerKeyToControl(code: string): string | null`

### packages/twin/src/converted-session.ts

- **isConvertedWasm** (function) — Identify an explicitly selected Wasm file by its versioned magic; this never auto-converts FWSC.
  `function isConvertedWasm(bytes: Uint8Array): boolean`

- **ConvertedSession** (class) — Runs compatible converted FM-1 modules in the existing buffered worker and 240x240 PiP. Only the documented logging/storage imports are exposed. Files stay in bounded session memory. Native VIBE instruments without an FM-1 screen are rejected rather than cropped or mislabelled.
  `class ConvertedSession implements TwinSession`

### packages/twin/src/device.ts

- **HardwareIoDevice** (interface) — One endpoint a HardwareIo can open (audio input, MIDI in, MIDI out).
  `interface HardwareIoDevice`

- **HardwareOpenOptions** (interface) — Endpoints to open (ids from listInputs); omitted ids are chosen by the implementation.
  `interface HardwareOpenOptions`

- **HardwareStreamInfo** (interface) — What was opened: device audio format and which MIDI directions exist.
  `interface HardwareStreamInfo`

- **HardwareIo** (interface) — Device I/O the hardware tier needs. One implementation per environment (renderer: Web Audio capture + Web MIDI; main process: native capture). All methods may be called from the UI thread.
  `interface HardwareIo`

- **HARDWARE\_UNAVAILABLE** (const) — Reason text used everywhere the hardware tier is missing.
  `const HARDWARE_UNAVAILABLE`

- **setHardwareIo** (function) — Install (or remove, with null) the device I/O implementation used by the hardware tier.
  `function setHardwareIo(io: HardwareIo | null): void`

- **getHardwareIo** (function) — The installed device I/O, or null.
  `function getHardwareIo(): HardwareIo | null`

- **onHardwareIoChange** (function) — Be told when setHardwareIo() installs or removes an implementation. Returns an unsubscribe.
  `function onHardwareIoChange(listener: () => void): () => void`

- **HARDWARE\_SCOPE\_FRAMES** (const) — Length of the device-audio scope ring (frames).
  `const HARDWARE_SCOPE_FRAMES`

- **HardwareSession** (class) — A physical FM-1 behind a HardwareIo. Device audio arrives asynchronously and is pulled by render().
  `class HardwareSession implements TwinSession`

- **openHardwareSession** (function) — Open the hardware tier. Fails loudly, with the reason, when no HardwareIo is installed or the device cannot be opened.
  `async function openHardwareSession(io: HardwareIo | null = getHardwareIo(), options: HardwareOpenOptions = {}, opts: { now?: () => number } = {}): Promise<HardwareSession>`

- **DeviceCaptureResult** (interface) — Result of captureFromDevice: WAV + SMF, counters, analysis and the session status.
  `interface DeviceCaptureResult`

- **captureFromDevice** (function) — Send a script to the device in real time (the same ScriptEvent\[\] an emulator session takes) while recording its audio and MIDI for \`durationMs\`. Timing uses \`timers.setTimeout\` (wall clock): it is as precise as the host's timers, unlike the sample-accurate emulator path.
  `function captureFromDevice(session: HardwareSession, script: readonly ScriptEvent[], durationMs: number, timers: { setTimeout: (fn: () => void, ms: number) => unknown; clearTimeout?: (h: unknown) => void } = globalThis as never): Promise<De`

- **TierAvailability** (interface) — Whether a fidelity tier can be used here, and why not.
  `interface TierAvailability`

- **tierAvailability** (function) — Availability of the three tiers in a given environment (core present, project-sim backends, HardwareIo).
  `function tierAvailability(ctx: { wasm: boolean; projectSim?: ProjectSimDeps | null; hasProject?: boolean; hardwareIo?: HardwareIo | null }): TierAvailability[]`

### packages/twin/src/emulator.ts

- **EmulatorCheckpoint** (interface) — Same-core restart image, distinct from the public flash-only snapshot format.
  `interface EmulatorCheckpoint`

- **LCD\_WIDTH** (const) — _undocumented_
  `const LCD_WIDTH`

- **LCD\_HEIGHT** (const) — _undocumented_
  `const LCD_HEIGHT`

- **FLASH\_SIZE** (const) — _undocumented_
  `const FLASH_SIZE`

- **SECTOR\_SIZE** (const) — _undocumented_
  `const SECTOR_SIZE`

- **EMU\_SAMPLE\_RATE** (const) — _undocumented_
  `const EMU_SAMPLE_RATE`

- **MAX\_RENDER\_FRAMES** (const) — \`fm1\_render\` hands out at most this many frames per call.
  `const MAX_RENDER_FRAMES`

- **DEFAULT\_MHZ** (const) — Emulated CPU clock used when none is given (upstream page default; the chip's nominal clock is 240 MHz).
  `const DEFAULT_MHZ`

- **OFFLINE\_BUDGET** (const) — Run budget per render for offline use: the machine runs until the frames exist (never short once audio plays).
  `const OFFLINE_BUDGET`

- **JitStats** (interface) — _undocumented_
  `interface JitStats`

- **EmulatorOptions** (interface) — _undocumented_
  `interface EmulatorOptions`

- **BootOptions** (interface) — _undocumented_
  `interface BootOptions`

- **AudioBlock** (interface) — _undocumented_
  `interface AudioBlock`

- **EmulatorStats** (interface) — _undocumented_
  `interface EmulatorStats`

- **Fm1Snapshot** (interface) — _undocumented_
  `interface Fm1Snapshot`

- **EmulatorError** (class) — _undocumented_
  `class EmulatorError extends Error`

- **fnv1a32** (function) — FNV-1a 32-bit, as 8 hex digits. Cheap, allocation-free content fingerprint (not cryptographic).
  `function fnv1a32(bytes: ArrayLike<number>, length: number = bytes.length): string`

- **fnv1a32Words** (function) — FNV-1a over 16-bit words (LCD frames).
  `function fnv1a32Words(words: Uint16Array): string`

- **packChangedSectors** (function) — Sectors of \`flash\` that differ from \`base\`, packed as the core's restore records (u32 LE offset + 4 KiB).
  `function packChangedSectors(base: Uint8Array, flash: Uint8Array):`

- **Fm1Emulator** (class) — Original firmware CPU/peripheral host. \`checkpoint(): EmulatorCheckpoint\` captures a booted machine's full linear memory, package, boot options, JIT module bytes/table slots and scalar host fields between Wasm calls. It allocates and throws when no package is booted; it performs no disk/device I/O. \`restoreCheckpoint(saved: EmulatorCheckpoint): void\` replaces the instance with the saved heap and reconstructs compiled functions, rejecting mismatched package identity, invalid bounds or incompatible field types. The host MUST verify identical executable-core SHA-256 before calling. These internal same-core restart methods preserve CPU/RAM/LCD/audio state and are distinct from the portable flash-only snapshot/restore methods. Never accept arbitrary memory images from a firmware download or treat this checkpoint as a firmware package.
  `class Fm1Emulator`

### packages/twin/src/engine.ts

- **TwinRestartScene** (interface) — Local rebuild scene; binary checkpoints require identical core bytes. Hardware connections are not resumed.
  `interface TwinRestartScene`

- **TwinSourceRef** (type) — _undocumented_
  `type TwinSourceRef`

- **MidiInputState** (interface) — _undocumented_
  `interface MidiInputState`

- **MidiOutputState** (interface) — _undocumented_
  `interface MidiOutputState`

- **MonitorEntry** (interface) — _undocumented_
  `interface MonitorEntry`

- **TwinPerf** (interface) — Live processor diagnostics sampled for the UI. \`displayHz\` counts changed emulator images submitted to canvas per wall-clock second (zero is valid for static/hidden screens). Load is processing cost, not measured playback speed; actual output starvation is in liveStatus.playback.
  `interface TwinPerf`

- **TwinUiState** (interface) — _undocumented_
  `interface TwinUiState`

- **useTwin** (const) — _undocumented_
  `const useTwin`

- **bytesToBase64** (function) — _undocumented_
  `function bytesToBase64(bytes: Uint8Array): string`

- **base64ToBytes** (function) — _undocumented_
  `function base64ToBytes(b64: string): Uint8Array`

- **TwinEngine** (class) — Own the window's live emulator, output queue, MIDI routing and display diagnostics. \`displayPresented(): void\` records one changed image after successful canvas submission; call once per rendered emulator image, never for idle RAF ticks or physical Big Screen frames. \`liveStatus(): Record\<string, unknown\>\` returns a read-only diagnostic snapshot: display contains canvasUpdatesHz (one-second sample), publishedFrames (shared LCD seqlock count) and targetHz (60 shared, 30 fallback). Static/hidden displays can report zero. Playback gaps are counted separately from core short renders and recordings. These two diagnostic methods perform no device I/O and require no firmware to be running. \`captureRestart(): Promise\<TwinRestartScene\>\` captures source/settings and, for original binaries, CPU memory plus queued musical state, then suspends playback. It allocates and rejects capture failures without starting a rebuild. Other tiers retain source/settings for reboot only. \`cancelRestart(): void\` unpauses the current engine after a failed rebuild; no source is replaced. \`restoreRestart(scene: TwinRestartScene): Promise\<{exact:boolean}\>\` restores source, output volume, master pot and musical state. Exact binary resume requires the saved SHA-256 to match the current core; otherwise it boots the source with an explicit limitation note and returns exact:false. Invalid scenes or failed worker boot/restore reject. Physical ports, Big Screen capture and active recording buffers are not restored, and these methods never send physical-device MIDI.
  `class TwinEngine`

- **learnMidiSource** (function) — MIDI learn hook for other panels (e.g. a parameter inspector): arms learn and resolves with the next CC / note / program / pitch-bend received from an enabled MIDI input. Call the returned \`cancel\` to give up.
  `function learnMidiSource():`

- **getTwinEngine** (function) — The one live Twin of this window.
  `function getTwinEngine(): TwinEngine`

### packages/twin/src/fake-io.ts

- **FakeIo** (class) — A loopback "device": every note-on it is sent makes it emit a burst of audio and echo the message back.
  `class FakeIo implements HardwareIo`

### packages/twin/src/fake-session.ts

- **FakeSession** (class) — _undocumented_
  `class FakeSession implements TwinSession`

### packages/twin/src/hardware/activity.ts

- **SentNote** (interface) — One note sent to the device, as capture frames.
  `interface SentNote`

- **NoteActivity** (interface) — Per-note findings.
  `interface NoteActivity extends SentNote`

- **ActivitySummary** (interface) — Whole-capture summary.
  `interface ActivitySummary`

- **notesFromMessages** (function) — Pair note-on / note-off messages (with capture frames) into notes.
  `function notesFromMessages(messages: ReadonlyArray<{ frame: number; bytes: ArrayLike<number> }>): SentNote[]`

- **analyzeActivity** (function) — Measure each note and the gaps between them.
  `function analyzeActivity(mono: Float32Array, sampleRate: number, notes: readonly SentNote[], opts: { maxLatencyMs?: number; releaseGuardMs?: number; thresholdDb?: number } = {}): ActivitySummary`

### packages/twin/src/hardware/align.ts

- **AlignResult** (interface) — Result of alignCapture.
  `interface AlignResult`

- **ONSET\_STEP\_MS** (const) — Steps between onset lags larger than this are listed as discontinuities (ms).
  `const ONSET_STEP_MS`

- **crossCorrelateBounded** (function) — Exact cross-correlation c\[lag\] = sum\_i ref\[i\] \* dev\[i + lag\] for lag in \[-maxLag, maxLag\] via FFT, and the best lag (largest c). Normalised by the energies of the overlapping parts.
  `function crossCorrelateBounded(ref: Float32Array, dev: Float32Array, maxLag: number):`

- **resampleWindowedSinc** (function) — Resample with a Hann-windowed sinc. \`ratio\` = output rate / input rate (output length = round(len \* ratio)). Downsampling lowers the cutoff to avoid aliasing.
  `function resampleWindowedSinc(input: Float32Array, ratio: number, taps = 32): Float32Array`

- **detectOnsets** (function) — Energy onsets (5 ms hops, a rise of \`riseDb\` over the preceding 10-20 ms above \`floorDb\`), as frames.
  `function detectOnsets(mono: Float32Array, sampleRate: number, opts: { minGapMs?: number; riseDb?: number; floorDb?: number } = {}): number[]`

- **alignCapture** (function) — Align and compare a mono device capture with a mono reference of the same events. See the file header for the steps. \`maxPpm\` bounds the time-scale search (default 1500 ppm).
  `function alignCapture(device: Float32Array, reference: Float32Array, sampleRate: number, opts: { maxLagMs?: number; maxPpm?: number } = {}): AlignResult`

### packages/twin/src/hardware/assets.ts

- **CAPTURE\_WORKLET\_URL** (const) — Same-origin URL to pass to \`audioWorklet.addModule()\`.
  `const CAPTURE_WORKLET_URL: string`

### packages/twin/src/hardware/capture.worklet.ts

- **CAPTURE\_PROCESSOR\_NAME** (const) — Name the capture node is created with.
  `const CAPTURE_PROCESSOR_NAME`

### packages/twin/src/hardware/drift.ts

- **DriftKind** (type) — Which clocks a drift figure compares.
  `type DriftKind`

- **DriftEstimate** (interface) — One drift estimate.
  `interface DriftEstimate`

- **USABLE\_SECONDS** (const) — Seconds of observation needed for a \`usable\` figure.
  `const USABLE_SECONDS`

- **DISCONTINUITY\_FRAMES** (const) — Steps larger than this (after removing the median slope) are discontinuities.
  `const DISCONTINUITY_FRAMES`

- **ClockDriftEstimator** (class) — \`context-vs-wall\`: feed (performance.now(), total frames delivered) anchors as they arrive.
  `class ClockDriftEstimator`

- **driftFromLags** (function) — Drift from a series of lags (frames by which the measured stream is late, at \`atSeconds\` of the reference). Discontinuities are detected against the median slope and removed before fitting.
  `function driftFromLags(lags: ReadonlyArray<{ atSeconds: number; lagFrames: number }>, sampleRate: number, kind: Exclude<DriftKind, 'context-vs-wall'>, opts: { discontinuityFrames?: number } = {}): DriftEstimate`

### packages/twin/src/hardware/fakes.ts

- **FakeTrack** (class) — Fake MediaStreamTrack (settings, stop, end() simulates an unplug).
  `class FakeTrack implements MediaTrackLike`

- **FakeMediaDevices** (class) — Fake navigator.mediaDevices: device list, recorded constraints, injectable getUserMedia error, devicechange.
  `class FakeMediaDevices implements MediaDevicesLike`

- **FakeWorkletNode** (class) — Fake capture AudioWorkletNode exposing the ring it was given.
  `class FakeWorkletNode extends Node implements AudioWorkletNodeLike`

- **FakeAudioContext** (class) — Fake AudioContext (modules, gains, close count).
  `class FakeAudioContext implements AudioContextLike`

- **FakeMidiPort** (class) — Fake Web MIDI port.
  `class FakeMidiPort`

- **FakeMidiInput** (class) — Fake MIDIInput; emit() delivers a message.
  `class FakeMidiInput extends FakeMidiPort implements MidiInputLike`

- **FakeMidiOutput** (class) — Fake MIDIOutput recording every send (and a hook the fake device listens on).
  `class FakeMidiOutput extends FakeMidiPort implements MidiOutputLike`

- **FakeMidiAccess** (class) — Fake MIDIAccess over one input / output (+ extras).
  `class FakeMidiAccess implements MidiAccessLike`

- **fakeWindow** (function) — A complete fake window + device: note-ons sent to the output sound (0.3 \* sine) \`latencyMs\` later.
  `function fakeWindow(clock: FakeClock, opts: { latencyMs?: number; sysexEnabled?: boolean; rate?: number } = {})`

### packages/twin/src/hardware/health.ts

- **CaptureHealth** (interface) — Result of analyzeHealth.
  `interface CaptureHealth`

- **DROPOUT\_MIN\_FRAMES** (const) — Zero runs at least this long inside a signal are listed as dropouts.
  `const DROPOUT_MIN_FRAMES`

- **EDGE\_LEVEL** (const) — Level (max \|sample\|) next to a zero run that makes it an abrupt cut rather than a decay: -40 dBFS.
  `const EDGE_LEVEL`

- **analyzeHealth** (function) — Analyse a finished capture (\`r\` null for mono).
  `function analyzeHealth(l: Float32Array, r: Float32Array | null, sampleRate: number): CaptureHealth`

### packages/twin/src/hardware/hil.ts

- **HilTolerances** (interface) — Pass/fail limits of a comparison.
  `interface HilTolerances`

- **PROVISIONAL\_HIL\_TOLERANCES** (const) — Provisional, uncalibrated tolerances (no hardware trace has calibrated them yet).
  `const PROVISIONAL_HIL_TOLERANCES: HilTolerances`

- **HilResult** (interface) — Result of runHil.
  `interface HilResult`

- **runHil** (function) — Compare a capture with a reference. Both must have the same sample rate (resample the reference first otherwise).
  `function runHil(input: { capture: { l: Float32Array; r: Float32Array | null; sampleRate: number }; reference: { l: Float32Array; r: Float32Array | null; sampleRate: number }; simulated: boolean; pairingConfidence: PairingConfidence; toleran`

### packages/twin/src/hardware/manifest.ts

- **CaptureManifest** (interface) — Machine-readable description of one capture.
  `interface CaptureManifest`

- **buildManifest** (function) — Stamp the constant fields. \`simulated\` and \`source: 'simulated'\` must agree.
  `function buildManifest(input: Omit<CaptureManifest, 'schema' | 'validatedOnHardware'>): CaptureManifest`

### packages/twin/src/hardware/midifilter.ts

- **MidiFilterOptions** (interface) — Options of the allowlist.
  `interface MidiFilterOptions`

- **MidiVerdict** (type) — Verdict for one outgoing message.
  `type MidiVerdict`

- **checkOutgoingMidi** (function) — Classify one outgoing message against the allowlist.
  `function checkOutgoingMidi(bytes: ArrayLike<number>, opts: MidiFilterOptions = {}): MidiVerdict`

- **OutgoingMidiGuard** (class) — Stateful guard: decides, counts, and remembers the first refusals (for reports).
  `class OutgoingMidiGuard`

### packages/twin/src/hardware/pairing.ts

- **PairingConfidence** (type) — How strongly an input is tied to the device.
  `type PairingConfidence`

- **PairingInput** (interface) — What the pairing looks at.
  `interface PairingInput`

- **PairingCandidate** (interface) — One ranked audio input.
  `interface PairingCandidate`

- **PairingResult** (interface) — Ranked inputs, the best one, and the expectation from the firmware family.
  `interface PairingResult`

- **HOTPLUG\_WINDOW\_MS** (const) — Audio input and MIDI port arrivals closer than this count as one device being plugged in.
  `const HOTPLUG_WINDOW_MS`

- **FM1\_USB\_IDS** (const) — USB ids that identify an FM-1 in a device label (Chromium appends "(vvvv:pppp)" to USB device labels).
  `const FM1_USB_IDS: ReadonlyArray<{ id: string; meaning: string }>`

- **FM1\_NAME\_TOKENS** (const) — Names firmwares give their USB interfaces (stock "FM-1 Audio", felucca-bsp default "Felucca").
  `const FM1_NAME_TOKENS: readonly string[]`

- **isAliasDevice** (function) — Browser alias entries ("default", "communications") that duplicate a real device.
  `function isAliasDevice(deviceId: string): boolean`

- **scorePairing** (function) — Rank the audio inputs.
  `function scorePairing(input: PairingInput): PairingResult`

- **detectOnset** (function) — First onset in a mono signal: the first point where the 1 ms RMS envelope rises above max(thresholdDb, noise floor + 20 dB) and stays there for \`minMs\`. The noise floor is the median envelope of the window's first blocks, so the window must start before the stimulus. Null when there is none.
  `function detectOnset(mono: Float32Array, sampleRate: number, opts: { thresholdDb?: number; minMs?: number; fromFrame?: number; toFrame?: number; leadMs?: number } = {}):`

### packages/twin/src/hardware/platform.ts

- **MediaDeviceInfoLike** (interface) — \`MediaDeviceInfo\` as far as capture needs it.
  `interface MediaDeviceInfoLike`

- **MediaTrackSettingsLike** (interface) — \`MediaTrackSettings\` fields that are recorded in the capture manifest.
  `interface MediaTrackSettingsLike`

- **MediaTrackLike** (interface) — \`MediaStreamTrack\` (audio).
  `interface MediaTrackLike`

- **MediaStreamLike** (interface) — \`MediaStream\`.
  `interface MediaStreamLike`

- **MediaDevicesLike** (interface) — \`navigator.mediaDevices\`.
  `interface MediaDevicesLike`

- **AudioNodeLike** (interface) — Any \`AudioNode\`.
  `interface AudioNodeLike`

- **GainNodeLike** (interface) — \`GainNode\`.
  `interface GainNodeLike extends AudioNodeLike`

- **AudioWorkletNodeLike** (interface) — \`AudioWorkletNode\`.
  `interface AudioWorkletNodeLike extends AudioNodeLike`

- **AudioContextLike** (interface) — \`AudioContext\` as far as capture needs it.
  `interface AudioContextLike`

- **CaptureNodeOptions** (interface) — Options passed to the \`fm1box-capture\` worklet node.
  `interface CaptureNodeOptions`

- **MidiPortLike** (interface) — A Web MIDI port.
  `interface MidiPortLike`

- **MidiMessageEventLike** (interface) — \`MIDIMessageEvent\` as far as capture needs it.
  `interface MidiMessageEventLike`

- **MidiInputLike** (interface) — \`MIDIInput\`.
  `interface MidiInputLike extends MidiPortLike`

- **MidiOutputLike** (interface) — \`MIDIOutput\`.
  `interface MidiOutputLike extends MidiPortLike`

- **MidiPortMapLike** (interface) — A \`MIDIInputMap\` / \`MIDIOutputMap\` (ReadonlyMap-like).
  `interface MidiPortMapLike<T>`

- **MidiAccessLike** (interface) — \`MIDIAccess\`.
  `interface MidiAccessLike`

### packages/twin/src/hardware/recorder.ts

- **MAX\_RECORD\_MS** (const) — Longest recording (10 minutes); it stops with \`limit\_reached\`.
  `const MAX_RECORD_MS`

- **INLINE\_REPLY\_MAX\_MS** (const) — Longest capture returned inline (base64) through a renderer-service reply.
  `const INLINE_REPLY_MAX_MS`

- **RecordingResult** (interface) — A finished recording with its loss notes.
  `interface RecordingResult`

- **finaliseRecording** (function) — Attach the state machine's findings to the encoded recording.
  `function finaliseRecording(rec: { wav: Uint8Array; smf: Uint8Array; frames: number; midiEvents: number }, sampleRate: number, snapshot: CaptureSnapshot): RecordingResult`

- **chunkBytes** (function) — Split bytes into chunks (default 4 MiB) for \`twin.file.write\` with \`append\`.
  `function chunkBytes(bytes: Uint8Array, chunkBytes = 4 << 20): Uint8Array[]`

### packages/twin/src/hardware/ring.ts

- **RING** (const) — Header word indices.
  `const RING`

- **RING\_FLAG** (const) — FLAGS bits.
  `const RING_FLAG`

- **CaptureRing** (interface) — A mapped capture ring (shared or local).
  `interface CaptureRing`

- **ringBytes** (function) — Bytes needed for a ring of (at least) \`capacityFrames\` frames: the capacity is rounded up to a power of two.
  `function ringBytes(capacityFrames: number, channels: number): number`

- **createCaptureRing** (function) — Create a ring. It is backed by a SharedArrayBuffer when one can be constructed (cross-origin isolated renderer, Node) or when \`forceShared\` is true; otherwise by a plain ArrayBuffer (\`shared: false\`, which only works when producer and consumer are in the same thread — tests, fallbacks).
  `function createCaptureRing(capacityFrames: number, channels: number, forceShared?: boolean): CaptureRing`

- **attachCaptureRing** (function) — Map an existing ring buffer (e.g. the one the worklet received in its processorOptions).
  `function attachCaptureRing(buffer: ArrayBufferLike): CaptureRing`

- **ringWrite** (function) — Producer (audio thread). Writes \`frames\` frames of planar input into the ring. A mono input is copied to every ring channel; missing channels repeat the last present one. Allocation-free. Returns the number of frames written (fewer than \`frames\` when the ring is full; the rest is counted in OVERRUN).
  `function ringWrite(ring: CaptureRing, inputs: readonly Float32Array[], frames: number): number`

- **ringDrain** (function) — Consumer. Copies the waiting frames (interleaved, \`ring.channels\` per frame) into \`target\`, as many as fit. \`overrunFrames\` and \`totalWritten\` are the producer's free-running totals.
  `function ringDrain(ring: CaptureRing, target: Float32Array):`

- **ringAvailable** (function) — Frames waiting to be drained.
  `function ringAvailable(ring: CaptureRing): number`

### packages/twin/src/hardware/services.ts

- **HardwareCaptureDeps** (interface) — Dependencies (all optional: defaults come from the window).
  `interface HardwareCaptureDeps extends Partial<WebHardwareIoDeps>`

- **CaptureStartInput** (interface) — Start request of a capture (tool \`twin.capture.start\`).
  `interface CaptureStartInput extends HardwareOpenOptions`

- **CaptureOutcome** (interface) — What a finished capture returns (files as base64 when short enough, else written through twin.file.write).
  `interface CaptureOutcome`

- **CaptureUiState** (interface) — Live state for the UI.
  `interface CaptureUiState`

- **useCapture** (const) — Zustand store of the capture controller (Device tab).
  `const useCapture`

- **CaptureController** (class) — Owns the one active capture of this window.
  `class CaptureController`

- **getCaptureController** (function) — The capture controller of this window (null until registerHardwareCapture ran).
  `function getCaptureController(): CaptureController | null`

- **decodeCaptureWav** (function) — Decode a capture WAV (helper for the UI's compare view).
  `function decodeCaptureWav(bytes: Uint8Array):`

- **registerHardwareCapture** (function) — Install the renderer HardwareIo and register the capture services. Idempotent: a second call returns the first installation.
  `function registerHardwareCapture(deps: HardwareCaptureDeps = {}):`

- **HardwareIdentity** (type) — Identity hook type re-export for callers wiring the bridge's identify result.
  `type HardwareIdentity`

### packages/twin/src/hardware/sim-io.ts

- **CableModel** (interface) — What the simulated cable does to the device's signal.
  `interface CableModel`

- **DeviceRender** (type) — A device render: audio (at the device's nominal 44,100 Hz content rate) for MIDI received at \`atMs\`.
  `type DeviceRender`

- **DEVICE\_RATE** (const) — Device content sample rate (nominal).
  `const DEVICE_RATE`

- **applyCable** (function) — Apply the cable model offline: device content (at DEVICE\_RATE nominal) -\> host frames \[fromFrame, toFrame). Host frame k is heard at real time k / hostRate and shows content sample k \* DEVICE\_RATE \* (1 + ppm) / hostRate.
  `function applyCable(l: Float32Array, r: Float32Array, cable: CableModel, fromFrame: number, toFrame: number):`

- **SimulatedHardwareIo** (class) — A HardwareIo whose "device" is a render function behind a simulated cable, driven by an injected clock.
  `class SimulatedHardwareIo implements HardwareIo`

- **toneRender** (const) — A simple deterministic synth "firmware" for tests: a decaying sine per note-on (pitch from the note).
  `const toneRender: DeviceRender`

### packages/twin/src/hardware/state.ts

- **CaptureState** (type) — The states of one capture.
  `type CaptureState`

- **CaptureFailureCode** (type) — Why a capture could not run.
  `type CaptureFailureCode`

- **CaptureWarningCode** (type) — Conditions reported beside a capture; none of them stops it.
  `type CaptureWarningCode`

- **CaptureWarning** (interface) — One warning, with the capture frame it happened at (null when it is not tied to a frame).
  `interface CaptureWarning`

- **CaptureEvent** (type) — Input of the reducer.
  `type CaptureEvent`

- **CaptureSnapshot** (interface) — Reducer state.
  `interface CaptureSnapshot`

- **STALL\_MS** (const) — A gap in delivered audio longer than this while recording is reported as \`stalled\`.
  `const STALL_MS`

- **MAX\_WARNINGS** (const) — At most this many warnings are kept (the first ones; later repeats are counted only).
  `const MAX_WARNINGS`

- **initialCapture** (function) — The state before anything happened.
  `function initialCapture(): CaptureSnapshot`

- **reduceCapture** (function) — Apply one event. Never throws; an event that does not apply returns \`s\` unchanged.
  `function reduceCapture(s: CaptureSnapshot, e: CaptureEvent): CaptureSnapshot`

### packages/twin/src/hardware/test-clock.ts

- **FakeClock** (class) — TESTS ONLY — a manual clock with setTimeout / setInterval, advanced explicitly so timed capture code runs deterministically in node.
  `class FakeClock`

### packages/twin/src/hardware/timeline.ts

- **TimelineFit** (interface) — A fitted line frame = framesPerMs \* timeMs + offsetFrames, with its residuals.
  `interface TimelineFit`

- **fitTimeline** (function) — Fit anchors; null with fewer than two distinct times.
  `function fitTimeline(anchors: ReadonlyArray<{ timeMs: number; frame: number }>): TimelineFit | null`

- **frameAt** (function) — Capture frame at a time on the anchors' clock (may be fractional or negative).
  `function frameAt(fit: TimelineFit, timeMs: number): number`

- **timeAtFrame** (function) — Inverse of frameAt.
  `function timeAtFrame(fit: TimelineFit, frame: number): number`

### packages/twin/src/hardware/web-io.ts

- **WebHardwareIoDeps** (interface) — Everything WebHardwareIo needs from the window.
  `interface WebHardwareIoDeps`

- **CAPTURE\_SAMPLE\_RATE** (const) — Capture sample rate requested from the AudioContext (the FM-1's nominal rate).
  `const CAPTURE_SAMPLE_RATE`

- **CAPTURE\_RING\_SECONDS** (const) — Ring capacity in seconds of audio (rounded up to a power of two frames).
  `const CAPTURE_RING_SECONDS`

- **DRAIN\_MS** (const) — Drain period of the UI-side timer.
  `const DRAIN_MS`

- **WebHardwareIo** (class) — The renderer implementation of HardwareIo.
  `class WebHardwareIo implements HardwareIo`

### packages/twin/src/headless.ts

- **HeadlessEnv** (interface) — _undocumented_
  `interface HeadlessEnv`

- **OpenRequest** (interface) — _undocumented_
  `interface OpenRequest`

- **LcdInfo** (interface) — _undocumented_
  `interface LcdInfo`

- **OpenResult** (interface) — _undocumented_
  `interface OpenResult`

- **CompatRecord** (interface) — _undocumented_
  `interface CompatRecord`

- **BenchResult** (interface) — _undocumented_
  `interface BenchResult`

- **sessionScreenshot** (function) — Screenshot of any session's LCD as PNG bytes (integer nearest-neighbour scale).
  `function sessionScreenshot(session: Pick<TwinSession, 'lcd'>, scale = 2): Uint8Array`

- **recordSession** (function) — Record \`ms\` of any session's audio offline (events already queued on the runner are applied sample-accurately).
  `function recordSession(runner: SessionRunner, ms: number, format: 'pcm16' | 'float32' = 'pcm16'):`

- **HeadlessTwin** (class) — _undocumented_
  `class HeadlessTwin`

### packages/twin/src/index.ts

- **PACKAGE** (const) — _undocumented_
  `const PACKAGE`

### packages/twin/src/live.ts

- **LiveChannelState** (interface) — Latest state of one MIDI channel.
  `interface LiveChannelState`

- **LiveSourceValues** (interface) — Values in the shape a screen binding reads (\`RenderEnv.values\` of @fm1box/canvas, \`screen.render\` values).
  `interface LiveSourceValues`

- **LiveUpdate** (interface) — What a subscriber receives: a change counter and the binding-shaped values (a fresh object per update).
  `interface LiveUpdate`

- **LiveValuesSnapshot** (interface) — Compact, JSON-friendly description of the hub (the twin.liveValues tool result).
  `interface LiveValuesSnapshot`

- **LiveHubOptions** (interface) — _undocumented_
  `interface LiveHubOptions`

- **LiveValueHub** (class) — Tracks the latest live values and notifies subscribers in batches. See the module comment.
  `class LiveValueHub`

- **liveValues** (function) — The live-value hub of this window (one per renderer; the Twin engine feeds it).
  `function liveValues(): LiveValueHub`

- **subscribeLiveValues** (function) — Shorthand for \`liveValues().subscribe(listener, opts)\`.
  `function subscribeLiveValues(listener: (u: LiveUpdate) => void, opts?: { maxHz?: number }): () => void`

- **TwinControlObservation** (interface) — Observed input submitted to the running Twin; this is not proof of which firmware function executed.
  `interface TwinControlObservation`

- **observeTwinControl** (function) — Publish accepted Twin input for reactive inspection; listeners cannot interrupt device execution. Null resets on power/source changes.
  `function observeTwinControl(input:Omit<TwinControlObservation,'sequence'|'at'>|null):void`

- **getTwinControlObservation** (function) — Return the stable latest input snapshot for useSyncExternalStore without polling.
  `function getTwinControlObservation():TwinControlObservation|null`

- **subscribeTwinControls** (function) — Subscribe to accepted control input; returned cleanup removes this listener.
  `function subscribeTwinControls(listener:()=>void):()=>void`

### packages/twin/src/midi.ts

- **MIDI** (const) — MIDI helpers: message description (monitor), routing filters, Standard MIDI File read/write, a recorder, and a MIDI-clock follower. Pure: no Web MIDI, no DOM (the Web MIDI glue lives in engine.ts).
  `const MIDI`

- **CLOCK\_PPQN** (const) — _undocumented_
  `const CLOCK_PPQN`

- **MidiKind** (type) — _undocumented_
  `type MidiKind`

- **MidiDescription** (interface) — _undocumented_
  `interface MidiDescription`

- **midiNoteName** (function) — _undocumented_
  `function midiNoteName(note: number): string`

- **midiDataLength** (function) — Number of data bytes that follow a status byte (-1 = variable / sysex).
  `function midiDataLength(status: number): number`

- **describeMidi** (function) — _undocumented_
  `function describeMidi(bytes: ArrayLike<number>): MidiDescription`

- **midiMsg** (const) — _undocumented_
  `const midiMsg`

- **MidiRoute** (interface) — _undocumented_
  `interface MidiRoute`

- **DEFAULT\_ROUTE** (const) — _undocumented_
  `const DEFAULT_ROUTE: MidiRoute`

- **applyRoute** (function) — Apply a route to one message. Returns null when filtered, otherwise the (possibly channel-rewritten) bytes — the same array when nothing changed.
  `function applyRoute(bytes: ArrayLike<number>, route: MidiRoute): ArrayLike<number> | null`

- **LearnedSource** (interface) — _undocumented_
  `interface LearnedSource`

- **learnFromMessage** (function) — What an incoming message would be learned as (null for messages that cannot be a mapping source).
  `function learnFromMessage(bytes: ArrayLike<number>): LearnedSource | null`

- **SmfEvent** (interface) — _undocumented_
  `interface SmfEvent`

- **SmfFile** (interface) — _undocumented_
  `interface SmfFile`

- **writeSmf** (function) — Serialize a Standard MIDI File. Events are stably sorted by tick; an End-of-Track meta is added when missing.
  `function writeSmf(file: SmfFile): Uint8Array`

- **readSmf** (function) — Parse a Standard MIDI File (formats 0/1/2, running status, sysex, meta events). SMPTE time division is rejected.
  `function readSmf(bytes: Uint8Array): SmfFile`

- **TimedMidi** (interface) — _undocumented_
  `interface TimedMidi`

- **smfTimeline** (function) — Merge all tracks and convert ticks to seconds through the file's tempo map (default 120 BPM).
  `function smfTimeline(file: SmfFile):`

- **MidiRecorder** (class) — Records timestamped messages and writes them as a format-0 SMF (fixed tempo; ticks derived from milliseconds).
  `class MidiRecorder`

- **ClockFollower** (class) — Estimates tempo from incoming MIDI clock ticks (24 per quarter note) and tracks transport state.
  `class ClockFollower`

### packages/twin/src/mini-player.tsx

- **MiniPlayer** (function) — Reuse the active firmware/audio session; physical display capability never gates emulation. Alt chrome reports actual changed-canvas updates; it does not count physical Big Screen frames. Volume appears only while the pointer is over its top-right hit area. F5 checkpoints the binary scene before rebuilding.
  `function MiniPlayer()`

### packages/twin/src/music-performance.ts

- **registerMusicPerformance** (function) — Register a single owned performance, defaulting to an explicitly identified FM-1 MIDI port.
  `function registerMusicPerformance():void`

### packages/twin/src/node.ts

- **TwinToolOptions** (interface) — Options of registerTwinTools (core path, worker entry, worker factory, concurrency cap, main-process HardwareIo).
  `interface TwinToolOptions`

- **TwinWorkerClient** (class) — One Twin worker: request/response over postMessage, failing every pending call if the worker dies.
  `class TwinWorkerClient`

- **FirmwareSource** (interface) — _undocumented_
  `interface FirmwareSource`

- **TwinService** (class) — Main-process side of the Twin tools: worker lifecycle, firmware resolution, evidence files, captures.
  `class TwinService`

- **twinTools** (function) — _undocumented_
  `function twinTools(service: TwinService): ToolDef[]`

- **registerTwinTools** (function) — Register the twin.\* tools. Returns the service (call \`dispose()\` on shutdown to stop the worker).
  `function registerTwinTools(registry: ToolRegistry, host: HostServices, options: TwinToolOptions = {}): TwinService`

### packages/twin/src/pip-window.ts

- **PipEdge** (type) — _undocumented_
  `type PipEdge`

- **usePipWindowDrag** (function) — Move the PiP from its pixels and resize its edges without stealing ordinary clicks, notes or context menus. Screen coordinates remain stable as the window moves. Serialized updates coalesce pointer traffic; a four-pixel threshold distinguishes a click from a move. Unmount/blur cancels unsent deltas.
  `function usePipWindowDrag(report:(message:string)=>void)`

### packages/twin/src/playback-ring.ts

- **PLAYBACK\_CAPACITY** (const) — Single producer (emulator worker), single consumer (audio worklet) stereo playback queue.
  `const PLAYBACK_CAPACITY`

- **P** (const) — _undocumented_
  `const P`

- **PlaybackRing** (interface) — _undocumented_
  `interface PlaybackRing`

- **playbackTarget** (function) — Increase queue runway after measured scheduler OR core stalls, bounded to 186 ms at 44.1 kHz. This absorbs transient stalls only; insufficient sustained throughput still reports output gaps.
  `function playbackTarget(current:number,stallMs:number,missed=false):number`

- **createPlaybackRing** (function) — Allocate a fresh shared stereo queue. Throws when SharedArrayBuffer is unavailable.
  `function createPlaybackRing(): SharedArrayBuffer`

- **mapPlaybackRing** (function) — Map existing shared memory; no copy or ownership transfer occurs.
  `function mapPlaybackRing(buffer: SharedArrayBuffer): PlaybackRing`

- **queuedFrames** (function) — Unsigned queue depth remains valid when the frame counters wrap after long sessions.
  `function queuedFrames(ring: PlaybackRing): number`

- **writePlayback** (function) — Publish one complete block, refusing overflow without overwriting unread audio.
  `function writePlayback(ring: PlaybackRing, left: Float32Array, right: Float32Array): boolean`

- **readPlayback** (function) — Consume without allocation or blocking; return the number of real frames copied. Reset handshakes discard old-source samples; true gaps output silence and are counted separately from core underruns. Notify the producer after 512 frames of runway are consumed, or immediately when low. This batches normal refills instead of scheduling a worker wake for every 128-frame audio quantum.
  `function readPlayback(ring: PlaybackRing, left: Float32Array, right: Float32Array | null): number`

- **PlaybackConsumer** (class) — Output-only underrun recovery. Healthy samples pass unchanged after the initial 64-sample fade-in. A shortage fades the last stereo sample to zero over 64 samples (~1.45 ms at 44.1 kHz), waits for the advertised bounded queue target, then fades in. No allocation, blocking or firmware-state changes occur. All interrupted frames, including recovery silence, stay counted. The tiny fade is click suppression, not reconstruction of missing music or a throughput fix.
  `class PlaybackConsumer`

### packages/twin/src/png.ts

- **crc32** (function) — _undocumented_
  `function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number`

- **encodePngRgb** (function) — Encode tightly packed RGB8 pixels as a PNG. The output is byte-identical for identical input.
  `function encodePngRgb(width: number, height: number, rgb: Uint8Array): Uint8Array`

- **decodePngRgb** (function) — Decode a PNG written by encodePngRgb (8-bit RGB, no interlace, filter type 0 rows). Used by tests and comparisons.
  `function decodePngRgb(png: Uint8Array):`

- **rgb565ToRgb** (function) — RGB565 -\> RGB8 with bit replication (0x1f -\> 255), nearest-neighbour integer upscale.
  `function rgb565ToRgb(frame: Uint16Array, width = LCD_WIDTH, height = LCD_HEIGHT, scale = 1): Uint8Array`

- **rgb565ToRgba** (function) — RGB565 -\> RGBA8 into an existing buffer (ImageData.data); allocation-free.
  `function rgb565ToRgba(frame: Uint16Array, target: Uint8ClampedArray | Uint8Array): void`

- **lcdToPng** (function) — _undocumented_
  `function lcdToPng(frame: Uint16Array, scale = 1): Uint8Array`

- **litPixels** (function) — Pixels that are not black.
  `function litPixels(frame: Uint16Array): number`

- **SnapshotMeta** (interface) — _undocumented_
  `interface SnapshotMeta extends Omit<Fm1Snapshot, 'flash'>`

- **encodeSnapshot** (function) — _undocumented_
  `function encodeSnapshot(snapshot: Fm1Snapshot, extra: Record<string, unknown> = {}): Uint8Array`

- **decodeSnapshotMeta** (function) — _undocumented_
  `function decodeSnapshotMeta(bytes: Uint8Array):`

- **decodeSnapshot** (function) — _undocumented_
  `function decodeSnapshot(bytes: Uint8Array):`

### packages/twin/src/processor.ts

- **ProcessorCheckpoint** (interface) — Restart-only binary and host musical state, captured between complete audio quanta.
  `interface ProcessorCheckpoint`

- **PROCESSOR\_NAME** (const) — Name the Twin AudioWorklet processor is registered under.
  `const PROCESSOR_NAME`

- **BootRequest** (interface) — Worklet message that boots a session (binary-emu package or project-sim plan).
  `interface BootRequest`

- **ConfigRequest** (interface) — Worklet message with live settings (gain, mute, transport, sequencer, load guard).
  `interface ConfigRequest`

- **WorkletRequest** (type) — Messages the UI thread posts to the worklet.
  `type WorkletRequest`

- **WorkletReply** (type) — Messages the worklet posts back.
  `type WorkletReply`

- **ProcessorHost** (interface) — What TwinProcessorCore needs from its global scope (post, clock, sample rate, frame counter, DSP VM).
  `interface ProcessorHost`

- **LOAD\_SAMPLE\_EVERY** (const) — The audio-thread load is timed on 1 quantum in this many (a power of two); overloads count sampled quanta.
  `const LOAD_SAMPLE_EVERY`

- **TwinProcessorCore** (class) — The audio-thread logic of the Twin worklet: sessions, scheduler, metering, shared state. Allocation-free in process().
  `class TwinProcessorCore`

### packages/twin/src/scheduler.ts

- **packMidi** (function) — _undocumented_
  `function packMidi(bytes: ArrayLike<number>, offset = 0, length = Math.min(3, bytes.length - offset)): number`

- **EventQueue** (class) — Fixed-capacity min-heap of events ordered by (frame, insertion order).
  `class EventQueue`

- **SessionRunner** (class) — Drives a session on a frame clock and applies queued events at their exact frame by splitting the render at event boundaries.
  `class SessionRunner`

- **ScriptEvent** (interface) — _undocumented_
  `interface ScriptEvent`

- **scheduleScript** (function) — Queue a script on a runner, relative to the runner's current frame. Returns the frame of the last event.
  `function scheduleScript(runner: SessionRunner, script: readonly ScriptEvent[]):`

- **renderOffline** (function) — Render \`frames\` offline into new buffers (deterministic: no wall clock involved).
  `function renderOffline(runner: SessionRunner, frames: number):`

- **SEQ\_STEPS** (const) — _undocumented_
  `const SEQ_STEPS`

- **Musician** (class) — The musical layer. Call \`advance(frames)\` before \`runner.process(...)\` each quantum: it schedules the notes, clock ticks and timeline events that fall inside \[runner.frame, runner.frame + frames) at their exact frames, and records where metronome clicks start so \`mixClick\` can render them.
  `class Musician`

### packages/twin/src/session.ts

- **EV\_PRESS** (const) — Numeric event kinds (allocation-free path: scheduler, shared command ring).
  `const EV_PRESS`

- **EV\_TURN** (const) — _undocumented_
  `const EV_TURN`

- **EV\_POT** (const) — _undocumented_
  `const EV_POT`

- **EV\_MIDI** (const) — _undocumented_
  `const EV_MIDI`

- **ControlAction** (type) — _undocumented_
  `type ControlAction`

- **SessionStatus** (interface) — _undocumented_
  `interface SessionStatus`

- **SessionCapabilities** (interface) — _undocumented_
  `interface SessionCapabilities`

- **TwinSession** (interface) — _undocumented_
  `interface TwinSession`

- **controlIndex** (function) — _undocumented_
  `function controlIndex(session: Pick<TwinSession, 'controls'>, controlId: string): number`

- **controlEvent** (function) — Translate a control action into an EV\_\* triple (shared by every tier and by the script scheduler).
  `function controlEvent(session: Pick<TwinSession, 'controls'>, controlId: string, action: ControlAction, value?: number):`

- **BinaryEmuOptions** (interface) — _undocumented_
  `interface BinaryEmuOptions extends EmulatorOptions, BootOptions`

- **BinaryEmuSession** (class) — fm1-emu running an actual \`.fwsc\` package.
  `class BinaryEmuSession implements TwinSession`

- **GraphProcessorLike** (interface) — Shape of the instruments package's DSP VM (\`GraphProcessor\`) as this package uses it.
  `interface GraphProcessorLike`

- **FlowRuntimeLike** (interface) — Shape of the motion package's flow runtime as this package uses it.
  `interface FlowRuntimeLike`

- **SimProject** (interface) — The project fields the simulation reads (structurally compatible with @fm1box/project-model Project).
  `interface SimProject`

- **SimRenderEnv** (interface) — _undocumented_
  `interface SimRenderEnv`

- **ProjectSimDeps** (interface) — _undocumented_
  `interface ProjectSimDeps`

- **RawGraphProcessor** (interface) — The methods of @fm1box/instruments' GraphProcessor this package calls.
  `interface RawGraphProcessor`

- **adaptGraphProcessor** (function) — Wrap a GraphProcessor (which takes pitch bend as -1..1 and has no channels) as a GraphProcessorLike.
  `function adaptGraphProcessor(gp: RawGraphProcessor): GraphProcessorLike`

- **adaptProjectSimModules** (function) — Build ProjectSimDeps from the instruments / canvas / motion module namespaces by probing their exports (instruments: compileGraph + GraphProcessor; canvas: compileScreen + rasterize; motion: createFlowRuntime). Anything not found is listed in \`missing\` instead of failing the import.
  `function adaptProjectSimModules(mods: { instruments?: AnyModule; canvas?: AnyModule; motion?: AnyModule }): ProjectSimDeps`

- **ProjectSimOptions** (interface) — _undocumented_
  `interface ProjectSimOptions`

- **ProjectSimSession** (class) — Host simulation of an fBox project. NOT proof of binary compatibility (see TIER\_INFO\['project-sim'\]).
  `class ProjectSimSession implements TwinSession`

### packages/twin/src/shared.ts

- **SHARED\_MAGIC** (const) — _undocumented_
  `const SHARED_MAGIC`

- **SHARED\_VERSION** (const) — _undocumented_
  `const SHARED_VERSION`

- **H** (const) — _undocumented_
  `const H`

- **FLAG** (const) — _undocumented_
  `const FLAG`

- **M** (const) — _undocumented_
  `const M`

- **SCOPE\_FRAMES** (const) — _undocumented_
  `const SCOPE_FRAMES`

- **REC\_FRAMES** (const) — Recording ring capacity in frames (~1.5 s at 44.1 kHz; the main thread drains it every few tens of ms).
  `const REC_FRAMES`

- **CMD\_SLOTS** (const) — _undocumented_
  `const CMD_SLOTS`

- **CMD\_WORDS** (const) — _undocumented_
  `const CMD_WORDS`

- **OUT\_SLOTS** (const) — _undocumented_
  `const OUT_SLOTS`

- **OUT\_WORDS** (const) — _undocumented_
  `const OUT_WORDS`

- **OUT\_SRC** (const) — Sources of entries in the worklet -\> main MIDI ring.
  `const OUT_SRC`

- **SHARED\_BYTES** (const) — _undocumented_
  `const SHARED_BYTES`

- **SharedState** (interface) — _undocumented_
  `interface SharedState`

- **sharedArrayBufferAvailable** (function) — _undocumented_
  `function sharedArrayBufferAvailable(): boolean`

- **allocateSharedBuffer** (function) — Allocate the block (shared when possible, or when \`forceShared\` is given).
  `function allocateSharedBuffer(forceShared?: boolean): ArrayBufferLike`

- **mapSharedState** (function) — Views over a state block. Both sides call this once with the same buffer.
  `function mapSharedState(buffer: ArrayBufferLike, init = false): SharedState`

- **pushCommand** (function) — main -\> worklet: queue an event \`delayFrames\` after the quantum that picks it up. Returns false when full.
  `function pushCommand(s: SharedState, delayFrames: number, kind: number, a: number, b: number): boolean`

- **drainCommands** (function) — worklet: drain queued commands into \`sink(delayFrames, kind, a, b)\`. Allocation-free.
  `function drainCommands(s: SharedState, sink: { command(delayFrames: number, kind: number, a: number, b: number): void }): number`

- **pushOut** (function) — worklet -\> main: MIDI leaving the session / sequencer / clock.
  `function pushOut(s: SharedState, frame: number, packed: number, length: number, source: number): boolean`

- **drainOut** (function) — _undocumented_
  `function drainOut(s: SharedState, sink: (frame: number, packed: number, length: number, source: number) => void): number`

- **pushRecording** (function) — worklet: append stereo frames to the recording ring; frames that do not fit are dropped and counted.
  `function pushRecording(s: SharedState, l: Float32Array, r: Float32Array, frames: number): void`

- **drainRecording** (function) — main: copy what the worklet recorded into \`target\` (interleaved). Returns frames read.
  `function drainRecording(s: SharedState, target: Float32Array): number`

- **publishLcd** (function) — worklet: publish an LCD frame under the seqlock.
  `function publishLcd(s: SharedState, frame: Uint16Array, revision: number): void`

- **readLcd** (function) — main: copy the LCD into \`target\` if a consistent frame is available. Returns its revision, or -1 to retry later.
  `function readLcd(s: SharedState, target: Uint16Array): number`

- **pushScope** (function) — Scope ring: the worklet writes the mono mix; the UI reads the most recent \`target.length\` samples.
  `function pushScope(s: SharedState, l: Float32Array, r: Float32Array, frames: number): void`

- **readScope** (function) — _undocumented_
  `function readScope(s: SharedState, target: Float32Array): void`

- **framesRendered** (function) — _undocumented_
  `function framesRendered(s: SharedState): number`

### packages/twin/src/sim-deps.ts

- **projectSimDeps** (function) — _undocumented_
  `function projectSimDeps(): ProjectSimDeps`

### packages/twin/src/test-project.ts

- **demoProject** (function) — A real project: one built-in FM instrument, two screens, HOME navigates from the first to the second.
  `function demoProject(): Project`

- **depsReady** (const) — False while a sibling package does not export what the fixture needs (tests then skip).
  `const depsReady`

### packages/twin/src/tiers.ts

- **FidelityTier** (type) — Fidelity tiers of the fBox Twin. Every session, tool result and UI surface carries one of these labels (mandate §12: native simulation is not proof of binary compatibility; label fidelity and missing peripherals). The lists below cite where each statement comes from — nothing here is inferred.
  `type FidelityTier`

- **UnmodelledItem** (interface) — _undocumented_
  `interface UnmodelledItem`

- **TierInfo** (interface) — _undocumented_
  `interface TierInfo`

- **BINARY\_EMU\_UNMODELLED** (const) — Gaps of the \`binary-emu\` tier as stated by the vendored fm1-emu sources/docs for the fm1-web build we ship.
  `const BINARY_EMU_UNMODELLED: readonly UnmodelledItem[]`

- **PROJECT\_SIM\_UNMODELLED** (const) — _undocumented_
  `const PROJECT_SIM_UNMODELLED: readonly UnmodelledItem[]`

- **HARDWARE\_UNOBSERVABLE** (const) — What the hardware tier cannot drive or observe (the FM-1 has no remote-control protocol for these).
  `const HARDWARE_UNOBSERVABLE: readonly UnmodelledItem[]`

- **TIER\_INFO** (const) — _undocumented_
  `const TIER_INFO: Readonly<Record<FidelityTier, TierInfo>> = { 'source-wasm': { tier: 'source-wasm', label: 'Converted firmware (WebAssembly)', summary: 'Explicitly selected source-converted FM-1 firmware, hosted through the VIBE ABI.', prov`

- **SNAPSHOT\_LIMITS** (const) — What a \`binary-emu\` snapshot is and is not (the core exports flash only).
  `const SNAPSHOT_LIMITS`

- **TwinUnavailableError** (class) — _undocumented_
  `class TwinUnavailableError extends Error`

### packages/twin/src/twin.worker.ts

- **WorkerCall** (interface) — _undocumented_
  `interface WorkerCall`

- **WorkerData** (interface) — _undocumented_
  `interface WorkerData`

### packages/twin/src/ui.tsx

- **GlobalVolume** (function) — Application-wide output control, available before opening a project; all host playback and auditions share this bus. Session-only level starts at 5%; firmware parameters and recordings are unaffected.
  `function GlobalVolume()`

- **twinCss** (const) — _undocumented_
  `const twinCss`

- **TwinDeviceView** (function) — The virtual FM-1. The LCD is scaled by an integer number of device pixels per LCD pixel (crisp, nearest-neighbour); the faceplate follows that scale. Compact mode fills its bounded stage with LCD pixels; changed canvas submissions feed the performance readout. Hold 1–8 and wheel to turn controls; Q/W hold octave +/- buttons.
  `function TwinDeviceView({ className,compact=false }: { className?: string;compact?:boolean })`

- **TierBadge** (function) — The fidelity tier, always visible, with what it does not model / prove on hover or focus.
  `function TierBadge({ info, notes }: { info: TierInfo | null; notes?: string[] })`

- **encodeSource** (const) — Encode an active engine source for the source picker; byte imports keep their local-file option.
  `const encodeSource`

- **useSources** (function) — Load current Twin sources and local mirrored versions; never wait on an SMB server to show the picker.
  `function useSources():`

- **SourcePicker** (function) — Source picker: project previews/builds, grouped library and mirrored cache versions, file opening and shared-cache management. Original binaries remain the default. Converted Wasm requires its own explicit picker and is labeled separately; the Hub conversion portal needs source and may require sign-in. No selection flashes hardware.
  `function SourcePicker({ value, onChange }: { value: string; onChange: (value: string, ref: TwinSourceRef) => void })`

- **TwinPanel** (function) — Center panel: the virtual FM-1.
  `function TwinPanel()`

- **TwinIoPanel** (function) — Bottom / right panel: MIDI, audio diagnostics, sequencer, keyboard, hardware device.
  `function TwinIoPanel()`

- **TwinEmulateTab** (function) — "Emulate" tab of the Firmware Workbench: boots a downloaded version of this firmware in the same device view.
  `function TwinEmulateTab({ firmwareId }: { firmwareId: string })`

- **registerTwinUi** (function) — Plug the Twin into the shell: panels, the workbench tab, the renderer services and the hardware capture path (a WebHardwareIo installed with setHardwareIo). The shell injects \`twinCss\` and its source-project lifecycle so cached starters receive the same background preparation and boot as Welcome.
  `function registerTwinUi(options:{createSourceProject?:(name:string,templateId:string)=>Promise<boolean>}={}): void`

- **\_\_testing** (const) — Pieces exposed for tests.
  `const __testing`

## @fm1box/desktop

### apps/desktop/src/main/archives.ts

- **registerArchiveTools** (function) — Register \`project.export\`, \`project.import\`, \`project.duplicate\`, \`element.export\` and \`element.import\`. Exports go to \`\<workspace\>/exports\` by default and must stay inside the workspace (\`path\_not\_allowed\`); a project export is capped at 512 MiB (\`too\_large\`) and can be cancelled (\`cancelled\`). Imports create a new uniquely named project directory (or one undo step for elements); archive problems surface as the ArchiveError code (e.g. \`unsafe\_path\`, in which case nothing was written). Unreadable input: \`not\_found\`.
  `function registerArchiveTools(registry: ToolRegistry, service: ProjectService, deps: { getWorkspaceDir: () => string; appVersion: string }): void`

### apps/desktop/src/main/customer-copy.ts

- **PlatformId** (type) — Build targets a customer copy can carry; a platform is included only when its payload file exists on this machine.
  `type PlatformId`

- **CustomerCopyDeps** (interface) — Host hooks for the customer-copy tools: workspace (default output and allowed project roots), bundled resources (docs), and the window that parents the save dialog.
  `interface CustomerCopyDeps`

- **registerCustomerCopyTools** (function) — Register \`app.customerCopy.plan\` (read-only preview), \`app.customerCopy.export\` (streams the zip to \`\<target\>.part\`, renames on success, deletes it on failure or cancel), \`app.customerCopy.reveal\` and \`app.customerCopy.verify\`. Safety: every text file is scanned for this user's name, computer name, home path and private IP ranges and the export aborts with \`private\_data\_found\` on a hit; only the operator (\`source: 'user'\`) may use the native save dialog (\`pick\`) or reveal a file (\`denied\` otherwise); without the dialog the output must stay in the workspace (\`path\_not\_allowed\`); only workspace projects may be included. Other errors: \`nothing\_to\_export\`, \`cancelled\`, \`not\_found\`, \`invalid\_project\`.
  `function registerCustomerCopyTools(registry: ToolRegistry, deps: CustomerCopyDeps): void`

### apps/desktop/src/main/diagnostics.ts

- **captureDiagnosticOutput** (function) — Capture bounded application/tool/renderer output for later profile exports. Does not inspect files or secrets and does not execute text.
  `function captureDiagnosticOutput(source: string, text: string): void`

- **registerDiagnostics** (function) — Register terminal job control, transcript/export and live profile tools. Jobs survive panel closure, are bounded, and stop on app shutdown.
  `function registerDiagnostics(registry: ToolRegistry, host: HostServices, onQuit: (fn: () => Promise<void>) => void): void`

### apps/desktop/src/main/docs.ts

- **htmlToPdf** (function) — Print self-contained HTML to PDF in an offscreen, sandboxed window with JavaScript disabled.
  `async function htmlToPdf(html: string, opts: { landscape?: boolean } = {}): Promise<Buffer>`

- **registerDocsTools** (function) — Register the app.\* documentation tools. \`registry\` is also used to read the open project and settings.
  `function registerDocsTools(registry: ToolRegistry, deps: { resourcesDir: string }): void`

### apps/desktop/src/main/firmware-cache.ts

- **DEFAULT\_FIRMWARE\_SHARE** (const) — _undocumented_
  `const DEFAULT_FIRMWARE_SHARE`

- **FirmwareCache** (class) — Versioned firmware/source cache with a local offline mirror and an optional shared filesystem root. Local discovery scans only configured folders (bounded depth/count), skips links and never deletes originals. Share sync merges immutable per-entry manifests, avoiding a shared mutable global index. Hashes validate transfer integrity, not author authenticity; source/binary portability remains unknown.
  `class FirmwareCache`

- **registerFirmwareCacheTools** (function) — Register local cache browsing/configuration and explicitly network-authorized sync; run periodic refresh only after the first successful sync.
  `async function registerFirmwareCacheTools(registry:ToolRegistry,host:HostServices,hub:HubService,opts:{folders:string[];onQuit:(handler:()=>Promise<void>)=>void}):Promise<FirmwareCache>`

### apps/desktop/src/main/firmware-starters.ts

- **FIRMWARE\_TEMPLATES** (const) — _undocumented_
  `const FIRMWARE_TEMPLATES`

- **SourceManifest** (interface) — _undocumented_
  `interface SourceManifest`

- **FirmwareTemplate** (interface) — _undocumented_
  `interface FirmwareTemplate`

- **listFirmwareTemplates** (function) — Read personal templates without letting malformed optional catalogue data block bundled or blank projects.
  `async function listFirmwareTemplates(userResources?:string):Promise<FirmwareTemplate[]>`

- **installFirmwareStarter** (function) — Copy the shipped text snapshot, preserving paths, licences and an explicit omissions manifest.
  `async function installFirmwareStarter(project: Project, dir: string, resources: string, id: string, userResources?:string): Promise<void>`

- **registerFirmwareStarterTools** (function) — Tools operate only on manifest-listed files in the currently open source workspace.
  `function registerFirmwareStarterTools(registry: ToolRegistry, projects: ProjectService, anatomy: AnatomyService | null): void`

### apps/desktop/src/main/firmware-study.ts

- **FirmwareStudies** (class) — Own a serial, resumable study queue; downloaded packages remain usable when analysis/docs fail.
  `class FirmwareStudies`

- **registerFirmwareStudies** (function) — Register offline study browsing, explicit retry and evidence-based explanation tools for UI and MCP.
  `async function registerFirmwareStudies(registry:ToolRegistry,host:HostServices,hub:HubService,cache:FirmwareCache,anatomy:AnatomyService|null,onQuit:(fn:()=>Promise<void>)=>void)`

### apps/desktop/src/main/host.ts

- **DestinationClass** (type) — Where a network request goes, for the offline / LAN policy: \`loopback\` (this machine; always allowed), \`lan\` (RFC 1918, link-local, IPv6 ULA/link-local; needs LAN enabled and not offline), \`public\` (anything else; blocked in strict-offline mode).
  `type DestinationClass`

- **classifyAddress** (function) — Classify a literal IPv4/IPv6 address. IPv4-mapped IPv6 (\`::ffff:a.b.c.d\`) is classified by its IPv4 part; the unspecified addresses \`0.0.0.0\` / \`::\` count as loopback. Anything unrecognised is \`public\` (fail closed).
  `function classifyAddress(ip: string): DestinationClass`

- **classifyUrl** (function) — Classify an http(s) URL by its host. Hostnames are resolved via DNS and take the class of their least private address (any public address makes the host public); a failed lookup is treated as \`public\`.
  `async function classifyUrl(url: string): Promise<{ cls: DestinationClass; host: string }>`

- **NetGateway** (interface) — The single exit for main-process network traffic. Implementations enforce the network policy (offline, LAN) before each request and each redirect hop; \`purpose\` is recorded in the audit log.
  `interface NetGateway`

- **createBuiltinGateway** (function) — Conservative fallback gateway used until @fm1box/runtime installs its own. Blocks public and LAN destinations in strict-offline mode and LAN destinations when LAN services are disabled; loopback is always allowed. Redirects are followed manually (max 6 hops) and every hop is re-checked. Every check is passed to \`audit\` (time, host, class, purpose, allowed, reason) whether allowed or not. Blocked requests reject with an Error carrying \`code: 'offline' \| 'lan\_disabled'\`; too many redirects or a non-http(s) URL reject with \`code: 'destination\_not\_allowed'\`.
  `function createBuiltinGateway(getPolicy: () => PolicySettings, audit: (line: object) => void): NetGateway`

- **createHostServices** (function) — Build the HostServices object every package's \`register\<Pkg\>Tools()\` receives: project access through the ProjectService (\`apply\` normalises the change source to user/agent/import/system), \`userDataDir\`, \`cacheDir(name)\` (creates \`\<userData\>/cache/\<name\>\`; names must match \`\[a-z0-9\]\[a-z0-9.\_-\]{0,40}\`, else \`invalid\_input\`), the bundled \`resourcesDir\`, policy-enforced \`fetch\` through the current gateway, \`isOffline\`, renderer calls, event emission and logging.
  `function createHostServices(deps: { projects: ProjectService; policySettings: PolicySettings; emit: (channel: string, payload: unknown) => void; log: HostServices['log']; gateway: () => NetGateway; callRenderer: HostServices['callRenderer']`

### apps/desktop/src/main/hub-portal.ts

- **HUB\_HOME** (const) — _undocumented_
  `const HUB_HOME`

- **isHubOrigin** (function) — True only for HTTPS Hub origins permitted to request MIDI; arbitrary maker sites never inherit device access.
  `function isHubOrigin(url:string):boolean`

- **isPortalUrl** (function) — Permit public HTTPS browser navigation; local files, app schemes, custom protocols and embedded credentials are rejected.
  `function isPortalUrl(url:string):boolean`

- **registerHubPortalTools** (function) — Register the actual Hub website browser. Remote pages have a fresh memory-only session, no preload, no fBox IPC and no Node. MIDI/SysEx is granted only after a native user decision for the top-level Hub origin. The site's own Install actions control updates; this tool never selects or flashes firmware. Network is blocked and the window closes when strict offline becomes active. Returns no page content.
  `function registerHubPortalTools(registry:ToolRegistry,opts:{getWindow:()=>BrowserWindow|null;offline:()=>boolean}):void`

### apps/desktop/src/main/mcp-stdio.ts

- **mcpStdioRequested** (function) — True when fBox was started as an MCP server.
  `function mcpStdioRequested(argv: string[] = process.argv): boolean`

- **startMcpStdio** (function) — Attach the MCP server to stdin/stdout. The app keeps running until stdin closes.
  `function startMcpStdio(registry: ToolRegistry): void`

### apps/desktop/src/main/mcp-stream.ts

- **serveMcpStream** (function) — Serve messages until EOF, including a final line without a newline; transport failures reject.
  `function serveMcpStream( handle: (message: unknown) => Promise<unknown>, input: Readable, output: Writable, eofLine?: string, ): Promise<void>`

### apps/desktop/src/main/music-score.ts

- **musicXml** (function) — Write parts, rests, polyphonic voices, barline ties and channel/program mappings without requiring a notation application.
  `function musicXml(title:string,tracks:ScoreTrack[]):string`

### apps/desktop/src/main/music-workbench.ts

- **performanceEvents** (function) — Encode reviewed track notes as safe channel MIDI only. Samples require a target-specific loader and are excluded.
  `function performanceEvents(tracks:Track[])`

- **mediaProcess** (function) — Run one installed converter without a shell, bound output and cancellation, and surface its real exit status.
  `function mediaProcess(executable:string,args:string[],signal:AbortSignal,onProgress:(message:string)=>void,env?:NodeJS.ProcessEnv):Promise<string>`

- **registerMusicTools** (function) — Persist cancellable media jobs and route performances to the connected FM-1 by default, never to firmware flashing.
  `async function registerMusicTools(registry:ToolRegistry,host:HostServices,systemDir:string,onQuit:(fn:()=>Promise<void>)=>void)`

### apps/desktop/src/main/pip.ts

- **PipRestartState** (interface) — _undocumented_
  `interface PipRestartState`

- **registerPipTools** (function) — Toggle a resizable always-on-top player and restore original bounds, minimum size and maximization.
  `function registerPipTools(registry:ToolRegistry,host:HostServices,getWindow:()=>BrowserWindow|null)`

### apps/desktop/src/main/projects.ts

- **PROJECT\_FILE** (const) — File name of the project document inside a project directory (JSON of the \`Project\` schema).
  `const PROJECT_FILE`

- **CommandSchema** (const) — Zod schema for a project edit command arriving over a tool call: a label (≤ 200 chars), up to 5000 set/insert/remove/move ops, optional coalesce key.
  `const CommandSchema`

- **ProjectServiceDeps** (interface) — What the ProjectService needs from the host: the workspace directory, the bridge event emitter (\`project:opened\` / \`project:changed\`) and the log.
  `interface ProjectServiceDeps`

- **ProjectService** (class) — Holds the one open project. Every change goes through \`apply\` (validated by the store; failures become \`invalid\_change\` and leave the project untouched), is broadcast as \`project:changed\`, autosaved 400 ms after the last change (atomic temp-file + rename) and appended to \`.fm1box/history.jsonl\`. \`requireStore\` / \`requireDir\` throw \`no\_project\` when nothing is open; \`resolveInProject\` throws \`path\_outside\_project\` for paths escaping the project; \`open\` throws \`not\_found\` / \`invalid\_project\`.
  `class ProjectService`

- **registerProjectTools** (function) — Register the core project tools: \`project.get\`, \`project.summary\`, \`project.apply\` (returns \`resync: true\` when \`baseRevision\` no longer matches, so the caller re-reads), \`project.undo\` / \`project.redo\`, \`project.historyState\`, \`project.create\`, \`project.open\`, \`project.save\`, \`project.close\` and \`project.list\`. Changes made by the assistant are recorded with source \`agent\`, everything else as \`user\`.
  `function registerProjectTools(registry: ToolRegistry, service: ProjectService): void`

### apps/desktop/src/main/rebuild.ts

- **installRebuildShortcut** (function) — Bind plain F5 to the local Windows repository rebuild script.
  `function installRebuildShortcut(win: BrowserWindow): void`

### apps/desktop/src/main/restart-codec.ts

- **encodeRestart** (function) — Encode scene data with base64 typed arrays, avoiding numeric-property expansion of emulator heaps.
  `function encodeRestart(value:unknown):Buffer`

- **decodeRestart** (function) — Decode only whitelisted numeric arrays into fresh buffers; malformed types/lengths reject the scene.
  `function decodeRestart(bytes:Uint8Array):unknown`

### apps/desktop/src/main/restart-scene.ts

- **prepareRestart** (function) — Flush and checkpoint the current scene before starting the build; failures leave the app open.
  `function prepareRestart():Promise<void>`

- **cancelRestart** (function) — Remove a pending restart and unpause the existing scene after a build failure.
  `function cancelRestart():Promise<void>`

- **registerRestartTools** (function) — Register local checkpoint capture/resume. Data stays in app userData, compressed and consumed once. Only the trusted renderer supplies CPU memory. No hardware connection or remote operation is replayed.
  `function registerRestartTools(registry:ToolRegistry,host:HostServices,projects:ProjectService,userData:string,pip:ReturnType<typeof registerPipTools>):void`

### apps/desktop/src/main/secrets.ts

- **SecretStore** (interface) — Encrypted key/value store for API keys and tokens. \`set\` and \`get\` throw \`secret\_storage\_unavailable\` when OS encryption is missing (or only Linux's plaintext \`basic\_text\` backend exists); \`list\` returns names only.
  `interface SecretStore`

- **createSecretStore** (function) — Open the secret store kept in \`file\` (JSON of name → base64 safeStorage ciphertext, written atomically via a temp file + rename with mode 0600; loaded lazily and cached). Secret names must match \`\[A-Za-z0-9.\_:-\]{1,120}\` (else \`invalid\_input\`). A value that no longer decrypts (e.g. after an OS account change) reads as \`undefined\`.
  `function createSecretStore(file: string): SecretStore`

### apps/desktop/src/main/security.ts

- **APP\_SCHEME** (const) — Privileged custom URL scheme the bundled renderer is served from (standard, secure, fetch- and stream-capable).
  `const APP_SCHEME`

- **APP\_ORIGIN** (const) — The only origin the renderer may load or navigate to in a packaged build (\`fm1box://app\`).
  `const APP_ORIGIN`

- **DEV\_URL** (const) — Vite dev-server URL from \`ELECTRON\_RENDERER\_URL\`, or null. Honoured only while \`app.isPackaged\` is false: a packaged build never trusts it, even if the variable is set.
  `const DEV_URL`

- **CSP** (const) — Content-Security-Policy sent with every \`fm1box://app\` response: same-origin scripts only (plus \`wasm-unsafe-eval\` for the DSP/emulator WebAssembly), no remote connections (\`connect-src 'self'\`), no plugins, forms, framing or \`\<base\>\` rewriting. Inline styles are allowed for React style props.
  `const CSP`

- **registerAppScheme** (function) — Must run before app \`ready\`.
  `function registerAppScheme(): void`

- **isAppUrl** (function) — True when \`url\` belongs to the app itself: \`fm1box://app\` or a path under it, or (unpackaged dev builds only) the dev server's origin. Used to gate navigation, redirects and permission requests; null, empty and unparsable URLs are rejected.
  `function isAppUrl(url: string | undefined | null): boolean`

- **installAppProtocol** (function) — Serve the bundled renderer from fm1box://app/ with security headers.
  `function installAppProtocol(rendererDir: string): void`

- **hardenSession** (function) — Lock down the default session: permissions and renderer-initiated network access.
  `function hardenSession(): void`

- **hardenWebContents** (function) — Deny navigation away from the app, new windows, and webviews.
  `function hardenWebContents(wc: WebContents): void`

- **registerIsolatedSession** (function) — Register main-owned hardening for a dedicated remote session before creating its window. Never use the privileged default session.
  `function registerIsolatedSession(ses: Session, harden: (wc: WebContents) => void): void`

- **hardenApp** (function) — Harden every WebContents at creation; explicitly registered isolated browser sessions use their own remote-page policy. All others retain app-only navigation.
  `function hardenApp(): void`

- **SECURE\_WEB\_PREFERENCES** (const) — \`webPreferences\` for every BrowserWindow: context isolation and the Chromium sandbox on, no Node.js in the renderer, workers or subframes, web security on, no insecure content, no \`\<webview\>\`. The renderer reaches privileged code only through the preload bridge.
  `const SECURE_WEB_PREFERENCES`

- **BrowserWindow** (type) — Electron's BrowserWindow type, re-exported so main-process modules can type windows without importing electron directly.
  `type BrowserWindow`

### apps/desktop/src/main/selftest.ts

- **SelfTestCheck** (interface) — One entry of the self-test report: outcome, duration in ms, optional detail data and the error message of a failure.
  `interface SelfTestCheck`

- **selfTestTarget** (function) — Path requested on the command line or in the environment, or null when no self-test was asked for.
  `function selfTestTarget(argv: string[] = process.argv, env: NodeJS.ProcessEnv = process.env): string | null`

- **runSelfTest** (function) — Run the checks and exit the app.
  `async function runSelfTest(registry: ToolRegistry, getWindow: () => BrowserWindow | null, out: string): Promise<never>`

### apps/desktop/src/main/services.ts

- **ServiceContext** (interface) — Main-process wiring handed to {@link registerServices}: the tool registry, project service, bridge emitter, scoped log, the live (mutable) policy settings object, user-data directory, the main window, and hooks through which the runtime package takes over policy, the workspace directory and quit-time cleanup.
  `interface ServiceContext`

- **registerServices** (function) — Register the app-level tools (\`app.info\`, \`tools.list\`, \`renderer.reply\`, \`hardware.profile\`, \`policy.get\`, \`policy.set\`) and wire every package's tools. A package that fails to load is logged and skipped, never fatal. Network: until the runtime package is up, requests go through the built-in offline/LAN gateway (audited to \`\<userData\>/logs/net-audit.jsonl\`); afterwards through the runtime's audited gateway. \`policy.set\` needs the \`secrets\` permission, so the assistant can never change offline/LAN mode. Renderer-service calls time out after 30 s by default (\`timeout\`) and fail with \`renderer\_unavailable\` without a window. Test-only \`e2e.fakeFlash\` is registered only when \`FM1BOX\_E2E=1\` in unpackaged builds.
  `async function registerServices(ctx: ServiceContext): Promise<HostServices>`

### apps/desktop/src/main/source-presentation.ts

- **SOURCE\_PRESENTATION\_VERSION** (const) — Presentation adapter version; old temporary/saved templates can be enriched without replacing edits.
  `const SOURCE_PRESENTATION_VERSION`

- **SourcePresentation** (interface) — Evidence-backed additions; reconstructed widgets are study layouts, not native execution adapters.
  `interface SourcePresentation`

- **sourcePresentation** (function) — Build study pages from explicit page tables and named sound modules from Bodhi's documented implementation. Existing IDs are preserved, so repeating enrichment never overwrites user edits. Generic page tables retain their literal names and parameter references; geometry is explicitly a study layout. Bodhi's four-control page geometry is supported only when its source contract matches. Missing/dynamic tables are not invented.
  `function sourcePresentation(project:Project,files:Record<string,string>,firmwareId:string):SourcePresentation`

### apps/desktop/src/main/template-library.ts

- **parseFirmwareLink** (function) — Normalize only supported source/catalogue links; reject credentials and unrelated domains.
  `function parseFirmwareLink(link:string):`

- **collectTemplateSource** (function) — Copy bounded text data only, without following links or running project tools.
  `async function collectTemplateSource(root:string)`

- **registerTemplateLibrary** (function) — _undocumented_
  `function registerTemplateLibrary(registry:ToolRegistry,host:HostServices,hub:HubService|null)`

### apps/desktop/src/main/testing.ts

- **TestSpec** (const) — Schema of a project test script: 1–50 steps, each a tool call with an input (\`"$name"\` strings are replaced by values saved from earlier steps), assertions on the result (or an expected error code for negative tests) and values to save; plus the purpose and a suspected-cause hint used in failure reports.
  `const TestSpec`

- **StepOutcome** (interface) — Result of one test step: the tool, whether every assertion held, its duration (ms) and each failed assertion.
  `interface StepOutcome`

- **FailureDetail** (interface) — One failed expectation: what was expected, the actual value (JSON, truncated), and where (tool → result path).
  `interface FailureDetail`

- **TestOutcome** (interface) — Outcome of one project test. FAIL = a step's call or assertion failed (or the step used a tool not allowed in tests); BLOCKED = a step needs a tool that is not installed. Steps stop at the first failing one.
  `interface TestOutcome`

- **registerTestingTools** (function) — Register \`tests.list\`, \`tests.add\`, \`tests.remove\`, \`tests.run\`, \`tests.lastReport\` and \`evidence.collect\`. Test steps run with the assistant's permissions (\`source: 'agent'\`), so anything that needs approval still asks the operator; flashing, restore, project open/close/create/import, nested test runs, \`policy.set\` and \`renderer.reply\` are refused inside tests. \`tests.run\` writes \`reports/test-report.json\`; \`evidence.collect\` writes \`reports/evidence-\<timestamp\>.json\` (environment, project identity, git commit, tests, budget, build, device status where those tools exist). Errors: \`not\_found\` (no such test / no matching tests / no report).
  `function registerTestingTools(registry: ToolRegistry, host: HostServices, env: { appVersion: string }): void`

### apps/desktop/src/main/window-state.ts

- **WindowState** (interface) — _undocumented_
  `interface WindowState`

- **loadWindowState** (function) — Load the saved state, or null when there is none or it no longer fits any connected display.
  `function loadWindowState(file: string, min: { width: number; height: number }): WindowState | null`

- **trackWindowState** (function) — Save the window's state on move / resize / maximize (debounced) and right before it closes.
  `function trackWindowState(win: BrowserWindow, file: string): void`

### apps/desktop/src/renderer/src/App.tsx

- **App** (function) — Root component: title bar, then the boot screen (until the project mirror connects), the dock (project open) or the welcome screen, the resource bar, and the global hosts (dialogs, palette, approvals, context menu, toasts, save-state tracking, global shortcuts). Opens the setup wizard on first run and records first-render timings in \`window.\_\_fm1boxPerf\` for the e2e report.
  `function App()`

### apps/desktop/src/renderer/src/MusicWorkbench.tsx

- **registerMusicUi** (function) — Keep media import available from the File menu before a project is saved.
  `function registerMusicUi()`

### apps/desktop/src/renderer/src/panels/HistoryPanel.tsx

- **HistoryPanel** (function) — Panel \`shell.history\`: the last 200 undo steps (label, source badge for assistant/system changes, time), refreshed 120 ms after changes while visible. Clicking a row undoes every later step one by one; the toolbar has undo / redo.
  `function HistoryPanel()`

### apps/desktop/src/renderer/src/panels/Inspector.tsx

- **InspectorPanel** (function) — Panel \`shell.inspector\`: the inspector registered for the current selection focus, or the built-in fallback editors (project, screen, instrument, graph, motion, asset). Every edit is one undoable command. The header's "Project" button returns to the project properties.
  `function InspectorPanel()`

### apps/desktop/src/renderer/src/panels/LogPanel.tsx

- **LogPanel** (function) — Panel \`shell.log\`: the application log with level toggles (debug hidden by default) and per-level counts, a scope filter, a text filter, follow-tail (turns off when you scroll up), copy and clear. At most the newest 600 matching lines are rendered; copy includes every matching line.
  `function LogPanel()`

### apps/desktop/src/renderer/src/panels/Navigator.tsx

- **navigatorApi** (const) — Imperative access to the mounted navigator for the shell's Edit commands (F2 rename, Mod+D duplicate, Delete, Alt+Up/Down move screen). Every method is a no-op (or null/false) while no navigator is mounted.
  `const navigatorApi`

- **NavigatorPanel** (function) — Panel \`shell.navigator\` ("Project"): a tree of the project's screens, instruments, DSP graphs, motions, assets and firmware references. Selecting a node selects the entity for the editors and inspector; activating it switches to its workspace; the context menu and shortcuts rename, duplicate, delete and reorder screens (drag or Alt+Up/Down). Each group has an "Add" button for kinds that can be created here.
  `function NavigatorPanel()`

### apps/desktop/src/renderer/src/panels/TerminalPanel.tsx

- **TerminalPanel** (function) — Poll bounded reports while visible, run explicit PowerShell or typed tools, and export local evidence. Commands never execute automatically on selection/paste.
  `function TerminalPanel()`

### apps/desktop/src/renderer/src/pip-state.ts

- **usePip** (const) — _undocumented_
  `const usePip`

- **registerPipUi** (function) — Connect main-owned window changes and the View menu command to the existing renderer.
  `function registerPipUi()`

### apps/desktop/src/renderer/src/registry.ts

- **FeatureEntry** (type) — One pluggable feature package: its name (also the \`data-fm-pkg\` of its stylesheet), its \`register\<Pkg\>Ui\` function and optional CSS text.
  `type FeatureEntry`

- **FEATURE\_UI** (const) — The feature packages the shell loads, in registration order (every feature package is plugged in).
  `const FEATURE_UI: readonly FeatureEntry[]`

- **FeatureRegistration** (interface) — Result of registering one feature package; \`error\` is the message when it threw and was skipped.
  `interface FeatureRegistration`

- **injectPackageCss** (function) — Inject a package stylesheet once. Re-registration (hot reload) replaces the text instead of adding a second element.
  `function injectPackageCss(name: string, css: string): void`

- **registerFeatures** (function) — Register every feature UI. One broken package can never blank the app: it is logged and skipped.
  `function registerFeatures(entries: readonly FeatureEntry[] = FEATURE_UI): FeatureRegistration[]`

### apps/desktop/src/renderer/src/restart-scene.ts

- **registerRestartUi** (function) — Register capture/cancel/restore before startup consumes the one-shot checkpoint. CPU restoration never sends hardware MIDI.
  `function registerRestartUi():void`

- **resumeRestartUi** (function) — Resume only a deliberately prepared rebuild scene; ordinary launches continue to use the welcome page.
  `async function resumeRestartUi():Promise<void>`

### apps/desktop/src/renderer/src/shell/AppMenu.tsx

- **useAppOverlay** (const) — Which app-menu overlay is open.
  `const useAppOverlay`

- **AppMenu** (const) — The top-left fBox icon button (with the wordmark) and its overlays.
  `const AppMenu`

### apps/desktop/src/renderer/src/shell/ApprovalHost.tsx

- **ApprovalHost** (function) — Queues \`approval:request\` events and shows them one at a time as a modal (tool, caller, permissions, summary, raw input). Deny / Esc / closing all deny; the backdrop does not close it. A request still open after 10 minutes is dropped with a warning, matching the main process, which has denied it by then. Every decision is written to the Log panel. Mounted once at the app root.
  `function ApprovalHost()`

### apps/desktop/src/renderer/src/shell/CommandPalette.tsx

- **CommandPalette** (function) — The command palette, shown while \`useShell().paletteOpen\` is set (Mod+K / Mod+Shift+P toggles it). Lists enabled commands, "Show panel" for every registered panel (when the dock is mounted) and every feature dialog, fuzzy-filtered; Up/Down move, Enter runs, Esc or Mod+K closes. The chosen action runs after the palette has closed.
  `function CommandPalette()`

### apps/desktop/src/renderer/src/shell/CustomerCopy.tsx

- **CustomerCopyDialog** (function) — Dialog \`shell.customerCopy\`: previews the customer copy (\`app.customerCopy.plan\`: platforms included or unavailable with the reason, docs, manifest, deliberate exclusions, warnings), lets the operator add workspace projects as examples, and exports with live progress and Cancel — either into the workspace exports folder or to a location chosen in the native save dialog. Shows the path, size and SHA-256 afterwards.
  `function CustomerCopyDialog()`

- **registerCustomerCopy** (function) — Register the \`shell.customerCopy\` dialog and the File menu command "Export customer copy…" that opens it.
  `function registerCustomerCopy(): void`

### apps/desktop/src/renderer/src/shell/Dialogs.tsx

- **DialogHost** (function) — Renders the dialog currently opened through \`useDialog\` in a modal (Esc / close button closes it); a dialog that throws shows an error message instead of blanking the app. Opening an unregistered id shows an error toast and closes. Registered header actions appear beside Close. Mounted once at the app root.
  `function DialogHost()`

- **ShortcutsDialog** (function) — Render the keyboard reference, including native F5 rebuild and every registered renderer shortcut.
  `function ShortcutsDialog()`

- **isSetupIncomplete** (function) — Reads the answer of \`setup.state\` without assuming more than the documented wizard shapes.
  `function isSetupIncomplete(data: unknown): boolean | null`

- **openSetupIfNeeded** (function) — First run: if the setup wizard dialog is registered and \`setup.state\` reports setup incomplete, open it.
  `async function openSetupIfNeeded(): Promise<void>`

### apps/desktop/src/renderer/src/shell/RequestDialog.tsx

- **pickRequestTarget** (function) — Capture one clicked UI target without activating it. Escape cancels picking.
  `function pickRequestTarget()`

- **RequestDialog** (function) — _undocumented_
  `function RequestDialog()`

### apps/desktop/src/renderer/src/shell/ResourceBar.tsx

- **ResourceBar** (const) — The always-visible footer: the budget package's resource bar when registered, otherwise a "not measured" note plus the target profile's display, flash, RAM and sample-rate limits with their confidence badges.
  `const ResourceBar`

### apps/desktop/src/renderer/src/shell/Splash.tsx

- **FmLogo** (function) — The fBox mark: a stylised FM-1 (screen, encoders, keys).
  `function FmLogo({ size = 18, title }: { size?: number; title?: string })`

- **SplashScreen** (function) — Splash content. \`overlay\` covers the whole window and is dismissed by a click or Escape.
  `function SplashScreen({ mode, error, onDismiss }: { mode: 'boot' | 'overlay'; error?: string | null; onDismiss?: () => void })`

### apps/desktop/src/renderer/src/shell/StatusArea.tsx

- **StatusArea** (const) — The title-bar status chips: feature status items, then models, device, services and strict offline — each only when its tool is registered. The offline chip opens a menu that switches strict-offline mode through \`policy.set\` (an operator-only tool). The tool list is re-read whenever the window regains focus.
  `const StatusArea`

### apps/desktop/src/renderer/src/shell/TitleBar.tsx

- **TitleBar** (const) — Show project-only controls conditionally; keep application volume, menus, status and settings available on Welcome and across workspaces.
  `const TitleBar`

### apps/desktop/src/renderer/src/shell/Welcome.tsx

- **Welcome** (function) — Welcome screen: shown when no project is open, and on demand from the app-icon menu (\`overlay\`, inside a dialog, also while a project is open; \`onDone\` closes it after a project was created or opened).
  `function Welcome({ overlay, onDone }: { overlay?: boolean; onDone?: () => void } = {})`

- **NewProjectDialog** (function) — Dialog "shell.newProject".
  `function NewProjectDialog()`

- **OpenProjectDialog** (function) — Dialog "shell.openProject".
  `function OpenProjectDialog()`

- **BootScreen** (function) — Start-up screen: the splash screen until the shell is ready (or the connection error).
  `function BootScreen({ error }: { error: string | null })`

### apps/desktop/src/renderer/src/shell/builtins.tsx

- **registerShellUi** (function) — Register the shell's panels (Project navigator, Inspector, History, Log — shown in every workspace) and its dialogs (new / open project, keyboard shortcuts). Call once at startup.
  `function registerShellUi(): void`

### apps/desktop/src/renderer/src/shell/commands.ts

- **FLASH\_DIALOG\_ID** (const) — Dialog id of the one-click flash dialog (registered by @fm1box/bridge/ui as \`FLASH\_DIALOG\`).
  `const FLASH_DIALOG_ID`

- **registerShellCommands** (function) — Register the shell commands with their shortcuts (Mod = Ctrl, or Cmd on macOS): File (new Mod+N, open Mod+O, save Mod+S, close, flash firmware Mod+Shift+F, settings Mod+,, customer copy), Edit (undo Mod+Z, redo Mod+Shift+Z / Mod+Y, rename F2, duplicate Mod+D, delete Delete, move screen Alt+Up/Down), View (palette Mod+K / Mod+Shift+P, workspaces Mod+1..7, reset layout) and Help (shortcuts Mod+/ or ?, setup wizard). Call once at startup.
  `function registerShellCommands(): void`

### apps/desktop/src/renderer/src/shell/dock.tsx

- **PLACEHOLDER\_PANEL** (const) — Shell-internal stand-in for the center area when no editor panel is registered for a workspace.
  `const PLACEHOLDER_PANEL`

- **panelsForWorkspace** (function) — Registered panels that belong in workspace \`ws\` (\`workspaces: '\*'\` or listing \`ws\`), in registration order.
  `function panelsForWorkspace(ws: WorkspaceId): PanelDef[]`

- **dock** (const) — The single dock controller. \`loadWorkspace\` restores the saved arrangement of a workspace (localStorage \`fm1box.layout.v1.\<workspace\>\`, saved 250 ms after each layout change) or builds the default one; \`resetLayout\`, \`openPanel(id)\`, \`closePanel(id)\`, \`isOpen(id)\`, \`openPanelIds()\` and \`subscribe\` serve commands and menus. All methods are no-ops while the dock is not attached (no project open).
  `const dock`

- **useOpenPanelIds** (function) — Ids of the panels currently open in the dock (re-renders when panels are added or removed).
  `function useOpenPanelIds(): string[]`

- **Dock** (function) — The dock area. Mounted only while a project is open.
  `function Dock()`

### apps/desktop/src/renderer/src/shell/logStore.ts

- **LogLevel** (type) — Severity of a log line; the Log panel filters on it.
  `type LogLevel`

- **LogEntry** (interface) — One log line: \`seq\` is a monotonically increasing id (stable React key), \`at\` an ISO timestamp, \`scope\` the emitting service/package, \`data\` optional structured detail.
  `interface LogEntry`

- **appendLog** (function) — Append a line (assigning its \`seq\`). Keeps the newest 3000 lines; subscribers are notified once per ~33 ms batch.
  `function appendLog(entry: Omit<LogEntry, 'seq'>): void`

- **clearLog** (function) — Drop every line and notify subscribers immediately (the \`seq\` counter keeps counting).
  `function clearLog(): void`

- **getLog** (function) — Current lines, oldest first. The array is replaced (never mutated) on change, so it is a valid \`useSyncExternalStore\` snapshot.
  `function getLog(): LogEntry[]`

- **subscribeLog** (function) — Subscribe to log changes (batched). Returns the unsubscribe function.
  `function subscribeLog(cb: () => void): () => void`

- **formatLogLine** (function) — Plain-text form used for copying: \`\<ISO time\> \<LEVEL\> \[scope\] message {data as JSON}\`.
  `function formatLogLine(e: LogEntry): string`

- **safeJson** (function) — \`JSON.stringify\` that never throws: circular or otherwise unserialisable values (and \`undefined\`) fall back to \`String(value)\`.
  `function safeJson(value: unknown, indent?: number): string`

### apps/desktop/src/renderer/src/shell/projectActions.ts

- **createProject** (function) — Open a temporary project; only explicit Save adds it to the workspace and Recent. Failures show a toast.
  `async function createProject(name: string, templateId?: string): Promise<boolean>`

- **openProject** (function) — Open the project at \`path\` (\`project.open\`) and record it as recent. On \`not\_found\` the stale recent entry is removed; other failures show a toast.
  `async function openProject(path: string): Promise<boolean>`

- **saveProject** (function) — Explicitly save, promoting temporary files into the workspace and updating Recent and save state. \`silent\` suppresses toasts only; this must not be called by background autosave. Returns false on failure.
  `async function saveProject(opts: { silent?: boolean } = {}): Promise<boolean>`

- **closeProject** (function) — Close the working copy without implicitly saving a temporary project into the workspace. Failures show a toast.
  `async function closeProject(): Promise<void>`

- **showNewProjectDialog** (function) — Open the "New project" dialog (\`shell.newProject\`).
  `function showNewProjectDialog(): void`

- **showOpenProjectDialog** (function) — Open the "Open project" dialog (\`shell.openProject\`: recent and workspace projects).
  `function showOpenProjectDialog(): void`

- **undoEdit** (function) — Undo the last project change (manual or assistant); ignored when no project is open.
  `function undoEdit(): void`

- **redoEdit** (function) — Redo the last undone project change; ignored when no project is open.
  `function redoEdit(): void`

- **EntityKind** (type) — Project entity kinds listed in the navigator.
  `type EntityKind`

- **EntityRef** (interface) — Reference to one project entity by kind and id.
  `interface EntityRef`

- **parseNodeId** (function) — Parse a navigator node id of the form \`\<kind\>:\<id\>\` (inverse of {@link nodeIdOf}); null for group nodes, unknown kinds or empty input.
  `function parseNodeId(nodeId: string | null | undefined): EntityRef | null`

- **nodeIdOf** (const) — Navigator tree node id for an entity: \`\<kind\>:\<id\>\`.
  `const nodeIdOf`

- **selectEntity** (function) — Select an entity in the shared selection store (what the inspector and the editors follow).
  `function selectEntity(ref: EntityRef | null): void`

- **addEntity** (function) — Create a new entity with defaults. Returns its ref, or null when that kind cannot be created here.
  `function addEntity(kind: EntityKind): EntityRef | null`

- **entityName** (function) — Display name of an entity, or null when it does not exist in \`p\` (also used as the existence check).
  `function entityName(p: Project, ref: EntityRef): string | null`

- **canRename** (const) — Whether the navigator offers Rename for this kind (everything except firmware references, whose names come from the Firmware Hub).
  `const canRename`

- **canDuplicate** (const) — Whether the navigator offers Duplicate for this kind (screens, instruments, graphs and motions).
  `const canDuplicate`

- **renameEntity** (function) — Rename an entity as one undo step. The name is trimmed; empty or unchanged names and firmware references are ignored.
  `function renameEntity(ref: EntityRef, name: string): void`

- **duplicateEntity** (function) — Copy an entity as one undo step with fresh ids and a unique "\<name\> copy" name; screens are inserted right after their source and get new widget ids, instruments get a copy of their DSP graph (and no screen links). Returns the copy's ref, or null for kinds that cannot be duplicated or a missing source.
  `function duplicateEntity(ref: EntityRef): EntityRef | null`

- **deleteEntity** (function) — Delete an entity as one undo step and clear it from the selection. Deleting a graph still used by instruments, or a motion used by flow transitions, proceeds but warns with a toast (undo restores it). Returns false when there is no project or the entity does not exist.
  `function deleteEntity(ref: EntityRef): boolean`

- **moveScreen** (function) — Move a screen one step up (-1) or down (+1), or to an absolute index.
  `function moveScreen(screenId: string, target: { delta: number } | { index: number }): void`

### apps/desktop/src/renderer/src/shell/state.ts

- **WorkspaceInfo** (interface) — A workspace tab in the title bar: id, label and the description shown as its tooltip.
  `interface WorkspaceInfo`

- **WORKSPACES** (const) — Order defines Ctrl+1..7.
  `const WORKSPACES: readonly WorkspaceInfo[]`

- **readStored** (function) — Read a JSON value from localStorage; returns \`fallback\` when missing, unparsable or storage is unavailable. The value is not validated.
  `function readStored<T>(key: string, fallback: T): T`

- **writeStored** (function) — Write a JSON value to localStorage; failures (quota, disabled storage) are ignored — the UI state then just does not persist.
  `function writeStored(key: string, value: unknown): void`

- **removeStored** (function) — Remove a localStorage key; never throws.
  `function removeStored(key: string): void`

- **RecentProject** (interface) — An entry of the recent-projects list (newest first, at most 8, persisted in localStorage); \`openedAt\` is ISO time.
  `interface RecentProject`

- **PendingApproval** (interface) — A tool call waiting for the operator's approval (shown by the ApprovalHost); \`receivedAt\` is \`Date.now()\` ms.
  `interface PendingApproval`

- **ShellState** (interface) — Shape of the shell store: boot status, active workspace, palette, save state, recent projects and the approval queue.
  `interface ShellState`

- **useShell** (const) — The shell's zustand store. Select narrowly (\`useShell((s) =\> s.dirty)\`). The active workspace and recent projects persist in localStorage; approvals are de-duplicated by id; \`setDirty\` is a no-op when nothing changed.
  `const useShell`

### apps/desktop/src/renderer/src/shell/tabWheel.ts

- **installTabWheel** (function) — Install delegated wheel navigation for current and future horizontal tab groups, including dock tabs. Vertical wheel motion scrolls the hovered overflowing strip without changing its active tab. Pixel, line and page deltas and horizontal trackpads are supported; Ctrl-wheel and vertical lists are left alone. Consumed gestures stay inside the strip, including at its ends. Returns listener cleanup.
  `function installTabWheel(root: Document = document): () => void`
