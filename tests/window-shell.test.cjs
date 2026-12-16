const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { windowTitle } = require("../desktop/window-state.cjs");
test("window identity distinguishes unopened, modified, saved and long Chinese titles", () => {
  assert.equal(
    windowTitle({ title: "未命名项目" }, false, false),
    "镜序 Frameboard",
  );
  const title = "中文项目".repeat(50);
  assert.equal(
    windowTitle({ title }, true, true),
    `● ${title} — 镜序 Frameboard`,
  );
  assert.equal(
    windowTitle({ title }, false, true),
    `${title} — 镜序 Frameboard`,
  );
});
test("one keyboard command; text undo remains native while project commands remain available", async () => {
  const { keyboardCommand: k } = await import("../desktop/commands.mjs");
  assert.equal(k("s", true, false, false), "save");
  assert.equal(k("S", true, true, true), "saveAs");
  assert.equal(k("o", true, false, true), "open");
  assert.equal(k("z", true, false, false), "undo");
  assert.equal(k("z", true, true, false), "redo");
  assert.equal(k("y", true, false, false), "redo");
  assert.equal(k("z", true, false, true), null);
  assert.equal(k("z", true, true, true), null);
  assert.equal(k("s", false, false, false), null);
});
test("ICO contains all seven Windows sizes and valid embedded image offsets", () => {
  const b = require("node:fs").readFileSync("resources/icon.ico");
  assert.equal(b.readUInt16LE(4), 7);
  [16, 24, 32, 48, 64, 128, 256].forEach((s, i) => {
    const p = 6 + 16 * i;
    assert.equal(b[p] || 256, s);
    const size = b.readUInt32LE(p + 8),
      offset = b.readUInt32LE(p + 12);
    assert.ok(offset + size <= b.length);
    assert.equal(b.subarray(offset + 1, offset + 4).toString(), "PNG");
  });
});
