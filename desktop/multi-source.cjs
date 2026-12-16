// source/range are runtime aliases; only sources is written to v2 manifests.
function normalize(p) {
  if (p.version === 1) {
    p.sources = p.source
      ? [{ ...p.source, range: p.range || [0, p.source.duration], position: 0 }]
      : [];
    p.activeSourceId = p.source?.id || null;
    for (const b of p.boards || [])
      if (!b.layout.ratio)
        b.layout.ratio = p.source ? p.source.width / p.source.height : 16 / 9;
    p.version = 2;
    p.migrated = true;
  }
  p.sources ||= [];
  // Accept the in-memory single-source aliases used by legacy integrations.
  if (!p.sources.length && p.source) {
    p.sources = [p.source];
    p.activeSourceId = p.source.id;
  }
  p.source =
    p.sources.find((s) => s.id === p.activeSourceId) || p.sources[0] || null;
  p.activeSourceId = p.source?.id || null;
  for (const s of p.sources) {
    s.range ||= [0, s.duration];
    s.position ??= 0;
  }
  p.range = p.source?.range || [0, 0];
  return p;
}
function sourceFor(p, a) {
  return (
    p.sources?.find((s) => s.id === a.sourceId) ||
    (!p.sources?.length ? p.source : null)
  );
}
function mergeSource(p, source) {
  const i = p.sources.findIndex((s) => s.id === source.id);
  if (i < 0) return;
  p.sources[i] = { ...p.sources[i], ...source };
  normalize(p);
}
function orderedAssets(p, list) {
  const rank = new Map(
    (p.sources || [p.source]).filter(Boolean).map((s, i) => [s.id, i]),
  );
  return [...list].sort(
    (a, b) =>
      (rank.get(a.sourceId) ?? 0) - (rank.get(b.sourceId) ?? 0) ||
      a.index - b.index,
  );
}
module.exports = { normalize, sourceFor, mergeSource, orderedAssets };
