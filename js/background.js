import {
  DEFAULT_SETTINGS,
  SETTINGS_LIMITS,
  resolveMessageTags,
  getNewestMessages,
  clampNumber,
  normalizeSender,
  resolveIconUrl
} from "./shared.js";

const activeMailTabs = new Map();
const activeTagFilters = new Map();
const debounceTimers = new Map();
const TAGS_CACHE = {
  lastFetched: 0,
  items: []
};

const TAG_CACHE_TTL_MS = 60 * 1000;
const FETCH_DEBUG = true;

if (browser?.messages?.tags?.list && typeof browser.messages.listTags !== "function") {
  browser.messages.listTags = () => browser.messages.tags.list();
}

function logFetch(...args) {
  if (!FETCH_DEBUG) return;
  console.log("[TagCards Fetch]", ...args);
}


function normalizeSettings(settings) {
  return {
    ...DEFAULT_SETTINGS,
    ...settings,
    scanDepth: clampNumber(
      settings.scanDepth,
      SETTINGS_LIMITS.scanDepth.min,
      SETTINGS_LIMITS.scanDepth.max,
      DEFAULT_SETTINGS.scanDepth
    ),
    maxLines: clampNumber(
      settings.maxLines,
      SETTINGS_LIMITS.maxLines.min,
      SETTINGS_LIMITS.maxLines.max,
      DEFAULT_SETTINGS.maxLines
    ),
    selectedTagKeys: Array.isArray(settings.selectedTagKeys) ? settings.selectedTagKeys : [],
    allowedFolderIds: Array.isArray(settings.allowedFolderIds) ? settings.allowedFolderIds : [],
    hideTaggedMessages: true,
    tagIconOverrides: settings.tagIconOverrides && typeof settings.tagIconOverrides === "object"
      ? settings.tagIconOverrides
      : {}
  };
}

async function loadSettings() {
  const stored = await browser.storage.local.get(DEFAULT_SETTINGS);
  return normalizeSettings(stored);
}

function pickRenderSettings(settings) {
  return {
    senderStyle: settings.senderStyle,
    maxLines: settings.maxLines,
    hideTaggedMessages: settings.hideTaggedMessages,
    showCounts: settings.showCounts,
    showTagColorAccent: settings.showTagColorAccent
  };
}

function shouldShowInFolder(settings, folder) {
  if (!folder) return false;
  if (settings.visibilityMode === "allInboxes") {
    return folder.type === "inbox" || folder.specialUse?.includes?.("inbox");
  }
  if (settings.visibilityMode === "onlySpecific") {
    return Array.isArray(settings.allowedFolderIds) && settings.allowedFolderIds.includes(folder.id);
  }
  return true;
}

async function listTags() {
  const now = Date.now();
  if (now - TAGS_CACHE.lastFetched < TAG_CACHE_TTL_MS && TAGS_CACHE.items.length) {
    return TAGS_CACHE.items;
  }
  const tags = await browser.messages.tags.list();
  TAGS_CACHE.items = tags || [];
  TAGS_CACHE.lastFetched = now;
  return TAGS_CACHE.items;
}


function buildTagMap(tags) {
  const map = new Map();
  for (const tag of tags) {
    map.set(tag.key, tag);
  }
  return map;
}


function capSenderCount(settings) {
  const base = 12;
  const limit = Math.max(12, (settings.maxLines || 2) * base);
  return Math.min(60, limit);
}


async function findFirstTaggedUnread(folderId, tagKey, limit) {
  const messages = await getNewestMessages({
    folderId,
    limit,
    logger: logFetch
  });
  for (const message of messages) {
    if (message.read) continue;
    const tags = resolveMessageTags(message);
    if (tags.includes(tagKey)) {
      return message;
    }
  }
  return null;
}

async function buildCardsForFolder(folderId, settings, tags) {
  const selectedTagKeys = settings.selectedTagKeys || [];
  if (!selectedTagKeys.length) {
    return { cards: [], hiddenMessageIds: [] };
  }

  const tagMap = buildTagMap(tags);
  const messages = await getNewestMessages({
    folderId,
    limit: settings.scanDepth,
    logger: logFetch
  });

  const acc = new Map();
  for (const tagKey of selectedTagKeys) {
    const tag = tagMap.get(tagKey) || { key: tagKey, tag: tagKey };
    acc.set(tagKey, {
      tagKey,
      tagName: tag.tag || tagKey,
      tagColor: tag.color || null,
      iconUrl: resolveIconUrl({ tagKey: tag.key, tagName: tag.tag || tag.key, settings }),
      unreadCount: 0,
      senders: [],
      senderOrderUnread: [],
      senderCountsUnread: new Map(),
      senderOrderRead: [],
      senderCountsRead: new Map(),
      overflowCount: 0
    });
  }

  const hiddenMessageIds = [];
  const senderLimit = capSenderCount(settings);

  for (const message of messages) {
    const messageTags = resolveMessageTags(message);
    if (!messageTags.length) continue;

    if (!message.read) {
      let matchedAny = false;
      for (const tagKey of selectedTagKeys) {
        if (!messageTags.includes(tagKey)) continue;
        const bucket = acc.get(tagKey);
        if (!bucket) continue;
        bucket.unreadCount += 1;
        matchedAny = true;
        const sender = normalizeSender(message.author);
        if (sender) {
          if (!bucket.senderCountsUnread.has(sender)) {
            bucket.senderCountsUnread.set(sender, 0);
            bucket.senderOrderUnread.push(sender);
          }
          bucket.senderCountsUnread.set(sender, bucket.senderCountsUnread.get(sender) + 1);
        }
      }

      if (matchedAny && settings.hideTaggedMessages) {
        hiddenMessageIds.push(message.id);
      }
      continue;
    }

    if (!settings.showReadSenders) continue;
    for (const tagKey of selectedTagKeys) {
      if (!messageTags.includes(tagKey)) continue;
      const bucket = acc.get(tagKey);
      if (!bucket) continue;
      const sender = normalizeSender(message.author);
      if (sender) {
        if (!bucket.senderCountsRead.has(sender)) {
          bucket.senderCountsRead.set(sender, 0);
          bucket.senderOrderRead.push(sender);
        }
        bucket.senderCountsRead.set(sender, bucket.senderCountsRead.get(sender) + 1);
      }
    }
  }

  const cards = Array.from(acc.values()).map(card => {
    const unreadSenders = card.senderOrderUnread;
    const readSenders = settings.showReadSenders
      ? card.senderOrderRead.filter(name => !card.senderCountsUnread.has(name))
      : [];
    const combined = [...unreadSenders, ...readSenders];
    const shownSenders = combined.slice(0, senderLimit);
    card.totalSenders = combined.length;
    card.senders = shownSenders.map(name => ({
      name,
      count: card.senderCountsUnread.has(name)
        ? card.senderCountsUnread.get(name)
        : card.senderCountsRead.get(name),
      isRead: !card.senderCountsUnread.has(name)
    }));
    card.overflowCount = Math.max(0, combined.length - shownSenders.length);
    delete card.senderOrderUnread;
    delete card.senderCountsUnread;
    delete card.senderOrderRead;
    delete card.senderCountsRead;
    return card;
  });

  return { cards, hiddenMessageIds };
}

async function recomputeAndRender(tabId, folderId) {
  const settings = await loadSettings();
  let folder = null;
  if (browser.folders?.get) {
    try {
      folder = await browser.folders.get(folderId);
    } catch (error) {
      console.warn("[TagCards] folders.get failed", { folderId, error });
    }
  }
  if (folder) {
    if (!shouldShowInFolder(settings, folder)) {
      await browser.threadPaneTagCards.hide({ tabId });
      return;
    }
  } else {
    const isUnifiedInbox = typeof folderId === "string" && /unified:\/\/Inbox/i.test(folderId);
    const allowedSpecific = Array.isArray(settings.allowedFolderIds)
      && settings.allowedFolderIds.includes(folderId);
    const allowedWhenUnknown = settings.visibilityMode === "onlySpecific"
      ? allowedSpecific
      : settings.visibilityMode === "allInboxes"
        ? isUnifiedInbox
        : true;
    if (!allowedWhenUnknown) {
      await browser.threadPaneTagCards.hide({ tabId });
      return;
    }
  }

  const tags = await listTags();
  const { cards, hiddenMessageIds } = await buildCardsForFolder(folderId, settings, tags);
  const api = browser.threadPaneTagCards;
  console.log("[TagCards Render] payload", {
    tabId,
    folderId,
    cards: cards?.length || 0,
    hidden: hiddenMessageIds?.length || 0,
    settings: pickRenderSettings(settings),
    api: {
      hasApi: Boolean(api),
      renderType: typeof api?.render,
      debugType: typeof api?.debug
    }
  });

  const suppressHide = activeTagFilters.has(tabId);
  try {
    await browser.threadPaneTagCards.render({
      tabId,
      folderId,
      settings: pickRenderSettings(settings),
      cards,
      hiddenMessageIds: suppressHide ? [] : hiddenMessageIds
    });
  } catch (error) {
    console.error("[TagCards] render failed", error);
  }

  if (browser.threadPaneTagCards?.debug) {
    try {
      const status = await browser.threadPaneTagCards.debug({ tabId });
      console.log("[TagCards Render] debug", status);
    } catch (error) {
      console.error("[TagCards] debug failed", error);
    }
  }
}

async function safeRefresh(tabId) {
  if (!browser.threadPaneTagCards?.refresh) return;
  if (!Number.isInteger(tabId)) return;
  try {
    await browser.threadPaneTagCards.refresh({ tabId });
  } catch (error) {
    console.error(error);
  }
}

function scheduleRecompute(tabId, folderId, delay = 300) {
  if (!tabId || !folderId) return;
  if (debounceTimers.has(tabId)) {
    clearTimeout(debounceTimers.get(tabId));
  }
  const timer = setTimeout(() => {
    debounceTimers.delete(tabId);
    recomputeAndRender(tabId, folderId).catch(console.error);
  }, delay);
  debounceTimers.set(tabId, timer);
}

async function updateActiveTab(tab) {
  if (!tab || !tab.displayedFolder) return;
  activeMailTabs.set(tab.id, { folderId: tab.displayedFolder.id });
  scheduleRecompute(tab.id, tab.displayedFolder.id);
}

browser.mailTabs.onDisplayedFolderChanged.addListener(async (tab, folder) => {
  if (!tab?.id || !folder?.id) return;
  activeMailTabs.set(tab.id, { folderId: folder.id });
  activeTagFilters.delete(tab.id);
  safeRefresh(tab.id);
  scheduleRecompute(tab.id, folder.id);
});

if (browser.mailTabs.onActivated) {
  browser.mailTabs.onActivated.addListener(async (activeInfo) => {
    try {
      const tab = await browser.mailTabs.get(activeInfo.tabId);
      if (tab?.displayedFolder?.id) {
        activeMailTabs.set(tab.id, { folderId: tab.displayedFolder.id });
        activeTagFilters.delete(tab.id);
        safeRefresh(tab.id);
        scheduleRecompute(tab.id, tab.displayedFolder.id);
      }
    } catch (error) {
      console.error(error);
    }
  });
}

if (browser.messages.onNewMailReceived) {
  browser.messages.onNewMailReceived.addListener(async (folder) => {
    for (const [tabId, info] of activeMailTabs.entries()) {
      if (info.folderId === folder.id) {
        scheduleRecompute(tabId, folder.id);
      }
    }
  });
}

if (browser.messages.onUpdated) {
  browser.messages.onUpdated.addListener(async (message, changes) => {
    for (const [tabId, info] of activeMailTabs.entries()) {
      if (info.folderId === message.folderId) {
        scheduleRecompute(tabId, info.folderId);
      }
    }
  });
}

if (browser.messages.onMoved) {
  browser.messages.onMoved.addListener(async (messages) => {
    for (const [tabId, info] of activeMailTabs.entries()) {
      const moved = messages.messages?.some(msg => msg.folderId === info.folderId);
      if (moved) {
        scheduleRecompute(tabId, info.folderId);
      }
    }
  });
}

if (browser.messages.onDeleted) {
  browser.messages.onDeleted.addListener(async (messages) => {
    for (const [tabId, info] of activeMailTabs.entries()) {
      const deleted = messages.messages?.some(msg => msg.folderId === info.folderId);
      if (deleted) {
        scheduleRecompute(tabId, info.folderId);
      }
    }
  });
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const [tabId, info] of activeMailTabs.entries()) {
    scheduleRecompute(tabId, info.folderId);
  }
});

browser.runtime.onMessage.addListener(async (message, sender) => {
  if (!message) return;
  if (message.type === "TAGCARD_DEBUG") {
    console.log("[TagCards Experiment]", message.data || message);
    return;
  }
  if (message.type !== "TAGCARD_CLICK") return;
  const tagKey = message.tagKey;
  const folderId = message.folderId;
  const tabId = message.tabId || sender?.tab?.id;
  if (!tagKey || !folderId || !tabId) return;

  const settings = await loadSettings();
  let filterApplied = false;
  if (browser.mailTabs?.setQuickFilter) {
    const payloads = [
      { tags: { mode: "any", tags: [tagKey] } },
      { tag: { mode: "any", tags: [tagKey] } },
      { tags: [tagKey] }
    ];
    for (const payload of payloads) {
      try {
        await browser.mailTabs.setQuickFilter(tabId, payload);
        filterApplied = true;
        break;
      } catch (error) {
        continue;
      }
    }
  }

  if (filterApplied) {
    activeTagFilters.set(tabId, tagKey);
    scheduleRecompute(tabId, folderId);
    return;
  }

  const target = await findFirstTaggedUnread(folderId, tagKey, settings.scanDepth);
  if (!target) return;
  if (browser.mailTabs?.setSelectedMessages) {
    await browser.mailTabs.setSelectedMessages(tabId, { messages: [target.id] });
  }
});

browser.runtime.onStartup.addListener(async () => {
  try {
    const tabs = await browser.mailTabs.query({});
    for (const tab of tabs) {
      await updateActiveTab(tab);
    }
  } catch (error) {
    console.error(error);
  }
});

browser.runtime.onInstalled.addListener(async () => {
  const settings = await loadSettings();
  await browser.storage.local.set(settings);
});
