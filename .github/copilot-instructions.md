# Copilot instructions for TagcardsInbox

## Project snapshot
- This workspace is a **design/research doc set** for a Thunderbird 147 MailExtension that injects UI into the thread pane via **WebExtension Experiments**.
- Core technical constraints and architecture are documented in:
  - [docs/howto.md](docs/howto.md)
  - [docs/implementation-plan.md](docs/implementation-plan.md)
  - [docs/research.md](docs/research.md)
  - [docs/checklist.md](docs/checklist.md)
  - [docs/design-card.md](docs/design-card.md)
  - [docs/css-classes.md](docs/css-classes.md)

## Big-picture architecture (from docs)
- Use MV3 + **experiment API** to access `about:3pane` and the thread pane DOM.
- Split responsibilities:
  - **Background service worker** computes render models on folder/mail events.
  - **Experiment parent script** injects/maintains DOM in the thread pane and survives re-renders.
  - **Options UI** stores settings and provides live preview (planned).
- Data flow: settings or folder changes → background recompute → experiment `render()`/`refresh()`.
- Do code splitting/shared modules via ES modules in `js/shared/` and import them where needed. When probably used in both options.js and background.js, put in shared.

## Project-specific conventions/patterns
- **Thread pane injection requires experiments**; normal content scripts cannot run in `about:3pane`.
- Prefer **DOM injection + MutationObserver** over modifying `gDBView` internals.
- Use **scanDepth** (default 200) to limit message processing and keep UI responsive.
- Prefer **sticky strip above list** rather than inserting a fake row into the virtualized list.

## Integration points & APIs to reference
- `mailTabs.onDisplayedFolderChanged`, `messages.*`, `messages.tags.list()` (permission: `messagesTagsList`).
- Access `about:3pane` via `window.gTabmail.currentAbout3Pane` or `currentTabInfo.chromeBrowser.contentWindow`.
- Tag data often lives in `msgHdr.getStringProperty("keywords")`; map via tag service.

## Workflow notes
- Debugging depends on **Thunderbird Developer Toolbox** (inspect `about:3pane`, verify selectors).
- No build/test commands are defined in this repo; consult Thunderbird docs linked above.

## When updating docs
- Keep the **Thunderbird 147** target explicit.
- If adding selectors or DOM anchors, cite where they were observed and keep fallbacks.
- Preserve the performance checklist and debounce guidance in the plan doc.

## Useful references
- **Thunderbird** mcp for documentation
- **https://webextension-api.thunderbird.net/en/latest/** for WebExtension APIs
- **https://developer.thunderbird.net/add-ons/about-add-ons** for add-on development