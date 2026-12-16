export type ShotCut = {
  index: number;
  time: number;
  kind: "hard" | "gradual" | "manual";
  startTime?: number;
  endTime?: number;
};

export type ShotReviewResult = {
  reviewId: string;
  lo: number;
  hi: number;
  cuts: ShotCut[];
};

export const cutLabels = {
  hard: "硬切",
  gradual: "渐变转场",
  manual: "手动切点",
};

export function ShotReview({
  cuts,
  selected,
  disabled,
  canAdd,
  format,
  onJump,
  onAdd,
  onRemove,
}: {
  cuts: ShotCut[];
  selected: number | null;
  disabled: boolean;
  canAdd: boolean;
  format: (time: number, index: number) => string;
  onJump: (index: number) => void;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const position = cuts.findIndex((cut) => cut.index === selected);
  const cut = cuts[position];
  return (
    <div className="shot-review" role="group" aria-label="复核镜头切点">
      <button
        type="button"
        disabled={disabled || position <= 0}
        onClick={() => onJump(cuts[position - 1].index)}
        aria-label="上一个切点"
      >
        ‹
      </button>
      <span
        className="shot-review-location"
        title={cut ? cutLabels[cut.kind] : undefined}
      >
        {cut
          ? `${position + 1}/${cuts.length} · ${format(cut.time, cut.index)}`
          : `${cuts.length} 个切点`}
      </span>
      <button
        type="button"
        disabled={disabled || position >= cuts.length - 1}
        onClick={() => onJump(cuts[position + 1].index)}
        aria-label="下一个切点"
      >
        ›
      </button>
      <button
        type="button"
        disabled={disabled || !canAdd}
        onClick={onAdd}
        title="把当前确认的源帧设为新镜头第一帧"
      >
        添加当前帧切点
      </button>
      <button type="button" disabled={disabled || !cut} onClick={onRemove}>
        删除所选切点
      </button>
    </div>
  );
}
