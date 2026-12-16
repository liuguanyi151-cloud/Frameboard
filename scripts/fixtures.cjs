const media = require("../desktop/media.cjs"),
  fs = require("node:fs/promises"),
  path = require("node:path");
(async () => {
  await media.init(path.join(__dirname, "../resources/media"));
  const dir = path.join(__dirname, "../fixtures/中文 素材");
  await fs.mkdir(dir, { recursive: true });
  const font = "C\\:/Windows/Fonts/arial.ttf";
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=640x360:rate=30:duration=22",
    "-vf",
    `drawtext=fontfile='${font}':text='FRAME %{n}':x=30:y=30:fontsize=35:fontcolor=white:box=1:boxcolor=black`,
    "-c:v",
    "mpeg4",
    "-q:v",
    "3",
    "-y",
    path.join(dir, "帧编号 reference.mp4"),
  ]);
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=480x270:rate=30:duration=4",
    "-vf",
    "select='if(lt(t,2),not(mod(n,2)),not(mod(n,5)))'",
    "-fps_mode",
    "vfr",
    "-c:v",
    "libvpx-vp9",
    "-threads",
    "2",
    "-y",
    path.join(dir, "可变帧率.webm"),
  ]);
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-display_rotation",
    "90",
    "-i",
    path.join(dir, "帧编号 reference.mp4"),
    "-t",
    "2",
    "-c",
    "copy",
    "-y",
    path.join(dir, "旋转竖屏.mov"),
  ]);
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-i",
    path.join(dir, "帧编号 reference.mp4"),
    "-t",
    "2",
    "-c",
    "copy",
    "-y",
    path.join(dir, "封装.mkv"),
  ]);
  await media.run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=3840x2160:rate=24:duration=3",
    "-c:v",
    "mpeg4",
    "-q:v",
    "5",
    "-threads",
    "2",
    "-y",
    path.join(dir, "4K 合成.mp4"),
  ]);
  console.log("Fixtures created:", dir);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
