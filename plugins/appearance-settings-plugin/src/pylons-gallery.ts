import type { ThemeService } from "@ghost-shell/contracts/services";
import { fromAbortSignal } from "@pylons/contracts/abort";
import { createClock, invokeHostMethod } from "@pylons/core/host";

export async function loadThemes(service: ThemeService, ready: () => boolean, signal: AbortSignal): Promise<void> {
  if (signal.aborted || !ready()) throw new Error("Gallery unavailable");
  const { result, cleanup } = await invokeHostMethod({
    capability: { capabilityId: "ghost.appearance.loadAllThemes", contractVersion: "1.0.0" },
    authorizationId: "ghost.appearance.local",
    host: "browser",
    authorized: ready,
    isReady: ready,
    lifetime: fromAbortSignal(signal),
    clock: createClock(globalThis),
    invocationMs: 4000,
    cleanupMs: 500,
    method: () => service.loadAllThemes(),
  });
  if (!cleanup.success) console.warn("[appearance-settings] Gallery cleanup failed:", cleanup.error.code);
  if (!result.success) throw new Error(result.error.code);
}
