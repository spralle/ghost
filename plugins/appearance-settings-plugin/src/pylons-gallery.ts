import type { ThemeService } from "@ghost-shell/contracts/services";
import { parseResolvedPlan } from "@pylons/contracts";
import { createRuntime, createVersionOwnership, type Runtime } from "@pylons/core";

const capability = Object.freeze({ capabilityId: "ghost.appearance.loadAllThemes", contractVersion: "1.0.0" });
const authorizationId = "ghost.appearance.local";
const revision = "gallery-v1";
const plan = parseResolvedPlan({
  schemaVersion: 3,
  inventory: { schemaVersion: 3, revision, installations: [] },
  definitions: [],
  configs: [],
  provenance: { sourceId: "ghost.appearance", revision, authorizationId },
});

async function unexpected(): Promise<never> {
  throw new Error("Host-only gallery cannot admit or load extensions");
}

function galleryRuntime(service: ThemeService, isReady: () => boolean) {
  return createRuntime({
    context: { authorizationId },
    host: "browser",
    hostContractVersion: "1.0.0",
    versionOwnership: createVersionOwnership(),
    loader: { load: unexpected },
    policy: { evaluate: unexpected },
    supportedContributionKinds: [],
    securityStartupCapabilities: [],
    diagnostics: { write: ({ code }) => console.warn("[appearance-settings]", code) },
    observer: { observe: () => {} },
    clock: {
      now: () => performance.now(),
      schedule(delay, callback) {
        const timer = setTimeout(callback, delay);
        return { dispose: () => clearTimeout(timer) };
      },
    },
    bounds: { policy: 250, load: 250, activation: 250, invocation: 4000, replacement: 250, cleanup: 250 },
    hostCapabilities: [
      {
        capability,
        isReady,
        provider: {
          async invoke() {
            await service.loadAllThemes();
            return { success: true, data: null };
          },
        },
      },
    ],
  });
}

async function closeGallery(runtime: Runtime): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Gallery cleanup timed out")), 500);
  });
  try {
    // Both fences take effect synchronously; Ghost's existing load is not abortable.
    const cleanup = Promise.all([runtime.revoke(), runtime.shutdown()]);
    const results = await Promise.race([cleanup, deadline]);
    if (results.some((result) => !result.success)) console.warn("[appearance-settings] Gallery cleanup failed");
  } catch (err) {
    console.warn("[appearance-settings] Gallery cleanup failed:", err);
  } finally {
    clearTimeout(timer);
  }
}

export async function loadThemes(service: ThemeService, ready: () => boolean, signal: AbortSignal): Promise<void> {
  const isReady = () => !signal.aborted && ready();
  if (!isReady()) throw new Error("Gallery unavailable");
  if (!plan.success) throw new Error("Invalid gallery plan");
  const runtime = galleryRuntime(service, isReady);
  const close = () => void closeGallery(runtime);
  signal.addEventListener("abort", close, { once: true });
  try {
    const applied = await runtime.apply(plan.data);
    if (!applied.success) throw new Error(applied.error.code);
    if (!isReady()) throw new Error("Gallery unavailable");
    const result = await runtime.invoke(capability, null, {
      cancellation: {
        get cancelled() {
          return signal.aborted;
        },
        onCancel(listener) {
          const cancel = () => listener();
          signal.addEventListener("abort", cancel);
          return { dispose: () => signal.removeEventListener("abort", cancel) };
        },
      },
    });
    if (!result.success) throw new Error(result.error.code);
  } finally {
    signal.removeEventListener("abort", close);
    if (!signal.aborted) close();
  }
}
