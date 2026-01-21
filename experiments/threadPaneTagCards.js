let ExtensionCommon;
let Services;
try {
  ({ ExtensionCommon } = ChromeUtils.import("resource://gre/modules/ExtensionCommon.jsm"));
} catch (error) {
  if (ChromeUtils.importESModule) {
    ({ ExtensionCommon } = ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs"));
  } else {
    throw error;
  }
}

try {
  ({ Services } = ChromeUtils.import("resource://gre/modules/Services.jsm"));
} catch (error) {
  if (ChromeUtils.importESModule) {
    ({ Services } = ChromeUtils.importESModule("resource://gre/modules/Services.sys.mjs"));
  } else {
    throw error;
  }
}

console.log("[TagCards Experiment] module loaded");

const STRIP_ID = "tb-tagcards-strip";
const STYLE_ID = "tb-tagcards-style";
const ROOT_CLASS = "tb-tagcards-root";
const CARD_SELECTOR = "[data-tagfoldercards]";

const SELECTORS = {
  threadPaneRoot: [
    "#threadPane",
    "#threadPaneBox",
    "#messageList",
    "#threadTree",
    "#threadTreeWrapper",
    ".thread-pane"
  ],
  listContainer: [
    "#threadTree",
    "#threadPane",
    "#threadPaneBox",
    "#messageList",
    "#threadTree table",
    "table[role='treegrid']"
  ],
  cardsViewHints: [
    "thread-card",
    ".thread-card",
    "[is='thread-card']",
    "[data-view='cards']"
  ],
  tableViewHints: [
    "#threadTree table",
    "table[role='treegrid']",
    "table[aria-label*='thread']"
  ],
  rowSelectors: [
    "[data-message-id]",
    "[data-id]",
    "[data-message-key]",
    "[data-key]",
    "[data-msg-id]",
    "[data-guid]",
    "[data-messageid]"
  ]
};

const windowState = new Map();
const LIST_PADDING_CLASS = "tb-tagcards-list-padding";

function getMostRecent3Pane() {
  const win = Services.wm.getMostRecentWindow("mail:3pane");
  if (!win) return null;
  return win.gTabmail?.currentAbout3Pane || win.gTabmail?.currentTabInfo?.chromeBrowser?.contentWindow || null;
}

function findFirst(doc, selectors) {
  for (const selector of selectors) {
    const el = doc.querySelector(selector);
    if (el) return el;
  }
  return null;
}

function getThreadTreeElement(doc) {
  const win = doc.defaultView;
  if (win?.threadTree?.element) return win.threadTree.element;
  if (win?.threadTree?.table) return win.threadTree.table;
  return null;
}

function ensureStyle(doc) {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .${ROOT_CLASS} {
      display: grid;
      gap: 8px;
      padding: 8px 12px 8px 12px;
      position: sticky;
      top: 0;
      z-index: 2;
      background: color-mix(in srgb, currentColor 6%, transparent);
      color-scheme: light dark;
      border-bottom: 1px solid color-mix(in srgb, currentColor 15%, transparent);
    }
    .${ROOT_CLASS}.hidden {
      display: none;
    }
    ${CARD_SELECTOR} {
      cursor: pointer;
    }
    ${CARD_SELECTOR}:focus-visible {
      outline: 2px solid color-mix(in srgb, currentColor 40%, transparent);
      outline-offset: 2px;
    }
    ${CARD_SELECTOR} .recipient-avatar {
      width: 32px;
      height: 32px;
      border-radius: 999px;
      background-color: color-mix(in srgb, var(--tagfoldercards-accent, currentColor) 65%, transparent);
      border: 1px solid color-mix(in srgb, var(--tagfoldercards-accent, currentColor) 85%, transparent);
      background-image: var(--tagfoldercards-icon, none);
      background-repeat: no-repeat;
      background-position: center;
      background-size: 18px 18px;
      opacity: 0.9;
    }
    ${CARD_SELECTOR} .thread-card-row {
      display: flex;
      gap: 10px;
      align-items: center;
    }
    ${CARD_SELECTOR} .sender {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    ${CARD_SELECTOR} .date {
      margin-inline-start: auto;
      opacity: 0.9;
    }
    ${CARD_SELECTOR} .subject {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: var(--tb-tagcards-max-lines, 2);
      overflow: hidden;
      word-break: keep-all;
    }
    ${CARD_SELECTOR} .sender-token {
      display: inline;
    }
    ${CARD_SELECTOR} .sender-token.is-read {
      opacity: 0.6;
    }
    ${CARD_SELECTOR} .sender-style-chip .sender-token {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 6px;
      border-radius: 999px;
      border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
      background: color-mix(in srgb, currentColor 10%, transparent);
      margin: 0 4px 4px 0;
    }
    ${CARD_SELECTOR} [data-overflow] {
      white-space: nowrap;
    }
    .tb-tagcards-hidden-row {
      display: none !important;
    }
    .${LIST_PADDING_CLASS} {
      padding-top: var(--tb-tagcards-strip-offset, 0px);
    }
  `;
  doc.head.appendChild(style);
}

function ensureStrip(doc) {
  let strip = doc.getElementById(STRIP_ID);
  if (!strip) {
    strip = doc.createElement("div");
    strip.id = STRIP_ID;
    strip.className = ROOT_CLASS;
    strip.setAttribute("aria-label", "Tag cards");
  }
  return strip;
}

function findListContainer(doc) {
  return getThreadTreeElement(doc) || findFirst(doc, SELECTORS.listContainer);
}

function sendCardClick(context, payload) {
  if (context?.extension?.sendMessage) {
    context.extension.sendMessage(payload).catch(() => {});
    return;
  }
  if (context?.extension?.emit) {
    context.extension.emit("threadPaneTagCards:cardClick", payload);
  }
}

function wireStripEvents(strip, context) {
  if (strip.dataset.boundEvents === "true") return;
  strip.dataset.boundEvents = "true";
  strip.addEventListener("click", (event) => {
    const target = event.target?.closest?.(CARD_SELECTOR);
    if (!target) return;
    sendCardClick(context, {
      type: "TAGCARD_CLICK",
      tagKey: target.dataset.tagkey,
      folderId: strip.dataset.folderId
    });
  });
}

function attachStrip(doc, strip) {
  const listContainer = findListContainer(doc);
  if (listContainer && listContainer.parentElement) {
    if (!strip.parentElement) {
      listContainer.parentElement.insertBefore(strip, listContainer);
    }
    return listContainer.parentElement;
  }
  const container = findFirst(doc, SELECTORS.threadPaneRoot) || doc.body;
  if (!container) return null;
  if (!strip.parentElement) {
    container.prepend(strip);
  }
  return container;
}

function scheduleListPaddingUpdate(doc, strip) {
  const listContainer = findListContainer(doc);
  if (!listContainer) return;
  listContainer.classList.add(LIST_PADDING_CLASS);
  const win = doc.defaultView;
  win.requestAnimationFrame(() => {
    const height = strip.classList.contains("hidden") ? 0 : strip.offsetHeight;
    listContainer.style.setProperty("--tb-tagcards-strip-offset", `${height}px`);
  });
}

function isCardsView(doc) {
  const hasCardsHint = SELECTORS.cardsViewHints.some(selector => doc.querySelector(selector));
  if (hasCardsHint) return true;
  const hasTableHint = SELECTORS.tableViewHints.some(selector => doc.querySelector(selector));
  if (hasTableHint) return false;
  return true;
}

function buildSenderPreview(doc, card, settings) {
  const subject = doc.createElement("span");
  subject.className = "subject";
  subject.setAttribute("aria-label", "Senders");
  if (settings?.senderStyle === "chip") {
    subject.classList.add("sender-style-chip");
  }

  const tokens = card.senders || [];
  tokens.forEach((sender, index) => {
    if (index > 0) {
      subject.appendChild(doc.createTextNode(settings?.senderStyle === "chip" ? " " : " • "));
    }
    const token = doc.createElement("span");
    token.className = sender.isRead ? "sender-token is-read" : "sender-token";
    token.dataset.fullName = sender.name;
    const strong = doc.createElement("strong");
    strong.textContent = sender.name;
    token.appendChild(strong);
    token.appendChild(doc.createTextNode(" "));
    subject.appendChild(doc.createTextNode(" "));
    const count = doc.createElement("span");
    count.textContent = String(sender.count);
    token.appendChild(count);
    subject.appendChild(token);
  });

  const totalSenders = Number(card.totalSenders ?? tokens.length);
  subject.dataset.totalSenders = String(totalSenders);
  const overflowCount = Math.max(0, totalSenders - tokens.length);
  if (overflowCount > 0) {
    if (tokens.length) {
      subject.appendChild(doc.createTextNode(settings?.senderStyle === "chip" ? " " : " • "));
    }
    const overflow = doc.createElement("span");
    overflow.setAttribute("data-overflow", "1");
    overflow.textContent = `+${overflowCount}`;
    subject.appendChild(overflow);
  }

  return subject;
}

function getLineHeight(element) {
  const style = element.ownerDocument.defaultView.getComputedStyle(element);
  const lineHeight = parseFloat(style.lineHeight);
  if (!Number.isNaN(lineHeight)) return lineHeight;
  const fontSize = parseFloat(style.fontSize);
  return Number.isNaN(fontSize) ? 16 : fontSize * 1.2;
}

function truncateText(text, maxLength) {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(1, maxLength - 1))}…`;
}

function ensureOverflowVisible(subject, maxLines) {
  const overflow = subject.querySelector("[data-overflow]");
  if (!overflow) return;
  const tokens = Array.from(subject.querySelectorAll(".sender-token"));
  if (!tokens.length) return;
  const lastToken = tokens[tokens.length - 1];
  const strong = lastToken.querySelector("strong");
  if (!strong) return;
  const original = lastToken.dataset.fullName || strong.textContent;
  const lineHeight = getLineHeight(subject);
  const maxTop = subject.getBoundingClientRect().top + lineHeight * maxLines - 1;

  let length = original.length;
  while (overflow.getBoundingClientRect().top > maxTop && length > 2) {
    length -= 1;
    strong.textContent = truncateText(original, length);
  }
}

function adjustSenderTokens(subject, maxLines) {
  const totalSenders = Number(subject.dataset.totalSenders || 0);
  const tokens = Array.from(subject.querySelectorAll(".sender-token"));
  if (!tokens.length) return;

  const lineHeight = getLineHeight(subject);
  const maxTop = subject.getBoundingClientRect().top + lineHeight * maxLines - 1;

  while (tokens.length) {
    const last = tokens[tokens.length - 1];
    if (last.getBoundingClientRect().top <= maxTop) break;
    const prev = last.previousSibling;
    last.remove();
    if (prev && prev.nodeType === Node.TEXT_NODE && (prev.textContent.includes("•") || prev.textContent.trim() === "")) {
      prev.remove();
    }
    tokens.pop();
  }

  const isChip = subject.classList.contains("sender-style-chip");
  const remaining = Math.max(0, totalSenders - tokens.length);
  let overflow = subject.querySelector("[data-overflow]");
  if (remaining > 0) {
    if (!overflow) {
      if (tokens.length) {
        subject.appendChild(subject.ownerDocument.createTextNode(isChip ? " " : " • "));
      }
      overflow = subject.ownerDocument.createElement("span");
      overflow.setAttribute("data-overflow", "1");
      subject.appendChild(overflow);
    }
    overflow.textContent = `+${remaining}`;
  } else if (overflow) {
    const prev = overflow.previousSibling;
    overflow.remove();
    if (prev && prev.nodeType === Node.TEXT_NODE && (prev.textContent.includes("•") || prev.textContent.trim() === "")) {
      prev.remove();
    }
  }

  ensureOverflowVisible(subject, maxLines);
}

function renderCard(doc, card, settings) {
  const root = doc.createElement("div");
  root.className = "card-layout collapsed";
  root.dataset.tagfoldercards = "1";
  root.dataset.tagkey = card.tagKey;
  root.setAttribute("role", "row");
  root.setAttribute("aria-selected", "false");
  root.setAttribute("tabindex", "0");
  if (card.unreadCount > 0) {
    root.setAttribute("data-properties", "unread");
  }

function toCssUrl(url) {
  if (!url) return "none";
  const safeUrl = String(url).replace(/"/g, "%22");
  return `url("${safeUrl}")`;
}
  if (settings.showTagColorAccent && card.tagColor) {
    root.style.setProperty("--tagfoldercards-accent", card.tagColor);
  }
  if (card.iconUrl) {
    root.style.setProperty("--tagfoldercards-icon", toCssUrl(card.iconUrl));
  }

  const container = doc.createElement("div");
  container.className = "card-container";

  const leftCol = doc.createElement("div");
  leftCol.className = "thread-card-column";
  leftCol.style.display = "flex";
  leftCol.style.flexDirection = "row";
  const avatar = doc.createElement("div");
  avatar.className = "recipient-avatar has-avatar";
  avatar.setAttribute("aria-hidden", "true");
  leftCol.appendChild(avatar);

  const mainCol = doc.createElement("div");
  mainCol.className = "thread-card-column";

  const headerRow = doc.createElement("div");
  headerRow.className = "thread-card-row";
  const sender = doc.createElement("span");
  sender.className = "sender";
  sender.textContent = card.tagName;
  headerRow.appendChild(sender);

  if (settings.showCounts !== false) {
    const count = doc.createElement("span");
    count.className = "date";
    count.textContent = String(card.unreadCount);
    headerRow.appendChild(count);
  }

  const dynamicRow = doc.createElement("div");
  dynamicRow.className = "thread-card-dynamic-row";
  const subjectContainer = doc.createElement("div");
  subjectContainer.className = "thread-card-subject-container";
  subjectContainer.appendChild(buildSenderPreview(doc, card, settings));
  dynamicRow.appendChild(subjectContainer);

  mainCol.appendChild(headerRow);
  mainCol.appendChild(dynamicRow);

  container.appendChild(leftCol);
  container.appendChild(mainCol);
  root.appendChild(container);
  root.setAttribute("aria-label", `${card.tagName}, ${card.unreadCount} unread`);

  return root;
}

function getRowMessageId(row) {
  if (!row || !row.dataset) return null;
  const candidates = [
    row.dataset.messageId,
    row.dataset.id,
    row.dataset.messageKey,
    row.dataset.key,
    row.dataset.msgId
  ].filter(Boolean);
  if (!candidates.length) return null;
  return String(candidates[0]);
}

function getRowMessageIdDeep(row) {
  const direct = getRowMessageId(row);
  if (direct) return direct;
  const inner = row.querySelector?.(SELECTORS.rowSelectors.join(", "));
  if (!inner) return null;
  return getRowMessageId(inner);
}

function updateHiddenRows(doc, hiddenMessageIds = []) {
  const nodes = doc.querySelectorAll(SELECTORS.rowSelectors.join(", "));
  if (!nodes.length) return;
  const hiddenSet = new Set(hiddenMessageIds.map(String));
  const handled = new Set();
  for (const node of nodes) {
    const id = getRowMessageIdDeep(node);
    if (!id) continue;
    const container = node.closest?.(".card-layout, tr, .thread-row, .thread-card") || node;
    if (handled.has(container)) continue;
    handled.add(container);
    if (hiddenSet.has(id)) {
      container.classList.add("tb-tagcards-hidden-row");
    } else {
      container.classList.remove("tb-tagcards-hidden-row");
    }
  }
}

function ensureObserver(doc) {
  const existing = windowState.get(doc.defaultView);
  if (existing?.observer) return existing;
  const observer = new doc.defaultView.MutationObserver(() => {
    const strip = doc.getElementById(STRIP_ID);
    if (!strip) {
      const newStrip = ensureStrip(doc);
      attachStrip(doc, newStrip);
    }
    const listContainer = findListContainer(doc);
    if (listContainer && strip) {
      scheduleListPaddingUpdate(doc, strip);
    }
  });
  const root = findFirst(doc, SELECTORS.threadPaneRoot) || doc.body;
  observer.observe(root, { childList: true, subtree: true });
  windowState.set(doc.defaultView, { observer });
  return { observer };
}

function getDocForTab(tabId) {
  const win = getMostRecent3Pane();
  if (!win) return null;
  return win.document;
}

var threadPaneTagCards = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    console.log("[TagCards Experiment] init", {
      hasContext: Boolean(context),
      extensionId: context?.extension?.id || null
    });
    if (context?.extension?.sendMessage) {
      context.extension.sendMessage({
        type: "TAGCARD_DEBUG",
        data: { phase: "init", extensionId: context?.extension?.id || null }
      }).catch(() => {});
    }
    return {
      threadPaneTagCards: {
        render: async ({ tabId, folderId, settings, cards, hiddenMessageIds }) => {
          const doc = getDocForTab(tabId);
          const debugPayload = {
            tabId,
            folderId,
            hasDoc: Boolean(doc),
            cards: cards?.length || 0,
            hidden: hiddenMessageIds?.length || 0,
            settings
          };
          console.log("[TagCards Experiment] render", debugPayload);
          if (context?.extension?.sendMessage) {
            context.extension.sendMessage({ type: "TAGCARD_DEBUG", data: debugPayload }).catch(() => {});
          }
          if (!doc) return;
          if (!isCardsView(doc)) {
            console.log("[TagCards Experiment] not cards view");
            const strip = doc.getElementById(STRIP_ID);
            if (strip) {
              strip.classList.add("hidden");
            }
            updateHiddenRows(doc, []);
            return;
          }
          ensureStyle(doc);
          ensureObserver(doc);

          const strip = ensureStrip(doc);
          strip.dataset.folderId = folderId;
          wireStripEvents(strip, context);
          strip.style.setProperty("--tb-tagcards-max-lines", settings.maxLines || 2);
          strip.classList.remove("hidden");
          strip.textContent = "";
          console.log("[TagCards Experiment] strip ready", {
            stripParent: Boolean(strip.parentElement)
          });

          if (!cards || !cards.length) {
            console.log("[TagCards Experiment] no cards");
            strip.textContent = context.extension.localeData.localizeMessage("noCards");
            attachStrip(doc, strip);
            updateHiddenRows(doc, []);
            return;
          }

          const frag = doc.createDocumentFragment();
          for (const card of cards) {
            const cardEl = renderCard(doc, card, settings);
            frag.appendChild(cardEl);
          }
          strip.appendChild(frag);
          attachStrip(doc, strip);
          console.log("[TagCards Experiment] strip attached", {
            parent: strip.parentElement?.id || strip.parentElement?.tagName || null,
            cardCount: strip.querySelectorAll("[data-tagfoldercards]").length
          });
          scheduleListPaddingUpdate(doc, strip);
          doc.defaultView.requestAnimationFrame(() => {
            strip.querySelectorAll(".subject").forEach(subject => {
              adjustSenderTokens(subject, settings.maxLines || 2);
            });
          });
          updateHiddenRows(doc, hiddenMessageIds || []);
        },
        hide: async ({ tabId }) => {
          const doc = getDocForTab(tabId);
          if (!doc) return;
          const strip = doc.getElementById(STRIP_ID);
          if (strip) {
            strip.classList.add("hidden");
            scheduleListPaddingUpdate(doc, strip);
          }
          updateHiddenRows(doc, []);
        },
        refresh: async ({ tabId }) => {
          const doc = getDocForTab(tabId);
          if (!doc) return;
          const strip = ensureStrip(doc);
          attachStrip(doc, strip);
          scheduleListPaddingUpdate(doc, strip);
        },
        debug: async ({ tabId }) => {
          const doc = getDocForTab(tabId);
          if (!doc) {
            return {
              hasDoc: false,
              isCardsView: false,
              stripFound: false,
              stripParent: "",
              cardCount: 0
            };
          }
          const strip = doc.getElementById(STRIP_ID);
          return {
            hasDoc: true,
            isCardsView: isCardsView(doc),
            stripFound: Boolean(strip),
            stripParent: strip?.parentElement?.id || strip?.parentElement?.tagName || "",
            cardCount: strip ? strip.querySelectorAll("[data-tagfoldercards]").length : 0
          };
        }
      }
    };
  }
};
