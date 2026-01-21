# css-classes.md — Thunderbird 147 HTML Card View: Useful CSS Hooks for “Tag Folder Cards”

This document lists the **Thunderbird-native CSS classes/attributes** that are most useful when you want a **Tag Folder Card** to visually match **Cards View** message rows.

---

## 1) What you get “for free” by reusing TB card classes

If your injected Tag Folder Card uses the same internal structure/classes Thunderbird uses for message cards, you inherit:
- spacing, typography, alignment
- hover/selection feel (if you emulate the right attributes)
- dark/light theme compatibility (if you keep colors derived)

**Important:** Don’t use `is="thread-card"` unless you’re sure TB won’t try to bind message behavior to it.  
For styling, you can reuse `card-layout`, `card-container`, `thread-card-*` classes on a normal `div`/`tr` without needing the custom element behavior.

---

## 2) “Golden” state attributes (very stable selectors)

### `aria-selected`
Used by TB to style selection state.

```css
[aria-selected="true"] { /* selected */ }
[aria-selected="false"] { /* unselected */ }
```

### `data-properties` token list
Thunderbird encodes state as a space-separated token list (like classes, but in an attribute).  
Examples you provided: `unread`, `read`, `tagged`, `untagged`, `notjunk`, `offline`.

```css
/* Examples */
[data-properties~="unread"] {}
[data-properties~="read"] {}
[data-properties~="tagged"] {}
[data-properties~="untagged"] {}
[data-properties~="notjunk"] {}
[data-properties~="junk"] {}
```

✅ For your Tag Folder Card you can optionally set `data-properties="unread"` to inherit “unread emphasis” styling patterns (boldness), without defining your own class system.

---

## 3) Core structural classes in Cards View (from your snippet)

### Root card row
From real messages:
```html
<tr is="thread-card" class="card-layout collapsed" ...>
```
Useful selectors:
```css
.card-layout {}
.card-layout.collapsed {}
```

**For your Tag Folder Card:** you can use a normal element like:
```html
<div class="card-layout collapsed" data-tagfoldercards="1">...</div>
```
…and then scope additional CSS with `[data-tagfoldercards]` (no custom classes needed).

---

### `.card-container` (main inner wrapper)
This is the primary container inside the row.  
You almost always want your Tag Folder Card content inside this.

```css
.card-container {}
```

---

### `.thread-card-column` (2-column layout)
In TB message cards, this creates the left gutter + main content columns.

```css
.thread-card-column {}
.thread-card-column:first-child {} /* left gutter */
.thread-card-column:last-child {}  /* main content */
```

Common use:
- Align your tag icon circle where avatar/status normally sit
- Keep your header text aligned with sender/subject region

---

### `.thread-card-row` (top line: sender/date/menu)
In message cards it holds:
- `.sender`
- `.date`
- `.tree-button-more` (menu button)
- optional `.state.*` icons

```css
.thread-card-row {}
.sender {}
.date {}
button.tree-button-more {}
img.state.replied,
img.state.forwarded,
img.state.redirected {}
```

**For Tag Folder Cards:** treat `.thread-card-row` as your **header row**:
- left: “Tag Name” (reuse `.sender` styling if you like)
- right: count (reuse `.date` styling if you like)

---

### `.thread-card-dynamic-row` (second line: subject + extras + icons)
In message cards it holds:
- `.thread-card-subject-container` + `.subject`
- the “right-side icon cluster” `.thread-card-icon-info`
- thread/twisty UI

```css
.thread-card-dynamic-row {}
.thread-card-subject-container {}
.subject {}
.thread-card-icon-info {}
```

**For Tag Folder Cards:** treat `.thread-card-dynamic-row` as your **preview line(s)**:
- sender list with `•` separators and bold senders
- optional “+N” always visible when overflow exists

---

### `.thread-card-icon-info` (right-side icon cluster)
TB puts attachment icon, junk/star buttons, etc. here.

```css
.thread-card-icon-info {}
.attachment-icon {}
button.tree-button-spam {}
button.tree-button-flag {}
```

**For Tag Folder Cards:** you can reuse this area for:
- optional “filter” icon, “open saved search”, “more” menu
- or keep it empty to match your screenshot style

---

## 4) Recommended way to scope your CSS without custom classes

Use a data-attribute on your injected card root:
```html
<div class="card-layout collapsed" data-tagfoldercards="1" role="row" aria-selected="false">
  ...
</div>
```

Then scope all styling like:
```css
[data-tagfoldercards] .card-container { ... }
[data-tagfoldercards] .thread-card-row { ... }
[data-tagfoldercards] .subject { ... }
```

This avoids naming collisions and keeps your rules from affecting real message rows.

---

## 5) Example injected markup (uses TB classes only)

This HTML mirrors TB’s structure but is safe (no `is="thread-card"`):

```html
<div class="card-layout collapsed"
     data-tagfoldercards="1"
     role="row"
     aria-selected="false"
     data-properties="unread">

  <div class="card-container">
    <!-- Left gutter column -->
    <div class="thread-card-column" style="display:flex; flex-direction:row;">
      <!-- replace avatar with your tag circle icon -->
      <div class="recipient-avatar has-avatar" aria-hidden="true">
        <!-- you can render a circle via CSS on this element -->
      </div>
    </div>

    <!-- Main content column -->
    <div class="thread-card-column">
      <!-- Header row -->
      <div class="thread-card-row">
        <span class="sender">Newsletter</span>
        <span class="date">253</span>
        <button type="button"
                class="button icon-button icon-only tree-button-more"
                aria-hidden="true"
                tabindex="-1"
                title="More">
        </button>
      </div>

      <!-- Preview row -->
      <div class="thread-card-dynamic-row">
        <div class="thread-card-subject-container">
          <span class="subject">
            <strong>Supabase</strong> 8 • <strong>Lucid</strong> 8 • <strong>Lisa Stein…</strong> 13 • +3
          </span>
        </div>
      </div>
    </div>
  </div>
</div>
```

Notes:
- `.recipient-avatar` is reused purely as a sizing/alignment “anchor” for your circle icon.
- `.sender` and `.date` are reused for typography and spacing.
- Preview uses `.subject` to inherit the same font sizing as message subjects.

---

## 6) Example CSS patterns (Tag Folder Card styling)

### 6.1 Basic “match TB card feel”
```css
/* Scope to your injected card only */
[data-tagfoldercards] {
  /* allow theme-aware painting */
  color-scheme: light dark;
}

/* Inherit the card paddings/typography from TB; only adjust what you must */
[data-tagfoldercards] .card-container {
  align-items: center;
}

/* Make your left marker circle appear where avatar sits */
[data-tagfoldercards] .recipient-avatar {
  width: 32px;
  height: 32px;
  border-radius: 999px;
  background: var(--tagfoldercards-accent, currentColor);
  opacity: 0.9;
}

/* Header: push count to the right (works if TB row is flex; otherwise add flex) */
[data-tagfoldercards] .thread-card-row {
  display: flex;
  gap: 10px;
  align-items: center;
}

[data-tagfoldercards] .sender {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

[data-tagfoldercards] .date {
  margin-inline-start: auto;
  opacity: 0.9;
}
```

### 6.2 Preview line clamp (max lines = 2)
```css
[data-tagfoldercards] .subject {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2; /* make this configurable via inline style or data attribute */
  overflow: hidden;
}
```

### 6.3 Ensure `+N` is always visible
Recommended approach (layout-driven, not purely CSS):
- Build the preview tokens in JS
- If `+N` exists, force it to be the last token and shorten the previous token until it fits

CSS helper (prevent `+N` from wrapping alone):
```css
[data-tagfoldercards] .subject {
  word-break: keep-all;
}

[data-tagfoldercards] .subject .overflow-count {
  white-space: nowrap;
}
```

(If you don’t want custom classes, you can wrap `+N` in a `<span data-overflow="1">+3</span>` and target `[data-overflow]`.)

---

## 7) Quick reference list (copy/paste)

**Root / state**
- `.card-layout`, `.collapsed`
- `[aria-selected="true"]`
- `[data-properties~="unread"]`, `[data-properties~="read"]`, `[data-properties~="tagged"]`, …

**Structure**
- `.card-container`
- `.thread-card-column`
- `.thread-card-row`
- `.thread-card-dynamic-row`
- `.thread-card-subject-container`
- `.thread-card-icon-info`

**Text / bits**
- `.sender`
- `.date`
- `.subject`

**Buttons / icons**
- `button.tree-button-more`
- `.attachment-icon`
- `button.tree-button-spam`
- `button.tree-button-flag`
- `img.state.replied|forwarded|redirected`

**Utility anchors you can repurpose**
- `.recipient-avatar` (good “left circle” host)
- `.read-status` (another possible left-gutter anchor)

---

## 8) Practical recommendation (so you don’t fight TB’s CSS)

- **Reuse native TB classes** for layout/typography.
- Identify your injected root with **`data-tagfoldercards`** (attribute only).
- Scope all rules under `[data-tagfoldercards]` so you never accidentally restyle real mail cards.
- Avoid relying on row IDs like `#threadTree-row2` (they’re volatile).
- Prefer `data-properties` tokens for state styling.

---

If you paste the parent container element that holds these cards (the list wrapper around the rows), I can add a small section with **“where to inject” selectors** (sticky header vs inside list) and which container is safest to observe with a MutationObserver.
