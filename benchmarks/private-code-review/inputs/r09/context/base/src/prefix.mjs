export function exportPrefix(bytes, limit) {
  const end = Math.min(bytes.length, Math.max(0, limit));
  return Uint8Array.from(bytes.subarray(0, end));
}
