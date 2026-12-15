// Standalone Bun process: source aliases and offline guards must not leak into other tests.
import { mock } from "bun:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const pilot = process.argv[2] === "pilot";
assert.equal(Bun.version, "1.2.21");
assert.equal(__GHOST_PYLONS_APPEARANCE__, pilot);
const offline = () => {
  throw new Error("Remote federation forbidden");
};
mock.module("@ghost-shell/federation", () => ({
  createShellFederationRuntime: offline,
  isModuleFederationRuntimeInstance: offline,
}));
for (const pkg of [
  "contracts",
  "contracts/parts",
  "contracts/plugin",
  "contracts/theme",
  "contracts/services",
  "theme",
  "plugin-system",
]) {
  const [name, entry = "index"] = pkg.split("/");
  const file = `${import.meta.dir}/../../../packages/${name === "contracts" ? "plugin-contracts" : name}/src/${entry}.ts`;
  mock.module(`@ghost-shell/${pkg}`, () => import(file));
}
const win = new Window({
  url: "http://127.0.0.1/",
  settings: {
    disableJavaScriptEvaluation: true,
    disableCSSFileLoading: true,
    disableIframePageLoading: true,
    disableJavaScriptFileLoading: true,
  },
});
win.SyntaxError ??= SyntaxError;
const requests = [];
globalThis.fetch = win.fetch = async (url) => {
  requests.push(url);
  throw new Error("Offline");
};
Object.assign(globalThis, { window: win, document: win.document, IntersectionObserver: win.IntersectionObserver });

const { createShellPluginRegistry } = await import("../../../packages/shell/src/plugin-registry.ts");
const { createThemeRegistry } = await import("../../../packages/shell/src/theme-registry.ts");
const { registerThemeServiceCapability, THEME_SERVICE_PLUGIN_ID } = await import(
  "../../../packages/shell/src/theme-service-registration.ts"
);
const { pluginContract: defaults } = await import("../../theme-default-plugin/src/plugin-contract-expose.ts");
const { pluginContract: appearance } = await import("../src/plugin-contract-expose.ts");
const { parts } = await import("../src/plugin-parts.ts");
const { THEME_SERVICE_ID } = await import("../../../packages/plugin-contracts/src/index.ts");
const registry = createShellPluginRegistry({
  pluginLoader: {
    name: "offline",
    loadPluginContract: offline,
    loadPluginComponents: offline,
    loadPluginServices: offline,
  },
});
registry.registerManifestDescriptors("local", []);
registry.registerBuiltinPlugin(defaults);
const themes = createThemeRegistry({ pluginRegistry: registry });
themes.discoverThemes();
themes.applyInitialTheme();
registerThemeServiceCapability(registry, themes);
registry.registerBuiltinPlugin(appearance, {}, { parts });
const provider = registry.getSnapshot().plugins.find((plugin) => plugin.id === THEME_SERVICE_PLUGIN_ID);
assert.equal(provider.lifecycle.state, "active");
const service = registry.getService(THEME_SERVICE_ID);
assert.ok(service);
assert.equal(await registry.resolveServiceCapability(appearance.manifest.id, THEME_SERVICE_ID), service);

const target = document.createElement("main");
document.body.append(target);
const q = (selector) => target.querySelector(selector);
const panel = () => q(".appearance-panel");
const mount = (services = registry) =>
  parts["ghost.shell.appearance"].mount(target, { runtime: { services, registry } });
const original = themes.loadAllThemes.bind(themes);
let calls = 0;
themes.loadAllThemes = () => {
  calls++;
  return original();
};

async function until(condition, limit = 1000) {
  const deadline = performance.now() + limit;
  while (!condition()) {
    assert.ok(performance.now() < deadline, "Expected gallery transition");
    await Bun.sleep(5);
  }
}

async function interactions() {
  const opening = mount();
  const initial = panel();
  assert.ok(initial);
  assert.equal(calls, pilot ? 0 : 1);
  const part = await opening;
  await until(() => panel() !== initial);
  assert.equal(calls, 1);
  assert.equal(q(".appearance-panel h2").textContent, "Appearance");
  assert.equal(target.querySelectorAll(".appearance-theme-row").length, 5);
  const css = () => document.getElementById("ghost-theme-derived-variables").textContent;
  assert.match(css(), /#14161a/);
  const second = target.querySelectorAll(".appearance-theme-row")[1];
  second.querySelector(".theme-swatch-toggle").click();
  assert.ok(q(".theme-swatch"));
  second.click();
  assert.equal(themes.getActiveThemeId(), "ghost.theme.tokyo-night");
  assert.equal(q(".appearance-theme-row.is-active").getAttribute("aria-pressed"), "true");
  assert.match(css(), /#1a1b26/);
  assert.equal(
    JSON.parse(win.localStorage.getItem("ghost-shell-theme-preference")).themeId,
    service.getActiveThemeId(),
  );
  q('.appearance-bg-shimmer[data-bg-index="1"]').click();
  assert.equal(service.getActiveBackground().index, 1);
  q(".appearance-input").value = "http://127.0.0.1/fixture.png";
  q(".appearance-select").value = "tile";
  q(".appearance-btn-primary").click();
  assert.equal(themes.getActiveBackground().source, "custom");
  assert.equal(document.getElementById("ghost-theme-background").style.backgroundRepeat, "repeat");
  q(".appearance-btn").click();
  assert.equal(service.getActiveBackground().index, 0);
  part.unmount();
  assert.equal(target.innerHTML, "");
  const again = await mount();
  await until(() => calls === 2);
  assert.equal(q(".is-active .appearance-theme-name").textContent, "Tokyo Night");
  q(".appearance-theme-row").dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter" }));
  assert.equal(themes.getActiveThemeId(), "ghost.theme.default.dark");
  again.unmount();
}

async function earlyClose(services) {
  const part = await mount(services);
  part.unmount();
  const { loadThemes } = await import("../src/pylons-gallery.ts");
  const controller = new AbortController();
  const applying = loadThemes(services.getService(THEME_SERVICE_ID), () => true, controller.signal);
  controller.abort();
  await assert.rejects(applying);
  assert.equal(target.innerHTML, "");
}

async function lifecycle() {
  const missing = await mount({ getService: () => null });
  assert.ok(q(".appearance-unavailable"));
  missing.unmount();
  assert.equal(calls, 2);
  const pending = Promise.withResolvers();
  let loads = 0;
  const delayed = {
    ...service,
    loadAllThemes: () => {
      loads++;
      return pending.promise;
    },
  };
  let current = delayed;
  const services = { getService: (id) => (id === THEME_SERVICE_ID ? current : null) };
  if (pilot) {
    await earlyClose(services);
    const opening = mount(services);
    current = null;
    const stale = await opening;
    await Bun.sleep(25);
    assert.equal(loads, 0);
    stale.unmount();
    current = delayed;
  }
  const old = await mount(services);
  await until(() => loads === 1);
  old.unmount();
  const reopened = await mount();
  const initial = panel();
  await until(() => panel() !== initial);
  const fresh = panel();
  pending.resolve();
  await Bun.sleep(25);
  assert.equal(panel(), fresh);
  assert.equal(loads, 1);
  reopened.unmount();
  assert.equal(target.innerHTML, "");
}

async function failure(mode) {
  const pending = Promise.withResolvers();
  let loads = 0;
  let current = {
    ...service,
    loadAllThemes: async () => {
      loads++;
      if (mode === "error") throw new Error("fixture");
      await pending.promise;
    },
  };
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const part = await mount({ getService: (id) => (id === THEME_SERVICE_ID ? current : null) });
    const initial = panel();
    await until(() => loads === 1);
    if (mode === "replacement") {
      current = service;
      pending.resolve();
    }
    await until(() => warnings.length > 0, 5500);
    assert.match(warnings[0][0], /Theme loading failed/);
    pending.resolve();
    await Bun.sleep(25);
    assert.equal(loads, 1);
    assert.equal(panel(), initial);
    part.unmount();
  } finally {
    console.warn = warn;
  }
}

await interactions();
await lifecycle();
await failure("error");
if (pilot) {
  await failure("replacement");
  await failure("timeout");
}
assert.equal(calls, 3);
assert.deepEqual(requests, []);
await win.happyDOM.close();
console.log("PASS Appearance gallery", process.argv[2]);
