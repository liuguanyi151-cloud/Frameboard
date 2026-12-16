const media = require("../desktop/media.cjs"),
  path = require("node:path"),
  fs = require("node:fs/promises");
(async () => {
  await media.init(path.resolve("resources/media"));
  await fs.mkdir("fixtures/中文 素材", { recursive: true });
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=640x360:rate=15:duration=600",
    "-vf",
    "drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='FRAME %{n}':x=20:y=20:fontsize=26:fontcolor=white:box=1:boxcolor=black",
    "-c:v",
    "libvpx",
    "-deadline",
    "realtime",
    "-cpu-used",
    "8",
    "-g",
    "150",
    "-b:v",
    "700k",
    "-threads",
    "2",
    "-y",
    path.resolve("fixtures/中文 素材/十分钟长GOP.webm"),
  ]);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
