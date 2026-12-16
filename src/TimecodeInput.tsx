import { useEffect, useState, useRef } from "react";
export function TimecodeInput({
  value,
  label,
  onCommit,
  onEdit,
  button = false,
}: {
  value: string;
  label: string;
  onCommit: (text: string) => Promise<any>;
  onEdit?: () => void;
  button?: boolean;
}) {
  const [draft, setDraft] = useState(value),
    [editing, setEditing] = useState(false),
    [error, setError] = useState("");
  const pending = useRef(false),
    dirty = useRef(false);
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);
  const submit = async () => {
    if (pending.current) return;
    pending.current = true;
    dirty.current = false;
    try {
      await onCommit(draft);
      setError("");
      setEditing(false);
    } catch (e) {
      dirty.current = true;
      setError((e as Error).message);
    } finally {
      pending.current = false;
    }
  };
  return (
    <span className="timecode-input">
      <input
        aria-label={label}
        type="text"
        spellCheck={false}
        value={draft}
        aria-invalid={!!error}
        title={error || "时:分:秒:帧；也可输入 6:17"}
        onFocus={() => setEditing(true)}
        onChange={(e) => {
          dirty.current = true;
          onEdit?.();
          setEditing(true);
          setDraft(e.target.value);
          setError("");
        }}
        onBlur={() => {
          if (!button && dirty.current && !pending.current) void submit();
          else if (!error && !dirty.current) setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void submit();
          }
          if (e.key === "Escape") {
            dirty.current = false;
            setDraft(value);
            setError("");
            setEditing(false);
          }
        }}
      />
      {button && <button onClick={() => void submit()}>定位</button>}
      {error && <small role="alert">{error}</small>}
    </span>
  );
}
