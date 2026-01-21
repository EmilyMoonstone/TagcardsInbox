export function buildTagsDetail(tagKeys) {
  if (!Array.isArray(tagKeys) || !tagKeys.length) return null;
  const tags = {};
  for (const key of tagKeys) {
    tags[key] = true;
  }
  return { mode: "any", tags };
}
