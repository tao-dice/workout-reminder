// Runtime-agnostic env access. Works in the Edge Function (Deno) and in tests
// (Node/Vitest) so the same shared logic can be unit-tested without Deno.

type EnvHost = {
  Deno?: { env?: { get(k: string): string | undefined } };
  process?: { env?: Record<string, string | undefined> };
};

export function getEnv(name: string): string | undefined {
  const g = globalThis as EnvHost;
  return g.Deno?.env?.get?.(name) ?? g.process?.env?.[name];
}

/** Read a required env var or throw loudly — never fall back to a placeholder. */
export function requireEnv(name: string): string {
  const value = getEnv(name);
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}
