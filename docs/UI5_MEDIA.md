# UI5 — feedback, Clipboard, uploads, image input and editors

UI5 supplies reusable Metronic 8.2.1 components and initial real integrations. It completes the UI5 foundation from the UI0–UI9 roadmap; adopting these adapters throughout every Admin module is UI6, and User/PWA/Addons adoption is UI7. It does not certify those later phases. Clipboard shipped in PR #240 at main/runtime 96af31abc390c6107f1b9f2f0d5ad37df5c5592a; this release closes the remaining upload/image/editor work. Exact CI/deployment/runtime evidence belongs to the completion PR.

| Component | Shared interface | Initial integration |
|---|---|---|
| Toast / SweetAlert | Existing App.toast / App.alert / App.confirm / App.prompt | Retained; cancellation and copy consent regression |
| Clipboard | App.copyText / data-ui-copy | API-key secret, Affiliate, Layout asset URLs |
| DropzoneJS | App.media.upload(element, options) | Layout Studio assets, multiple selection |
| KTImageInput | data-ui-image | Profile avatar preview, Save / Cancel |
| Quill | textarea[data-ui-rich-editor] | Layout Studio: insert a rich text block into draft |

No vendor edits, new dependencies, migrations or environment changes. Existing App.ui owns declarative components and fragment teardown. New ui-media.js is retained once in the shell with scoped vi/en translations. Admin entry/lazy scripts carry the shell release version to avoid mixing cached controllers across deployments.

## Upload selection API

```js
const owner = App.media.upload(wrapper, {
  input: wrapper.querySelector('input[type="file"]'),
  maxFiles: 5,
  maxBytes: 10 * 1024 * 1024
});
const files = owner.files(); // File[] snapshot; no request
owner.remove(files[0]);     // only after a confirmed success
owner.clear();
owner.destroy();           // required on view teardown/re-render
```

Duplicate calls on the same owned wrapper reuse one owner. External Dropzone owners are rejected, never destroyed. Valid selection mirrors the native input's FileList and emits ui:files-changed. Names use text nodes, wrap at320px, and have keyboard-accessible Remove buttons. Type rules come from input.accept; count/size checks, disabled input and form reset apply to native and drag/drop paths. Missing Dropzone keeps a usable native multiple input. Destroy removes only owned hidden inputs/listeners/DOM and restores the original input visibility/multiple/class state.

Dropzone is **selection-only**: autoQueue and autoProcessQueue are false; it never owns transport, retries, CSRF or recent-auth. Call the existing authenticated controller when the user explicitly uploads. Do not report byte progress for the existing JSON/base64 transport. Layout Studio shows a Metronic pending indicator, sends at most five files sequentially, preserves the existing10MiB server bound and image-only client filter without layout.code. It removes acknowledged successes before retry; a failure leaves unsent/failed files selected for explicit retry. There is no automatic mutation replay or guarantee for an unknown server outcome. Leaving the view cancels pending FileReader work, prevents later files from being submitted and suppresses late UI; a request already sent may finish on the server.

## Image input

Put a file input and .image-input-wrapper in [data-ui-image]. Optional [data-kt-image-input-action="cancel"] restores the baseline. JPEG/PNG/WebP up to2MiB follows the existing avatar policy. This adapter deliberately cancels the vendor's unowned FileReader and performs an abortable, generation-checked read. It uses KTImageInput's existing styling/events, and retains the exact vendor native listener bindings because this bundled destroy() only removes its data entry. Existing external KTImageInput instances remain untouched.

ui:image-ready bubbles with {file,data} after a valid read and null after cancel/reset. No upload happens automatically. Profile keeps data in this view only; Save calls the unchanged /api/auth/avatar endpoint, disables image controls while pending, uses shared toast feedback, and Cancel sends nothing. A departed owner cannot save after a late read or display late success/reload. Pending writes already submitted are not cancelled retroactively. No localStorage, secret logging or new media permission.

## Rich editor and source preservation

Only mark **rich text** textareas with data-ui-rich-editor. Quill synchronizes changes into textarea.value and emits input, honors disabled/readOnly changes, supports form reset and restores the textarea on teardown. Dispatch change after externally changing its value. Missing Quill leaves the native textarea. The adapter removes its toolbar/container/listener/observer ownership on unmount; no per-entry global listener is added. Toolbar/heading/link-tooltip labels are vi/en, responsive and theme-aware.

Allowed formats are headings, bold, italic, underline, lists and links. No image/video/script/embed format. Quill normalizes imported rich content and sanitizes link protocols; the server's existing draft validation/sanitization remains the authority. Never mark HTML/JavaScript/CSS/EJS/source-code editors as rich text: normalization would destroy source fidelity.

Layout Studio's Editing tools → Insert a rich text block opens a separate composer. Insert into draft appends a section only after explicit action; Cancel discards it. Source editing, Save Draft → Preview → Publish, revision/CAS, permissions and server validation remain unchanged. Typing or inserting does not automatically publish. Existing autosave, if previously enabled by the user, retains its normal draft-only behavior.

## Nghiệm thu / Acceptance

- Real bundled Dropzone/KTImageInput/Quill: vi/en ×light/dark ×320/390/1280; invalid size/type/count, safe long names, real drag/drop, disabled selection, native fallback, reset, XSS/link sanitation and20 mount/unmount cycles including pending image reads.
- Actual Profile and Layout Studio pages use isolated app_ci_ui5_media on loopback37249; Targeted CI uses loopback27017 with the same fixed database name; the standard app_ci connection URI is also allowed for the existing browser-suite command, but each fixture still explicitly selects its own database. API writes are intercepted after recording body/CSRF, so no avatar, asset, draft or publication is written. Cover explicit Save/Cancel, cancelled success reload after AJAX departure, multiple-file failure/retry without re-sending a known success, explicit rich-block insertion and no overflow/page errors across the same12 combinations.
- Shared Clipboard's native/fallback/secret consent matrix remains a regression gate; see UI5_CLIPBOARD.md. Fast CI and GitHub checks are additional gates, not replaced by local browser evidence.
- Production health/readiness/exact SHA and deployed asset checks follow the pipeline. Production asset fixtures do not certify authenticated live customer/provider writes. No Full CI or physical-phone acceptance is claimed.

Run the real-vendor matrix with node --test test/browser/ui5-media.browser.test.js. The actual-page fixture requires the exact guarded disposable Mongo URI and STORAGE_ROOT=/tmp/ui5-media-storage; never point it at production. Roll back through the existing release pipeline. UI6 is next; do not start it in this UI5 delivery.
