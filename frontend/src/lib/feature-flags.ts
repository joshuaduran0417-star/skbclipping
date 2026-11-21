export type FeatureFlags = Record<string, boolean>;

/** Keeps only the boolean entries of `data.flags`; any other shape yields no flags. */
export function parseFeatureFlags(data: unknown): FeatureFlags {
  if (typeof data !== "object" || data === null) return {};
  const flags = (data as { flags?: unknown }).flags;
  if (typeof flags !== "object" || flags === null || Array.isArray(flags)) return {};
  const parsed: FeatureFlags = {};
  for (const [key, value] of Object.entries(flags)) {
    if (typeof value === "boolean") parsed[key] = value;
  }
  return parsed;
}

/** True only when the flag is explicitly on. Missing, loading or malformed stays off. */
export function isFeatureOn(flags: FeatureFlags | null | undefined, key: string): boolean {
  return flags?.[key] === true;
}
