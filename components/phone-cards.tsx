'use client';

import { useEffect } from 'react';

/* ---------------------------------------------------------------------------
   폰에서 표를 카드 목록으로 (사용자 2026-12-17 «앱화면 최적화» · «제대로 작업해줄것»)

   폰 폭(640px 미만)에서는 열이 대여섯 개인 표가 절반 넘게 화면 밖이다. 옆으로
   굴리면 어느 줄을 보는지 잃고, 상태 · 수량처럼 정작 찾는 칸이 늘 가려진다.

   그래서 폰에서는 한 줄을 한 장의 카드로 세운다. 첫 칸(신원 - 배치 · 로트 ·
   제조번호)이 카드 제목이 되고, 나머지 칸은 «머리글 · 값» 짝으로 아래에 붙는다.
   모양은 CSS(app/dof-design.mobile.css «카드 목록»)가 정하고, 여기서는 칸마다
   머리글 이름을 data-th 로 붙이기만 한다. 표 110개를 하나하나 고치지 않고 한 곳에서 건다.

   건너뛰는 표 (그대로 옆으로 굴린다)
     · 적는 표(.qd-table--editable) - 입력 칸이 제 폭을 쥔다
     · 칸을 위아래로 합친 표(rowspan) - 짝이 맞지 않는다
     · 머리글이 없는 표
     · 화면이 직접 표로 두라고 한 표(data-phone="table")

   카드로 세우는 것은 data-cards-on 이 붙은 표만이다 (decide - 패드는 넘칠 때만, PC 는 안 함). 종이(인쇄)는 .qd-table 을 쓰지 않는다.
--------------------------------------------------------------------------- */
function label() {
  document.querySelectorAll<HTMLTableElement>('table.qd-table').forEach((t) => {
    if (t.dataset.phone === 'table' || t.classList.contains('qd-table--editable')) return;
    if (t.querySelector('[rowspan]')) return;
    const head = t.tHead?.rows[t.tHead.rows.length - 1];
    if (!head) return;

    const names: string[] = [];
    for (const th of Array.from(head.cells)) {
      const name = (th.textContent ?? '').replace(/\s+/g, ' ').trim();
      for (let i = 0; i < th.colSpan; i++) names.push(name);
    }

    const rows = [...Array.from(t.tBodies), ...(t.tFoot ? [t.tFoot] : [])].flatMap((b) => Array.from(b.rows));
    for (const tr of rows) {
      let col = 0;
      for (const td of Array.from(tr.cells)) {
        if (td.colSpan > 1) td.dataset.span = '';
        else if (names[col] && td.dataset.th !== names[col]) td.dataset.th = names[col];
        col += td.colSpan;
      }
    }
    if (t.dataset.cards !== '') t.dataset.cards = '';
  });
}

/*
 * 카드로 세울지 정한다 (사용자 2026-12-17 «핸드폰보다 패드에 최적화»).
 *   · 폰(640px 미만): 이름표 붙은 표는 모두 카드
 *   · 패드(640~1023px): 표 그대로 두되, 표가 제 칸보다 넓어 오른쪽 열이 잘릴 때만 카드
 *   · PC(1024px 이상): 늘 표
 * 넘치는지는 표 모양으로 잰다 (카드를 잠깐 풀고 재서 다시 정한다).
 */
function decide() {
  const w = window.innerWidth;
  document.querySelectorAll<HTMLTableElement>('table.qd-table[data-cards]').forEach((t) => {
    let on = false;
    if (w < 640) on = true;
    else if (w < 1024) {
      const had = t.hasAttribute('data-cards-on');
      if (had) t.removeAttribute('data-cards-on');
      const box = t.closest<HTMLElement>('.qd-table-scroll') ?? t.parentElement;
      on = !!box && t.scrollWidth > box.clientWidth + 2;
      if (had && on) { t.setAttribute('data-cards-on', ''); return; }
    }
    if (on !== t.hasAttribute('data-cards-on')) t.toggleAttribute('data-cards-on', on);
  });
}

/*
 * 옆으로 넘기는 탭 줄(.qd-tabs)은 지금 탭이 보이는 자리로 한 번 옮긴다. 폰에서 설정의 탭은
 * 열셋이라 «사용자» 를 열어도 그 탭이 화면 밖에 있었다. 사람이 넘긴 뒤에는 건드리지 않는다.
 */
function revealTabs() {
  document.querySelectorAll<HTMLElement>('.qd-tabs').forEach((bar) => {
    const on = bar.querySelector<HTMLElement>('[aria-current="page"]');
    if (!on || bar.scrollWidth <= bar.clientWidth) return;
    const key = on.getAttribute('href') ?? on.textContent ?? '';
    if (bar.dataset.revealed === key) return;
    bar.dataset.revealed = key;
    const left = bar.scrollLeft + on.getBoundingClientRect().left - bar.getBoundingClientRect().left;
    bar.scrollLeft = Math.max(0, left - (bar.clientWidth - on.offsetWidth) / 2);
  });
}

export default function PhoneCards() {
  useEffect(() => {
    let queued = 0;
    const run = () => { queued = 0; label(); decide(); revealTabs(); };
    run();
    /* 돌려 쥐면(가로·세로) 폭이 바뀌므로 다시 정한다 */
    const onResize = () => { if (!queued) queued = requestAnimationFrame(run); };
    window.addEventListener('resize', onResize);
    /* 화면을 옮기거나 표가 새로 그려지면 다시 붙인다. 한 틀에 한 번만 */
    const mo = new MutationObserver(() => { if (!queued) queued = requestAnimationFrame(run); });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { mo.disconnect(); window.removeEventListener('resize', onResize); if (queued) cancelAnimationFrame(queued); };
  }, []);
  return null;
}
