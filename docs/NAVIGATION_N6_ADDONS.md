# N6 — Addon navigation and owned UI lifecycle

Issue [#46](https://github.com/isbase64/myapp/issues/46). This branch builds on N5 PR #54 and N3 PR #52, both awaiting review. N4 PR #53 is a sibling and is not included. Main/production remains N2 728362d. No deployment, package replacement or Full CI is authorized by this change.

## Audit and integration

- The central `/addons/:id` page, `/api/addons` catalog and sidebar already use ordinary links. N3's delegated listener handles initial and dynamically inserted same-origin anchors; no addon ID or prefix is registered in scripts.js.
- Wrapper pages use the Metronic 8.2.1 appearance shell. Existing page auth, minimum role, enabled/quarantine and commerce entitlement checks remain on page, UI/assets and execution endpoints.
- Native manifests declare router **prefixes**, not a list of GET pages. A native namespace may contain JSON, downloads, redirects, POST handlers and standalone HTML. Its manifest cannot authorize fragment hydration.
- Immutable installed packages keep their own EJS/CSS/JS and digest. Existing addons retain their rendering, API and navigation behavior. This change does not rewrite their business logic or replace installed packages.

## Route metadata

Authorized catalog items include additive `navigation` metadata; the wrapper embeds the same JSON in `[data-addon-navigation-json]`.

| Field | Wrapper page | Native namespace |
| --- | --- | --- |
| path / match | /addons/:id / exact | manifest prefix / prefix |
| methods | GET | handler |
| scope / layout | appearance / metronic | response / response |
| fragment / mode | negotiated / auto | response / auto |
| auth | true | false only for manifest public routes |
| permission | maximum of manifest and admin minimum role; addon-and-commerce | public handler policy or addon-and-commerce-and-handler |
| revision | immutable package digest | same package digest |

Metadata is descriptive and is returned only after catalog authorization. It does not grant access, relax CSP, enroll API paths or override N2 response headers. App.navigate accepts a fragment only with valid version, HTML type, target, layout and scope from the response. Standalone documents and cross-scope pages use native navigation. External links, new tabs, downloads and POST retain their normal transport.

## UI API

Initialize on DOMContentLoaded for full SSR; execute immediately when a fragment script is hydrated. Use the authorized package UI gateway, not inline executable EJS scripts:

```js
const init = () => App.mountAddon("my-addon", ctx => {
  const button = ctx.root.querySelector("[data-refresh]");
  ctx.listen(button, "click", async () => {
    try {
      const response = await ctx.request("/api/addons/my-addon/state");
      // ctx.request rejects after unmount; DOM writes remain inside this root.
      ctx.root.querySelector("[data-value]").textContent = response.data.label;
    } catch (error) {
      if (ctx.isActive() && error.name !== "AbortError")
        App.toast(App.t("addons.execution_failed"), true);
    }
  });
  ctx.onSocket("my-addon:changed", () => button.click());
  ctx.interval(() => updateLocalClock(), 1000);
  return () => releaseOwnedLibraryInstance();
});
if (document.readyState === "loading")
  document.addEventListener("DOMContentLoaded", init, { once: true });
else init();
```

- One factory runs per rendered root, even if the UI script is hydrated again.
- `root`, `signal`, `isActive()`, `t(key, vars)` and `navigate(url, options)` bind the UI to this mount. `t` resolves the package vi/en dictionary through App.addonT.
- `listen`, `onSocket`, `interval` and `onCleanup` own only registered resources. Returned off functions can stop a resource early. Never disconnect App.socket or clear global shell timers.
- Departure, explicit `dispose()`, factory failure and pagehide abort reads, detach owned listeners, clear owned timers and mount DOM. Async factory cleanup arriving after disposal still runs once.
- `ctx.request` preserves App.request's auth/CSRF/error contract. GET/HEAD are abortable; mutation requests are not automatically aborted or replayed. Their late responses cannot update the disposed UI. Preserve existing operation keys and reconciliation for an unknown write result.
- A BFCache return after disposal reloads the document to restore a fresh authorized mount.
- Native factories still release server resources through their existing unload/stop hooks. These browser helpers do not sandbox trusted package code or discover arbitrary legacy global resources. Legacy addons should adopt the owned API or existing App.onPageCleanup for resources they create.

Declare translations in addon.json `i18n.locales.vi/en`; use `tAddon("key")` in EJS and `ctx.t("key")` with textContent in JS. CSS goes through declared private assets/styles. Preserve nonce-based CSP and the current authorized UI gateway. No URLs, source strings, eval or new script execution permissions are accepted by mountAddon.

## Registry synchronization

Successful install/update, enable/disable, role restriction, rollback, trust revocation and removal emit an identifier-free `addons:registry-changed` event to authenticated user/moderator/admin sockets, including the existing cluster relay. Clients refresh their own authorized menu/catalog once per change or socket reconnect; no polling.

When the currently mounted package disappears from the authorized catalog or its digest changes, its owned UI is disposed and App.navigate replaces it with /addons/manage. Existing API guards remain authoritative if a synchronization fails. User preference `userEnabled=false` only hides a shortcut; it does not revoke system access, preserving existing behavior. Removal keeps data by default; explicit deleteData and confirmation retain existing backup/delete semantics.

## New package and checks

The complete independently installable sample is `test/fixtures/addons/navigation-sample/`: addon.json, worker, UI, EJS, CSS, vi/en. ZIP these files at the archive root. It intentionally has no official catalog registration or core router entry: inspect → approve exact contentDigest → install → enable through the normal admin flow. It is a developer/test fixture and is never auto-installed.

`test/browser/navigation-n6.browser.test.js` installs that new ZIP against disposable Mongo, exercises real menu/static/dynamic anchors in Chromium vi/en 390/1280, guest/auth guards, root/socket/timer cleanup, disable/re-enable, tightened role, wrong fragment scope, cross-scope native reload, explicit deletion and reinstall. Unit tests cover duplicate mounts, stale GET/POST responses, async cleanup and derived metadata. N2 installed-addon HTTP and N5 Personal Profile browser tests provide legacy/standalone regression.

For hydration failures, first inspect response headers and actual meta scope/layout, then UI gateway status, CSP violations, the package dictionary and factory cleanup. Do not add a per-addon allowlist or bypass scope checks. For missing shortcuts, distinguish system enabled/permission/entitlement from per-user menu preference.

Final local and exact-head GitHub evidence is recorded in the separate PR. Tests use isolated containers/database, loopback ports and test keys. No production writable volume is mounted.

## Rollout / rollback

Review and merge N3 and N5 dependencies before N6. Deploy only through the existing approved pipeline after CI on the final main commit. No schema migration or automatic addon upgrade is required. Reverting N6 removes the additive metadata/owned API/registry bridge; do not deploy a third-party package that requires mountAddon against a core without N6. The included fixture is test-only. Reconcile installed package revisions separately when approving an addon upgrade.

Legacy regression note: the N5 draft-cancel browser interaction now uses a Puppeteer locator to wait for the animated SweetAlert button to stabilize. The original cancellation/history/guard assertions are unchanged; the complete installed Personal Profile matrix passes after this test-only correction.
