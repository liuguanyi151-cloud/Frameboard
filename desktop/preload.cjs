const { contextBridge, ipcRenderer, webUtils } = require("electron");
const methods = [
  "dialogReady",
  "dialogShown",
  "dialogReply",
  "windowInfo",
  "closeWindow",
  "openUsage",
  "homeData",
  "openRecent",
  "removeRecent",
  "relocateRecent",
  "removeRecovery",
  "restoreRecovery",
  "estimateBundle",
  "bundleProject",
  "importVideo",
  "importVideos",
  "activateSource",
  "openProject",
  "saveProject",
  "relink",
  "seek",
  "resolvePosition",
  "resolvePresented",
  "scrubTrack",
  "resolveTimecode",
  "formatPositions",
  "precisePreview",
  "nearbyPreview",
  "cancelPreview",
  "frameTicks",
  "capture",
  "prepareCapture",
  "assistantSettings",
  "assistantSelect",
  "assistantSaveInstruction",
  "assistantSave",
  "assistantTest",
  "assistantSend",
  "assistantFrame",
  "extract",
  "detectShots",
  "estimateExtraction",
  "cancel",
  "proxy",
  "cancelProxy",
  "preview",
  "assetView",
  "cancelAssetView",
  "boardLayout",
  "exportImages",
  "exportBoard",
  "chooseDirectory",
  "openDirectory",
  "confirm",
  "setDirty",
];
const api = Object.fromEntries(
  methods.map((m) => [
    m,
    (...args) =>
      ipcRenderer.invoke("fb:" + m, ...args).then((r) => {
        if (!r.ok) throw Error(r.error);
        return r.value;
      }),
  ]),
);
api.filePath = (file) => webUtils.getPathForFile(file);
api.onEvent = (fn) => {
  const handler = (_, event) => fn(event);
  ipcRenderer.on("fb:event", handler);
  return () => ipcRenderer.removeListener("fb:event", handler);
};
contextBridge.exposeInMainWorld("frameboard", api);
