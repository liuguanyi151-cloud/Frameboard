import { Icon } from "./Design";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  AssistantSettings,
  type Provider,
  type Settings,
} from "./AssistantSettings";
import "./assistant.css";

type FrameBadge = {
  sourceId: string;
  index: number;
  timecode: string;
  thumbnail: string;
};
export type AssistantFrame = FrameBadge & { image: string };
type Answer = {
  text?: string;
  sections?: { id: string; name: string; text: string }[];
  prompt?: string;
};
type Turn = {
  id: string;
  provider: Provider;
  kind: "chat" | "reverse";
  text: string;
  frame?: FrameBadge;
  answer?: Answer;
  partial?: string;
  error?: string;
};
const names = { gpt: "GPT", deepseek: "DeepSeek" };
const api = window.frameboard;
const failure = (error: unknown) =>
  error instanceof Error ? error.message : "操作未完成，请重试。";

export function useAssistant() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [reference, setReference] = useState<AssistantFrame | null>(null);
  const [operation, setOperation] = useState<
    "quote" | "chat" | "reverse" | null
  >(null);
  const [choosing, setChoosing] = useState(false);
  const [notice, setNotice] = useState("");
  const running = useRef(false);
  const selecting = useRef(false);
  const activeRequest = useRef<string | undefined>(undefined);
  const logPosition = useRef({ top: 0, follows: true });

  useEffect(() => {
    let active = true;
    api
      .assistantSettings()
      .then((value: Settings) => {
        if (active) setSettings(value);
      })
      .catch((error: unknown) => {
        if (active) setNotice(failure(error));
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(
    () =>
      api.onEvent((event: { type: string; id: string; text: string }) => {
        if (
          event.type !== "assistant-text" ||
          activeRequest.current !== event.id
        )
          return;
        setTurns((previous) =>
          previous.map((turn) =>
            turn.id === event.id && !turn.answer && !turn.error
              ? { ...turn, partial: event.text }
              : turn,
          ),
        );
      }),
    [],
  );

  const select = async (provider: Provider) => {
    if (selecting.current || settings?.active === provider) return;
    selecting.current = true;
    setChoosing(true);
    try {
      setSettings(await api.assistantSelect(provider));
      setNotice("");
    } finally {
      selecting.current = false;
      setChoosing(false);
    }
  };

  const run = async (
    kind: "quote" | "chat" | "reverse",
    getFrame: () => Promise<AssistantFrame>,
  ) => {
    if (running.current || (kind !== "quote" && selecting.current)) return;
    const provider = settings?.active;
    const config = provider && settings?.providers[provider];
    const text = draft.trim();
    if (kind !== "quote") {
      if (!provider || !config?.hasKey) {
        setNotice("请先打开 AI 设置，填写并保存当前模型的配置。");
        return;
      }
      if ((kind === "reverse" || reference) && !config.images) {
        setNotice("当前配置仅支持文字。请手动切换到支持图片的模型。");
        return;
      }
      if (kind === "chat" && !text) return;
    }
    running.current = true;
    setOperation(kind);
    setNotice("");
    let id: string | undefined;
    try {
      if (kind === "quote") {
        setReference(await getFrame());
        return;
      }
      const locked = kind === "reverse" ? await getFrame() : reference;
      let frame: FrameBadge | undefined;
      if (locked) {
        const { image: _image, ...badge } = locked;
        frame = badge;
      }
      id = crypto.randomUUID();
      activeRequest.current = id;
      const history =
        kind === "chat"
          ? turns
              .filter((turn) => turn.kind === "chat" && turn.answer?.text)
              .slice(-12)
              .flatMap((turn) => [
                { role: "user", text: turn.text },
                { role: "assistant", text: turn.answer!.text!.slice(0, 8000) },
              ])
          : [];
      setTurns((previous) => [
        ...previous,
        {
          id: id!,
          provider: provider!,
          kind,
          text: kind === "reverse" ? "逆推当前帧" : text,
          frame,
        },
      ]);
      if (kind === "chat") setDraft("");
      const answer: Answer = await api.assistantSend(provider, {
        id,
        kind,
        text,
        history,
        image: locked?.image,
      });
      setTurns((previous) =>
        previous.map((turn) =>
          turn.id === id ? { ...turn, answer, partial: undefined } : turn,
        ),
      );
    } catch (error) {
      if (kind === "chat" && id) setDraft((value) => value || draft);
      if (id)
        setTurns((previous) =>
          previous.map((turn) =>
            turn.id === id ? { ...turn, error: failure(error) } : turn,
          ),
        );
      else setNotice(failure(error));
    } finally {
      activeRequest.current = undefined;
      running.current = false;
      setOperation(null);
    }
  };

  return {
    settings,
    setSettings,
    turns,
    draft,
    setDraft,
    reference,
    setReference,
    operation,
    choosing,
    notice,
    select,
    logPosition,
    run,
  };
}

const AssistantMarkdown = lazy(() => import("./AssistantMarkdown"));
function MarkdownText({ text }: { text: string }) {
  return (
    <Suspense fallback={<p>{text}</p>}>
      <AssistantMarkdown text={text} />
    </Suspense>
  );
}

function FrameReference({ frame }: { frame: FrameBadge }) {
  return (
    <span
      className="assistant-reference"
      data-source-frame={frame.index}
      title={`时间码 ${frame.timecode} · 源帧 ${frame.index}`}
    >
      <img src={frame.thumbnail} alt="引用画面" />
      <time>{frame.timecode}</time>
    </span>
  );
}

export function AssistantPanel({
  assistant,
  getFrame,
  hasSource,
}: {
  assistant: ReturnType<typeof useAssistant>;
  getFrame: () => Promise<AssistantFrame>;
  hasSource: boolean;
}) {
  const {
    settings,
    setSettings,
    turns,
    draft,
    setDraft,
    reference,
    setReference,
    operation,
    choosing,
    notice,
    select,
    run,
    logPosition,
  } = assistant;
  const [showSettings, setShowSettings] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const canSend = !!draft.trim() && !operation && !choosing;
  const log = useRef<HTMLDivElement>(null);
  const logContent = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = log.current;
    if (!element) return;
    element.scrollTop = logPosition.current.follows
      ? element.scrollHeight
      : logPosition.current.top;
    const resize = new ResizeObserver(() => {
      if (logPosition.current.follows) element.scrollTop = element.scrollHeight;
    });
    resize.observe(element);
    if (logContent.current) resize.observe(logContent.current);
    return () => resize.disconnect();
  }, [logPosition]);
  useLayoutEffect(() => {
    if (log.current && logPosition.current.follows)
      log.current.scrollTop = log.current.scrollHeight;
  }, [turns, logPosition]);
  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(""), 1800);
    return () => clearTimeout(timer);
  }, [copyStatus]);
  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus(`${label}已复制`);
    } catch {
      setCopyStatus("剪贴板不可用，请选中文本复制。");
    }
  };
  return (
    <section
      className="assistant-panel"
      aria-label="AI 拉片助手"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="assistant-heading video-drawer-heading">
        <h2>AI 拉片助手</h2>
        <button
          type="button"
          title="设置供应商与助手指令"
          onClick={() => setShowSettings(true)}
        >
          <Icon name="settings" />
          设置
        </button>
      </div>
      <div
        className="assistant-log"
        role="log"
        aria-label="聊天记录"
        ref={log}
        tabIndex={0}
        onScroll={(e) => {
          const element = e.currentTarget;
          logPosition.current = {
            top: element.scrollTop,
            follows:
              element.scrollHeight - element.clientHeight - element.scrollTop <=
              32,
          };
        }}
      >
        <div className="assistant-log-content" ref={logContent}>
          {!turns.length && (
            <div className="assistant-intro">
              <Icon name="assistant" />
              <strong>从一个镜头开始</strong>
              <p>直接提问，或引用当前帧，分析构图、光线与镜头语言。</p>
              <small>
                仅在发起请求时，问题与引用的画面才会发送给所选供应商。
              </small>
            </div>
          )}
          {turns.map((turn) => (
            <article key={turn.id} className="assistant-turn">
              <div className="assistant-question">
                <strong>你</strong>
                <span>{turn.text}</span>
                {turn.frame && <FrameReference frame={turn.frame} />}
              </div>
              <div className="assistant-answer">
                <div className="assistant-message-meta">
                  <strong>{names[turn.provider]}</strong>
                  {turn.answer?.text && (
                    <button
                      type="button"
                      onClick={() => void copy(turn.answer!.text!, "回复")}
                    >
                      复制回复
                    </button>
                  )}
                </div>
                {turn.answer?.sections ? (
                  <>
                    {turn.answer.sections.map((section) => (
                      <section key={section.id}>
                        <h3>{section.name}</h3>
                        <MarkdownText text={section.text} />
                      </section>
                    ))}
                    {turn.answer.prompt && (
                      <button
                        type="button"
                        onClick={() =>
                          void copy(turn.answer!.prompt!, "提示词")
                        }
                      >
                        复制提示词
                      </button>
                    )}
                  </>
                ) : (
                  (turn.answer?.text || turn.partial) && (
                    <MarkdownText text={(turn.answer?.text || turn.partial)!} />
                  )
                )}
                {turn.error ? (
                  <p role="alert">{turn.error}</p>
                ) : (
                  !turn.answer && (
                    <p className="assistant-generating" role="status">
                      {turn.partial ? "正在生成…" : "正在等待回复…"}
                    </p>
                  )
                )}
              </div>
            </article>
          ))}
        </div>
      </div>
      <form
        className="assistant-compose"
        onSubmit={(e) => {
          e.preventDefault();
          setCopyStatus("");
          void run("chat", getFrame);
        }}
      >
        {reference && (
          <div className="assistant-attachment">
            <FrameReference frame={reference} />
            <button type="button" onClick={() => setReference(null)}>
              移除
            </button>
          </div>
        )}
        <textarea
          aria-label="拉片问题"
          aria-description="Enter 发送，Shift+Enter 换行"
          placeholder="输入拉片问题…"
          rows={2}
          value={draft}
          maxLength={6000}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key !== "Enter" ||
              e.shiftKey ||
              e.nativeEvent.isComposing ||
              e.nativeEvent.keyCode === 229
            )
              return;
            e.preventDefault();
            if (!e.repeat && canSend) e.currentTarget.form?.requestSubmit();
          }}
        />
        <div className="assistant-actions">
          <button
            type="button"
            title={reference ? "替换为当前帧" : "引用当前帧"}
            disabled={!hasSource || !!operation}
            onClick={() => {
              setCopyStatus("");
              void run("quote", getFrame);
            }}
          >
            <Icon name="image" />
            {reference ? "替换引用帧" : "引用当前帧"}
          </button>
          <button
            type="button"
            className="accent"
            disabled={!hasSource || !!operation || choosing}
            onClick={() => {
              setCopyStatus("");
              void run("reverse", getFrame);
            }}
          >
            <Icon name="capture" />
            逆推当前帧
          </button>
          <button
            className="primary"
            aria-label="发送"
            title="发送 · Enter"
            disabled={!canSend}
          >
            <Icon name="send" />
          </button>
        </div>
        {(notice ||
          operation === "quote" ||
          operation === "reverse" ||
          copyStatus) && (
          <small
            className="assistant-status"
            role={notice ? "alert" : "status"}
          >
            {notice ||
              copyStatus ||
              (operation === "quote"
                ? "正在锁定引用画面…"
                : operation === "reverse"
                  ? "正在逆推当前画面…"
                  : "")}
          </small>
        )}
      </form>
      {showSettings && (
        <AssistantSettings
          settings={settings}
          choosing={choosing}
          onSelect={select}
          onSave={setSettings}
          onClose={() => setShowSettings(false)}
        />
      )}
    </section>
  );
}
