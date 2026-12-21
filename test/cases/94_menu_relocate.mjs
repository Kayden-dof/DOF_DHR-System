/*
 * 메뉴 위치 전수 감사 (2026-12-18 · 사용자 «진행하자»)
 *
 *   MR-01 감사추적은 조회 › 감사추적(/trace/audit). 경영열람(V)도 연다 · 옛 주소는 거르개째 넘김
 *   MR-02 사용기간은 설정 › 제품 › 사용기간(/settings/shelf-life). 공급자 화면엔 판이 없고 옛 링크는 넘김
 *   MR-03 생산 › 제품 탭은 없고 /production/setup 은 설정 › 제품표준서로 ?dm= 째 넘김
 *   MR-04 원액 제조는 생산 › 원액(/production/solution). 자재 › 증감에는 반납 · 폐기 · 조정만, 기록서 주소도 생산으로
 *   MR-05 자재 탭은 일하는 순서 · «입고 · 로트», 레일 «수주 · 출하», 자재 › 품목 안내 한 줄
 *
 * 화면 코드를 읽어 본다 - 권한 판정 자체는 npm run access (실제 서버) 가 두드린다.
 */
import { readFileSync, existsSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const has = (f) => existsSync(new URL(`../../${f}`, import.meta.url));

/** sections.ts 의 한 차림표에서 [주소, 이름] 차례 */
function nav(name) {
  const s = src('app/(admin)/sections.ts');
  const i = s.indexOf(`export const ${name}`);
  const body = s.slice(i, s.indexOf('];', i));
  return [...body.matchAll(/\{ href: '([^']+)', label: '([^']+)'/g)].map((m) => [m[1], m[2]]);
}
/** 권한 표 한 줄 */
function row(path) {
  const m = src('lib/access.ts').match(new RegExp(`\\{ group: '([^']+)', label: '([^']+)',\\s+path: '${path.replace(/\//g, '\\/')}',\\s+marks: '([^']+)' \\}`));
  return m ? { group: m[1], label: m[2], marks: m[3] } : null;
}

export default [

{
  id: 'MR-01', expect: '통과',
  name: '감사추적은 조회 › 감사추적 - 경영열람 레일(조회)에서 들어가고, 설정 탭에는 없고, 옛 주소는 거르개째 넘긴다',
  async run(t) {
    t.ok(nav('TRACE_NAV').some(([h, l]) => h === '/trace/audit' && l === '감사추적'), '조회 하위 탭에 감사추적');
    t.ok(!nav('SETTINGS_NAV').some(([h]) => h.includes('audit')), '설정 하위 탭에서 빠짐');
    const r = row('/trace/audit');
    t.ok(r && r.group === '조회' && r.marks === '●●-●●', '권한 표 조회 묶음 · 여는 역할 그대로 (경영열람 포함)');
    t.eq(row('/settings/audit'), null, '옛 주소는 권한 표에 없음');
    t.ok(/\{ href: '\/trace', label: '조회' \}/.test(src('app/(admin)/layout.tsx')), '레일에 조회 (경영열람 포함)');
    const page = src('app/(admin)/trace/audit/page.tsx');
    t.ok(page.includes("blocksScreen(user, '/trace/audit')") && page.includes('<SubNav items={TRACE_NAV} />') && page.includes('section="조회"'),
      '새 화면은 조회 구역 · 조회 탭 줄 (열람자도 탭 줄을 본다)');
    const old = src('app/(admin)/settings/audit/page.tsx');
    t.ok(old.includes("redirect(q.size ? `/trace/audit?${q.toString()}` : '/trace/audit')"), '옛 주소는 거르개째 넘김');
    t.ok(src('app/(admin)/page.tsx').includes('href="/trace/audit"'), '현황 «최근 활동» 링크');
    t.ok(src('lib/help/links.ts').includes("'/settings/audit': '/trace/audit'"), '사용안내 옛 주소 문');
  },
},

{
  id: 'MR-02', expect: '통과',
  name: '사용기간은 설정 › 제품 › 사용기간 - 공급자 화면에는 판이 없고 ?shelf= 옛 링크는 새 화면으로',
  async run(t) {
    const set = nav('SETTINGS_NAV').map(([h]) => h);
    t.ok(set.indexOf('/settings/shelf-life') === set.indexOf('/settings/dmr') + 1, '제품 묶음 제품표준서 다음');
    t.ok(/\{ href: '\/settings\/shelf-life', label: '사용기간', group: '제품' \}/.test(src('app/(admin)/sections.ts')), '제품 묶음');
    t.eq(row('/settings/shelf-life')?.marks, row('/settings/suppliers')?.marks, '여는 사람은 공급자와 같다');
    const sup = src('app/(admin)/settings/suppliers/page.tsx');
    t.ok(!sup.includes('ShelfLifeForm') && !sup.includes('shelf_life_history'), '공급자 화면에서 사용기간 판이 빠짐');
    t.ok(sup.includes('redirect(`/settings/shelf-life?shelf=${encodeURIComponent(pick)}`)'), '옛 ?shelf= 링크는 넘김');
    const page = src('app/(admin)/settings/shelf-life/page.tsx');
    t.ok(page.includes('<ShelfLifeForm') && page.includes('from shelf_life_history') && page.includes("blocksScreen(user, '/settings/shelf-life')"),
      '새 화면이 같은 폼 · 이력');
    t.ok(src('app/(admin)/settings/items/item-forms.tsx').includes('/settings/shelf-life?shelf='), '품목 수정 창 링크');
    t.ok(src('app/(admin)/settings/product/page.tsx').includes("href: '/settings/shelf-life'"), '제품 세우기 «사용기간» 줄');
    t.ok(src('app/(admin)/settings/suppliers/actions.ts').includes("revalidatePath('/settings/shelf-life')"), '저장 뒤 새 화면을 새로 그림');
  },
},

{
  id: 'MR-03', expect: '통과',
  name: '생산 › 제품 탭은 없고 /production/setup 은 설정 › 제품표준서로 ?dm= · ?p= 째 넘긴다',
  async run(t) {
    t.ok(!nav('PRODUCTION_NAV').some(([h]) => h === '/production/setup'), '생산 탭에서 빠짐');
    t.eq(row('/production/setup'), null, '권한 표에서 빠짐');
    const page = src('app/(admin)/production/setup/page.tsx');
    t.ok(page.includes("redirect(q.size ? `/settings/dmr?${q.toString()}` : '/settings/dmr')") && !page.includes('<DmrWorkbench'),
      '작업대는 설정 › 제품표준서 한 곳');
    t.ok(!src('app/(admin)/material/items/page.tsx').includes('생산 &gt; 제품'), '자재 › 품목 안내가 옛 메뉴를 가리키지 않음');
    t.ok(src('lib/help/links.ts').includes("'/production/setup': '/settings/dmr'"), '사용안내 옛 주소 문');
  },
},

{
  id: 'MR-04', expect: '통과',
  name: '원액 제조는 생산 › 원액 - 자재 › 증감에는 반납 · 폐기 · 조정만, 원액 기록서도 생산 주소, 옛 주소는 넘김',
  async run(t) {
    const prod = nav('PRODUCTION_NAV');
    t.ok(prod.some(([h, l]) => h === '/production/solution' && l === '원액'), '생산 하위 탭 «원액»');
    t.eq(row('/production/solution')?.marks, row('/material/movement')?.marks, '여는 사람은 자재 › 증감과 같다');
    const sol = src('app/(admin)/production/solution/page.tsx');
    t.ok(sol.includes('<SolutionLotForm') && sol.includes('from solution_br_entry') && sol.includes('`/production/solution/${l.id}`'),
      '원액 제조 폼 · 원액 로트 목록 · 기록서 링크');
    const mv = src('app/(admin)/material/movement/page.tsx');
    t.ok(!mv.includes('SolutionLotForm') && !mv.includes('solution_br_entry') && mv.includes('<MovementForm'), '증감 화면에는 반납 · 폐기 · 조정만');
    t.ok(mv.includes('title="재고 증감"'), '증감 화면 제목');
    t.ok(has('app/(admin)/production/solution/[id]/page.tsx') && src('app/(admin)/production/solution/[id]/page.tsx').includes("blocksScreen(user, '/production/solution')"),
      '원액 로트 기록서는 생산 주소 · 원액 화면과 같은 문');
    t.ok(src('app/(admin)/material/solution/[id]/page.tsx').includes('redirect(`/production/solution/${encodeURIComponent(id)}`)'), '옛 기록서 주소는 넘김');
    t.ok(src('app/(work)/work/[id]/br-sheet.tsx').includes('`/production/solution/${sheet.solutionLotId}`'), '배치 기록서 원액 별첨 링크');
    for (const f of ['app/(admin)/material/overview/page.tsx', 'app/(admin)/material/needs/page.tsx']) {
      t.ok(src(f).includes('href="/production/solution"') && !src(f).includes('href="/material/movement"'), `${f} «원액 제조» 링크`);
    }
  },
},

{
  id: 'MR-05', expect: '통과',
  name: '자재 탭은 일하는 순서 · «입고 · 로트», 레일 «수주 · 출하», 자재 › 품목 안내 한 줄',
  async run(t) {
    t.eq(nav('MATERIAL_NAV').map(([, l]) => l).join(' / '),
      '개요 / 소요 · 부족 / 발주 / 입고 · 로트 / 재고 / 증감 / 품목', '소요 → 발주 → 입고 → 재고 → 증감 → 품목');
    t.ok(src('app/(admin)/material/page.tsx').includes('title="입고 · 로트"'), '화면 제목도 탭과 같다');
    t.eq(row('/material')?.label, '입고 · 로트', '권한 표 이름');
    const lay = src('app/(admin)/layout.tsx');
    t.eq((lay.match(/\{ href: '\/shipping', label: '수주 · 출하' \}/g) ?? []).length, 2, '관리자 · 경영열람 레일 둘 다');
    t.ok(!/label: '출하' \}/.test(lay), '옛 이름 없음');
    t.eq(row('/shipping/orders')?.group, '수주 · 출하', '권한 표 묶음');
    t.ok(src('app/(admin)/material/items/page.tsx').includes('설정 › 품목 전체'), '완제품은 설정 › 품목 전체 안내');
  },
},

];
