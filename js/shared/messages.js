export function normalizeSender(author) {
  if (!author) return "";
  const match = author.match(/^(.*?)(?:\s*<[^>]+>)?$/);
  const display = match ? match[1].trim() : author.trim();
  return display || author.trim();
}

export function resolveMessageTags(message) {
  if (Array.isArray(message.tags)) {
    return message.tags;
  }
  if (typeof message.tags === "string") {
    return message.tags.split(/\s+/).filter(Boolean);
  }
  if (message.tags && typeof message.tags === "object") {
    const keys = message.tags.keys || message.tags.tagKeys;
    if (Array.isArray(keys)) return keys;
  }
  const keywords = message.headers?.keywords;
  if (!keywords) return [];
  if (Array.isArray(keywords)) {
    return keywords.flatMap(value => String(value).split(/\s+/)).filter(Boolean);
  }
  return String(keywords).split(/\s+/).filter(Boolean);
}
