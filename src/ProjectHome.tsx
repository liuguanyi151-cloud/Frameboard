import { Icon } from "./Design";
import React, { useEffect, useState } from "react";
import "./project-home.css";
const api = window.frameboard;
export function ProjectHome({
  onOpen,
  onImport,
  onAccept,
  onError,
  onResume,
  hasProject,
}: {
  onOpen: () => void;
  onImport: () => void;
  onAccept: (r: any) => Promise<void>;
  onError: (s: string) => void;
  onResume: () => void;
  hasProject: boolean;
}) {
  const [data, setData] = useState<{ recent: any[]; recoveries: any[] }>({
      recent: [],
      recoveries: [],
    }),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [deferred, setDeferred] = useState(false);
  async function refresh() {
    try {
      setData(await api.homeData());
    } catch (e) {
      onError(String(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function action(fn: () => Promise<any>, accept = false) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fn();
      if (accept && r) await onAccept(r);
      await refresh();
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="project-home">
      <section className="home-welcome">
        <svg className="home-sequence" viewBox="0 0 480 200" aria-hidden="true">
          <defs>
            <linearGradient id="dusk" x2="0" y2="1">
              <stop stopColor="#433948" />
              <stop offset=".56" stopColor="#e48b54" />
              <stop offset="1" stopColor="#ffd392" />
            </linearGradient>
            <clipPath id="still"><rect width="232" height="130" rx="5" /></clipPath>
            <g id="hills" clipPath="url(#still)">
              <rect width="232" height="130" fill="url(#dusk)" />
              <circle cx="152" cy="67" r="31" fill="#ffe3a3" />
              <path fill="#ab5c45" d="M0 61 37 70 58 62 89 74 105 70 139 81 179 69 205 73 232 64V130H0Z" />
              <path fill="#713f3b" d="M0 75 33 68 67 76 77 75 139 92 159 85 181 81 205 68 232 60V130H0Z" />
              <path fill="#412f35" d="M0 63 19 70 87 94 108 98 140 94 188 85 232 76V130H0Z" />
              <path fill="#211f29" d="M0 92 24 96 53 105 80 106 102 112 143 103 171 99 207 83 232 79V130H0Z" />
              <path fill="#11141b" d="M0 83 24 94 35 94 58 105 114 117 142 119 194 110 232 103V130H0Z" />
            </g>
          </defs>
          <g transform="translate(15 58) scale(.64)" opacity=".3"><use href="#hills" /></g>
          <g transform="translate(83 47) scale(.82)" opacity=".62"><use href="#hills" /></g>
          <g transform="translate(164 35)">
            <use href="#hills" />
            <path stroke="#fff9" fill="none" d="M11 25V11H25 M207 11H221V25 M11 105V119H25 M207 119H221V105 M110 65H122 M116 59V71" />
          </g>
          <path stroke="currentColor" opacity=".36" strokeDasharray="2 8" strokeWidth="4" d="M15 19H480M15 181H480" />
          <path stroke="currentColor" d="M418 15V185" />
          <path fill="currentColor" d="M412 12H424L418 22Z" />
        </svg>
        <span className="home-eyebrow">镜序　/　FRAMEBOARD</span>
        <h1>项目工作台</h1>
        <p>导入视频开始抽帧，或打开本机的故事版项目。</p>
        <div className="home-actions">
          <button className="primary" disabled={busy} onClick={onImport}>
            <Icon name="plus" />
            导入视频
          </button>
          <button disabled={busy} onClick={onOpen}>
            <Icon name="folder" />
            打开项目…
          </button>
          {hasProject && <button onClick={onResume}>返回当前项目</button>}
        </div>
      </section>
      {loading && <p role="status">正在读取项目记录…</p>}
      {data.recoveries.length > 0 && (
        <section className="recovery-section">
          <div className="section-title">
            <h2>待恢复项目 · {data.recoveries.length}</h2>
            <button onClick={() => setDeferred(!deferred)}>
              {deferred ? "显示恢复记录" : "暂不处理"}
            </button>
          </div>
          <p>这是独立恢复副本。恢复后请手动另存项目。</p>
          {!deferred &&
            data.recoveries.map((r) => (
              <article className="recovery-row" key={r.id}>
                <div>
                  <strong>{r.title}</strong>
                  <small>
                    {r.updated
                      ? new Date(r.updated).toLocaleString()
                      : "记录不可读"}{" "}
                    · {r.projectPath || "尚未手动保存"}
                  </small>
                </div>
                <button
                  className="primary"
                  disabled={busy || r.unavailable}
                  onClick={() =>
                    void action(() => api.restoreRecovery(r.id), true)
                  }
                >
                  恢复
                </button>
                <button
                  disabled={busy}
                  onClick={() => void action(() => api.removeRecovery(r.id))}
                >
                  删除恢复记录
                </button>
              </article>
            ))}
        </section>
      )}
      <section>
        <div className="section-title">
          <h2>最近项目</h2>
          <button disabled={busy} onClick={() => void refresh()}>
            <Icon name="refresh" />
            刷新
          </button>
        </div>
        {!loading && !data.recent.length && (
          <div className="home-empty">
            <Icon name="folder" />
            打开或保存项目后，可在这里继续工作。
          </div>
        )}
        <div className="recent-grid">
          {data.recent.map((r) => (
            <article className="recent-card" key={r.id}>
              <button
                className="recent-open"
                disabled={busy || !r.available}
                onClick={() => void action(() => api.openRecent(r.id), true)}
              >
                {r.thumbUrl ? (
                  <img src={r.thumbUrl} alt="项目画面" loading="lazy" />
                ) : (
                  <div className="recent-placeholder">Frameboard</div>
                )}
                <strong title={r.title}>{r.title}</strong>
              </button>
              <small title={r.path}>{r.path}</small>
              <small className="recent-meta" data-ready={r.available && r.sourceAvailable}>
                {new Date(r.updated).toLocaleString()} ·{" "}
                {!r.available
                  ? "项目文件缺失"
                  : r.sourceAvailable
                    ? "源视频可用"
                    : "源视频缺失或未关联"}
              </small>
              <div className="home-actions">
                {!r.available && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void action(() => api.relocateRecent(r.id), true)
                    }
                  >
                    重新选择位置…
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() => void action(() => api.removeRecent(r.id))}
                >
                  移除记录
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
export function BundleDialog({
  project,
  onClose,
  onDone,
  onError,
}: {
  project: any;
  onClose: () => void;
  onDone: (r: any) => void;
  onError: (s: string) => void;
}) {
  const [include, setInclude] = useState(false),
    [estimate, setEstimate] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setEstimate(null);
    setError("");
    api.estimateBundle(project, include).then(
      (r: any) => {
        if (active) setEstimate(r);
      },
      (e: Error) => {
        if (active) setError(e.message);
      },
    );
    return () => {
      active = false;
    };
  }, [project, include]);
  return (
    <div className="modal-backdrop">
      <section
        className="modal bundle-dialog"
        role="dialog"
        aria-label="打包项目"
      >
        <h2>打包项目文件夹</h2>
        <p>收集当前编排、原图和缩略图，不覆盖当前项目。</p>
        <label>
          <input
            type="checkbox"
            checked={include}
            disabled={
              busy ||
              !project.sources?.length ||
              project.sources.some((s: any) => !s.available)
            }
            onChange={(e) => setInclude(e.target.checked)}
          />{" "}
          包含全部源视频
        </label>
        <p className="hint">
          {include
            ? "源视频将复制并校验，整个文件夹移动后仍可继续抽帧。"
            : "源视频仍依赖原位置。已有图片和故事版可以离线编辑、导出。"}
        </p>
        <p role="status">
          {error ||
            (estimate
              ? `预计 ${estimate.files} 个数据文件 · ${(estimate.bytes / 1048576).toFixed(1)} MiB（另含说明文件）`
              : "正在检查必要资产…")}
        </p>
        {busy && <p>正在复制并校验文件，可在底部任务栏取消。</p>}
        <div className="modal-actions">
          <button disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            className="primary"
            disabled={busy || !estimate || !!error}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api.bundleProject(project, include);
                if (r) {
                  onDone(r);
                  onClose();
                }
              } catch (e) {
                onError(String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            选择目标文件夹并打包
          </button>
        </div>
        {busy && (
          <button onClick={() => void api.cancel()}>取消打包任务</button>
        )}
      </section>
    </div>
  );
}
