const fs = require("node:fs/promises"),
  { createReadStream } = require("node:fs"),
  { Readable } = require("node:stream"),
  path = require("node:path");
async function fileResponse(file, request) {
  const stat = await fs.stat(file),
    { size } = stat;
  const types = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".png": "image/png",
    ".jpg": "image/jpeg",
  };
  const headers = {
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
    "Content-Type":
      types[path.extname(file).toLowerCase()] || "application/octet-stream",
    "Cache-Control": "no-cache",
  };
  if ([".png", ".jpg"].includes(path.extname(file).toLowerCase())) {
    headers.ETag = `"${size.toString(16)}-${stat.mtimeMs.toString(16)}-${stat.ctimeMs.toString(16)}"`;
    headers["Last-Modified"] = stat.mtime.toUTCString();
    if (
      !request.headers.get("range") &&
      ["GET", "HEAD"].includes(request.method) &&
      request.headers.get("if-none-match") === headers.ETag
    )
      return new Response(null, { status: 304, headers });
  }
  let start = 0,
    end = size - 1,
    status = 200;
  const range = request.headers.get("range");
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (!m[1] && !m[2]))
      return new Response(null, {
        status: 416,
        headers: { ...headers, "Content-Range": `bytes */${size}` },
      });
    if (m[1]) {
      start = Number(m[1]);
      end = m[2] ? Math.min(end, Number(m[2])) : end;
    } else start = Math.max(0, size - Number(m[2]));
    if (start > end || start >= size)
      return new Response(null, {
        status: 416,
        headers: { ...headers, "Content-Range": `bytes */${size}` },
      });
    status = 206;
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["Content-Length"] = String(Math.max(0, end - start + 1));
  return new Response(
    request.method === "HEAD" || size === 0
      ? null
      : Readable.toWeb(
          createReadStream(file, {
            start,
            end,
            signal: request.signal,
            highWaterMark: 256 * 1024,
          }),
          {
            strategy: {
              highWaterMark: 256 * 1024,
              size: (chunk) => chunk.byteLength,
            },
          },
        ),
    { status, headers },
  );
}
module.exports = { fileResponse };
