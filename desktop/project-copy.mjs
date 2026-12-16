// All editable nested records are detached; immutable media timecode indexes
// can be shared instead of serializing them on every note/button operation.
export function copyForEdit(p) {
  const source = (s) => (s ? { ...s, range: s.range?.slice() } : s);
  return {
    ...p,
    range: p.range.slice(),
    source: source(p.source),
    sources: p.sources.map(source),
    assets: p.assets.map((a) => ({ ...a })),
    boards: p.boards.map((b) => ({
      ...b,
      layout: { ...b.layout },
      export: { ...b.export },
      items: b.items.map((i) => ({ ...i })),
    })),
  };
}
