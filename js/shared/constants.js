export const DEFAULT_SETTINGS = {
  version: 1,
  selectedTagKeys: [],
  scanDepth: 200,
  visibilityMode: "allFolders",
  allowedFolderIds: [],
  senderStyle: "text",
  maxLines: 2,
  hideTaggedMessages: false,
  showCounts: true,
  showTagColorAccent: true,
  showReadSenders: false,
  previewBase: "unified",
  tagIconOverrides: {}
};

export const SETTINGS_LIMITS = {
  scanDepth: { min: 10, max: 2000 },
  maxLines: { min: 1, max: 6 }
};

export const ICON_PATH = "images/icons/";

export const BUILTIN_ICONS = [
  "mail.svg",
  "bell.svg",
  "news.svg",
  "login.svg",
  "mail-bitcoin.svg",
  "mail-bolt.svg",
  "mail-cancel.svg",
  "mail-check.svg",
  "mail-code.svg",
  "mail-cog.svg",
  "mail-dollar.svg",
  "mail-exclamation.svg",
  "mail-heart.svg",
  "mail-pin.svg",
  "mail-question.svg",
  "mail-search.svg",
  "mail-star.svg"
];
