function windowTitle(project, dirty, opened) {
  return opened
    ? `${dirty ? "● " : ""}${project.title || "未命名项目"} — 镜序 Frameboard`
    : "镜序 Frameboard";
}
module.exports = { windowTitle };
