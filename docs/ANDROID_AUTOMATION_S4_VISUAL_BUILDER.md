# Android Automation S4 — Visual Workflow Builder

S4 extends Admin → Android Agent → Automation Scripts, building on released S2/S3.

## Scope

- Declarative JSON workflow steps: sleep, command, readText, tapElement, ifText and repeat.
- Visual palette, per-step JSON properties, same-branch drag/drop, keyboard-accessible Up/Down, nested true/false and repeat editing, add/remove.
- Changes update the existing S3 source editor and mark it unsaved. Validate and Save use the unchanged authenticated S3 endpoints, CAS revisions, disabled-on-save, explicit enable and confirmed run.
- JS and YAML remain available in S3 source mode; executable JavaScript is **not** translated into visual steps. Visual editing is limited to JSON workflows.
- Backend adapter converts validated declarative workflows to/from a visual tree. The S2 validator is the authority for scopes, supported operations, selectors, 60-step budget, sleep limits and nesting. Visual changes never dispatch commands.
- vi/en localization for visual controls. No Android Agent APK or protocol modifications.

## Acceptance checklist

1. In a new JSON script, add a step, edit its properties, move it, then validate and save. Check the script is disabled until explicitly enabled.
2. Add ifText and repeat, edit their nested steps, move a step inside the same branch and verify JSON structure and server validation.
3. Attempt invalid selectors, missing scopes, duplicate output keys and excessive sleep. Validate/Save must reject them; no device commands may be sent.
4. Switch to JS and YAML: visual editor must not reinterpret or run either source format.
5. Open an old revision and confirm the existing S3 CAS, restore, export, run confirmation, history privacy and 80% pagination remain unchanged.
6. Test reader-only grants, keyboard navigation, vi/en, light/dark and narrow/mobile viewport. Confirm no page errors or overflow.
7. Run targeted unit tests, S3 browser fixture, real Mongo/API integration and GitHub Fast CI on exact head. Only then review/merge/deploy with explicit release authorization.

## Known boundaries

Native drag/drop is limited to reordering within one list or conditional branch. Up/Down is the touch and keyboard alternative. There is no arbitrary JavaScript graphical decompilation. Physical Android taps/input and first-attempt ADB startup remain separate APK-owner acceptance tasks.


## Review follow-up — 2026-10-21

Optional else branches now initialize safely; removing their last child is allowed. Read-text palette additions choose unique output names across the full nested workflow. ID/title/scopes have editable visual fields; all visual controls and dragging lock during authentication/execution. Pending property drafts disable source/save/run until applied or reset, and cannot be silently discarded by another visual action. First/last move and required-child deletion controls are disabled. Malformed/deep/null JSON trees leave source intact and show the supported-format message instead of crashing the page. Backend adapter rejects nested-step properties hidden in node props and bounds visual depth. Browser regressions exercise actual forms, empty else, duplicate outputs, pending drafts and delayed-validation locking. Release evidence belongs to the S4/S5 review PR.
