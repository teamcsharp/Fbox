/**
 * Structural, invertible edit operations over the project document.
 *
 * Every change to a project — manual drag, inspector edit, agent tool — is a list of Ops. Applying ops is
 * a pure function with structural sharing (untouched subtrees keep identity, so React re-renders stay
 * cheap) and returns the inverse ops used by undo.
 */

/** One step of a {@link Path}: an object key (string) or an array index (number). */
export type PathSeg = string | number;
/** Location inside the project document, from the root (e.g. `['screens', 2, 'widgets', 0, 'x']`). The empty path is the root. */
export type Path = readonly PathSeg[];

/**
 * One structural edit. Every op has an exact inverse (returned by {@link applyOp}); indices are validated
 * against the current array length and an out-of-range index throws {@link OpError}.
 */
export type Op =
  /** Set (or with `value: undefined`, delete) an object key or array element. */
  | { op: 'set'; path: Path; value: unknown }
  /** Insert into the array at `path` at `index` (index === length appends). */
  | { op: 'insert'; path: Path; index: number; value: unknown }
  /** Remove the element at `index` from the array at `path`. */
  | { op: 'remove'; path: Path; index: number }
  /** Move an element within the array at `path`. */
  | { op: 'move'; path: Path; from: number; to: number };

/** Thrown when an op cannot be applied (missing path, wrong container type, index out of range, root set); carries the offending `op`. */
export class OpError extends Error {
  constructor(message: string, readonly op: Op) {
    super(message);
    this.name = 'OpError';
  }
}

/** Read the value at `path`; returns `undefined` (never throws) when any segment along the way is missing. */
function getIn(root: unknown, path: Path): unknown {
  let cur: any = root;
  for (const seg of path) {
    if (cur == null) return undefined;
    cur = cur[seg as any];
  }
  return cur;
}

function updateIn(root: any, path: Path, depth: number, fn: (target: any) => any, op: Op): any {
  if (depth === path.length) return fn(root);
  const seg = path[depth]!;
  if (root == null || typeof root !== 'object') {
    throw new OpError(`path ${JSON.stringify(path)} does not exist (stopped at segment ${depth})`, op);
  }
  const child = (root as any)[seg as any];
  const next = updateIn(child, path, depth + 1, fn, op);
  if (next === child) return root;
  if (Array.isArray(root)) {
    const copy = root.slice();
    copy[seg as number] = next;
    return copy;
  }
  return { ...root, [seg]: next };
}

/**
 * Apply one op; returns the new document and the op that undoes it. Pure: the input is never mutated and
 * untouched subtrees keep their identity. Throws {@link OpError} on an invalid op. `set` with `value: undefined`
 * deletes an object key (a no-op if absent) but is rejected for array elements (use `remove`).
 */
export function applyOp<T>(doc: T, op: Op): { doc: T; inverse: Op } {
  switch (op.op) {
    case 'set': {
      if (op.path.length === 0) throw new OpError('cannot set the document root', op);
      const parentPath = op.path.slice(0, -1);
      const key = op.path[op.path.length - 1]!;
      const previous = getIn(doc, op.path);
      const next = updateIn(doc, parentPath, 0, (parent) => {
        if (parent == null || typeof parent !== 'object') throw new OpError('parent is not a container', op);
        if (Array.isArray(parent)) {
          if (typeof key !== 'number' || key < 0 || key >= parent.length) throw new OpError('array index out of range', op);
          if (op.value === undefined) throw new OpError('use remove to delete array elements', op);
          const copy = parent.slice();
          copy[key] = op.value;
          return copy;
        }
        if (op.value === undefined) {
          if (!(key in parent)) return parent;
          const { [key as string]: _drop, ...rest } = parent;
          return rest;
        }
        return { ...parent, [key]: op.value };
      }, op);
      return { doc: next, inverse: { op: 'set', path: op.path, value: previous } };
    }
    case 'insert': {
      const next = updateIn(doc, op.path, 0, (arr) => {
        if (!Array.isArray(arr)) throw new OpError('insert target is not an array', op);
        if (op.index < 0 || op.index > arr.length) throw new OpError('insert index out of range', op);
        const copy = arr.slice();
        copy.splice(op.index, 0, op.value);
        return copy;
      }, op);
      return { doc: next, inverse: { op: 'remove', path: op.path, index: op.index } };
    }
    case 'remove': {
      let removed: unknown;
      const next = updateIn(doc, op.path, 0, (arr) => {
        if (!Array.isArray(arr)) throw new OpError('remove target is not an array', op);
        if (op.index < 0 || op.index >= arr.length) throw new OpError('remove index out of range', op);
        const copy = arr.slice();
        [removed] = copy.splice(op.index, 1);
        return copy;
      }, op);
      return { doc: next, inverse: { op: 'insert', path: op.path, index: op.index, value: removed } };
    }
    case 'move': {
      const next = updateIn(doc, op.path, 0, (arr) => {
        if (!Array.isArray(arr)) throw new OpError('move target is not an array', op);
        if (op.from < 0 || op.from >= arr.length || op.to < 0 || op.to >= arr.length) throw new OpError('move index out of range', op);
        const copy = arr.slice();
        const [item] = copy.splice(op.from, 1);
        copy.splice(op.to, 0, item);
        return copy;
      }, op);
      return { doc: next, inverse: { op: 'move', path: op.path, from: op.to, to: op.from } };
    }
  }
}

/**
 * Apply ops in order. On failure nothing is applied (the input document is immutable) and the
 * {@link OpError} propagates. `inverse` is already reversed: applying it in order undoes the whole list.
 */
export function applyOps<T>(doc: T, ops: readonly Op[]): { doc: T; inverse: Op[] } {
  let cur = doc;
  const inverse: Op[] = [];
  for (const op of ops) {
    const r = applyOp(cur, op);
    cur = r.doc;
    inverse.unshift(r.inverse);
  }
  return { doc: cur, inverse };
}

export { getIn };
