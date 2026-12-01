/**
 * @fm1box/agent — embedded small-model agent harness (pure part).
 * Providers, role routing, tool-call strategies, the plan → act → verify session loop and retrieval.
 * No node:, DOM or Electron imports here; the main-process service lives in ./node.
 */
/** Package name, used by the app to identify this module in diagnostics and the generated reference. */
export const PACKAGE = '@fm1box/agent';

export * from './types';
export { classifyHost, permissionForUrl, normalizeBaseUrl, compareVersions, percentile, type HostScope } from './http';
export { OllamaProvider, MIN_OLLAMA_VERSION, type OllamaProviderOptions } from './providers/ollama';
export { OpenAICompatProvider, detectServer, type OpenAICompatProviderOptions, type DetectResult, type DetectOptions } from './providers/openai-compat';
export { ModelRouter, RouterError, type RouterOptions, type RouterEvent, type Lease, type BenchmarkResult } from './routing';
export {
  DESCRIBE_TOOL, buildCatalog, routeFamilies, compactSchema, toolSignature, envelopeSchema, extractJson, parseEnvelope, coerceArgs,
  checkCall, wrapToolOutput, wireName, resolveToolName, runModelTurn,
  type ToolMode, type ToolView, type ToolResolver, type FormatLevel, type Envelope, type ValidatedCall, type CallCheck,
  type TurnParams, type TurnOutcome,
} from './strategy';
export {
  AgentSession, DEFAULT_SESSION_OPTIONS, compactHistory, estimateTokens, newTaskId,
  type TaskStatus, type TaskRecord, type PlanStep, type ToolCallEntry, type EvidenceRef, type Checkpoint, type Blocker, type TaskMetrics,
  type AgentEvent, type TaskStore, type ToolInvoker, type ModelLease, type SessionDeps, type SessionOptions,
} from './session';
export { DocIndex, chunkText, hashText, tokenize, type DocChunk, type SearchHit, type SearchOptions, type IndexSnapshot } from './retrieval';
export {
  FM1BOX_SYSTEM_PROMPT, FAMILY_KEYWORDS, routeDomainFamilies, routeForSession, DEFAULT_RECIPE_BINDINGS, RecipeRun, recipeTools, fixBuildError,
  parseDiagnostics, deterministicFix, proposePatchWithModel, starterLayout, SYNTH_STYLES,
  type RecipeCapability, type RecipeBindings, type RecipeStep, type RecipeResult, type RecipeRegistry, type RecipeDeps, type BuildDiagnostic,
  type PatchRequest, type PatchProposal, type SynthStyle,
} from './domain';
export {
  ImageLayout, ImageLayoutWidget, IMAGE_LAYOUT_REFERENCE, IMAGE_LAYOUT_TYPES, imageLayoutJsonSchema, normalizeImageLayout, validateImageLayout,
  toCanvasLayoutSpec, suggestedBindings, extractLayoutFromImage, LayoutExtractionError, type ExtractLayoutParams,
} from './vision';
export { MAX_IMAGE_BYTES, inspectImage, type ImageInfo } from './image-info';
export type { TaskAttachment } from './session';
