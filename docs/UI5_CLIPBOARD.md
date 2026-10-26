# UI5-1 — shared Clipboard

UI5 continues from UI4 at main/runtime 229bb071. Existing App.toast/App.alert/App.confirm/App.prompt remain the feedback/dialog foundation. This increment delivers one missing core function: lifecycle-aware Clipboard. This was the first UI5 increment; the remaining Dropzone/image/editor work is now covered by [UI5_MEDIA.md](UI5_MEDIA.md). Broad Admin adoption belongs to UI6.

## Use

Load ui-clipboard.js once after scripts.js/ui-components.js in the shared Metronic shell. It uses the bundled ClipboardJS for fallback, without new dependencies or vendor edits.

```js
await App.copyText(() => currentInput.value, {
  sensitive: true,
  signal: owner.signal,
  isActive: () => currentInput.isConnected
});
```

The optional value provider is evaluated **after** secret-copy confirmation. Return is boolean: false on cancellation, missing value, departure or failure; true only after a successful clipboard operation. All result messages use translated shared toasts. Callers must provide ownership when a view can disappear while confirmation/write is pending. Once the browser has accepted a write, it cannot be cancelled retroactively; departure suppresses late feedback.

For declarative buttons, put source and button in one `data-ui-copy-scope` wrapper and use `data-ui-copy="#source-id"`. Add `data-ui-copy-sensitive="true"` for API keys; password inputs also require confirmation. Targets are resolved within that wrapper (or nearest card/form/modal), never a global selector. Mount/unmount through App.ui/fragment lifecycle. A busy button ignores repeated activation and is restored after completion when still mounted.

## Behavior

- Clipboard API is attempted first; unsupported/denied native access falls back to the packaged ClipboardJS. If that plugin is unavailable, a temporary read-only textarea provides native copy fallback.
- ClipboardJS 2.x returns selected text even if execCommand returns false. The helper observes the synchronous vendor call's return value so denied fallback does not produce a success toast. The original execCommand method is restored in finally.
- Temporary fields are removed; previous focus/input selection/document ranges and scroll are restored. Values are plain text; secrets are never embedded in prompts, data attributes, localStorage, logs or requests by the helper.
- Secret confirmation cancellation or an inactive/aborted owner prevents the write. Pending native writes produce no late toast after departure.
- API-key creation/rotation/revocation, permissions, recent-auth, CSRF and server persistence are unchanged. The new Copy button uses the existing once-visible secret input; API-key cleanup clears the input and unmounts owned widgets.
- Affiliate link copying uses the same helper with a live owner. Existing financial/referral logic is unchanged.

## Acceptance

Actual Metronic/ClipboardJS Chromium matrix covers vi/en × light/dark ×320/390/1280, clipboard readback, denied/missing Clipboard API, absent ClipboardJS, failed execCommand, secret confirmation/cancel, late-confirm departure, focus/selection/scroll retention, twenty re-entry cycles and no overflow.

A separate app fixture on loopback Mongo37239/app_ci_ui5 (directConnection=true) covers actual Profile/API-key and Affiliate page markup and controllers. API-key creation is intercepted after recording payload/CSRF, never issued to the backend; clipboard consent/readback and referral-link copying use the actual pages. No production credential/provider/customer-data mutation.

Run:
```sh
node --test test/browser/ui5-clipboard.browser.test.js
NODE_ENV=test CACHE_DRIVER=memory \
MONGO_URI='mongodb://127.0.0.1:37239/app_ci_ui5?directConnection=true' \
JWT_SECRET=<test-only> node --test test/browser/ui5-real-clipboard.browser.test.js
```

Exact Fast CI, GitHub checks and deployment/runtime evidence are recorded in the release PR. No Full CI or real-phone test. Roll back through the existing release pipeline; no database migration/environment change.
