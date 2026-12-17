const path = require("node:path");
const os = require("node:os");

const frameFields =
  "frame=key_frame,best_effort_timestamp,best_effort_timestamp_time,pkt_pos";
const priority = os.constants.priority.PRIORITY_BELOW_NORMAL;

function fields(line) {
  return Object.fromEntries(
    line
      .split("|")
      .filter((word) => word.includes("="))
      .map((word) => word.split("=", 2)),
  );
}

function matchesDecoded(frame, decoded) {
  return (
    decoded?.best_effort_timestamp === frame.pts &&
    Number(decoded.best_effort_timestamp_time) === frame.time &&
    decoded.pkt_pos === frame.pos &&
    (decoded.key_frame === "1") === frame.key
  );
}

async function sampleIndex(source, threads, signal, progress, run) {
  // Ordinary progressive AVC/HEVC MP4 samples each represent one picture. Use their
  // composition timestamps for display order, and verify every seek anchor.
  if (
    !["h264", "hevc"].includes(source.codec) ||
    !(source.duration >= 60) ||
    !Number.isSafeInteger(source.size) ||
    (source.startTime ?? 0) < 0 ||
    !source.fps ||
    source.fps !== source.nominalFps ||
    ![".mp4", ".mov", ".m4v"].includes(path.extname(source.path).toLowerCase())
  )
    return null;

  const frames = [],
    decodedKeys = [];
  let stream,
    format,
    duration,
    previousDts,
    previousEnd = 0,
    invalid = false;
  const validation = new AbortController();
  const scanSignal = signal
    ? AbortSignal.any([signal, validation.signal])
    : validation.signal;
  const rejectSamples = () => {
    invalid = true;
    validation.abort();
  };
  const probe = [
    "-v",
    "error",
    `-threads:${source.stream}`,
    String(threads),
    "-select_streams",
    String(source.stream),
    "-of",
    "compact=p=1:nk=0",
  ];
  try {
    await run(
      "ffprobe",
      [
        ...probe,
        `-skip_frame:${source.stream}`,
        "nokey",
        "-show_packets",
        "-show_frames",
        "-show_streams",
        "-show_format",
        "-show_entries",
        [
          "packet=pts,pts_time,dts,duration,pos,size,flags",
          frameFields,
          "stream=index,codec_name,codec_tag_string,profile,field_order,start_pts,time_base,duration_ts,nb_frames",
          "format=format_name",
        ].join(":"),
        source.path,
      ],
      {
        signal: scanSignal,
        priority,
        onErrorLine: (line) => {
          if (line.trim()) rejectSamples();
        },
        onLine: (line) => {
          if (invalid) return;
          if (line.startsWith("frame|")) decodedKeys.push(fields(line));
          if (line.startsWith("stream|")) stream = fields(line);
          if (line.startsWith("format|")) format = fields(line);
          if (!line.startsWith("packet|")) return;
          const packet = fields(line);
          const pts = Number(packet.pts),
            dts = Number(packet.dts),
            time = Number(packet.pts_time),
            pos = Number(packet.pos),
            size = Number(packet.size),
            ticks = Number(packet.duration);
          duration ??= ticks;
          if (
            ![pts, dts, pos, size, ticks].every(Number.isSafeInteger) ||
            !Number.isFinite(time) ||
            pts < 0 ||
            ticks <= 0 ||
            ticks !== duration ||
            (previousDts !== undefined && dts - previousDts !== duration) ||
            pos < previousEnd ||
            size <= 0 ||
            pos + size > source.size ||
            !["K__", "___"].includes(packet.flags)
          ) {
            rejectSamples();
            return;
          }
          previousDts = dts;
          previousEnd = pos + size;
          frames.push({
            index: 0,
            pts: packet.pts,
            pos: packet.pos,
            ...(source.codec === "h264" ? { packetSize: size } : {}),
            // Packet DTS has different semantics from decoder pkt_dts.
            dts: null,
            time,
            key: packet.flags === "K__",
          });
          if (frames.length % 1000 === 0) progress?.(frames.length, "samples");
        },
      },
    );

    if (
      invalid ||
      frames.length < 24 ||
      !format?.format_name?.split(",").includes("mov") ||
      !stream ||
      Number(stream.index) !== source.stream ||
      stream.codec_name !== source.codec ||
      (source.codec === "h264"
        ? stream.codec_tag_string !== "avc1" ||
          !["High", "Main", "Constrained Baseline", "Baseline"].includes(stream.profile)
        : !["hvc1", "hev1"].includes(stream.codec_tag_string) ||
          !["Main", "Main 10"].includes(stream.profile)) ||
      stream.field_order !== "progressive" ||
      !Number.isSafeInteger(Number(stream.start_pts)) ||
      stream.time_base !== source.timeBase ||
      Number(stream.nb_frames) !== frames.length ||
      Number(stream.duration_ts) !== frames.length * duration
    )
      return null;

    frames.sort((a, b) => Number(a.pts) - Number(b.pts));
    if (Math.abs(frames[0].time - (source.startTime ?? 0)) > 0.000002)
      return null;
    for (const [index, frame] of frames.entries()) {
      // Gaps, duplicate timestamps and edits need a full decode scan.
      if (Number(frame.pts) !== Number(stream.start_pts) + index * duration) return null;
      frame.index = index;
    }
    const keys = frames.filter((frame) => frame.key);
    if (
      !frames[0].key ||
      keys.length !== decodedKeys.length ||
      !keys.every((frame, i) => matchesDecoded(frame, decodedKeys[i]))
    )
      return null;

    // Decode both ends and bound the tail read for unusually long GOPs.
    // The last pictures flushed from the prefix can fall out of order.
    const lastKey = keys.at(-1);
    const tail = frames.slice(lastKey.index);
    if (tail.length > 512) return null;
    const edges = [];
    progress?.(frames.length, "edges");
    await run(
      "ffprobe",
      [
        ...probe,
        "-read_intervals",
        `%+#32,${lastKey.time.toFixed(6)}%+#${tail.length + 32}`,
        "-show_frames",
        "-show_entries",
        frameFields,
        source.path,
      ],
      {
        signal,
        priority,
        onErrorLine: (line) => {
          invalid ||= Boolean(line.trim());
        },
        onLine: (line) => {
          if (line.startsWith("frame|")) edges.push(fields(line));
        },
      },
    );
    if (
      invalid ||
      edges.length < 12 + tail.length ||
      !frames
        .slice(0, 12)
        .every((frame, i) => matchesDecoded(frame, edges[i])) ||
      !tail.every((frame, i) =>
        matchesDecoded(frame, edges[edges.length - tail.length + i]),
      )
    )
      return null;
    return frames;
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

module.exports = { sampleIndex };
