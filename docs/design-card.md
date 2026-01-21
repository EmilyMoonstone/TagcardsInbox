# Tag Folder Cards — Design Spec (Thunderbird Card View)

This document describes the **Tag Folder Cards** UI component as shown in the screenshot: mail-like summary cards that appear **above** normal messages in Thunderbird’s **Cards View**.

---

## 1) What it is

A **Tag Folder Card** is a *pseudo message card* that summarizes **unread mail** for one configured **tag** inside the **currently displayed folder** (including Unified Inbox when that is the current folder view).

It looks and feels like a regular mail card (rounded, padded, same typography scale), but it is **not** an actual mail row.

---

## 2) Visual anatomy

### 2.1 Card container
- Full width of the message list column
- Rounded corners + subtle border / elevation
- Same spacing rhythm as normal mail cards (padding, gaps)
- Works in **light and dark** themes

### 2.2 Left marker icon
- A single **colored circular marker** (●)
- Color corresponds to the tag/category (or derived from the tag color)
- No avatars or per-sender icons in the preview content

### 2.3 Header row (top line)
- **Left:** Tag title (e.g. “Newsletter”)
- **Right:** Total **unread mails** count for this tag summary

Header count semantics:
- `headerCount = total unread mails` (not senders)

### 2.4 Preview area (1–2 lines)
- A compact inline list of **senders** that have **unread mail**
- Entries are separated by **` • `**
- Each entry is formatted as:

`<SenderName> <UnreadCount>`

Sender semantics:
- `UnreadCount` after the sender = **how many unread mails from that sender**
- **All displayed senders are bold** (they all have unread mail)

Overflow semantics:
- `+N` = **how many additional senders** with unread mail exist but are not shown
- **`+N` must always be shown** if there is overflow

---

## 3) Typography & emphasis rules

- Sender names in the preview are **bold** (because they have unread mail)
- Counts are normal weight (or slightly reduced emphasis), but readable
- Header count uses secondary alignment to the right

In this spec, bold is represented as `**Sender**` in ASCII examples.

---

## 4) Wrapping, truncation, and overflow rules

### 4.1 Lines
- Preview is displayed with a configurable max number of lines (default **2**)
- Preview content may wrap, but is **clamped** to `maxLines`

### 4.2 Separators
- Only ` • ` separators between entries
- No icons like `[G]`

### 4.3 Ellipsis
- If a sender name is too long, truncate with `…` (ellipsis)
- Prefer truncating the **sender name** rather than removing the sender entirely

### 4.4 `+N` rule (always visible)
If there are hidden senders:
- Append ` • +N` at the **end of the last visible line**
- Ensure `+N` remains visible even if the last sender name needs stronger truncation

Example strategy:
- If space is tight on the last line, truncate the last visible sender token earlier so that ` • +N` fits.

---

## 5) ASCII renderings (all variants)

### 5.1 Clean “spec view” (readable, explicit)
```text
┌─────────────────────────────────────────────────────────────────────────┐
│  ●  Benachrichtigungen                                           348    │
│     **Google** 8 • **Steam** 24 • **LinkedIn Jobbenachrichtigungen** 27 │
│     • **REWE** 5 • **Legend…** 3 • +4                                 │
└─────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────┐
│  ●  Newsletter                                                 253      │
│     **Supabase** 8 • **Ant at Supabase** 3 • **Lucid** 8               │
│     • **Lisa Stein von Stepstone** 13 • **bonify…** 2 • +3             │
└─────────────────────────────────────────────────────────────────────────┘
```

### 5.2 Realistic “rendered look” (rounded card, padding, spacing)
```text
      ╭──────────────────────────────────────────────────────────────────╮
      │  ●  Benachrichtigungen                                     348   │
      │                                                                 │
      │     **Google** 8 • **Steam** 24 • **LinkedIn Jobbenachrichtig…**│
      │     **REWE** 5 • **Legend…** 3 • +4                             │
      ╰──────────────────────────────────────────────────────────────────╯

      ╭──────────────────────────────────────────────────────────────────╮
      │  ●  Newsletter                                            253    │
      │                                                                 │
      │     **Supabase** 8 • **Ant at Supabase** 3 • **Lucid** 8        │
      │     **Lisa Stein von Stepstone** 13 • **bonify…** 2 • +3        │
      ╰──────────────────────────────────────────────────────────────────╯
```

### 5.3 Real rendering with clamp + overflow (maxLines = 2)
```text
      ╭──────────────────────────────────────────────────────────────────╮
      │  ●  Benachrichtigungen                                     348   │
      │                                                                 │
      │     **Google** 8 • **Google 3** 3 • **Steam** 24 • **Legend…** 3│
      │     **LinkedIn Jobbenachrichtigungen** 27 • **REWE** 5 • +4      │
      ╰──────────────────────────────────────────────────────────────────╯
```

### 5.4 Tight last-line case (force truncation so `+N` always shows)
```text
      ╭──────────────────────────────────────────────────────────────────╮
      │  ●  Newsletter                                            253    │
      │                                                                 │
      │     **Supabase** 8 • **Ant at Supabase** 3 • **Lucid** 8        │
      │     **Lisa Stein von Stepstone** 13 • **Carm…** 6 • +3          │
      ╰──────────────────────────────────────────────────────────────────╯
```

---

## 6) Data summary (single card)

Given:
- current folder view (e.g. Inbox / Unified Inbox)
- a tag key (e.g. “Newsletter”)
- a scan window (e.g. newest 200 messages)

Compute:
- `headerCount` = number of **unread messages** in scope with the tag
- `senderEntries` = grouped by sender, each with:
  - `senderName`
  - `senderUnreadCount`
- `overflowN` = number of remaining senders not displayed (if any)

Render:
- Header line: title + `headerCount`
- Preview: `**sender** count • **sender** count • … • +N` (when overflow exists)

