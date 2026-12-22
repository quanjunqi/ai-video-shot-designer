/** JSONB may reorder object keys on readback; array order and values remain significant. */
export function planningJsonKey(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item);
}

/** Also accepts previously saved, non-canonical keys without rewriting model results. */
export function samePlanningJsonKey(left: string | undefined, right: string): boolean {
  if (!left) return false;
  try { return planningJsonKey(JSON.parse(left)) === planningJsonKey(JSON.parse(right)); }
  catch { return false; }
}
