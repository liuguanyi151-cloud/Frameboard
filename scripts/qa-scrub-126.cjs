const assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path");
async function check(app, page, out, source, quick = false) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const alreadyOpen=await page.locator(".time-ruler").count()>0;
  if(!alreadyOpen){await page.waitForSelector(".project-home");
  if (app) {
    await app.evaluate(
      ({ dialog }, file) =>
        (dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        })),
      source,
    );
    await page.getByRole("button", { name: "导入视频", exact: true }).click();
  } else await page.locator(".recent-open").first().click();
  }
  await page.waitForFunction(
    () =>
      document
        .querySelector(".preparation-status")
        ?.textContent.includes("精确帧已就绪"),
    {},
    { timeout: 90000 },
  );
  await page.bringToFront();
  await page.locator(".time-ruler").scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    window.qaDrop = null;
    window.qaScrubs = [];
    const el = document.querySelector(".time-ruler");
    el.addEventListener(
      "pointerup",
      (e) => {
        const box = el.getBoundingClientRect();
        window.qaDrop = Math.max(
          0,
          Math.min(
            Number(el.getAttribute("aria-valuemax")),
            ((e.clientX - box.left) / box.width) *
              Number(el.getAttribute("aria-valuemax")),
          ),
        );
      },
      true,
    );
    const v = document.querySelector("video");
    const tick = (_t, m) => {
      window.qaLast = m.mediaTime;
      v.requestVideoFrameCallback(tick);
    };
    v.requestVideoFrameCallback(tick);
  });
  const r = await page.locator(".time-ruler").boundingBox(),
    cases = [];
  const verify = async (label) => {
    const target = await page.evaluate(() => window.qaDrop),
      expected = await page.evaluate(
        (t) =>
          window.frameboard.resolvePosition({
            sessionId: document.querySelector("video").dataset.session,
            time: t,
            floor: true,
          }),
        target,
      );
    await page.waitForFunction(
      (n) =>
        document
          .querySelector(".frame-tag")
          ?.textContent.includes("源解码帧 " + n) &&
        !document.querySelector("video").seeking &&
        !document.querySelector(".player img"),
      expected.index,
      { timeout: 8000 },
    );
    const actual = await page.evaluate(() =>
      window.frameboard.resolvePresented({
        sessionId: document.querySelector("video").dataset.session,
        mediaTime: window.qaLast,
        proxy: false,
      }),
    );
    assert.equal(actual.index, expected.index, label);
    cases.push({
      label,
      target,
      expected: expected.index,
      presented: actual.index,
    });
    await fs.writeFile(path.join(out,"partial.json"),JSON.stringify({cases,complete:false},null,2));
  };
  // The native image deliberately finishes while floor lookup is delayed.
  if (app)
    await app.evaluate(({ ipcMain }) => {
      global.qaPositionHandler =
        ipcMain._invokeHandlers.get("fb:resolvePosition");
      ipcMain.removeHandler("fb:resolvePosition");
      ipcMain.handle("fb:resolvePosition", async (...a) => {
        if (a[1]?.floor) await new Promise((r) => setTimeout(r, 1200));
        return global.qaPositionHandler(...a);
      });
    });
  await page.mouse.click(r.x + r.width * 0.45, r.y + 60);
  await verify(app ? "提前呈现/延迟定位，一次松手" : "一次松手");
  if (app)
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("fb:resolvePosition");
      ipcMain.handle("fb:resolvePosition", global.qaPositionHandler);
    });
  for (const fraction of (quick ? [.45,.45001,.2,.8,.9999] : [
    0.45, 0.45001, 0.45, 0.44999, 0.8, 0.2, 0.65, 0.1, 0.9, 0.3, 0.7, 0.5,
    0.50001, 0.9999, 1,
  ])) {
    await page.mouse.click(
      r.x + Math.min(r.width - 0.1, r.width * fraction),
      r.y + 60,
    );
    await verify("落点 " + fraction);
  }
  for (let j = 0; j < (quick ? 2 : 5); j++) {
    await page.mouse.move(r.x + r.width * 0.2, r.y + 60);
    await page.mouse.down();
    for (const f of [0.8, 0.3, 0.9, 0.4, 0.65])
      await page.mouse.move(r.x + r.width * f, r.y + 60, { steps: 2 });
    await page.mouse.up();
    await verify("往返快拖 " + j);
  }
  await page.getByRole("button", { name: "上一帧", exact: true }).click();
  await page.waitForSelector(".player img");
  await page.mouse.click(r.x + r.width * 0.33, r.y + 60);
  await verify("逐帧静图覆盖后拖动");
  assert.deepEqual(errors, []);

  await fs.writeFile(
    path.join(out, "result.json"),
    JSON.stringify({ cases, errors }, null, 2),
  );
  await page.bringToFront();
  await page.screenshot({path:path.join(out,"scrub.png"),timeout:8000}).catch(async e=>fs.writeFile(path.join(out,"screenshot-error.txt"),e.message));
  return cases;
}
module.exports = { check };
