const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Assistant, endpoint } = require("../desktop/assistant.cjs");

test("GPT 兼容根地址、版本前缀和完整 Responses 地址", () => {
  for (const suffix of ["", "/v1/", "/v1/v1", "/v1/responses/"])
    assert.equal(
      endpoint("gpt", "https://gateway.example" + suffix),
      "https://gateway.example/v1/responses",
    );
  assert.equal(
    endpoint("gpt", "https://gateway.example/custom/responses"),
    "https://gateway.example/custom/responses",
  );
  assert.equal(
    endpoint("deepseek", "https://api.deepseek.com"),
    "https://api.deepseek.com/chat/completions",
  );
  assert.throws(
    () => endpoint("gpt", "https://gateway.example?key=secret"),
    /不能包含/,
  );
  assert.throws(() => endpoint("gpt", "http://gateway.example"), /HTTPS/);
});

test("模型错误按类别报告且不回显密钥，文字配置拒绝图片", async (t) => {
  const dir = await fs.mkdtemp(
    path.join(os.tmpdir(), "frameboard-assistant-test-"),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let failure;
  let calls = 0;
  const settings = {
    baseUrl: "https://gateway.example/v1",
    model: "mock",
    images: true,
    key: "fake-unit-test-key",
  };
  const service = new Assistant(
    path.join(dir, "assistant.json"),
    {
      encryptStringAsync: async () => Buffer.from("encrypted"),
      decryptStringAsync: async () => ({ result: settings.key }),
    },
    {
      gptFetch: async () => {
        calls++;
        return Response.json(
          { error: { message: settings.key, code: failure.code } },
          { status: failure.status },
        );
      },
    },
  );
  await service.save("gpt", settings);
  const ask = { kind: "chat", text: "构图" };
  for (const [status, code, expected] of [
    [401, "", /Key 无效/],
    [402, "", /额度不足/],
    [407, "", /代理要求身份验证/],
    [429, "insufficient_quota", /额度不足/],
    [429, "", /限流/],
    [504, "", /超时/],
  ]) {
    failure = { status, code };
    await assert.rejects(
      service.send("gpt", ask),
      (error) =>
        expected.test(error.message) && !error.message.includes(settings.key),
    );
  }
  const before = calls;
  await service.save("gpt", { ...settings, images: false });
  await assert.rejects(
    service.send("gpt", { ...ask, image: "data:image/jpeg;base64,AAAA" }),
    /仅支持文字/,
  );
  assert.equal(calls, before);
});

test("指令按项保存恢复，逆推使用独立提示词键，DeepSeek 支持流式回答", async (t) => {
  const dir = await fs.mkdtemp(
    path.join(os.tmpdir(), "frameboard-assistant-instructions-"),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "assistant.json");
  const secrets = {
    encryptStringAsync: async () => Buffer.from("ciphertext"),
    decryptStringAsync: async () => ({ result: "fake-key" }),
  };
  let body;
  const directFetch = async (_url, options) => {
    body = JSON.parse(options.body);
    if (body.stream)
      return new Response(
        'data: {"choices":[{"delta":{"content":"**长正文**与后续文本"}}]}\n\ndata: [DONE]\n\n',
        { headers: { "Content-Type": "text/event-stream" } },
      );
    return Response.json({
      choices: [
        {
          message: {
            content: '{"seedance_prompt":"只复制这一段","field_2":"补充分析"}',
          },
        },
      ],
    });
  };
  const service = new Assistant(file, secrets, { directFetch });
  await service.save("deepseek", {
    baseUrl: "https://api.deepseek.com",
    model: "mock",
    images: true,
    key: "fake-key",
  });
  const original = await service.get();
  await service.saveInstruction("role", "自定义角色");
  await service.saveInstruction("image", "自定义画面结构");
  await service.saveInstruction("reverse", [
    { title: "输出文本", instruction: "保持一段", prompt: true },
    { title: "可见内容", instruction: "描述位置", prompt: false },
  ]);
  const reopened = new Assistant(file, secrets, { directFetch });
  const events = [];
  const id = "f9238444-8be6-40a5-8edc-e31cb2b45b6d";
  assert.deepEqual(
    await reopened.send(
      "deepseek",
      {
        id,
        kind: "chat",
        text: "看画面",
        image: "data:image/jpeg;base64,AAAA",
      },
      (...args) => events.push(args),
    ),
    { text: "**长正文**与后续文本" },
  );
  assert.equal(events[0][0], id);
  assert.match(body.messages[0].content, /自定义角色[\s\S]+自定义画面结构/);
  const result = await reopened.send("deepseek", {
    kind: "reverse",
    image: "data:image/jpeg;base64,AAAA",
    history: [{ role: "user", text: "上一个镜头" }],
  });
  assert.equal(result.prompt, "只复制这一段");
  assert.deepEqual(
    result.sections.map((section) => section.name),
    ["输出文本", "可见内容"],
  );
  assert.equal(body.messages.length, 2);
  await reopened.saveInstruction("role", null);
  const saved = await reopened.get();
  assert.equal(saved.instructions.role, original.instructions.role);
  assert.equal(saved.instructions.image, "自定义画面结构");
  assert.equal(saved.instructions.reverse[0].title, "输出文本");
  assert.throws(() => reopened.saveInstruction("reverse", []), /一个可复制/);
});
