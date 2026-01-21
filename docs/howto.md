# How to build “Tag Badges in Card View” for Thunderbird 147 (like the screenshot)

**Target:** Thunderbird **147.0**  
**Goal:** In the **message list (Cards View)**, show each message’s **tags as pill badges with text**, similar to how tags are shown when a message is opened — but directly on the mail cards in the inbox list.

This guide assumes you’re building a **MailExtension (MV3)** and you’re okay using a **WebExtension Experiment** (needed, because Thunderbird does not expose a first-class API to modify the thread pane’s row UI).

---

## What you’re recreating (from the screenshot)

For every message card in the thread pane:

- A **row of pills** under the subject/preview line.
- Each pill shows:
  - **tag name** (e.g. `Einladung`, `Veranstaltung`, `Antwort erforderlich`)
  - optional **tag color** (background or border)
- Layout rules:
  - pills wrap to next line if needed (or clamp to one line)
  - respects row height + doesn’t break selection/hover visuals

---

## 0) Why you need an Experiment (and what it buys you)

The thread pane (message list) lives inside Thunderbird’s privileged UI (`about:3pane`).  
Normal WebExtension content scripts **cannot** run there. The supported UI hooks are things like toolbar buttons and menus — not “inject DOM inside message rows”.

A **WebExtension Experiment** lets you run privileged code that can:

- access the main 3-pane window (`mail:3pane`)
- access the thread pane DOM
- attach MutationObservers
- read message data via internal objects (`gDBView`, `nsIMsgDBHdr`, tag service)

That’s exactly what we need.

---

## 1) Project skeleton

Suggested file layout:

```
tag-badges-cardview/
  manifest.json
  js/
    background.js
  options/
    options.html
    options.js
    options.css
  experiments/
    threadPaneTags.schema.json
    threadPaneTags.js
```

### Minimal manifest (MV3)

```jsonc
{
  "manifest_version": 3,
  "name": "Tag Badges in Card View",
  "version": "0.1.0",
  "description": "Show Thunderbird tags as text badges in Cards View message list.",
  "background": { "service_worker": "js/background.js" },
  "permissions": [
    "storage",
    "mailTabs",
    "messagesRead"
  ],
  "options_ui": {
    "page": "options/options.html",
    "open_in_tab": true
  },
  "experiment_apis": {
    "threadPaneTags": {
      "schema": "experiments/threadPaneTags.schema.json",
      "parent": {
        "scopes": ["addon_parent"],
        "paths": [["threadPaneTags"]],
        "script": "experiments/threadPaneTags.js"
      }
    }
  }
}
```

**Notes**
- `messagesRead` is useful if you later decide to fetch tag keys via `browser.messages.*`.  
- With an experiment you can often skip message APIs and read tags from `nsIMsgDBHdr` + tag service instead.

---

## 2) Experiment API: schema

Create `experiments/threadPaneTags.schema.json`:

```json
[
  {
    "namespace": "threadPaneTags",
    "functions": [
      {
        "name": "enable",
        "type": "function",
        "parameters": [
          {
            "name": "config",
            "type": "object",
            "properties": {
              "maxTags": { "type": "integer" },
              "showColors": { "type": "boolean" },
              "compact": { "type": "boolean" }
            }
          }
        ]
      },
      {
        "name": "disable",
        "type": "function"
      },
      {
        "name": "refresh",
        "type": "function"
      }
    ]
  }
]
```

---

## 3) Experiment implementation (core idea)

Create `experiments/threadPaneTags.js`.

### Responsibilities
- Find the active **3-pane** window
- Find the **thread list container** (Cards View rows live here)
- Attach a **MutationObserver** to detect (re)rendered rows
- For each row:
  - determine which message it represents
  - read tag keys
  - map keys → `{ name, color }`
  - render a pill container into the row DOM
- Keep it fast (virtualized list means rows are reused)

### The “three hard parts”

1) **Finding the right DOM anchor** inside a card row  
2) **Mapping a row → message header** reliably  
3) **Surviving rerenders** (folder switch, sort, quick filter, new mail)

You will solve (1) by inspecting the DOM in Thunderbird’s Developer Toolbox.  
You solve (2) either via:
- row attributes (some builds expose a message key/id on the row), or
- using row index + `gDBView.getMsgHdrAt(index)`, or
- hooking a row’s internal “set message header” method (most stable, but depends on TB internals)
You solve (3) with MutationObserver + a weak cache.

### Practical strategy that usually works

- Observe the container that holds the list rows.
- When a row element appears, decorate it once.
- If rows get recycled, re-decorate when the row’s message changes (track a per-row “signature”).

#### Pseudocode blueprint

```js
// (conceptual) in experiment context
const { Services } = ChromeUtils.import("resource://gre/modules/Services.jsm");
const { MailServices } = ChromeUtils.import("resource:///modules/MailServices.jsm");

function getMail3PaneWindow() {
  return Services.wm.getMostRecentWindow("mail:3pane");
}

// Helper: tag key -> { name, color }
function buildTagMap() {
  // Thunderbird stores tags as "keys" with labels + colors in tag service.
  // Internals vary; in many builds: MailServices.tags.getAllTags() exists.
  const map = new Map();
  for (let tag of MailServices.tags.getAllTags()) {
    map.set(tag.key, { name: tag.tag, color: tag.color || null });
  }
  return map;
}
```

**Important:** internal module import paths can differ by version/channel. If an import fails, use Searchfox / Developer Toolbox console to locate the correct module path for your TB 147 build.

---

## 4) DOM: finding the card row + insertion point

### Step-by-step DOM discovery

1) Open Thunderbird  
2) Go to **Tools → Developer Tools → Developer Toolbox**  
3) Use the element picker and click a message **card** in the list  
4) Identify:
   - the row element tag/class (e.g. `thread-row`, `li`, `tr`, etc.)
   - the node that contains subject/preview (your insert anchor)
   - a stable container ID for the list (often something like `threadTree`)

Write down:

- **ROW_SELECTOR** → how to select one row node  
- **LIST_CONTAINER_SELECTOR** → the parent to observe  
- **INSERT_ANCHOR_SELECTOR** → where inside the row to attach your badges

Example placeholders (you must adapt):
```js
const LIST_CONTAINER_SELECTOR = "#threadTree";
const ROW_SELECTOR = ".thread-row";            // or "thread-row"
const INSERT_ANCHOR_SELECTOR = ".subject-line"; // pick an element near subject/preview
```

---

## 5) Mapping a row → its tags

### Option A (best if available): row exposes message ID/key
Sometimes the row element includes a dataset attribute like:
- `data-message-id`
- `data-key`
- `data-uri`
- `data-view-index`

If you find a stable attribute, you can:
- call `browser.messages.get(messageId)` (if it’s an extension messageId), or
- convert the internal header from URI/key.

### Option B (common): use `gDBView` + view index
In `about:3pane` there’s typically a `gDBView` (message list view). If you can get a row’s **view index**, you can fetch its message header:

```js
let msgHdr = mail3Pane.gDBView.getMsgHdrAt(viewIndex);
```
Then read its tags/keywords from `msgHdr`.

How to get tags:
- Many builds store tag keys in the message header’s “keywords” string property.
- You can parse it into keys and map to names/colors via the tag service.

Example conceptual parsing:
```js
let keywords = msgHdr.getStringProperty("keywords"); // "tag1 tag2 $label1"
let keys = keywords.split(/\s+/).filter(k => k && k.startsWith("$label") || k.startsWith("tag"));
```
**You must confirm the exact keywords format in your environment.**

### Option C (most stable, most internal): hook the row render/update function
If the card rows are custom elements/classes with a method like `setMessage` / `update` / `connectedCallback`, you can monkey-patch it and always receive the message header object when the row binds data.

This tends to survive virtualization best because you always decorate when the row’s message changes.

---

## 6) Rendering the pill badges

### DOM structure to inject (recommended)

Inject a container like:

```html
<div class="tb-tag-badges" role="list" aria-label="Tags">
  <span class="tb-tag-badge" role="listitem" style="--tag-color:#7A0D53">Einladung</span>
  <span class="tb-tag-badge" role="listitem" style="--tag-color:#008CB6">Veranstaltung</span>
</div>
```

### Styling (CSS)

Use a `<style>` element injected into `about:3pane` document, or add a stylesheet via experiment logic.

```css
.tb-tag-badges{
  display:flex;
  flex-wrap:wrap;
  gap:6px;
  margin-top:6px;
}

.tb-tag-badge{
  font-size: 0.85em;
  line-height: 1.2;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--tag-color, currentColor) 65%, transparent);
  background: color-mix(in srgb, var(--tag-color, currentColor) 25%, transparent);
  white-space: nowrap;
}
```

**Tips to match Thunderbird look**
- Use `em` sizing so it scales with Thunderbird’s UI font size.
- Don’t hardcode colors; use the tag’s color as a CSS custom property.
- Keep badge DOM minimal; message list is performance-sensitive.

---

## 7) Handling updates (dynamic behavior)

You need to refresh in these cases:
- user switches folder
- message list rerenders (sorting, threading, card view toggles)
- tags change on a message
- new mail arrives

### Minimal update loop (good enough to start)
- MutationObserver handles rerenders
- A “refresh” function clears caches and re-decorates visible rows
- Background listens to folder changes and calls `refresh`

#### js/background.js (conceptual)
```js
async function loadConfig() {
  return (await browser.storage.local.get({
    maxTags: 4,
    showColors: true,
    compact: false
  }));
}

browser.runtime.onStartup.addListener(async () => {
  const config = await loadConfig();
  await browser.threadPaneTags.enable(config);
});

browser.mailTabs.onDisplayedFolderChanged?.addListener(async () => {
  await browser.threadPaneTags.refresh();
});
```

**Note:** API event names can differ; use the WebExtension API docs for your TB version and verify what `mailTabs` events exist in 147.

---

## 8) Performance checklist (don’t skip this)

Message list rendering is hot code. Keep your add-on lightweight:

- Only decorate **visible** rows (virtualized list already helps)
- Use a `WeakMap` / `WeakSet` to avoid reprocessing the same row repeatedly
- Debounce mutation bursts (e.g. `requestAnimationFrame` or a 50–100ms timer)
- Don’t call `browser.messages.get()` for every row if you can read tags from `msgHdr` directly
- Avoid layout thrash:
  - build badge HTML with `DocumentFragment`
  - replace container in one operation
- Provide user options:
  - max number of tags per row (e.g. 3–6)
  - “+3” overflow indicator
  - compact mode (smaller pills)

---

## 9) Debugging workflow

1) Load the add-on temporarily:
   - **Add-ons Manager → Debug Add-ons → Load Temporary Add-on…**
2) Open Developer Toolbox and inspect `about:3pane`
3) In the console, verify your selectors:
   - Does `document.querySelector(LIST_CONTAINER_SELECTOR)` exist?
   - Do you see rows with `document.querySelectorAll(ROW_SELECTOR)`?
4) Add `console.log()` in your experiment code:
   - when observer attaches
   - when a row is decorated
   - when tags are found/mapped

---

## 10) “Done” criteria checklist (matches the screenshot)

- [ ] Tags appear as **rounded pills** below subject/preview
- [ ] Colors match Thunderbird tags (or use subtle tint)
- [ ] Works in **Cards View**
- [ ] Doesn’t break selection / hover / keyboard nav
- [ ] Updates when tags change and when folder switches
- [ ] Performs well in big inboxes (no stutter scrolling)

---

## Appendix: recommended MVP decisions

**If you want the fastest “it works” version:**
- Use DOM injection + MutationObserver
- For tag data, parse `msgHdr.getStringProperty("keywords")`
- Map keys via tag service
- Render a minimal badge row (no icons, no menus)

Then iterate:
- add options page (max tags, compact mode)
- add click behavior (e.g. clicking a badge filters)
- add graceful fallback in Table View

---

## Next step (if you want): a concrete “starter template” repo

If you tell me:
1) what the row element is called in your DOM (from Developer Toolbox), and  
2) what attribute (if any) links a row to a message (dataset/key/index),  

…I can turn this into a **copy/paste runnable starter** with working selectors and a first-pass tag parser for TB 147.
