export function keyboardCommand(key, ctrl, shift, input) {
  if (!ctrl) return null;
  const k = key.toLowerCase();
  if (k === "o") return "open";
  if (k === "s") return shift ? "saveAs" : "save";
  if (input) return null;
  if (k === "z") return shift ? "redo" : "undo";
  if (k === "y") return "redo";
  return null;
}
