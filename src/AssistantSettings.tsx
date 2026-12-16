import { useEffect, useRef, useState } from "react";

export type Provider = "gpt" | "deepseek";
type Config = {
  baseUrl: string;
  model: string;
  images: boolean;
  hasKey: boolean;
};
type ReverseField = { title: string; instruction: string; prompt: boolean };
type Instructions = { role: string; image: string; reverse: ReverseField[] };
export type Settings = {
  active: Provider;
  providers: Record<Provider, Config>;
  instructions: Instructions;
};
const api = window.frameboard;
const labels = {
  role: "角色与回答风格",
  image: "图片分析指令",
  reverse: "一键逆推模板",
};
const providers = { gpt: "云渡 GPT", deepseek: "DeepSeek" } as const;
const failure = (error: unknown) =>
  error instanceof Error ? error.message : "操作未完成，请重试。";

export function AssistantSettings({
  settings,
  choosing,
  onSelect,
  onSave,
  onClose,
}: {
  settings: Settings | null;
  choosing: boolean;
  onSelect: (provider: Provider) => Promise<void>;
  onSave: (settings: Settings) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<"models" | "instructions">("models");
  const [provider, setProvider] = useState<Provider>(settings?.active || "gpt");
  const [selectError, setSelectError] = useState("");
  const [editor, setEditor] = useState<keyof Instructions>("role");
  useEffect(() => {
    dialog.current?.showModal();
    return api.onEvent((event: { type: string; dialog?: unknown }) => {
      if (event.type === "dialog" && event.dialog) dialog.current?.close();
    });
  }, []);
  const select = async (id: Provider) => {
    setSelectError("");
    try {
      await onSelect(id);
      setProvider(id);
    } catch (error) {
      setSelectError(failure(error));
    }
  };
  return (
    <dialog
      ref={dialog}
      className="modal assistant-settings"
      aria-labelledby="assistant-settings-title"
      onClose={onClose}
    >
      <div className="assistant-heading">
        <h2 id="assistant-settings-title">AI 拉片助手设置</h2>
        <button
          type="button"
          aria-label="关闭 AI 设置"
          onClick={() => dialog.current?.close()}
        >
          关闭
        </button>
      </div>
      <div
        className="assistant-setting-tabs"
        role="group"
        aria-label="设置类别"
      >
        <button
          type="button"
          aria-pressed={tab === "models"}
          onClick={() => setTab("models")}
        >
          模型配置
        </button>
        <button
          type="button"
          aria-pressed={tab === "instructions"}
          onClick={() => setTab("instructions")}
        >
          助手指令
        </button>
      </div>
      {settings ? (
        <>
          <section hidden={tab !== "models"}>
            <label className="assistant-active-provider">
              当前供应商
              <select
                value={settings.active}
                disabled={choosing}
                onChange={(e) => void select(e.target.value as Provider)}
              >
                <option value="gpt">云渡 GPT</option>
                <option value="deepseek">DeepSeek</option>
              </select>
            </label>
            {selectError && <p role="alert">{selectError}</p>}
            <div
              className="assistant-setting-tabs"
              role="group"
              aria-label="编辑模型配置"
            >
              {(Object.keys(providers) as Provider[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={provider === id}
                  onClick={() => setProvider(id)}
                >
                  {providers[id]}
                </button>
              ))}
            </div>
            <ProviderSettings
              key={provider}
              provider={provider}
              config={settings.providers[provider]}
              onSave={onSave}
            />
          </section>
          <section hidden={tab !== "instructions"}>
            <div
              className="assistant-setting-tabs assistant-instruction-tabs"
              role="group"
              aria-label="指令类别"
            >
              {(Object.keys(labels) as (keyof Instructions)[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={editor === id}
                  onClick={() => setEditor(id)}
                >
                  {labels[id]}
                </button>
              ))}
            </div>
            {(Object.keys(labels) as (keyof Instructions)[]).map((id) => (
              <div key={id} hidden={editor !== id}>
                <InstructionEditor
                  id={id}
                  value={settings.instructions[id]}
                  onSave={onSave}
                />
              </div>
            ))}
          </section>
        </>
      ) : (
        <p>AI 设置尚未加载，请重启软件后重试。</p>
      )}
    </dialog>
  );
}

function InstructionEditor({
  id,
  value,
  onSave,
}: {
  id: keyof Instructions;
  value: string | ReverseField[];
  onSave: (settings: Settings) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const pending = useRef(false);
  const save = async (next: typeof draft | null) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const updated: Settings = await api.assistantSaveInstruction(id, next);
      onSave(updated);
      setDraft(updated.instructions[id]);
      setStatus({
        text: next === null ? "已恢复默认。" : "已保存，下次请求生效。",
      });
    } catch (error) {
      setStatus({ text: failure(error), error: true });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <form
      className="assistant-config"
      onSubmit={(e) => {
        e.preventDefault();
        void save(draft);
      }}
    >
      {typeof draft === "string" ? (
        <label>
          {labels[id]}
          <textarea
            aria-label={labels[id]}
            value={draft}
            rows={7}
            maxLength={6000}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
      ) : (
        <ReverseTemplate fields={draft} disabled={busy} onChange={setDraft} />
      )}
      {status && (
        <p
          className="assistant-settings-status"
          role={status.error ? "alert" : "status"}
        >
          {status.text}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" disabled={busy} onClick={() => void save(null)}>
          恢复默认
        </button>
        <button className="primary" disabled={busy}>
          保存此项
        </button>
      </div>
    </form>
  );
}

function ReverseTemplate({
  fields,
  disabled,
  onChange,
}: {
  fields: ReverseField[];
  disabled: boolean;
  onChange: (fields: ReverseField[]) => void;
}) {
  const edit = (index: number, change: Partial<ReverseField>) =>
    onChange(
      fields.map((field, i) => (i === index ? { ...field, ...change } : field)),
    );
  const move = (index: number, delta: number) => {
    const next = [...fields];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };
  return (
    <>
      <small>
        字段按下列顺序显示。带有「可复制提示词」标记的字段可改标题，也可移动位置。
      </small>
      {fields.map((field, index) => (
        <fieldset
          className="assistant-template-field"
          key={index}
          disabled={disabled}
        >
          <legend>
            {field.prompt ? "可复制提示词" : `分析字段 ${index + 1}`}
          </legend>
          <label>
            字段标题
            <input
              aria-label={`字段标题 ${index + 1}`}
              value={field.title}
              maxLength={80}
              onChange={(e) => edit(index, { title: e.target.value })}
            />
          </label>
          <label>
            字段说明
            <textarea
              aria-label={`字段说明 ${index + 1}`}
              rows={2}
              value={field.instruction}
              maxLength={2000}
              onChange={(e) => edit(index, { instruction: e.target.value })}
            />
          </label>
          <div className="assistant-template-actions">
            <button
              type="button"
              aria-label={`上移字段 ${index + 1}`}
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              上移
            </button>
            <button
              type="button"
              aria-label={`下移字段 ${index + 1}`}
              disabled={index === fields.length - 1}
              onClick={() => move(index, 1)}
            >
              下移
            </button>
            {!field.prompt && (
              <button
                type="button"
                aria-label={`移除字段 ${index + 1}`}
                onClick={() => onChange(fields.filter((_, i) => index !== i))}
              >
                移除
              </button>
            )}
          </div>
        </fieldset>
      ))}
      <button
        className="assistant-add-field"
        type="button"
        disabled={disabled || fields.length >= 8}
        onClick={() =>
          onChange([...fields, { title: "", instruction: "", prompt: false }])
        }
      >
        添加字段
      </button>
    </>
  );
}

function ProviderSettings({
  provider,
  config,
  onSave,
}: {
  provider: Provider;
  config: Config;
  onSave: (settings: Settings) => void;
}) {
  const [draft, setDraft] = useState(config);
  const [key, setKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState(false);
  const inFlight = useRef(false);
  const submit = async (action: "test" | "save") => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(action);
    setStatus("");
    setError(false);
    try {
      const input = {
        baseUrl: draft.baseUrl,
        model: draft.model,
        images: draft.images,
        key,
        clearKey,
      };
      if (action === "test") {
        await api.assistantTest(provider, input);
        setStatus("文字连接正常。请发送一张实际引用画面测试图片输入。");
      } else {
        const updated = await api.assistantSave(provider, input);
        onSave(updated);
        setDraft(updated.providers[provider]);
        setKey("");
        setClearKey(false);
        setStatus("配置已保存。");
      }
    } catch (reason) {
      setStatus(failure(reason));
      setError(true);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };
  return (
    <form
      className="assistant-config"
      onSubmit={(e) => {
        e.preventDefault();
        void submit("save");
      }}
    >
      <label>
        Base URL
        <input
          autoComplete="off"
          value={draft.baseUrl}
          maxLength={1024}
          placeholder="填入供应商提供的 API 地址"
          onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
        />
      </label>
      <label>
        模型 ID
        <input
          autoComplete="off"
          value={draft.model}
          maxLength={160}
          onChange={(e) => setDraft({ ...draft, model: e.target.value })}
        />
      </label>
      <label>
        API Key
        <input
          type="password"
          autoComplete="new-password"
          value={key}
          maxLength={2048}
          placeholder={draft.hasKey ? "已保存，留空沿用" : "输入 API Key"}
          onChange={(e) => {
            setKey(e.target.value);
            setClearKey(false);
          }}
        />
      </label>
      {draft.hasKey && (
        <label className="assistant-clear-key">
          <input
            type="checkbox"
            checked={clearKey}
            onChange={(e) => {
              setClearKey(e.target.checked);
              if (e.target.checked) setKey("");
            }}
          />
          保存时清除已存 Key
        </label>
      )}
      <label>
        输入模式
        <select
          value={draft.images ? "image" : "text"}
          onChange={(e) =>
            setDraft({ ...draft, images: e.target.value === "image" })
          }
        >
          <option value="image">文字与图片</option>
          <option value="text">仅文字</option>
        </select>
      </label>
      <small>更改配置后点保存。测试连接只发送一条文字测试消息。</small>
      {(status || busy) && (
        <p
          className="assistant-settings-status"
          role={error ? "alert" : "status"}
        >
          {status || (busy === "test" ? "正在测试连接…" : "正在保存…")}
        </p>
      )}
      <div className="modal-actions">
        <button
          type="button"
          disabled={!!busy || clearKey}
          onClick={() => void submit("test")}
        >
          测试连接
        </button>
        <button className="primary" disabled={!!busy}>
          保存
        </button>
      </div>
    </form>
  );
}
