const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { _electron: electron } = require("playwright");

const root = path.resolve(__dirname, "..");
const out = path.join(root, "test-output", "video-sidebar-" + Date.now());
const project = path.join(out, "拉片标记验证.frameboard");
const fixtures = ["可变帧率.webm", "帧编号 reference.mp4"].map((file) =>
  path.join(root, "fixtures", "中文 素材", file),
);
const exe = process.argv[2];

async function run() {
  await fs.mkdir(out, { recursive: true });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    ...(exe ? { executablePath: path.resolve(exe) } : {}),
    args: [...(exe ? [] : [root]), "--user-data-dir=" + path.join(out, "profile")],
    env,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  try {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await app.evaluate(({ BrowserWindow, dialog }, { fixtures, project }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setSize(1366, 768);
      dialog.showOpenDialog = async (_window, options) => ({
        canceled: false,
        filePaths: options?.properties?.includes("multiSelections") ? fixtures : [project],
      });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: project });
    }, { fixtures, project });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const sidebar = page.getByRole("complementary", { name: "视频工作区侧栏" });
    const rail = (name) => sidebar
      .getByRole("group", { name: "左侧面板", exact: true })
      .getByRole("button", { name, exact: true });
    const sourceCard = (index) => sidebar.locator("[data-source-id]").nth(index);
    const marker = sidebar.locator(".marker-jump");
    const add = button("标记当前帧");
    const verifySeams = async () => {
      const geometry = await page.locator(".video-workspace").evaluate((workspace) => {
        const columns = [...workspace.querySelectorAll(":scope > :is(.video-source-panel, .viewer-panel, .candidates)")];
        const boxes = columns.map((column) => column.getBoundingClientRect());
        const outer = workspace.getBoundingClientRect();
        return {
          gaps: [boxes[0].left - outer.left, boxes[1].left - boxes[0].right,
            boxes[2].left - boxes[1].right, outer.right - boxes[2].right],
          borders: columns.map((column) => getComputedStyle(column).borderLeftWidth),
          viewerWidth: boxes[1].width,
        };
      });
      assert.deepEqual(geometry.gaps, [0, 0, 0, 0]);
      assert.deepEqual(geometry.borders, ["0px", "0px", "0px"]);
      assert.ok(geometry.viewerWidth >= 400);
    };
    const confirmed = () => page.locator(".player .frame-tag").filter({ hasText: /源解码帧 \d+/ }).waitFor();
    const seek = async (value) => {
      const input = page.getByRole("textbox", { name: "定位时间码", exact: true });
      await input.fill(value);
      await input.press("Enter");
      await page.waitForFunction((target) =>
        document.querySelector(".clock-readout strong")?.textContent === target &&
        !document.querySelector(".player .processing"), value,
      );
      await confirmed();
    };

    await button("视频与抽帧").click();
    await button("导入视频").click();
    await sourceCard(1).waitFor();
    await page.locator(".preparation-status").filter({ hasText: "精确帧已就绪" }).waitFor();
    await confirmed();
    await seek("0:00:01:00");
    await page.locator(".preparation-status > span").first().click();
    await verifySeams();
    await page.screenshot({ path: path.join(out, "三栏展开-1366.png") });
    for (const [label, grow, shrink] of [
      ["调整素材栏宽度", "ArrowRight", "ArrowLeft"],
      ["调整候选栏宽度", "ArrowLeft", "ArrowRight"],
    ]) {
      const divider = page.getByRole("separator", { name: label });
      const width = Number(await divider.getAttribute("aria-valuenow"));
      const color = () => divider.evaluate((element) =>
        getComputedStyle(element, "::after").backgroundColor,
      );
      assert.equal(await color(), "rgba(0, 0, 0, 0)");
      await divider.hover();
      assert.notEqual(await color(), "rgba(0, 0, 0, 0)");
      await divider.press(grow);
      assert.equal(Number(await divider.getAttribute("aria-valuenow")), width + 10);
      await divider.press(shrink);
      assert.equal(Number(await divider.getAttribute("aria-valuenow")), width);
      await page.locator(".preparation-status > span").first().click();
    }
    const libraryWidth = (await sidebar.boundingBox()).width;
    await sidebar.screenshot({ path: path.join(out, "素材库.png") });
    await page.evaluate(() => {
      const player = document.querySelector("video");
      window.originalSidebarPlayer = player;
      window.sidebarReloads = 0;
      player.addEventListener("loadstart", () => window.sidebarReloads++);
    });

    await rail("AI 拉片助手").press("Enter");
    const draft = sidebar.getByRole("textbox", { name: "拉片问题" });
    await draft.fill("留在助手中的草稿");
    await sidebar.screenshot({ path: path.join(out, "AI拉片助手.png") });
    await rail("拉片标记").click();
    await add.click();
    await marker.first().waitFor();
    await add.click();
    assert.equal(await marker.count(), 1);
    await button("收起左侧面板").click();
    assert.equal((await sidebar.boundingBox()).width, 40);
    await button("收起候选帧").click();
    await verifySeams();
    await page.screenshot({ path: path.join(out, "两侧收起-1366.png") });
    await button("展开候选帧").click();
    await rail("AI 拉片助手").click();
    assert.equal((await sidebar.boundingBox()).width, libraryWidth);
    assert.equal(await draft.inputValue(), "留在助手中的草稿");
    assert.equal(await page.evaluate(() =>
      document.querySelector("video") === window.originalSidebarPlayer &&
      window.sidebarReloads === 0,
    ), true);

    await rail("素材库").click();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(1920, 1080),
    );
    await page.waitForFunction(() => innerWidth >= 1900);
    await verifySeams();
    await page.screenshot({ path: path.join(out, "三栏展开-1920.png") });
    const originalSource = await sourceCard(0).getAttribute("data-source-id");
    const secondSource = await sourceCard(1).getAttribute("data-source-id");
    await sourceCard(1).dblclick();
    await page.waitForFunction((id) =>
      document.querySelector(".source-library-item.active")?.dataset.sourceId === id &&
      !document.querySelector(".source-switch-mask"), secondSource,
    );
    await page.locator(".preparation-status").filter({ hasText: "精确帧已就绪" }).waitFor();
    await seek("0:00:02:00");
    await rail("拉片标记").click();
    await add.click();
    await marker.nth(1).waitFor();
    await marker.first().click();
    await page.waitForFunction(() =>
      document.querySelector(".clock-readout strong")?.textContent === "0:00:01:00" &&
      !document.querySelector(".player .processing"),
    );
    await rail("素材库").click();
    assert.equal(await sidebar.locator("[aria-current=true]").getAttribute("data-source-id"), originalSource);
    await rail("拉片标记").click();
    await sidebar.getByRole("button", { name: "移除 0:00:01:00 的标记" }).click();
    assert.equal(await marker.count(), 1);
    await page.keyboard.press("Control+z");
    await marker.nth(1).waitFor();
    await sidebar.screenshot({ path: path.join(out, "拉片标记.png") });
    await page.keyboard.press("Control+s");
    await page.getByText("已保存：" + project, { exact: true }).waitFor();
    const saved = JSON.parse(await fs.readFile(project, "utf8"));
    assert.equal(saved.markers.length, 2);
    assert.equal(saved.markers[0].sourceId, originalSource);
    assert.notEqual(saved.markers[0].sourceId, saved.markers[1].sourceId);
    assert.equal(saved.assets.length, 0);

    await page.keyboard.press("Control+o");
    await page.waitForFunction(() => document.body.textContent.includes("项目已载入"));
    await marker.nth(1).waitFor();
    assert.equal(await marker.first().locator("time").textContent(), "0:00:01:00");
    const { version } = await page.evaluate(() => window.frameboard.windowInfo());
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ out, version, markers: saved.markers, libraryWidth }));
  } catch (error) {
    await page.screenshot({ path: path.join(out, "验证失败.png") }).catch(() => {});
    console.error(out, error);
    throw error;
  } finally {
    if (!page.isClosed()) {
      await page.evaluate(() => window.frameboard.closeWindow()).catch(() => {});
      const save = page.getByRole("alertdialog", { name: "保存对当前项目的修改？" }).getByRole("button", {
        name: "保存",
        exact: true,
      });
      await save.click({ timeout: 3000 }).catch(() => {});
    }
    await app.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
