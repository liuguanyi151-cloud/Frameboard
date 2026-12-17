import { candidateLayout } from "./media-layout.mjs";
import { PlaybackStatus } from "./PlaybackStatus";
import { LatestPosition, FrameStepper } from "./playback-control.mjs";
import { resolveVisibleFrame } from "./presented-lock.mjs";
import { playerTarget, matchesPresentation } from "./presentation-target.mjs";
import { presentationOrigin } from "../desktop/presentation-origin.mjs";
import { ScrubDecoder } from "./scrub-decoder.mjs";
import {
  PlayerWaiters,
  waitForMedia,
  waitForPresented,
  seekMedia,
} from "./player-waiters.mjs";
import { VideoSourcePanel } from "./VideoSourcePanel";
import { VideoSidebar, type VideoPanel } from "./VideoSidebar";
import { VideoMarkerPanel } from "./VideoMarkerPanel";
import {
  AssistantPanel,
  useAssistant,
  type AssistantFrame,
} from "./AssistantPanel";
import { CaptureNotice } from "./CaptureNotice";
import { AssetLightbox } from "./AssetLightbox";
import { copyForEdit } from "../desktop/project-copy.mjs";
import { useCommandTask } from "./useCommandTask";
import { ConfirmDialog } from "./ConfirmDialog";
import { StoryToolbar } from "./StoryToolbar";
import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
} from "react";
import { createRoot } from "react-dom/client";
import { WindowShell, type ShellCommand } from "./WindowShell";
import { keyboardCommand } from "../desktop/commands.mjs";
import { ProjectHome, BundleDialog } from "./ProjectHome";
import { Timeline } from "./Timeline";
import { ShotReview, type ShotReviewResult } from "./ShotReview";
import { TimecodeInput } from "./TimecodeInput";
import { formatTimecode, rateLabel } from "../desktop/timecode.mjs";
import type {
  Asset,
  Item,
  Layout,
  Board,
  Project,
  PageImage,
  Task,
  PreviewFrame,
} from "./types";
import "./tokens.css";
import "./style.css";
import { AppHeader, Icon, Menu, PropertyGroup } from "./Design";
import { filterCandidates } from "../desktop/candidate-filter.mjs";
import { PanelDivider } from "./BoardCanvas";
import { BoardCanvas } from "./CardCanvas";
import { ExportPreview } from "./ExportPreview";
import { CandidateTray, useBoardDrag } from "./BoardDrag";
import {
  appendFrames,
  replaceFrame,
  swapFrames,
} from "../desktop/board-ops.mjs";
import "./workspace.css";
const api = window.frameboard;
const uid = () => crypto.randomUUID();
const newLayout = (): Layout => ({
  rows: 3,
  cols: 4,
  width: 2400,
  ratio: 0,
  fit: "contain",
  margin: 40,
  gap: 16,
  fontSize: 22,
  background: "#17191c",
  color: "#eeeeee",
  title: true,
  number: true,
  time: true,
  group: true,
  note: true,
  page: true,
  pure: false,
  compact: false,
});
const newBoard = (name = "故事版 01"): Board => ({
  id: uid(),
  name,
  mode: "overview",
  items: [],
  layout: newLayout(),
  export: { format: "png", quality: 92, originals: false },
});
const initial = (): Project => ({
  version: 2,
  sources: [],
  activeSourceId: null,
  id: uid(),
  title: "未命名项目",
  source: null,
  assets: [],
  boards: [newBoard()],
  range: [0, 0],
});
const clone = <T,>(x: T): T => structuredClone(x);
type EditSnapshot = Pick<Project, "title" | "boards" | "markers"> & {
  ranges: Record<string, number[]>;
  hiddenIds: string[];
};
const snapshot = (p: Project): EditSnapshot => ({
  title: p.title,
  ranges: Object.fromEntries(
    p.sources.map((s) => [s.id, s.range || [0, s.duration]]),
  ),
  boards: p.boards,
  markers: p.markers,
  hiddenIds: p.assets.filter((a) => a.hidden).map((a) => a.id),
});
const restore = (p: Project, s: EditSnapshot): Project => {
  const hidden = new Set(s.hiddenIds);
  return {
    ...p,
    title: s.title,
    sources: p.sources.map((source) => ({
      ...source,
      range: s.ranges[source.id] || source.range,
    })),
    range: s.ranges[p.activeSourceId || ""] || p.range,
    boards: clone(s.boards),
    markers: s.markers,
    assets: p.assets.map((a) => ({ ...a, hidden: hidden.has(a.id) })),
  };
};
function App() {
  const assistant = useAssistant();
  const visibleSequence = useRef(-1);
  const command = useCommandTask();
  const [bundleOpen, setBundleOpen] = useState(false),
    [recoveryStatus, setRecoveryStatus] = useState("");
  const [menuOpen, setMenuOpen] = useState(false),
    [about, setAbout] = useState<any>(null),
    [viewCommand, setViewCommand] = useState({ id: "", serial: 0 });
  function resetInterface() {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("fb.")) localStorage.removeItem(key);
    setLeftWidth(260);
    setRightWidth(300);
    setVideoLeftWidth(300);
    setVideoRightWidth(innerWidth <= 1450 ? 300 : 360);
    setVideoLeftCollapsed(false);
    setVideoPanel("library");
    setVideoRightCollapsed(false);
    setVideoWidthPriority("right");
    setRightCollapsed(false);
    propertyScroll.current = 0;
    setUiRevision((n) => n + 1);
  }
  function executeCommand(id: string, target?: HTMLElement | null) {
    if (
      (id === "undo" || id === "redo") &&
      target?.matches('input,textarea,[contenteditable="true"]')
    ) {
      target.focus();
      document.execCommand(id);
      return;
    }
    if (id === "home") {
      playingRef.current = false;
      playSequence.current++;
      video.current?.pause();
      setPlaying(false);
      setTab("home");
      return;
    }
    if (id === "bundle") {
      setBundleOpen(true);
      return;
    }
    if (id === "import") {
      if (!task.running) void importVideo();
    } else if (id === "open") {
      if (!task.running)
        void command.perform("正在打开项目…", () =>
          run(async () => accept(await api.openProject())),
        );
    } else if (id === "save" || id === "saveAs") {
      if (source && !task.running) void save(id === "saveAs");
    } else if (id === "undo") undo();
    else if (id === "redo") redo();
    else if (["video", "board", "export"].includes(id)) setTab(id);
    else if (id === "cards" || id === "exact") {
      if (tab === "board") setEditView(id);
    } else if (["page", "width", "single", "continuous"].includes(id)) {
      if (tab === "board")
        setViewCommand((c) => ({ id, serial: c.serial + 1 }));
    } else if (id === "reset") resetInterface();
    else if (id === "help") setHelp(true);
    else if (id === "usage") void run(() => api.openUsage());
    else if (id === "about")
      void run(async () => setAbout(await api.windowInfo()));
    else if (id === "exit") void run(() => api.closeWindow());
  }

  const [p, setP] = useState<Project>(initial),
    [bid, setBid] = useState(""),
    [tab, setTab] = useState("home"),
    [selected, setSelected] = useState<string[]>([]),
    [chosen, setChosen] = useState<string[]>([]),
    [frame, setFrame] = useState<PreviewFrame | null>(null),
    [frameCount, setFrameCount] = useState(0),
    [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [proxy, setProxy] = useState(""),
    [playError, setPlayError] = useState(false),
    [busy, setBusy] = useState(false),
    [task, setTask] = useState<Task>({ label: "就绪", running: false }),
    [message, setMessage] = useState("本地处理 · 视频不会上传"),
    [error, setError] = useState(""),
    [mode, setMode] = useState("frameInterval"),
    [value, setValue] = useState(10),
    [thumbSize, setThumbSize] = useState(170),
    [scroll, setScroll] = useState(0),
    [gridWidth, setGridWidth] = useState(800),
    [gridHeight, setGridHeight] = useState(900),
    [pages, setPages] = useState<PageImage[]>([]),
    [previewWanted, setPreviewWanted] = useState<number[]>([1]),
    [previewBusy, setPreviewBusy] = useState(false),
    [previewError, setPreviewError] = useState(""),
    [near, setNear] = useState<PreviewFrame[] | null>(null),
    [nearTarget, setNearTarget] = useState(""),
    [large, setLarge] = useState<Asset | null>(null),
    [help, setHelp] = useState(false),
    [dialogState, setDialogState] = useState<{
      title: string;
      value: string;
      action: (v: string) => void;
    } | null>(null),
    [output, setOutput] = useState(""),
    [format, setFormat] = useState("png"),
    [quality, setQuality] = useState(92),
    [scale, setScale] = useState(1),
    [originals, setOriginals] = useState(false),
    [saveLabel, setSaveLabel] = useState("尚未保存"),
    [rev, setRev] = useState(0);
  const ref = useRef(p),
    video = useRef<HTMLVideoElement>(null),
    grid = useRef<HTMLDivElement>(null),
    history = useRef<EditSnapshot[]>([]),
    future = useRef<EditSnapshot[]>([]),
    seekId = useRef(0),
    previewId = useRef(0),
    previewStamp = useRef(""),
    nearId = useRef(0),
    proxyRef = useRef(proxy),
    anchor = useRef("");
  const targetTime = useRef(0),
    playingRef = useRef(false),
    scrubTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    fastTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    lastFast = useRef(0),
    playSequence = useRef(0);
  const [holdUrl, setHoldUrl] = useState("");
  const [captureNotice, setCaptureNotice] = useState<{
    text: string;
    image?: string;
  } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captureRunning = useRef(false),
    dragging = useRef(false),
    warnedSlow = useRef(false);
  const stepper = useRef(new FrameStepper((r: any) => api.resolvePosition(r)));
  const fastQueue = useRef<LatestPosition | null>(null);
  const playerWaiters = useRef(new PlayerWaiters());
  const notifySlow = useRef(() => {});
  const pendingProxy = useRef("");
  const audioCompatibilityRequested = useRef("");
  const targetFrame = useRef<number | null>(null);
  const scrubCanvas = useRef<HTMLCanvasElement>(null);
  const scrubEngine = useRef<{
    sessionId: string;
    decoder: ScrubDecoder;
  } | null>(null);
  const firstPaint = useRef<{sessionId: string; time: number} | null>(null);
  const firstMediaTime = () => {
    const paint = firstPaint.current;
    return paint && paint.sessionId === ref.current.source?.sessionId
      ? paint.time : undefined;
  };
  const origin = () => presentationOrigin(ref.current.source?.startTime, firstMediaTime());
  const playerOffset = () => origin() ?? ref.current.source?.startTime ?? 0;
  const [indexStatus, setIndexStatus] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const stepResolution = useRef<Promise<number | null> | null>(null);
  const playIntent = useRef(false);
  const presented = useRef<{
    mediaTime: number;
    presentedFrames: number;
    sessionId: string;
    proxy: boolean;
  } | null>(null);
  const positionPending = useRef<Promise<unknown> | null>(null);
  const clockRequest = useRef(0);
  const lastClockRequest = useRef(0);
  ref.current = p;
  proxyRef.current = proxy;
  const board = p.boards.find((b) => b.id === bid) || p.boards[0],
    source = p.source;
  useEffect(() => {
    const sessionId = source?.sessionId;
    if (
      !sessionId ||
      tab !== "video" ||
      proxy ||
      !source.available ||
      source.indexState !== "ready" ||
      source.codec !== "h264" ||
      !window.VideoDecoder
    )
      return;
    let disposed = false;
    void api
      .scrubTrack(sessionId)
      .then(async (track: any) => {
        if (disposed || !track) return;
        const decoder = await ScrubDecoder.create(track, source.url);
        if (!decoder) return;
        if (disposed) decoder.close();
        else scrubEngine.current = { sessionId, decoder };
      })
      .catch(() => {
        /* Original player remains available. */
      });
    return () => {
      disposed = true;
      scrubEngine.current?.decoder.close();
      scrubEngine.current = null;
      setFrame((old) => (old?.surface ? null : old));
    };
  }, [
    tab,
    proxy,
    source?.available,
    source?.sessionId,
    source?.indexState,
    source?.codec,
  ]);
  const paintScrub = (f: PreviewFrame, confirmed: boolean) => {
    const engine = scrubEngine.current;
    if (
      !engine ||
      !scrubCanvas.current ||
      engine.sessionId !== f.sessionId ||
      f.sessionId !== ref.current.source?.sessionId ||
      proxyRef.current ||
      !engine.decoder.paint(f.index, scrubCanvas.current, confirmed)
    )
      return false;
    setHoldUrl("");
    setFrame({ ...f, sourceId: ref.current.source.id, url: "", surface: true });
    if (confirmed) {
      visibleSequence.current = seekId.current;
      targetFrame.current = f.index;
      targetTime.current = f.time;
      setClockFrame({ index: f.index, time: f.time, sessionId: f.sessionId });
      setTime(f.time);
      setUnconfirmed(false);
      setMessage(`已确认源帧 ${f.index}`);
    }
    return true;
  };
  const needsCompatibleAudio = source?.audioTrack?.needsCompatibility === true;
  const audioPreparationLabel =
    source?.proxyPhase === "cache"
      ? "正在检查兼容音轨缓存"
      : source?.proxyPhase === "verifying"
        ? "正在核验画面与时间戳"
        : `正在转换音轨 ${Math.floor(source?.proxyProgress || 0)}%`;
  const tc = (t: number, index?: number, sourceId?: string) =>
    formatTimecode(
      sourceId
        ? ref.current.source?.id === sourceId
          ? ref.current.source
          : ref.current.sources.find((s) => s.id === sourceId)
        : ref.current.source,
      t,
      index,
    );
  const assetSource = (a: Asset) =>
    ref.current.sources.find((s) => s.id === a.sourceId);
  const [clockFrame, setClockFrame] = useState<{
    index: number;
    time: number;
    sessionId: string;
  } | null>(null);
  const [rangeLabels, setRangeLabels] = useState<string[]>([]);
  const [expandedPreview, setExpandedPreview] = useState(false);
  const [extractionOpen, setExtractionOpen] = useState(false);
  const [shotEngine, setShotEngine] = useState<"precise" | "quick">("precise");
  const [shotReview, setShotReview] = useState<
    (ShotReviewResult & { key: string; selected: number | null }) | null
  >(null);
  const estimateKey = JSON.stringify([
    source?.sessionId,
    p.range[0],
    p.range[1],
    mode,
    value,
  ]);
  const shotKey = JSON.stringify([
    source?.sessionId,
    p.range[0],
    p.range[1],
    shotEngine,
    shotEngine === "quick" ? value : null,
  ]);
  const activeShotReview =
    mode === "shot" && shotReview?.key === shotKey ? shotReview : null;
  const [estimate, setEstimate] = useState<{
    key: string;
    count?: number;
    error?: string;
  } | null>(null);
  const currentEstimate = estimate?.key === estimateKey ? estimate : null;
  useEffect(() => {
    let active = true;
    if (mode === "shot" || source?.indexState !== "ready") {
      setEstimate(null);
      return;
    }
    const timer = setTimeout(() => {
      api
        .estimateExtraction(
          source.sessionId,
          p.range[0],
          p.range[1],
          mode,
          value,
        )
        .then((r: { count: number; sessionId: string }) => {
          if (active && r.sessionId === source.sessionId)
            setEstimate({ key: estimateKey, count: r.count });
        })
        .catch((e: Error) => {
          if (active) setEstimate({ key: estimateKey, error: e.message });
        });
    }, 100);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [estimateKey, source?.indexState]);
  useEffect(() => {
    setExpandedPreview(false);
    setExtractionOpen(false);
  }, [source?.sessionId]);
  useEffect(() => {
    if (tab !== "video") setExpandedPreview(false);
  }, [tab]);
  useEffect(() => {
    // A cached seek may finish before this effect runs. Keep its confirmed timecode.
    setClockFrame((current) =>
      current?.sessionId === source?.sessionId ? current : null,
    );
    clockRequest.current++;
  }, [source?.sessionId]);
  useEffect(() => {
    let active = true;
    setRangeLabels([]);
    if (source?.indexState === "ready")
      api
        .formatPositions(source.sessionId, p.range)
        .then((labels: string[]) => {
          if (active) setRangeLabels(labels);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [source?.sessionId, source?.indexState, p.range[0], p.range[1]]);
  const [editView, setEditView] = useState("cards");
  const [candidateFilter, setCandidateFilter] = useState("all"),
    [candidateQuery, setCandidateQuery] = useState("");
  const [uiRevision, setUiRevision] = useState(0);
  const prefWidth = (key: string, fallback: number, max = 420) => {
    try {
      const n = Number(localStorage.getItem(key));
      return Number.isFinite(n) && n >= 180 && n <= max ? n : fallback;
    } catch {
      return fallback;
    }
  };
  const videoPreference = (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const [videoLeftWidth, setVideoLeftWidth] = useState(() =>
    prefWidth("fb.videoLeft", 300, Infinity),
  );
  const [videoRightWidth, setVideoRightWidth] = useState(() =>
    prefWidth("fb.videoRight", innerWidth <= 1450 ? 300 : 360, Infinity),
  );
  const [videoLeftCollapsed, setVideoLeftCollapsed] = useState(
    () => videoPreference("fb.videoLeftCollapsed") === "1",
  );
  const [videoPanel, setVideoPanel] = useState<VideoPanel>("library");
  const [videoRightCollapsed, setVideoRightCollapsed] = useState(
    () => videoPreference("fb.videoRightCollapsed") === "1",
  );
  const [videoWidthPriority, setVideoWidthPriority] = useState<
    "left" | "right"
  >(() =>
    videoPreference("fb.videoWidthPriority") === "left" ? "left" : "right",
  );
  const [windowWidth, setWindowWidth] = useState(innerWidth);
  useEffect(() => {
    const resize = () => setWindowWidth(innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("fb.videoLeft", String(videoLeftWidth));
      localStorage.setItem("fb.videoRight", String(videoRightWidth));
      localStorage.setItem(
        "fb.videoLeftCollapsed",
        videoLeftCollapsed ? "1" : "0",
      );
      localStorage.setItem(
        "fb.videoRightCollapsed",
        videoRightCollapsed ? "1" : "0",
      );
      localStorage.setItem("fb.videoWidthPriority", videoWidthPriority);
    } catch {}
  }, [
    videoLeftWidth,
    videoRightWidth,
    videoLeftCollapsed,
    videoRightCollapsed,
    videoWidthPriority,
  ]);
  const leftMin = videoLeftCollapsed ? 40 : 240;
  const rightMin = videoRightCollapsed ? 36 : 250;
  const videoViewerMin = 400;
  const sideSpace = Math.max(
    leftMin + rightMin,
    windowWidth - videoViewerMin,
  );
  const leftPreferred = videoLeftCollapsed
    ? leftMin
    : Math.max(leftMin, videoLeftWidth);
  const rightPreferred = videoRightCollapsed
    ? rightMin
    : Math.max(rightMin, videoRightWidth);
  const videoActualLeft = Math.min(
    leftPreferred,
    sideSpace -
      (videoWidthPriority === "left"
        ? rightMin
        : Math.min(rightPreferred, sideSpace - leftMin)),
  );
  const videoActualRight = Math.min(
    rightPreferred,
    sideSpace - videoActualLeft,
  );
  const resizeVideo = (side: "left" | "right", width: number) => {
    setVideoWidthPriority(side);
    if (side === "left")
      setVideoLeftWidth(
        Math.max(leftMin, Math.min(width, sideSpace - rightMin)),
      );
    else
      setVideoRightWidth(
        Math.max(rightMin, Math.min(width, sideSpace - leftMin)),
      );
  };
  const [videoScope, setVideoScope] = useState("current"),
    [boardSource, setBoardSource] = useState("all"),
    [sourceDrag, setSourceDrag] = useState(false),
    [switching, setSwitching] = useState("");
  const sourceSwitch = useRef(0);
  const [videoFilter, setVideoFilter] = useState("all"),
    [videoQuery, setVideoQuery] = useState(""),
    [videoSort, setVideoSort] = useState("asc"),
    [videoFilterIds, setVideoFilterIds] = useState<string[]>([]);
  const [propertyTab, setPropertyTab] = useState("layout");
  const [rightCollapsed, setRightCollapsed] = useState(() => {
    try {
      return localStorage.getItem("fb.rightCollapsed") === "1";
    } catch {
      return false;
    }
  });
  const propertyPanel = useRef<HTMLElement>(null),
    propertyScroll = useRef(0);
  useEffect(() => {
    try {
      localStorage.setItem("fb.rightCollapsed", rightCollapsed ? "1" : "0");
    } catch {}
  }, [rightCollapsed]);
  useLayoutEffect(() => {
    if (tab === "board" && !rightCollapsed && propertyPanel.current)
      propertyPanel.current.scrollTop = propertyScroll.current;
  }, [rightCollapsed, tab]);
  const [leftWidth, setLeftWidth] = useState(() => prefWidth("fb.left", 260)),
    [rightWidth, setRightWidth] = useState(() => prefWidth("fb.right", 300)),
    [workspaceWidth, setWorkspaceWidth] = useState(window.innerWidth);
  const boardRoot = useRef<HTMLElement>(null);
  useEffect(() => {
    try {
      localStorage.setItem("fb.left", String(leftWidth));
      localStorage.setItem("fb.right", String(rightWidth));
    } catch {}
  }, [leftWidth, rightWidth]);
  const actualLeft = Math.max(180, Math.min(leftWidth, workspaceWidth - 612));
  const actualRight =
    tab === "board" && rightCollapsed
      ? 36
      : Math.max(200, Math.min(rightWidth, workspaceWidth - actualLeft - 412));
  useEffect(() => {
    if (!boardRoot.current) return;
    const r = new ResizeObserver(([e]) =>
      setWorkspaceWidth(e.contentRect.width),
    );
    r.observe(boardRoot.current);
    return () => r.disconnect();
  }, [tab]);
  const assets = useMemo(
    () => new Map(p.assets.map((a) => [a.id, a])),
    [p.assets],
  );
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const sourceOrderKey = p.sources.map((s) => s.id).join("|");
  const sourceOrder = useMemo(
    () => new Map(p.sources.map((s, i) => [s.id, i])),
    [sourceOrderKey],
  );
  const candidate = useMemo(
    () =>
      p.assets
        .filter((a) => !a.hidden)
        .sort(
          (a, b) =>
            (sourceOrder.get(a.sourceId) ?? -1) -
              (sourceOrder.get(b.sourceId) ?? -1) || a.index - b.index,
        ),
    [p.assets, sourceOrder],
  );
  const used = useMemo(
    () => new Set(board.items.map((i) => i.assetId)),
    [board.items],
  );
  const visibleCandidate = useMemo(
    () =>
      filterCandidates(
        candidate.filter(
          (a) => boardSource === "all" || a.sourceId === boardSource,
        ),
        used,
        candidateFilter,
        candidateQuery,
        tc,
      ) as Asset[],
    [candidate, boardSource, used, candidateFilter, candidateQuery, p.sources],
  );
  const videoCandidate = useMemo(() => {
    const q = videoQuery.trim().toLowerCase(),
      selection = new Set(videoFilterIds);
    const names = new Map(p.sources.map((s) => [s.id, s.name]));
    const list = candidate.filter(
      (a) =>
        (videoScope === "all" || a.sourceId === source?.id) &&
        (videoFilter === "all" ||
          (videoFilter === "selected"
            ? selection.has(a.id)
            : !selection.has(a.id))) &&
        (!q ||
          (
            tc(a.time, a.index, a.sourceId) +
            " " +
            a.index +
            " " +
            names.get(a.sourceId)
          )
            .toLowerCase()
            .includes(q)),
    );
    return videoSort === "desc" ? list.reverse() : list;
  }, [
    candidate,
    videoScope,
    source?.id,
    videoFilter,
    videoFilterIds,
    videoQuery,
    videoSort,
    p.sources,
  ]);
  const videoVisibleKey = useMemo(
    () => videoCandidate.map((a) => a.id).join("|"),
    [videoCandidate],
  );
  useEffect(() => {
    if (tab === "video") {
      setSelected((s) =>
        s.filter((id) => videoCandidate.some((a) => a.id === id)),
      );
      setScroll(0);
      if (grid.current) grid.current.scrollTop = 0;
    }
  }, [videoQuery, videoFilter, videoScope, source?.sessionId]);
  const visibleKey = useMemo(
    () => visibleCandidate.map((a) => a.id).join("|"),
    [visibleCandidate],
  );
  useEffect(() => {
    if (tab === "board")
      setSelected((s) =>
        s.filter((id) => visibleCandidate.some((a) => a.id === id)),
      );
  }, [visibleKey, tab]);
  useEffect(() => {
    setSelected([]);
    anchor.current = "";
  }, [candidateFilter, boardSource, bid]);
  const run = useCallback(async (fn: () => Promise<any>) => {
    try {
      setError("");
      return await fn();
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }, []);
  const commit = useCallback((fn: (next: Project) => void, undo = true) => {
    const old = ref.current,
      next: Project = copyForEdit(old);
    fn(next);
    if (next.source) {
      next.source = { ...next.source, range: [...next.range] };
      next.sources = next.sources.map((s) =>
        s.id === next.source!.id ? next.source! : s,
      );
    }
    if (undo) {
      history.current.push(snapshot(old));
      if (history.current.length > 80) history.current.shift();
      future.current = [];
    }
    ref.current = next;
    setP(next);
    setRev((v) => v + 1);
    setSaveLabel("有未保存修改");
    void api.setDirty(next).catch((e: Error) => setError(e.message));
  }, []);
  const editBoard = (fn: (b: Board) => void) =>
    commit((n) => fn(n.boards.find((b) => b.id === board.id)!));
  const changeLayout = (key: keyof Layout, v: any) =>
    editBoard((b) => {
      (b.layout as any)[key] = v;
    });
  const save = useCallback(
    async (saveAs = false) =>
      command.perform("正在保存项目…", () =>
        run(async () => {
          const file = await api.saveProject(liveProject(), saveAs);
          if (file) {
            const state = await api.windowInfo();
            setSaveLabel(state.dirty ? "有未保存修改" : "已保存");
            setRecoveryStatus("");
            setMessage(`已保存：${file}`);
          }
        }),
      ),
    [run],
  );
  const seek = useCallback(
    async (
      request: { time?: number; index?: number },
      preserveStep = false,
    ) => {
      if (!preserveStep) stepper.current.reset();
      positionPending.current = null;
      playSequence.current++;
      playIntent.current = false;
      playingRef.current = false;
      setPlaying(false);
      video.current?.pause();
      fastQueue.current?.invalidate();
      const id = ++seekId.current;
      const sessionId = ref.current.source?.sessionId;
      setUnconfirmed(false);
      if (request.time !== undefined) {
        targetTime.current = request.time;
        setTime(request.time);
      }
      if (ref.current.source?.indexState !== "ready") return null;
      setBusy(true);
      return run(async () => {
        const resolved = await api.resolvePosition({ ...request, sessionId });
        if (
          id !== seekId.current ||
          sessionId !== ref.current.source?.sessionId
        )
          return null;
        targetFrame.current = resolved.index;
        targetTime.current = resolved.time;
        setTime(resolved.time);
        const engine = scrubEngine.current;
        if (engine && engine.sessionId === sessionId && !proxyRef.current) {
          const available = await engine.decoder.request(resolved.index);
          if (
            id !== seekId.current ||
            sessionId !== ref.current.source?.sessionId
          )
            return null;
          if (available && paintScrub(resolved, true)) return resolved;
        }
        const result: PreviewFrame | null = await api.precisePreview({
          index: resolved.index,
          sessionId,
          requestId: id,
        });
        if (
          result &&
          id === seekId.current &&
          sessionId === ref.current.source?.sessionId &&
          !playingRef.current
        ) {
          const image = new Image();
          image.src = result.url;
          await image.decode();
          if (
            id !== seekId.current ||
            sessionId !== ref.current.source?.sessionId ||
            playingRef.current
          )
            return null;
          setHoldUrl("");
          visibleSequence.current = id;
          setFrame(result);
          setClockFrame({
            index: result.index,
            time: result.time,
            sessionId: sessionId!,
          });
          targetTime.current = result.time;
          setTime(result.time);
        }
        return id === seekId.current &&
          sessionId === ref.current.source?.sessionId &&
          !playingRef.current
          ? result
          : null;
      }).finally(() => {
        if (id === seekId.current) setBusy(false);
      });
    },
    [run],
  );
  const reviewFrame =
    activeShotReview &&
    !playing &&
    !busy &&
    clockFrame &&
    clockFrame.sessionId === source?.sessionId &&
    clockFrame.index > activeShotReview.lo &&
    clockFrame.index <= activeShotReview.hi
      ? clockFrame
      : null;
  const jumpToCut = (index: number) => {
    setShotReview((current) =>
      current?.key === shotKey ? { ...current, selected: index } : current,
    );
    void seek({ index });
  };
  const addCut = () => {
    if (
      !reviewFrame ||
      visibleSequence.current !== seekId.current ||
      dragging.current ||
      playingRef.current
    )
      return;
    setShotReview((current) => {
      if (current?.key !== shotKey) return current;
      if (current.cuts.some((cut) => cut.index === reviewFrame.index))
        return { ...current, selected: reviewFrame.index };
      const cuts = [
        ...current.cuts,
        {
          index: reviewFrame.index,
          time: reviewFrame.time,
          kind: "manual" as const,
        },
      ].sort((a, b) => a.index - b.index);
      return { ...current, cuts, selected: reviewFrame.index };
    });
  };
  const removeCut = () =>
    setShotReview((current) =>
      current?.key === shotKey
        ? {
            ...current,
            cuts: current.cuts.filter((cut) => cut.index !== current.selected),
            selected: null,
          }
        : current,
    );
  const locatePlayer = async (
    t: number,
    token: number,
    signal?: AbortSignal,
  ) => {
    const v = video.current;
    if (!v) return false;
    const own = signal ? null : playerWaiters.current.create();
    const currentSignal = signal || own!.signal;
    try {
      if (currentSignal.aborted || token !== playSequence.current) return false;
      if (
        v.readyState === 0 &&
        !(await waitForMedia(v, "loadedmetadata", {
          signal: currentSignal,
          message: "播放器尚未就绪",
        }))
      )
        return false;
      if (currentSignal.aborted || token !== playSequence.current) return false;
      const wanted = playerTarget(
        t,
        v.duration,
        playerOffset(),
        !!proxyRef.current,
      );
      if (!(await seekMedia(v, wanted, { signal: currentSignal })))
        return false;
      return !currentSignal.aborted && token === playSequence.current;
    } finally {
      if (own) playerWaiters.current.finish(own);
    }
  };
  const presentPosition = async (t: number, strict = false, nativeOnly = false) => {
    const v = video.current;
    if (!v) throw Error("播放器未就绪");
    const controller = playerWaiters.current.create(),
      signal = controller.signal;
    const token = playSequence.current,
      sessionId = ref.current.source?.sessionId || "",
      usingCopy = !!proxyRef.current;
    try {
      let wanted = playerTarget(
        t,
        v.duration,
        playerOffset(),
        usingCopy,
      );
      const engine =
        !nativeOnly &&
        !usingCopy &&
        scrubEngine.current?.sessionId === sessionId &&
        !scrubEngine.current.decoder.failed
          ? scrubEngine.current.decoder
          : null;
      const expected =
        (strict || engine) && ref.current.source?.indexState === "ready"
          ? await api.resolvePosition({ time: t, floor: true, sessionId })
          : null;
      if (signal.aborted || token !== playSequence.current) return null;
      if (engine && expected && (await engine.request(expected.index))) {
        if (signal.aborted || token !== playSequence.current) return null;
        // The single running job can finish while the pointer is still moving.
        // Sample that image during this drag only. Release invalidates both
        // the signal and token before confirming the final frame.
        if (paintScrub(expected, strict)) {
          if (!strict) return null;
          return {
            surfaceFrame: expected,
            sessionId,
            proxy: false,
            mediaTime: expected.time + playerOffset(),
            presentedFrames: 0,
          };
        }
      }
      // Container duration may include an audio tail after the final video
      // frame. Seek into the actual last frame, not that frame-less tail.
      const seekTime =
        expected && (expected.index === frameCount - 1 ||
          // Fractional CSS pixels can land just before a boundary that
          // the source index resolves to the next frame (1 µs tolerance).
          t < expected.time + 0.000002)
          ? expected.time +
            Math.min(0.001, (expected.nextTime - expected.time) / 2)
          : t;
      wanted = playerTarget(
        seekTime,
        v.duration,
        playerOffset(),
        usingCopy,
      );
      if (
        signal.aborted ||
        token !== playSequence.current ||
        sessionId !== ref.current.source?.sessionId
      )
        return null;
      // A paused seek may finish while the IPC above is pending. It will not
      // produce another frame callback until the user moves again. Check the
      // always-on observer AFTER that await, before waiting for a new callback.
      const lastPresented = presented.current;
      // A second seek inside an already painted frame needlessly restarts
      // decoding from its GOP. Only reuse a verified, unambiguous interval.
      const alreadyInside = expected && !usingCopy && origin() !== null &&
        v.currentTime >= expected.time + playerOffset() &&
        v.currentTime < expected.nextTime + playerOffset();
      if (
        v.readyState >= 2 &&
        !v.seeking &&
        (alreadyInside || Math.abs(v.currentTime - wanted) <= 0.001) &&
        matchesPresentation(
          lastPresented,
          wanted,
          expected,
          sessionId,
          usingCopy,
          playerOffset(),
          origin() !== null,
        )
      )
        return lastPresented;
      const painted = waitForPresented(
        v,
        (metadata: VideoFrameCallbackMetadata) => {
          if (
            token !== playSequence.current ||
            sessionId !== ref.current.source?.sessionId
          ) {
            controller.abort();
            return false;
          }
          const fpsText = ref.current.source?.fps || "30";
          const rate = fpsText.includes("/")
            ? Number(fpsText.split("/")[0]) / Number(fpsText.split("/")[1])
            : Number(fpsText);
          const nominal = Math.max(0.001, 1 / (rate || 30));
          const inExpected =
            expected &&
            matchesPresentation(
              { mediaTime: metadata.mediaTime, sessionId, proxy: usingCopy },
              wanted,
              expected,
              sessionId,
              usingCopy,
              playerOffset(),
              origin() !== null,
            );
          return !!(
            inExpected ||
            (!expected &&
              Math.abs(metadata.mediaTime - wanted) <=
                Math.max(0.15, nominal * 2))
          );
        },
        { signal },
      );
      // Attach rejection handling immediately: seeked and rVFC can arrive in
      // either order. Seeking within the same source frame need not paint again.
      const paintResult = painted.then(
        (metadata) => ({ metadata, error: null as Error | null }),
        (error: Error) => ({ metadata: null, error }),
      );
      const valid = await locatePlayer(seekTime, token, signal);
      const landed = presented.current;
      if (
        valid &&
        !signal.aborted &&
        token === playSequence.current &&
        !v.seeking &&
        Math.abs(v.currentTime - wanted) <= 0.001 &&
        matchesPresentation(
          landed,
          wanted,
          expected,
          sessionId,
          usingCopy,
          playerOffset(),
          origin() !== null,
        )
      ) {
        controller.abort();
        await paintResult;
        return landed;
      }
      const { metadata: raw, error } = await paintResult;
      if (error && !signal.aborted) throw error;
      const metadata = raw as VideoFrameCallbackMetadata | null;
      return valid &&
        metadata &&
        !signal.aborted &&
        token === playSequence.current
        ? {
            mediaTime: metadata.mediaTime,
            presentedFrames: metadata.presentedFrames,
            sessionId,
            proxy: usingCopy,
          }
        : null;
    } finally {
      playerWaiters.current.finish(controller);
    }
  };
  if (!fastQueue.current)
    fastQueue.current = new LatestPosition(
      (t: number) => presentPosition(t),
      (_t: number, frame: any) => {
        if (frame && frame.sessionId === ref.current.source?.sessionId) {
          presented.current = frame;
          setFrame(null);
          setHoldUrl("");
        }
      },
      () => notifySlow.current(),
      () => performance.now(),
      () => playerWaiters.current.cancel(),
    );
  fastQueue.current.locate = (t: number) => presentPosition(t);
  const samplePlayer = () => {
    const v = video.current;
    if (!v || !v.videoWidth || !v.videoHeight) return "";
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 160 / Math.max(v.videoWidth, v.videoHeight));
    canvas.width = Math.max(1, Math.round(v.videoWidth * ratio));
    canvas.height = Math.max(1, Math.round(v.videoHeight * ratio));
    canvas.getContext("2d")?.drawImage(v, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  };
  const lockPresented = async (
    image: {
      mediaTime: number;
      presentedFrames: number;
      sessionId: string;
      proxy: boolean;
    } | null,
  ) => {
    if (
      !image ||
      playIntent.current ||
      image.sessionId !== ref.current.source?.sessionId
    )
      return null;
    presented.current = image;
    video.current?.pause();
    playingRef.current = false;
    setPlaying(false);
    clockRequest.current++;
    // Keep the paused video texture visible. Confirm identity without replacing
    // the displayed frame with a separately decoded image.
    playSequence.current++;
    fastQueue.current?.invalidate();
    void api.cancelPreview();
    setBusy(false);
    targetFrame.current = null;
    setHoldUrl("");
    setFrame(null);
    setMessage("正在确认源帧…");
    const id = ++seekId.current;
    const f = await resolveVisibleFrame(
      image,
      (request: any) => api.resolvePresented({ ...request, firstMediaTime: firstMediaTime() }),
      samplePlayer,
      () =>
        id === seekId.current &&
        image.sessionId === ref.current.source?.sessionId,
    ).catch((error: Error) => {
      if (id !== seekId.current || image.sessionId !== ref.current.source?.sessionId)
        return null;
      setUnconfirmed(true);
      setClockFrame(null);
      throw error;
    });
    if (
      !f ||
      id !== seekId.current ||
      image.sessionId !== ref.current.source?.sessionId
    )
      return null;
    setUnconfirmed(false);
    targetFrame.current = f.index;
    targetTime.current = f.time;
    setTime(f.time);
    setClockFrame({ index: f.index, time: f.time, sessionId: image.sessionId });
    visibleSequence.current = id;
    setFrame({ ...f, sourceId: ref.current.source!.id, url: "" });
    setMessage(`已确认源帧 ${f.index}`);
    return f;
  };
  const pauseAtPresented = async () => {
    playIntent.current = false;
    const v = video.current;
    if (!v) return null;
    const sessionId = ref.current.source?.sessionId;
    let callback = 0;
    try {
      const last = presented.current;
      if (
        last &&
        last.sessionId === sessionId &&
        last.proxy === !!proxyRef.current
      ) {
        v.pause();
        return await lockPresented(last);
      }
      const image = await new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => {
          v.cancelVideoFrameCallback(callback);
          reject(Error("播放器尚未呈现可确认的暂停画面"));
        }, 800);
        callback = v.requestVideoFrameCallback((_now, metadata) => {
          clearTimeout(timer);
          resolve({
            mediaTime: metadata.mediaTime,
            presentedFrames: metadata.presentedFrames,
            sessionId,
            proxy: !!proxyRef.current,
          });
        });
      });
      if (sessionId !== ref.current.source?.sessionId) return null;
      presented.current = image;
      return await lockPresented(image);
    } catch (error) {
      v.pause();
      playingRef.current = false;
      setPlaying(false);
      targetFrame.current = null;
      setHoldUrl("");
      setFrame(null);
      setMessage((error as Error).message);
      return null;
    }
  };
  const scrub = (t: number, final: boolean) => {
    playIntent.current = false;
    stepper.current.reset();
    targetFrame.current = null;
    if (!dragging.current) {
      setUnconfirmed(false);
      setClockFrame(null);
      positionPending.current = null;
      fastQueue.current?.invalidate();
      // Coalesce the first pointer movements before feeding a whole GOP.
      // Pointer-up bypasses this delay and uses the final source index.
      if (
        scrubEngine.current &&
        !scrubEngine.current.decoder.failed &&
        fastQueue.current
      )
        fastQueue.current.last = performance.now();
      playSequence.current++;
      seekId.current++;
      void api.cancelPreview();
      playingRef.current = false;
      video.current?.pause();
      setPlaying(false);
      setBusy(false);
    }
    dragging.current = !final;
    targetTime.current = t;
    setTime(t);
    if (final) {
      playSequence.current++;
      fastQueue.current?.invalidate();
      const token = playSequence.current;
      let confirming = false;
      const work = presentPosition(t, true)
        .catch((error: Error) => {
          // A slow seek can complete after the rVFC deadline. Recheck the
          // always-on observer once before asking for another interaction.
          if (token === playSequence.current && error.message === "等待视频画面超时")
            return presentPosition(t, true);
          throw error;
        })
        .then((image: any) => {
          if (token !== playSequence.current) return null;
          if (!image) throw Error("播放器尚未呈现目标画面，当前源帧待确认");
          if(image.surfaceFrame) return image.surfaceFrame;
          confirming = true;
          return lockPresented(image);
        })
        .catch((error: Error) => {
          if (positionPending.current !== work || dragging.current ||
              (!confirming && token !== playSequence.current)) return null;
          setUnconfirmed(true);
          setClockFrame(null);
          setMessage(error.message || "正在定位，尚未确认源帧");
          return null;
        });
      positionPending.current = work;
      void work.finally(() => {
        if (positionPending.current === work) positionPending.current = null;
      });
      if (pendingProxy.current)
        void work.finally(() => {
          if (pendingProxy.current && !dragging.current) {
            setProxy(pendingProxy.current);
            pendingProxy.current = "";
          }
        });
    } else void fastQueue.current!.request(t);
  };
  const stepFrame = async (delta: number) => {
    if (ref.current.source?.indexState !== "ready") {
      setMessage("正在准备帧索引");
      return;
    }
    if (playingRef.current) await pauseAtPresented();
    await positionPending.current;
    if (
      targetFrame.current === null &&
      presented.current?.sessionId === ref.current.source?.sessionId
    )
      await lockPresented(presented.current).catch((error: Error) =>
        setMessage(error.message),
      );
    if (targetFrame.current === null) {
      setMessage("当前画面尚未确认源帧，无法逐帧移动");
      return;
    }
    video.current?.pause();
    playingRef.current = false;
    setPlaying(false);
    const sessionId = ref.current.source.sessionId;
    if (targetFrame.current !== null) stepper.current.lock(targetFrame.current);
    const pendingStep = stepper.current.move(
      delta,
      targetTime.current,
      ref.current.source.frameCount || frameCount,
      sessionId,
    );
    stepResolution.current = pendingStep;
    try {
      const index = await pendingStep;
      if (index !== null && sessionId === ref.current.source?.sessionId) {
        targetFrame.current = index;
        void seek({ index }, true);
      }
    } finally {
      if (stepResolution.current === pendingStep) stepResolution.current = null;
    }
  };
  const accept = async (result: any, preserve = false) => {
    if (!result) return;
    if (!preserve) {
      setBoardSource("all");
      setVideoScope("current");
      setVideoQuery("");
      setVideoFilter("all");
      setVideoFilterIds([]);
    }
    setHoldUrl("");
    targetFrame.current = null;
    presented.current = null;
    firstPaint.current = null;
    setIndexStatus("");
    setUnconfirmed(false);
    positionPending.current = null;
    clockRequest.current++;
    setCaptureNotice(null);
    fastQueue.current?.invalidate();
    stepper.current.reset();
    playIntent.current = false;
    warnedSlow.current = false;
    if (fastQueue.current) fastQueue.current.samples = [];
    dragging.current = false;
    pendingProxy.current = "";
    if (!preserve) setTab(result.recovered ? "board" : "video");
    setRecoveryStatus("");
    playSequence.current++;
    seekId.current++;
    playingRef.current = false;
    targetTime.current = result.project.source?.position || 0;
    setPlaying(false);
    if (scrubTimer.current) clearTimeout(scrubTimer.current);
    if (fastTimer.current) clearTimeout(fastTimer.current);
    if (!preserve) {
      history.current = [];
      future.current = [];
    }
    ref.current = result.project;
    setP(result.project);
    if (!preserve) setBid(result.project.boards[0].id);
    setFrameCount(result.frameCount);
    if (!preserve) {
      setFormat(result.project.boards[0].export.format);
      setQuality(result.project.boards[0].export.quality);
      setOriginals(result.project.boards[0].export.originals);
      setScale(result.project.boards[0].export.scale || 1);
      setOutput(result.project.boards[0].export.dir || "");
    }
    setSelected([]);
    if (!preserve) {
      setChosen([]);
      setPages([]);
    }
    setProxy("");
    setPlayError(false);
    setFrame(null);
    setTime(result.project.source?.position || 0);
    setSaveLabel(result.recovered ? "恢复项目有未保存修改" : "项目已载入");
    setMessage("项目已载入");
    if (!preserve) setCandidateFilter("all");
    setCandidateQuery("");
    if (!preserve) {
      setPropertyTab("layout");
      setEditView("cards");
    }
    setRev((v) => v + 1);
    if (
      result.project.source?.available &&
      result.project.source?.indexState === "ready"
    )
      await seek({ time: result.project.source?.position || 0 });
  };
  const liveProject = () => {
    const next = {
      ...ref.current,
      sources: [...ref.current.sources],
      source: ref.current.source ? { ...ref.current.source } : null,
    };
    if (next.source) {
      next.source.position = targetTime.current;
      next.source.range = [...next.range];
      next.sources = next.sources.map((s) =>
        s.id === next.source!.id ? next.source! : s,
      );
    }
    return next;
  };
  const switchVideo = async (id: string, index?: number) => {
    if (id === ref.current.source?.id) {
      if (index !== undefined) await seek({ index });
      return;
    }
    if (task.running) {
      if (
        !(await api.confirm(
          "取消当前任务并切换视频？",
          "已完成的候选帧会保留。",
          "取消任务并切换",
        ))
      )
        return;
      await api.cancel();
    }
    playIntent.current = false;
    const token = ++sourceSwitch.current;
    setSwitching(ref.current.sources.find((s) => s.id === id)?.name || "视频");
    playingRef.current = false;
    video.current?.pause();
    setPlaying(false);
    seekId.current++;
    playSequence.current++;
    nearId.current++;
    fastQueue.current?.invalidate();
    void api.cancelPreview();
    try {
      const result = await api.activateSource(liveProject(), id);
      if (token !== sourceSwitch.current || !result) return;
      result.project = {
        ...ref.current,
        sources: result.project.sources,
        source: result.project.source,
        activeSourceId: id,
        range: result.project.range,
      };

      await accept(result, true);
      setSaveLabel("有未保存修改");
      if (index !== undefined) {
        await api
          .resolvePosition({
            sessionId: result.project.source.sessionId,
            time: 0,
          })
          .catch(() => null);
        if (result.project.source.indexState !== "ready")
          await waitSourceReady(id);
        await seek({ index });
      }
    } finally {
      if (token === sourceSwitch.current) setSwitching("");
    }
  };
  const waitSourceReady = async (id: string) => {
    for (let n = 0; n < 1800; n++) {
      const s = ref.current.source;
      if (s?.id !== id) throw Error("素材已切换");
      if (s.indexState === "ready") return;
      if (!s.available || s.indexState === "error")
        throw Error(s.preparationError || "源视频不可用");
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error("帧索引准备超时");
  };
  const recall = async (a: Asset) => {
    await switchVideo(a.sourceId, a.index);
    setTab("video");
  };
  const markableFrame =
    source?.available &&
    source.indexState === "ready" &&
    !playing &&
    !busy &&
    clockFrame &&
    clockFrame.sessionId === source.sessionId &&
    visibleSequence.current === seekId.current &&
    clockFrame.index === targetFrame.current
      ? clockFrame
      : null;
  const addVideoMarker = () => {
    const current = ref.current;
    const active = current.source;
    if (
      !active ||
      !markableFrame ||
      active.sessionId !== markableFrame.sessionId ||
      visibleSequence.current !== seekId.current ||
      dragging.current ||
      playIntent.current
    )
      return;
    const { index, time } = markableFrame;
    if (current.markers?.some((m) => m.sourceId === active.id && m.index === index)) {
      setMessage("当前帧已有拉片标记");
      return;
    }
    commit((next) => {
      next.markers = [
        ...(next.markers ?? []),
        { id: uid(), sourceId: active.id, index, time },
      ];
    });
    setMessage(`已标记 ${tc(time, index, active.id)}`);
  };
  const importVideo = async (file?: string | string[]) =>
    command.perform("正在导入视频…", () =>
      run(async () => {
        const before = ref.current.source?.id;
        const result = await api.importVideos(liveProject(), file);
        if (!result) return;
        if (before) {
          const next = { ...ref.current, sources: result.project.sources };
          ref.current = next;
          setP(next);
          setRev((v) => v + 1);
        } else await accept(result, true);
        setTab("video");
        setSaveLabel("有未保存修改");
        setMessage("已添加 " + result.added + " 个视频素材");
        if (result.errors?.length) setError(result.errors.join("\n"));
      }),
    );
  const addAsset = useCallback(
    (a: Asset, intoBoard = false) => {
      commit((n) => {
        const existing = n.assets.find((x) => x.id === a.id);
        if (existing) existing.hidden = false;
        else n.assets.push(a);
        if (intoBoard) {
          const b = n.boards.find((x) => x.id === bid) || n.boards[0];
          b.items.push({ id: uid(), assetId: a.id, note: "", group: "" });
        }
      }, false);
      setMessage(`已截取 ${tc(a.time, a.index, a.sourceId)}`);
    },
    [bid, commit],
  );
  useEffect(() => {
    if (
      tab !== "video" ||
      playing ||
      busy ||
      !frame ||
      clockFrame?.index !== frame.index ||
      source?.indexState !== "ready" ||
      source.proxyState === "loading"
    )
      return;
    const { index, sessionId } = frame;
    if (
      !sessionId ||
      ref.current.assets.some(
        (a) => a.sourceId === source.id && a.index === index,
      )
    )
      return;
    let started = false;
    const timer = setTimeout(() => {
      if (
        dragging.current ||
        playIntent.current ||
        playingRef.current ||
        targetFrame.current !== index ||
        ref.current.source?.sessionId !== sessionId
      )
        return;
      started = true;
      void api.prepareCapture({ index, sessionId }).catch(() => {});
    }, 80);
    return () => {
      clearTimeout(timer);
      if (started)
        void api.prepareCapture({ cancel: true, sessionId }).catch(() => {});
    };
  }, [
    tab,
    playing,
    busy,
    frame?.index,
    frame?.sessionId,
    clockFrame?.index,
    source?.indexState,
    source?.proxyState,
  ]);
  const quotePlayerFrame = async (): Promise<AssistantFrame> => {
    const active = ref.current.source;
    if (!active?.available || !active.sessionId)
      throw Error("请先加载可用的视频。");
    if (active.indexState !== "ready") throw Error("正在准备帧索引，请稍候。");
    const player = video.current;
    if (
      switching ||
      dragging.current ||
      busy ||
      positionPending.current ||
      stepResolution.current ||
      holdUrl ||
      (!frame?.url && !frame?.surface && player?.seeking)
    )
      throw Error("画面正在定位，请等待中央预览就绪后重试。");
    let index: number;
    if (playingRef.current) {
      if (
        !presented.current ||
        presented.current.sessionId !== active.sessionId ||
        !player ||
        player.readyState < 2
      )
        throw Error("播放器尚未呈现画面，请稍候。");
      const visible = await pauseAtPresented();
      if (!visible) throw Error("当前画面无法确认源帧，请定位后重试。");
      index = visible.index;
    } else {
      if (
        playIntent.current ||
        frame?.sessionId !== active.sessionId ||
        visibleSequence.current !== seekId.current ||
        frame.index !== targetFrame.current
      )
        throw Error("当前画面尚未确认，请等待定位完成。");
      index = frame.index;
    }
    return api.assistantFrame(active.sessionId, index);
  };
  const capture = async (intoBoard = false) => {
    if (captureRunning.current) return;
    if (ref.current.source?.indexState !== "ready") {
      setMessage("正在准备帧索引");
      return;
    }
    captureRunning.current = true;
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setCaptureNotice({ text: "正在截取…" });
    const sessionId = ref.current.source.sessionId;
    try {
      if (playingRef.current) await pauseAtPresented();
      await positionPending.current;
      if (targetFrame.current === null)
        throw Error("当前画面尚未确认源帧，无法截取");
      await stepResolution.current;
      const captureSequence = seekId.current;
      const exact = await api.resolvePosition({
        index: targetFrame.current,
        sessionId,
      });
      if (
        !exact ||
        sessionId !== ref.current.source?.sessionId ||
        captureSequence !== seekId.current ||
        exact.index !== targetFrame.current
      )
        throw Error("定位已改变，请重新截取");
      const asset = await api.capture(exact.index, "manual", sessionId);
      if (sessionId !== ref.current.source?.sessionId) return;
      const exists = ref.current.assets.some(
        (a) => a.id === asset.id && !a.hidden,
      );
      addAsset(asset, intoBoard);
      setCaptureNotice({
        image: asset.thumbUrl,
        text:
          (intoBoard
            ? "已加入故事版"
            : exists
              ? "该帧已存在，已复用"
              : "已截取") +
          " · " +
          tc(asset.time, asset.index),
      });
      noticeTimer.current = setTimeout(() => setCaptureNotice(null), 2200);
    } catch (e) {
      setCaptureNotice(null);
      setError((e as Error).message);
    } finally {
      captureRunning.current = false;
    }
  };
  const undo = () => {
    const entry = history.current.pop();
    if (!entry) return;
    future.current.push(snapshot(ref.current));
    const prev = restore(ref.current, entry);
    ref.current = prev;
    setP(prev);
    setRev((v) => v + 1);
    void api.setDirty(prev);
    setSaveLabel("有未保存修改");
  };
  const redo = () => {
    const entry = future.current.pop();
    if (!entry) return;
    history.current.push(snapshot(ref.current));
    const next = restore(ref.current, entry);
    ref.current = next;
    setP(next);
    setRev((v) => v + 1);
    void api.setDirty(next);
    setSaveLabel("有未保存修改");
  };
  const togglePlay = () => {
    if (!video.current) return;
    if (playingRef.current) {
      fastQueue.current?.invalidate();
      const work = pauseAtPresented();
      positionPending.current = work;
      void work.finally(() => {
        if (positionPending.current === work) positionPending.current = null;
      });
    } else {
      playIntent.current = true;
      setUnconfirmed(false);
      stepper.current.reset();
      if (scrubTimer.current) clearTimeout(scrubTimer.current);
      if (fastTimer.current) clearTimeout(fastTimer.current);
      const pending = positionPending.current;
      void Promise.resolve(pending)
        .then(async () => {
          fastQueue.current?.invalidate();
          targetFrame.current = null;
          const token = ++playSequence.current;
          seekId.current++;
          void api.cancelPreview();
          setBusy(false);
          scrubEngine.current?.decoder.cancel();
          if (
            (scrubCanvas.current && !scrubCanvas.current.hidden) ||
            (pending && scrubEngine.current)
          ) {
            const paint = await presentPosition(targetTime.current, true, true);
            if (paint) presented.current = paint;
            return { token, valid: !!paint };
          }
          return {
            token,
            valid: await locatePlayer(targetTime.current, token),
          };
        })
        .then(async ({ token, valid }) => {
          if (!valid || token !== playSequence.current) return;
          playingRef.current = true;
          setPlaying(true);
          await video.current?.play();
        })
        .catch(() => {
          playIntent.current = false;
          playingRef.current = false;
          setPlaying(false);
          setPlayError(true);
        });
    }
  };
  useEffect(
    () =>
      api.onEvent((e: any) => {
        if (e.type === "recovery" && e.projectId === ref.current.id)
          setRecoveryStatus(
            e.state === "ready"
              ? "恢复副本已更新 " + new Date(e.updated).toLocaleTimeString()
              : "恢复副本更新失败：" + e.message,
          );
        if (e.type === "notice") setMessage(e.message);
        if (e.type === "sourceThumbnail" && e.projectId === ref.current.id) {
          const next = {
            ...ref.current,
            sources: ref.current.sources.map((s) =>
              s.id === e.sourceId ? { ...s, thumbnailUrl: e.url } : s,
            ),
          };
          ref.current = next;
          setP(next);
        }
        if (e.type === "sourceMetadata" && e.projectId === ref.current.id) {
          const next = {
            ...ref.current,
            sources: ref.current.sources.map((s) =>
              s.id === e.source.id ? { ...s, ...e.source } : s,
            ),
          };
          ref.current = next;
          setP(next);
          setRev((v) => v + 1);
        }
        if (
          e.type === "sourceReady" &&
          e.source.id === ref.current.source?.id &&
          e.sessionId === ref.current.source?.sessionId
        ) {
          const wasReady = ref.current.source?.indexState === "ready";
          if (e.source.indexState !== "loading") setIndexStatus("");
          else if (e.phase) {
            const count = Number(e.indexed).toLocaleString("zh-CN");
            setIndexStatus(e.phase === "edges" ? "正在核验首尾帧"
              : e.phase === "samples" ? `已扫描 ${count} 个样本`
              : e.indexed ? `已解析 ${count} 帧` : "");
          }
          const next = {
            ...ref.current,
            source: {
              ...ref.current.source,
              ...e.source,
              range: ref.current.range,
              position: ref.current.source?.position,
            },
            sources: e.indexed
              ? ref.current.sources
              : ref.current.sources.map((s) =>
                  s.id === e.source.id ? { ...s, ...e.source } : s,
                ),
          };
          ref.current = next;
          setP(next);
          setFrameCount(e.frameCount);
          if (e.source.preparationError) setError(e.source.preparationError);
          if (
            !wasReady &&
            e.source.indexState === "ready" &&
            !playingRef.current &&
            !dragging.current
          ) {
            if (positionPending.current) return;
            const paint = presented.current;
            // The first unseeked picture used to calibrate the clock must
            // not overwrite a nonzero position being restored from disk.
            const restoring = targetTime.current > 0 && paint?.presentedFrames === 1 &&
              Math.abs(paint.mediaTime - (paint.proxy ? 0 : playerOffset())) <= 0.000002;
            if (paint?.sessionId === e.sessionId && !restoring)
              void lockPresented(paint).catch((error: Error) =>
                setMessage(error.message),
              );
            else void seek({ time: targetTime.current });
          }
        }
        if (e.type === "task") setTask(e);
        if (e.type === "asset") addAsset(e.asset);
        if (e.type === "requestSave") void save();
      }),
    [addAsset, save],
  );
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let active = true,
      id = 0,
      lastUi = -Infinity,
      clockPending = false;
    const sessionId = source?.sessionId,
      usingCopy = !!proxy;
    const tick = (_now: number, metadata: VideoFrameCallbackMetadata) => {
      if (
        !active ||
        video.current !== v ||
        ref.current.source?.sessionId !== sessionId ||
        !!proxyRef.current !== usingCopy
      )
        return;
      // Paused seeks paint too. Recording them only while playing loses the
      // final scrub frame and leaves a static overlay waiting for a second move.
      presented.current = {
        mediaTime: metadata.mediaTime,
        presentedFrames: metadata.presentedFrames,
        sessionId: sessionId || "",
        proxy: usingCopy,
      };
      if (playingRef.current) {
        const proxy = usingCopy;
        const t = Math.max(
          0,
          metadata.mediaTime - (proxy ? 0 : playerOffset()),
        );
        targetTime.current = t;
        // Keep exact presentation in refs; update the React workspace at most 12.5 Hz.
        if (_now - lastUi >= 80) {
          lastUi = _now;
          setHoldUrl("");
          setTime(t);
        }
        if (
          !clockPending &&
          ref.current.source?.indexState === "ready" &&
          performance.now() - lastClockRequest.current >= 250
        ) {
          clockPending = true;
          lastClockRequest.current = performance.now();
          const id = ++clockRequest.current;
          void api
            .resolvePresented({
              sessionId,
              mediaTime: metadata.mediaTime,
              firstMediaTime: firstMediaTime(),
              proxy,
            })
            .then((f: any) => {
              if (
                active &&
                id === clockRequest.current &&
                playingRef.current &&
                sessionId === ref.current.source?.sessionId
              )
                setClockFrame(f);
            })
            .catch(() => {
              if (active && id === clockRequest.current) setClockFrame(null);
            })
            .finally(() => {
              clockPending = false;
            });
        }
      }
      id = v.requestVideoFrameCallback(tick);
    };
    id = v.requestVideoFrameCallback(tick);
    return () => {
      active = false;
      v.cancelVideoFrameCallback(id);
    };
  }, [source?.id, source?.sessionId, proxy, tab]);
  const shellMenus: ShellCommand[][] = [
    [
      { id: "home", label: "返回首页" },
      { id: "bundle", label: "打包项目…", disabled: !source || task.running },
      { id: "import", label: "导入视频…", disabled: task.running },
      {
        id: "open",
        label: "打开项目…",
        shortcut: "Ctrl+O",
        disabled: task.running,
      },
      {
        id: "save",
        label: "保存",
        shortcut: "Ctrl+S",
        disabled: !source || task.running,
      },
      {
        id: "saveAs",
        label: "另存为…",
        shortcut: "Ctrl+Shift+S",
        disabled: !source || task.running,
      },
      { id: "export", label: "进入故事版导出" },
      { id: "exit", label: "退出", shortcut: "Alt+F4" },
    ],
    [
      {
        id: "undo",
        label: "撤销",
        shortcut: "Ctrl+Z",
        disabled: !history.current.length,
      },
      {
        id: "redo",
        label: "重做",
        shortcut: "Ctrl+Shift+Z",
        disabled: !future.current.length,
      },
    ],
    [
      { id: "video", label: "视频与抽帧" },
      { id: "board", label: "故事版编辑" },
      { id: "export", label: "导出" },
      ...[
        { id: "cards", label: "卡片编辑" },
        { id: "exact", label: "精确预览" },
        { id: "page", label: "适合整页" },
        { id: "width", label: "适合宽度" },
        { id: "single", label: "单页浏览" },
        { id: "continuous", label: "连续浏览" },
      ].map((c) => ({ ...c, disabled: tab !== "board" })),
      { id: "reset", label: "恢复默认界面" },
    ],
    [
      { id: "help", label: "快捷键说明" },
      { id: "usage", label: "打开中文使用说明" },
      { id: "about", label: "关于镜序" },
    ],
  ];
  const holdPlayer = () => {
    const v = video.current;
    if (!v || v.readyState < 2 || (!playingRef.current && (frame?.url || frame?.surface))) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      canvas.getContext("2d")!.drawImage(v, 0, 0, canvas.width, canvas.height);
      setHoldUrl(canvas.toDataURL("image/png"));
    } catch {}
  };
  const requestCompatibility = () => {
    const sessionId = ref.current.source?.sessionId;
    if (!sessionId) return;
    audioCompatibilityRequested.current = sessionId;
    return run(async () => {
      let result;
      try {
        const supportsFlac = document.createElement("audio")
          .canPlayType('audio/mp4; codecs="flac"') === "probably";
        result = await api.proxy(sessionId, supportsFlac);
      } catch (error) {
        if (sessionId !== ref.current.source?.sessionId) return;
        throw error;
      }
      if (!result || sessionId !== ref.current.source?.sessionId) return;
      if (dragging.current) pendingProxy.current = result;
      else {
        holdPlayer();
        fastQueue.current?.invalidate();
        playSequence.current++;
        video.current?.pause();
        playingRef.current = false;
        setPlaying(false);
        setProxy(result);
      }
      setPlayError(false);
    });
  };
  useEffect(() => {
    const sessionId = source?.sessionId;
    if (
      !sessionId ||
      tab !== "video" ||
      !source.available ||
      source.indexState !== "ready" ||
      !needsCompatibleAudio ||
      task.running ||
      audioCompatibilityRequested.current === sessionId
    )
      return;
    void requestCompatibility();
  }, [
    source?.sessionId,
    source?.available,
    source?.indexState,
    needsCompatibleAudio,
    tab,
    task.running,
  ]);
  notifySlow.current = () => {
    if (
      warnedSlow.current ||
      proxyRef.current ||
      !ref.current.source?.available
    )
      return;
    warnedSlow.current = true;
    setMessage("检测到原片播放或定位较慢，预览保持原片画质。");
  };
  useEffect(() => {
    if (playError)
      setMessage(
        proxy
          ? "兼容封装仍无法播放，可返回原片或使用逐帧原图查看。"
          : "播放器无法直接播放当前编码；不会自动降低画质，可尝试原画兼容封装。",
      );
  }, [playError, source?.sessionId, proxy]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || menuOpen) return;
      if (bundleOpen) return;
      if (about || help) {
        if (e.key === "Escape") {
          setAbout(null);
          setHelp(false);
        }
        return;
      }
      if (e.key === "Escape" && expandedPreview) {
        e.preventDefault();
        setExpandedPreview(false);
        return;
      }
      const input = (e.target as HTMLElement)?.closest(
        'input,textarea,select,[contenteditable="true"]',
      );
      if (near || large || dialogState) return;
      const command = keyboardCommand(e.key, e.ctrlKey, e.shiftKey, !!input);
      if (command) {
        e.preventDefault();
        executeCommand(command);
        return;
      }
      if (input || e.altKey || e.ctrlKey) return;
      if (tab !== "video" || !source?.available) return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      }
      if (
        (e.key === "ArrowRight" || e.key === "ArrowLeft") &&
        source.indexState === "ready"
      ) {
        e.preventDefault();
        void stepFrame(e.key === "ArrowRight" ? 1 : -1);
      }
      if (e.key.toLowerCase() === "s" && !e.ctrlKey) void capture();
      if (e.key.toLowerCase() === "i")
        commit((n) => {
          n.range[0] = time;
        });
      if (e.key.toLowerCase() === "o")
        commit((n) => {
          n.range[1] = time;
        });
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });
  useEffect(() => {
    setFormat(board.export.format);
    setQuality(board.export.quality);
    setOriginals(board.export.originals);
    setScale(board.export.scale || 1);
    setOutput(board.export.dir || "");
  }, [board.id]);
  useEffect(() => {
    if (!grid.current) return;
    const r = new ResizeObserver((es) => {
      if (!es[0].contentRect.width) return;
      setGridWidth(es[0].contentRect.width);
      setGridHeight(es[0].contentRect.height);
    });
    r.observe(grid.current);
    return () => r.disconnect();
  }, [tab]);
  useLayoutEffect(() => {
    previewId.current++;
    setPages([]);
    setPreviewError("");
  }, [p.id, bid, tab, editView]);
  const visiblePreviewPages = useCallback((wanted: number[]) => {
    setPreviewWanted((old) =>
      old.join(",") === wanted.join(",") ? old : wanted,
    );
  }, []);
  const wantedKey = previewWanted.join(",");
  const renderPreview = useCallback(async () => {
    const id = ++previewId.current;
    const stamp = `${p.id}:${board.id}:${rev}:${tab}:${editView}`;
    setPreviewError("");
    if (!board.items.length) {
      setPages([]);
      setPreviewBusy(false);
      return;
    }
    setPreviewBusy(true);
    try {
      const result =
        tab === "board" && editView === "cards"
          ? (await api.boardLayout(ref.current, board.id, rev)).pages
          : await api.preview(ref.current, board.id, { pages: previewWanted });
      if (id === previewId.current) {
        const reuse = previewStamp.current === stamp;
        previewStamp.current = stamp;
        setPages((old) =>
          result.map((pg: PageImage) => ({
            ...pg,
            url:
              pg.url ||
              (reuse ? old.find((x) => x.page === pg.page)?.url : "") ||
              "",
          })),
        );
      }
    } catch (e) {
      if (id === previewId.current && (e as Error).message !== "预览已更新") {
        setPages([]);
        setPreviewError((e as Error).message);
        setError((e as Error).message);
      }
    } finally {
      if (id === previewId.current) setPreviewBusy(false);
    }
  }, [p.id, board.id, board.items.length, tab, editView, rev, wantedKey]);
  useEffect(() => {
    if (tab === "video" || tab === "home") return;
    previewId.current++;
    setPreviewBusy(true);
    const timer = setTimeout(() => void renderPreview(), 120);
    return () => {
      clearTimeout(timer);
      previewId.current++;
    };
  }, [rev, tab, bid, editView, renderPreview, source?.indexState]);
  const selection = (a: Asset, e: React.MouseEvent) => {
    const list = tab === "board" ? visibleCandidate : videoCandidate;
    if (e.shiftKey && anchor.current) {
      const i = list.findIndex((x) => x.id === anchor.current),
        j = list.findIndex((x) => x.id === a.id);
      setSelected(
        list
          .slice(Math.max(0, Math.min(i, j)), Math.max(i, j) + 1)
          .map((x) => x.id),
      );
    } else if (e.ctrlKey || e.metaKey)
      setSelected((s) =>
        s.includes(a.id) ? s.filter((id) => id !== a.id) : [...s, a.id],
      );
    else setSelected([a.id]);
    anchor.current = a.id;
  };
  const addSelected = () => appendCandidates(selected);
  const nearby = async (item: Item, center?: number) => {
    let token = ++nearId.current;
    setNearTarget(item.id);
    setNear([]);
    setBusy(true);
    await run(async () => {
      const a = assets.get(item.assetId)!;
      await switchVideo(a.sourceId);
      token = ++nearId.current;
      await waitSourceReady(a.sourceId);
      const n = center ?? a.index;
      if (token !== nearId.current) return;
      const results = await api.nearbyPreview({
        index: n,
        sessionId: ref.current.source?.sessionId,
      });
      if (token === nearId.current && results) setNear(results);
    });
    if (token === nearId.current) setBusy(false);
  };
  const replace = async (preview: PreviewFrame) => {
    const token = nearId.current,
      target = nearTarget,
      boardId = board.id;
    setBusy(true);
    await run(async () => {
      const a: Asset = await api.capture(
        preview.index,
        "manual",
        preview.sessionId,
      );
      if (token !== nearId.current) return;
      commit((n) => {
        const item = n.boards
          .find((x) => x.id === boardId)
          ?.items.find((i) => i.id === target);
        if (!item) return;
        if (!n.assets.some((x) => x.id === a.id)) n.assets.push(a);
        item.assetId = a.id;
      });
      setNear(null);
      setMessage("已替换当前格子，位置、备注与分组保持不变");
    });
    if (token === nearId.current) setBusy(false);
  };
  const textDialog = (
    title: string,
    value: string,
    action: (v: string) => void,
  ) => setDialogState({ title, value, action });
  const arrangePair = () => {
    if (chosen.length !== 2) {
      setError("请按 Ctrl 选择两张图片组成衔接对");
      return;
    }
    editBoard((b) => {
      const picked = b.items.filter((i) => chosen.includes(i.id)),
        pair = uid();
      const index = b.items.findIndex((i) => chosen.includes(i.id));
      b.items = b.items.filter((i) => !chosen.includes(i.id));
      picked.forEach((i) => {
        i.pair = pair;
        i.pairLabel = String(
          new Set(b.items.map((i) => i.pair).filter(Boolean)).size + 1,
        );
      });
      b.items.splice(index, 0, ...picked);
    });
  };
  const appendCandidates = (ids: string[], onlyUnused = false) => {
    const ordered = (
      tab === "video" ? videoCandidate : visibleCandidate
    ).filter((a) => ids.includes(a.id));
    const next = appendFrames(
      board,
      candidate,
      onlyUnused ? ids : ordered.map((a) => a.id),
      onlyUnused,
      uid,
    );
    {
      const rank = new Map(
        (onlyUnused ? candidate : ordered).map((a, i) => [a.id, i]),
      );
      next.items = [
        ...board.items,
        ...next.items
          .slice(board.items.length)
          .sort(
            (a: any, b: any) =>
              (rank.get(a.assetId) ?? 0) - (rank.get(b.assetId) ?? 0),
          ),
      ];
    }
    const count = next.items.length - board.items.length;
    if (!count) {
      setMessage("没有待添加的候选帧");
      return;
    }
    editBoard((b) => {
      b.items = next.items;
    });
    setMessage(`已追加 ${count} 张，已有编排保持不变`);
  };
  const drag = useBoardDrag(
    p.id + ":" + board.id + ":" + tab,
    (payload, target) => {
      try {
        if (payload.kind === "asset") {
          if (target === "append") {
            appendCandidates(payload.ids);
            return;
          }
          if (payload.ids.length !== 1) {
            setMessage("多张图片不能替换一个格子，请拖到空位或添加图片区域");
            return;
          }
          if (!assets.has(payload.ids[0])) return;
          if (
            board.items.find((i) => i.id === target)?.assetId === payload.ids[0]
          )
            return;
          const next = replaceFrame(board, target, payload.ids[0]);
          editBoard((b) => {
            b.items = next.items;
          });
          setChosen([target]);
          setPropertyTab("item");
          setMessage("已替换图片，位置、备注、分组与衔接关系保持不变");
        } else if (target !== "append") {
          const next = swapFrames(board, payload.ids[0], target);
          if (next === board) return;
          editBoard((b) => {
            b.items = next.items;
          });
          setMessage("已交换位置，其他图片保持不变");
        }
      } catch (e) {
        setError((e as Error).message);
      }
    },
  );
  const exportNow = async (kind: string) =>
    command.perform("正在导出…", () =>
      run(async () => {
        let dir = output;
        if (!dir) {
          dir = await api.chooseDirectory();
          if (!dir) return;
          setOutput(dir);
          editBoard((b) => {
            b.export.dir = dir;
          });
        }
        const settings = { dir, format, quality, scale, originals };
        const files =
          kind === "images"
            ? await api.exportImages(ref.current, selected, settings)
            : await api.exportBoard(ref.current, board.id, settings);
        setMessage(`已导出 ${files.length} 个文件 · ${dir}`);
      }),
    );
  const { gutter, cols, cardWidth, rowH, startRow, endRow } =
    candidateLayout(gridWidth, gridHeight, thumbSize, scroll, videoCandidate.length);
  const visible = videoCandidate.slice(startRow * cols, endRow * cols);
  return (
    <div
      className="app"
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          e.currentTarget.classList.remove("file-hover");
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.currentTarget.classList.add("file-hover");
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.currentTarget.classList.remove("file-hover");
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          void importVideo(
            Array.from(e.dataTransfer.files).map((f) => api.filePath(f)),
          );
        }
      }}
    >
      <WindowShell
        menus={shellMenus}
        execute={executeCommand}
        onOpenChange={setMenuOpen}
      >
        <AppHeader
          tab={tab}
          setTab={(id) => executeCommand(id)}
          status={command.label || saveLabel}
          disabled={!source || task.running || !!command.label}
          onSave={() => executeCommand("save")}
          undo={() => executeCommand("undo")}
          redo={() => executeCommand("redo")}
          canUndo={!!history.current.length}
          canRedo={!!future.current.length}
        />
      </WindowShell>
      {error && (
        <div role="alert" className="error">
          {error}
          <button onClick={() => setError("")}>关闭</button>
        </div>
      )}
      {tab === "home" ? (
        <ProjectHome
          onOpen={() => executeCommand("open")}
          onImport={() => executeCommand("import")}
          onAccept={accept}
          onError={setError}
          onResume={() => setTab("board")}
          hasProject={!!source}
        />
      ) : tab === "video" ? (
        <main
          className={
            "video-workspace" + (expandedPreview ? " preview-expanded" : "")
          }
          style={{
            gridTemplateColumns: expandedPreview
              ? `minmax(${videoViewerMin}px,1fr)`
              : `${videoActualLeft}px minmax(${videoViewerMin}px,1fr) ${videoActualRight}px`,
          }}
        >
          <VideoSidebar
            active={videoPanel}
            collapsed={videoLeftCollapsed}
            onToggle={() => setVideoLeftCollapsed((v) => !v)}
            onSelect={(panel) => {
              setVideoPanel(panel);
              setVideoLeftCollapsed(!videoLeftCollapsed && videoPanel === panel);
            }}
            library={
              <VideoSourcePanel
                source={source}
                sources={p.sources}
                assets={p.assets}
                onActivate={(id) => void run(() => switchVideo(id))}
                onRelink={(id) =>
                  void run(async () => {
                    const r = await api.relink(liveProject(), id);
                    if (r) await accept(r, true);
                  })
                }
                onImport={() => void importVideo()}
                disabled={task.running || !!command.label}
              />
            }
            divider={
              <PanelDivider
                side="left"
                width={videoActualLeft}
                label="调整素材栏宽度"
                onResize={(width) => resizeVideo("left", width)}
              />
            }
            assistant={
              <AssistantPanel
                assistant={assistant}
                getFrame={quotePlayerFrame}
                hasSource={!!source?.available}
              />
            }
            markers={
              <VideoMarkerPanel
                markers={p.markers ?? []}
                sources={p.sources}
                canAdd={!!markableFrame}
                disabled={task.running || !!command.label || !!switching || busy}
                onAdd={addVideoMarker}
                onJump={({ sourceId, index }) => void run(() => switchVideo(sourceId, index))}
                onRemove={(id) =>
                  commit((next) => {
                    next.markers = next.markers?.filter((marker) => marker.id !== id);
                  })
                }
              />
            }
          />
          <section
            className={
              "viewer-panel " + (sourceDrag ? "source-drop-active" : "")
            }
            onDragOver={(e) => {
              if (
                e.dataTransfer.types.includes("application/x-frameboard-source")
              ) {
                e.preventDefault();
                e.stopPropagation();
                setSourceDrag(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node))
                setSourceDrag(false);
            }}
            onDrop={(e) => {
              const id = e.dataTransfer.getData(
                "application/x-frameboard-source",
              );
              if (id) {
                e.preventDefault();
                e.stopPropagation();
                setSourceDrag(false);
                void run(() => switchVideo(id));
              }
            }}
          >
            {sourceDrag && (
              <div className="source-drop-label">
                松开以加载此视频 · 保留全部已截画面
              </div>
            )}
            {switching && (
              <div className="source-switch-mask" role="status">
                正在加载 {switching}…
              </div>
            )}
            {!source ? (
              <div className="empty-video">
                <div className="film-symbol">
                  <Icon name="video" />
                </div>
                <h1>拖入视频开始抽帧</h1>
                <p>可同时导入多个视频，在素材库中切换。</p>
                <button className="primary" onClick={() => void importVideo()}>
                  <Icon name="folder" />选择本地视频
                </button>
                <small>
                  MP4 · MOV · MKV · WebM
                  <br />
                  视频在本机处理 · AI 请求可发送主动引用的画面
                </small>
              </div>
            ) : (
              <>
                {!source.available && (
                  <div className="warning">
                    源视频不可用。已保存原图仍可编辑和导出。
                    <button
                      onClick={() =>
                        void run(async () => accept(await api.relink(p)))
                      }
                    >
                      重新定位源视频
                    </button>
                  </div>
                )}
                <div className="preparation-status">
                  <span>
                    {!source.available
                      ? "源视频不可用 · 新抽帧与附近帧替换已停用"
                      : source.indexState === "ready"
                        ? "精确帧已就绪"
                        : source.indexState === "error"
                          ? "索引准备失败"
                          : `准备帧索引 · ${indexStatus || "可播放和拖动浏览"}`}{" "}
                    ·{" "}
                    {!source.available
                      ? "已有图片可离线导出"
                      : source.hashState === "ready"
                        ? "指纹已验证"
                        : "后台验证指纹"}
                  </span>
                  <button
                    className="expand-preview"
                    aria-pressed={expandedPreview}
                    onClick={() => setExpandedPreview((v) => !v)}
                  >
                    <Icon name="expand" />{expandedPreview ? "返回工作区 · Esc" : "放大预览"}
                  </button>
                  <span
                    className="preview-quality"
                    title="不缩小分辨率，不重新编码视频"
                  >
                    {proxy
                      ? needsCompatibleAudio
                        ? `原画 · ${source.proxyAudioCodec === "flac" ? "FLAC" : "AAC"} 音轨`
                        : "原画兼容封装"
                      : needsCompatibleAudio && source.proxyState === "loading"
                        ? audioPreparationLabel
                        : "原片播放"} · {source.width} ×{" "}
                    {source.height}
                  </span>
                  {proxy && (
                    <button
                      onClick={() => {
                        holdPlayer();
                        fastQueue.current?.invalidate();
                        playSequence.current++;
                        pendingProxy.current = "";
                        setPlayError(false);
                        setProxy("");
                      }}
                    >
                      返回原片
                    </button>
                  )}
                  {needsCompatibleAudio &&
                    source.available &&
                    !proxy &&
                    source.proxyState !== "loading" &&
                    !playError && (
                      <button
                        disabled={source.indexState !== "ready" || task.running}
                        title="自动转换默认的杜比音轨以兼容播放"
                        onClick={() => void requestCompatibility()}
                      >
                        {source.proxyState === "error"
                          ? "重试兼容音轨"
                          : "启用兼容音轨"}
                      </button>
                    )}
                </div>
                {source.proxyState === "loading" && (
                  <button
                    onClick={() => {
                      warnedSlow.current = true;
                      void api.cancelProxy(source.sessionId);
                    }}
                  >
                    {needsCompatibleAudio ? "取消兼容音轨" : "取消兼容封装"}
                  </button>
                )}
                <div
                  className="player"
                  data-display={frame?.surface && !playing ? "surface" : frame?.url ? "image" : "video"}
                >
                  <video
                    key={source.sessionId || source.id}
                    data-session={source.sessionId}
                    crossOrigin="anonymous"
                    preload="auto"
                    ref={video}
                    src={proxy || source.url || undefined}
                    className={playing || !frame?.url ? "show" : "hide"}
                    onLoadedMetadata={async (event) => {
                      const el = event.currentTarget;
                      const token = playSequence.current;
                      // Observe the native first picture before restoring a saved
                      // position. Never learn an origin from a scrub or a proxy.
                      if (!proxy && source.startTime && source.sessionId &&
                          firstMediaTime() === undefined && !el.seeking && !el.played.length) {
                        const controller = playerWaiters.current.create();
                        const cancel = () => controller.abort();
                        el.addEventListener("seeking", cancel, { once: true });
                        const first = await waitForPresented(el, () => true,
                          {signal: controller.signal, timeout: 500}).catch(() => null);
                        el.removeEventListener("seeking", cancel);
                        playerWaiters.current.finish(controller);
                        if (video.current !== el || ref.current.source?.sessionId !== source.sessionId ||
                            proxyRef.current || token !== playSequence.current) return;
                        if (first?.presentedFrames === 1 && !el.seeking &&
                            presentationOrigin(source.startTime, first.mediaTime) !== null)
                          firstPaint.current = {sessionId: source.sessionId, time: first.mediaTime};
                      }
                      void locatePlayer(
                        targetTime.current,
                        playSequence.current,
                      )
                        .then((valid) => {
                          if (valid && playIntent.current) {
                            playingRef.current = true;
                            setPlaying(true);
                            void video.current?.play();
                          } else if (valid && !frame?.url && (proxyRef.current ||
                            (targetFrame.current!==null && !frame))) {
                            // Release the hold image only after the new proxy has
                            // actually presented its matching paused frame.
                            void presentPosition(targetTime.current, true, true)
                              .then((image) =>
                                !playIntent.current
                                  ? lockPresented(image)
                                  : null,
                              )
                              .catch((error: Error) =>
                                setMessage(error.message),
                              );
                          }
                        })
                        .catch(() => {});
                    }}
                    onTimeUpdate={() => {}}
                    onError={() => setPlayError(true)}
                    onEnded={() => {
                      playIntent.current = false;
                      playingRef.current = false;
                      setPlaying(false);
                      if (presented.current?.sessionId === source.sessionId)
                        void lockPresented(presented.current).catch(
                          (error: Error) => setMessage(error.message),
                        );
                      else setMessage("末尾画面尚未确认源帧");
                    }}
                  />
                  <canvas ref={scrubCanvas} hidden={playing || !frame?.surface}
                    aria-label="原尺寸定位画面" data-index={frame?.surface ? frame.index : undefined}/>
                  {!playing && frame?.url && (
                    <img src={frame.url} alt="当前精确解码帧" />
                  )}
                  {holdUrl && <img src={holdUrl} alt="等待新画面" />}
                  {busy && <span className="processing">正在精确解码…</span>}

                  <div className="frame-tag">
                    {playing
                      ? "连续预览"
                      : unconfirmed
                        ? <button onClick={() => scrub(targetTime.current, true)}>
                            画面未确认 · 重新定位
                          </button>
                      : dragging.current
                        ? "拖动预览"
                      : frame
                        ? `源解码帧 ${frame.index}${frame.fallback ? " · 已回退校准" : !frame.url ? " · 播放器画面" : ""}`
                        : "快速预览 · 等待源帧确认"}
                  </div>
                </div>
                <div className="viewer-controls">
                  {playError && (
                    <div className="warning">
                      {proxy
                        ? "兼容封装仍不受此播放器支持，可返回原片或使用逐帧原图查看。"
                        : "播放器无法直接播放此编码。可尝试只换封装、复制原视频码流；不会重新压缩画面。"}
                      <button
                        disabled={
                          task.running ||
                          !!proxy ||
                          source.proxyState === "loading"
                        }
                        onClick={() => void requestCompatibility()}
                      >
                        {source.proxyState === "loading"
                          ? needsCompatibleAudio
                            ? audioPreparationLabel
                            : `正在兼容封装 ${Math.round(source.proxyProgress || 0)}%…`
                          : "尝试原画兼容封装"}
                      </button>
                    </div>
                  )}
                  <PlaybackStatus
                    video={video}
                    sessionId={source.sessionId}
                    proxy={!!proxy}
                    active={() => playingRef.current && !dragging.current}
                    onSlow={() => notifySlow.current()}
                    seekSamples={() => fastQueue.current?.samples || []}
                  />
                  <Timeline
                    source={source}
                    time={time}
                    frameTime={clockFrame?.time}
                    frameIndex={clockFrame?.index}
                    range={p.range}
                    assets={candidate}
                    shotCuts={activeShotReview?.cuts}
                    selectedCut={activeShotReview?.selected}
                    onShotCut={jumpToCut}
                    onStep={(d) => void stepFrame(d)}
                    onScrub={scrub}
                    onRange={(r) =>
                      commit((n) => {
                        n.range = r;
                      })
                    }
                    transport={
                      <div className="transport">
                        <button
                          title="后退 5 秒"
                          onClick={() =>
                            void seek({ time: Math.max(0, time - 5) })
                          }
                        >
                          −5s
                        </button>
                        <button
                          title="上一帧"
                          aria-label="上一帧"
                          disabled={
                            !source.available || source.indexState !== "ready"
                          }
                          onClick={() => void stepFrame(-1)}
                        >
                          <Icon name="previous" />
                        </button>
                        <button
                          className="play-button"
                          aria-label={playing ? "暂停" : "播放"}
                          title={playing ? "暂停 · 空格" : "播放 · 空格"}
                          onClick={togglePlay}
                          disabled={!source.available}
                        >
                          <Icon name={playing ? "pause" : "play"} />
                        </button>
                        <button
                          title="下一帧"
                          aria-label="下一帧"
                          disabled={
                            !source.available || source.indexState !== "ready"
                          }
                          onClick={() => void stepFrame(1)}
                        >
                          <Icon name="next" />
                        </button>
                        <button
                          title="前进 5 秒"
                          onClick={() => void seek({ time: time + 5 })}
                        >
                          +5s
                        </button>
                      </div>
                    }
                    positionEntry={
                      <div className="time-entry">
                        <span aria-hidden="true">时间码</span>
                        <TimecodeInput
                          key={source.sessionId}
                          label="定位时间码"
                          value={tc(
                            clockFrame?.time ?? time,
                            clockFrame?.index,
                          )}
                          button
                          onEdit={() => {
                            seekId.current++;
                            playSequence.current++;
                            void api.cancelPreview();
                            playingRef.current = false;
                            video.current?.pause();
                            setPlaying(false);
                            setBusy(false);
                          }}
                          onCommit={async (text) => {
                            const f = await api.resolveTimecode(
                              source.sessionId,
                              text,
                            );
                            targetTime.current = f.time;
                            setTime(f.time);
                            await seek({ index: f.index });
                          }}
                        />
                      </div>
                    }
                  />
                  <div className="capture-actions">
                    <button
                      className="primary"
                      disabled={
                        source.indexState !== "ready" || !source.available || unconfirmed
                      }
                      onClick={() => void capture()}
                    >
                      <Icon name="capture" />截取当前帧 <kbd>S</kbd>
                    </button>
                    <button
                      disabled={
                        source.indexState !== "ready" || !source.available || unconfirmed
                      }
                      onClick={() => void capture(true)}
                    >
                      <Icon name="addBoard" />截取并加入故事版
                    </button>
                  </div>
                  <details
                    className="extraction"
                    open={extractionOpen}
                    onToggle={(e) => setExtractionOpen(e.currentTarget.open)}
                  >
                    <summary>
                      <Icon name="layers" />批量抽帧设置 <small>
                      {mode === "shot"
                        ? `${shotEngine === "precise" ? "精准" : "快速"}镜头检测`
                        : mode === "frameInterval"
                          ? `每 ${value} 帧抽取一张`
                          : `均匀抽取 ${value} 张`}</small><Icon name="chevron" />
                    </summary>
                    <p className="extraction-hint">
                      {mode === "shot"
                        ? "在入点与出点之间检测镜头，每段提取一张原图。"
                        : "范围 [入点, 出点) · 从范围内第一帧开始"}
                    </p>
                    <div className="range-fields">
                      <label>
                        入点 / 时间码
                        <TimecodeInput
                          key={source.sessionId + "-0"}
                          label="入点"
                          value={rangeLabels[0] || tc(p.range[0])}
                          onCommit={async (text) => {
                            const f = await api.resolveTimecode(
                              source.sessionId,
                              text,
                              false,
                            );
                            if (f.time >= p.range[1])
                              throw Error("入点必须小于出点");
                            commit((n) => {
                              n.range[0] = f.time;
                            });
                          }}
                        />
                      </label>
                      <button
                        onClick={() =>
                          commit((n) => {
                            n.range[0] = time;
                          })
                        }
                      >
                        设入点 I
                      </button>
                      <label>
                        出点 / 时间码
                        <TimecodeInput
                          key={source.sessionId + "-1"}
                          label="出点"
                          value={
                            rangeLabels[1] ||
                            (p.range[1] >= source.duration
                              ? source.endTimecode || tc(p.range[1])
                              : tc(p.range[1]))
                          }
                          onCommit={async (text) => {
                            const f = await api.resolveTimecode(
                              source.sessionId,
                              text,
                              true,
                            );
                            if (f.time <= p.range[0])
                              throw Error("入点必须小于出点");
                            commit((n) => {
                              n.range[1] = f.time;
                            });
                          }}
                        />
                      </label>
                      <button
                        onClick={() =>
                          commit((n) => {
                            n.range[1] = time;
                          })
                        }
                      >
                        设出点 O
                      </button>
                      <button
                        onClick={() =>
                          commit((n) => {
                            n.range = [0, source.duration];
                          })
                        }
                      >
                        全片
                      </button>
                    </div>
                    <div className="extract-mode">
                      <select
                        aria-label="抽帧方式"
                        value={mode}
                        onChange={(e) => {
                          setMode(e.target.value);
                          setValue(e.target.value === "count" ? 12 : 10);
                        }}
                      >
                        <option value="count">按数量均匀抽帧</option>
                        <option value="frameInterval">按帧间隔抽帧</option>
                        <option value="shot">按镜头切换抽帧</option>
                      </select>
                      {mode === "shot" && (
                        <select
                          aria-label="镜头检测模式"
                          value={shotEngine}
                          onChange={(e) =>
                            setShotEngine(
                              e.target.value === "quick" ? "quick" : "precise",
                            )
                          }
                        >
                          <option value="precise">精准</option>
                          <option value="quick">快速</option>
                        </select>
                      )}
                      {mode === "shot" && shotEngine === "quick" ? (
                        <select
                          aria-label="镜头检测灵敏度"
                          value={value}
                          onChange={(e) => setValue(+e.target.value)}
                        >
                          <option value={6}>高</option>
                          <option value={10}>中</option>
                          <option value={15}>低</option>
                        </select>
                      ) : (
                        mode !== "shot" && (
                          <input
                            aria-label="抽帧数值"
                            type="number"
                            min={1}
                            step={1}
                            value={value}
                            onChange={(e) => setValue(+e.target.value)}
                          />
                        )
                      )}
                      {mode !== "shot" && (
                        <span>{mode === "count" ? "张" : "帧 / 张"}</span>
                      )}
                      <button
                        className="primary"
                        disabled={
                          task.running ||
                          !source.available ||
                          source.indexState !== "ready" ||
                          (mode === "shot"
                            ? p.range[0] >= p.range[1]
                            : !currentEstimate?.count)
                        }
                        onClick={() =>
                          void run(async () => {
                            const count = await api.extract(
                              p.range[0],
                              p.range[1],
                              mode,
                              value,
                              source.sessionId,
                              mode === "shot"
                                ? {
                                    engine: shotEngine,
                                    review: activeShotReview
                                      ? {
                                          id: activeShotReview.reviewId,
                                          indices: activeShotReview.cuts.map(
                                            (cut) => cut.index,
                                          ),
                                        }
                                      : undefined,
                                  }
                                : undefined,
                            );
                            if (mode === "shot" && typeof count === "number")
                              setMessage(`已提取 ${count} 张镜头代表帧`);
                          })
                        }
                      >
                        {mode === "shot"
                          ? activeShotReview
                            ? "按切点抽帧"
                            : "检测并抽帧"
                          : "开始抽帧"}
                      </button>
                    </div>
                    <div className="quick-counts">
                      {mode === "shot" && (
                        <button
                          type="button"
                          disabled={
                            task.running ||
                            !source.available ||
                            source.indexState !== "ready" ||
                            p.range[0] >= p.range[1]
                          }
                          onClick={() =>
                            void run(async () => {
                              const result: ShotReviewResult | undefined =
                                await api.detectShots(
                                  p.range[0],
                                  p.range[1],
                                  shotEngine,
                                  value,
                                  source.sessionId,
                                );
                              if (result)
                                setShotReview({
                                  ...result,
                                  key: shotKey,
                                  selected: null,
                                });
                            })
                          }
                        >
                          {activeShotReview ? "重新检测" : "仅检测"}
                        </button>
                      )}
                      {mode !== "shot" &&
                        [6, 9, 12, 16].map((n) => (
                          <button
                            key={n}
                            onClick={() => {
                              setMode("count");
                              setValue(n);
                            }}
                          >
                            {n} 张
                          </button>
                        ))}
                      <span className="extraction-estimate" role="status">
                        {source.indexState !== "ready"
                          ? "正在准备帧索引"
                          : mode === "shot"
                            ? activeShotReview
                              ? `${activeShotReview.cuts.length + 1} 段待抽帧`
                              : "检测后确定张数"
                            : currentEstimate?.error ||
                              (currentEstimate?.count !== undefined
                                ? `预计 ${currentEstimate.count} 张 · 同帧复用`
                                : "正在计算实际帧数量…")}
                      </span>
                    </div>
                    {activeShotReview && (
                      <ShotReview
                        cuts={activeShotReview.cuts}
                        selected={activeShotReview.selected}
                        disabled={task.running}
                        canAdd={!!reviewFrame}
                        format={tc}
                        onJump={jumpToCut}
                        onAdd={addCut}
                        onRemove={removeCut}
                      />
                    )}
                  </details>
                </div>
              </>
            )}
          </section>
          <section
            className={
              "candidates" +
              (videoRightCollapsed ? " candidates-collapsed" : "")
            }
            aria-label="候选帧"
          >
            {!videoRightCollapsed && (
              <PanelDivider
                side="right"
                width={videoActualRight}
                label="调整候选栏宽度"
                onResize={(width) => resizeVideo("right", width)}
              />
            )}
            <div className="section-title candidate-panel-heading">
              {!videoRightCollapsed && (
                <>
                  <span>
                    候选帧{" "}
                    <em>{candidate.length.toString().padStart(2, "0")}</em>
                  </span>
                  <label className="thumb-range">
                    缩略图
                    <input
                      aria-label="缩略图大小"
                      type="range"
                      min={120}
                      max={260}
                      value={thumbSize}
                      onChange={(e) => setThumbSize(+e.target.value)}
                    />
                  </label>
                </>
              )}
              <button
                type="button"
                aria-label={videoRightCollapsed ? "展开候选帧" : "收起候选帧"}
                title={videoRightCollapsed ? "展开候选帧" : "收起候选帧"}
                aria-expanded={!videoRightCollapsed}
                aria-controls="video-candidate-content"
                onClick={() => setVideoRightCollapsed((value) => !value)}
              >
                <Icon
                  name={videoRightCollapsed ? "panel-expand" : "panel-collapse"}
                />
              </button>
            </div>
            <div
              className="candidate-panel-content"
              id="video-candidate-content"
              hidden={videoRightCollapsed}
            >
              <div className="candidate-toolbar">
                <button
                  disabled={!videoCandidate.length}
                  onClick={() => setSelected(videoCandidate.map((a) => a.id))}
                >
                  全选
                </button>
                <button
                  disabled={!selected.length}
                  onClick={() => setSelected([])}
                >
                  取消选择
                </button>
                <span>{selected.length} 张已选</span>
                <select
                  aria-label="当前故事版"
                  value={board.id}
                  onChange={(e) => setBid(e.target.value)}
                >
                  {p.boards.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <button
                  className="primary"
                  disabled={!selected.length}
                  onClick={addSelected}
                >
                  <Icon name="addBoard" />加入故事版
                </button>
              </div>
              <div className="video-candidate-filters">
                <select
                  aria-label="视频候选来源范围"
                  value={videoScope}
                  onChange={(e) => {
                    setVideoScope(e.target.value);
                    setSelected([]);
                  }}
                >
                  <option value="current">当前视频</option>
                  <option value="all">全部视频</option>
                </select>
                <div className="candidate-filters">
                  {[
                    ["all", "全部"],
                    ["selected", "已选择"],
                    ["unselected", "未选择"],
                  ].map(([id, label]) => (
                    <button
                      key={id}
                      aria-pressed={videoFilter === id}
                      className={videoFilter === id ? "active" : ""}
                      onClick={() => {
                        setVideoFilterIds(selected);
                        setVideoFilter(id);
                        setSelected([]);
                        anchor.current = "";
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="search-field"><Icon name="search" /><input
                  className="candidate-search"
                  placeholder="搜索视频名称、时间码、源帧…"
                  aria-label="搜索视频候选"
                  value={videoQuery}
                  onChange={(e) => setVideoQuery(e.target.value)}
                /></label>
                <select
                  aria-label="视频候选排序"
                  value={videoSort}
                  onChange={(e) => setVideoSort(e.target.value)}
                >
                  <option value="asc">按时间正序</option>
                  <option value="desc">按时间倒序</option>
                </select>
              </div>
              <div
                className="candidate-grid"
                ref={grid}
                onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
              >
                {!videoCandidate.length ? (
                  <div className="empty-candidates">
                    <span>
                      <Icon name="board" />
                    </span>
                    <h3>{candidate.length ? "没有匹配的候选帧" : "暂无候选帧"}</h3>
                    <p>
                      {candidate.length ? "试试更改搜索条件或筛选范围" : "批量抽帧，或按 S 截取当前帧"}
                      <br />
                      候选图片始终关联源视频时间
                    </p>
                  </div>
                ) : (
                  <div
                    style={{
                      height: Math.ceil(videoCandidate.length / cols) * rowH,
                      position: "relative",
                    }}
                  >
                    {visible.map((a, j) => {
                      const i = startRow * cols + j;
                      return (
                        <article
                          key={a.id}
                          className={
                            "candidate-card " +
                            (selectedIds.has(a.id) ? "selected" : "")
                          }
                          style={{
                            position: "absolute",
                            left: (i % cols) * (cardWidth + gutter),
                            top: Math.floor(i / cols) * rowH,
                            width: cardWidth,
                            height: rowH - 10,
                          }}
                          tabIndex={0}
                          role="button"
                          aria-pressed={selectedIds.has(a.id)}
                          aria-label={`候选 ${tc(a.time, a.index, a.sourceId)}`}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              setLarge(a);
                            }
                          }}
                          onClick={(e) => selection(a, e)}
                          onDoubleClick={() => setLarge(a)}
                        >
                          <div className="thumbnail">
                            <img
                              src={a.thumbUrl}
                              alt={tc(a.time, a.index, a.sourceId)}
                              loading="lazy"
                            />
                            {used.has(a.id) && (
                              <span className="used" title="已加入故事版" aria-label="已加入">已加入</span>
                            )}
                            <span className="check">
                              {selectedIds.has(a.id) && <Icon name="check" />}
                            </span>
                          </div>
                          <div
                            className="candidate-source-name"
                            title={assetSource(a)?.name}
                          >
                            {assetSource(a)?.name}
                          </div>
                          <div className="card-meta">
                            <span>{String(i + 1).padStart(3, "0")}</span><time>{tc(a.time, a.index, a.sourceId)}</time>
                            <b title={assetSource(a)?.name}>源帧 {a.index}</b>
                            <button
                              aria-label="回看源视频" title="回看源视频"
                              onClick={(e) => {
                                e.stopPropagation();
                                void run(() => recall(a));
                              }}
                            >
                              <Icon name="jump" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="candidate-footer">
                <span title="Ctrl 多选 · Shift 范围选择 · 双击大图">
                  {videoCandidate.length} 张 · 双击大图
                </span>
                <button
                  disabled={!selected.length}
                  onClick={() =>
                    void run(async () => {
                      if (
                        await api.confirm(
                          `移除选中的 ${selected.length} 张候选帧？`,
                          "故事版中使用的图片及原图仍会保留。",
                          "移除候选",
                        )
                      ) {
                        commit((n) => {
                          n.assets
                            .filter((a) => selected.includes(a.id))
                            .forEach((a) => (a.hidden = true));
                        });
                        setSelected([]);
                      }
                    })
                  }
                >
                  移除候选
                </button>
                <button
                  disabled={!selected.length}
                  onClick={() => {
                    setTab("export");
                  }}
                >
                  导出单帧
                </button>
              </div>
            </div>
          </section>
        </main>
      ) : (
        <main
          ref={boardRoot}
          className={
            "board-workspace " + (tab === "board" ? "canvas-first" : "")
          }
          style={
            tab === "board"
              ? {
                  gridTemplateColumns: `${actualLeft}px minmax(400px,1fr) ${actualRight}px`,
                }
              : undefined
          }
        >
          <aside className="board-sidebar">
            <div className="section-title">
              <span>故事版</span>
              <button
                title="新建故事版" aria-label="新建故事版"
                onClick={() =>
                  textDialog(
                    "新建故事版",
                    `故事版 ${String(p.boards.length + 1).padStart(2, "0")}`,
                    (name) => {
                      const b = newBoard(name);
                      b.layout.ratio = p.sources[0]
                        ? p.sources[0].width / p.sources[0].height
                        : 16 / 9;
                      commit((n) => {
                        n.boards.push(b);
                      });
                      setBid(b.id);
                    },
                  )
                }
              >
                <Icon name="plus" />
              </button>
            </div>
            {tab === "board" ? (
              <select
                aria-label="当前故事版"
                value={board.id}
                onChange={(e) => {
                  setBid(e.target.value);
                  setChosen([]);
                }}
              >
                {p.boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {b.items.length} 张
                  </option>
                ))}
              </select>
            ) : (
              <>
                {p.boards.map((b) => (
                  <button
                    key={b.id}
                    className={
                      "board-link " + (board.id === b.id ? "active" : "")
                    }
                    onClick={() => {
                      setBid(b.id);
                      setChosen([]);
                    }}
                  >
                    <span>
                      <Icon name="board" />
                    </span>
                    <div>
                      {b.name}
                      <small>{b.items.length} 张画面</small>
                    </div>
                  </button>
                ))}
              </>
            )}
            <div className="board-actions">
              <button
                onClick={() =>
                  textDialog("重命名故事版", board.name, (name) =>
                    editBoard((b) => {
                      b.name = name;
                    }),
                  )
                }
              >
                重命名
              </button>
              <button
                onClick={() => {
                  const b = clone(board);
                  b.id = uid();
                  b.name += " 副本";
                  b.items.forEach((i) => (i.id = uid()));
                  commit((n) => {
                    n.boards.push(b);
                  });
                  setBid(b.id);
                }}
              >
                复制
              </button>
              <button
                disabled={p.boards.length === 1}
                onClick={() =>
                  void run(async () => {
                    if (
                      await api.confirm(
                        `删除故事版“${board.name}”？`,
                        "此故事版的编排将被删除，候选帧资产保留。",
                        "删除故事版",
                      )
                    )
                      commit((n) => {
                        n.boards = n.boards.filter((b) => b.id !== board.id);
                      });
                  })
                }
              >
                删除
              </button>
            </div>
            <div className="sidebar-note">
              多个视频，一起编排画面。
              <br />
              每张故事版拥有独立顺序与备注。
            </div>
            <label className="field">
              项目标题
              <input
                value={p.title}
                onChange={(e) =>
                  commit((n) => {
                    n.title = e.target.value;
                  })
                }
              />
            </label>
            <button onClick={() => void save(true)}>项目另存为…</button>
            {tab === "board" && (
              <>
                {" "}
                <select
                  aria-label="故事版候选来源"
                  value={boardSource}
                  onChange={(e) => setBoardSource(e.target.value)}
                >
                  <option value="all">全部视频素材</option>
                  {p.sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <CandidateTray
                  assets={visibleCandidate}
                  filter={candidateFilter}
                  query={candidateQuery}
                  onFilter={setCandidateFilter}
                  onQuery={setCandidateQuery}
                  selected={selected}
                  used={used}
                  format={tc}
                  onPreview={(a) => {
                    if (drag.clickAllowed()) setLarge(a);
                  }}
                  onSelect={(a, e) => {
                    if (drag.clickAllowed()) selection(a, e);
                  }}
                  onBegin={(e, a) => {
                    const ids = selected.includes(a.id)
                      ? visibleCandidate
                          .filter((x) => selected.includes(x.id))
                          .map((x) => x.id)
                      : [a.id];
                    drag.begin(e, { kind: "asset", ids, image: a.thumbUrl });
                  }}
                />
                <PanelDivider
                  side="left"
                  width={actualLeft}
                  onResize={(n) =>
                    setLeftWidth(
                      Math.max(
                        180,
                        Math.min(420, workspaceWidth - actualRight - 400, n),
                      ),
                    )
                  }
                />
              </>
            )}
          </aside>
          <section className="board-center">
            <div className="section-title">
              <div>
                <button
                  className="board-name"
                  title={board.name}
                  onClick={() =>
                    textDialog("重命名故事版", board.name, (name) =>
                      editBoard((b) => {
                        b.name = name;
                      }),
                    )
                  }
                >
                  <span className="board-name-text">{board.name}</span>
                  <Icon name="edit" />
                </button>
                <small>
                  {board.items.length} 张画面 · {pages.length} 页 ·{" "}
                  {board.layout.width} px
                </small>
              </div>
              <select
                aria-label="组织方式"
                value={board.mode}
                onChange={(e) =>
                  editBoard((b) => {
                    b.mode = e.target.value;
                  })
                }
              >
                <option value="overview">镜头概览版</option>
                <option value="action">动作过程版</option>
                <option value="transition">剪辑衔接版</option>
              </select>
            </div>
            {tab === "board" && (
              <>
                <StoryToolbar view={editView} onView={setEditView}>
                  <button
                    disabled={!candidate.some((a) => !used.has(a.id))}
                    onClick={() =>
                      appendCandidates(
                        candidate.map((a) => a.id),
                        true,
                      )
                    }
                  >
                    全部排列
                  </button>
                  <button
                    disabled={!selected.length}
                    onClick={() => appendCandidates(selected)}
                  >
                    加入选中
                  </button>
                  <button
                    title="清空当前故事版所有图片"
                    aria-label="清空当前故事版所有图片"
                    disabled={!board.items.length}
                    onClick={() => {
                      const count = board.items.length;
                      if (!count) return;
                      editBoard((b) => {
                        b.items = [];
                      });
                      setChosen([]);
                      setPropertyTab("layout");
                      setMessage(
                        `已清空当前故事版，共 ${count} 张，可按 Ctrl+Z 撤销`,
                      );
                    }}
                  >
                    清空
                  </button>
                  <Menu label="故事版操作">
                    {(
                      [
                        ["overview", "镜头概览版"],
                        ["action", "动作过程版"],
                        ["transition", "剪辑衔接版"],
                      ] as const
                    ).map(([mode, name]) => (
                      <button
                        key={mode}
                        aria-pressed={board.mode === mode}
                        onClick={() =>
                          editBoard((b) => {
                            b.mode = mode;
                          })
                        }
                      >
                        {name}
                      </button>
                    ))}{" "}
                    <button
                      disabled={!board.items.length}
                      onClick={() =>
                        editBoard((b) => {
                          if (b.mode === "transition") {
                            const units: Item[][] = [];
                            for (const item of b.items) {
                              const last = units.at(-1);
                              if (item.pair && last?.[0].pair === item.pair)
                                last.push(item);
                              else units.push([item]);
                            }
                            units.sort(
                              (a, c) =>
                                assets.get(a[0].assetId)!.time -
                                assets.get(c[0].assetId)!.time,
                            );
                            b.items = units.flat();
                          } else
                            b.items.sort(
                              (a, c) =>
                                assets.get(a.assetId)!.time -
                                assets.get(c.assetId)!.time,
                            );
                        })
                      }
                    >
                      按源时间排序
                    </button>
                  </Menu>
                  <Menu
                    label={`选中操作（${chosen.length} 张）`}
                    caption={
                      chosen.length ? `已选 ${chosen.length} 张` : "选中操作"
                    }
                    disabled={!chosen.length}
                  >
                    <button
                      disabled={!chosen.length}
                      onClick={() =>
                        textDialog("镜头组名称 / 编号", "镜头 01", (name) =>
                          editBoard((b) => {
                            b.items
                              .filter((i) => chosen.includes(i.id))
                              .forEach((i) => (i.group = name));
                          }),
                        )
                      }
                    >
                      指定镜头组
                    </button>
                    <button
                      disabled={chosen.length !== 2}
                      onClick={arrangePair}
                    >
                      组成衔接对
                    </button>
                    <button
                      disabled={!chosen.length}
                      onClick={() =>
                        editBoard((b) => {
                          const pairs = new Set(
                            b.items
                              .filter((i) => chosen.includes(i.id))
                              .map((i) => i.pair)
                              .filter(Boolean),
                          );
                          b.items = b.items.filter(
                            (i) => !chosen.includes(i.id),
                          );
                          b.items
                            .filter((i) => pairs.has(i.pair))
                            .forEach((i) => {
                              delete i.pair;
                              delete i.pairLabel;
                            });
                          setChosen([]);
                        })
                      }
                    >
                      移除
                    </button>
                  </Menu>
                </StoryToolbar>
              </>
            )}
            <div className="canvas-title">
              <span>
                {tab === "export" ? "导出预览" : "故事版画布"}{" "}
                <em>{previewBusy ? "正在渲染…" : "与导出共用渲染"}</em>
              </span>
              <button
                onClick={() => changeLayout("pure", !board.layout.pure)}
                className={board.layout.pure ? "accent" : ""}
              >
                {board.layout.pure ? "✓ " : ""}纯图片模式
              </button>
            </div>
            {tab === "board" ? (
              <BoardCanvas
                onVisiblePages={visiblePreviewPages}
                viewCommand={viewCommand}
                mode={editView}
                onMode={setEditView}
                format={tc}
                sourceAvailable={p.sources.some((s) => s.available)}
                onAction={(id, action) => {
                  const item = board.items.find((i) => i.id === id);
                  if (!item) return;
                  setChosen([id]);
                  setPropertyTab("item");
                  if (action === "note") setRightCollapsed(false);
                  if (action === "nearby") void nearby(item);
                  if (action === "source") {
                    void run(() => recall(assets.get(item.assetId)!));
                  }
                  if (action === "remove")
                    editBoard((b) => {
                      b.items = b.items.filter((i) => i.id !== id);
                      b.items.forEach((i) => {
                        if (item.pair && i.pair === item.pair) {
                          delete i.pair;
                          delete i.pairLabel;
                        }
                      });
                      setChosen([]);
                    });
                }}
                board={board}
                pages={pages}
                busy={previewBusy}
                chosen={chosen}
                assets={assets}
                onBegin={drag.begin}
                onPick={(id, multi) => {
                  if (!drag.clickAllowed()) return;
                  setChosen((prev) =>
                    multi
                      ? prev.includes(id)
                        ? prev.filter((x) => x !== id)
                        : [...prev, id]
                      : [id],
                  );
                  if (!rightCollapsed) setPropertyTab("item");
                }}
              />
            ) : (
              <ExportPreview
                onVisiblePages={visiblePreviewPages}
                key={p.id + ":" + board.id}
                pages={pages}
                busy={previewBusy}
                empty={!board.items.length}
                error={previewError}
                onRetry={() => void renderPreview()}
                onCandidates={() => setTab("video")}
              />
            )}
          </section>
          <aside
            className={
              "settings" +
              (tab === "board" && rightCollapsed ? " properties-collapsed" : "")
            }
            ref={propertyPanel}
            onScroll={(e) => {
              if (tab === "board" && !rightCollapsed)
                propertyScroll.current = e.currentTarget.scrollTop;
            }}
          >
            {tab === "board" && rightCollapsed && (
              <button
                className="property-rail-button"
                aria-label="展开属性栏"
                title="展开属性栏"
                aria-expanded={false}
                onClick={() => setRightCollapsed(false)}
              >
                <Icon name="panel-expand" />
              </button>
            )}
            <div
              className="property-content"
              hidden={tab === "board" && rightCollapsed}
            >
              {tab === "board" && (
                <>
                  <PanelDivider
                    side="right"
                    width={actualRight}
                    onResize={(n) =>
                      setRightWidth(
                        Math.max(
                          200,
                          Math.min(420, workspaceWidth - actualLeft - 400, n),
                        ),
                      )
                    }
                  />
                  <div className="property-tabs">
                    <button
                      className="property-collapse-button"
                      aria-label="收起属性栏"
                      title="收起属性栏"
                      aria-expanded={true}
                      onClick={() => setRightCollapsed(true)}
                    >
                      <Icon name="panel-collapse" />
                    </button>
                    <button
                      className={propertyTab === "layout" ? "accent" : ""}
                      onClick={() => setPropertyTab("layout")}
                    >
                      画布设置
                    </button>
                    <button
                      className={propertyTab === "item" ? "accent" : ""}
                      onClick={() => setPropertyTab("item")}
                    >
                      当前图片
                    </button>
                  </div>
                </>
              )}
              {tab === "board" && propertyTab === "item" && (
                <div className="image-properties">
                  <h3>当前图片 · {chosen.length} 张已选</h3>{" "}
                  {chosen.length === 1 &&
                    (() => {
                      const item = board.items.find((i) => i.id === chosen[0]);
                      if (!item) return null;
                      const asset=assets.get(item.assetId);
                      return (
                        <div className="item-editor">
                          {asset && <figure className="shot-inspector"><img src={asset.thumbUrl} alt={asset.sourceName}/><figcaption><time>{tc(asset.time,asset.index,asset.sourceId)}</time>源帧 {asset.index}</figcaption></figure>}
                          <p title={assets.get(item.assetId)?.sourceName}>
                            来源：{assets.get(item.assetId)?.sourceName}
                          </p>
                          <label>
                            当前格子备注
                            <input
                              aria-label="格子备注"
                              placeholder="记录动作、构图或剪辑关系…"
                              value={item.note}
                              onChange={(e) =>
                                editBoard((b) => {
                                  b.items.find((i) => i.id === item.id)!.note =
                                    e.target.value;
                                })
                              }
                            />
                          </label>
                          <label>
                            组别
                            <input
                              aria-label="当前图片组别"
                              value={item.group}
                              onChange={(e) =>
                                editBoard((b) => {
                                  b.items.find((i) => i.id === item.id)!.group =
                                    e.target.value;
                                })
                              }
                            />
                          </label>
                          <button
                            disabled={
                              !assetSource(assets.get(item.assetId)!)?.available
                            }
                            onClick={() => void nearby(item)}
                          >
                            附近帧替换
                          </button>
                          <button
                            disabled={
                              !assetSource(assets.get(item.assetId)!)?.available
                            }
                            onClick={() => {
                              void run(() => recall(assets.get(item.assetId)!));
                            }}
                          >
                            <Icon name="jump" />回看源视频
                          </button>
                        </div>
                      );
                    })()}
                  {chosen.length !== 1 && (
                    <p>
                      在画布上点击一张图片以编辑备注；按 Ctrl
                      可多选分组或组成衔接对。
                    </p>
                  )}
                </div>
              )}
              <div
                key={uiRevision}
                hidden={tab === "board" && propertyTab !== "layout"}
              >
                <PropertyGroup title="网格布局">
                  {" "}
                  <label className="field">
                    网格预设
                    <select
                      aria-label="网格预设"
                      value={`${board.layout.rows},${board.layout.cols}`}
                      onChange={(e) => {
                        const [r, c] = e.target.value.split(",").map(Number);
                        editBoard((b) => {
                          b.layout.rows = r;
                          b.layout.cols = c;
                        });
                      }}
                    >
                      {[
                        [2, 2],
                        [2, 3],
                        [3, 3],
                        [3, 4],
                        [4, 4],
                      ].map(([r, c]) => (
                        <option key={`${r},${c}`} value={`${r},${c}`}>
                          {r} 行 × {c} 列 · {r * c} 宫格
                        </option>
                      ))}
                      <option
                        value={`${board.layout.rows},${board.layout.cols}`}
                      >
                        自定义
                      </option>
                    </select>
                  </label>
                  <div className="two-fields">
                    {(["rows", "cols"] as const).map((key, i) => (
                      <label key={key}>
                        {i ? "列数" : "行数"}
                        <input
                          aria-label={i ? "列数" : "行数"}
                          type="number"
                          min={1}
                          max={20}
                          value={board.layout[key]}
                          onChange={(e) => changeLayout(key, +e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                  {board.mode === "transition" && (
                    <p className="hint">
                      每对占两格，奇数列按前一个偶数列排版。请将全部图片手动成对。
                    </p>
                  )}
                </PropertyGroup>
                <PropertyGroup title="画面比例">
                  <label className="field">
                    单格画面比例
                    <select
                      value={board.layout.ratio}
                      onChange={(e) =>
                        changeLayout(
                          "ratio",
                          +e.target.value ||
                            (p.sources[0]?.width || 16) /
                              (p.sources[0]?.height || 9),
                        )
                      }
                    >
                      <option
                        value={
                          (p.sources[0]?.width || 16) /
                          (p.sources[0]?.height || 9)
                        }
                      >
                        首个视频比例
                      </option>
                      <option value={16 / 9}>16:9</option>
                      <option value={9 / 16}>9:16</option>
                      <option value={1}>1:1</option>
                      <option value={4 / 3}>4:3</option>
                    </select>
                  </label>
                  <label className="field">
                    画面适应
                    <select
                      value={board.layout.fit}
                      onChange={(e) => changeLayout("fit", e.target.value)}
                    >
                      <option value="contain">适应完整画面</option>
                      <option value="cover">填充裁切</option>
                    </select>
                  </label>
                </PropertyGroup>
                <PropertyGroup title="尺寸与间距" advanced>
                  <label className="field">
                    输出宽度 / px
                    <input
                      aria-label="输出宽度"
                      type="number"
                      min={128}
                      max={16384}
                      value={board.layout.width}
                      onChange={(e) => changeLayout("width", +e.target.value)}
                    />
                  </label>
                  <div className="presets">
                    {[1920, 2400, 3840].map((w) => (
                      <button key={w} onClick={() => changeLayout("width", w)}>
                        {w}
                      </button>
                    ))}
                  </div>
                  <div className="two-fields">
                    <label>
                      外边距
                      <input
                        type="number"
                        min={0}
                        max={400}
                        value={board.layout.margin}
                        onChange={(e) =>
                          changeLayout("margin", +e.target.value)
                        }
                      />
                    </label>
                    <label>
                      格间距
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={board.layout.gap}
                        onChange={(e) => changeLayout("gap", +e.target.value)}
                      />
                    </label>
                  </div>
                  <label className="check-field">
                    <input
                      type="checkbox"
                      checked={board.layout.compact}
                      onChange={(e) =>
                        changeLayout("compact", e.target.checked)
                      }
                    />
                    末页紧凑排列（移除空行）
                  </label>
                </PropertyGroup>
                <PropertyGroup title="颜色与字体" advanced>
                  {" "}
                  <div className="two-fields">
                    <label>
                      背景色
                      <input
                        type="color"
                        value={board.layout.background}
                        onChange={(e) =>
                          changeLayout("background", e.target.value)
                        }
                      />
                    </label>
                    <label>
                      文字颜色
                      <input
                        type="color"
                        value={board.layout.color}
                        onChange={(e) => changeLayout("color", e.target.value)}
                      />
                    </label>
                  </div>
                  <label className="field">
                    字号 / px
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={board.layout.fontSize}
                      onChange={(e) =>
                        changeLayout("fontSize", +e.target.value)
                      }
                    />
                  </label>
                </PropertyGroup>
                <PropertyGroup title="文字显示">
                  <label className="check-field">
                    <input
                      type="checkbox"
                      aria-label="纯图片模式"
                      checked={board.layout.pure}
                      onChange={(e) => changeLayout("pure", e.target.checked)}
                    />
                    纯图片模式
                  </label>
                  <div className="toggle-grid">
                    {(
                      [
                        ["title", "项目标题"],
                        ["number", "图片序号"],
                        ["time", "源时间码"],
                        ["group", "镜头分组"],
                        ["note", "备注"],
                        ["page", "页码"],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key}>
                        <input
                          type="checkbox"
                          disabled={board.layout.pure}
                          checked={board.layout[key]}
                          onChange={(e) => changeLayout(key, e.target.checked)}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </PropertyGroup>
                {tab === "export" && (
                  <div className="export-settings">
                    <h3>导出文件</h3>
                    <label className="field">
                      格式
                      <select
                        value={format}
                        onChange={(e) => {
                          setFormat(e.target.value);
                          editBoard((b) => {
                            b.export.format = e.target.value;
                          });
                        }}
                      >
                        <option value="png">PNG · 无损图像</option>
                        <option value="jpg">JPG · 较小文件</option>
                      </select>
                    </label>
                    {format === "jpg" && (
                      <label className="field">
                        JPG 质量 {quality}
                        <input
                          type="range"
                          min={1}
                          max={100}
                          value={quality}
                          onChange={(e) => {
                            setQuality(+e.target.value);
                            editBoard((b) => {
                              b.export.quality = +e.target.value;
                            });
                          }}
                        />
                      </label>
                    )}
                    <label className="field">
                      单帧缩放
                      <select
                        value={scale}
                        onChange={(e) => {
                          setScale(+e.target.value);
                          editBoard((b) => {
                            b.export.scale = +e.target.value;
                          });
                        }}
                      >
                        <option value={1}>100% · 原始显示分辨率</option>
                        <option value={0.5}>50%</option>
                        <option value={0.25}>25%</option>
                      </select>
                    </label>
                    <label className="check-field">
                      <input
                        type="checkbox"
                        checked={originals}
                        onChange={(e) => {
                          setOriginals(e.target.checked);
                          editBoard((b) => {
                            b.export.originals = e.target.checked;
                          });
                        }}
                      />
                      故事版配套导出原图
                    </label>
                    <button
                      className="directory"
                      title={output}
                      onClick={() =>
                        void run(async () => {
                          const dir = await api.chooseDirectory();
                          if (dir) {
                            setOutput(dir);
                            editBoard((b) => {
                              b.export.dir = dir;
                            });
                          }
                        })
                      }
                    >
                      {output || "选择输出文件夹…"}
                    </button>
                    <button
                      className="primary full"
                      disabled={!pages.length || previewBusy || task.running}
                      onClick={() => void exportNow("board")}
                    >
                      <Icon name="export" />导出故事版 · 全部 {pages.length} 页
                    </button>
                    <button
                      className="full"
                      disabled={!selected.length || task.running}
                      onClick={() => void exportNow("images")}
                    >
                      导出选中单帧 · {selected.length} 张
                    </button>
                    <button
                      className="full"
                      disabled={!output}
                      onClick={() => void run(() => api.openDirectory(output))}
                    >
                      <Icon name="folder" />打开输出文件夹
                    </button>
                    <p className="hint">
                      不覆盖已有文件，重名自动编号。PNG
                      保留解码图像，不恢复源视频已损失细节。
                    </p>
                  </div>
                )}
              </div>
            </div>
          </aside>
        </main>
      )}
      <footer>
        <div>
          <span className={"dot " + (task.running ? "working" : "")} />
          <span
            className="status-message"
            title={task.running ? task.label : command.label || message}
          >
            {task.running ? task.label : command.label || message}
          </span>
          <span className="recovery-state">{recoveryStatus}</span>
        </div>
        {task.running ? (
          <div className="progress">
            <progress
              value={task.total ? task.done : undefined}
              max={task.total || 1}
            />
            <span>{task.total ? `${task.done} / ${task.total}` : ""}</span>
            <button onClick={() => void api.cancel()}>取消任务</button>
          </div>
        ) : (
          <span>
            {source
              ? `${source.indexState === "ready" ? frameCount + " 个实际帧" : indexStatus || "帧数待确认"} · ${source.endTimecode || tc(source.duration)}`
              : "镜序 Frameboard"}
            <span className="footer-sep">/</span>本地处理
          </span>
        )}
      </footer>
      {bundleOpen && (
        <BundleDialog
          project={p}
          onClose={() => setBundleOpen(false)}
          onError={setError}
          onDone={(r) => setMessage("项目已打包：" + r.directory)}
        />
      )}
      {about && (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-label="关于镜序">
            <h2>镜序 Frameboard</h2>
            <p>
              版本 {about.version} ·{" "}
              {about.platform === "win32" ? "Windows" : about.platform}{" "}
              {about.arch}
            </p>
            <p>视频抽帧与故事版整理。视频在本机处理。仅在发起 AI 请求时发送问题及引用画面。</p>
            <p className="hint">Windows x64 未签名分发版</p>
            <button autoFocus onClick={() => setAbout(null)}>
              关闭
            </button>
          </div>
        </div>
      )}
      {help && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="section-title">
              <h2>快捷键</h2>
              <button onClick={() => setHelp(false)}>关闭</button>
            </div>
            {[
              ["空格", "播放 / 暂停"],
              ["← / →", "实际解码上一帧 / 下一帧"],
              ["I / O", "设定入点 / 出点"],
              ["S", "截取当前准确帧"],
              ["Ctrl + S", "保存项目"],
              ["Ctrl + O / Ctrl + Shift + S", "打开项目 / 另存为"],
              ["Alt + F / E / V / H", "文件 / 编辑 / 视图 / 帮助菜单"],
              ["Ctrl + Z", "撤销"],
              ["Ctrl + Shift + Z / Ctrl + Y", "重做"],
            ].map(([k, v]) => (
              <p className="shortcut" key={k}>
                <kbd>{k}</kbd>
                {v}
              </p>
            ))}
            <p className="hint">
              编辑文字时，媒体快捷键不会触发。项目文件需与同名 .assets
              目录一起移动。
            </p>
          </div>
        </div>
      )}
      <CaptureNotice notice={captureNotice} />
      {drag.ghost}
      {dialogState && (
        <div className="modal-backdrop">
          <form
            className="modal"
            onSubmit={(e) => {
              e.preventDefault();
              if (dialogState.value.trim()) {
                dialogState.action(dialogState.value.trim());
                setDialogState(null);
              }
            }}
          >
            <h2>{dialogState.title}</h2>
            <input
              autoFocus
              aria-label={dialogState.title}
              value={dialogState.value}
              onChange={(e) =>
                setDialogState({ ...dialogState, value: e.target.value })
              }
            />
            <div className="modal-actions">
              <button type="button" onClick={() => setDialogState(null)}>
                取消
              </button>
              <button className="primary" type="submit">
                确定
              </button>
            </div>
          </form>
        </div>
      )}
      {large && (
        <AssetLightbox
          asset={large}
          timecode={tc(large.time, large.index, large.sourceId)}
          onClose={() => setLarge(null)}
        />
      )}
      {near && (
        <div className="modal-backdrop">
          <div className="modal nearby">
            <div className="section-title">
              <div>
                <h2>附近帧</h2>
                <small>只替换当前格子，保留备注、分组和顺序</small>
              </div>
              <button
                onClick={() => {
                  nearId.current++;
                  void api.cancelPreview();
                  setNear(null);
                  setBusy(false);
                }}
              >
                关闭
              </button>
            </div>
            <div className="near-grid">
              {near.map((a) => (
                <button
                  key={a.index}
                  disabled={busy}
                  onClick={() => void replace(a)}
                >
                  <img src={a.url} />
                  <span>{tc(a.time, a.index, a.sourceId)}</span>
                  <small>源帧 {a.index}</small>
                </button>
              ))}
            </div>
            {busy ? (
              <p>正在从源视频精确解码附近帧…</p>
            ) : (
              <div className="modal-actions">
                <button
                  disabled={!near.length || near[0].index === 0}
                  onClick={() =>
                    void nearby(
                      board.items.find((i) => i.id === nearTarget)!,
                      Math.max(0, near[Math.floor(near.length / 2)].index - 1),
                    )
                  }
                >
                  ← 上一帧
                </button>
                <button
                  disabled={
                    !near.length || near.at(-1)!.index === frameCount - 1
                  }
                  onClick={() =>
                    void nearby(
                      board.items.find((i) => i.id === nearTarget)!,
                      near[Math.floor(near.length / 2)].index + 1,
                    )
                  }
                >
                  下一帧 →
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <>
    <App />
    <ConfirmDialog />
  </>,
);
import "./design.css";
