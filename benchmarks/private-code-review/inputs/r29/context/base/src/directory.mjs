export function loadPage(service, cursor) {
  const options = { limit: 40 };
  if (cursor !== undefined) options.after = cursor;
  return service.list(options);
}
