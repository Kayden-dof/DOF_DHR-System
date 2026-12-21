// =============================================================================
// 93_plan_two_up.mjs - 착수 묶음 일정표 모아 찍기
// 근거: 사용자 2026-12-16 «착수 묶음 인쇄 에서 일정표는 1페이지에 2장이 인쇄되도록»
//       가로 A4 일정표를 1/√2 로 줄여 세로 A4 한 쪽에 위아래 두 장. 낱장 일정표는 그대로.
// =============================================================================

import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

export default [

{
  id: 'P2-01', expect: '통과',
  name: '착수 묶음은 { twoUp: true } 로 부르고 낱장은 그대로 · 세로 A4 한 쪽에 두 장 (148.5mm · scale 0.70711)',
  async run(t) {
    const start = src('app/print/work-order/[id]/start/page.tsx');
    const page = src('app/print/batch-plan/[id]/page.tsx');
    const css = src('app/print/batch-plan/book.module.css');
    t.ok(start.includes('batchPlanSheets(user.id, d.plan.id, { twoUp: true })'), '착수 묶음은 모아 찍기');
    t.ok(page.includes('batchPlanSheets(user.id, id)'), '낱장 일정표는 그대로');
    t.ok(page.includes('sheet sheet--paper'), '세로 A4 장');
    t.ok(page.includes('pages.slice(i, i + 2)'), '두 장씩 묶음');
    t.ok(css.includes('height: 148.5mm'), '반 쪽 높이');
    t.ok(css.includes('scale(0.70711)'), '1/√2 로 줄임');
  },
},

];
