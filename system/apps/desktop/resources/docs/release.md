# FM1box release process

How a FM1box release is produced, checked and published. Every step leaves evidence in
`system/tests/results/`.

## 1. Preconditions

- `node system/scripts/changelog.mjs check --strict` passes: the newest release in [changelog.md](changelog.md)
  equals the app version (`system/apps/desktop/package.json`) and no product commit is missing from it.
- `node system/scripts/check-traceability.mjs` passes (no PASS without evidence, every BLOCKED row explained).
- Unit tests: `cd system && pnpm test` — machine-readable results in `tests/results/unit-results.json`.
- End-to-end tests: `cd system && pnpm build && node scripts/e2e.mjs` — `tests/results/e2e-results.json`.
  Tests that need hardware report `BLOCKED` when the hardware is absent; they never count as passed.

## 2. Build the packages

| Platform | Command (from `system/`) | Output in `system/distribution/artifacts/` |
|---|---|---|
| Windows x64 | `pnpm dist:win` | `fbox.exe` (portable, also copied to the repository root), `FM1box-Setup-<version>-x64.exe` |
| Linux ARM64 | `pnpm build && pnpm --filter @fm1box/desktop exec electron-builder --linux tar.gz --arm64` | `FM1box-<version>-linux-arm64.tar.gz` |
| Linux x64 | same with `--x64` | `FM1box-<version>-linux-x64.tar.gz` |
| macOS | `sh fbox.sh --package` on a Mac | not produced yet (no macOS host available) |

`pnpm build` first runs `scripts/gen-resources.mjs`, which bundles the firmware catalogs (metadata only), the
customer documentation and licence notices, FM1box's own C sources, the pinned MPL-2.0 target platform, the
disassembler and the ROM helper into `apps/desktop/resources` (shipped outside the asar as `resources/fm1box`).

## 3. Platform acceptance

- Windows: the e2e suite above, plus a launch of the packaged `fbox.exe`.
- Linux ARM64 (DGX Spark): `sh system/scripts/spark-acceptance.sh <ssh-host>` uploads the tarball, runs
  `fbox --self-test` under Xvfb and returns `tests/results/spark-self-test.json`.
- Any machine: `fbox --self-test=report.json` runs the built-in diagnostic (renderer, detection, project,
  rendering, budget, audio, catalogs, emulator, inference providers, strict offline) without touching devices
  or downloading anything.

## 4. Never shipped

The JieLi vendor toolchain (terms unknown), AI models, stock firmware without a licence, device backups,
private settings, credentials and logs. See [licenses.md](licenses.md).

## 5. Signing and checksums

Builds are not code-signed yet (no certificate). Each artifact's SHA-256 is recorded next to it
(`fbox.exe.json`) and in the customer-copy manifest. An SBOM is generated from the lockfile at release time.

## 6. Publishing

Push and release publication happen only with the operator's authorization. A customer-ready zip is made from
inside the app with File → Export customer copy.
