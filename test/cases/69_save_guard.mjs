// =============================================================================
// 69_save_guard.mjs - 현장 패드 저장 실패 · 연결 끊김 표시 (화면 원본 대조, DB 를 쓰지 않는다)
// 근거: 사용자 2026-12-07 «순차적으로 전부 다 진행해줘» · 개선 2 - Wi-Fi 가 끊기면 서버 함수가 던져
//       적은 값이 조용히 사라졌다. app/(work)/work/[id]/save-guard.tsx
// =============================================================================

import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const SHEET = 'app/(work)/work/[id]/br-sheet.tsx';
const GUARD = 'app/(work)/work/[id]/save-guard.tsx';
const PANEL = 'app/(work)/work/[id]/work-panel.tsx';
const CALLS = ['saveBrEntry', 'setRecordEquipment', 'issueFromSheet', 'issueAsWritten', 'loadBrSheet', 'timeEquip.save', 'api.load', 'api.save'];

export default [

{
  id: 'SAVE-01', expect: '통과',
  name: '기록서 창의 서버 호출은 모두 guard() 를 거친다 - 던져도 오류 줄로 바뀐다',
  async run(t) {
    const s = src(SHEET);
    for (const c of CALLS) {
      const esc = c.replace('.', String.raw`\.`);
      const bare = [...s.matchAll(new RegExp(String.raw`await\s+` + esc + String.raw`\(`, 'g'))].length;
      t.eq(bare, 0, `${c} 를 guard 없이 기다리지 않는다`);
    }
    t.ok(/catch\s*\{\s*return \{ error: NET_FAIL \}/.test(src(GUARD)), 'guard 는 예외를 NET_FAIL 오류 값으로 바꾼다');
  },
},

{
  id: 'SAVE-02', expect: '통과',
  name: '«다시 시도» 는 56px 이고, 연결 탓 실패에만 나온다',
  async run(t) {
    const g = src(GUARD), s = src(SHEET);
    t.ok(/min-h-14[^"]*"[^>]*onClick=\{retry\}[\s\S]{0,40}다시 시도/.test(g), '56px (min-h-14) 단추');
    t.ok(/if \(!ok && netFail\.current\) setRetry/.test(s), 'DB 가 거절한 저장에는 다시 시도를 내지 않는다');
    t.ok(!/<p role="alert" className="mt-\d text-sm font-semibold text-danger">\{error\}<\/p>/.test(s), '편집기 오류 줄은 SaveError 로 (다시 시도 포함)');
  },
},

{
  id: 'SAVE-03', expect: '통과',
  name: '연결이 끊기면 현장 화면 · 기록서 창 맨 위에 띠가 뜨고, 오프라인 대기열은 두지 않는다',
  async run(t) {
    const g = src(GUARD);
    t.ok(/addEventListener\('offline'/.test(g) && /navigator\.onLine/.test(g), 'online/offline 이벤트 · navigator.onLine');
    t.ok(/<OfflineBanner \/>/.test(src(PANEL)), '현장 화면');
    t.ok(/<OfflineBanner \/>/.test(src(SHEET)), '기록서 창');
    t.ok(!/localStorage|indexedDB/.test(g + src(SHEET)), '모아 두었다 나중에 보내지 않는다');
  },
},

];
