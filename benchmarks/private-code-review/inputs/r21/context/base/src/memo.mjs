export function memo(now, read) {
  let cached;
  let expires = -Infinity;
  return () => {
    const at = now();
    if (at >= expires) {
      cached = read();
      expires = at + 30;
    }
    return cached;
  };
}
