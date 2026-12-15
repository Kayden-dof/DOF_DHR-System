/*
 * 전수 감사 3순위 - 현장 · 관리 화면 (2026-12-15 · 사용자 «권고대로 진행»)
 *
 * 화면 글과 고르기의 첫 값을 지키는 정적 시험이다. DB 없이 소스만 읽는다.
 *   U-05 고르지 않으면 첫 값이 들어가지 않는다
 *   U-10 되돌릴 수 없는 단추 위의 안내
 *   U-06 · U-16 여는 단추와 닫는 단추의 이름
 *   U-12 잠긴 일차 문구
 *   U-02 오류 문구 머리의 규정 번호 · 영문 DB 문구
 *   U-03 상태 이름표 한 곳
 *   U-01 설정 개요의 개발 명령 · 경고색
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const src = (f) => readFileSync(new URL(f, root), 'utf8');

/** app · components 아래 tsx 전부 */
function tsxFiles() {
  const out = [];
  const walk = (dir) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.tsx')) out.push(p);
    }
  };
  walk(fileURLToPath(new URL('app', root)));
  walk(fileURLToPath(new URL('components', root)));
  return out;
}

export default [

{
  id: 'UA-01', expect: '확인',
  name: '입고 품목 · 공급자, 제조번호 부여 형명, 원액 품목은 고르지 않으면 비어 있다 - 후보가 하나일 때만 골라 두고 그렇다고 적는다 (U-05)',
  async run() {
    const rf = src('app/(admin)/material/receive-form.tsx');
    if (rf.includes('?? pool[0];')) throw new Error('입고 품목이 첫 줄로 떨어진다');
    if (rf.includes("suppliers.find((s) => s.status === 'APPROVED')?.id")) throw new Error('공급자가 승인된 첫 줄로 떨어진다');
    if (!rf.includes('고를 품목이 하나라 골라 두었습니다') || !rf.includes('승인된 공급자가 하나라 골라 두었습니다')) {
      throw new Error('하나라서 골라 둔 것을 말하지 않는다');
    }
    const bf = src('app/(admin)/production/[id]/batch-forms.tsx');
    if (bf.includes('?? ofBand[0] ?? others[0] ?? rs')) throw new Error('형명이 목록 첫 줄로 떨어진다');
    if (!bf.includes('{!lone && <option value="">선택하십시오</option>}')) throw new Error('형명에 빈 첫 줄이 없다');
    const mv = src('app/(admin)/material/movement/movement-forms.tsx');
    if (mv.includes('items.find((i) => i.id === itemId) ?? items[0];')) throw new Error('원액 품목이 첫 줄로 떨어진다');
  },
},

{
  id: 'UA-02', expect: '확인',
  name: '제조번호 부여 · 작업 지시 발행 · 번호 고치기 단추 위에 무엇이 바뀌는지 늘 보인다 (U-10)',
  async run() {
    const bf = src('app/(admin)/production/[id]/batch-forms.tsx');
    if (!bf.includes('누르면 바로 제조번호가 붙습니다. 형명 · 생산 수량 · 제조일은 붙은 뒤 고칠 수 없습니다.')) {
      throw new Error('제조번호 부여 단추 위 안내가 없다');
    }
    const n = bf.split('이미 인쇄한 종이에는 옛 번호가 남습니다.').length - 1;
    if (n !== 2) throw new Error(`지시서 번호 · 배치번호 고치기 안내가 ${n}곳`);
    if (!src('app/(admin)/production/issue-form.tsx').includes('발행하면 지시서 번호 · 배치번호가 붙고 현장 화면에 바로 나옵니다.')) {
      throw new Error('발행 단추 위 안내가 없다');
    }
  },
},

{
  id: 'UA-03', expect: '확인',
  name: '작업 지시 취소는 «작업 지시 취소…» 로 열고 «닫기» 로 닫는다 · 닫는 단추에 «그만» 이 없다 · 브라우저 확인 창이 없다 (U-06 · U-16)',
  async run() {
    const bf = src('app/(admin)/production/[id]/batch-forms.tsx');
    if (!bf.includes('작업 지시 취소…</button>') || !bf.includes('이 작업 지시를 취소한다')) throw new Error('취소 창 단추 이름');
    const bad = [];
    for (const p of tsxFiles()) {
      const s = readFileSync(p, 'utf8');
      if (/onClick=\{[^}]*\}[^>]*>\s*그만(두기)?\s*</.test(s)) bad.push(`${p} «그만»`);
      if (/window\.confirm\(/.test(s)) bad.push(`${p} window.confirm`);
    }
    if (bad.length) throw new Error(bad.join(' · '));
  },
},

{
  id: 'UA-04', expect: '확인',
  name: '잠긴 일차 문구는 마감을 말하고 인쇄를 권한다 · 원액 관리번호 칸은 저장하면 재고에서 빠진다고 적는다 (U-12 · U-09)',
  async run() {
    const wp = src('app/(work)/work/[id]/work-panel.tsx');
    if (wp.includes('기록서를 인쇄했으므로')) throw new Error('옛 문구가 남았다');
    if (!wp.includes('일차는 마감되어 고칠 수 없습니다.') || !wp.includes('아직 기록서를 인쇄하지 않았다면 인쇄하십시오.')) {
      throw new Error('새 문구가 없다');
    }
    const bs = src('app/(work)/work/[id]/br-sheet.tsx');
    if (!bs.includes('원액 관리번호 · 기록서에 투입량까지 적혀 있으면 저장할 때 그 양만큼 재고에서 빠집니다')) {
      throw new Error('원액 칸 안내가 없다');
    }
    if (bs.includes('«자재 기록» 의 투입 줄')) throw new Error('화면에 없는 이름으로 가리킨다');
  },
},

{
  id: 'UA-05', expect: '확인',
  name: '오류 문구는 규정 번호 머리를 떼고, 영문 DB 문구를 화면에 내지 않는다 (U-02)',
  async run() {
    const db = src('lib/db.ts');
    const at = db.indexOf('export function dbMessage(');
    const body = db.slice(at, db.indexOf('\n}\n', at));
    if (!/return plain\(err\.message\) \|\| '규칙에 의해 거부되었습니다'/.test(body)) throw new Error('P0001 머리 떼기');
    if (/권한이 없어 거부되었습니다 \(S03\)\. \$\{err\.message/.test(body)) throw new Error('42501 에 영문이 붙는다');
    if (!/\/\[가-힣\]\/\.test\(msg\)/.test(body)) throw new Error('한글이 아닌 문구를 거르지 않는다');
    if (/return err\?\.message \?\? '알 수 없는 오류가 발생했습니다'/.test(body)) throw new Error('영문을 그대로 돌려준다');
    /* plain 이 하는 일 - 같은 정규식을 여기서 돌려 본다 */
    const m = db.match(/function plain\(m: string \| undefined\): string \{\n\s*return \(m \?\? ''\)\.replace\((\/.+\/), ''\)\.trim\(\);/);
    if (!m) throw new Error('plain 을 찾지 못했다');
    // eslint-disable-next-line no-eval
    const re = eval(m[1]);
    const got = 'S04: 인쇄 완료된 기록은 수정할 수 없습니다'.replace(re, '');
    if (got !== '인쇄 완료된 기록은 수정할 수 없습니다') throw new Error(`머리가 남는다: ${got}`);
  },
},

{
  id: 'UA-06', expect: '확인',
  name: '상태는 이름표 한 곳(statusLabel)에서 - 추적 배치 · 제품 설정 · 대조 확인 문구에 영문 코드가 없다 (U-03)',
  async run() {
    const f = src('lib/forms.ts');
    if (!f.includes('export function statusLabel(')) throw new Error('statusLabel 이 없다');
    if (!src('app/(admin)/trace/[kind]/[id]/page.tsx').includes("statusLabel('work_order', b.status)")) throw new Error('추적 배치 상태');
    const pr = src('app/(admin)/settings/product/page.tsx');
    if (pr.includes('${r.status}')) throw new Error('제품 설정에 영문 상태');
    if (src('app/(admin)/settings/dmr/dmr-forms.tsx').includes('발효(ACTIVE)')) throw new Error('대조 문구에 영문');
  },
},

{
  id: 'UA-07', expect: '확인',
  name: '설정 개요 - 개발 명령을 적지 않고, «이 배포» 상세는 개발자 · 시스템관리자만, «어디서나 접속» 은 경고색이 아니다 (U-01)',
  async run() {
    const s = src('app/(admin)/settings/page.tsx');
    if (s.includes('npm run deploy:db')) throw new Error('개발 명령이 화면에 있다');
    if (!s.includes('{!d.drift.ok && !watches && (') || !s.includes('{watches && (\n      <section className="card py-4">')) {
      throw new Error('역할에 따라 나누지 않는다');
    }
    if (s.includes('<Tag tone="warn">어디서나 접속</Tag>')) throw new Error('켜지 않기로 한 망 경계를 경고색으로');
  },
},

];
