// =============================================================================
// 100_ui_audit.mjs - UI 디자인 감사에서 한 가지로 모은 모양이 다시 갈라지지 않게 본다
// 근거: 사용자 2026-12-23 «UI 디자인 부분도 전수 감사» · 카드 «1~22번 전부»
//       · «요 탭부분의 색이 조금 다른건 어때? 눈에 띄게» · «파랑말고 보라색 DOF 로고색으로»
// =============================================================================

import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const src = (f) => readFileSync(new URL(f, root), 'utf8');
const tsx = (dir) => readdirSync(new URL(dir, root), { recursive: true })
  .map(String).filter((f) => f.endsWith('.tsx')).map((f) => `${dir}${f.replaceAll('\\', '/')}`);

export default [

{
  id: 'UI-01', expect: '통과',
  name: '목록의 찾기 줄은 FilterBar 하나 · 줄 단추 낱말은 «고치기» 하나',
  async run(t) {
    for (const f of ['material/items', 'settings/items', 'trace/audit']) {
      t.ok(src(`app/(admin)/${f}/page.tsx`).includes('<FilterBar'), f);
    }
    const old = tsx('app/(admin)/').filter((f) => />\s*수정\s*<\//.test(src(f)));
    t.eq(old.join(','), '', '«수정» 이라고 적힌 단추');
  },
},

{
  id: 'UI-02', expect: '통과',
  name: '단가 · 사용기간 · 공수 단가 등록은 누르면 뜨는 창이고, 닫기는 등록 오른쪽',
  async run(t) {
    for (const f of ['settings/suppliers/page.tsx', 'settings/shelf-life/page.tsx', 'settings/users/labour-rate.tsx']) {
      t.ok(src(`app/(admin)/${f}`).includes('<FormWindow'), f);
    }
    for (const f of ['settings/suppliers/supplier-forms.tsx', 'settings/users/labour-rate.tsx',
      'material/movement/movement-forms.tsx', 'shipping/orders/order-forms.tsx', 'production/plan/plan-forms.tsx']) {
      t.ok(src(`app/(admin)/${f}`).includes('<WindowClose />'), f);
    }
  },
},

{
  id: 'UI-03', expect: '통과',
  name: '현장의 뒤로는 머리 줄 하나 - 떠 있는 단추가 기록 단추를 덮지 않는다',
  async run(t) {
    const s = src('app/(work)/layout.tsx');
    t.ok(s.includes('<FieldBack />'), '머리 줄 뒤로');
    t.ok(!s.includes('<BackFab'), '떠 있는 단추 없음');
  },
},

{
  id: 'UI-04', expect: '통과',
  name: '지금 열린 화면 탭은 회사 로고색이다',
  async run(t) {
    t.ok(src('components/page-bar.tsx').includes('dhr-tab--on'), '탭 표시');
    t.ok(/\.dhr-tab--on \{[^}]*background: var\(--qd-company-brand/.test(src('app/dof-design.ux.css')), '회사 로고색');
  },
},

{
  id: 'UI-05', expect: '통과',
  name: '다시 로그인하면 열린 화면 탭이 비어 있다 - 탭 줄은 로그인마다 따로 (사용자 2026-12-23)',
  async run(t) {
    const s = src('components/page-bar.tsx');
    t.ok(s.includes('const key = `${TABS_KEY}${who}-${sid}`;'), '열쇠에 세션 발급 시각');
    t.ok(s.includes('k.startsWith(TABS_KEY) && k !== key'), '앞 로그인의 탭은 지운다');
    t.ok(src('app/(admin)/layout.tsx').includes('sid={String(user.issued_at)} tools='), '발급 시각을 넘긴다');
  },
},

{
  id: 'UI-06', expect: '통과',
  name: '탭이 하나든 여럿이든 본문이 밀리지 않는다 - 탭 줄은 늘 같은 높이로 선다 (사용자 2026-12-23)',
  async run(t) {
    const s = src('components/page-bar.tsx');
    t.ok(!/tabs\.length > 1 && \(\s*<div className="qd-pagebar/.test(s), '줄을 탭 수로 감추지 않는다');
    t.ok(/<div className="qd-pagebar[^>]*><div className="dhr-tabs" \/>/.test(src('app/(admin)/layout.tsx')), '읽는 동안에도 자리를 둔다');
    t.ok(/\.dhr-tabs \{[^}]*height: 37px/.test(src('app/dof-design.ux.css')), '높이 고정');
  },
},

];
