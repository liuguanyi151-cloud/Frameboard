const fs = require("node:fs/promises");
const { atomicJson } = require("./project-store.cjs");
const {
  instructionsFor,
  validateInstruction,
  reverseFields,
  buildInstruction,
} = require("./assistant-instructions.cjs");

const defaults = {
  gpt: { baseUrl: "", model: "gpt-6.1-sol", images: true },
  deepseek: {
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-flash",
    images: true,
  },
};

function providerId(value) {
  if (value !== "gpt" && value !== "deepseek")
    throw Error("请选择有效的模型供应商。");
  return value;
}

function endpoint(provider, base) {
  let url;
  try {
    url = new URL(base);
  } catch {
    throw Error("请填写有效的 API Base URL。");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
    throw Error("API Base URL 需使用 HTTPS，本机服务可使用 HTTP。");
  if (url.username || url.password || url.search || url.hash)
    throw Error(
      "Base URL 中不能包含账号、参数或片段，请在 API Key 栏单独填写密钥。",
    );
  const route = provider === "gpt" ? "/responses" : "/chat/completions";
  let prefix = url.pathname.replace(/\/+$/, "");
  const explicitRoute = prefix.endsWith(route);
  if (explicitRoute) prefix = prefix.slice(0, -route.length);
  prefix = prefix.replace(/(?:\/v1){2,}$/i, "/v1");
  if (provider === "gpt" && !explicitRoute && !/\/v\d+$/i.test(prefix))
    prefix += "/v1";
  url.pathname = prefix + route;
  return url.href;
}

function config(provider, input) {
  const baseUrl =
    typeof input?.baseUrl === "string" ? input.baseUrl.trim() : "";
  const model = typeof input?.model === "string" ? input.model.trim() : "";
  if (baseUrl.length > 1024) throw Error("API Base URL 过长。");
  endpoint(provider, baseUrl);
  if (!model || model.length > 160 || /[\s\x00-\x1f]/.test(model))
    throw Error("请填写有效的模型 ID。");
  return { baseUrl, model, images: input.images === true };
}

function keyInput(value) {
  if (value === undefined || value === "") return "";
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    /[^\x21-\x7e]/.test(value.trim())
  )
    throw Error("API Key 格式无效。");
  return value.trim();
}

function messagesFor(request, provider, settings, instruction, stream) {
  const image = request.image;
  const reverse = request.kind === "reverse";
  if (
    image !== undefined &&
    (typeof image !== "string" ||
      image.length > 5_000_000 ||
      !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image))
  )
    throw Error("引用图片无效或过大，请重新引用画面。");
  if (reverse && !image) throw Error("一键逆推需要当前画面。");
  if (image && !settings.images)
    throw Error(
      "当前配置仅支持文字。请切换到支持图片的模型，或在设置中检查输入模式。",
    );
  const text = reverse
    ? "按系统要求分析这张静帧并生成 Seedance 提示词。"
    : request.text?.trim?.();
  if (typeof text !== "string" || !text || text.length > 6000)
    throw Error("请输入 1–6000 个字符的问题。");
  const history = reverse ? [] : request.history || [];
  if (
    !Array.isArray(history) ||
    history.length > 24 ||
    history.some(
      (m) =>
        !["user", "assistant"].includes(m?.role) ||
        typeof m.text !== "string" ||
        m.text.length > 8000,
    )
  )
    throw Error("聊天上下文无效。");
  if (provider === "gpt") {
    return {
      model: settings.model,
      store: false,
      instructions: instruction,
      ...(stream ? { stream: true } : {}),
      input: [
        ...history.map(({ role, text }) => ({ role, content: text })),
        {
          role: "user",
          content: [
            { type: "input_text", text },
            ...(image
              ? [{ type: "input_image", image_url: image, detail: "high" }]
              : []),
          ],
        },
      ],
    };
  }
  return {
    model: settings.model,
    thinking: { type: "disabled" },
    messages: [
      { role: "system", content: instruction },
      ...history.map(({ role, text }) => ({ role, content: text })),
      {
        role: "user",
        content: image
          ? [
              { type: "text", text },
              { type: "image_url", image_url: { url: image } },
            ]
          : text,
      },
    ],
    ...(reverse ? { response_format: { type: "json_object" } } : {}),
    ...(stream ? { stream: true } : {}),
  };
}

async function readJson(response) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 1024 * 1024) throw Error("模型回复超过可处理大小。");
      chunks.push(Buffer.from(value));
    }
  } finally {
    if (bytes > 1024 * 1024) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

function apiError(status, error, image) {
  const hint = `${error?.code || ""} ${error?.message || ""}`;
  if (status === 401 || /invalid.api.key|invalid.auth/i.test(hint))
    return "API Key 无效或已过期，请在设置中检查。";
  if (
    status === 402 ||
    /insufficient.quota|insufficient.balance|billing.hard.limit|余额不足/i.test(
      hint,
    )
  )
    return "账户余额或可用额度不足，请检查供应商账户。";
  if (status === 429) return "请求被限流，请稍后重试。";
  if (status === 407) return "代理要求身份验证，请检查代理连接后重试。";
  if ([408, 504].includes(status)) return "模型请求超时，请稍后重试。";
  if (status === 413) return "接口拒绝了请求大小，请检查模型的图片上传限制。";
  if (
    image &&
    [400, 415, 422].includes(status) &&
    /image|vision|multimodal|图片|图像/i.test(hint)
  )
    return "当前模型或接口拒绝了图片输入。请检查图片能力，或手动切换到支持图片的模型。";
  if (status === 403) return "当前密钥没有访问此接口或模型的权限。";
  if (status === 404) return "接口或模型不存在，请检查 Base URL 和模型 ID。";
  return `供应商拒绝请求（HTTP ${status}），请检查接口或稍后重试。`;
}

class StreamError extends Error {}

async function readChatStream(
  response,
  provider,
  redact,
  holdback,
  image,
  update,
) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "",
    text = "",
    complete = false,
    total = 0,
    lastUpdate = 0;
  try {
    while (!complete) {
      const { done, value } = await reader.read();
      total += value?.byteLength || 0;
      if (total > 1024 * 1024)
        throw new StreamError("模型回复超过可处理大小。");
      pending += done
        ? decoder.decode() + "\n\n"
        : decoder.decode(value, { stream: true });
      const events = pending.split(/\r?\n\r?\n/);
      pending = events.pop();
      for (const event of events) {
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        if (data === "[DONE]") {
          complete = true;
          break;
        }
        let item;
        try {
          item = JSON.parse(data);
        } catch {
          throw new StreamError("模型返回了无法解析的流式回复。");
        }
        if (
          item.error ||
          ["error", "response.failed", "response.incomplete"].includes(
            item.type,
          )
        )
          throw new StreamError(
            item.error
              ? apiError(400, item.error, image)
              : "模型未能完成回复，请重试。",
          );
        const delta =
          provider === "gpt"
            ? item.type === "response.output_text.delta"
              ? item.delta
              : ""
            : item.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta) {
          text += delta;
          const now = Date.now();
          if (update && now - lastUpdate >= 50) {
            lastUpdate = now;
            const safe = redact(text);
            const preview = safe.slice(0, Math.max(0, safe.length - holdback));
            if (preview) update(preview);
          }
        }
        if (
          item.type === "response.completed" ||
          item.choices?.[0]?.finish_reason
        )
          complete = true;
      }
      if (done) break;
    }
    if (!complete) throw new StreamError("模型回复在完成前中断，请重试。");
    return text;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function callModel(
  fetcher,
  provider,
  settings,
  key,
  request,
  instructions,
  onText,
) {
  const reverse = request.kind === "reverse";
  const fields = reverse ? reverseFields(instructions.reverse) : [];
  const instruction = buildInstruction(
    request.kind,
    !!request.image,
    instructions,
    fields,
  );
  const body = messagesFor(
    request,
    provider,
    settings,
    instruction,
    request.kind === "chat" && !!onText,
  );
  const signal = AbortSignal.timeout(request.kind === "test" ? 25_000 : 90_000);
  const redact = (value) => value.split(key).join("[已隐藏]");
  let response, data, streamedText;
  try {
    response = await fetcher(endpoint(provider, settings.baseUrl), {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (
      response.ok &&
      response.body &&
      /text\/event-stream/i.test(response.headers.get("content-type") || "")
    )
      streamedText = await readChatStream(
        response,
        provider,
        redact,
        Math.max(0, key.length - 1),
        request.image,
        onText,
      );
    else data = await readJson(response);
  } catch (error) {
    if (error instanceof StreamError) throw error;
    throw Error(
      signal.aborted
        ? "模型请求超时，请稍后重试。"
        : provider === "gpt"
          ? "无法读取 GPT 响应，请检查 Windows 系统代理、网络和 Base URL。"
          : "无法读取模型响应，请检查网络和 Base URL。",
    );
  }
  if (!response.ok)
    throw Error(apiError(response.status, data?.error, request.image));
  if (data?.error) throw Error(apiError(400, data.error, request.image));
  const raw =
    streamedText ??
    (provider === "gpt"
      ? data?.output_text ||
        (Array.isArray(data?.output)
          ? data.output
              .flatMap((item) =>
                item?.type === "message" && Array.isArray(item.content)
                  ? item.content
                  : [],
              )
              .filter(
                (part) =>
                  part?.type === "output_text" && typeof part.text === "string",
              )
              .map((part) => part.text)
              .join("\n")
          : "")
      : data?.choices?.[0]?.message?.content);
  if (typeof raw !== "string" || !raw.trim())
    throw Error("模型没有返回可显示的内容。");
  if (!reverse) return { text: redact(raw).trim() };
  let parsed;
  try {
    parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
  } catch {}
  if (
    !fields.every(
      ({ id }) => typeof parsed?.[id] === "string" && parsed[id].trim(),
    )
  )
    throw Error("模型没有返回模板要求的完整结果，请重试或更换模型。");
  return {
    sections: fields.map(({ id, title }) => ({
      id,
      name: title,
      text: redact(parsed[id]).trim(),
    })),
    prompt: redact(parsed.seedance_prompt).trim(),
  };
}

class Assistant {
  constructor(
    file,
    secrets,
    { directFetch = fetch, gptFetch = directFetch } = {},
  ) {
    this.file = file;
    this.secrets = secrets;
    this.fetchers = { gpt: gptFetch, deepseek: directFetch };
    this.writes = Promise.resolve();
  }

  async read() {
    try {
      const state = JSON.parse(await fs.readFile(this.file, "utf8"));
      if (state.version !== 1 || !state.providers) throw Error();
      return state;
    } catch (error) {
      if (error.code !== "ENOENT") throw Error("无法读取 AI 设置。");
      return { version: 1, active: "gpt", providers: {} };
    }
  }

  publicState(state) {
    const providers = {};
    for (const provider of Object.keys(defaults)) {
      const { secret, ...saved } = state.providers[provider] || {};
      providers[provider] = {
        ...defaults[provider],
        ...saved,
        hasKey: Boolean(secret),
      };
    }
    return {
      active: providerId(state.active),
      providers,
      instructions: instructionsFor(state.instructions),
    };
  }

  async get() {
    return this.publicState(await this.read());
  }

  write(change) {
    const work = this.writes.then(async () => {
      const state = await this.read();
      await change(state);
      try {
        await atomicJson(this.file, state);
      } catch {
        throw Error("无法保存 AI 设置。");
      }
      return this.publicState(state);
    });
    this.writes = work.catch(() => {});
    return work;
  }

  select(provider) {
    return this.write((state) => {
      state.active = providerId(provider);
    });
  }

  saveInstruction(id, value) {
    const saved = validateInstruction(id, value);
    return this.write((state) => {
      state.instructions ||= {};
      if (saved === null) delete state.instructions[id];
      else state.instructions[id] = saved;
    });
  }

  save(provider, input) {
    providerId(provider);
    const settings = config(provider, input);
    const key = keyInput(input.key);
    return this.write(async (state) => {
      const saved = state.providers[provider];
      this.checkHost(provider, saved, settings, key, input.clearKey);
      let secret = input.clearKey === true ? undefined : saved?.secret;
      if (key) {
        try {
          secret = (await this.secrets.encryptStringAsync(key)).toString(
            "base64",
          );
        } catch {
          throw Error("系统密钥保护不可用，API Key 未保存。");
        }
      }
      state.providers[provider] = { ...settings, secret };
    });
  }

  checkHost(provider, saved, settings, key, clear) {
    if (
      !key &&
      !clear &&
      saved?.secret &&
      new URL(endpoint(provider, saved.baseUrl)).origin !==
        new URL(endpoint(provider, settings.baseUrl)).origin
    )
      throw Error("API 主机已变更，请重新填写该主机的 API Key。");
  }

  async key(saved) {
    if (!saved?.secret)
      throw Error("请先在 AI 设置中填写并保存此模型的 API Key。");
    try {
      return (
        await this.secrets.decryptStringAsync(
          Buffer.from(saved.secret, "base64"),
        )
      ).result;
    } catch {
      throw Error("无法读取已保存的 API Key，请重新填写。");
    }
  }

  async test(provider, input) {
    providerId(provider);
    const settings = config(provider, input);
    const saved = (await this.read()).providers[provider];
    const key = keyInput(input.key);
    this.checkHost(provider, saved, settings, key, false);
    await callModel(
      this.fetchers[provider],
      provider,
      settings,
      key || (await this.key(saved)),
      { kind: "test", text: "请只回复 OK。" },
      instructionsFor(),
    );
    return true;
  }

  async send(provider, request, onText) {
    providerId(provider);
    if (!["chat", "reverse"].includes(request?.kind))
      throw Error("无效的助手请求。");
    const state = await this.read();
    const saved = state.providers[provider];
    if (!saved) throw Error("请先在 AI 设置中配置当前模型。");
    return callModel(
      this.fetchers[provider],
      provider,
      saved,
      await this.key(saved),
      request,
      instructionsFor(state.instructions),
      typeof request.id === "string" &&
        /^[0-9a-f-]{36}$/i.test(request.id) &&
        onText
        ? (text) => onText(request.id, text)
        : undefined,
    );
  }
}

module.exports = { Assistant, endpoint };
