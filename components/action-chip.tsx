const STYLE: Record<string, string> = {
  INSERT: 'bg-ok-bg text-ok',
  UPDATE: 'bg-warn-bg text-warn',
  DELETE: 'bg-danger-bg text-danger',
  LOCK:   'bg-danger-bg text-danger',
  UNLOCK: 'bg-ok-bg text-ok',
};

const LABEL: Record<string, string> = {
  INSERT: '등록',
  UPDATE: '변경',
  DELETE: '삭제',
  LOCK:   '잠김',
  UNLOCK: '잠금 해제',
};

export default function ActionChip({ action }: { action: string }) {
  return (
    <span className={`chip ${STYLE[action] ?? 'bg-canvas text-muted'}`}>
      {LABEL[action] ?? action}
    </span>
  );
}
