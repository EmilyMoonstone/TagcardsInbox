# Detailed Implementation Plan — “Tag Cards in Card View” (Thunderbird 147.0)

## What we’re building

A Thunderbird **147.0** MailExtension (MV3) that inserts a **dynamic “tag summary cards” strip** at the top of the **message list (Cards View)**, like in your screenshot:

- Each **tag card** represents one configured Thunderbird **message tag**.
- Each tag card shows:
  - **Tag name**
  - **Unread count** (within the *currently displayed folder*)
  - A **compact sender preview** from recent **unread** messages carrying that tag.
- Optional: **hide messages** that are “covered by tag cards” from the regular list (visual-only hide).
- The add-on is:
  - **i18n-ready** (English + German UI)
  - **Light/Dark mode-ready**
  - **Folder-scoped** (only look at messages in the **currently displayed folder**)
  - **Dynamic** (updates on folder changes + mail changes)

> **Important technical constraint**: inserting UI into the thread pane requires a **WebExtension Experiment**, because Thunderbird does not expose a supported API to modify the thread-pane row UI directly. The plan uses an experiment to inject and maintain the “tag cards” strip in `about:3pane` (the 3-pane UI).

---

## 1) Requirements checklist

### General
- ✅ Thunderbird **147.0**
- ✅ MV3 extension with service worker
- ✅ i18n (English + German) for all add-on UI strings
- ✅ Light/Dark mode (cards strip and options)
- ✅ Data scope = **currently displayed folder** (including unified folders when they’re displayed)
- ✅ Dynamic updates

### Options (must-have)
1) **Live preview** of how cards would look in **Unified Inbox**
   - fallback UI if:
     - no tags selected, or
     - selected tags have **no unread mails** in unified inbox
2) **Visibility**
   - all inboxes
   - all folders
   - only specific folders
3) **Appearance**
   - senders as **text** (default) or **chips**
   - **max lines** (default 2)
   - **hide messages included under tags from general card view** (default false)
4) **Data**
   - choose which tags create cards:
     - searchable dropdown
     - selected tags displayed as chips with “x” remove
   - **scan depth**: how many of the newest messages of current folder to inspect (default **200**) for **unread + tag**

---

## 2) High-level architecture

### Components
1) **Background service worker** (`js/background.js`)
   - Loads/saves settings (storage)
   - Watches Thunderbird events (folder displayed, mail changes)
   - Computes “card data” for the current folder
   - Calls the **experiment API** to render/update the strip
2) **Experiment API** (`experiments/threadPaneTagCards.js`)
   - Privileged code that can access `mail:3pane` and `about:3pane`
   - Injects the strip DOM
   - Keeps it alive across re-renders (MutationObserver)
   - (Optional) hides message rows (DOM-only hide)
3) **Options UI** (`options/options.html/js/css`)
   - Renders controls + **live preview**
   - Reads tags list and folder list via background messages
   - Writes settings to storage (with immediate apply)

### Data flow
```
User changes settings (Options)
  -> storage.local update
  -> background recompute if needed
  -> experiment.updateCards(...) to refresh UI in 3-pane

Folder changes / new mail / tags change
  -> background recompute
  -> experiment.updateCards(...)
```

---

## 3) Permissions (minimal-but-realistic)

### Required
- `storage` (options persistence)
- `mailTabs` (detect displayed folder / active mail tab events)
- `messagesRead` (read message metadata for preview + cards)
- `accountsRead` (needed for folder objects in some APIs & to show folder picker reliably)

### Optional (only if you later add tag editing)
- `messagesTagsList` (list tags) — recommended for clean tag listing
- `messagesUpdate` (only if you want to modify tags/read state from UI)

> In Thunderbird MV3, tag listing lives under **`messages.tags`** and the permission for listing tags is **`messagesTagsList`**.  
> In MV3 message queries, filters use `folderId` (not `folder`) and `read` (not `unread`).

---

## 4) Data model

### 4.1 Settings schema (storage.local)

```ts
type VisibilityMode = "allFolders" | "allInboxes" | "onlySpecific";

type SenderStyle = "text" | "chips";

type Settings = {
  version: 1;

  // Data
  selectedTagKeys: string[];         // ordered list of tag keys
  scanDepth: number;                 // default 200

  // Visibility
  visibilityMode: VisibilityMode;
  allowedFolderIds: string[];        // folderId strings (only used for onlySpecific)

  // Appearance
  senderStyle: SenderStyle;          // default "text"
  maxLines: number;                  // default 2
  hideTaggedMessages: boolean;       // default false

  // UX toggles (future-proof)
  showCounts: boolean;               // default true
  showTagColorAccent: boolean;       // default true
};
```

### 4.2 Runtime view model (computed per displayed folder)

```ts
type TagCardVM = {
  tagKey: string;
  tagName: string;
  tagColor?: string;      // "#RRGGBB"
  unreadCount: number;    // within scanDepth (by design)
  senders: string[];      // already deduped & sorted by recency
};

type RenderModel = {
  folderId: string;
  isCardsView: boolean;     // derived (best-effort)
  cards: TagCardVM[];
  hiddenMessageIds?: number[]; // when hideTaggedMessages = true
};
```

---

## 5) Core behavior spec

### 5.1 When does the strip show?
On every `mailTabs.onDisplayedFolderChanged`, evaluate:

- **Visibility mode**
  - `allFolders`: show everywhere (except special/unsupported views if needed)
  - `allInboxes`: show when `displayedFolder.type === "inbox"` *or* when folder is unified inbox
  - `onlySpecific`: show only if displayed folderId is in `allowedFolderIds`
- If not eligible → call `experiment.hideStrip()` for that tab/window.

### 5.2 What messages are considered?
Always **only messages in the currently displayed folder**.

- If the folder is a **unified folder**, the message query against that folder should naturally return the unified contents (as Thunderbird shows them). Do not expand into other folders unless you later find unified folder queries don’t behave as expected.
- We intentionally do **not** scan other folders unless they are part of the displayed unified folder.

### 5.3 Scan depth definition
- We only inspect the **newest `scanDepth` messages** in the displayed folder.
- All counts/senders are therefore “within scanDepth” (this is a deliberate performance tradeoff).
- The card shows unreadCount within this slice.
- If you want “true unread count”, that’s a second query (potentially expensive) — keep that as a future option.

---

## 6) Background worker: event wiring & recompute pipeline

### 6.1 Event listeners
Register in `js/background.js`:

- `mailTabs.onDisplayedFolderChanged`  
  Recompute cards for the new folder.

- `mailTabs.onSelectedMessagesChanged` (optional)  
  Only needed if you want to adapt the strip based on selection (not required now).

- `messages.onNewMailReceived` (or the equivalent in TB 147; confirm exact event name)  
  Debounced recompute for the active tab if the new mail landed in the currently displayed folder.

- `messages.onUpdated` / `messages.onMoved` / `messages.onDeleted` (optional, if available)  
  Recompute when read state or tags changed in the displayed folder.

> Use a **debounce** (e.g. 250–500ms) per tab to avoid thrashing on bursts.

### 6.2 Tab/folder state tracking
Maintain:

```ts
activeMailTabs: Map<tabId, { folderId: string, lastRenderHash: string }>
```

On folder changed:
1) store folderId for tab
2) call `recomputeAndRender(tabId, folderId)`

### 6.3 Recompute function outline

```ts
async function recomputeAndRender(tabId, folderId) {
  const settings = await loadSettings();
  if (!shouldShowInFolder(settings, folderId)) {
    await browser.threadPaneTagCards.hide({ tabId });
    return;
  }

  const tags = await listTags(); // messages.tags.list + map by key
  const cards = await buildCardsForFolder(folderId, settings, tags);
  const hidden = settings.hideTaggedMessages
    ? computeHiddenMessageIds(cards)  // based on actual matched messages
    : [];

  await browser.threadPaneTagCards.render({
    tabId,
    folderId,
    settings: pickRenderSettings(settings),
    cards,
    hiddenMessageIds: hidden
  });
}
```

---

## 7) Building card data (the important part)

### 7.1 Tag list
Use `messages.tags.list()` (requires `messagesTagsList`) to get:
- `key`, `tag` (name), `color`

Cache it in memory and refresh occasionally (or on options page open).

### 7.2 Query messages efficiently
Thunderbird MV3 uses paginated message lists; for performance, you want to:
- query only the **displayed folder**
- sort by **date descending**
- stop after collecting `scanDepth` messages

**Key MV3 gotchas**
- Query filter uses `folderId` (not folder object)
- Query uses `read` boolean (not `unread`)

#### Approach A (best if query supports tags + read filter)
For each selected tagKey:
- query unread messages with that tag in folder, limit scanDepth
- you get direct matches without scanning everything

#### Approach B (fallback: scan newest N once)
1) Fetch newest `scanDepth` messages for folder (single query)
2) For each message:
   - check `read === false`
   - check `tags` contains selected tagKey (or keywords contain it)
3) Aggregate results per tagKey

This is usually simpler and minimizes API calls:
- 1 “list newest N” query per recompute
- then pure JS aggregation

### 7.3 Aggregation algorithm (scan-once)
Given `messages[]` (newest first):

For each selectedTagKey create accumulator:
- `unreadCount = 0`
- `senders = []`
- `senderSet = new Set()`

For each message in messages:
- skip if `message.read === true`
- determine messageTags (tag keys):
  - prefer `message.tags` if provided
  - fallback to `message.headers.keywords` parsing if needed (last resort)
- for each selectedTagKey present:
  - unreadCount++
  - sender = normalizeSender(message.author)
  - if not in senderSet:
    - push to senders
    - senderSet.add(sender)
Stop conditions:
- still scan all `scanDepth` messages to keep unreadCount stable
- but you can stop collecting senders for a tag once:
  - sender list hits a computed cap (based on maxLines & style)

### 7.4 Sender formatting rules
- **Text mode:** show “Alice • Bob • Carol …” with line clamp
- **Chip mode:** show pill chips per sender; wrap with max lines clamp

Normalization:
- Prefer the display name part of `author` if present.
- If empty, fall back to email address.

### 7.5 “Hide messages included under tags” rule
Interpretation (recommended for v1):
- Hide **unread messages** that have **any selected tag key**.
- Only hide within the displayed folder.
- Only hide messages that are within `scanDepth` slice (keeps it predictable and avoids huge hidden sets).

Implementation detail:
- While scanning newest N, collect `hiddenMessageIds` for messages that match any selected tag + unread.

---

## 8) Experiment: injecting the strip into `about:3pane`

### 8.1 Experiment API surface (suggested)
`experiments/threadPaneTagCards.schema.json` exposes:

- `enable()` / `disable()`
- `render({ tabId, folderId, settings, cards, hiddenMessageIds })`
- `hide({ tabId })`
- `refresh({ tabId })` (re-find anchors and reattach observers)

### 8.2 Where to inject (robust strategy)
**Do not** insert fake rows inside the actual virtualized list items if it breaks indexing.

Instead:
- Inject a **strip container** into the thread pane **scroll area** as a *sticky header*.
- Add top padding/margin to the list so the first real message card doesn’t overlap.

This reliably matches the “looks like part of the list” vibe while avoiding row-index offset bugs.

#### Anchor discovery process (dev-time)
In Developer Toolbox, locate:
- thread pane wrapper element (scroll container)
- the element containing the message list (table/list)
- a stable parent to host the strip

Store selectors as constants in experiment code and keep them resilient:
- prefer IDs over classes
- fallback to alternative selectors

### 8.3 DOM structure

```html
<div id="tb-tagcards-strip" class="tb-tagcards-strip" aria-label="Tag cards">
  <button class="tb-tagcard" data-tagkey="newsletter">
    <div class="tb-tagcard-title">
      <span class="tb-tagcard-name">Newsletter</span>
      <span class="tb-tagcard-count">253</span>
    </div>
    <div class="tb-tagcard-senders tb-tagcard-senders--text">
      Supabase • Ant at Supabase • bonify • Lucid • Lisa Stein ...
    </div>
  </button>
  ...
</div>
```

Accessibility:
- use `<button>` elements (keyboard + focus by default)
- `aria-label` per card like: “Newsletter, 253 unread, senders: Supabase, Ant …”

### 8.4 Styling (dark/light ready)
Principles:
- inherit Thunderbird fonts
- use Thunderbird CSS variables if possible
- avoid hard-coded colors; derive via `currentColor` + `color-mix()`
- set `color-scheme: light dark;` on your root

Example CSS strategy:
- background: `color-mix(in srgb, currentColor 8%, transparent)`
- border: `color-mix(in srgb, currentColor 20%, transparent)`
- hover: slightly higher mix
- keep all spacing consistent with message cards (inspect + match)

### 8.5 Keeping it alive (MutationObserver)
Thread pane rerenders frequently. Use:

- a `MutationObserver` on the thread pane root
- if your strip is removed, re-inject it
- if the list container is recreated (switching layouts), re-find anchors

Store per-window state:
```ts
windowState: Map<windowId, { stripEl, observer, lastFolderId }>
```

### 8.6 Handling clicks
When user clicks a tag card:
- send runtime message to background: `{ type: "TAGCARD_CLICK", tagKey, folderId }`

v1 behavior suggestions:
- **Toggle a visual filter** (optional): when active, hide all non-matching messages (DOM-only)
- or just scroll to the first matching message (nice low-risk behavior)

---

## 9) Experiment: hiding messages (optional feature)

### 9.1 Reality: this is visual-only
We are **not** removing messages from Thunderbird’s data view.
We hide DOM rows that correspond to certain messageIds.

### 9.2 Mapping DOM row -> messageId
This is the tricky bit and may require some DOM spelunking.

Possible strategies (try in this order):
1) **Dataset attribute** on row element contains a messageId or stable key
2) Row index -> `gDBView.getMsgHdrAt(index)` (internal; brittle)
3) Hook row’s “bind message” function (most stable under virtualization, but internal)

v1 recommendation:
- implement a best-effort mapping, and if mapping fails → silently disable hiding (don’t break the UI).

### 9.3 Hide mechanism
- add a CSS class to rows that should be hidden: `.tb-tagcards-hidden { display:none !important; }`
- apply/remove during row decoration on visible rows only

---

## 10) Options UI (detailed)

### 10.1 Information architecture
Tabs/sections (single page):

1) **Preview**
2) **Visibility**
3) **Appearance**
4) **Data**
5) (Optional) **Advanced / Debug**

### 10.2 Preview section (Unified Inbox)
Goal: “live preview as the cards would be displayed in unified inbox”.

Implementation approach:
- Options page requests preview data from background:
  - `{ type: "GET_PREVIEW", scope: "unifiedInbox" }`
- Background:
  - finds the Unified Inbox folderId
  - computes cards with current settings
  - returns `RenderModel` + `sampleMessageCount`

Fallback logic:
- No selected tags → show an i18n message “Select tags to preview”
- Selected tags but no unread matches → show “No unread messages for selected tags”
- Unified inbox missing (edge case) → show “Unified Inbox not available”

The preview component should use the **exact same card renderer** (HTML/CSS) as the injected strip, so you don’t get mismatch bugs.

### 10.3 Visibility section
Controls:
- Radio group:
  - All folders
  - All inboxes
  - Only specific folders
- If “Only specific folders”:
  - folder picker (tree)
  - selected folders shown as chips/list with remove

Folder list source:
- Use accounts/folders APIs to build a tree (requires `accountsRead`).
- Consider `folders.query` to locate inbox folders quickly.

### 10.4 Appearance section
Controls:
- Sender style:
  - text (default)
  - chips
- Max lines:
  - number input / stepper (default 2; min 1; max maybe 5)
- Hide messages covered by tag cards:
  - checkbox (default false)

Preview updates live as user changes settings (debounce 150ms).

### 10.5 Data section
Controls:
- Tag picker:
  - search input
  - dropdown results list (keyboard accessible)
  - selecting adds to `selectedTagKeys`
  - selected tags displayed as chips with “x” remove
  - optional reorder (drag) later
- Scan depth:
  - number input (default 200)
  - helper text: “Only newest N messages are scanned for unread+tag matches.”

Tag list source:
- `messages.tags.list()` (permission `messagesTagsList`)

---

## 11) Internationalization (en + de)

### 11.1 File structure
```
_locales/
  en/messages.json
  de/messages.json
```

### 11.2 What gets translated
Translate **only add-on UI strings**:
- section titles
- labels + helper text
- fallback states (no tags selected / no unread)
- button tooltips / aria-label templates

Do **not** translate user-created tag names (they’re data).

### 11.3 Using i18n in options
- Use `browser.i18n.getMessage("key")` and a tiny helper:
  - `data-i18n="settings_title"` to auto-fill text nodes

### 11.4 Using i18n inside injected strip
Since the experiment runs privileged code, simplest approach:
- background prepares localized strings and passes them in `render()` payload:
  - e.g. `strings.noUnread`, `strings.unreadLabel`, etc.
This avoids needing i18n helpers inside experiment context.

---

## 12) Light/Dark mode support

### 12.1 In the injected UI (about:3pane)
- Inherit Thunderbird’s colors and fonts
- Prefer `currentColor` + `color-mix()`
- Avoid hard-coded “white/black” backgrounds
- Use `outline` for focus, not box-shadow

### 12.2 In options page
- Use `color-scheme: light dark;`
- Base colors on `prefers-color-scheme`
- Optional enhancement: read `browser.theme.getCurrent()` and adapt accent color (nice-to-have)

---

## 13) Performance & stability safeguards

- **Single scan per recompute** (scan newest N once, aggregate for all tags)
- Debounce recompute on bursts (new mail sync)
- Cache tag list and only refresh occasionally
- In experiment:
  - keep MutationObserver cheap
  - minimize DOM churn: update with DocumentFragment, not repeated innerHTML
- Never block UI: all heavy work is async

---

## 14) Milestones (build order)

### Milestone 1 — Static strip prototype
- Experiment injects a strip with two hardcoded cards
- Styling matches message cards (close enough)
- Sticky positioning works

### Milestone 2 — Real data for current folder
- Background listens to `onDisplayedFolderChanged`
- Computes cards from newest N messages in displayed folder
- Renders via experiment

### Milestone 3 — Options page v1
- Select tags (search + chips)
- Set scanDepth, senderStyle, maxLines
- Live preview (unified inbox) with fallbacks

### Milestone 4 — Visibility rules
- Implement allFolders / allInboxes / onlySpecific
- Folder picker UI + persistence

### Milestone 5 — Hide-messages feature (optional, guarded)
- Implement best-effort DOM row mapping
- Hide only when mapping is reliable; otherwise auto-disable + show debug note

### Milestone 6 — Polish
- Full i18n coverage
- keyboard + aria labels
- robust reinjection across view switches
- performance profiling on big inbox

---

## 15) Known tricky points (call them out early)

1) **DOM anchors differ** between builds/themes/layout modes. You’ll need a short “DOM discovery” step and a resilient selector strategy.
2) **Unified inbox folder detection** can be tricky. Use folder properties (like `isUnified`) when possible, and keep a fallback strategy.
3) “Hide messages” requires a stable mapping from visible row DOM -> message id. Plan it as optional and failure-tolerant.

---

## 16) Concrete next info needed (for the *actual code*)

To turn this plan into an implementation that works out-of-the-box on your machine, the only “unknown” is the exact DOM anchor in TB 147 Cards View.

From Developer Toolbox, grab:
- the ID/class of the message list scroll container
- the ID/class of the main list element
- a screenshot of the DOM around the first card row

With that, we can lock selectors and make the experiment injection rock-solid.
