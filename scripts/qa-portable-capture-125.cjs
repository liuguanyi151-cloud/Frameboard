const { chromium } = require("playwright"),
  { spawn } = require("node:child_process"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  out = path.join(root, "test-output/v125/portable-" + Date.now()),
  profile = path.join(out, "profile"),
  store = require("../desktop/project-store.cjs");
async function readyFrame() {
  try {
    for (const entry of await fs.readdir(path.join(profile, "cache"), {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory() || !/^[\da-f-]{36}$/i.test(entry.name)) continue;
      const base = path.join(profile, "cache", entry.name, "capture-ready");
      for (const instance of await fs.readdir(base).catch(() => []))
        for (const key of await fs
          .readdir(path.join(base, instance))
          .catch(() => [])) {
          const names = await fs.readdir(path.join(base, instance, key));
          if (
            names.some((n) => n.endsWith("-656.png")) &&
            names.some((n) => n.endsWith("-656.jpg"))
          )
            return true;
        }
    }
  } catch {}
  return false;
}
(async () => {
  await fs.mkdir(out, { recursive: true });
  const seed = await store.readProject(path.resolve(process.argv[2]));
  seed.id = "portable-capture-" + Date.now();
  seed.assets = [];
  for (const b of seed.boards) b.items = [];
  const file = path.join(out, "便携快速截帧.frameboard");
  await store.writeProject(file, seed);
  await new (require("../desktop/project-library.cjs").ProjectLibrary)(
    path.join(profile, "project-library-v1"),
  ).remember(seed, file);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(
    path.join(root, "release/Frameboard-1.0.25-portable.exe"),
    ["--remote-debugging-port=9355", "--user-data-dir=" + profile],
    { env, windowsHide: true, stdio: "ignore" },
  );
  child.unref();
  let browser;
  for (let i = 0; i < 80; i++) {
    try {
      browser = await chromium.connectOverCDP("http://127.0.0.1:9355");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  assert(browser);
  const context = browser.contexts()[0],
    page = context.pages()[0] || (await context.waitForEvent("page"));
  await page.waitForSelector(".project-home");
  assert.equal((await page.evaluate(()=>window.frameboard.homeData())).recent[0].path,file);
  try {
    await page.locator(".recent-open").first().click();
    await page.waitForFunction(
      () =>
        document
          .querySelector(".preparation-status")
          ?.textContent.includes("精确帧已就绪"),
      {},
      { timeout: 120000 },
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
      if (await readyFrame()) break;
      await page.waitForTimeout(50);
    }
    assert(await readyFrame());
    await page.evaluate(() => {
      window.qaCaptures = [];
      window.addEventListener(
        "keydown",
        (e) => {
          if (e.key.toLowerCase() === "s" && !e.ctrlKey)
            window.qaStart = performance.now();
        },
        true,
      );
      new MutationObserver(() => {
        const text =
          document.querySelector(".capture-notice")?.textContent || "";
        if (window.qaStart && /^(已截取|该帧已存在)/.test(text)) {
          window.qaCaptures.push({
            ms: performance.now() - window.qaStart,
            text,
          });
          window.qaStart = 0;
        }
      }).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await page.locator(".time-ruler").focus();
    await page.keyboard.press("s");
    await page.waitForFunction(() => window.qaCaptures.length === 1);
    await page.keyboard.press("s");
    await page.waitForFunction(() => window.qaCaptures.length === 2);
    assert.equal(await page.locator(".candidate-card").count(), 1);
    await page
      .getByRole("button", { name: "截取并加入故事版", exact: true })
      .click();
    await page
      .getByRole("status")
      .filter({ hasText: "已加入故事版" })
      .waitFor();
    await page.bringToFront();
    await page.screenshot({
      path: path.join(root, "docs/screenshots-1.0.25/portable-capture.png"),
    });
    await page.keyboard.press("Control+s");
    await page.waitForFunction(
      async () => !(await window.frameboard.windowInfo()).dirty,
    );
    await page.getByRole("button", { name: "应用菜单", exact: true }).click();
    await page.getByRole("menuitem", { name: "返回首页", exact: true }).click();
    await page.locator(".recent-open").first().click();
    await page.waitForSelector(".player");
    const saved = await store.readProject(file);
    assert.equal(saved.assets.length, 1);
    assert.equal(saved.assets[0].index, 656);
    assert.equal(saved.boards[0].items.length, 1);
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
    assert(files.length);
    assert.equal(
      (await page.evaluate(() => window.frameboard.windowInfo())).version,
      "1.0.25",
    );
    const timings = await page.evaluate(() => window.qaCaptures);
    await fs.writeFile(
      path.join(out, "result.json"),
      JSON.stringify(
        {
          version: "1.0.25",
          timings,
          savedAndReopened: true,
          frame: 656,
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
    console.log("Portable capture PASS", out, JSON.stringify(timings));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
