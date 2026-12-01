# Change requests from `@fm1box/blender` (shared files, for the PM)

The package is complete and tested on its own; nothing outside `packages/blender/**` was edited. These lines
wire it into the app. Blender stays optional: with no install every `blender.*` tool answers
`blender_not_found` with a remediation and the rest of the app is unaffected.

## 1. `apps/desktop/src/main/services.ts` — tools + service

```ts
import { createBlenderService, registerBlenderTools } from '@fm1box/blender/node';
// … after the runtime is wired (needs runtime settings for the configured path):
await wire(ctx, 'blender', () => {
  const blender = createBlenderService(host, {
    appVersion: app.getVersion(),
    configuredPath: () => runtime?.settings.get().toolchains.blenderPath ?? null,
    addonDir: app.isPackaged ? join(host.resourcesDir, 'blender', 'addon') : join(__dirname, '../../../../packages/blender/addon'),
  });
  registerBlenderTools(registry, blender);
  ctx.onBeforeQuit(() => blender.dispose());
});
```

## 2. `apps/desktop/src/renderer/src/registry.ts` — panel

Uncomment the two prepared lines:

```ts
import { registerBlenderUi, blenderCss } from '@fm1box/blender/ui';
['blender', registerBlenderUi, blenderCss],
```

## 3. `apps/desktop/electron-builder.yml` — ship the add-on (GPL, as source)

```yaml
extraResources:
  - from: resources
    to: fm1box
  - from: ../../packages/blender/addon
    to: fm1box/blender/addon
    filter: ["fm1box_admin.py", "fm1box_blender/*.py"]
```

## 4. `apps/desktop/resources/docs/licenses.md`

Keep (or add) the entry: "FM1box Blender add-on — GPL-3.0-or-later, separate program distributed as source
(mere aggregation); communicates with FM1box only through files" (see `LICENSE-NOTE.md`).

## 5. Traceability

Mandate §8 (Blender integration) / gate G3 round-trip evidence: `system/tests/results/blender-roundtrip.json`
(+ artifacts under `system/tests/results/blender/`), produced by `packages/blender/src/blender-live.test.ts`.
