/**
 * Reversible feature switch for DebrisWatch Re-entry & Ground Exposure analysis.
 * Set VITE_ENABLE_REENTRY=false at build time or toggle via runtime storage flag to disable cleanly.
 */
export function isReentryFeatureEnabled(): boolean {
  const envFlag = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_ENABLE_REENTRY;
  if (envFlag === "false") return false;
  if (typeof window !== "undefined") {
    try {
      if (window.localStorage.getItem("debriswatch:disable_reentry") === "1") return false;
    } catch {
      // Ignore storage access restriction in restricted contexts
    }
  }
  return true;
}
