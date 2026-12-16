import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./confirm-dialog.css";

type Request = {
  id: string; message: string; detail?: string; buttons: string[];
  defaultId: number; cancelId: number; order?: number[];
  dangerIds?: number[]; type?: string; busy?: boolean;
};
const api = window.frameboard;
export function ConfirmDialog() {
  const [request, setRequest] = useState<Request | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const latest = useRef(request);
  latest.current = request;
  const locked = useRef(false);
  const submit = async (response: number) => {
    const r = latest.current;
    if (!r || r.busy || locked.current) return;
    locked.current = true;
    setSending(true);
    try { await api.dialogReply(r.id, response); }
    catch (e) { setError(String(e)); locked.current = false; setSending(false); }
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    const off = api.onEvent((event: any) => {
      if (event.type === "dialog-ready-request") { void api.dialogReady(); return; }
      if (event.type !== "dialog") return;
      setRequest(event.dialog);
      locked.current = !!event.dialog?.busy;
      setSending(false);
      setError("");
    });
    void api.dialogReady();
    return off;
  }, []);
  useEffect(() => {
    if (!request) return;
    const previous = document.activeElement as HTMLElement | null;
    const app = document.querySelector<HTMLElement>(".app");
    const wasInert = app?.inert ?? false;
    if (app) app.inert = true;
    panel.current?.querySelector<HTMLButtonElement>(`[data-choice="${request.defaultId}"]`)?.focus();
    void api.dialogShown(request.id);
    const keyboard = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (e.key === "Escape") { e.preventDefault(); void submitRef.current(latest.current!.cancelId); }
      if (e.key === "Tab") {
        e.preventDefault();
        const buttons = [...(panel.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") || [])];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(index + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
    };
    window.addEventListener("keydown", keyboard, true);
    return () => {
      window.removeEventListener("keydown", keyboard, true);
      if (app) app.inert = wasInert;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [request?.id]);
  if (!request) return null;
  const disabled = sending || request.busy;
  const order = request.order || (request.buttons.length === 2 ? [1, 0] : request.buttons.map((_, i) => i));
  return createPortal(<div className="confirm-backdrop">
    <div ref={panel} className={`confirm-panel ${request.detail && request.detail.length > 180 ? "wide" : ""}`}
      role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-detail" aria-busy={!!disabled}>
      <button className="confirm-close" aria-label="取消并关闭弹窗" disabled={disabled} onClick={() => void submit(request.cancelId)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
      <div className={`confirm-symbol ${request.type === "error" ? "error-symbol" : ""}`} aria-hidden="true">
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v1"/></svg>
      </div>
      <h2 id="confirm-title">{request.message}</h2>
      <div id="confirm-detail" className="confirm-detail">{request.detail}</div>
      {error && <p role="alert" className="confirm-error">{error}</p>}
      <div className="confirm-actions">
        {request.buttons.length === 3 && <span className="confirm-action-spacer" />}
        {order.map(i => <button key={i} data-choice={i} disabled={disabled}
          className={request.dangerIds?.includes(i) ? "confirm-danger" : i !== request.cancelId || request.buttons.length === 1 ? "primary" : ""}
          onClick={() => void submit(i)}>{request.buttons[i]}</button>)}
      </div>
      {disabled && <div className="confirm-pending" role="status">{request.busy ? "正在保存，请稍候…" : "正在处理…"}</div>}
    </div>
  </div>, document.body);
}
