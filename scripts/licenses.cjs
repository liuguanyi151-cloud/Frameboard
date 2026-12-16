const fs = require("node:fs/promises"),
  path = require("node:path"),
  { createHash } = require("node:crypto");
(async () => {
  await fs.mkdir("docs/licenses", { recursive: true });
  const lock = JSON.parse(await fs.readFile("package-lock.json", "utf8")),
    list = [];
  for (const [name, info] of Object.entries(lock.packages)) {
    if (!name || info.dev) continue;
    try {
      const p = JSON.parse(
        await fs.readFile(path.join(name, "package.json"), "utf8"),
      );
      const files = (await fs.readdir(name)).filter((f) =>
        /^(license|copying|notice)/i.test(f),
      );
      for (const f of files) {
        const stat = await fs.stat(path.join(name, f));
        if (stat.isFile())
          await fs.copyFile(
            path.join(name, f),
            path.join("docs/licenses", p.name.replace(/[/@]/g, "_") + "-" + f),
          );
      }
      list.push(`| ${p.name} | ${p.version} | ${p.license || "见随附许可"} |`);
    } catch {}
  }
  await fs.copyFile(
    "node_modules/electron/dist/LICENSE",
    "docs/licenses/Electron-LICENSE",
  );
  await fs.copyFile(
    "node_modules/electron/dist/LICENSES.chromium.html",
    "docs/licenses/LICENSES.chromium.html",
  );
  await fs.copyFile(
    "resources/media/ffmpeg-n8.1-latest-win64-lgpl-shared-8.1/LICENSE.txt",
    "docs/licenses/FFmpeg-LGPLv3.txt",
  );
  const media = require("../desktop/media.cjs");
  await media.init("resources/media");
  await fs.writeFile(
    "docs/FFmpeg-build.txt",
    await media.run("ffmpeg", ["-version"]),
  );
  await fs.writeFile(
    "docs/DEPENDENCIES.md",
    "# 运行时依赖\n\n| 名称 | 版本 | 许可 |\n|---|---|---|\n" +
      list.join("\n") +
      "\n\nElectron 44.3.0：MIT；Chromium 等许可见 licenses/LICENSES.chromium.html。\nFFmpeg 8.1 分支构建：LGPLv3，详见 THIRD-PARTY.md。\n",
  );
  const binaries = [
    "resources/ffmpeg.zip",
    "resources/sources/FFmpeg-5a03dfa0f6.tar.gz",
    "resources/sources/BtbN-build-recipes.tar.gz",
  ];
  await fs.writeFile(
    "docs/MEDIA-SHA256.txt",
    (
      await Promise.all(
        binaries.map(
          async (f) =>
            createHash("sha256")
              .update(await fs.readFile(f))
              .digest("hex") +
            "  " +
            path.basename(f),
        ),
      )
    ).join("\n") + "\n",
  );
  console.log("License notices collected");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
