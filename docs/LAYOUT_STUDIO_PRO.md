# Layout Studio — ISMD5 1.68.0

Open `/admin?tab=layout`. The Studio workspace and source editors stay inline. Only Table-record editors use modals. Existing Layout grants, trusted-device entry, CSRF, revision conflicts and audit remain enforced. Full Admin has no new application content-size quota.

The three HTML modes are Code, CKEditor and Visual Canvas. CSS, JavaScript, Head/SEO, design, navigation, pages, assets, draft history and explicit publication remain available. Code keeps the full application markup. CKEditor5 49.0.1 is a self-hosted rich-content editor with headings, typography/colors, lists, links, block quotes/code, tables, images/uploads, find/replace, special characters and source view. Premium/cloud features are not loaded. The pinned npm package's GPL/commercial license files accompany the build; GPL mode is the default, and an existing commercial key can be configured through `CKEDITOR_LICENSE_KEY` or `studio_ckeditor_license_key`.

CKEditor maintains a separate buffer until Apply is explicitly confirmed. Rich HTML is normalized and sanitized; scripts, frames, forms and active controls are removed from that rich fragment. Use Code for application markup requiring them. Selected container content can be edited as one rich fragment; otherwise the current HTML section is used. A changed canonical source causes a conflict instead of silently replacing newer work. Leaving the mode/section/page warns about the dirty buffer. Image uploads reuse the existing authenticated site-assets endpoint and cancellation signal.

Canvas exposes a bounded Layers tree and Properties for text, safe links/image attributes and CSS properties. Duplicate strips copied IDs; move/delete changes the draft. Editing previews preserve literal `{{siteName}}`, `{{userName}}` and other template variables rather than saving the resolved account/site values. Selection/drag metadata is removed during serialization. Scripted preview remains separately sandboxed; visual editing never enables preview scripts.

Undo/redo records draft changes in memory, up to100 prior steps and a16MiB history budget. Large Admin input remains accepted; older undo steps are released when memory budget is reached. This history is separate from persisted published-version history. Ctrl/Cmd+S saves the draft; Ctrl/Cmd+Enter previews. CKEditor's native typing undo remains available inside its editor.

The block library inserts four responsive starting patterns. Preview widths320/390/768/1280, zoom and independent light/dark controls help inspect layouts. Published-vs-draft comparison is read-only. The structural check inspects at most500 nodes/100 findings for missing labels/alt text, empty headings/actions, duplicate IDs, missing anchors and visible overflow. It does not certify contrast, WCAG or Lighthouse. Review findings in the actual target theme/viewport before publication.

The lifecycle remains **draft → preview → explicit publish**. Applying rich content is not save/publish; saving is not publish. A conflict requires comparing/reloading the current revision. Export/import and version restore remain draft operations with their existing confirmations.

The Studio uses `layout.read` for preview, `layout.write` for saving a draft and `layout.publish` for publication. A delegated editor needs the independent publish grant to publish. A reviewer with read and publish can publish the saved draft. Executable changes still use `layout.code`. About, Terms and Privacy previews render the public template in the selected language. An empty override displays the built-in content for that language. Website Settings can publish a contact email in the footer alongside the existing display name and logo.

## Consecutive edits

After saving or publishing, keep editing the same page or menu without reloading. The page title, description, visibility, content mode and menu fields always update the current draft. Removing a page from the draft takes effect on the website only after publication.

## Build and recovery

Run `npm ci`, `npm run build:editor`, then `npm run build:studio`; Docker runs both builds. CKEditor assets live under `node_modules/.studio-editor-vendor` (override with `STUDIO_VENDOR_ROOT` when a writable local build cache is needed). A receipt ties the entry/build source, lockfile, pinned versions and every emitted artifact hash together. A stale/missing build is prepared atomically before authorized reads; original upstream trees and a CDN are not served. Keep GPL/license notices with the emitted assets. Non-Docker builds require the configured output path to be writable during preparation.

The browser loads the rich bundle only on CKEditor entry. Lifecycle cleanup destroys the editor, uploads/listeners and navigation guards. Existing draft/published data does not need a migration. To recover a design, use persisted history to restore as a draft, preview and explicitly publish. To roll back code, use the verified prior image/source through the deployment pipeline while preserving site uploads/configuration and layout data.

Local acceptance includes HTTP ACL/revision/sandbox/variable tests and twelve real-browser locale/theme/viewport cases covering CKEditor typing/apply, undo/redo, save, literal Canvas variables, inline workspaces and absence of Admin maxlength quotas. The release PR records final exact-head CI and deployed runtime evidence; those gates are not implied by a local fixture.

## Inserting website blocks (1.113.2)

The preset menu and block library share one insertion path. Code replaces the current selection or inserts at the caret. Canvas appends the block to the editable document and keeps template variables intact. One Undo removes just the insertion. With uncommitted CKEditor changes, confirm Apply to continue in Code or cancel to keep editing. Save and publish remain separate actions.

## Website autosave (1.113.4)

Enabling autosave queues the latest draft after 1.2 seconds of inactivity. A pending save waits for the current operation. Ctrl/Cmd+S cancels the pending timer and saves once. A late response advances the server revision while retaining newer local edits. A failed save offers Retry. After a conflict, copy your local changes before reloading the draft. Turning autosave off or leaving Studio cancels queued writes. CKEditor still requires explicit Apply.

## Reviewing a website draft (1.115.1)

Compare lists added, modified and deleted pages by slug. System pages and legal translations show which language changed. CSS, JavaScript and Head have separate entries. Open an entry to review the published and draft values captured when you clicked Compare. Apply pending CKEditor changes and compare again to include them. Email and HTTP retain their own field lists.

## Preview freshness (Studio 05)

Website Studio tracks local edits, the saved revision, the selected section and language, editor mode, theme and script setting. An outdated frame is marked until refreshed. Audit reloads an outdated or script-enabled frame with scripts disabled before inspecting it. Opening a full-page preview preserves zoom and tab keyboard navigation. Legal previews follow their own page and language selection. Auth previews retain their explicit script confirmation. Canvas always uses the script-free sandbox. Theme is limited to light and dark in the preview response, including documents that the parent cannot access.

To roll back, revert the website preview coordinator and its server parameters together. No stored drafts or published revisions require conversion.

## Design fields (Studio 06)

Primary, background and text colors accept an empty value or 3, 4, 6 or 8 hexadecimal digits starting with #. The picker changes RGB and preserves an existing alpha channel. Clear removes the override. Width and radius accept a nonnegative number and a unit such as px, rem, em, % or vw. Invalid fields show a local hint and block draft submission. Short colors are expanded when a draft is normalized and when CSS is generated for an older published layout. For example, #1234 becomes #11223344 and the RGB variable is 17,34,51.

For a UI rollback, keep the server color expansion so that existing short colors continue to render. No bulk rewrite is required.

The editor uses separate foreground and background colors for saved, unsaved and conflicting drafts. The text still identifies the state. The browser matrix checks the computed contrast of all three badges, the caption, placeholder and disabled button in both modes. Draft colors apply inside the preview only.

## Full-page preview (Studio 07)

Preview entire page opens the actual home template in a passive guest frame. It uses the draft design, HTML sections and CSS. Disabled sections fall back to the existing public template. The frame omits application scripts, provider integrations, the page loader, tokens, published custom assets and active embeds. It uses the draft’s inline head styles only. The body is inert and the frame cannot submit forms. Preview is private to the requesting session and expires after five minutes.

Select Quick page preview to compare the previous compact view. Section editing and the explicit JavaScript sandbox continue to use that renderer. To roll back the full frame, use quick mode and remove the metronic render option from the client. No saved draft or website content needs conversion.

## Preview context (Studio 08)

Choose a draft page, Guest or Sample member, and a language. Open simulation displays that selection in a passive Metronic frame with scripts disabled. The page resolver follows the public route. Members-only pages show guests a sign-in destination, and disabled pages show a missing-page message. No redirect or sign-in occurs. The sample member uses only a translated display name and an ordinary user role. It has no live account.

The System option follows the OS color scheme while Studio is mounted. The selection, language and viewer stay in memory. They are separate from the website draft, account preferences and language cookie. Quick preview, Canvas, Auth and legal pages keep their existing renderers. To roll back, hide the context controls and omit simulation from preview requests. The home frame then defaults to a guest.

## Website workspace

Open `/admin?tab=layout&studio=website&editor=homepage`. The URL keeps the chosen section and editor across reloads. The website toolbar keeps Save draft, Preview and Publish in reach. Each command uses its existing permissions, validation and confirmation flow. Additional actions stay in the draft menu.

At 1200 CSS pixels and above, the page list starts open and the inspector starts closed. Toggle either independently from the toolbar. Canvas opens the inspector for properties and preview settings. On narrower screens the same buttons open Metronic drawers. Escape closes the drawer and returns focus to its trigger. Escape also exits the expanded workspace when no drawer or dialog is open.

Search by page name, slug or group. Vietnamese accents are optional. Enter opens the first match, Down moves focus to it and Escape clears the query before closing the drawer. Only tabs available to the current user appear. Open the version history below the editor to review earlier drafts.

Preview opens the result in the workspace. Use the return button above it to move back to the editor. Changing preview width leaves the draft untouched. Email and HTTP layout editors also keep Save draft, Preview and Publish together while scrolling. Common layouts hide template-specific fields and labels.

For a layout rollback, save or export pending work, then reload with `&studioLayout=classic`. This restores the inline panels and original toolbars without migrating data. Email and HTTP retain their document editors. Navigating away disposes the panels, media listener and keyboard handlers.

## Theme Designer

Open Design in the website editor. The shared design still supplies the defaults. Each optional `design.tokens` entry in an `app-appearance-v1` export contains just the overrides for `light`, `dark` or `system`. The website reads the visitor's existing preference. System uses the current OS palette followed by explicit System overrides. Changes in OS appearance never update the stored draft. Choose System for the preview to follow the OS without writing to the administrator's preference.

Use the QuangIT preset for the selected mode, edit individual values or reset them to inherit. The System preset sets spacing, radius, width and shadow, keeping adaptive colors. Sample cards, buttons, fields and tables update locally. The text warning uses the draft foreground and background including alpha, with a 4.5 to 1 target. Verify the final result in full-page preview because custom CSS is applied last and may affect contrast.

The server accepts HEX colors, non-negative dimensions in px, rem, em, percent or vw, and the named shadows none, soft and raised. Invalid overrides are rejected on write. No migration is needed. Empty entries are omitted and older projects generate the same CSS. The website's existing appearance boundary excludes Admin and Auth. Saving or previewing does not publish changes.

For rollback, export a full v1 copy before switching editors. Open the editor with `&studioTheme=classic` to modify only shared values. Set `STUDIO_THEME_TOKENS_DISABLED=1` on a test instance to rehearse serving legacy CSS without deleting the extensions. Remove the flag to resume rendering them. Do not save over an extended draft using an older release. If a published theme is incorrect, restore the chosen revision into the draft, review it, then publish with authorization.

## Website block library

Website quick insert and the library share a catalog of 13 HTML blocks. Search by localized name or key and filter by category. Open the options under a thumbnail to set the text, background or column count. In Code the block replaces the selected text. In Canvas it appends to the editable document. Apply pending rich text before switching or inserting. The quick menu enables the section but never upgrades safe HTML to full HTML. Publishing remains a separate operation. Readers can browse the catalog. Email and HTTP retain their own blocks and variables.

The safe renderer explicitly preserves card-bordered, h-100, g-4, border-top, bg-light-primary and bg-light-success. The blocks are saved as ordinary HTML. Set studioBlocks=classic in the editor URL for a compact list without controls. Keep the class list in place during a UI rollback so existing drafts render consistently.

## Monaco and line comparison

The Website Code view uses the same versioned local Monaco resources as Code Editor. Both the module and its vendor route require layout.code. Editing still requires layout.write. Studio uses no workspace or file operations. HTML and Head suggest site variables and supported classes. Use Ctrl/Cmd+F to search or the editing menu to replace text. Format applies to a selection or the whole source. CSS and JavaScript workers provide diagnostics. Format errors can include a line number, never a source excerpt.

Each mounted area owns one disposable model synchronized to the plain field on every change. A second, read-only line comparison is optional. The HTML comparison covers markup only, with other metadata retained in the full comparison. Above 256 KiB of UTF-8 per editor or both diff sides combined, Studio keeps plain controls without limiting saved source. The same fallback applies if loading fails. Use the plain text button to leave the enhanced editor in place without losing edits. Open with studioMonaco=classic to disable it for the session URL. The shared loader can be reverted independently of saved layouts.

## Website publication review and history

Review the unsaved edits, the saved draft and the complete set of changed areas relative to the live site. Apply CKEditor changes separately. Saving during review is a distinct action and remains effective after cancellation. The review stops if that save normalizes content or returns a different revision than expected. The server repeats permission and syntax checks during publication and retains its revision comparison. A reviewer with layout.read and layout.publish can publish an eligible saved draft without layout.write. Code changes still require layout.code.

History lists the actor, note and draft revision of the publication event. Its stored content is the website immediately before the event. Open a comparison or request a script-free historical preview without restoring it. Only restore changes the draft. To roll back the UI, revert the stepper and detail reader together while retaining all existing snapshots and the full comparison.

## Resolve concurrent Website drafts

An incoming higher revision or a 409 stops autosave, invalidates the preview and disables publication. The latest snapshot is fetched when the user opens resolution. Original, personal and server content are available on demand. Simultaneous changes to the same area require a choice, including page edits versus deletion. Match pages by slug and handle ordering independently. The menu and design are each selected as a whole.

Download your personal JSON before leaving. It includes an independent rich field for unapplied CKEditor HTML. The pre-merge copy remains available in memory on this screen. Select Save to submit only the selected draft against the displayed server revision. A further update requires fresh choices. Success refreshes the safe preview and keeps autosave off. Open with studioMerge=classic to retain download and confirmed reload while disabling the merge UI. Server permissions, revision guards and snapshots are unchanged.

## Reversible edits and history checkpoints

Website, Email and HTTP editors share reversible changes. Strings store one removed and inserted span, measured in UTF-16 offsets so the same offsets work in both directions. Lists and fields track structural changes. The current working draft shares immutable strings, with independent mutable fields. Retained edits and optional checkpoints share the 100 step and 16 MiB history budget. Every sixteenth edit can add a complete checkpoint when it fits within one quarter of the budget and does not evict prior steps. A single oversized change resets local Undo to the latest input. Server version history is independent. Open with studioHistory=classic to start a fresh full-snapshot stack with the current saved content. Export or save pending changes before reloading.

Run `node --expose-gc scripts/studio-history-benchmark.js` in a development checkout. The fixture makes 24 one-character replacements near the beginning, middle and end of each CSS field. It measures history recording in Node, excluding the DOM, layout, debounce and network time. Heap deltas after forced GC include working strings and are approximate. Round-trip checks verify that all retained undo steps can be replayed to the same final value.

Same-machine comparison on Node 22.23.3 with baseline 66e27bce. Each pair lists full snapshots followed by reversible edits.

| CSS size | Median ms | p95 ms | Undo steps | Heap delta in bytes |
| --- | --- | --- | --- | --- |
| 1 KiB | 0.012 → 0.178 | 0.180 → 0.667 | 24 → 24 | 140632 → 44704 |
| 1 MiB | 12.886 → 0.564 | 14.480 → 6.253 | 6 → 24 | 15574856 → 3165016 |
| 16 MiB | 120.307 → 6.127 | 202.891 → 8.504 | 0 → 24 | 49299152 → 16825152 |

The smallest input costs more per edit. The large inputs retain all 24 steps in this fixture. The 16 MiB input exceeds the checkpoint allowance, so only reversible changes are retained alongside the working value.

## Visual comparison of saved revisions

Use Compare images in the simulation controls after saving. The check uses the same revision, slug, sample viewer, language, theme and width for both passive templates. Fit uses the available width, or the viewport when the preview is hidden. Choose 320 to 1440 px. The comparison captures at most 2400 px of height at 1x. The output highlights 32 px tiles when a color channel differs by at least 12. Reports include pixel counts, missing images, layout overflow, simple contrast checks, unresolved page links or anchors and render timings. The scan does not visit links. Other internal routes, unsupported backgrounds, unavailable assets, large inputs and truncated captures are not certified. Warnings never replace or bypass publish checks.

Chromium runs offline with scripts disabled, no session cookies and only local static distribution files. The published sample is rendered in memory and never overwritten. Only saved server layouts are accepted. A revision change invalidates results. The server admits one scan at a time per process, rate limits requests and returns thumbnails without persisting screenshots. If sandboxed Chromium is unavailable or a layout exceeds 4 MiB of rendered markup, keep using structural checks and the ordinary preview. Disable scans with STUDIO_VISUAL_DISABLED=1. Run the isolated fixture via scripts/studio-visual-check.js in the disposable Chromium lab.

## Versioned page blocks

No bulk migration. Back up or export the current draft first. Open a custom page, choose Use blocks and confirm. Its HTML becomes a single free-form leaf. Each app-appearance-v1 page can optionally carry builder version 1 with an original source, state, roots, page-local IDs, typed properties, children and mobile, tablet and desktop rules. The server checks IDs, shape, depth (24), count (2,000), mode, existing byte budgets and consistency of the HTML before saving. Keep the same snapshot-v1 chunks and existing code permission checks. The renderer continues to consume page.html. Template variables resolve at display time.

Use Keep tree and edit HTML for manual edits. To return, export any manual edits first and resume the tree or restore the original HTML. Replacing a draft with older JSON or Undo can explicitly remove a tree through replaceBlockPages. A legacy writer that omits the tree on an existing page is refused. Nothing goes live until publication.

Rollback drill on a disposable copy: import a v1 draft, opt in one page, save and export again. Verify the HTML in a reader ignoring builder, including media and template variables. Set STUDIO_BLOCKS_READ_ONLY=1, restart and check that tree changes are rejected while the projection still renders. Keep this reader installed until all writers support the new field. Restore read/write by removing the flag after testing the exported draft.

## Structured Canvas

On a selected page with an active tree the structural canvas shows layers and short inert source excerpts. Render the result with Preview page in the existing isolated frame. Select the page root or a container to add children. Drop at a row edge to move before or after, or in the middle of a container to nest. The handle supports touch. Alt+arrows move a focused layer up, down, in or out. Move to also supports distant destinations. The tree opens in batches of 32 with explicit expansion for deep branches.

Set Grid columns or Flexbox direction, gap and visibility on mobile, tablet (768 px) and desktop (992 px). Unset overrides inherit the smaller viewport. Locked subtrees cannot be edited through the canvas. Locks are an editing aid only. Undo/Redo tracks the tree and projection together. Existing permissions and publication checks apply. Use studioBuilder=classic to omit the new canvas. For legacy editing, export the draft and choose Keep tree and edit HTML. The archived tree can be resumed.

## Personal blocks and pinned versions

In the structured Canvas, copy a selected block between pages or paste applicable style fields. The clipboard lives in this editor only. Save as template creates a private revision. Insert copy creates independent IDs. Insert linked block embeds a pinned copy and a checksum. To change the template, select a source and create a new revision. Nothing auto-updates. Review the affected page paths before applying a specific revision to the draft. Detached instances keep their own content. Publication remains separate. To roll back, select a previous revision and review the affected pages again.

StudioComponent stores immutable revisions per owner, using snapshot chunks for large content. Concurrent changes compete for the same revision. Existing app-appearance-v1 exports include the embedded instances and pins, not a user's private library. A restored project can render or detach them even without a library. Archive is refused for an in-use template and retains all existing revisions and media. Back up the component collection and snapshot chunks together. Disable template writes with STUDIO_COMPONENTS_READ_ONLY=1 and keep the compatible tree reader. Never remove linked revisions to roll back.

## Theme library and manifest

No automatic migration. Each StudioTheme revision owns its draft and a manifest of shared site uploads. The studio-theme-v1 JSON contains the configuration, embedded blocks and SHA-256 manifest. Uploaded files stay in managed storage. Restore the site media and snapshot chunks with the database before importing elsewhere. Missing or changed uploads, unsupported versions and stale edits fail closed. Legacy app-appearance-v1 remains supported. Core Data Transfer retains its safe slot-only contract. Normal backups include all versions before snapshot chunks. Archive retains earlier versions and assets. STUDIO_THEMES_READ_ONLY=1 disables new revisions. The live site does not select templates by name or file path.

## Theme activation

Open Theme library, select a revision and preview it. Activation requires publication permission, code rights for changes to executable content, an explicit version confirmation and the current site revision. A MongoDB transaction switches the projection, active pointer and cache revision while retaining the old publication and the independent shared draft. Roll back by selecting and confirming the previous known-good version. STUDIO_THEME_ACTIVATION_DISABLED=1 blocks new switches.

## Draft workspaces

Shared editing remains the default. A workspace retains an immutable copy of the shared base, its active theme and revision. Private saves use owner-scoped revision checks, including autosave. Return to shared before publication. Proposing shares only that immutable revision with layout readers. Comments are keyed to revision, page and block ID. A proposal enters the existing three-way merge UI and shared revision check. Sharing an editing area is optional. Presence expires after 45 seconds, even if the tab never disconnects. STUDIO_WORKSPACES_READ_ONLY=1 freezes new writes. Export existing drafts as v1 files without auto-merging.

## Fixed publication reviews

Reviews are optional until a publisher explicitly enables a theme scope or the site-wide requirement. Save edits before submitting to a separate layout.publish user. The selected revision, current publication, content digest, editor and publisher are checked at decision and publication. An approval is consumed in the same transaction as the publication. Requested changes require a new submission. In-app notices use deduplication keys and can be retried. Backup includes pending snapshots. Pause publication and reconcile pending decisions before reverting to an older writer.

## Scheduled publication

Select a future local time for an approved version. The review stores UTC, the display zone and a monotonically increasing generation. A durable job uses delayMs and a generation-specific dedupeKey. Startup replays incomplete hand-offs. Old or cancelled generations do nothing. At execution the worker verifies current grants, active accounts, digest and site revision. Consuming the generation, using the approval and publishing happen in one MongoDB transaction. Replaying a completed job is a no-op. To halt only Studio scheduling set STUDIO_SCHEDULES_DISABLED=1 on web and workers. Check pending and blocked reviews against publication history before re-enabling. Cancel individual schedules without clearing the shared queue.
