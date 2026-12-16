const { _electron: electron } = require("playwright"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  { createHash } = require("node:crypto");
const root = path.resolve(__dirname, ".."),
  label = process.argv[2] || "development",
  exe = process.argv[3],
  out = path.join(root, "test-output/v125", label + "-" + Date.now()),
  profile = path.join(out, "profile");
(async () => {
  await fs.mkdir(out, { recursive: true });
  await fs.mkdir(path.join(root, "docs/screenshots-1.0.25"), {
    recursive: true,
  });
  const sourceFile = JSON.parse(
    await fs.readFile(
      path.join(root, "test-output/v122/benchmark-TL5RBo/result.json"),
      "utf8",
    ),
  ).source;
  const st = await fs.stat(sourceFile),
    key = createHash("sha256")
      .update(`${sourceFile}:${st.size}:${st.mtimeMs}`)
      .digest("hex"),
    cache = path.join(profile, "media-cache-v2");
  await fs.mkdir(cache, { recursive: true });
  await fs
    .copyFile(
      path.join(
        process.env.APPDATA,
        "frameboard/media-cache-v2",
        key + ".json",
      ),
      path.join(cache, key + ".json"),
    )
    .catch(() => {});
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
      ...(exe ? { executablePath: path.resolve(exe) } : {}),
      args: [...(exe ? [] : [root]), "--user-data-dir=" + profile],
      env,
      timeout: 60000,
    }),
    page = await app.firstWindow(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.waitForSelector(".project-home");
    await app.evaluate(({ dialog, ipcMain }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
      globalThis.qaReady = [];
      const original = ipcMain._invokeHandlers.get("fb:prepareCapture");
      ipcMain.removeHandler("fb:prepareCapture");
      ipcMain.handle("fb:prepareCapture", async (...args) => {
        const result = await original(...args);
        if (result.value) globalThis.qaReady.push(args[1].index);
        return result;
      });
    }, sourceFile);
    await page.getByRole("button", { name: "导入视频", exact: true }).click();
    await page.waitForFunction(
      () =>
        document
          .querySelector(".preparation-status")
          ?.textContent.includes("精确帧已就绪"),
      {},
      { timeout: 90000 },
    );
    await page
      .getByRole("textbox", { name: "定位时间码", exact: true })
      .fill("26:06");
    await page.getByRole("button", { name: "定位", exact: true }).click();
    await page.waitForFunction(
      () =>
        document
          .querySelector(".frame-tag")
          ?.textContent.includes("源解码帧 656") &&
        !document.querySelector(".processing"),
    );
    for (let i = 0; i < 100; i++) {
      if (await app.evaluate(() => globalThis.qaReady.includes(656))) break;
      await page.waitForTimeout(50);
    }
    assert(await app.evaluate(() => globalThis.qaReady.includes(656)));
    await page.evaluate(() => {
      window.qaCaptures = [];
      window.addEventListener(
        "keydown",
        (e) => {
          if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.altKey)
            window.qaStart = performance.now();
        },
        true,
      );
      new MutationObserver(() => {
        const text =
          document.querySelector(".capture-notice")?.textContent || "";
        if (window.qaStart && /^(已截取|已加入故事版|该帧已存在)/.test(text)) {
          window.qaCaptures.push({
            ms: performance.now() - window.qaStart,
            text,
          });
          window.qaStart = 0;
        }
      }).observe(document.body, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
    await page.locator(".time-ruler").focus();
    await page.keyboard.press("s");
    await page.waitForFunction(() => window.qaCaptures.length === 1);
    assert.equal(await page.locator(".candidate-card").count(), 1);
    await page.keyboard.press("s");
    await page.waitForFunction(() => window.qaCaptures.length === 2);
    assert.equal(await page.locator(".candidate-card").count(), 1);
    assert((await page.locator(".candidate-card").innerText()).includes("656"));
    await page
      .getByRole("button", { name: "截取并加入故事版", exact: true })
      .click();
    await page
      .getByRole("status")
      .filter({ hasText: "已加入故事版" })
      .waitFor();
    await page.bringToFront();
    await page.screenshot({
      path: path.join(root, "docs/screenshots-1.0.25", label + "-capture.png"),
    });
    const file = path.join(out, "快速截帧验证.frameboard");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, file);
    await page.keyboard.press("Control+Shift+s");
    for (let i = 0; i < 200; i++) {
      if (
        await fs.access(file).then(
          () => true,
          () => false,
        )
      )
        break;
      await page.waitForTimeout(50);
    }
    await page.waitForFunction(
      async () => !(await window.frameboard.windowInfo()).dirty,
    );
    await page.getByRole("button", { name: "应用菜单", exact: true }).click();
    await page.getByRole("menuitem", { name: "返回首页", exact: true }).click();
    await page.locator(".recent-open").first().click();
    await page.waitForSelector(".player");
    const p = await require("../desktop/project-store.cjs").readProject(file);
    assert.equal(p.assets[0].index, 656);
    assert.equal(p.boards[0].items.length, 1);
    const files = await page.evaluate(
      ({ p, dir }) =>
        window.frameboard.exportBoard(p, p.boards[0].id, {
          dir,
          format: "png",
          quality: 92,
          scale: 1,
          originals: false,
        }),
      { p, dir: out },
    );
    assert(files.length);
    assert.equal(
      (await page.evaluate(() => window.frameboard.windowInfo())).version,
      "1.0.25",
    );
    assert.deepEqual(errors, []);
    const timings = await page.evaluate(() => window.qaCaptures);
    await fs.writeFile(
      path.join(out, "result.json"),
      JSON.stringify(
        {
          version: "1.0.25",
          timings,
          frame: 656,
          candidateCount: 1,
          savedAndReopened: true,
          files,
          errors,
        },
        null,
        2,
      ),
    );
    console.log("Capture QA PASS", out, JSON.stringify(timings));
  } catch (e) {
    await page
      .screenshot({ path: path.join(out, "failure.png") })
      .catch(() => {});
    console.log((await page.locator("body").innerText()).slice(-1500));
    throw e;
  } finally {
    await app
      .evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows()) w.destroy();
      })
      .catch(() => {});
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
