# Appearance gallery pilot (armada-0wq76.9.1)

Only the exact build environment value `GHOST_PYLONS_APPEARANCE=1` enables
the dynamic import. Unset, `0`, `true` and other values use the direct call.
Restart Vite or force a rebuild when changing the flag: Ghost's freshness
check looks at file timestamps, not the environment. This is not a live switch.

From the Ghost root with the locked dependencies and Bun 1.2.21:

On a fresh checkout, emit workspace JavaScript and declarations first. The
plugin typecheck needs contracts, theme and plugin-system declarations. The
source harness also resolves package exports through `dist` despite its mocks:
Ghost's shell imports state, commands and bridge. TypeScript follows project
references to emit plugin-contracts, plugin-system and intents alongside them.
Vite resolves the plugin's local `file:` copy of `@ghost-shell/contracts`,
so emit its `dist/plugin.js` separately before the first build.

```sh
bun node_modules/typescript/bin/tsc -b --force --noCheck packages/theme packages/state packages/commands packages/bridge
bun node_modules/typescript/bin/tsc -b --force --noCheck plugins/appearance-settings-plugin/node_modules/@ghost-shell/contracts
```

This prepares artifacts only. It does not validate the workspaces: the baseline
root `bun run build` currently fails, including missing Weaver types and a
contracts schema error. Run the checked plugin command and both modes separately:

```sh
P=plugins/appearance-settings-plugin
bun node_modules/typescript/bin/tsc -p "$P" --noEmit
node_modules/.bin/biome check --diagnostic-level=error "$P/src/plugin-parts.ts" "$P/src/pylons-gallery.ts" "$P/test/gallery.mjs" "$P/vite.config.ts"
bun --define __GHOST_PYLONS_APPEARANCE__:false "$P/test/gallery.mjs" control
bun --define __GHOST_PYLONS_APPEARANCE__:true "$P/test/gallery.mjs" pilot

unset GHOST_PYLONS_APPEARANCE
build() { bun scripts/build-plugins.mjs --force --only appearance-settings-plugin; }
build
GHOST_PYLONS_APPEARANCE=1 build
rg -l 'ghost.appearance.loadAllThemes|pylons-gallery' "$P/dist/assets"
GHOST_PYLONS_APPEARANCE=invalid build
build  # rollback: leave the output disabled
```

Check after each disabled build that the same `rg` search returns no matches.
Enabled output should contain a dynamic import in `plugin-parts` and a separate
gallery chunk (about 44 kB minified, up from 41 kB with RC1). Reload the rebuilt plugin.
The source checks use separate processes to isolate Bun module aliases and
happy-dom globals. They exercise Ghost's actual builtin registration, service,
registry, panel and default themes offline, not a deployed remote or backend.
The lost-service case intentionally logs `Gallery unavailable`. The timeout
case takes about four seconds.

`@pylons/contracts` and `@pylons/core` are pinned to `0.1.0-rc.2`. The adapter
uses `fromAbortSignal` and `invokeHostMethod` instead of assembling a runtime
and empty plan. Authorization and readiness both check that the panel is still
mounted with the same service. The private capability calls the existing
`loadAllThemes()` once. Ghost still owns the registry, rendering and all other
actions.

Ghost allows 5 s overall, including the dynamic import. Invocation has a 4 s
timeout and cleanup has a separate 500 ms limit. Cleanup failures log a warning.
RC2 reports both invocation timeout and provider exceptions as `provider-failed`.
A failed load leaves the initial gallery in place
without retry. Closing fences pending work but cannot undo a Ghost call that
has already started.
