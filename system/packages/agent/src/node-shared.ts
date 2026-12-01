/** Helpers shared by the agent service (node.ts) and its tool registration (node-tools.ts). */
import { isAbsolute, relative } from 'node:path';
import { ToolFailure, fail } from '@fm1box/tools';
import { RouterError } from './routing';
import { ProviderError } from './types';

/** Ids that are safe to use as file and directory names. */
export const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Re-throw any harness error as a ToolFailure that keeps its stable code and operator hint. */
export function toFailure(err: unknown): never {
  if (err instanceof ToolFailure) throw err;
  if (err instanceof ProviderError) fail(err.code, err.message, { hint: err.hint, retryable: err.code === 'offline' });
  if (err instanceof RouterError) fail(err.code, err.message, { hint: err.hint });
  throw err;
}

/** True when `path` is `root` or lies beneath it. */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}
