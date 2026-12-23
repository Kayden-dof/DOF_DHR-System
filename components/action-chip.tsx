import { Tag } from './ui';

/* 상태표는 화면마다 같은 꼬리표(Tag)로 낸다 (디자인 감사 13 · 2026-12-23). 전에는 여기만 속을 채운 조각이었다 */
const TONE: Record<string, string> = {
  INSERT: 'ok', UPDATE: 'warn', DELETE: 'danger', LOCK: 'danger', UNLOCK: 'ok',
};

const LABEL: Record<string, string> = {
  INSERT: '등록',
  UPDATE: '변경',
  DELETE: '삭제',
  LOCK:   '잠김',
  UNLOCK: '잠금 해제',
};

export default function ActionChip({ action }: { action: string }) {
  return <Tag tone={TONE[action] ?? 'quiet'}>{LABEL[action] ?? action}</Tag>;
}
