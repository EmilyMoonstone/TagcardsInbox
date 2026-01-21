# Tag Cards Inbox — Implementation Checklist (TB 147)

> Keep this checklist in sync with the workspace whenever changes are made.

## ✅ Implemented
- MV3 manifest scaffold with permissions and experiment API wiring
- Background service worker with:
  - settings defaults + storage sync
  - recompute pipeline + debounce
  - tag listing cache
  - folder-visibility rules
  - scan-depth aggregation of unread/tagged messages
  - hidden-message ID collection (visual hide)
  - listeners for folder change + mail updates
- Experiment API schema for render/hide/refresh
- Experiment parent script that:
  - injects sticky strip into thread pane
  - renders tag cards + sender previews
  - applies theme-aware styling
  - maintains DOM via MutationObserver
  - (best-effort) hides rows via `data-message-id`
- Options UI (HTML/CSS/JS):
  - tag selection + chips
  - appearance toggles
  - scan depth
  - live preview
- Cards always shown (visibility options removed)
- i18n strings for EN/DE
- Settings validation (scan depth/max lines clamped)
- Tag card click selects newest unread tagged message (best effort)
- Hidden-row selector broadened for alternate data attributes
- Cards view detection (best-effort heuristics)
- Recompute on mail tab activation
- Unified inbox guard extended
- `refresh` calls wired on tab changes
- Tag extraction fallback for string tags
- Strip padding applied to list container (best-effort)
- Tagged messages always hidden in parent view
- Tag card click applies tag filter (best-effort quick filter)
- Unread sender preview uses Thunderbird unread classes
- Tag cards use Thunderbird card layout classes
- Left tag color dot marker added
- Sender preview grouped with per-sender unread counts
- Overflow "+N" appended to sender preview
- Preview rendered as sender tokens with bullets
- Preview clamped via `.subject`
- Sender names bold; counts normal weight
- Sender-style strings removed from locales
- Overflow "+N" kept visible via last-token truncation (best-effort)
- List container discovery hardened (threadTree fallback)
- Hidden row selector expanded (more data-* ids)
- Tag extraction handles more keyword/tag shapes
- Thread pane selectors broadened (table/role fallbacks)
- Hidden-row message-id discovery checks nested nodes
- Hidden-row class applied to row container element
- Options live preview uses real folder data with mail-tab fallback
- Options live preview base selector added

## ⏭️ Next
- Verify and harden thread-pane selectors for TB 147 in experiment
- Confirm row selector/attribute for hiding (`data-message-id` may differ)
- Validate tag extraction in message query results (fallback keywords vs `message.tags`)
- Manual QA in TB Developer Toolbox

## 🧪 QA Notes (to run in TB)
- Switch folders, sort order, and view modes; confirm strip persists
- Check dark/light theme styling
- Verify unread counts vs scan depth
- Confirm unified inbox behavior
- Ensure options changes apply quickly
