import {
  DEFAULT_SETTINGS,
  SETTINGS_LIMITS,
  BUILTIN_ICONS,
  getBuiltinIconUrl,
  resolveIconUrl,
  toCssUrl,
  svgTextToDataUrl,
  formatIconLabel,
  clampNumber,
  normalizeSender,
  resolveMessageTags,
  getNewestMessages
} from "../js/shared.js";

  const elements = {
    tagPicker: document.getElementById("tagPicker"),
    selectedTags: document.getElementById("selectedTags"),
    scanDepth: document.getElementById("scanDepth"),
    maxLines: document.getElementById("maxLines"),
    senderStyle: document.getElementById("senderStyle"),
    showCounts: document.getElementById("showCounts"),
    showTagColorAccent: document.getElementById("showTagColorAccent"),
    showReadSenders: document.getElementById("showReadSenders"),
    previewBase: document.getElementById("previewBase"),
    preview: document.getElementById("preview"),
    previewSource: document.getElementById("previewSource"),
    examplePreview: document.getElementById("examplePreview"),
    examplePreviewSource: document.getElementById("examplePreviewSource"),
    iconConfigList: document.getElementById("iconConfigList"),
    visibilityRadios: Array.from(document.querySelectorAll("input[name='visibilityMode']")),
    allowedFolders: document.getElementById("allowedFolders")
  };

  let previewRenderToken = 0;
  const PREVIEW_DEBUG = true;

  let cachedFolderGroups = null;
  let currentSettings = null;
  let currentTags = [];

  function debugLog(...args) {
    if (!PREVIEW_DEBUG) return;
    console.log("[TagCards Preview]", ...args);
  }


  function getTagIconOverride(settings, tagKey) {
    return settings.tagIconOverrides?.[tagKey] || null;
  }

  function setTagIconOverride(settings, tagKey, override) {
    if (!settings.tagIconOverrides || typeof settings.tagIconOverrides !== "object") {
      settings.tagIconOverrides = {};
    }
    if (!override || override.mode === "auto") {
      delete settings.tagIconOverrides[tagKey];
      return;
    }
    settings.tagIconOverrides[tagKey] = override;
  }





  function localize() {
    document.querySelectorAll("[data-i18n]").forEach(el => {
      const key = el.dataset.i18n;
      el.textContent = browser.i18n.getMessage(key);
    });
  }

  async function loadSettings() {
    const stored = await browser.storage.local.get(DEFAULT_SETTINGS);
    return {
      ...DEFAULT_SETTINGS,
      ...stored,
      scanDepth: clampNumber(
        stored.scanDepth,
        SETTINGS_LIMITS.scanDepth.min,
        SETTINGS_LIMITS.scanDepth.max,
        DEFAULT_SETTINGS.scanDepth
      ),
      maxLines: clampNumber(
        stored.maxLines,
        SETTINGS_LIMITS.maxLines.min,
        SETTINGS_LIMITS.maxLines.max,
        DEFAULT_SETTINGS.maxLines
      )
    };
  }

  async function saveSettings(settings) {
    await browser.storage.local.set(settings);
  }

  async function getActiveFolderId() {
    if (!browser.mailTabs?.query) return null;
    const activeTabs = await browser.mailTabs.query({ active: true, currentWindow: true });
    const activeTab = activeTabs?.find(tab => tab?.displayedFolder?.id);
    if (activeTab?.displayedFolder?.id) return activeTab.displayedFolder.id;

    const allTabs = await browser.mailTabs.query({});
    const anyTab = allTabs?.find(tab => tab?.displayedFolder?.id);
    return anyTab?.displayedFolder?.id || null;
  }

  function findInboxFolder(folders) {
    for (const folder of folders) {
      if (folder.type === "inbox") return folder;
      if (Array.isArray(folder.subFolders)) {
        const hit = findInboxFolder(folder.subFolders);
        if (hit) return hit;
      }
    }
    return null;
  }

  function findUnifiedInboxFolder(folders) {
    for (const folder of folders) {
      if (folder.isUnified || folder.type === "unified") return folder;
      if (folder.name && /unified\s*inbox/i.test(folder.name)) return folder;
      if (Array.isArray(folder.subFolders)) {
        const hit = findUnifiedInboxFolder(folder.subFolders);
        if (hit) return hit;
      }
    }
    return null;
  }

  async function getUnifiedInboxFolderId() {
    if (browser.folders?.getUnifiedFolder) {
      try {
        const unified = await browser.folders.getUnifiedFolder("inbox");
        if (unified?.id) return unified.id;
      } catch (error) {
        debugLog("getUnifiedFolder failed", error);
      }
    }
    if (!browser.accounts?.list) return null;
    const accounts = await browser.accounts.list();
    for (const account of accounts) {
      const unified = findUnifiedInboxFolder(account.folders || []);
      if (unified?.id) return unified.id;
    }
    return null;
  }

  async function getFallbackFolderId() {
    if (!browser.accounts?.list) return null;
    const accounts = await browser.accounts.list();
    for (const account of accounts) {
      const inbox = findInboxFolder(account.folders || []);
      if (inbox?.id) return inbox.id;
    }
    return null;
  }



  async function getPreviewFolderId(previewBase) {
    if (previewBase && !["active", "inbox", "unified"].includes(previewBase)) {
      return previewBase;
    }
    if (previewBase === "active") {
      const active = await getActiveFolderId();
      if (active) return active;
      return getFallbackFolderId();
    }
    if (previewBase === "inbox") {
      return getFallbackFolderId();
    }
    const unified = await getUnifiedInboxFolderId();
    if (unified) return unified;
    const active = await getActiveFolderId();
    if (active) return active;
    return getFallbackFolderId();
  }

  function collectInboxNames(folders, out) {
    for (const folder of folders) {
      if (folder.type === "inbox" && folder.name) {
        out.push(folder.name);
      }
      if (Array.isArray(folder.subFolders)) {
        collectInboxNames(folder.subFolders, out);
      }
    }
  }

  function flattenFolders(folders, out) {
    for (const folder of folders) {
      out.push(folder);
      if (Array.isArray(folder.subFolders)) {
        flattenFolders(folder.subFolders, out);
      }
    }
  }

  function formatFolderLabel(folder, accountName, isUnified) {
    if (!folder) return "";
    const isInbox = folder.type === "inbox" || folder.specialUse?.includes?.("inbox");
    const typeLabel = isInbox
      ? browser.i18n.getMessage("folderTypeInbox")
      : browser.i18n.getMessage("folderTypeFolder");
    const prefix = isUnified
      ? browser.i18n.getMessage("folderPrefixUnified")
      : accountName || browser.i18n.getMessage("folderPrefixAccount");
    const name = folder.path || folder.name || folder.id;
    return `${prefix}: ${typeLabel} • ${name}`;
  }

  function findFolderById(folderId) {
    if (!cachedFolderGroups) return null;
    for (const folder of cachedFolderGroups.unified || []) {
      if (folder.id === folderId) return { folder, accountName: null, isUnified: true };
    }
    for (const [accountId, folders] of cachedFolderGroups.byAccount.entries()) {
      for (const folder of folders) {
        if (folder.id === folderId) {
          const accountName = cachedFolderGroups.accountMap.get(accountId) || accountId;
          return { folder, accountName, isUnified: false };
        }
      }
    }
    return null;
  }

  async function loadFolders() {
    if (cachedFolderGroups) return cachedFolderGroups;
    const accountMap = new Map();
    if (browser.accounts?.list) {
      const accounts = await browser.accounts.list();
      for (const account of accounts) {
        accountMap.set(account.id, account.name || account.id);
      }
    }

    const unified = [];
    const byAccount = new Map();

    if (browser.folders?.query) {
      try {
        const baseQuery = {
          hasMessages: true,
          isTag: false,
          sort: "path"
        };
        const unifiedFolders = await browser.folders.query({
          ...baseQuery,
          isUnified: true
        });
        unified.push(...(unifiedFolders || []));

        debugLog("folders.query unified", {
          count: unifiedFolders?.length || 0,
          ids: (unifiedFolders || []).map(folder => folder.id),
          names: (unifiedFolders || []).map(folder => folder.name)
        });

        const regularFolders = await browser.folders.query({
          ...baseQuery,
          isUnified: false
        });
        debugLog("folders.query regular", {
          count: regularFolders?.length || 0
        });
        for (const folder of regularFolders || []) {
          const key = folder.accountId || "unknown";
          if (!byAccount.has(key)) byAccount.set(key, []);
          byAccount.get(key).push(folder);
        }
      } catch (error) {
        debugLog("folders.query failed", error);
      }
    }

    if (browser.folders?.getUnifiedFolder) {
      try {
        const unifiedInbox = await browser.folders.getUnifiedFolder("inbox");
        if (unifiedInbox?.id && !unified.find(folder => folder.id === unifiedInbox.id)) {
          unified.push(unifiedInbox);
        }
        debugLog("folders.getUnifiedFolder", {
          id: unifiedInbox?.id || null,
          name: unifiedInbox?.name || null
        });
      } catch (error) {
        debugLog("folders.getUnifiedFolder failed", error);
      }
    }

    if (!unified.length && !byAccount.size && browser.accounts?.list) {
      const accounts = await browser.accounts.list();
      for (const account of accounts) {
        const all = [];
        flattenFolders(account.folders || [], all);
        byAccount.set(account.id, all);
      }
      debugLog("folders.list fallback", {
        accounts: accounts.length,
        total: Array.from(byAccount.values()).reduce((acc, list) => acc + list.length, 0)
      });
    }

    cachedFolderGroups = {
      unified,
      byAccount,
      accountMap
    };
    debugLog("folders.grouped", {
      unified: unified.length,
      accounts: byAccount.size
    });
    return cachedFolderGroups;
  }

  async function getUnifiedInboxSourceLabel() {
    if (!browser.accounts?.list) return browser.i18n.getMessage("previewBasedOnUnifiedInbox");
    const accounts = await browser.accounts.list();
    const inboxNames = [];
    for (const account of accounts) {
      collectInboxNames(account.folders || [], inboxNames);
    }
    if (!inboxNames.length) return browser.i18n.getMessage("previewBasedOnUnifiedInbox");
    const uniqueNames = Array.from(new Set(inboxNames));
    return `${browser.i18n.getMessage("previewBasedOnUnifiedInbox")} (${uniqueNames.join(", ")})`;
  }

  async function getPreviewFolderLabel(previewBase, hasFolder) {
    if (!hasFolder) return browser.i18n.getMessage("previewBasedOnUnknown");
    if (previewBase === "active") {
      return browser.i18n.getMessage("previewBasedOnActiveFolder");
    }
    if (previewBase === "inbox") {
      return browser.i18n.getMessage("previewBasedOnInbox");
    }
    if (previewBase === "unified") {
      return getUnifiedInboxSourceLabel();
    }
    const match = findFolderById(previewBase);
    if (match) {
      return `${browser.i18n.getMessage("previewBasedOnSelected")}: ${formatFolderLabel(match.folder, match.accountName, match.isUnified)}`;
    }
    return browser.i18n.getMessage("previewBasedOnSelected");
  }

  function renderSelectedTags(settings, tags) {
    elements.selectedTags.textContent = "";
    const tagMap = new Map(tags.map(tag => [tag.key, tag]));
    for (const key of settings.selectedTagKeys) {
      const tag = tagMap.get(key);
      const chip = document.createElement("span");
      chip.className = "tag-chip";
      chip.textContent = tag?.tag || key;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "✕";
      remove.addEventListener("click", async () => {
        settings.selectedTagKeys = settings.selectedTagKeys.filter(k => k !== key);
        await saveSettings(settings);
        await renderUI(settings, tags);
      });
      chip.appendChild(remove);
      elements.selectedTags.appendChild(chip);
    }
  }

  function renderTagPicker(tags) {
    elements.tagPicker.textContent = "";
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = browser.i18n.getMessage("selectTagPlaceholder");
    elements.tagPicker.appendChild(empty);
    for (const tag of tags) {
      const option = document.createElement("option");
      option.value = tag.key;
      option.textContent = tag.tag;
      elements.tagPicker.appendChild(option);
    }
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

  function adjustPreviewSenderTokens(root, maxLines) {
    const subjects = root.querySelectorAll(".subject");
    subjects.forEach(subject => {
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
    });
  }

  function createPreviewCardElement(card, settings) {
    const cardEl = document.createElement("div");
    cardEl.className = "card-layout collapsed";
    cardEl.dataset.tagfoldercards = "1";
    if (card.unreadCount > 0) {
      cardEl.setAttribute("data-properties", "unread");
    }
    if (settings.showTagColorAccent && card.tagColor) {
      cardEl.style.setProperty("--tagfoldercards-accent", card.tagColor);
    }
    const iconUrl = resolveIconUrl({ tagKey: card.tagKey, tagName: card.tagName, settings });
    if (iconUrl) {
      cardEl.style.setProperty("--tagfoldercards-icon", toCssUrl(iconUrl));
    }
    const container = document.createElement("div");
    container.className = "card-container";
    const leftCol = document.createElement("div");
    leftCol.className = "thread-card-column";
    leftCol.style.display = "flex";
    const avatar = document.createElement("div");
    avatar.className = "recipient-avatar has-avatar";
    leftCol.appendChild(avatar);
    const mainCol = document.createElement("div");
    mainCol.className = "thread-card-column";
    const headerRow = document.createElement("div");
    headerRow.className = "thread-card-row";
    const sender = document.createElement("span");
    sender.className = "sender";
    sender.textContent = card.tagName;
    headerRow.appendChild(sender);
    if (settings.showCounts) {
      const count = document.createElement("span");
      count.className = "date";
      count.textContent = String(card.unreadCount);
      headerRow.appendChild(count);
    }
    const dynamicRow = document.createElement("div");
    dynamicRow.className = "thread-card-dynamic-row";
    const subjectContainer = document.createElement("div");
    subjectContainer.className = "thread-card-subject-container";
    const subject = document.createElement("span");
    subject.className = "subject";
    if (settings.senderStyle === "chip") {
      subject.classList.add("sender-style-chip");
    }
    subject.dataset.totalSenders = String(card.totalSenders || card.senders.length);
    if (!card.senders.length) {
      subject.textContent = browser.i18n.getMessage("previewNoUnread");
    } else {
      card.senders.forEach((senderEntry, index) => {
        if (index > 0) {
          subject.appendChild(document.createTextNode(settings.senderStyle === "chip" ? " " : " • "));
        }
        const tokenEl = document.createElement("span");
        tokenEl.className = senderEntry.isRead ? "sender-token is-read" : "sender-token";
        tokenEl.dataset.fullName = senderEntry.name;
        const strong = document.createElement("strong");
        strong.textContent = senderEntry.name;
        tokenEl.appendChild(strong);
        tokenEl.appendChild(document.createTextNode(" "));
        const count = document.createElement("span");
        count.textContent = String(senderEntry.count);
        tokenEl.appendChild(count);
        subject.appendChild(tokenEl);
      });
    }
    if (card.overflowCount > 0) {
      subject.appendChild(document.createTextNode(settings.senderStyle === "chip" ? " " : " • "));
      const overflow = document.createElement("span");
      overflow.setAttribute("data-overflow", "1");
      overflow.textContent = `+${card.overflowCount}`;
      subject.appendChild(overflow);
    }
    subjectContainer.appendChild(subject);
    dynamicRow.appendChild(subjectContainer);
    mainCol.appendChild(headerRow);
    mainCol.appendChild(dynamicRow);
    container.appendChild(leftCol);
    container.appendChild(mainCol);
    cardEl.appendChild(container);
    return cardEl;
  }

  function buildExampleCards(settings, tags) {
    const tagMap = new Map((tags || []).map(tag => [tag.key, tag]));
    const pickedKeys = (settings.selectedTagKeys || []).filter(key => tagMap.has(key));
    const fallbackTags = [
      {
        tagKey: "example-urgent",
        tagName: browser.i18n.getMessage("exampleTagPrimary"),
        tagColor: "#d14"
      },
      {
        tagKey: "example-followup",
        tagName: browser.i18n.getMessage("exampleTagSecondary"),
        tagColor: "#2b7"
      }
    ];

    const cards = [];
    const sampleNames = [
      "Alex", "Bea", "Chris", "Dana", "Elliot", "Fatima", "Gavin", "Hana",
      "Iris", "Jonas", "Kai", "Lina", "Marta", "Noah", "Omar", "Priya",
      "Quinn", "Ravi", "Sven", "Tara", "Uma", "Viktor", "Wen", "Yara",
      "Zara", "Ava", "Ben", "Caro", "Dmitri", "Elena", "Finn", "Greta",
      "Hugo", "Isabel", "Jade", "Ken", "Leo", "Mila", "Nina", "Oleg",
      "Pia", "Rosa", "Sam", "Timo", "Uwe", "Vera", "Will", "Xena",
      "Yuki", "Zane", "Ari", "Bela", "Ciro", "Dora", "Enzo", "Faye",
      "Gio", "Helena", "Ivo", "Juno", "Kaya", "Lars", "Mina", "Nuri",
      "Otto", "Pavel", "Quincy", "Rina", "Sora", "Tariq", "Una", "Vito",
      "Wes", "Ximena", "Yael", "Ziv"
    ];

    const useTags = pickedKeys.length
      ? pickedKeys.slice(0, 2).map(key => {
        const tag = tagMap.get(key);
        return {
          tagKey: tag.key,
          tagName: tag.tag || tag.key,
          tagColor: tag.color || null
        };
      })
      : fallbackTags;

    useTags.forEach((tag, index) => {
      const base = index * 24;
      const unreadNames = sampleNames.slice(base, base + 28);
      const readNames = sampleNames.slice(base + 28, base + 50);
      const senders = [];
      unreadNames.forEach((name, i) => {
        senders.push({ name, count: (i % 4) + 1, isRead: false });
      });
      if (settings.showReadSenders) {
        readNames.forEach((name, i) => {
          senders.push({ name, count: (i % 3) + 1, isRead: true });
        });
      }
      const totalSenders = senders.length + 24;
      const shownSenders = senders.slice(0, Math.min(22, senders.length));
      cards.push({
        tagKey: tag.tagKey,
        tagName: tag.tagName,
        tagColor: tag.tagColor,
        unreadCount: unreadNames.length,
        senders: shownSenders,
        totalSenders,
        overflowCount: Math.max(0, totalSenders - shownSenders.length)
      });
    });

    return cards;
  }

  function renderExamplePreview(settings, tags) {
    if (!elements.examplePreview) return;
    const root = document.createElement("div");
    root.className = "tb-tagcards-root";
    root.style.setProperty("--tb-tagcards-max-lines", settings.maxLines);
    const cards = buildExampleCards(settings, tags);
    for (const card of cards) {
      root.appendChild(createPreviewCardElement(card, settings));
    }
    elements.examplePreview.textContent = "";
    elements.examplePreview.appendChild(root);
    if (elements.examplePreviewSource) {
      elements.examplePreviewSource.textContent = browser.i18n.getMessage("examplePreviewSource");
    }
    window.requestAnimationFrame(() => {
      adjustPreviewSenderTokens(root, settings.maxLines || 2);
    });
  }

    function renderVisibilityMode(settings) {
      for (const radio of elements.visibilityRadios) {
        radio.checked = radio.value === settings.visibilityMode;
      }
    }

    function renderPreviewBaseOptions(settings) {
      const mode = settings.visibilityMode || DEFAULT_SETTINGS.visibilityMode;
      const options = [];

      if (mode === "allFolders") {
        const allFolders = [];
        for (const folder of cachedFolderGroups?.unified || []) {
          allFolders.push({ folder, accountName: null, isUnified: true });
        }
        for (const [accountId, folders] of cachedFolderGroups?.byAccount.entries() || []) {
          const accountName = cachedFolderGroups.accountMap.get(accountId) || accountId;
          for (const folder of folders) {
            allFolders.push({ folder, accountName, isUnified: false });
          }
        }
        allFolders.sort((a, b) => {
          const labelA = formatFolderLabel(a.folder, a.accountName, a.isUnified);
          const labelB = formatFolderLabel(b.folder, b.accountName, b.isUnified);
          return labelA.localeCompare(labelB);
        });
        for (const entry of allFolders) {
          options.push({
            value: entry.folder.id,
            label: formatFolderLabel(entry.folder, entry.accountName, entry.isUnified)
          });
        }
      } else if (mode === "allInboxes") {
        const inboxFolders = [];
        for (const folder of cachedFolderGroups?.unified || []) {
          const isInbox = folder.type === "inbox" || folder.specialUse?.includes?.("inbox");
          if (isInbox) inboxFolders.push({ folder, accountName: null, isUnified: true });
        }
        for (const [accountId, folders] of cachedFolderGroups?.byAccount.entries() || []) {
          const accountName = cachedFolderGroups.accountMap.get(accountId) || accountId;
          for (const folder of folders) {
            const isInbox = folder.type === "inbox" || folder.specialUse?.includes?.("inbox");
            if (isInbox) inboxFolders.push({ folder, accountName, isUnified: false });
          }
        }
        inboxFolders.sort((a, b) => {
          const labelA = formatFolderLabel(a.folder, a.accountName, a.isUnified);
          const labelB = formatFolderLabel(b.folder, b.accountName, b.isUnified);
          return labelA.localeCompare(labelB);
        });
        for (const entry of inboxFolders) {
          options.push({
            value: entry.folder.id,
            label: formatFolderLabel(entry.folder, entry.accountName, entry.isUnified)
          });
        }
      } else {
        const selectedIds = Array.isArray(settings.allowedFolderIds) ? settings.allowedFolderIds : [];
        for (const folderId of selectedIds) {
          const match = findFolderById(folderId);
          if (match) {
            options.push({
              value: folderId,
              label: formatFolderLabel(match.folder, match.accountName, match.isUnified)
            });
          }
        }
      }

      if (!options.length) {
        options.push({
          value: "active",
          label: browser.i18n.getMessage("previewBasedOnUnknown")
        });
      }

      elements.previewBase.textContent = "";
      for (const opt of options) {
        const option = document.createElement("option");
        option.value = opt.value;
        option.textContent = opt.label;
        elements.previewBase.appendChild(option);
      }

      const allowedValues = new Set(options.map(opt => opt.value));
      if (!allowedValues.has(settings.previewBase)) {
        settings.previewBase = options[0]?.value || DEFAULT_SETTINGS.previewBase;
      }
      elements.previewBase.value = settings.previewBase;
    }

    function renderAllowedFolders(settings) {
      elements.allowedFolders.textContent = "";
      const enabled = settings.visibilityMode === "onlySpecific";
      const selected = new Set(settings.allowedFolderIds || []);
      if (!cachedFolderGroups) {
        const loading = document.createElement("div");
        loading.textContent = browser.i18n.getMessage("foldersLoading");
        elements.allowedFolders.appendChild(loading);
        return;
      }

      if (!selected.size) {
        const inboxIds = [];
        for (const folder of cachedFolderGroups.unified) {
          const isInbox = folder.type === "inbox" || folder.specialUse?.includes?.("inbox");
          if (isInbox) inboxIds.push(folder.id);
        }
        for (const [, folders] of cachedFolderGroups.byAccount.entries()) {
          for (const folder of folders) {
            const isInbox = folder.type === "inbox" || folder.specialUse?.includes?.("inbox");
            if (isInbox) inboxIds.push(folder.id);
          }
        }
        if (inboxIds.length) {
          settings.allowedFolderIds = Array.from(new Set(inboxIds));
          saveSettings(settings).catch(console.error);
        }
      }

      const renderFolder = (folder, accountName, isUnified) => {
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = folder.id;
        checkbox.checked = selected.has(folder.id);
        checkbox.disabled = !enabled;
        checkbox.addEventListener("change", async () => {
          const next = new Set(settings.allowedFolderIds || []);
          if (checkbox.checked) {
            next.add(folder.id);
          } else {
            next.delete(folder.id);
          }
          settings.allowedFolderIds = Array.from(next);
          await saveSettings(settings);
          await renderUI(settings, currentTags || []);
        });
        const text = document.createElement("span");
        text.textContent = formatFolderLabel(folder, accountName, isUnified);
        label.appendChild(checkbox);
        label.appendChild(text);
        return label;
      };

      const addGroup = (title, nodes) => {
        const group = document.createElement("div");
        group.className = "folder-group";
        const header = document.createElement("div");
        header.className = "folder-group-title";
        header.textContent = title;
        group.appendChild(header);
        for (const node of nodes) {
          group.appendChild(node);
        }
        elements.allowedFolders.appendChild(group);
      };

      const unifiedInboxes = [];
      const unifiedOthers = [];
      for (const folder of cachedFolderGroups.unified) {
        const isInbox = folder.type === "inbox" || folder.specialUse?.includes?.("inbox");
        if (isInbox) {
          unifiedInboxes.push(folder);
        } else {
          unifiedOthers.push(folder);
        }
      }
      unifiedInboxes.sort((a, b) => (a.path || a.name || "").localeCompare(b.path || b.name || ""));
      unifiedOthers.sort((a, b) => (a.path || a.name || "").localeCompare(b.path || b.name || ""));
      const unifiedNodes = [...unifiedInboxes, ...unifiedOthers].map(folder =>
        renderFolder(folder, null, true)
      );
      if (unifiedNodes.length) {
        addGroup(browser.i18n.getMessage("foldersGroupUnified"), unifiedNodes);
      }

      const accountEntries = Array.from(cachedFolderGroups.byAccount.entries())
        .sort((a, b) => {
          const nameA = cachedFolderGroups.accountMap.get(a[0]) || a[0];
          const nameB = cachedFolderGroups.accountMap.get(b[0]) || b[0];
          return nameA.localeCompare(nameB);
        });

      for (const [accountId, folders] of accountEntries) {
        const accountName = cachedFolderGroups.accountMap.get(accountId) || accountId;
        const inboxes = [];
        const others = [];
        for (const folder of folders) {
          const isInbox = folder.type === "inbox" || folder.specialUse?.includes?.("inbox");
          if (isInbox) {
            inboxes.push(folder);
          } else {
            others.push(folder);
          }
        }
        inboxes.sort((a, b) => (a.path || a.name || "").localeCompare(b.path || b.name || ""));
        others.sort((a, b) => (a.path || a.name || "").localeCompare(b.path || b.name || ""));
        const nodes = [...inboxes, ...others].map(folder => renderFolder(folder, accountName, false));
        if (nodes.length) {
          addGroup(accountName, nodes);
        }
      }
    }


    function buildIconOptions(tagKey, tagName, settings) {
      const options = [
        {
          value: "auto",
          label: browser.i18n.getMessage("iconAuto"),
          iconUrl: resolveIconUrl({ tagKey, tagName, settings }),
          mode: "auto"
        }
      ];

      for (const iconName of BUILTIN_ICONS) {
        options.push({
          value: `builtin:${iconName}`,
          label: formatIconLabel(iconName),
          iconUrl: getBuiltinIconUrl(iconName),
          mode: "builtin",
          icon: iconName
        });
      }

      const customOverride = getTagIconOverride(settings, tagKey);
      options.push({
        value: "custom",
        label: browser.i18n.getMessage("iconCustom"),
        iconUrl: customOverride?.customSvg || resolveIconUrl({ tagKey, tagName, settings }),
        mode: "custom"
      });

      return options;
    }

    function renderIconConfigList(settings, tags) {
      elements.iconConfigList.textContent = "";
      if (!settings.selectedTagKeys.length) {
        const empty = document.createElement("div");
        empty.textContent = browser.i18n.getMessage("iconsEmpty");
        elements.iconConfigList.appendChild(empty);
        return;
      }

      const tagMap = new Map(tags.map(tag => [tag.key, tag]));
      for (const tagKey of settings.selectedTagKeys) {
        const tag = tagMap.get(tagKey);
        const tagName = tag?.tag || tagKey;
        const override = getTagIconOverride(settings, tagKey);
        const mode = override?.mode || "auto";

        const row = document.createElement("div");
        row.className = "icon-config-row";

        const preview = document.createElement("span");
        preview.className = "icon-preview";
        preview.style.setProperty("--tagfoldercards-icon", toCssUrl(resolveIconUrl({ tagKey, tagName, settings })));
        row.appendChild(preview);

        const label = document.createElement("div");
        label.textContent = tagName;
        row.appendChild(label);

        const controls = document.createElement("div");
        controls.className = "icon-config-controls";

        const picker = document.createElement("details");
        picker.className = "icon-picker";

        const summary = document.createElement("summary");
        summary.className = "icon-picker-summary";
        const summaryIcon = document.createElement("span");
        summaryIcon.className = "icon-preview";
        summaryIcon.style.setProperty("--tagfoldercards-icon", toCssUrl(resolveIconUrl({ tagKey, tagName, settings })));
        const summaryLabel = document.createElement("span");
        summaryLabel.textContent = mode === "custom"
          ? browser.i18n.getMessage("iconCustom")
          : mode === "builtin"
            ? formatIconLabel(override?.icon || "mail.svg")
            : browser.i18n.getMessage("iconAuto");
        summary.appendChild(summaryIcon);
        summary.appendChild(summaryLabel);
        picker.appendChild(summary);

        const list = document.createElement("div");
        list.className = "icon-picker-list";

        const optionsList = buildIconOptions(tagKey, tagName, settings);
        for (const opt of optionsList) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "icon-picker-option";
          btn.dataset.value = opt.value;
          const icon = document.createElement("span");
          icon.className = "icon-preview";
          icon.style.setProperty("--tagfoldercards-icon", toCssUrl(opt.iconUrl));
          const label = document.createElement("span");
          label.textContent = opt.label;
          btn.appendChild(icon);
          btn.appendChild(label);
          btn.addEventListener("click", async () => {
            if (opt.value === "auto") {
              setTagIconOverride(settings, tagKey, null);
            } else if (opt.value === "custom") {
              setTagIconOverride(settings, tagKey, {
                mode: "custom",
                customSvg: override?.customSvg || ""
              });
            } else if (opt.value.startsWith("builtin:")) {
              const iconName = opt.value.replace("builtin:", "");
              setTagIconOverride(settings, tagKey, { mode: "builtin", icon: iconName });
            }
            await saveSettings(settings);
            picker.open = false;
            await renderUI(settings, tags);
          });
          list.appendChild(btn);
        }

        picker.appendChild(list);

        const fileRow = document.createElement("div");
        fileRow.className = "icon-config-file";
        const fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = ".svg,image/svg+xml";
        fileInput.disabled = mode !== "custom";
        const fileStatus = document.createElement("span");
        fileStatus.textContent = override?.customSvg
          ? browser.i18n.getMessage("iconCustomLoaded")
          : browser.i18n.getMessage("iconCustomEmpty");

        fileInput.addEventListener("change", async () => {
          if (!fileInput.files || !fileInput.files.length) return;
          const file = fileInput.files[0];
          const text = await file.text();
          const dataUrl = svgTextToDataUrl(text);
          setTagIconOverride(settings, tagKey, { mode: "custom", customSvg: dataUrl });
          await saveSettings(settings);
          await renderUI(settings, tags);
        });

        fileRow.appendChild(fileInput);
        fileRow.appendChild(fileStatus);

        controls.appendChild(picker);
        controls.appendChild(fileRow);
        row.appendChild(controls);

        elements.iconConfigList.appendChild(row);
      }
    }

  function updateSettingsFromForm(settings) {
    settings.scanDepth = clampNumber(
      elements.scanDepth.value || settings.scanDepth,
      SETTINGS_LIMITS.scanDepth.min,
      SETTINGS_LIMITS.scanDepth.max,
      DEFAULT_SETTINGS.scanDepth
    );
    settings.maxLines = clampNumber(
      elements.maxLines.value || settings.maxLines,
      SETTINGS_LIMITS.maxLines.min,
      SETTINGS_LIMITS.maxLines.max,
      DEFAULT_SETTINGS.maxLines
    );
    settings.senderStyle = elements.senderStyle.value || DEFAULT_SETTINGS.senderStyle;
    settings.showCounts = elements.showCounts.checked;
    settings.showTagColorAccent = elements.showTagColorAccent.checked;
    settings.showReadSenders = elements.showReadSenders.checked;
    settings.previewBase = elements.previewBase.value || DEFAULT_SETTINGS.previewBase;
    const selectedVisibility = elements.visibilityRadios.find(radio => radio.checked)?.value;
    settings.visibilityMode = selectedVisibility || DEFAULT_SETTINGS.visibilityMode;
  }

  async function renderPreview(settings, tags) {
    const token = ++previewRenderToken;
    debugLog("renderPreview start", { token, settings });
    debugLog("available tags", {
      count: tags.length,
      keys: tags.map(tag => tag.key)
    });
    debugLog("selected tags", {
      count: settings.selectedTagKeys.length,
      keys: settings.selectedTagKeys
    });
    const root = document.createElement("div");
    root.className = "tb-tagcards-root";
    root.style.setProperty("--tb-tagcards-max-lines", settings.maxLines);

    if (!settings.selectedTagKeys.length) {
      root.textContent = browser.i18n.getMessage("noCards");
      elements.preview.textContent = "";
      elements.preview.appendChild(root);
      elements.previewSource.textContent = await getPreviewFolderLabel(settings.previewBase, false);
      return;
    }

    const folderId = await getPreviewFolderId(settings.previewBase);
    if (token !== previewRenderToken) return;
    if (!folderId) {
      debugLog("no preview folder available");
      root.textContent = browser.i18n.getMessage("noCards");
      elements.preview.textContent = "";
      elements.preview.appendChild(root);
      elements.previewSource.textContent = await getPreviewFolderLabel(settings.previewBase, false);
      return;
    }

    debugLog("preview folder selected", { folderId, previewBase: settings.previewBase });

    const tagMap = new Map(tags.map(tag => [tag.key, tag]));
    debugLog("selected tag details", settings.selectedTagKeys.map(key => ({
      key,
      name: tagMap.get(key)?.tag || null,
      color: tagMap.get(key)?.color || null
    })));
    let messages = [];
    try {
      messages = await getNewestMessages({
        folderId,
        limit: settings.scanDepth,
        tagKeys: settings.selectedTagKeys,
        logger: debugLog,
        sortByDate: true
      });
    } catch (error) {
      console.error(error);
    }
    debugLog("messages fetched", { count: messages.length, scanDepth: settings.scanDepth });
    if (messages.length) {
      const dates = messages.map(msg => msg.date).filter(Boolean).sort((a, b) => a - b);
      if (dates.length) {
        debugLog("messages date range", {
          oldest: new Date(dates[0]).toISOString(),
          newest: new Date(dates[dates.length - 1]).toISOString(),
          count: dates.length
        });
      }
      debugLog("messages sample", messages.slice(0, 3).map(msg => ({
        id: msg.id,
        subject: msg.subject,
        author: msg.author,
        date: msg.date,
        read: msg.read,
        tags: resolveMessageTags(msg)
      })));
    }
    if (token !== previewRenderToken) return;

    const acc = new Map();
    for (const tagKey of settings.selectedTagKeys) {
      acc.set(tagKey, {
        tagKey,
        tagName: tagMap.get(tagKey)?.tag || tagKey,
        tagColor: tagMap.get(tagKey)?.color || null,
        unreadCount: 0,
        senderOrderUnread: [],
        senderCountsUnread: new Map(),
        senderOrderRead: [],
        senderCountsRead: new Map()
      });
    }

    let unreadMessages = 0;
    let taggedMessages = 0;
    const tagHitCounts = new Map();
    const messageTagCounts = new Map();
    const selectedTagStats = new Map();
    for (const tagKey of settings.selectedTagKeys) {
      selectedTagStats.set(tagKey, { read: 0, unread: 0, samples: [] });
    }
    for (const message of messages) {
      if (message.read) continue;
      unreadMessages += 1;
      const messageTags = resolveMessageTags(message);
      if (!messageTags.length) continue;
      taggedMessages += 1;
      for (const tagKey of messageTags) {
        messageTagCounts.set(tagKey, (messageTagCounts.get(tagKey) || 0) + 1);
      }
      for (const tagKey of settings.selectedTagKeys) {
        if (!messageTags.includes(tagKey)) continue;
        const bucket = acc.get(tagKey);
        if (!bucket) continue;
        bucket.unreadCount += 1;
        tagHitCounts.set(tagKey, (tagHitCounts.get(tagKey) || 0) + 1);
        const stats = selectedTagStats.get(tagKey);
        if (stats) {
          stats.unread += 1;
          if (stats.samples.length < 5) {
            stats.samples.push({
              id: message.id,
              subject: message.subject,
              author: message.author,
              date: message.date,
              read: message.read
            });
          }
        }
        const senderName = normalizeSender(message.author);
        if (!senderName) continue;
        if (!bucket.senderCountsUnread.has(senderName)) {
          bucket.senderCountsUnread.set(senderName, 0);
          bucket.senderOrderUnread.push(senderName);
        }
        bucket.senderCountsUnread.set(senderName, bucket.senderCountsUnread.get(senderName) + 1);
      }
    }

    for (const message of messages) {
      if (!message.read) continue;
      const messageTags = resolveMessageTags(message);
      if (!messageTags.length) continue;
      for (const tagKey of settings.selectedTagKeys) {
        if (!messageTags.includes(tagKey)) continue;
        const stats = selectedTagStats.get(tagKey);
        if (stats) {
          stats.read += 1;
          if (stats.samples.length < 5) {
            stats.samples.push({
              id: message.id,
              subject: message.subject,
              author: message.author,
              date: message.date,
              read: message.read
            });
          }
        }
        if (settings.showReadSenders) {
          const bucket = acc.get(tagKey);
          if (!bucket) continue;
          const senderName = normalizeSender(message.author);
          if (!senderName) continue;
          if (!bucket.senderCountsRead.has(senderName)) {
            bucket.senderCountsRead.set(senderName, 0);
            bucket.senderOrderRead.push(senderName);
          }
          bucket.senderCountsRead.set(senderName, bucket.senderCountsRead.get(senderName) + 1);
        }
      }
    }

    debugLog("message stats", {
      unreadMessages,
      taggedMessages,
      uniqueMessageTags: messageTagCounts.size,
      selectedTagHits: Object.fromEntries(tagHitCounts)
    });
    debugLog("selected tag stats", Array.from(selectedTagStats.entries()).map(([key, stats]) => ({
      key,
      name: tagMap.get(key)?.tag || null,
      unread: stats.unread,
      read: stats.read,
      samples: stats.samples
    })));
    if (messageTagCounts.size) {
      const topTags = Array.from(messageTagCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([key, count]) => ({ key, count }));
      debugLog("top message tags", topTags);
    }

    const senderLimit = Math.min(60, Math.max(12, (settings.maxLines || 2) * 12));
    const cards = Array.from(acc.values()).map(card => {
      const unreadSenders = card.senderOrderUnread;
      const readSenders = settings.showReadSenders
        ? card.senderOrderRead.filter(name => !card.senderCountsUnread.has(name))
        : [];
      const combined = [...unreadSenders, ...readSenders];
      const shownSenders = combined.slice(0, senderLimit);
      const totalSenders = combined.length;
      return {
        tagKey: card.tagKey,
        tagName: card.tagName,
        tagColor: card.tagColor,
        unreadCount: card.unreadCount,
        senders: shownSenders.map(name => ({
          name,
          count: card.senderCountsUnread.has(name)
            ? card.senderCountsUnread.get(name)
            : card.senderCountsRead.get(name),
          isRead: !card.senderCountsUnread.has(name)
        })),
        totalSenders,
        overflowCount: Math.max(0, totalSenders - shownSenders.length)
      };
    });

    debugLog("cards built", {
      total: cards.length,
      visible: cards.length,
      summary: cards.map(card => ({
        tagKey: card.tagKey,
        unreadCount: card.unreadCount,
        senderCount: card.senders.length,
        overflowCount: card.overflowCount
      }))
    });
    if (!cards.length) {
      root.textContent = browser.i18n.getMessage("noCards");
      elements.preview.textContent = "";
      elements.preview.appendChild(root);
      elements.previewSource.textContent = await getPreviewFolderLabel(settings.previewBase, true);
      return;
    }

    for (const card of cards) {
      root.appendChild(createPreviewCardElement(card, settings));
    }

    elements.preview.textContent = "";
    elements.preview.appendChild(root);
    elements.previewSource.textContent = await getPreviewFolderLabel(settings.previewBase, true);
    window.requestAnimationFrame(() => {
      adjustPreviewSenderTokens(root, settings.maxLines || 2);
    });
    debugLog("renderPreview done", { token, visibleCards: cards.length });
  }

  async function renderUI(settings, tags) {
    currentSettings = settings;
    currentTags = tags;
    elements.scanDepth.value = settings.scanDepth;
    elements.maxLines.value = settings.maxLines;
    elements.senderStyle.value = settings.senderStyle || DEFAULT_SETTINGS.senderStyle;
    elements.showCounts.checked = settings.showCounts;
    elements.showTagColorAccent.checked = settings.showTagColorAccent;
    elements.showReadSenders.checked = settings.showReadSenders;

    renderSelectedTags(settings, tags);
    renderTagPicker(tags);
    renderIconConfigList(settings, tags);
    renderVisibilityMode(settings);
    renderPreviewBaseOptions(settings);
    renderAllowedFolders(settings);

    await renderPreview(settings, tags);
    renderExamplePreview(settings, tags);
  }

  function attachListeners(settings, tags) {
    elements.tagPicker.addEventListener("change", async (event) => {
      const value = event.target.value;
      if (value && !settings.selectedTagKeys.includes(value)) {
        settings.selectedTagKeys.push(value);
        await saveSettings(settings);
        await renderUI(settings, tags);
      }
      event.target.value = "";
    });

    const formElements = [
      elements.scanDepth,
      elements.maxLines,
      elements.senderStyle,
      elements.showCounts,
      elements.showTagColorAccent,
      elements.showReadSenders,
      elements.previewBase
    ];

    for (const el of formElements) {
      el.addEventListener("change", async () => {
        updateSettingsFromForm(settings);
        await saveSettings(settings);
        await renderPreview(settings, tags);
        renderExamplePreview(settings, tags);
      });
    }

    for (const radio of elements.visibilityRadios) {
      radio.addEventListener("change", async () => {
        updateSettingsFromForm(settings);
        renderPreviewBaseOptions(settings);
        await saveSettings(settings);
        renderVisibilityMode(settings);
        renderAllowedFolders(settings);
        await renderPreview(settings, tags);
        renderExamplePreview(settings, tags);
      });
    }
  }

  async function init() {
    localize();
    const settings = await loadSettings();
    const tags = await browser.messages.tags.list();
    await loadFolders();
    await renderUI(settings, tags);
    attachListeners(settings, tags);
  }

  init().catch(console.error);
