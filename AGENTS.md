# Repository working rules

- Read `docs/HANDOFF.md` and the applicable architecture guidance before continuing work.
- Every change, including internal fixes, build tooling and documentation changes, must include an
  accurate entry in `docs/changelog.md` and updates to the relevant documentation in the same task.
  Do not defer these updates until a later commit or release. Record validation and limitations in
  `docs/HANDOFF.md` when handing work over.
- Every new or modified function must have a meaningful docstring (JSDoc/TSDoc for TypeScript and
  JavaScript; the language's equivalent elsewhere). Document purpose, parameters, return values,
  errors, side effects and important constraints; include examples where they clarify usage.
  Keep existing function documentation synchronized whenever behavior changes. Apply this standard
  to private helpers as well as exported APIs; do not use empty or name-repeating placeholders.
- Every user-facing function/action/control needs an accurate tooltip or equivalent accessible help,
  including keyboard shortcuts and disabled-state explanations where relevant. Update the tooltip
  alongside behavior changes. Internal functions need docstrings, not artificial UI controls.
- Regenerate the API reference and bundled documentation after relevant changes; check that the
  generated output includes the changed APIs and their complete documentation. Never label partial
  coverage as complete. Existing undocumented functions remain documentation debt until documented.
- Run appropriate checks, rebuild and update the root `fbox.exe` for application changes, and verify
  launch. The user authorizes closing and reopening fBox for updates; use normal close so saves flush.
- F5 in VS Code or a repository-backed Windows fBox runs `system/scripts/rebuild-relaunch.ps1`.
  Keep both entry points consistent. Never flash connected hardware as part of an application rebuild.
