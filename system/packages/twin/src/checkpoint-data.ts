/** Internal restart data: copy scalar/array fields, never callbacks or object references. */
export type CheckpointData = Record<string, number | boolean | string | null | ArrayBufferView>;

/** Copy owned scalar and typed-array fields except explicitly excluded references. Allocates only at restart. */
export function captureData(value: object, omit: string[] = []): CheckpointData {
  const result: CheckpointData = {};
  for (const [key, item] of Object.entries(value)) {
    if (omit.includes(key) || typeof item === 'function') continue;
    if (item === null || ['number', 'boolean', 'string'].includes(typeof item) || ArrayBuffer.isView(item)) result[key] = structuredClone(item);
  }
  return result;
}

/** Restore only existing data fields with matching scalar/array types; reject incompatible restart schemas. */
export function restoreData(target: object, data: CheckpointData): void {
  const fields = target as Record<string, unknown>;
  for (const [key, value] of Object.entries(data)) {
    if (!Object.hasOwn(fields, key) || key === '__proto__') throw Error(`Unknown checkpoint field: ${key}`);
    const old = fields[key];
    if (ArrayBuffer.isView(old)) {
      if (!ArrayBuffer.isView(value) || old.constructor !== value.constructor) throw Error(`Invalid checkpoint array: ${key}`);
    } else if (old !== null && typeof old !== typeof value) throw Error(`Invalid checkpoint value: ${key}`);
    fields[key] = structuredClone(value);
  }
}
