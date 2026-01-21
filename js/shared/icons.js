import { ICON_PATH } from "./constants.js";

export function getBuiltinIconUrl(name) {
  return browser.runtime.getURL(`${ICON_PATH}${name}`);
}

export function getDefaultIconName(tagName) {
  if (typeof tagName !== "string") return "mail.svg";
  const name = tagName.toLowerCase();
  const rules = [
    { icon: "bell.svg", terms: ["notification", "benachrichtigung", "alarm", "alert", "warn", "warning", "hinweis"] },
    { icon: "news.svg", terms: ["newsletter", "news", "neuigkeit", "neuigkeiten", "nachricht", "presse"] },
    { icon: "mail-star.svg", terms: ["important", "wichtig", "priority", "priorität", "star", "stern"] },
    { icon: "mail-check.svg", terms: ["done", "fertig", "ok", "okay", "erledigt", "approved", "freigabe"] },
    { icon: "mail-exclamation.svg", terms: ["urgent", "dringend", "asap", "sofort", "eilig"] },
    { icon: "mail-question.svg", terms: ["question", "frage", "q&a", "support"] },
    { icon: "mail-heart.svg", terms: ["love", "favorit", "liebe", "danke", "thank"] },
    { icon: "mail-search.svg", terms: ["search", "suche", "research", "recherche"] },
    { icon: "mail-pin.svg", terms: ["pin", "pinned", "fix", "fixiert", "anheften"] },
    { icon: "login.svg", terms: ["login", "sign", "signin", "anmeldung", "anmelden", "konto", "account", "security", "sicherheit", "password", "passwort", "einladung", "invite", "invitation"] }
  ];
  for (const rule of rules) {
    if (rule.terms.some(term => name.includes(term))) {
      return rule.icon;
    }
  }
  return "mail.svg";
}

export function resolveIconUrl({ tagKey, tagName, settings }) {
  const overrides = settings?.tagIconOverrides || {};
  const override = overrides[tagKey];
  if (override?.mode === "custom" && override.customSvg) {
    return override.customSvg;
  }
  if (override?.mode === "builtin" && override.icon) {
    return getBuiltinIconUrl(override.icon);
  }
  return getBuiltinIconUrl(getDefaultIconName(tagName || tagKey));
}

export function toCssUrl(url) {
  if (!url) return "none";
  const safeUrl = String(url).replace(/"/g, "%22");
  return `url("${safeUrl}")`;
}

export function svgTextToDataUrl(svgText) {
  const encoded = btoa(unescape(encodeURIComponent(svgText)));
  return `data:image/svg+xml;base64,${encoded}`;
}

export function formatIconLabel(name) {
  return name.replace(/\.svg$/i, "").replace(/-/g, " ");
}
