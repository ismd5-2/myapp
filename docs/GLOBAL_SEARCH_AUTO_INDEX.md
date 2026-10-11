# Zero-config Global Search

The quick search has no separate manually maintained Core/Admin index.
It discovers destinations from existing sources:

- Core URLs from safe GET page routes and links in the Metronic EJS views.
- Profile tab URLs from existing account UI.
- Admin tab URLs, names and permission requirements from the existing Admin UI definitions.
- Active Addons directly from MongoDB, filtered by addon access policy.
- Enabled published custom pages from the layout document.

Developers **do not add entries to a search-specific array**. To make a new feature
searchable, implement it as an ordinary navigable page, a visible tab in the
existing admin interface, an installed Addon, or a published custom page.
No separate rebuild job or index command is required. Static navigation
sources are refreshed on demand every 30 seconds; DB-backed entries use live
queries. Deploying modified code still requires the normal application deploy.

Search is limited to destinations, not private records, background jobs or raw
API endpoints. Future feature code with no navigable entry cannot safely be
made discoverable merely by scanning source code. Existing auth and route
permissions continue to determine actual access.

Source: services/searchDiscovery.js, services/globalSearch.js.
