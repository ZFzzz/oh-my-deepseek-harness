export function visibleTags(tags) {
  const result = [];
  for (const tag of tags) {
    if (!result.includes(tag)) result.push(tag);
  }
  return result;
}
