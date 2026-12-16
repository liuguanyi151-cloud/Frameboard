async function mapLimit(items, limit, fn) {
  const result = new Array(items.length);
  let next = 0,
    failed = false,
    failure;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length && !failed) {
        const i = next++;
        try {
          result[i] = await fn(items[i], i);
        } catch (e) {
          failed = true;
          failure = e;
        }
      }
    }),
  );
  if (failed) throw failure;
  return result;
}
module.exports = { mapLimit };
