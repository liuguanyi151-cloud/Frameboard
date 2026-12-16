const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { _electron: electron } = require("playwright");
const sharp = require("sharp");

const root = path.resolve(__dirname, "..");
const out = path.join(root, "test-output", "assistant-" + Date.now());
const profile = path.join(out, "profile");
const exe = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const useProxy = process.argv.includes("--gpt-proxy");
const videoControls = process.argv.includes("--video-controls");
const reading = process.argv.includes("--assistant-reading");
const fixture = path.join(root, "fixtures", "中文 素材", "可变帧率.webm");
const keys = {
  gpt: "test-gpt-key-NOT-REAL",
  deepseek: "test-deepseek-key-NOT-REAL",
};
const analysis = {
  field_1: "平视中景",
  field_2: "色块由近及远",
  field_3: "静帧呈现彩色测试图案",
  seedance_prompt: "平视中景，彩色图案分布在画面中央。",
};
const requests = [];
const proxyTunnels = [];
let finishReading;
const longQuestion = "展示一段很长的 Markdown 回复";
const openLeftPanel = (page, name) =>
  page
    .getByRole("group", { name: "左侧面板", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const data = JSON.parse(body);
  const provider = req.url.endsWith("/responses") ? "gpt" : "deepseek";
  requests.push({
    url: new URL(req.url, "http://127.0.0.1").pathname,
    proxied: req.url.startsWith("http://"),
    provider,
    auth: req.headers.authorization,
    data,
  });
  const image = (data.input || data.messages).at(-1).content;
  if (Array.isArray(image) && image[0]?.text === longQuestion) {
    assert.equal(data.stream, true);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (event) => res.write(`data: ${JSON.stringify(event)}\r\n\r\n`);
    const markdown = `## 构图示例\n\n**阅读重点**\n\n| 位置 | 描述 |\n| --- | --- |\n| 左侧 | 前景 |\n\n${Array.from({ length: 38 }, (_, i) => `${i + 1}. 分析第 ${i + 1} 层构图与空间关系。`).join("\n")}\n\n阶段一已到达。\n\n${"继续展开分析。".repeat(9)}`;
    send({ type: "response.output_text.delta", delta: markdown });
    await new Promise((resolve) => {
      finishReading = resolve;
      res.once("close", resolve);
    });
    send({ type: "response.output_text.delta", delta: "\n\n流式回复已完成。" });
    send({ type: "response.completed" });
    res.end();
    return;
  }
  if (
    data.model === "mock-reject-image" &&
    Array.isArray(image) &&
    image.some((p) => p.type === "image_url")
  ) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ error: { message: "image input is not supported" } }),
    );
    return;
  }
  if (JSON.stringify(data).includes("切换期间"))
    await new Promise((resolve) => setTimeout(resolve, 500));
  const reply = data.instructions?.includes("seedance_prompt:")
    ? JSON.stringify(
        Object.fromEntries(
          [
            ...data.instructions.matchAll(/^(field_\d+|seedance_prompt):/gm),
          ].map(([, id]) => [id, analysis[id] || "补充观察。"]),
        ),
      )
    : `${provider} 模拟回复`;
  res.setHeader("Content-Type", "application/json");
  res.end(
    JSON.stringify(
      provider === "gpt"
        ? {
            output: [
              {
                type: "message",
                content: [{ type: "output_text", text: reply }],
              },
            ],
          }
        : { choices: [{ message: { content: reply } }] },
    ),
  );
});
server.on("connect", (request, socket) => {
  proxyTunnels.push(request.url);
  socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
});

function launch() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
    ...(exe ? { executablePath: path.resolve(exe) } : {}),
    args: [...(exe ? [] : [root]), "--user-data-dir=" + profile],
    env,
    timeout: 60000,
  });
}

async function stop(app) {
  if (!app) return;
  await app
    .evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().forEach((w) => w.destroy()),
    )
    .catch(() => {});
  await app.close().catch(() => {});
}

const bytes = (data) => Buffer.from(data.split(",")[1], "base64");
async function pixelDistance(left, right) {
  const read = (input) =>
    sharp(bytes(input)).resize(240, 135).removeAlpha().raw().toBuffer();
  const [a, b] = await Promise.all([read(left), read(right)]);
  return (
    a.reduce((sum, v, index) => sum + Math.abs(v - b[index]), 0) / a.length
  );
}

async function run() {
  await fs.mkdir(profile, { recursive: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let app;
  try {
    app = await launch();
    if (useProxy) {
      await app.evaluate(({ session }, port) => {
        const isolated = session.fromPartition("assistant-gpt");
        const setProxy = isolated.setProxy.bind(isolated);
        globalThis.qaGptProxyModes = [];
        isolated.setProxy = async (config) => {
          globalThis.qaGptProxyModes.push(config.mode);
          await setProxy(config);
          const route = await isolated.resolveProxy(
            "https://frameboard-proxy-check.invalid/",
          );
          globalThis.qaWindowsProxyResolved =
            /\b(?:PROXY|HTTPS|SOCKS\d*)\s/i.test(route);
          await setProxy({
            mode: "fixed_servers",
            proxyRules: `127.0.0.1:${port}`,
            proxyBypassRules: "<-loopback>",
          });
        };
      }, server.address().port);
    }
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.getByRole("button", { name: "视频与抽帧", exact: true }).click();
    await openLeftPanel(page, "AI 拉片助手");
    const panel = page.getByRole("region", { name: "AI 拉片助手" });
    await panel.waitFor();
    assert.equal(await page.locator("video").count(), 0);
    await panel.getByRole("button", { name: "设置", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "AI 拉片助手设置" });
    const configure = async (provider, model, mode) => {
      await settings
        .getByRole("button", {
          name: provider === "gpt" ? "云渡 GPT" : "DeepSeek",
          exact: true,
        })
        .click();
      await settings
        .getByLabel("Base URL")
        .fill(base + (provider === "gpt" ? "/v1/" : ""));
      await settings.getByLabel("模型 ID").fill(model);
      await settings
        .getByLabel("API Key", { exact: true })
        .fill(keys[provider]);
      await settings.getByLabel("输入模式").selectOption(mode);
      await settings.getByRole("button", { name: "测试连接" }).click();
      await settings.getByText("文字连接正常。", { exact: false }).waitFor();
      await settings.getByRole("button", { name: "保存", exact: true }).click();
      await settings.getByText("配置已保存。", { exact: true }).waitFor();
    };
    await configure("gpt", "gpt-6.1-sol", "image");
    await configure("deepseek", "mock-text", "text");
    assert.equal(await settings.getByLabel("当前供应商").inputValue(), "gpt");
    await settings.getByRole("button", { name: "关闭 AI 设置" }).click();
    assert.equal(
      await panel.getByRole("button", { name: "GPT", exact: true }).count(),
      0,
    );
    const ask = async (text) => {
      await panel.getByLabel("拉片问题").fill(text);
      await panel.getByRole("button", { name: "发送", exact: true }).click();
    };
    const choose = async (name) => {
      const value = name === "GPT" ? "gpt" : "deepseek";
      await panel.getByRole("button", { name: "设置", exact: true }).click();
      await settings.getByLabel("当前供应商").selectOption(value);
      await page.waitForFunction(
        async (value) =>
          (await window.frameboard.assistantSettings()).active === value,
        value,
      );
      await settings.getByRole("button", { name: "关闭 AI 设置" }).click();
    };
    const openInstructions = async () => {
      await panel.getByRole("button", { name: "设置", exact: true }).click();
      await settings
        .getByRole("button", { name: "助手指令", exact: true })
        .click();
    };
    const saveInstruction = async () => {
      await settings
        .getByRole("button", { name: "保存此项", exact: true })
        .click();
      await settings
        .getByRole("status")
        .filter({ hasText: "已保存，下次请求生效。" })
        .waitFor();
    };
    const customRole = "测试角色：先简述判断，再逐条给出依据。";
    const customImage = "测试图片指令：完整拆解时使用亮区和暗区两节。";
    const customPromptTitle = "生成用的中文成片指令";
    if (reading) {
      await openInstructions();
      await settings
        .getByLabel("角色与回答风格", { exact: true })
        .fill(customRole);
      await saveInstruction();
      await settings
        .getByRole("button", { name: "图片分析指令", exact: true })
        .click();
      await settings
        .getByLabel("图片分析指令", { exact: true })
        .fill(customImage);
      await saveInstruction();
      await settings.getByRole("button", { name: "关闭 AI 设置" }).click();
    }
    if (videoControls) {
      const input = panel.getByLabel("拉片问题");
      const before = requests.length;
      await input.fill("没有视频");
      await input.press("Shift+Enter");
      await page.keyboard.insertText("也能聊天吗？");
      assert.equal(await input.inputValue(), "没有视频\n也能聊天吗？");
      await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
      assert.equal(requests.length, before);
      await input.press("Enter");
      await panel.getByText("gpt 模拟回复").waitFor();
      assert.equal(requests.length, before + 1);
      assert.equal(
        requests.at(-1).data.input.at(-1).content[0].text,
        "没有视频\n也能聊天吗？",
      );
    } else await ask("没有视频也能聊天吗？");
    await panel.getByText("gpt 模拟回复").waitFor();
    if (reading) {
      const alignment = await panel
        .locator(".assistant-turn")
        .first()
        .evaluate((turn) => {
          const row = turn.getBoundingClientRect();
          const question = turn
            .querySelector(".assistant-question")
            .getBoundingClientRect();
          const answer = turn
            .querySelector(".assistant-answer")
            .getBoundingClientRect();
          return {
            questionLeft: question.left,
            answerLeft: answer.left,
            questionRight: question.right,
            rowRight: row.right,
          };
        });
      assert.ok(alignment.questionLeft > alignment.answerLeft);
      assert.ok(Math.abs(alignment.questionRight - alignment.rowRight) <= 1);
    }
    if (reading) assert.equal(requests.at(-1).data.instructions, customRole);
    await ask("切换期间发出的 GPT 问题");
    await choose("DeepSeek");
    await panel.getByText("gpt 模拟回复").nth(1).waitFor();
    await ask("跟进上一个问题");
    await panel.getByText("deepseek 模拟回复").waitFor();
    assert.equal(requests[0].url, "/v1/responses");
    assert.equal(requests[1].url, "/chat/completions");
    assert.match(
      JSON.stringify(requests.at(-1).data.messages),
      /切换期间发出的 GPT 问题/,
    );
    assert.ok(requests.every((r) => r.auth === "Bearer " + keys[r.provider]));

    if (reading) {
      await choose("GPT");
      await page.setViewportSize({ width: 1366, height: 768 });
      const log = panel.getByRole("log");
      await ask(longQuestion);
      await log.getByText("阶段一已到达。", { exact: true }).waitFor();
      assert.equal(await log.getByRole("table").count(), 1);
      assert.equal(
        await log.getByRole("heading", { name: "构图示例" }).count(),
        1,
      );
      assert.ok(
        await log.evaluate(
          (element) =>
            element.scrollHeight - element.clientHeight - element.scrollTop <=
            32,
        ),
      );
      await log.evaluate((element) => {
        element.scrollTop = 0;
        element.dispatchEvent(new Event("scroll"));
      });
      finishReading();
      await log.getByText("流式回复已完成。", { exact: true }).waitFor();
      assert.ok(await log.evaluate((element) => element.scrollTop <= 1));
      await page.evaluate(() => {
        navigator.clipboard.writeText = async (value) => {
          window.qaCopiedReply = value;
        };
      });
      await log
        .getByRole("button", { name: "复制回复", exact: true })
        .last()
        .click();
      assert.match(
        await page.evaluate(() => window.qaCopiedReply),
        /^## 构图示例/,
      );
      await log
        .getByRole("heading", { name: "构图示例" })
        .scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(out, "assistant-reading.png") });
      const toolbar = await panel
        .locator(".assistant-actions button")
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getBoundingClientRect().top),
        );
      assert.equal(toolbar.length, 3);
      assert.ok(toolbar.every((y) => y === toolbar[0]));
      await choose("DeepSeek");
    }

    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, fixture);
    await openLeftPanel(page, "素材库");
    await page.getByRole("button", { name: "导入视频", exact: true }).click();
    await page
      .locator(".clock-readout small")
      .filter({ hasText: "VFR" })
      .waitFor();
    await page.waitForFunction(() =>
      /源解码帧 \d+/.test(
        document.querySelector(".frame-tag")?.textContent || "",
      ),
    );
    await openLeftPanel(page, "AI 拉片助手");
    const readFrame = () =>
      page.evaluate(async () => {
        const view = document.querySelector(".player");
        const image = view.querySelector("img");
        const identity = {
          index: Number(
            view
              .querySelector(".frame-tag")
              .textContent.match(/源解码帧 (\d+)/)[1],
          ),
          timecode: document.querySelector(".clock-readout strong").textContent,
        };
        if (image) {
          const blob = await (await fetch(image.src)).blob();
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          return { ...identity, data };
        }
        const visual = view.querySelector("video");
        const canvas = document.createElement("canvas");
        canvas.width = visual.videoWidth;
        canvas.height = visual.videoHeight;
        canvas.getContext("2d").drawImage(visual, 0, 0);
        return { ...identity, data: canvas.toDataURL() };
      });
    const a = await readFrame();
    const countBeforeImage = requests.length;
    await panel.getByRole("button", { name: "引用当前帧" }).click();
    const badge = panel.locator(".assistant-attachment .assistant-reference");
    await badge.waitFor();
    assert.equal(
      await badge.getAttribute("data-source-frame"),
      String(a.index),
    );
    const aThumb = await badge.locator("img").getAttribute("src");
    assert.equal(await badge.locator("time").textContent(), a.timecode);
    await ask("仅文字配置不能偷发图片");
    await panel
      .getByRole("alert")
      .getByText(/仅支持文字/)
      .waitFor();
    assert.equal(requests.length, countBeforeImage);

    const ruler = await page
      .getByRole("slider", { name: "视频时间轴" })
      .boundingBox();
    await page.mouse.move(ruler.x + ruler.width * 0.16, ruler.y + 55);
    await page.mouse.down();
    await page.mouse.move(ruler.x + ruler.width * 0.77, ruler.y + 55, {
      steps: 8,
    });
    await page.mouse.up();
    await page.waitForFunction((index) => {
      const match = document
        .querySelector(".frame-tag")
        ?.textContent.match(/源解码帧 (\d+)/);
      return !!match && Number(match[1]) !== index;
    }, a.index);
    const b = await readFrame();
    assert.notEqual(b.index, a.index);
    assert.equal(requests.length, countBeforeImage);
    await choose("GPT");
    await ask("分析我刚才引用的 A 帧");
    await panel.getByText("gpt 模拟回复").nth(2).waitFor();
    const aSent = requests
      .at(-1)
      .data.input.at(-1)
      .content.find((p) => p.type === "input_image").image_url;
    const sentBadge = panel
      .locator(".assistant-question .assistant-reference")
      .last();
    assert.equal(await sentBadge.locator("time").textContent(), a.timecode);
    assert.equal(await sentBadge.locator("img").getAttribute("src"), aThumb);
    const aDistance = await pixelDistance(aSent, a.data);
    assert.ok(
      aDistance < 9 && (await pixelDistance(aSent, b.data)) > aDistance + 3,
    );

    if (reading) {
      const attached = panel.locator(
        ".assistant-attachment .assistant-reference",
      );
      assert.equal(await attached.locator("time").textContent(), a.timecode);
      await ask("接着分析这一帧的前景");
      await panel.getByText("gpt 模拟回复").nth(3).waitFor();
      const follow = requests.at(-1).data;
      assert.ok(follow.instructions.includes(customImage));
      assert.match(follow.instructions, /优先直接回答用户的具体问题/);
      assert.ok(
        follow.input.some((item) => item.content === "分析我刚才引用的 A 帧"),
      );
      assert.equal(
        follow.input.at(-1).content.find((part) => part.type === "input_image")
          .image_url,
        aSent,
      );
    }
    await panel.getByRole("button", { name: "移除", exact: true }).click();
    if (reading) {
      await openInstructions();
      await settings
        .getByRole("button", { name: "一键逆推模板", exact: true })
        .click();
      await settings
        .getByLabel("字段标题 4", { exact: true })
        .fill(customPromptTitle);
      await settings
        .getByLabel("字段说明 4", { exact: true })
        .fill("测试提示词：只写一段，保留构图关系。");
      for (const index of [4, 3, 2])
        await settings
          .getByRole("button", { name: `上移字段 ${index}`, exact: true })
          .click();
      await saveInstruction();
      await settings.getByRole("button", { name: "关闭 AI 设置" }).click();
    }
    await panel.getByRole("button", { name: "逆推当前帧" }).click();
    await panel.getByRole("button", { name: "复制提示词" }).waitFor();
    const reverse = requests.at(-1).data;
    assert.equal(reverse.input.length, 1);
    assert.ok(!JSON.stringify(reverse).includes("分析我刚才引用的"));
    if (reading) {
      assert.match(
        reverse.instructions,
        /seedance_prompt: 生成用的中文成片指令/,
      );
      assert.match(reverse.instructions, /测试提示词：只写一段/);
      assert.equal(
        await panel
          .locator(".assistant-answer > section > h3")
          .first()
          .textContent(),
        customPromptTitle,
      );
    }
    const bSent = reverse.input[0].content.find(
      (p) => p.type === "input_image",
    ).image_url;
    const bDistance = await pixelDistance(bSent, b.data);
    assert.ok(
      bDistance < 9 && (await pixelDistance(bSent, a.data)) > bDistance + 3,
    );
    assert.equal(await sentBadge.locator("time").textContent(), b.timecode);
    assert.equal(await panel.locator(".assistant-answer h3").count(), 4);
    await page.evaluate(() => {
      navigator.clipboard.writeText = async (value) => {
        window.qaCopiedPrompt = value;
      };
    });
    await panel.getByRole("button", { name: "复制提示词" }).click();
    await panel.getByText("提示词已复制").waitFor();
    assert.equal(
      await page.evaluate(() => window.qaCopiedPrompt),
      analysis.seedance_prompt,
    );
    assert.equal(await page.locator(".candidate-card").count(), 0);
    await page.screenshot({ path: path.join(out, "assistant-reverse.png") });

    await page.getByRole("button", { name: /截取当前帧/ }).click();
    const candidate = page.locator(".candidate-card").first();
    await candidate.waitFor();
    assert.equal(await candidate.locator(".candidate-time").count(), 0);
    assert.equal(
      await candidate.getAttribute("aria-label"),
      `候选 ${b.timecode}`,
    );
    await candidate.click();
    assert.match(await candidate.getAttribute("class"), /selected/);
    if (reading) {
      await panel
        .locator(".assistant-question")
        .last()
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(out, "assistant-candidates.png"),
      });
    }
    let panelWidths;
    if (videoControls) {
      const width = async (selector) =>
        Math.round((await page.locator(selector).boundingBox()).width);
      const drag = async (name, delta) => {
        const box = await page.getByRole("separator", { name }).boundingBox();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + delta, y, { steps: 12 });
        await page.mouse.up();
      };
      await page.setViewportSize({ width: 1920, height: 1080 });
      await drag("调整素材栏宽度", 900);
      const left = await width(".video-source-panel");
      assert.ok(left > 1000, `left ${left}`);
      await drag("调整候选栏宽度", -900);
      const right = await width(".candidates");
      const center = await width(".viewer-panel");
      assert.ok(
        right > 1000 && center >= 400,
        JSON.stringify({ right, center }),
      );
      await page.getByRole("button", { name: "收起候选帧" }).click();
      await candidate.waitFor({ state: "hidden" });
      assert.equal(await width(".candidates"), 36);
      assert.ok((await width(".viewer-panel")) > center);
      assert.equal(
        await page.getByRole("separator", { name: "调整候选栏宽度" }).count(),
        0,
      );
      await page.getByRole("button", { name: "展开候选帧" }).press("Enter");
      await candidate.waitFor();
      assert.equal(await width(".candidates"), right);
      assert.match(await candidate.getAttribute("class"), /selected/);
      await page.setViewportSize({ width: 1366, height: 768 });
      assert.ok((await width(".viewer-panel")) >= 400);
      assert.ok((await width(".candidates")) > 420);
      assert.equal(
        await page
          .locator(".viewer-panel")
          .evaluate((panel) => panel.scrollWidth > panel.clientWidth),
        false,
      );
      panelWidths = { left, right, center, collapsed: 36 };
    }
    await candidate.getByTitle("回看源视频").click();
    await page.waitForFunction(
      () =>
        document.querySelector(".player")?.dataset.display === "image" &&
        !document.querySelector(".player .processing"),
    );
    await page.getByRole("button", { name: "截取并加入故事版" }).click();
    await candidate.getByText("已加入").waitFor();
    await page.getByRole("button", { name: "故事版编辑", exact: true }).click();
    await page.locator(".card-image").first().waitFor();
    await page.getByRole("button", { name: "视频与抽帧", exact: true }).click();
    await panel
      .getByText(reading ? customPromptTitle : "Seedance 提示词", {
        exact: true,
      })
      .waitFor();

    const timecodeInput = page.getByLabel("定位时间码", { exact: true });
    await timecodeInput.fill("0:00:01:00");
    await timecodeInput.press("Enter");
    await page.waitForFunction(
      () =>
        document.querySelector(".clock-readout strong")?.textContent ===
          "0:00:01:00" && !document.querySelector(".player .processing"),
    );
    const requestCount = requests.length;
    await page.getByRole("button", { name: "播放", exact: true }).click();
    const start = await page.waitForFunction(() => {
      const video = document.querySelector(".player video");
      return (
        video &&
        !video.paused &&
        !video.seeking &&
        video.currentTime > 1.2 &&
        video.currentTime < 2.8 && {
          time: video.currentTime,
          clock: document.querySelector(".clock-readout strong")?.textContent,
        }
      );
    });
    await panel.getByRole("button", { name: "引用当前帧" }).click();
    await badge.waitFor();
    const paused = await readFrame();
    assert.ok(
      paused.index > a.index,
      JSON.stringify({
        start: await start.jsonValue(),
        index: paused.index,
        timecode: paused.timecode,
      }),
    );
    assert.equal(
      await page.locator(".player video").evaluate((v) => v.paused),
      true,
    );
    assert.equal(
      await badge.getAttribute("data-source-frame"),
      String(paused.index),
    );
    assert.equal(await badge.locator("time").textContent(), paused.timecode);
    assert.equal(requests.length, requestCount);
    await panel.getByRole("button", { name: "移除", exact: true }).click();

    await panel.getByRole("button", { name: "设置", exact: true }).click();
    await configure("deepseek", "mock-reject-image", "image");
    await settings.getByRole("button", { name: "关闭 AI 设置" }).click();
    await choose("DeepSeek");
    await page.setViewportSize({ width: 1366, height: 768 });
    await panel.getByRole("button", { name: "引用当前帧" }).click();
    await badge.waitFor();
    await ask("测试 DeepSeek 图片被拒绝");
    await panel
      .getByRole("alert")
      .getByText(/拒绝了图片输入/)
      .waitFor();
    assert.equal(requests.at(-1).provider, "deepseek");
    assert.ok(
      requests
        .at(-1)
        .data.messages.at(-1)
        .content.some((p) => p.type === "image_url"),
    );
    await page.screenshot({ path: path.join(out, "assistant-1366.png") });
    const state = await fs.readFile(
      path.join(profile, "assistant-settings-v1.json"),
      "utf8",
    );
    assert.ok(!Object.values(keys).some((key) => state.includes(key)));
    assert.deepEqual(errors, []);
    let windowsProxyResolved;
    if (useProxy) {
      assert.deepEqual(await app.evaluate(() => globalThis.qaGptProxyModes), [
        "system",
      ]);
      assert.ok(
        requests.every(
          (request) => request.proxied === (request.provider === "gpt"),
        ),
      );
      windowsProxyResolved = await app.evaluate(
        () => globalThis.qaWindowsProxyResolved,
      );
      await assert.rejects(
        page.evaluate(
          (key) =>
            window.frameboard.assistantTest("gpt", {
              baseUrl: "https://frameboard-proxy-check.invalid",
              key,
              model: "gpt-6.1-sol",
              images: true,
            }),
          keys.gpt,
        ),
        /Windows 系统代理/,
      );
      assert.deepEqual(proxyTunnels, ["frameboard-proxy-check.invalid:443"]);
    }
    if (reading) {
      await openInstructions();
      await settings
        .getByRole("button", { name: "恢复默认", exact: true })
        .click();
      await settings.getByText("已恢复默认。", { exact: true }).waitFor();
      assert.notEqual(
        await settings
          .getByLabel("角色与回答风格", { exact: true })
          .inputValue(),
        customRole,
      );
      await settings.getByRole("button", { name: "关闭 AI 设置" }).click();
    }
    if (videoControls)
      await page.getByRole("button", { name: "收起候选帧" }).click();
    await stop(app);
    app = await launch();
    const restarted = await app.firstWindow();
    await restarted
      .getByRole("button", { name: "视频与抽帧", exact: true })
      .click();
    if (videoControls) {
      const expand = restarted.getByRole("button", { name: "展开候选帧" });
      await expand.waitFor();
      await expand.click();
      assert.ok(
        (await restarted.locator(".candidates").boundingBox()).width > 420,
      );
    }
    await openLeftPanel(restarted, "AI 拉片助手");
    await restarted.getByRole("button", { name: "设置", exact: true }).click();
    const reopened = restarted.getByRole("dialog", { name: "AI 拉片助手设置" });
    assert.equal(
      await reopened.getByLabel("当前供应商").inputValue(),
      "deepseek",
    );
    if (reading) {
      await reopened
        .getByRole("button", { name: "助手指令", exact: true })
        .click();
      assert.notEqual(
        await reopened
          .getByLabel("角色与回答风格", { exact: true })
          .inputValue(),
        customRole,
      );
      await reopened
        .getByRole("button", { name: "图片分析指令", exact: true })
        .click();
      assert.equal(
        await reopened.getByLabel("图片分析指令", { exact: true }).inputValue(),
        customImage,
      );
      await reopened
        .getByRole("button", { name: "一键逆推模板", exact: true })
        .click();
      assert.equal(
        await reopened.getByLabel("字段标题 1", { exact: true }).inputValue(),
        customPromptTitle,
      );
    }
    await reopened.getByRole("button", { name: "关闭 AI 设置" }).click();
    const restartedPanel = restarted.getByRole("region", {
      name: "AI 拉片助手",
    });
    await restartedPanel.getByLabel("拉片问题").fill("重启后使用已保存配置");
    await restartedPanel
      .getByRole("button", { name: "发送", exact: true })
      .click();
    await restartedPanel.getByText("deepseek 模拟回复").waitFor();
    assert.equal(requests.at(-1).auth, "Bearer " + keys.deepseek);
    console.log(
      JSON.stringify({
        out,
        a: { index: a.index, timecode: a.timecode, pixelDistance: aDistance },
        b: { index: b.index, timecode: b.timecode, pixelDistance: bDistance },
        requests: requests.length,
        proxiedGpt: useProxy
          ? requests.filter((request) => request.proxied).length
          : undefined,
        httpsProxyTunnel: useProxy ? proxyTunnels.length : undefined,
        windowsProxyResolved,
        assistantReading: reading,
        panelWidths,
        clipboard: true,
        restart: true,
      }),
    );
  } finally {
    await stop(app);
    server.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
