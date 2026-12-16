// Publish a tested Windows build from the matching, already committed source tree.
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { version } = require("../package.json");

const repository = "liuguanyi151-cloud/Frameboard";
const tag = `v${version}`;
const directory = path.join(__dirname, "..", "release", version);
const installer = `Frameboard-${version}-x64-setup.exe`;
const sums = `SHA256SUMS-${version}.txt`;
const notes = path.join(directory, "release-notes.md");
process.chdir(path.join(__dirname, ".."));

function run(program, ...args) {
  return execFileSync(program, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    windowsHide: true,
  }).trim();
}
const git = (...args) => run("git", ...args);
const release = (...args) => run("gh", "release", ...args, "--repo", repository);
const api = (endpoint) =>
  JSON.parse(run("gh", "api", `repos/${repository}/${endpoint}`));

async function hash(file) {
  const digest = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

async function publish() {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("需要正式版本号");
  if (git("branch", "--show-current") !== "main" || git("status", "--porcelain"))
    throw Error("请检查待发布文件，在 main 上提交本版源码后再发布。");
  if (git("remote", "get-url", "origin") !== `https://github.com/${repository}.git`)
    throw Error("GitHub 仓库地址与镜序发布目标不符");
  const commit = git("rev-parse", "HEAD");
  const files = [path.join(directory, installer), path.join(directory, sums)];
  if (version === "1.0.41") files.push(path.resolve("resources/ffmpeg.zip"));
  const digests = new Map();
  for (const file of files) digests.set(path.basename(file), await hash(file));
  const expected = `${digests.get(installer)}  ${installer}`;
  const lines = fs.readFileSync(files[1], "utf8").split(/\r?\n/);
  if (!lines.some((line) => line.trim().toLowerCase() === expected.toLowerCase()))
    throw Error("安装包与本地校验文件不一致");
  if (!fs.readFileSync(notes, "utf8").trim()) throw Error("请填写本版发布说明");

  git("-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
    "push", "origin", "main");
  if (api("commits/main").sha !== commit) throw Error("远端 main 与本地提交不一致");
  const existing = JSON.parse(release("list", "--limit", "100", "--json", "tagName,isDraft"))
    .find((entry) => entry.tagName === tag);
  if (!existing) {
    release("create", tag, "--draft", "--target", commit, "--notes-file", notes,
      "--title", `镜序 Frameboard ${version} · Windows x64`);
  }
  const info = JSON.parse(release("view", tag, "--json", "databaseId,isDraft"));
  const endpoint = `releases/${info.databaseId}`;
  const getAssets = () => api(endpoint).assets;
  const assets = getAssets();
  for (const file of files) {
    const name = path.basename(file);
    const existingAsset = assets.find((asset) => asset.name === name);
    if (!existingAsset && info.isDraft) release("upload", tag, file);
  }
  const uploaded = getAssets();
  if (uploaded.length !== files.length || uploaded.some((asset) =>
    asset.state !== "uploaded" || asset.digest !== "sha256:" + digests.get(asset.name)))
    throw Error("请检查 GitHub 发布附件与校验值，已停止发布。");
  if (info.isDraft) {
    release("edit", tag, "--target", commit, "--notes-file", notes);
    // Pin the tag before publishing so a later branch update cannot change the source.
    const tags = git("-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
      "ls-remote", "origin", `refs/tags/${tag}`);
    if (!tags) run("gh", "api", "--method", "POST", `repos/${repository}/git/refs`,
      "-f", `ref=refs/tags/${tag}`, "-f", `sha=${commit}`);
  }
  if (api(`commits/${tag}`).sha !== commit) throw Error("版本标签指向其他提交");
  if (info.isDraft) release("edit", tag, "--draft=false");
  const published = api(`releases/tags/${tag}`);
  if (published.draft || !published.published_at) throw Error("版本尚未正式发布");
  console.log(published.html_url);
}

publish().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
