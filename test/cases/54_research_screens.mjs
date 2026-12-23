// =============================================================================
// 54_research_screens.mjs - 연구용 샘플 배치 화면 (0197)
// 근거: 53_research_batch 와 같다 (사용자 2026-12-01). 막는 것은 DB 가 하고(53), 여기서는 화면이 같은 판정 함수를
//       부르고 고정 문구를 쓰는지 원본을 읽어 본다 (선례 52_plan_print_bw · 44_force_issue).
// =============================================================================

import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const NOTICE = '연구용 샘플은 발행 뒤 정식으로 바꿀 수 없습니다. 이 배치의 제품은 출고 · 재고 · 경영 현황에 들어가지 않습니다';

export default [

{
  id: 'RS-01', expect: '통과',
  name: '발행 폼에 용도 · 끝 공정 · 고정 안내 · 연구용이면 주문 줄 숨김 · 끝 공정 바꾸기는 사유와 함께 · 종료는 재단 끝을 올리지 않는다',
  async run(t) {
    const form = src('app/(admin)/production/issue-form.tsx');
    t.ok(form.includes('name="purpose"'), '발행 폼에 용도');
    t.ok(form.includes('name="end_operation_id"'), '발행 폼에 끝 공정');
    t.ok(form.includes(NOTICE), '되돌릴 수 없는 고르기 옆 고정 안내');
    t.ok(/\{!rnd && \(/.test(form) && form.includes('name="so_line"'), '연구용이면 주문 줄 칸을 내지 않는다');
    t.ok(form.includes('멸균 위탁까지 보내려면 마지막 공정을 끝으로 고르십시오'), '멸균 안내');

    const page = src('app/(admin)/production/page.tsx');
    t.ok(/cut_operation_id\(dm\.id\)/.test(page), '판 목록이 재단 공정(끝 공정 기본값)을 넘긴다');

    const act = src('app/(admin)/production/actions.ts');
    t.ok(/material_lot_id, sheet_count, issued_by_prod, issued_by_qa, planned_units, purpose, end_operation_id\)/.test(act),
      '발행 insert 에 용도 · 끝 공정');
    t.ok(/export async function setEndOperation\(/.test(act), '끝 공정 바꾸기 액션');
    t.ok(/end_operation_id = \$2[\s\S]{0,400}\{ reason/.test(act), '끝 공정 바꾸기는 사유를 감사추적에 넘긴다');
    t.ok(/status = 'CUT' and wo_packs_on_finish\(work_order_id\)/.test(act), '종료 때 재단 끝 연구용은 포장 완료로 올리지 않는다');

    const forms = src('app/(admin)/production/[id]/batch-forms.tsx');
    t.ok(/export function EndOperationForm\(/.test(forms), '배치 화면 끝 공정 바꾸기 폼');
    const bp = src('app/(admin)/production/[id]/page.tsx');
    t.ok(bp.includes('끝 공정까지 마쳤습니다. 배치를 종료하십시오'), '끝 공정을 마치면 종료 안내');
    t.ok(bp.includes('연구용 샘플'), '배치 화면 꼬리표');
  },
},

{
  id: 'RS-02', expect: '통과',
  name: '재단 두 곳이 연구용 샘플 품목 · 크기 메모를 받고, 공정을 나열하는 곳은 끝 공정 뒤를 뺀다',
  async run(t) {
    const cm = src('lib/cut-models.ts');
    t.ok(/export function cutModels\(db: RowsDb, dm: string, band: string \| null, research = false\)/.test(cm),
      'cutModels 가 연구용 여부를 받는다 (기본 거짓 - SP-07 그대로)');
    t.ok(cm.includes('research_item_id()'), '연구용이면 연구용 샘플 품목을 더한다');

    const admin = src('app/(admin)/production/actions.ts');
    t.ok(/cut_product_lot\(\$1,\$2,\$3,\$4,\$5::date,\$6\)/.test(admin), '관리 재단이 크기 메모를 넘긴다');
    const field = src('app/(work)/work/actions.ts');
    t.ok(/cut_product_lot_field\(\$1,\$2,\$3,\$4,\$5::date,\$6\)/.test(field), '현장 재단이 크기 메모를 넘긴다');
    t.ok(src('app/(admin)/production/[id]/batch-forms.tsx').includes('name="size_note"'), '관리 재단 폼에 크기 메모');
    t.ok(src('app/(work)/work/[id]/panel/cut-panel.tsx').includes('name="size_note"'), '현장 재단 폼에 크기 메모');
    t.ok(/cutModels\(db, wo\.device_master_id, wo\.thickness_band, wo\.purpose === 'RND'\)/
      .test(src('app/(work)/work/[id]/page.tsx')), '현장 재단 형명 목록이 연구용 여부를 넘긴다');

    for (const f of ['lib/production-db.ts', 'lib/batch-open.ts', 'app/(work)/work/[id]/page.tsx',
                     'app/(admin)/production/[id]/page.tsx', 'app/print/work-order/[id]/page.tsx']) {
      t.ok(src(f).includes('wo_op_in_scope('), `${f} 가 끝 공정 뒤를 뺀다`);
    }
  },
},

{
  id: 'RS-03', expect: '통과',
  name: '경영 · 홈 · 출고 · 멸균 · 주문 · 라벨 · 출하 승인 요청 화면이 연구용을 빼고, 목록 · 화면 · 종이에 «연구용 샘플» 이 붙는다',
  async run(t) {
    const has = (f, s) => t.ok(src(f).includes(s), `${f} 에 ${s}`);
    has('lib/board-db.ts', 'pl_is_research(pl.id)');   // 경영 현황 질의는 lib/board-db 로 옮겼다 (12-23)
    has('lib/board-db.ts', 'wo_is_research(wo.id)');
    has('app/(admin)/board/cost/page.tsx', 'wo_is_research(wo.id)');
    /* 홈은 출고 대기를 lot_ship_left 하나로 센다 - 연구용은 그 함수가 0. 화면에 안 쓰던 셈 둘은 지웠다 (연결 감사 E) */
    has('app/(admin)/page.tsx', 'lot_ship_left(id) > 0');
    has('app/(admin)/page.tsx', 'wo_is_research(wo.id) as research');
    /* 멸균 목록 · 출하 개요는 lot_steril_room 하나로 센다 - 끝까지 안 가는 연구용은 그 함수가 0 (0202) */
    has('app/(admin)/shipping/page.tsx', 'lot_steril_room(pl.id)');
    has('app/(admin)/shipping/steril/page.tsx', 'lot_steril_room(pl.id)');
    has('app/(admin)/shipping/ship/page.tsx', 'pl_is_research(pl.id)');
    has('app/(admin)/shipping/orders/page.tsx', 'research_item_id()');
    has('app/print/label-request/[id]/page.tsx', 'pl_is_research(pl.id)');
    has('app/print/release-request/[id]/page.tsx', 'pl_is_research(pl.id)');
    t.ok(/readOnly \|\| wo\.purpose === 'RND' \? null/.test(src('app/(admin)/production/[id]/page.tsx')),
      '연구용 배치에는 라벨요청서 단추가 없다');

    for (const f of ['app/(admin)/production/page.tsx', 'app/(admin)/production/overview/page.tsx',
                     'app/(admin)/production/[id]/page.tsx', 'app/(work)/work/[id]/page.tsx',
                     'app/print/work-order/[id]/page.tsx', 'app/print/day-record/[id]/[day]/[worker]/page.tsx',
                     'app/print/cover/[id]/page.tsx', 'app/print/trace/page.tsx']) {
      has(f, '연구용 샘플');
    }
  },
},

{
  id: 'RS-04', expect: '통과',
  name: '주문 등록 첫 형명 줄은 형명 · 수량이 필수로 보이고, 나머지 줄은 하나라도 적으면 둘 다 필수 («(선택)» 표시 바로잡기)',
  async run(t) {
    /* «(선택)» 은 :not(:required) 칸에 CSS 가 붙인다 (dof-design.foundation.css) - required 가 곧 표시다 */
    const f = src('app/(admin)/shipping/orders/order-forms.tsx');
    t.ok(/function LineInput\(\{ k, models, rate, contract, onRemove, first = false \}/.test(f), 'LineInput 이 first 를 받는다');
    t.ok(/const need = first \|\| itemId !== '' \|\| qty !== ''/.test(f), '첫 줄이거나 하나라도 적으면 필수');
    t.ok(/name=\{`line_item_\$\{k\}`\} required=\{need\}/.test(f), '형명 칸 required');
    t.ok(/name=\{`line_qty_\$\{k\}`\} required=\{need\}/.test(f), '수량 칸 required');
    t.ok(/first=\{start === 1 && k === keys\[0\]\}/.test(f), '새 주문의 첫 줄만 first');
  },
},

{
  id: 'RS-05', expect: '통과',
  name: '인쇄물 자료 식별자(payload)에 용도를 넣지 않는다 - 지난 기록서의 지문이 그대로 · 연구용 표시는 payload 밖에서 읽는다',
  async run(t) {
    /* 최종 검토 C1: payload 를 통째로 HMAC 하므로 칸 하나만 늘어도 이미 인쇄한 정식 기록서가 전부 «다름» 이 된다 */
    const pp = src('lib/print-payload.ts');
    t.ok(!pp.includes('purpose'), '제조기록서 payload(head)에 purpose 가 없다');
    const wo = src('app/print/work-order/[id]/page.tsx');
    const woQuery = /const wo = await db\.one<Wo>\(([\s\S]*?)\[id\]\)/.exec(wo)?.[1] ?? '';
    t.ok(woQuery.length > 0 && !woQuery.includes('purpose'), '작업 지시서 payload(wo)에 purpose 가 없다');
    const cv = src('app/print/cover/[id]/page.tsx');
    const cvQuery = /const head = await db\.one<Head>\(([\s\S]*?)\[id\]\)/.exec(cv)?.[1] ?? '';
    t.ok(cvQuery.length > 0 && !cvQuery.includes('purpose'), '표지 payload(head)에 purpose 가 없다');
    for (const f of ['app/print/work-order/[id]/page.tsx', 'app/print/cover/[id]/page.tsx',
                     'app/print/day-record/[id]/[day]/[worker]/page.tsx']) {
      t.ok(src(f).includes('wo_is_research('), `${f} 는 연구용 여부를 따로 읽는다`);
    }
  },
},

];
