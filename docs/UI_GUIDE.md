# SafeguardOS UI guide

All custom interfaces are Electron + React + TypeScript so that one pinned
Chromium runtime ships in the image and every screen shares one design system.
There is no GTK/Python UI dependency.

## Shared code

Everything lives in `shared/src`:

- `types.ts` — IPC request/result types (must match the Rust service).
- `main/policy-client.ts` — Node-side Unix-socket client (main process only).
- `navigation.ts` — pure URL helpers used by the browser and tests.
- `format.ts` — time/hostname formatting.
- `ui/` — design tokens (`ui.css`), icons, primitives, charts, logo.

Each app aliases `@shared/*` to `../../shared/src/*` in both
`vite.config.ts` (`resolve.alias`) and `tsconfig.json` (`paths`), and imports
`@shared/ui/ui.css` plus `@shared/ui` in the renderer entry.

## Rules

1. **No secrets or policy decisions in the renderer.** The renderer calls
   `window.safeguard.request(method, params)`; the Electron main process is the
   only place that owns a `PolicyClient` and the admin token.
2. **Allowlist IPC.** Preload exposes exactly the methods the app needs; main
   re-validates method and sender frame origin.
3. `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`,
   `webSecurity: true`, no `remote`, no `shell.openExternal`, no navigation
   inside the app window.
4. **No invented data.** Empty and unavailable states are explicit. If the
   policy service is down, say so and fail closed.
5. **Accessibility.** Every control reachable by keyboard, visible focus ring,
   labels on inputs, `aria-live` for async status, contrast ≥ 4.5:1 for text.
6. **Brand.** Deep navy, calm blue accents, white/soft surfaces, radii
   10–18 px, the shield mark, Inter. Light/dark via `data-theme` on
   `document.documentElement`.
7. Use shared primitives (`Button`, `Card`, `Badge`, `Field`, `Modal`,
   `EmptyState`, `Alert`, `PageHeader`, `Stat`, `BarChart`, `LineChart`,
   `Loading`) instead of duplicating CSS.

## App layout convention

```
apps/<name>/
├── package.json          scripts: build, typecheck, test
├── index.html
├── vite.config.ts        base: "./", alias @shared
├── tsconfig.json         extends ../../tsconfig.base.json
├── src/main/main.ts      BrowserWindow, IPC, PolicyClient
├── src/preload/preload.ts contextBridge only
├── src/renderer/main.tsx
├── src/renderer/App.tsx
└── src/**/*.test.ts      Vitest for pure logic
```

Build with `npm run build --workspace apps/<name>` (shared script at
`tools/build-electron-app.mjs`). It produces `release/` with `main.cjs`,
`preload.cjs`, `renderer/` and a minimal `package.json`. The image installs
each app under `/opt/safeguard/apps/<name>` and ships one Electron runtime at
`/opt/safeguard/electron`.

The Electron binary is not downloaded in the cloud build sandbox (there is no
display and no need for it); renderer builds, type checks and unit tests must
still pass.

## Parent-only pages

Sidebar: Overview, Websites, Activity, Applications, Schedule, Reports,
Requests, Security. The dashboard is installed only in the parent session and
is not launched in Child Mode. All writes go through `sg-policyd`; the
dashboard is not a security boundary.
