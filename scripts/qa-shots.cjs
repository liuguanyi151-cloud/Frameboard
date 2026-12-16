const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { _electron: electron } = require("playwright");

async function verify() {
  const root = path.resolve(__dirname, "..");
  const out = await fs.mkdtemp(path.join(root, "test-output", "shot-ui-"));
  const executablePath = process.argv[2]
    ? path.resolve(process.argv[2])
    : undefined;
  const fixture = path.resolve(
    process.argv[3] || "test-output/shot-prototype/insert.webm",
  );
  const long = path.resolve("fixtures/中文 素材/十分钟长GOP.webm");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath,
    args: [
      ...(executablePath ? [] : [root]),
      `--user-data-dir=${path.join(out, "profile")}`,
    ],
    env,
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20_000);
    const load = async (file) => {
      await app.evaluate(({ dialog }, video) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [video],
        });
      }, file);
      await page.getByRole("button", { name: "导入视频", exact: true }).click();
    };
    const settings = page.locator(".extraction");
    const markers = page.locator(".shot-cut-marker");
    await page.getByRole("button", { name: "视频与抽帧", exact: true }).click();
    await load(fixture);
    await page.getByText("精确帧已就绪", { exact: false }).first().waitFor();
    await settings.locator("summary").click();
    await settings.getByLabel("抽帧方式").selectOption("shot");
    await settings.getByLabel("镜头检测模式").selectOption("precise");
    await settings.getByRole("button", { name: "仅检测", exact: true }).click();
    await settings.getByText("3 段待抽帧", { exact: true }).waitFor();
    assert.equal(await markers.count(), 2);
    assert.equal(await page.locator(".candidate-card").count(), 0);
    await markers.first().click();
    await page.waitForFunction(
      () =>
        document
          .querySelector(".clock-readout small")
          ?.textContent.includes("00024") &&
        !document.querySelector(".player .processing"),
    );
    await settings.getByRole("button", { name: "删除所选切点" }).click();
    assert.equal(await markers.count(), 1);
    await settings.getByRole("button", { name: "添加当前帧切点" }).click();
    assert.equal(await markers.count(), 2);
    await page.screenshot({ path: path.join(out, "review.png") });
    await settings.getByRole("button", { name: "按切点抽帧" }).click();
    await page.getByText("已提取 3 张镜头代表帧", { exact: true }).waitFor();
    const indices = await page
      .locator(".candidate-card .card-meta b")
      .allTextContents();
    assert.deepEqual(
      indices.map((text) => Number(text.match(/\d+/)[0])),
      [11, 26, 39],
    );
    await settings.getByLabel("镜头检测模式").selectOption("quick");
    assert.equal(await markers.count(), 0);
    await settings.getByRole("button", { name: "检测并抽帧" }).click();
    await page.getByText("已提取 2 张镜头代表帧", { exact: true }).waitFor();

    await load(long);
    await page
      .getByText("十分钟长GOP.webm", { exact: false })
      .first()
      .dblclick();
    await page
      .getByText("精确帧已就绪", { exact: false })
      .first()
      .waitFor({ timeout: 45_000 });
    await settings.locator("summary").click();
    await settings.getByLabel("镜头检测模式").selectOption("precise");
    await settings.getByRole("button", { name: "仅检测", exact: true }).click();
    await page
      .getByText("正在精准检测镜头…", { exact: false })
      .first()
      .waitFor();
    const mediaTime = await page
      .locator(".player video")
      .evaluate((video) => video.currentTime);
    await page.getByRole("button", { name: "播放", exact: true }).click();
    await page.waitForFunction(
      (time) =>
        document.querySelector(".player video")?.currentTime > time + 0.15,
      mediaTime,
    );
    const ruler = page.getByRole("slider", { name: "视频时间轴" });
    const box = await ruler.boundingBox();
    await page.mouse.move(box.x + 30, box.y + 13);
    await page.mouse.down();
    await page.mouse.move(box.x + 90, box.y + 13, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[aria-label="视频时间轴"]')
          ?.getAttribute("aria-valuenow") > 0,
    );
    await page.getByRole("button", { name: "取消任务", exact: true }).click();
    await settings
      .getByRole("button", { name: "仅检测", exact: true })
      .waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".extraction button")].some(
        (button) => button.textContent === "仅检测" && !button.disabled,
      ),
    );
    assert.equal(await markers.count(), 0);
    console.log(
      JSON.stringify({
        representativeFrames: indices,
        review: true,
        quickExtract: true,
        longScrubAndCancel: true,
        screenshot: path.join(out, "review.png"),
      }),
    );
  } finally {
    await app
      .evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().forEach((window) => window.destroy()),
      )
      .catch(() => {});
    await app.close();
  }
}

verify().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
