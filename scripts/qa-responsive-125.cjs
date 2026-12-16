const { _electron: electron } = require("playwright"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  store = require("../desktop/project-store.cjs");
const root = path.resolve(__dirname, ".."),
  label = process.argv[2] || "development",
  exe = process.argv[3],
  out = path.join(
    root,
    "test-output/v125",
    label + "-responsive-" + Date.now(),
  ),
  profile = path.join(out, "profile");
(async () => {
  await fs.mkdir(out, { recursive: true });
  await fs.mkdir(path.join(root, "docs/screenshots-1.0.25"), {
    recursive: true,
  });
  const p = await store.readProject(
    path.join(root, "test-output/4K 故事版.frameboard"),
  );
  p.id = "responsive-" + Date.now();
  const file = path.join(out, "响应验证.frameboard");
  await store.writeProject(file, p);
  await new (require("../desktop/project-library.cjs").ProjectLibrary)(
    path.join(profile, "project-library-v1"),
  ).remember(p, file);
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
  const result = { version: "1.0.25" };
  try {
    await page.waitForSelector(".project-home");
    await page.locator(".recent-open").first().click();
    await page.waitForSelector(".player");
    await page.getByRole("button", { name: "故事版编辑", exact: true }).click();
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".card-image img")].length === 12 &&
        [...document.querySelectorAll(".card-image img")].every(
          (i) => i.naturalWidth === 640,
        ),
      {},
      { timeout: 60000 },
    );
    result.cardWidths = await page
      .locator(".card-image img")
      .evaluateAll((xs) => xs.map((x) => x.naturalWidth));
    await page.getByLabel("搜索候选帧", { exact: true }).fill("150");
    await page.waitForFunction(
      () => document.querySelectorAll(".tray-card").length === 1,
    );
    await page.locator(".tray-card").first().dblclick();
    await page.locator(".lightbox").waitFor();
    await page.waitForFunction(
      () => document.querySelector(".lightbox img")?.naturalWidth === 3840,
    );
    result.fullWidth = 3840;
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".lightbox").count(), 0);
    await page.getByLabel("搜索候选帧", { exact: true }).fill("");
    for (const size of [
      { width: 1366, height: 768 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(200);
      await page.bringToFront();
      await page.screenshot({
        path: path.join(
          root,
          "docs/screenshots-1.0.25",
          label + "-cards-" + size.width + ".png",
        ),
      });
    }
    await page
      .getByRole("button", { name: "清空当前故事版所有图片", exact: true })
      .click();
    await page.waitForSelector(".canvas-empty");
    await page.keyboard.press("Control+z");
    await page.waitForSelector(".card-image");
    result.clearUndo = true;
    await page.locator(".card-image").first().click();
    await page.getByLabel("格子备注", { exact: true }).fill("响应测试备注");
    await page.evaluate(() => {
      window.qaSaveMs = [];
      window.addEventListener(
        "keydown",
        (e) => {
          if (
            e.ctrlKey &&
            e.key.toLowerCase() === "s" &&
            !window.qaSavedStarted
          )
            window.qaSavedStarted = performance.now();
        },
        true,
      );
      new MutationObserver(() => {
        if (
          window.qaSavedStarted &&
          document
            .querySelector(".status-message")
            ?.textContent.includes("正在保存")
        ) {
          window.qaSaveMs.push(performance.now() - window.qaSavedStarted);
          window.qaSavedStarted = 0;
        }
      }).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await page.keyboard.press("Control+s");
    await page.keyboard.press("Control+s");
    await page.waitForFunction(
      () =>
        !document
          .querySelector(".status-message")
          ?.textContent.includes("正在保存"),
    );
    await page.waitForTimeout(100);
    await page.waitForFunction(
      async () => !(await window.frameboard.windowInfo()).dirty,
    );
    assert.equal(
      (await store.readProject(file)).boards[0].items[0].note,
      "响应测试备注",
    );
    result.saveFeedbackMs = await page.evaluate(() => window.qaSaveMs);
    await page.getByRole("button", { name: "视频与抽帧", exact: true }).click();
    await page.waitForFunction(
      () =>
        document
          .querySelector(".preparation-status")
          ?.textContent.includes("精确帧已就绪"),
      {},
      { timeout: 120000 },
    );
    const expand = page.getByRole("button", {
      name: "展开素材信息",
      exact: true,
    });
    if (await expand.count()) await expand.click();
    await app.evaluate(
      ({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        });
      },
      path.join(root, "fixtures/中文 素材/十分钟长GOP.webm"),
    );
    await page.getByRole("button", { name: "导入视频", exact: true }).click();
    await page.waitForFunction(
      () => document.querySelectorAll(".source-library-item").length === 2,
    );
    const originalSession = await page
        .locator("video")
        .getAttribute("data-session"),
      t = Date.now();
    await page.locator(".source-library-item").nth(1).dblclick();
    await page.waitForFunction(
      (s) =>
        document.querySelector("video")?.getAttribute("data-session") !== s &&
        document.querySelector("video")?.readyState >= 2,
      originalSession,
      { timeout: 30000 },
    );
    result.tenMinutePlayerMs = Date.now() - t;
    await page.waitForFunction(
      () =>
        document
          .querySelector(".preparation-status")
          ?.textContent.includes("精确帧已就绪"),
      {},
      { timeout: 120000 },
    );
    result.tenMinuteReadyMs = Date.now() - t;
    const backSession = await page
        .locator("video")
        .getAttribute("data-session"),
      back = Date.now();
    await page.locator(".source-library-item").first().dblclick();
    await page.waitForFunction(
      (s) =>
        document.querySelector("video")?.getAttribute("data-session") !== s &&
        document.querySelector("video")?.readyState >= 2,
      backSession,
      { timeout: 30000 },
    );
    result.returnPlayerMs = Date.now() - back;
    await page.waitForFunction(
      () =>
        document
          .querySelector(".source-library-item")
          ?.classList.contains("active") &&
        document
          .querySelector(".preparation-status")
          ?.textContent.includes("精确帧已就绪"),
      {},
      { timeout: 30000 },
    );
    result.returnMs = Date.now() - back;

    await page.getByRole('button',{name:'视频与抽帧',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2,{},{timeout:30000});
    assert.equal(await page.locator('video').evaluate(v=>v.videoWidth),3840);
    assert((await page.locator('.preview-quality').innerText()).includes('原片播放'));
    const beforePlayback=await page.locator('video').evaluate(v=>v.currentTime);
    await page.getByRole('button',{name:'播放',exact:true}).click();
    await page.waitForFunction(t=>!document.querySelector('video').paused&&document.querySelector('video').currentTime>t+.1,beforePlayback,{timeout:15000});
    await page.getByRole('button',{name:'暂停',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.frame-tag')?.textContent.includes('源解码帧')&&!document.querySelector('.player .processing'));
    assert((await page.locator('.preview-quality').innerText()).includes('原片播放'));
    result.native4KPlayback=true;
    await page.bringToFront();
    await page.screenshot({
      path: path.join(root, "docs/screenshots-1.0.25", label + "-sources.png"),
    });
    await page.keyboard.press("Control+s");
    await page.waitForFunction(
      () =>
        !document
          .querySelector(".status-message")
          ?.textContent.includes("正在保存"),
    );
    await page.waitForTimeout(100);
    await page.waitForFunction(
      async () => !(await window.frameboard.windowInfo()).dirty,
    );
    const saved = await store.readProject(file);
    assert.equal(saved.sources.length, 2);
    assert.equal(saved.boards[0].items.length, p.boards[0].items.length);
    result.files = await page.evaluate(
      ({ p, dir }) =>
        window.frameboard.exportBoard(p, p.boards[0].id, {
          dir,
          format: "png",
          quality: 92,
          scale: 1,
          originals: false,
        }),
      { p: saved, dir: out },
    );
    assert(result.files.length);
    assert.equal(
      (await page.evaluate(() => window.frameboard.windowInfo())).version,
      "1.0.25",
    );
    assert.deepEqual(errors, []);
    result.errors = errors;
    await fs.writeFile(
      path.join(out, "result.json"),
      JSON.stringify(result, null, 2),
    );
    console.log("Responsive QA PASS", out, JSON.stringify(result));
  } catch (e) {
    console.log((await page.locator("body").innerText()).slice(-2300));
    await page
      .screenshot({ path: path.join(out, "failure.png") })
      .catch(() => {});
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
