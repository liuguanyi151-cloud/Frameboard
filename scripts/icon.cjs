const sharp = require("sharp"),
  fs = require("node:fs/promises");
(async () => {
  const svg = await fs.readFile("resources/brand.svg");
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = await Promise.all(
    sizes.map((s) => sharp(svg).resize(s, s).png().toBuffer()),
  );
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  images.forEach((image, i) => {
    const p = 6 + i * 16;
    header[p] = header[p + 1] = sizes[i] % 256;
    header.writeUInt16LE(1, p + 4);
    header.writeUInt16LE(32, p + 6);
    header.writeUInt32LE(image.length, p + 8);
    header.writeUInt32LE(offset, p + 12);
    offset += image.length;
  });
  await fs.writeFile("resources/icon.ico", Buffer.concat([header, ...images]));
  await fs.writeFile("resources/icon.png", images.at(-1));
  const md = await fs.readFile("docs/使用说明.md", "utf8");
  const escaped = md
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  await fs.writeFile(
    "docs/使用说明.html",
    `<!doctype html><meta charset="utf-8"><title>镜序 Frameboard 使用说明</title><style>body{background:#171d1f;color:#dce5e4;font:16px/1.8 "Microsoft YaHei",sans-serif;max-width:960px;margin:40px auto;padding:24px}pre{white-space:pre-wrap;font:inherit}</style><h1>镜序 Frameboard · 本地使用说明</h1><pre>${escaped}</pre>`,
  );
})();
