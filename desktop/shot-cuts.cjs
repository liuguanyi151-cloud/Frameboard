const { closest } = require("./core.cjs");

function regions(scores, matches) {
  const ranges = [];
  for (let start = 0; start < scores.length;) {
    if (!matches(scores[start], start)) {
      start++;
      continue;
    }
    let end = start + 1;
    while (end < scores.length && matches(scores[end], end)) end++;
    ranges.push([start, end]);
    start = end;
  }
  return ranges;
}

function strongest(scores, start, end) {
  let at = start;
  for (let i = start + 1; i < end; i++) {
    if (scores[i].single > scores[at].single) at = i;
  }
  return at;
}

function classifyShots(scores, offset, lo, hi) {
  const cuts = [],
    flashes = [];
  const inRange = (index) => index > lo && index <= hi;
  const isFlash = (i) => scores[i]?.flash || scores[i + 1]?.flash;
  const isAbrupt = (i) =>
    scores[i].jump >=
    Math.max(
      0.076,
      1.7 * (scores[i - 1]?.jump || 0),
      1.7 * (scores[i + 1]?.jump || 0),
    );
  const gradualRanges = [];
  for (const [start, end] of regions(scores, (score) => score.many >= 0.5)) {
    if (end - start < 3) continue;
    const best = strongest(scores, start, end);
    if (
      scores[best].single < 0.35 ||
      scores
        .slice(start, end)
        .some((_, j) => !isFlash(start + j) && isAbrupt(start + j))
    )
      continue;
    const index = offset + best + 1;
    gradualRanges.push([start, end]);
    if (inRange(index))
      cuts.push({
        index,
        kind: "gradual",
        start: Math.max(lo, offset + start),
        end: Math.min(hi + 1, offset + end + 1),
      });
  }
  let gradual = 0;
  const isCut = (score, i) => {
    while (gradual < gradualRanges.length && gradualRanges[gradual][1] <= i)
      gradual++;
    return (
      score.single >= 0.5 &&
      !isFlash(i) &&
      !(gradual < gradualRanges.length && gradualRanges[gradual][0] <= i)
    );
  };
  for (const [start, end] of regions(scores, isCut)) {
    const best = strongest(scores, start, end);
    // The model scores the outgoing frame. The cut belongs on the next frame.
    const index = offset + best + 1;
    if (inRange(index)) cuts.push({ index, kind: "hard" });
  }
  for (let i = 0; i < scores.length; i++) {
    if (scores[i].flash && offset + i >= lo && offset + i <= hi)
      flashes.push(offset + i);
  }
  return { cuts: cuts.sort((a, b) => a.index - b.index), flashes };
}

function shotTargets(frames, lo, hi, cuts, flashes = []) {
  const indices = [];
  const flash = new Set(flashes);
  let previous = { index: lo };
  for (const next of [...cuts, { index: hi + 1 }]) {
    const first = Math.max(previous.index, previous.end ?? previous.index);
    const last = Math.min(next.index, next.start ?? next.index) - 1;
    const start = first <= last ? first : previous.index;
    const end = first <= last ? last : next.index - 1;
    const middle = (frames[start].time + frames[end].time) / 2;
    const center = closest(frames, middle, start, end);
    let index = center;
    if (flash.has(center)) {
      let left = center - 1,
        right = center + 1;
      while (left >= start && flash.has(left)) left--;
      while (right <= end && flash.has(right)) right++;
      if (
        left >= start &&
        (right > end ||
          middle - frames[left].time <= frames[right].time - middle)
      )
        index = left;
      else if (right <= end) index = right;
    }
    indices.push(index);
    previous = next;
  }
  return indices;
}

module.exports = { classifyShots, shotTargets };
