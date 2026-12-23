// =============================================================================
// 99_ux_all.mjs - 전체 UX 점검에서 고친 것
// 근거: 사용자 2026-12-23 «사용자의 편의성과 UX 를 끌어올릴 방안이 있는지 전수 점검» · 카드 «1~3단계 전부»
// =============================================================================

import { readFileSync, readdirSync } from 'node:fs';
import { masterData as master } from '../fixtures.mjs';

const root = new URL('../../', import.meta.url);
const src = (f) => readFileSync(new URL(f, root), 'utf8');
const tsx = (dir) => readdirSync(new URL(dir, root), { recursive: true })
  .map(String).filter((f) => f.endsWith('.tsx')).map((f) => `${dir}${f.replaceAll('\\', '/')}`);

/** 화면이 쓰는 감사추적 찾기 문장을 그대로 꺼내 쓴다 - 시험이 따로 적은 문장은 화면과 어긋난다 */
function auditSearch() {
  const page = src('app/(admin)/trace/audit/page.tsx');
  const pick = (name) => new RegExp(`const ${name} = \`([^\`]+)\``).exec(page)[1];
  return `${pick('FOUND')} select a.table_name, a.action from v_audit_entry a where ${pick('WHERE')}`;
}

export default [

{
  id: 'UX-01', expect: '통과',
  name: '거절돼도 적은 값이 남는다 - 저장 폼은 모두 keep-form 의 useActionState 를 쓰고, 비밀번호 화면 둘만 react 것',
  async run(t) {
    const own = [...tsx('app/'), ...tsx('components/')]
      .filter((f) => /import\s*\{[^}]*\buseActionState\b[^}]*\}\s*from 'react'/.test(src(f)));
    t.eq(own.sort().join(','), 'app/login/login-form.tsx,app/password/pin-form.tsx', 'react 것을 바로 쓰는 화면');
  },
},

{
  id: 'UX-02', expect: '통과',
  name: '같은 번호를 또 넣으면 DB 가 내는 말에서 어느 번호인지 읽을 수 있다 (lib/db.ts duplicate 가 기대는 꼴)',
  async run(t) {
    const code = 'UX-DUP-01';
    await t.rows(`insert into equipment (code, name) values ($1, '시험 설비')`, [code]);
    let err;
    try { await t.rows(`insert into equipment (code, name) values ($1, '시험 설비 2')`, [code]); } catch (e) { err = e; }
    t.ok(err, '같은 코드가 막힌다');
    t.eq(err.code, '23505', '중복 갈래');
    t.ok(/^Key \((.+)\)=\((.*)\) already exists/.test(err.detail ?? ''), `자세한 말: ${err.detail}`);
    t.ok(err.detail.includes(code), '번호가 들어 있다');
  },
},

{
  id: 'UX-03', expect: '통과',
  name: '감사추적 찾기 - 번호로 그 설비의 줄이 나오고, 이음(uuid)으로 가리키는 줄도 나오고, 없는 번호는 0줄',
  async run(t) {
    const sql = auditSearch();
    const find = (q, from = null, to = null) => t.rows(sql, [null, null, null, from, to, q]);
    const m = await master(t);
    const id = await t.val(`insert into equipment (code, name) values ('UX-AUD-01', '찾기 설비') returning id`);
    await t.rows(`insert into equipment_validation (equipment_id, performed_on, valid_until, report_no, registered_by, kind)
                  values ($1, '2026-12-01', '2027-11-30', 'UX-R-1', $2, 'VALIDATION')`, [id, m.admin]);
    const got = (await find('ux-aud-01')).map((r) => r.table_name).sort();
    t.ok(got.includes('equipment'), '설비 줄');
    t.ok(got.includes('equipment_validation'), '그 설비를 가리키는 밸리데이션 줄');
    t.eq((await find('UX-없는번호')).length, 0, '없는 번호');
  },
},

{
  id: 'UX-04', expect: '통과',
  name: '감사추적 기간 - 양 끝 날을 넣고, 한국 날짜로 자른다',
  async run(t) {
    const sql = auditSearch();
    await t.rows(`insert into equipment (code, name) values ('UX-DAY-01', '기간 설비')`);
    const day = await t.val(`select to_char(max(acted_at) at time zone 'Asia/Seoul', 'YYYY-MM-DD') from v_audit_entry`);
    const next = await t.val(`select to_char($1::date + 1, 'YYYY-MM-DD')`, [day]);
    const prev = await t.val(`select to_char($1::date - 1, 'YYYY-MM-DD')`, [day]);
    const n = async (from, to) => (await t.rows(sql, [null, null, null, from, to, 'UX-DAY-01'])).length;
    t.eq(await n(day, day), 1, '그날 하루');
    t.eq(await n(next, null), 0, '다음 날부터');
    t.eq(await n(null, prev), 0, '전날까지');
  },
},

{
  id: 'UX-05', expect: '통과',
  name: '발주 공급자를 저절로 고르지 않는다 · 창은 적은 것이 있으면 묻고 닫는다 · 설비는 접힌 줄',
  async run(t) {
    t.ok(/선택하십시오/.test(src('app/(admin)/material/orders/order-forms.tsx')), '발주 공급자 첫 값');
    t.ok(src('components/dialog.tsx').includes('적은 내용을 버리고 닫을까요?'), '닫기 전 묻기');
    t.ok(src('app/(admin)/equipment/equip-list.tsx').includes('aria-label="설비 찾기"'), '설비 찾기');
  },
},

];
