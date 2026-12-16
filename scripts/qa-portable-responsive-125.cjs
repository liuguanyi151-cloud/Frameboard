const { chromium } = require("playwright"),
  { spawn } = require("node:child_process"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  store = require("../desktop/project-store.cjs");
const root = path.resolve(__dirname, ".."),
  out = path.join(root, "test-output/v125/portable-" + Date.now()),
  profile = path.join(out, "profile");
(async () => {
  await fs.mkdir(out, { recursive: true });
  const p = await store.readProject(
    path.join(root, "test-output/4K 故事版.frameboard"),
  );
  p.id = "portable-responsive-" + Date.now();
  const file = path.join(out, "便携响应验证.frameboard");
  await store.writeProject(file, p);
  await new (require("../desktop/project-library.cjs").ProjectLibrary)(
    path.join(profile, "project-library-v1"),
  ).remember(p, file);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  spawn(
    path.join(root, "release/Frameboard-1.0.25-portable.exe"),
    ["--remote-debugging-port=9385", "--user-data-dir=" + profile],
    { env, windowsHide: true, stdio: "ignore" },
  ).unref();
  let browser;
  for (let i = 0; i < 100; i++) {
    try {
      browser = await chromium.connectOverCDP("http://127.0.0.1:9385");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  assert(browser);
  const context = browser.contexts()[0],
    page = context.pages()[0] || (await context.waitForEvent("page"));
  await page.waitForSelector(".project-home");
  assert(
    (
      await page.evaluate(() => window.frameboard.homeData())
    ).recent[0].path.startsWith(out),
  );
  try {
    await page.locator(".recent-open").first().click();
    await page.waitForSelector(".player");
    await page.waitForFunction(
      () =>
        document
          .querySelector(".preparation-status")
          ?.textContent.includes("精确帧已就绪"),
      {},
      { timeout: 120000 },
    );
    await page.getByRole("button", { name: "故事版编辑", exact: true }).click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".card-image img").length === 12 &&
        [...document.querySelectorAll(".card-image img")].every(
          (i) => i.naturalWidth === 640,
        ),
      {},
      { timeout: 60000 },
    );
    await page.locator(".tray-card").first().dblclick();
    await page.waitForFunction(
      () => document.querySelector(".lightbox img")?.naturalWidth === 3840,
    );
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".lightbox").count(), 0);
    await page.locator(".card-image").first().click();
    await page
      .getByLabel("格子备注", { exact: true })
      .fill("便携版响应测试备注");
    await page.keyboard.press("Control+s");
    for (let i = 0; i < 200; i++) {
      const disk = await store.readProject(file);
      if (disk.boards[0].items[0].note === "便携版响应测试备注") break;
      await page.waitForTimeout(50);
    }
    await page.waitForFunction(
      () =>
        !document
          .querySelector(".status-message")
          ?.textContent.includes("正在保存"),
    );
    await page.waitForFunction(
      async () => !(await window.frameboard.windowInfo()).dirty,
    );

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
    await page.getByRole('button',{name:'故事版编辑',exact:true}).click();
    await page.bringToFront();
    await page.screenshot({
      path: path.join(root, "docs/screenshots-1.0.25/portable-cards.png"),
    });
    await page.getByRole("button", { name: "应用菜单", exact: true }).click();
    await page.getByRole("menuitem", { name: "返回首页", exact: true }).click();
    await page.locator(".recent-open").first().click();
    await page.waitForSelector(".player");
    const saved = await store.readProject(file);
    assert.equal(saved.boards[0].items[0].note, "便携版响应测试备注");
    assert(saved.assets.every((a) => !a.file.includes("asset-views")));
    const files = await page.evaluate(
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
    assert.equal(files.length, 2);
    assert.equal(
      (await page.evaluate(() => window.frameboard.windowInfo())).version,
      "1.0.25",
    );
    await fs.writeFile(
      path.join(out, "result.json"),
      JSON.stringify(
        {
          version: "1.0.25",
          cardWidth: 640,
          fullWidth: 3840,
          savedAndReopened: true,
          native4KPlayback: true,
          derivativesExcludedFromProject: true,
          files,
        },
        null,
        2,
      ),
    );
    await page
      .evaluate(() => window.frameboard.closeWindow())
      .catch((e) => {
        if (!page.isClosed()) throw e;
      });
    console.log("Portable responsive PASS", out);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
