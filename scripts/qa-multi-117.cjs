const { _electron: electron } = require("playwright"),
  path = require("node:path"),
  fs = require("node:fs/promises"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  label = process.argv[2] || "development",
  out = path.join(root, "test-output/v117", label),
  exe = process.argv[3];
(async () => {
  await fs.mkdir(out, { recursive: true });
  await fs.mkdir(path.join(root, "docs/screenshots-1.0.17"), {
    recursive: true,
  });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    ...(exe ? { executablePath: path.resolve(exe) } : {}),
    args: [
      ...(exe ? [] : [root]),
      "--user-data-dir=" + path.join(out, "profile"),
    ],
    env,
    timeout: 60000,
  });
  const page = await app.firstWindow(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.waitForSelector(".project-home");
    assert.equal((await page.evaluate(()=>window.frameboard.windowInfo())).version,"1.0.17");
    await app.evaluate(
      ({ dialog, BrowserWindow }, files) => {
        BrowserWindow.getAllWindows()[0].setSize(1920, 1080);
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: files,
        });
      },
      [... ["帧编号 reference.mp4", "可变帧率.webm", "旋转竖屏.mov"].map(f=>path.join(root,"fixtures/中文 素材",f)),path.join(root,"test-output/v117/25fps.mp4")],
    );
    await page.getByRole("button", { name: "导入视频", exact: true }).click();
    await page.waitForSelector("[data-source-id]", { state: "attached" });
    if (
      await page
        .getByRole("button", { name: "展开素材信息", exact: true })
        .isVisible()
    )
      await page
        .getByRole("button", { name: "展开素材信息", exact: true })
        .click();
    assert.equal(await page.locator("[data-source-id]").count(), 4);
    const ids = await page
      .locator("[data-source-id]")
      .evaluateAll((xs) => xs.map((x) => x.dataset.sourceId));
    for (let i = 0; i < 4; i++) {
      if (i) {
        const from = page.locator("[data-source-id]").nth(i),
          to = page.locator(".player");
        await from.dragTo(to);
        await page.waitForFunction(
          (id) =>
            document
              .querySelector(".source-library-item.active")
              ?.getAttribute("data-source-id") === id,
          ids[i],
        );
      }
      await page.waitForFunction(
        () =>
          document
            .querySelector(".preparation-status")
            ?.textContent.includes("精确帧已就绪"),
        {},
        { timeout: 90000 },
      );
      await page.getByRole("button", { name: "下一帧", exact: true }).click();
      await page.waitForFunction(() =>
        document.querySelector(".player")?.textContent.includes("源解码帧 1"),
      );
      await page
        .getByRole("button", { name: "截取并加入故事版", exact: true })
        .click();
      await page.waitForSelector(".candidate-card");
      assert.equal(await page.locator(".candidate-card").count(), 1);
      console.log("captured source", i, ids[i]);
    }
    await page
      .getByRole("combobox", { name: "视频候选来源范围" })
      .selectOption("all");
    assert.equal(await page.locator(".candidate-card").count(), 4);
    await page.locator("[data-source-id]").first().dblclick();
    await page.waitForFunction(
      (id) =>
        document.querySelector(".source-library-item.active")?.dataset
          .sourceId === id,
      ids[0],
    );
    await page.waitForFunction(() =>
      document
        .querySelector(".preparation-status")
        ?.textContent.includes("精确帧已就绪"),
    );
    await page.waitForFunction(() =>
      document.querySelector(".player")?.textContent.includes("源解码帧 1"),
    );
    await page.getByRole("button", { name: "故事版编辑", exact: true }).click();
    await page.waitForSelector("[data-canvas-item]");
    assert.equal(await page.locator("[data-canvas-item]").count(), 4);
    const initialIds = await page
      .locator("[data-canvas-item]")
      .evaluateAll((xs) => xs.map((x) => x.dataset.canvasItem));
    await page.getByRole("button", { name: "清空当前故事版所有图片" }).click();
    await page.keyboard.press("Control+z");
    await page.waitForSelector("[data-canvas-item]");
    assert.deepEqual(
      await page
        .locator("[data-canvas-item]")
        .evaluateAll((xs) => xs.map((x) => x.dataset.canvasItem)),
      initialIds,
    );
    await page
      .locator(".card-image img")
      .evaluateAll((xs) =>
        Promise.all(xs.map((x) => x.decode().catch(() => {}))),
      );
    for (const [w, h] of [
      [1920, 1080],
      [1366, 768],
    ]) {
      await app.evaluate(
        ({ BrowserWindow }, [w, h]) =>
          BrowserWindow.getAllWindows()[0].setSize(w, h),
        [w, h],
      );
      for (const tab of ["故事版编辑", "视频与抽帧"]) {
        await page.getByRole("button", { name: tab, exact: true }).click();
        await page.waitForTimeout(500);
        await page.screenshot({
          path: path.join(
            root,
            "docs/screenshots-1.0.17",
            `${label}-${tab}-${w}.png`,
          ),
        });
      }
    }
    const file = path.join(out, "多视频验证.frameboard");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, file);
    await page.keyboard.press("Control+Shift+s");
    for (let i = 0; i < 60; i++) {
      if (
        await fs.readFile(file,"utf8").then(
          text => JSON.parse(text).sources?.[0]?.id===ids[0],
          () => false,
        )
      )
        break;
      await page.waitForTimeout(1000);
    }
    const disk = JSON.parse(await fs.readFile(file, "utf8"));
    await page.waitForFunction(async()=>!(await window.frameboard.windowInfo()).dirty);
    assert.equal(disk.version, 2);
    assert.equal(disk.sources.length, 4);
    assert.equal(disk.assets.length, 4);
    assert.equal(disk.boards[0].items.length, 4);
    assert.equal(new Set(disk.assets.map((a) => a.sourceId)).size, 4);
    assert(!disk.source);
    assert(disk.boards[0].layout.ratio > 0);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
    await page.keyboard.press("Control+o");
    await page.waitForTimeout(1000);
    await page.getByRole("button", { name: "故事版编辑", exact: true }).click();
    await page.waitForSelector("[data-canvas-item]");
    assert.equal(await page.locator("[data-canvas-item]").count(), 4);
    const p = await require("../desktop/project-store.cjs").readProject(file);
    const files = await page.evaluate(
      ({ p, dir }) =>
        window.frameboard.exportBoard(p, p.boards[0].id, {
          dir,
          format: "png",
          quality: 90,
          scale: 1,
          originals: false,
        }),
      { p, dir: out },
    );
    assert.equal(files.length, 1);
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(out, "result.json"),
      JSON.stringify(
        {
          file,
          files,
          sources: disk.sources.map((s) => ({
            name: s.name,
            fps: s.fps,
            width: s.width,
            height: s.height,
            position: s.position,
          })),
          errors,
        },
        null,
        2,
      ),
    );
    console.log(label, "PASS");
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
