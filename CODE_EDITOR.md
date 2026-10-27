# Code Editor

Open Admin → Advanced System → Code editor at /admin?tab=core&coreTab=codeEditor.

1. Open and edit the source files you need in separate tabs.
2. Save each edited tab. Save writes only your private draft.
3. Inspect Changed files for the saved additions, modifications and deletions.
4. Press Push GitHub once to submit the batch as one commit and pull request.
5. The host checks the candidate; GitHub CI must pass before merge.
6. Production uses the existing deployment pipeline. Wait for the verified deployed state and check the changed behavior.

Use / and each folder name in the breadcrumb to jump to an ancestor without closing your file tabs. Source conflicts require preserving the draft and comparing with the deployed file.

Full operational limits and recovery: docs/CODE_EDITOR_PUBLISH.md.
