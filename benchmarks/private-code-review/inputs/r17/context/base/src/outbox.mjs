export function outbox(send) {
  const pending = [];
  return {
    add(entry) { pending.push(entry); },
    async flush() {
      const batch = pending.slice();
      await send(batch);
      pending.splice(0, batch.length);
    },
  };
}
