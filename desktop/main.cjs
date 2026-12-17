const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  protocol,
  net,
  shell,
  Menu,
  safeStorage,
  session,
} = require("electron");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  { pathToFileURL } = require("node:url");
const media = require("./media.cjs"),
  shotCuts = require("./shot-cuts.cjs"),
  { Playback } = require("./playback.cjs"),
  { fileResponse } = require("./file-response.cjs"),
  core = require("./core.cjs"),
  { render, uniqueFile, safe } = require("./render.cjs"),
  sharp = require("sharp");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "frameasset",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
      bypassCSP: false,
    },
  },
]);
let win,
  cache,
  current = core.project(),
  frames = [],
  dirty = false,
  projectPath = null,
  task = null;
let playback, library, assistant;
let saving = false;
const multi = require("./multi-source.cjs");
const { verifiedSources } = require("./source-verification.cjs");
let migrationSaveAs = false,
  switchSerial = 0,
  switchChain = Promise.resolve(),
  hashChain = Promise.resolve();
const hashing = new Map();
let thumbnailChain = Promise.resolve();
function queueThumbnail(source, projectId = current.id) {
  thumbnailChain = thumbnailChain
    .catch(() => {})
    .then(async () => {
      if (projectId !== current.id || !source.available) return;
      const file = path.join(cache, source.id + "-source.jpg");
      try {
        await media.run("ffmpeg", [
          "-v",
          "error",
          "-nostdin",
          "-threads",
          "1",
          "-i",
          source.path,
          "-map",
          "0:" + source.stream,
          "-frames:v",
          "1",
          "-vf",
          "scale=" +
            Math.max(
              1,
              Math.round(160 * Math.min(1, source.width / source.height)),
            ) +
            ":" +
            Math.max(
              1,
              Math.round(160 * Math.min(1, source.height / source.width)),
            ) +
            ",setsar=1",
          "-threads",
          "1",
          "-y",
          file,
        ]);
        if (projectId === current.id)
          emit({
            type: "sourceThumbnail",
            projectId,
            sourceId: source.id,
            url: url(file),
          });
      } catch {}
    });
}

function queueHash(source, projectId = current.id) {
  if (hashing.has(projectId + source.id))
    return hashing.get(projectId + source.id);
  source.hashState = "loading";
  const job = hashChain
    .catch(() => {})
    .then(async () => {
      if (current.id !== projectId) return;
      try {
        const { hash } = await verifiedSources.verify(source.path);
        if (source.hash && source.hash !== hash)
          throw Error("源视频内容已变化：" + source.name);
        if (current.id === projectId) {
          multi.mergeSource(current, {
            id: source.id,
            hash,
            hashState: "ready",
          });
          emit({
            type: "sourceMetadata",
            projectId,
            source: current.sources.find((s) => s.id === source.id),
          });
        }
      } catch (e) {
        if (current.id === projectId) {
          multi.mergeSource(current, {
            id: source.id,
            hashState: "error",
            available: false,
            preparationError: e.message,
          });
          emit({
            type: "sourceMetadata",
            projectId,
            source: current.sources.find((s) => s.id === source.id),
          });
        }
        throw e;
      }
    });
  hashChain = job;
  hashing.set(projectId + source.id, job);
  job.finally(() => hashing.delete(projectId + source.id)).catch(() => {});
  return job;
}
async function verifySources(p) {
  if (p.source && playback.source?.id === p.source.id) {
    await playback.identityReady;
    const identity = await verifiedSources.verify(p.source.path);
    if (playback.source.hash !== identity.hash)
      throw Error("源视频内容已变化，请重新导入");
    multi.mergeSource(p, {
      ...playback.source,
      range: p.range,
      position: p.source.position,
    });
  }
  for (const source of p.sources) {
    if (!source.available) continue;
    if (source.hashState !== "ready" || !source.hash) {
      await queueHash(source);
      const live = current.sources.find((s) => s.id === source.id);
      if (live) multi.mergeSource(p, live);
      if (!live?.hash || live.hashState !== "ready")
        throw Error("素材指纹未验证：" + source.name);
    }
  }
}

let projectRevision = 0;
const { Dialogs } = require("./dialogs.cjs");
const confirmations = new Dialogs({
  emit,
  context: () => `${current.id}:${projectRevision}`,
  fallback: (options) =>
    dialog.showMessageBox(win, {
      type: options.type === "error" ? "error" : "question",
      title: "镜序 Frameboard",
      message: options.message,
      detail: options.detail || "",
      buttons: options.buttons,
      defaultId: options.defaultId,
      cancelId: options.cancelId,
      noLink: true,
    }),
});
const messageBox = (_window, options) => confirmations.ask(options);
handle("dialogReady", () => {
  confirmations.ready = true;
  return true;
});
handle("dialogShown", (id) => confirmations.shown(id));
handle("dialogReply", (id, response) => confirmations.reply(id, response));
const store = require("./project-store.cjs");
const { ProjectLibrary } = require("./project-library.cjs");
const remember = () =>
  library
    .remember(current, projectPath)
    .catch((e) =>
      emit({ type: "notice", message: "最近项目记录更新失败：" + e.message }),
    );
function scheduleRecovery() {
  if (library && dirty) library.schedule(current, projectPath);
}

const { windowTitle } = require("./window-state.cjs");
function shellState() {
  return {
    type: "window",
    title: windowTitle(
      current,
      dirty,
      !!(projectPath || current.source || dirty),
    ),
    dirty,
    focused: win?.isFocused() ?? true,
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
  };
}
function syncWindow() {
  if (win && !win.isDestroyed()) {
    const state = shellState();
    win.setTitle(state.title);
    emit(state);
  }
}
handle("windowInfo", () => shellState());
handle("closeWindow", () => {
  setImmediate(() => win.close());
  return true;
});
handle("openUsage", async () => {
  const file = path.join(
    app.isPackaged ? process.resourcesPath : path.join(__dirname, ".."),
    "docs",
    "使用说明.html",
  );
  const error = await shell.openPath(file);
  if (error) throw Error(error);
  return true;
});

const { formatTimecode, parseTimecode } = require("./timecode.mjs");
const allowed = new Map(),
  fileTokens = new Map();
function url(file) {
  let id = fileTokens.get(file);
  if (!id) {
    id = core.uid();
    allowed.set(id, file);
    fileTokens.set(file, id);
  }
  return "frameasset://local/" + id;
}
function asset(a) {
  return {
    ...a,
    sourceName: current.sources.find((s) => s.id === a.sourceId)?.name,
    url: url(a.file),
    thumbUrl: url(a.thumb),
  };
}
function view(p) {
  return {
    ...p,
    sources: p.sources.map((s) => ({
      ...s,
      url: s.available ? url(s.path) : null,
    })),
    assets: p.assets.map(asset),
    source: p.source
      ? { ...p.source, url: p.source.available ? url(p.source.path) : null }
      : null,
  };
}
const progressGate = new (require("./progress-gate.cjs").ProgressGate)();
function emit(e) {
  if (!progressGate.accept(e)) return;
  if (win && !win.isDestroyed()) win.webContents.send("fb:event", e);
}
async function log(e) {
  await fs
    .appendFile(
      path.join(app.getPath("userData"), "errors.log"),
      `${new Date().toISOString()} ${e.stack || e}\n`,
    )
    .catch(() => {});
}
function handle(name, fn, logErrors = true) {
  ipcMain.handle("fb:" + name, async (event, ...args) => {
    try {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame
      )
        throw Error("无效调用");
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      if (logErrors) await log(e);
      return { ok: false, error: e.message };
    }
  });
}
async function idle() {
  if (task) throw Error("请先等待或取消当前后台任务");
  if (saving) throw Error("正在保存项目，请稍候再执行此操作");
}
async function start(label, work) {
  await idle();
  const controller = new AbortController(),
    id = core.uid();
  let finished;
  const done = new Promise((resolve) => (finished = resolve));
  task = { id, controller, done };
  emit({ type: "task", id, label, done: 0, total: 0, running: true });
  try {
    return await work(controller.signal, id);
  } finally {
    task = null;
    finished();
    emit({ type: "task", id, label: "就绪", running: false });
  }
}
function update(p) {
  core.validate(p);
  projectRevision++;
  const prior = current;
  // IPC has already detached renderer payloads. Internal callers pass an owned
  // project; copying its media indexes again only blocks the main process.
  current = p;
  for (const source of current.sources) {
    const old =
      prior.id === current.id
        ? prior.sources.find((s) => s.id === source.id)
        : null;
    if (old?.hash) source.hash = old.hash;
    if (old?.hashState === "ready") source.hashState = "ready";
  }
  if (current.source && playback?.source?.id === current.source.id)
    multi.mergeSource(current, {
      ...playback.source,
      range: current.range,
      position: current.source.position,
    });
  dirty = true;
  syncWindow();
  scheduleRecovery();
}
async function pickVideo(multiple = false) {
  const r = await dialog.showOpenDialog(win, {
    title: "选择源视频",
    filters: [
      { name: "视频", extensions: ["mp4", "mov", "mkv", "webm", "avi", "m4v"] },
      { name: "全部文件", extensions: ["*"] },
    ],
    properties: multiple ? ["openFile", "multiSelections"] : ["openFile"],
  });
  return r.canceled ? null : multiple ? r.filePaths : r.filePaths[0];
}
async function unsaved() {
  if (!dirty) return true;
  const r = await messageBox(win, {
    type: "question",
    message: "保存对当前项目的修改？",
    detail: `${current.title || "未命名项目"}\n保存后继续；选择“不保存”将放弃本次修改。`,
    buttons: ["保存", "不保存", "取消"],
    order: [1, 2, 0],
    dangerIds: [1],
    holdIds: [0],
    defaultId: 0,
    cancelId: 2,
  });
  if (r.response === 2) return false;
  if (r.response === 0) {
    try {
      return Boolean(await save(current, false));
    } catch (error) {
      confirmations.release(r.id);
      await messageBox(win, {
        type: "error",
        message: "保存失败，项目保持打开",
        detail: error.message,
      });
      return false;
    } finally {
      confirmations.release(r.id);
    }
  }
  await library.clear(current, projectPath);
  return true;
}
async function loadIndex(source, signal, id) {
  const indexed = await media.index(source, signal, (n) =>
    emit({
      type: "task",
      id,
      label: `建立帧索引 · ${n} 帧`,
      running: true,
      done: n,
      total: 0,
    }),
  );
  await fs.writeFile(
    path.join(cache, source.id + "-index.json"),
    JSON.stringify(indexed),
  );
  emit({
    type: "task",
    id,
    label: "验证源文件指纹",
    running: true,
    done: 0,
    total: 0,
  });
  source.hash = await media.hash(source.path, signal);
  frames = indexed;
}
async function save(p, saveAs) {
  await idle();
  if (saving) throw Error("正在保存项目，请稍候再执行此操作");
  saving = true;
  try {
    const previouslyDirty = dirty;
    core.validate(p);
    update(p);
    const savingRevision = projectRevision,
      savingProject = current.id;
    emit({ type: "notice", message: "正在验证项目素材指纹…" });
    await verifySources(p);
    let target = projectPath;
    if (!target || saveAs || migrationSaveAs) {
      const r = await dialog.showSaveDialog(win, {
        title: "保存项目（请与同名资产目录一起移动）",
        defaultPath:
          safe(p.title) + (migrationSaveAs ? "-多素材版" : "") + ".frameboard",
        filters: [{ name: "Frameboard 项目", extensions: ["frameboard"] }],
      });
      if (r.canceled) {
        dirty = projectRevision === savingRevision ? previouslyDirty : dirty;
        if (!dirty) await library.clear(current, projectPath);
        syncWindow();
        return null;
      }
      target = r.filePath;
    }
    const recoveryPath = projectPath;
    await store.writeProject(target, p, { backup: true });
    if (current.id !== savingProject) return target;
    await library.clear(current, recoveryPath);
    projectPath = target;
    migrationSaveAs = false;
    dirty = projectRevision !== savingRevision;
    syncWindow();
    if (dirty) scheduleRecovery();
    await remember();
    return target;
  } finally {
    saving = false;
  }
}
async function appendVideos(p, files) {
  await idle();
  files = files || (await pickVideo(true));
  if (!files) return null;
  if (p) update(p);
  if (typeof files === "string") files = [files];
  if (!Array.isArray(files) || files.some((f) => typeof f !== "string"))
    throw Error("无效素材路径");
  const errors = [],
    added = [];
  const hadSource = !!current.source;
  await start("导入视频素材", async () => {
    for (const file of files) {
      if (
        current.sources.some(
          (s) =>
            path.resolve(s.path).toLowerCase() ===
            path.resolve(file).toLowerCase(),
        )
      )
        continue;
      try {
        const source = await media.probe(file);
        source.range = [0, source.duration];
        source.position = 0;
        current.sources.push(source);
        added.push(source);
      } catch (e) {
        errors.push(path.basename(file) + "：" + e.message);
      }
    }
  });
  if (!hadSource && added.length) {
    current.activeSourceId = added[0].id;
    multi.normalize(current);
    current.title = path.parse(added[0].name).name;
    for (const b of current.boards) {
      b.layout.ratio = added[0].width / added[0].height;
      b.layout.width = Math.min(2400, added[0].width * 4 + 128);
    }
    await playback.attach(current.source);
    frames = [];
  }
  for (const source of added) queueThumbnail(source);
  for (const source of added)
    if (source.id !== current.activeSourceId)
      void queueHash(source).catch(() => {});
  if (added.length) {
    dirty = true;
    syncWindow();
    scheduleRecovery();
  }
  return {
    project: view(current),
    frameCount: frames.length,
    added: added.length,
    errors,
  };
}
handle("importVideos", appendVideos);
handle("importVideo", (file) => appendVideos(null, file));
handle("activateSource", (p, id) => {
  const serial = ++switchSerial;
  const work = switchChain
    .catch(() => {})
    .then(async () => {
      if (serial !== switchSerial) return null;
      await idle();
      if (p.id !== current.id) throw Error("项目已切换");
      update(p);
      const source = current.sources.find((s) => s.id === id);
      if (!source) throw Error("素材不存在");
      await playback.stop();
      if (serial !== switchSerial) return null;
      current.activeSourceId = id;
      multi.normalize(current);
      frames = [];
      source.available = !!source.hash || !source.preparationError;
      source.available =
        source.available &&
        (await fs.access(source.path).then(
          () => true,
          () => false,
        ));
      if (source.available) await playback.attach(source);
      if (serial !== switchSerial) return null;
      syncWindow();
      scheduleRecovery();
      return { project: view(current), frameCount: frames.length };
    });
  switchChain = work;
  return work;
});
handle("setDirty", (p) => {
  update(p);
  return true;
});
handle("saveProject", save);
async function openProject(file) {
  await idle();
  if (!(await unsaved())) return null;
  if (!file) {
    const r = await dialog.showOpenDialog(win, {
      filters: [{ name: "Frameboard", extensions: ["frameboard"] }],
      properties: ["openFile"],
    });
    if (r.canceled) return null;
    file = r.filePaths[0];
  }
  return start("打开项目", async () => {
    const p = await store.readProject(file);
    await playback.stop();
    frames = [];
    current = p;
    for (const source of p.sources) {
      source.available =
        !!source.hash &&
        (await fs.access(source.path).then(
          () => true,
          () => false,
        ));
      if (!source.hash)
        source.preparationError =
          "项目未记录已验证源指纹；仅加载已有图片，请将视频作为新素材导入。";
    }
    if (p.source?.available) await playback.attach(p.source);
    for (const source of p.sources) queueThumbnail(source);
    migrationSaveAs = !!p.migrated;
    if (migrationSaveAs)
      emit({
        type: "notice",
        message: "旧项目已兼容加载；首次保存将另存为新版多素材项目。",
      });
    for (const source of p.sources)
      if (source.available && source.id !== p.activeSourceId)
        void queueHash(source).catch(() => {});
    projectPath = file;
    dirty = false;
    syncWindow();
    await remember();
    return { project: view(current), frameCount: frames.length };
  });
}
handle("openProject", () => openProject());
handle("homeData", async () => ({
  recent: (await library.recent()).map((r) => ({
    ...r,
    thumbUrl: r.thumb ? url(r.thumb) : null,
  })),
  recoveries: await library.records(),
}));
handle("openRecent", async (id) => openProject(await library.recentPath(id)));
handle("removeRecent", (id) => library.removeRecent(id));
handle("relocateRecent", async (id) => {
  await library.recentPath(id);
  const result = await openProject();
  if (result && store.digest(path.resolve(projectPath).toLowerCase()) !== id)
    await library.removeRecent(id);
  return result;
});
handle("removeRecovery", async (id) => {
  await library.locate(id);
  const record = (await library.records()).find((r) => r.id === id);
  const r = await messageBox(win, {
    type: "question",
    message: "删除此恢复记录？",
    detail: `${record?.title || "恢复记录"}\n仅删除恢复副本，不删除手动保存的项目。`,
    buttons: ["删除恢复记录", "取消"],
    dangerIds: [0],
    defaultId: 1,
    cancelId: 1,
  });
  if (r.response === 0) await library.remove(id);
  return r.response === 0;
});
handle("restoreRecovery", async (id) => {
  await idle();
  if (!(await unsaved())) return null;
  return start("恢复项目", async () => {
    const claimed = await library.claim(id);
    const runtime = path.join(cache, core.uid() + ".frameboard");
    let p;
    try {
      await store.writeProject(runtime, claimed);
      p = await store.readProject(runtime);
    } catch (e) {
      await library.rollbackClaim();
      throw e;
    }
    library.finishClaim();
    await playback.stop();
    current = p;
    frames = [];
    projectPath = null;
    dirty = true;
    for (const source of p.sources) {
      source.available =
        !!source.hash &&
        (await fs.access(source.path).then(
          () => true,
          () => false,
        ));
      if (!source.hash)
        source.preparationError =
          "恢复记录未验证源身份；仅恢复已有图片与编排。";
    }
    if (p.source?.available) await playback.attach(p.source);
    migrationSaveAs = false;
    syncWindow();
    scheduleRecovery();
    return { project: view(current), frameCount: 0, recovered: true };
  });
});
handle("estimateBundle", async (p, includeSource) => {
  if (typeof includeSource !== "boolean") throw Error("无效打包参数");
  return store.estimate(p, includeSource);
});
handle("bundleProject", async (p, includeSource) => {
  await idle();
  core.validate(p);
  if (typeof includeSource !== "boolean") throw Error("无效打包参数");
  const r = await dialog.showOpenDialog(win, {
    title: "选择打包目标父文件夹",
    properties: ["openDirectory", "createDirectory"],
  });
  if (r.canceled) return null;
  const estimated = await store.estimate(p, includeSource);
  const confirmation = await messageBox(win, {
    type: "question",
    message: "确认打包当前项目",
    detail: `目标父文件夹：${r.filePaths[0]}\n预计 ${estimated.files} 个数据文件，${(estimated.bytes / 1048576).toFixed(1)} MiB（另含说明文件）。\n${includeSource ? "包含源视频，将校验内容指纹。" : "不包含源视频，仍依赖原位置。"}\n同名文件夹会自动追加后缀。`,
    buttons: ["开始打包", "取消"],
    defaultId: 0,
    cancelId: 1,
  });
  if (confirmation.response !== 0) return null;
  return start("打包项目", async (signal, id) => {
    let snapshot = structuredClone(p);
    core.validate(snapshot);
    if (includeSource) await verifySources(snapshot);
    return store.bundle(r.filePaths[0], snapshot, {
      includeSource,
      signal,
      onProgress: (progress) =>
        emit({
          type: "task",
          id,
          label: "复制并校验项目文件",
          running: true,
          ...progress,
        }),
    });
  });
});
handle("relink", async (p, sourceId = p.activeSourceId) => {
  core.validate(p);
  const original = p.sources.find((s) => s.id === sourceId);
  if (!original?.hash)
    throw Error("该素材无可核验指纹，不能静默绑定，请作为新素材导入");
  await idle();
  const file = await pickVideo();
  if (!file) return null;
  return start("验证重新定位的源视频", async (signal, id) => {
    const source = await media.probe(file);
    if ((await media.hash(file, signal)) !== original.hash)
      throw Error("文件内容与原视频不一致，未重新绑定");
    const replacement = structuredClone(p);
    multi.mergeSource(replacement, {
      id: sourceId,
      path: file,
      available: true,
      hashState: "ready",
      preparationError: "",
    });
    current = replacement;
    dirty = true;
    syncWindow();
    scheduleRecovery();
    if (sourceId === current.activeSourceId) {
      await playback.attach(current.source);
      frames = [];
    }
    return { project: view(current), frameCount: frames.length };
  });
});
handle("seek", async (request) => {
  if (request.sessionId) playback.check(request.sessionId);
  if (!current.source?.available || !frames.length)
    throw Error("请重新定位源视频");
  if (request.index !== undefined && !Number.isFinite(request.index))
    throw Error("无效帧序号");
  const n =
    request.index !== undefined
      ? Math.max(0, Math.min(frames.length - 1, Math.round(request.index)))
      : core.closest(frames, Number(request.time) || 0);
  const session = playback.sessionId;
  const a = await media.extract(
    { ...current.source, _frames: frames },
    frames[n],
    cache,
  );
  playback.check(session);
  return asset(a);
});
handle("resolvePosition", (request) => playback.resolve(request));
handle("resolvePresented", (request) => playback.resolvePresented(request));
handle("scrubTrack", (sessionId) => playback.scrubTrack(sessionId), false);
handle("resolveTimecode", (sessionId, text, allowEnd = false) => {
  playback.check(sessionId);
  return parseTimecode(
    text,
    playback.source,
    playback.frames,
    Boolean(allowEnd),
  );
});
handle("formatPositions", (sessionId, times) => {
  playback.check(sessionId);
  if (!Array.isArray(times) || times.length > 4) throw Error("无效时间位置");
  return times.map((time) => {
    if (!Number.isFinite(time) || time < 0) throw Error("无效时间位置");
    if (time >= current.source.duration) return current.source.endTimecode;
    const f = playback.resolve({ time, sessionId });
    return formatTimecode(current.source, f.time, f.index);
  });
});
handle("precisePreview", (request) => playback.preview(request));
handle("nearbyPreview", (request) => playback.previewWindow(request));
handle("cancelPreview", () => playback.cancelPreview());
handle("frameTicks", (sessionId, start, end) => {
  playback.check(sessionId);
  if (!Number.isFinite(start) || !Number.isFinite(end))
    throw Error("无效时间范围");
  const all = playback.frames,
    lo = core.closest(all, start),
    hi = core.closest(all, end);
  return hi - lo > 1000
    ? []
    : all.slice(lo, hi + 1).map((f) => ({ index: f.index, time: f.time }));
});
handle("prepareCapture", (request) => {
  if (typeof request?.sessionId !== "string") throw Error("缺少视频会话");
  return playback.prepareCapture(request);
});
handle("capture", async (index, method = "manual", sessionId) => {
  if (sessionId && sessionId !== playback.sessionId)
    throw Error("视频会话已切换");
  await playback.prioritize();
  if (sessionId) playback.check(sessionId);
  if (!current.source?.available || !frames[index])
    throw Error("当前没有准确的解码画面");
  const source = current.source,
    frame = frames[index];
  const existing = current.assets.find(
    (a) => a.sourceId === source.id && a.index === index,
  );
  if (existing) {
    try {
      await Promise.all([fs.access(existing.file), fs.access(existing.thumb)]);
      if (sessionId) playback.check(sessionId);
      return asset({ ...existing, method });
    } catch (e) {
      if (sessionId) playback.check(sessionId);
    }
  }
  let available = false;
  try {
    await Promise.all([
      fs.access(path.join(cache, `${source.id}-${index}.png`)),
      fs.access(path.join(cache, `${source.id}-${index}.jpg`)),
    ]);
    available = true;
  } catch {}
  const a =
    available || source.width * source.height > 16 * 1024 ** 2
      ? await media.extract({ ...source, _frames: frames }, frame, cache)
      : await playback.captures.take(
          source,
          frames,
          frame,
          playback.sessionId,
          cache,
        );
  if (sessionId) playback.check(sessionId);
  a.method = method;
  return asset(a);
});
handle("assistantSettings", () => assistant.get(), false);
handle("assistantSelect", (provider) => assistant.select(provider), false);
handle(
  "assistantSaveInstruction",
  (id, value) => assistant.saveInstruction(id, value),
  false,
);
handle(
  "assistantSave",
  (provider, config) => assistant.save(provider, config),
  false,
);
handle(
  "assistantTest",
  (provider, config) => assistant.test(provider, config),
  false,
);
handle(
  "assistantSend",
  (provider, request) =>
    assistant.send(provider, request, (id, text) =>
      emit({ type: "assistant-text", id, text }),
    ),
  false,
);
handle("assistantFrame", async (sessionId, index) => {
  if (
    typeof sessionId !== "string" ||
    sessionId !== playback.sessionId ||
    !Number.isSafeInteger(index)
  )
    throw Error("当前画面尚未确认，请等待定位完成。");
  playback.check(sessionId);
  const source = playback.source,
    sourceFrames = playback.frames;
  const frame = sourceFrames[index];
  if (!source.available || !frame || frame.index !== index)
    throw Error("无法取得当前源帧。");
  const timecode = formatTimecode(source, frame.time, index);
  await playback.prioritize();
  playback.check(sessionId);
  const dir = await fs.mkdtemp(path.join(cache, "assistant-"));
  try {
    const file = path.join(dir, "frame.png");
    await media.decode(
      source,
      sourceFrames,
      index,
      file,
      AbortSignal.timeout(30_000),
      Math.max(source.width, source.height) > 1600 ? 1600 : undefined,
    );
    const pixels = sharp(file).withIccProfile("srgb");
    const [jpeg, thumbnail] = await Promise.all([
      pixels.clone().jpeg({ quality: 91 }).toBuffer(),
      pixels
        .resize({
          width: 192,
          height: 128,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 82 })
        .toBuffer(),
    ]);
    const dataUrl = (bytes) =>
      `data:image/jpeg;base64,${bytes.toString("base64")}`;
    return {
      sourceId: source.id,
      index,
      timecode,
      image: dataUrl(jpeg),
      thumbnail: dataUrl(thumbnail),
    };
  } catch {
    throw Error("无法解码刚才锁定的源帧，请重新定位后重试。");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
handle("estimateExtraction", (sessionId, startTime, endTime, mode, value) => {
  if (typeof sessionId !== "string" || !sessionId) throw Error("缺少视频会话");
  playback.check(sessionId);
  return {
    count: core.targets(playback.frames, startTime, endTime, mode, value)
      .length,
    sessionId,
  };
});
let shotReview;
const shotSettings = (engine, threshold, sessionId, startTime, endTime) => {
  if (engine !== "quick" && engine !== "precise")
    throw Error("无效的镜头检测模式");
  return JSON.stringify([
    engine,
    engine === "quick" ? threshold : null,
    sessionId,
    startTime,
    endTime,
  ]);
};
async function analyzeShots(
  engine,
  source,
  sourceFrames,
  startTime,
  endTime,
  value,
  signal,
  id,
) {
  const label =
    engine === "precise" ? "正在精准检测镜头…" : "正在快速检测镜头…";
  const progress = (done, total) =>
    emit({ type: "task", id, label, done, total, running: true });
  progress(0, 0);
  const model = path.join(
    app.isPackaged
      ? process.resourcesPath
      : path.join(__dirname, "../resources"),
    "shot-model",
    "transnetv2.onnx",
  );
  try {
    return engine === "precise"
      ? await media.preciseShots(
          source,
          sourceFrames,
          startTime,
          endTime,
          model,
          signal,
          progress,
        )
      : await media.quickShots(
          source,
          sourceFrames,
          startTime,
          endTime,
          value,
          signal,
          progress,
        );
  } catch (error) {
    if (!signal.aborted) throw error;
  }
}
handle("detectShots", async (startTime, endTime, engine, value, sessionId) => {
  playback.check(sessionId);
  const requestedSession = playback.sessionId;
  const source = current.source,
    sourceFrames = frames;
  if (!source?.available) throw Error("请重新定位源视频");
  const key = shotSettings(engine, value, requestedSession, startTime, endTime);
  return start("准备镜头检测…", async (signal, id) => {
    const result = await analyzeShots(
      engine,
      source,
      sourceFrames,
      startTime,
      endTime,
      value,
      signal,
      id,
    );
    if (!result || signal.aborted) return;
    playback.check(requestedSession);
    const reviewId = core.uid();
    shotReview = { reviewId, key, result };
    return {
      reviewId,
      lo: result.lo,
      hi: result.hi,
      cuts: result.cuts.map((cut) => ({
        index: cut.index,
        kind: cut.kind,
        time: sourceFrames[cut.index].time,
        ...(cut.kind === "gradual"
          ? {
              startTime: sourceFrames[cut.start].time,
              endTime: Math.min(
                endTime,
                sourceFrames[cut.end]?.time ?? endTime,
              ),
            }
          : {}),
      })),
    };
  });
});
function reviewedCuts(key, edits) {
  if (!shotReview || shotReview.reviewId !== edits.id || shotReview.key !== key)
    throw Error("镜头检测范围已变更，请重新检测");
  const { lo, hi, cuts, flashes } = shotReview.result;
  if (
    !Array.isArray(edits.indices) ||
    edits.indices.length >= 100000 ||
    edits.indices.some(
      (index) => !Number.isSafeInteger(index) || index <= lo || index > hi,
    )
  )
    throw Error("复核切点超出抽帧范围");
  const original = new Map(cuts.map((cut) => [cut.index, cut]));
  const reviewed = [...new Set(edits.indices)]
    .sort((a, b) => a - b)
    .map((index) => original.get(index) || { index, kind: "manual" });
  return { lo, hi, cuts: reviewed, flashes };
}
handle(
  "extract",
  async (startTime, endTime, mode, value, sessionId, options) => {
    playback.check(sessionId);
    const requestedSession = playback.sessionId;
    const source = current.source,
      sourceFrames = frames;
    if (!source?.available) throw Error("请重新定位源视频");
    const approve = async (count) => {
      if (count <= 1000) return true;
      const r = await messageBox(win, {
        message: `将提取 ${count} 张图片`,
        detail: "原图可能占用较多磁盘空间，任务可以取消。",
        buttons: ["开始", "返回调整"],
        defaultId: 1,
        cancelId: 1,
      });
      return r.response === 0;
    };
    const byShot = mode === "shot";
    const engine = options?.engine ?? "quick";
    const key = byShot
      ? shotSettings(engine, value, requestedSession, startTime, endTime)
      : null;
    let list = byShot
      ? null
      : core.targets(sourceFrames, startTime, endTime, mode, value);
    if (list && !(await approve(list.length))) return;
    playback.check(requestedSession);
    return start(byShot ? "正在检测镜头切换…" : "抽帧", async (signal, id) => {
      if (byShot) {
        const result = options?.review
          ? reviewedCuts(key, options.review)
          : await analyzeShots(
              engine,
              source,
              sourceFrames,
              startTime,
              endTime,
              value,
              signal,
              id,
            );
        if (!result || signal.aborted) return;
        playback.check(requestedSession);
        list = shotCuts.shotTargets(
          sourceFrames,
          result.lo,
          result.hi,
          result.cuts,
          result.flashes,
        );
        if (signal.aborted || !(await approve(list.length))) return;
      }
      const label = byShot ? "提取镜头代表帧" : "提取候选帧";
      if (byShot)
        emit({
          type: "task",
          id,
          label,
          done: 0,
          total: list.length,
          running: true,
        });
      let done = 0;
      for (const n of list) {
        if (signal.aborted) break;
        try {
          const a = await media.extract(
            { ...source, _frames: sourceFrames },
            sourceFrames[n],
            cache,
            signal,
          );
          a.method = mode;
          emit({ type: "asset", asset: asset(a) });
          emit({
            type: "task",
            id,
            label,
            done: ++done,
            total: list.length,
            running: true,
          });
        } catch (e) {
          if (signal.aborted) break;
          throw e;
        }
      }
      return byShot && signal.aborted ? undefined : done;
    });
  },
);
handle("cancel", () => {
  const pending = task;
  pending?.controller.abort();
  return pending?.done;
});
handle("proxy", (sessionId, supportsFlac) => playback.proxy(sessionId, supportsFlac === true));
handle("cancelProxy", (sessionId) => playback.cancelProxy(sessionId));
let boardPreviews;
let assetViews;
handle("cancelAssetView", (id) => {
  if (typeof id === "string") assetViews?.cancel(id);
});
handle("assetView", async (id, width, requestId) => {
  if (typeof requestId !== "string" || requestId.length > 80)
    throw Error("图片请求无效");
  const projectId = current.id,
    item = current.assets.find((a) => a.id === id);
  if (!item) throw Error("图片不属于当前项目");
  assetViews ||= new (require("./asset-views.cjs").AssetViews)(
    path.join(cache, "asset-views"),
  );
  const file = await assetViews.get(item, width, requestId);
  if (projectId !== current.id) throw Error("项目已切换");
  return file ? url(file) : null;
});
handle("boardLayout", (p, bid, revision) => {
  core.validate(p);
  const b = p.boards.find((b) => b.id === bid);
  if (!b) throw Error("故事版不存在");
  return {
    projectId: p.id,
    boardId: bid,
    revision,
    pages: require("./board-layout.cjs").boardLayout(p, b),
  };
});
handle("preview", (p, bid, options) => {
  boardPreviews ||= new (require("./board-preview.cjs").BoardPreviewCache)(
    path.join(cache, "board-preview"),
    url,
    {
      onEvict: (file) => {
        const id = fileTokens.get(file);
        if (id) allowed.delete(id);
        fileTokens.delete(file);
      },
    },
  );
  return boardPreviews.request(p, bid, options);
});
handle("chooseDirectory", async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ["openDirectory", "createDirectory"],
  });
  return r.canceled ? null : r.filePaths[0];
});
handle("openDirectory", async (dir) => {
  const e = await shell.openPath(dir);
  if (e) throw Error(e);
});
handle("confirm", async (message, detail = "", action = "继续") => {
  if (!["继续", "移除候选", "删除故事版", "取消任务并切换"].includes(action))
    throw Error("无效确认操作");
  const r = await messageBox(win, {
    message: String(message),
    detail: String(detail),
    buttons: [action, action === "取消任务并切换" ? "继续当前任务" : "取消"],
    contextScope: action === "取消任务并切换" ? "project" : undefined,
    defaultId: 1,
    dangerIds: action === "继续" ? [] : [0],
    cancelId: 1,
  });
  return r.response === 0;
});
async function outputImage(a, dir, name, format, quality, scale = 1) {
  if (
    !["png", "jpg"].includes(format) ||
    !Number.isFinite(scale) ||
    scale <= 0 ||
    scale > 4
  )
    throw Error("导出设置无效");
  return uniqueFile(dir, name + "." + format, async (file) => {
    let image = sharp(a.file).resize({
      width: Math.round(a.width * scale),
      height: Math.round(a.height * scale),
      fit: "inside",
    });
    if (format === "jpg")
      image = image
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: Math.max(1, Math.min(100, Math.round(quality))) });
    else image = image.png();
    await image.toFile(file);
  });
}
handle("exportImages", async (p, ids, settings) =>
  start("导出单帧", async (signal, id) => {
    const files = [];
    for (const a of p.assets.filter((a) => ids.includes(a.id))) {
      if (signal.aborted) break;
      files.push(
        await outputImage(
          a,
          settings.dir,
          `${safe(p.title)}_${String(files.length + 1).padStart(3, "0")}_${core.timecode(a.time).replace(/[:.]/g, "-")}`,
          settings.format,
          settings.quality,
          settings.scale,
        ),
      );
      emit({
        type: "task",
        id,
        label: "导出单帧",
        running: true,
        done: files.length,
        total: ids.length,
      });
    }
    return files;
  }),
);
handle("exportBoard", async (p, bid, settings) =>
  start("导出故事版", async (signal, id) => {
    const b = p.boards.find((b) => b.id === bid),
      { pages } = core.paginate(b),
      files = [];
    for (let i = 0; i < pages.length; i++) {
      if (signal.aborted) break;
      const temp = path.join(cache, core.uid() + ".png");
      try {
        await render(p, b, i, temp);
        files.push(
          await uniqueFile(
            settings.dir,
            `${safe(p.title)}_${safe(b.name)}_${String(i + 1).padStart(3, "0")}.${settings.format}`,
            async (file) => {
              let im = sharp(temp);
              if (settings.format === "jpg")
                im = im
                  .flatten({ background: b.layout.background })
                  .jpeg({ quality: settings.quality });
              else im = im.png();
              await im.toFile(file);
            },
          ),
        );
      } finally {
        await fs.rm(temp, { force: true });
      }
      emit({
        type: "task",
        id,
        label: "导出故事版",
        running: true,
        done: i + 1,
        total: pages.length,
      });
    }
    if (settings.originals && !signal.aborted) {
      const ids = new Set(b.items.map((i) => i.assetId));
      for (const a of p.assets.filter((a) => ids.has(a.id))) {
        if (signal.aborted) break;
        files.push(
          await outputImage(
            a,
            settings.dir,
            `${safe(p.title)}_原图_${a.index}_${core.timecode(a.time).replace(/[:.]/g, "-")}`,
            "png",
            100,
          ),
        );
      }
    }
    return files;
  }),
);
app
  .whenReady()
  .then(async () => {
    const gptSession = session.fromPartition("assistant-gpt", { cache: false });
    let gptProxyReady;
    assistant = new (require("./assistant.cjs").Assistant)(
      path.join(app.getPath("userData"), "assistant-settings-v1.json"),
      safeStorage,
      {
        gptFetch: async (url, options) => {
          gptProxyReady ??= gptSession
            .setProxy({ mode: "system" })
            .catch((error) => {
              gptProxyReady = undefined;
              throw error;
            });
          await gptProxyReady;
          return gptSession.fetch(url, { ...options, credentials: "omit" });
        },
      },
    );
    library = new ProjectLibrary(
      path.join(app.getPath("userData"), "project-library-v1"),
      { emit },
    );
    await library.init();
    cache = path.join(app.getPath("userData"), "cache", core.uid());
    await fs.mkdir(cache, { recursive: true });
    playback = new Playback(
      path.join(app.getPath("userData"), "media-cache-v2"),
      (e) => {
        if (
          e.sessionId === playback.sessionId &&
          current.source?.id === e.source.id
        ) {
          multi.mergeSource(current, {
            ...e.source,
            range: current.range,
            position: current.source.position,
          });
          frames = playback.frames;
          emit(e);
          const preparation = [
            e.sessionId,
            e.source.indexState,
            e.source.hashState,
          ].join(":");
          if (playback.recoveryPreparation !== preparation) {
            playback.recoveryPreparation = preparation;
            scheduleRecovery();
          }
        }
      },
      url,
      path.join(cache, "capture-ready"),
    );
    await media.init(
      app.isPackaged
        ? path.join(process.resourcesPath, "media")
        : path.join(__dirname, "../resources/media"),
    );
    protocol.handle("frameasset", (request) => {
      const file = allowed.get(new URL(request.url).pathname.slice(1));
      return file
        ? fileResponse(file, request)
        : new Response("Not found", { status: 404 });
    });
    const qaSize =
      !app.isPackaged &&
      /^\d{4}x\d{3,4}$/.test(process.env.FRAMEBOARD_QA_WINDOW || "")
        ? process.env.FRAMEBOARD_QA_WINDOW.split("x").map(Number)
        : [1440, 900];
    app.setAppUserModelId("studio.frameboard.desktop");
    win = new BrowserWindow({
      width: qaSize[0],
      height: qaSize[1],
      minWidth: 1100,
      minHeight: 700,
      title: "镜序 Frameboard",
      backgroundColor: "#121315",
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#191a1d", symbolColor: "#bec1c8", height: 56 },
      icon: path.join(
        app.isPackaged
          ? process.resourcesPath
          : path.join(__dirname, "../resources"),
        "icon.png",
      ),
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    Menu.setApplicationMenu(null);
    win.setMenuBarVisibility(false);
    win.webContents.on("page-title-updated", (e) => e.preventDefault());
    for (const event of ["focus", "blur", "maximize", "unmaximize"])
      win.on(event, syncWindow);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    for (const event of [
      "did-start-loading",
      "render-process-gone",
      "destroyed",
    ])
      win.webContents.on(event, () => confirmations.cancelAll());
    win.on("unresponsive", () => confirmations.cancelAll());
    win.on("responsive", () => emit({ type: "dialog-ready-request" }));
    await win.loadFile(path.join(__dirname, "../dist/index.html"));
    let closePending = false;
    win.on("close", (e) => {
      if (dirty || task) {
        e.preventDefault();
        if (closePending) return;
        closePending = true;
        if (task) {
          messageBox(win, {
            message: "后台任务仍在运行，请取消或等待完成。",
            detail: "返回工作区后可查看任务进度；取消任务后再退出。",
          }).finally(() => {
            closePending = false;
          });
          return;
        }
        unsaved()
          .then((ok) => {
            if (ok) {
              dirty = false;
              win.close();
            }
          })
          .catch(async (error) => {
            await log(error);
            await messageBox(win, {
              type: "error",
              message: "保存失败，窗口保持打开",
              detail: error.message,
            });
          })
          .finally(() => {
            closePending = false;
          });
      }
    });
  })
  .catch(async (e) => {
    await log(e);
    dialog.showErrorBox("镜序启动失败", e.message);
    app.quit();
  });
app.on("window-all-closed", async () => {
  await assetViews?.close();
  await library?.close();
  await playback?.stop();
  if (cache)
    await fs.rm(cache, { recursive: true, force: true }).catch(() => {});
  app.quit();
});
