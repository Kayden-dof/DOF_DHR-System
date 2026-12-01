// =============================================================================
// 52_plan_print_bw.mjs - 배치 작업 일정표 흑백 인쇄 (0137 인쇄물)
// 근거: 사용자 2026-12-01 «이거 색상있잖아.. 흑백으로 뽑았더니 색이 안나오더라..ㅠ» → «네, 고쳐 줘»
//
// 일정표의 막대 · 칩 · 색띠는 바탕색이라 크롬이 인쇄 때 뺀다. 종이에 print-color-adjust: exact 를 걸고,
// 대기 · 외부 멸균 막대는 옅은 색 대신 테두리 + 빗금으로 그려 흑백에서도 손작업과 갈리게 한다.
// 화면을 그려 보지 않고 원본을 읽는다 (선례 FI · 14_purchase).
// =============================================================================

import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

/* 줄 머리에서 시작하는 규칙 하나의 본문 */
const rule = (css, sel) => {
  const esc = sel.replace(/\./g, String.raw`\.`);
  const m = new RegExp(String.raw`(?:^|\n)${esc}\s*\{([^}]*)\}`).exec(css);
  return m ? m[1] : null;
};

/* 바탕 hex 의 밝기 (세 채널 평균 / 255). 흑백 레이저는 0.97 넘는 회색을 날린다 */
const light = (body) => {
  const m = /background:\s*#([0-9a-f]{6})/i.exec(body ?? '');
  if (!m) return 1;
  const h = m[1];
  return [0, 2, 4].reduce((a, i) => a + parseInt(h.slice(i, i + 2), 16), 0) / 3 / 255;
};

export default [

{
  id: 'BW-01', expect: '통과',
  name: '일정표는 바탕색도 찍히고 대기 막대는 빗금 · 흑백에서 날아가는 옅은 회색이 없다',
  async run(t) {
    const css = src('app/print/batch-plan/book.module.css');
    const page = src('app/print/batch-plan/[id]/page.tsx');

    const pg = rule(css, '.pg') ?? '';
    t.ok(/(^|[^-])print-color-adjust:\s*exact/.test(pg), '.pg 에 print-color-adjust: exact');
    t.ok(/-webkit-print-color-adjust:\s*exact/.test(pg), '.pg 에 -webkit-print-color-adjust: exact');

    t.ok(/background:\s*var\(--c\)/.test(rule(css, '.seg') ?? ''), '.seg 바탕은 공정 색 변수 --c');

    const w = rule(css, '.w') ?? '';
    t.ok(/repeating-linear-gradient/.test(w) && /var\(--c\)/.test(w), '.w 는 공정 색 빗금');
    t.ok(/border:[^;]*var\(--c\)|inset[^;]*var\(--c\)/.test(w), '.w 는 공정 색 테두리 (짧은 막대도 남는다)');
    t.ok(!/opacity/.test(w), '.w 에 opacity 가 없다 (옅은 색은 흑백에서 날아간다)');

    for (const sel of ['.wt td', '.dh .we', '.cl.we']) {
      t.ok(light(rule(css, sel)) <= 0.95, `${sel} 바탕이 흑백에서 남을 만큼 진하다`);
    }

    t.ok(page.includes('빗금 막대 = 대기 · 외부 멸균'), '범례가 빗금 막대를 말한다');
    t.ok(!page.includes('옅은 막대'), '옛 범례 «옅은 막대» 가 없다');
    t.ok((page.match(/'--c'/g) ?? []).length >= 2, '전체 흐름 · 그날 시간 띠 막대가 --c 로 색을 넘긴다');
    t.ok(!/b\.seg\}[^\n]*\n[^\n]*background: procColor\(q\)/.test(page), '막대에 인라인 background 가 없다');
  },
},

];
