# Deep Research: Injecting a Non-Message “Card” Into Thunderbird 147’s Message List (Card View)

**Target:** Thunderbird **147.0**  
**Goal:** Show a **dynamic, mail-like card** in the message list (Cards View / thread pane) that **is not an actual message**.

> **Reality check:** Thunderbird’s public MailExtension (WebExtension) APIs don’t currently provide an official way to insert arbitrary, non-message rows into the thread pane. For thread-pane UI changes, you generally end up using **WebExtension Experiments** and working with Thunderbird’s internal `about:3pane` UI.  
> Evidence: Add-on developers seeking access/custom rendering for the thread display are typically directed to “experiments” when the built-in API doesn’t expose the thread view.  
> Source: StackOverflow discussion about thread view access in Thunderbird WebExtension API (v78), pointing to experiments as the fallback: https://stackoverflow.com/questions/66651838/

---

## 1) Background: Where the Message List Lives in Modern Thunderbird

### `about:3pane` is the main UI
Thunderbird’s primary UI is `about:3pane`: folder pane + thread pane (message list) + message pane.  
Developer docs: https://developer.thunderbird.net/thunderbird-development/codebase-overview/mail-front-end

### The “thread pane” is the message list (Card view or Table view)
In TB 115+ (and therefore TB 147), Thunderbird replaced the old XUL `<tree>` with **HTML lists/tables** for both the folder tree and the thread tree.  
Update guide: https://developer.thunderbird.net/add-ons/updating/tb115/adapt-to-changes-in-thunderbird-103-115

That matters because:
- “Injecting a UI row” becomes “injecting a DOM element” **into a virtualized list/table** that Thunderbird controls.
- Your injected DOM nodes can be **re-rendered away** when the view refreshes (folder switch, sort change, new mail, quick filter, etc.).

---

## 2) What You *Can* Do With Official MailExtension APIs (Without Hacks)

MailExtensions can add **toolbar buttons**, **compose buttons**, **message display buttons**, and **context menu items**—including in the **message list context** (`context: "message_list"`).  
Docs: https://developer.thunderbird.net/add-ons/mailextensions/supported-ui-elements

What’s missing in that “Supported UI Elements” set is exactly what you want: **inserting a row/card into the message list UI**.

So, if you want a true “extra card inside the list”, you need to go beyond official UI element APIs.

---

## 3) The Practical Path: Use a WebExtension Experiment to Touch `about:3pane`

### What Experiments are (in Thunderbird)
Experiments let your add-on ship a custom API implemented with privileged code, so you can reach internals Thunderbird doesn’t expose yet. Thunderbird allows this (unlike Firefox release/beta).  
Docs:  
- https://webextension-api.thunderbird.net/en/mv3/guides/experiments.html  
- https://developer.thunderbird.net/add-ons/mailextensions/experiments

### Accessing the 3-pane window
In modern Thunderbird, the active mail tab’s 3-pane window is available at:
- `window.gTabmail.currentAbout3Pane`
- or through `window.gTabmail.currentTabInfo.chromeBrowser.contentWindow`

Update guide (includes these exact access patterns):  
https://developer.thunderbird.net/add-ons/updating/tb115/adapt-to-changes-in-thunderbird-103-115

### Useful internal globals
The same update guide notes that:
- `gDBView` is available in `mail3PaneWindow` (and `mailMessageWindow`)
- `threadPane.*` and `threadTree.*` are now on `mail3PaneWindow`

That’s important because any “insert card into list” solution usually attaches to **threadTree** and/or cooperates with **gDBView**.

---

## 4) Approach A (Recommended): DOM Injection Into `threadTree` (Experiment)

This approach does **not** change Thunderbird’s message model. It simply **adds a DOM element that looks like a card** inside the message list area.

### Why this is the best first step
- Much simpler than rewriting/patching the message database view.
- Lets you iterate quickly while discovering how Card view and Table view are structured in your target TB build.
- You can make it **dynamic** by updating its content when folder/selection changes.

### Core risks
- Thunderbird’s list rendering is controlled/virtualized; your injected node might disappear on re-render.
- Keyboard navigation and selection behavior are built for message rows—your custom card won’t automatically behave like a message row.
- You’ll need reinjection logic (MutationObserver / view-change hooks).

### Implementation outline

#### 4.1 Add an Experiment API
In `manifest.json`, declare `experiment_apis` (MV2 example shown in docs; MV3 is also supported in TB 147 docs).  
Experiment guide includes the manifest shape and schema/parent script setup:  
https://webextension-api.thunderbird.net/en/mv3/guides/experiments.html

Example (conceptual):
```jsonc
{
  "manifest_version": 3,
  "name": "Thread Card Injector",
  "version": "0.1.0",
  "background": { "service_worker": "js/background.js" },
  "permissions": ["mailTabs", "messagesRead"],
  "experiment_apis": {
    "threadCard": {
      "schema": "experiments/threadCard.schema.json",
      "parent": {
        "scopes": ["addon_parent"],
        "paths": [["threadCard"]],
        "script": "experiments/threadCard.js"
      }
    }
  }
}
```

#### 4.2 Implement privileged experiment code
A common experiment pattern is an `ExtensionCommon.ExtensionAPI` that uses WindowMediator to get the main mail window:
- `Services.wm.getMostRecentWindow("mail:3pane")`

Example snippet appears in the Experiment docs / intro materials:  
https://thunderbird-webextension-apis.readthedocs.io/en/stable/experiments/introduction.html

Conceptual experiment implementation:
```js
var threadCard = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    return {
      threadCard: {
        async upsertCard({ id, html, position = "top" }) {
          let win = Services.wm.getMostRecentWindow("mail:3pane");
          if (!win) return;

          // Access about:3pane window (modern TB)
          let mail3Pane = win.gTabmail?.currentAbout3Pane || win.gTabmail?.currentTabInfo?.chromeBrowser?.contentWindow;
          if (!mail3Pane) return;

          // Try to locate the thread tree (exact structure can vary)
          // The update guide indicates threadTree lives on mail3PaneWindow:
          // mail3Pane.threadTree.*
          let doc = mail3Pane.document;
          let threadTreeEl = doc.getElementById("threadTree") || mail3Pane.threadTree?.element || null;
          if (!threadTreeEl) return;

          // Remove existing injected card
          let existing = doc.querySelector(`[data-addon-card-id="${id}"]`);
          if (existing) existing.remove();

          // Create a wrapper that mimics a row/card container (you’ll refine this via DOM inspection)
          let card = doc.createElement("div");
          card.dataset.addonCardId = id;
          card.className = "thread-card addon-thread-card";
          card.tabIndex = 0;
          card.innerHTML = html;

          // Insert at top or bottom
          if (position === "top") {
            threadTreeEl.prepend(card);
          } else {
            threadTreeEl.append(card);
          }

          // Click handler -> talk back to extension
          card.addEventListener("click", () => {
            context.extension.emit("threadCardClick", { id });
          });
        }
      }
    };
  }
};
```

> **Important:** The actual row structure in Card view is likely not a simple `<div>` at root. You’ll almost certainly want to:
> - Inspect the DOM in Developer Toolbox
> - Identify the element that contains rows/cards
> - Clone an existing row/card template (or apply the same classes/structure)

#### 4.3 Make it survive re-renders
Because Thunderbird will re-render the thread list, you need “keep-alive” logic:

- Attach a `MutationObserver` to the thread list container and re-insert if your node disappears.
- Re-run injection when the displayed folder changes, sort changes, or quick filter changes.

The update guide explicitly highlights the move to `threadPane.*` and `threadTree.*` in `about:3pane`, which you can use as anchor points for observers/injection.  
https://developer.thunderbird.net/add-ons/updating/tb115/adapt-to-changes-in-thunderbird-103-115

---

## 5) Approach B (Advanced): Hook `gDBView` / Message View Model (Experiment)

This is the “make Thunderbird *think* there is one more row” path:
- The update guide notes `gDBView` exists in `mail3PaneWindow`.
- In theory, you can patch the view’s row-count / row-to-message mapping to include a synthetic item.

But in practice this is **very brittle**:
- You’re depending on internal interfaces and invariants.
- You may break selection, threading, sorting, and performance.
- You might have to implement a fake `nsIMsgDBHdr`-like object.

Only consider this if you truly need keyboard navigation to treat your card like a real message row, and you’re willing to track Thunderbird’s internal changes over time.

Anchor doc for `gDBView` and moved globals:  
https://developer.thunderbird.net/add-ons/updating/tb115/adapt-to-changes-in-thunderbird-103-115

---

## 6) Workarounds If “Inside The List” Becomes Too Painful

### 6.1 Put the “card” above the thread list (still in `about:3pane`)
Instead of inserting into the list itself, inject a fixed banner-like element into the thread pane container (e.g., above the list). This avoids virtualization issues and is usually far more stable, while still feeling “native enough” visually.

### 6.2 Create a custom “Space” or tab with your own list UI
If your goal is “mail-like cards + one extra custom card”, creating your own HTML view can be dramatically easier. You can still interact with messages via `messages` APIs, but you own the UI.

Official UI elements that are supported and stable for add-ons are documented here:  
https://developer.thunderbird.net/add-ons/mailextensions/supported-ui-elements

---

## 7) Making It Dynamic (Events + Refresh Strategy)

At a high level, you’ll do:
- In background/service worker: listen for “current folder changed” and “selection changed” (via mailTabs/messages APIs).
- Call your experiment’s `upsertCard()` with new HTML content.
- In experiment: keep the injected node alive across re-renders.

Also consider:
- A small in-memory state cache keyed by folder URI.
- Debouncing updates (message list can emit changes rapidly when syncing).

---

## 8) Tooling: How to Inspect and Iterate Fast

### 8.1 Open the Developer Toolbox in Thunderbird
Use **Tools → Developer Tools → Developer Toolbox** to inspect:
- The `about:3pane` DOM
- The elements used for Card view rows
- Which container you should inject into

### 8.2 Confirm access paths
The update guide lists multiple ways to access the mail3Pane window:
- `window.gTabmail.currentAbout3Pane`
- `window.gTabmail.currentTabInfo.chromeBrowser.contentWindow`
etc.  
Docs: https://developer.thunderbird.net/add-ons/updating/tb115/adapt-to-changes-in-thunderbird-103-115

### 8.3 Use Thunderbird’s source as the “truth” for selectors
The mail front-end docs point to Searchfox links for `about3Pane.xhtml` and related files. Use those to locate IDs/classes that are stable.  
Docs hub: https://developer.thunderbird.net/thunderbird-development/codebase-overview/mail-front-end

---

## 9) Recommended “Build Plan” (Do This In Order)

1. **Prototype DOM injection** (experiment) that adds a simple `<div>` card at the top of the list container you discover via DOM inspector.  
2. Detect **Card vs Table view** and adapt insertion point/structure. (Table view may use `<tr>`; card view may use list items / custom row components.)  
3. Add reinjection logic:
   - MutationObserver + re-upsert on removal  
4. Add a small messaging bridge:
   - click on card -> `messenger.runtime.sendMessage()` to background  
5. Add dynamic updates:
   - folder change -> update card contents  
   - selection change -> update card contents  
6. Harden:
   - handle folder switches, quick filter changes, sort changes
   - avoid expensive DOM churn (debounce)

---

## 10) Quick Reference Links

- Mail front-end (`about:3pane`) overview:  
  https://developer.thunderbird.net/thunderbird-development/codebase-overview/mail-front-end

- Update guide (TB 103–115) with key internal changes, access paths, moved globals, HTML threadTree:  
  https://developer.thunderbird.net/add-ons/updating/tb115/adapt-to-changes-in-thunderbird-103-115

- WebExtension Experiments guide (TB 147 docs):  
  https://webextension-api.thunderbird.net/en/mv3/guides/experiments.html

- Thunderbird “Introducing Experiments”:  
  https://developer.thunderbird.net/add-ons/mailextensions/experiments

- Example Experiment implementation using `Services.wm.getMostRecentWindow("mail:3pane")`:  
  https://thunderbird-webextension-apis.readthedocs.io/en/stable/experiments/introduction.html

- Discussion indicating lack of built-in thread view access and pointing to Experiments as workaround:  
  https://stackoverflow.com/questions/66651838/
