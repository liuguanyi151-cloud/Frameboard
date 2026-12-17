export type Asset = {
  id: string;
  sourceId: string;
  sourceName?: string;
  index: number;
  time: number;
  pts: string;
  width: number;
  height: number;
  file: string;
  thumb: string;
  url: string;
  thumbUrl: string;
  method: string;
  hidden: boolean;
};
export type Item = {
  id: string;
  assetId: string;
  note: string;
  group: string;
  pair?: string;
  pairLabel?: string;
};
export type Layout = {
  rows: number;
  cols: number;
  width: number;
  ratio: number;
  fit: string;
  margin: number;
  gap: number;
  fontSize: number;
  background: string;
  color: string;
  title: boolean;
  number: boolean;
  time: boolean;
  group: boolean;
  note: boolean;
  page: boolean;
  pure: boolean;
  compact: boolean;
};
export type Board = {
  id: string;
  name: string;
  mode: string;
  items: Item[];
  layout: Layout;
  export: {
    format: string;
    quality: number;
    originals: boolean;
    scale?: number;
    dir?: string;
  };
};
export type Source = {
  range?: number[];
  position?: number;
  hash?: string;
  thumbnailUrl?: string;
  frameCount?: number;
  timecodeStarts?: Record<number, number>;
  endTimecode?: string;
  sessionId?: string;
  indexState?: "loading" | "ready" | "error";
  hashState?: string;
  proxyState?: string;
  proxyProgress?: number;
  proxyPhase?: "cache" | "encoding" | "verifying";
  proxyAudioCodec?: "flac" | "aac";
  preparationError?: string;
  startTime?: number;
  id: string;
  path: string;
  name: string;
  duration: number;
  width: number;
  height: number;
  size: number;
  fps: string;
  codec: string;
  audioTrack?: {
    stream: number;
    codec: string;
    channels: number;
    needsCompatibility: boolean;
  } | null;
  vfr: boolean | null;
  available: boolean;
  url: string;
};
export type PreviewFrame = {
  surface?: boolean;
  index: number;
  time: number;
  pts: string;
  sourceId: string;
  sessionId: string;
  url: string;
  fallback?: boolean;
};
export type VideoMarker = {
  id: string;
  sourceId: string;
  index: number;
  time: number;
};
export type Project = {
  version: number;
  id: string;
  title: string;
  source: Source | null;
  sources: Source[];
  activeSourceId: string | null;
  migrated?: boolean;
  assets: Asset[];
  markers?: VideoMarker[];
  boards: Board[];
  range: number[];
};
export type PageImage = {
  cols?: number;
  rows?: number;
  imageH?: number;
  cellW?: number;
  cells: {
    itemId: string | null;
    group?: string;
    pair?: string | null;
    groupStart?: boolean;
    continued?: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
  }[];
  url: string;
  width: number;
  height: number;
  count: number;
  empty: number;
  page: number;
};
export type Task = {
  id?: string;
  label: string;
  running: boolean;
  done?: number;
  total?: number;
};
declare global {
  interface Window {
    frameboard: Record<string, (...args: any[]) => any>;
  }
}
