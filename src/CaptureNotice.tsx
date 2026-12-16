export function CaptureNotice({
  notice,
}: {
  notice: { text: string; image?: string } | null;
}) {
  return notice ? (
    <div className="capture-notice" role="status" aria-live="polite">
      {notice.image && <img src={notice.image} alt="" />}
      <span>{notice.text}</span>
    </div>
  ) : null;
}
