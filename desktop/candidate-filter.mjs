export function filterCandidates(assets, used, mode, query, format) {
  const q = query.trim().toLowerCase();
  return assets.filter(
    (a) =>
      (mode === "all" ||
        (mode === "used" ? used.has(a.id) : !used.has(a.id))) &&
      (!q ||
        format(a.time, a.index, a.sourceId).toLowerCase().includes(q) ||
        String(a.index).includes(q) ||
        String(a.sourceName || " ")
          .toLowerCase()
          .includes(q)),
  );
}
