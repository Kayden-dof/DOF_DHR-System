// =============================================================================
// 59_request_screens.mjs - 요청 대장 화면 (0201)
// 근거: 58_request_ledger 와 같다 (사용자 2026-12-01 · 12-03). 규칙은 DB 가 보고(58), 여기서는 지시서 첫 장 · 발행 폼 ·
//       배치 화면 · 요청 화면이 요청 대장을 읽고 쓰는지 원본을 읽어 본다 (선례 54 · 57).
// =============================================================================

import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

export default [

{
  id: 'RLGS-01', expect: '통과',
  name: '지시서 첫 장은 v_work_request 를 같은 칸 · 차례로 읽고, 발행 폼 · 발행이 요청에 잇고, 배치 화면 F705 가 요청 대장으로 간다',
  async run(t) {
    const print = src('app/print/work-order/[id]/page.tsx');
    t.ok(/select request_dept, requester, purpose, purpose_note, urgent, lines, notes,\s+complete_by::text as complete_by, instruction\s+from v_work_request where work_order_id = \$1/.test(print),
      '지시서 payload req 는 v_work_request 에서 같은 칸 · 차례');
    t.ok(!/from work_request\b/.test(print), '옛 work_request 를 읽지 않는다');

    const act = src('app/(admin)/production/actions.ts');
    t.ok(/insert into request_ledger_wo \(request_id, work_order_id, complete_by, instruction\)/.test(act), '요청에서 발행하면 잇는다');
    const form = src('app/(admin)/production/issue-form.tsx');
    t.ok(form.includes('name="request_id"') && form.includes('fromRequest'), '발행 폼이 요청을 싣는다');
    t.ok(/sp\.request/.test(src('app/(admin)/production/page.tsx')), '작업 지시 화면이 ?request= 로 발행 폼을 연다');

    const page = src('app/(admin)/production/[id]/page.tsx');
    t.ok(/from v_work_request where work_order_id = \$1/.test(page), '배치 화면은 이어진 요청을 읽는다');
    t.ok(src('app/(admin)/production/[id]/request-form.tsx').includes('/production/requests/'),
      '배치 화면 작업요청 칸에서 그 요청으로 간다');
    const ra = src('app/(admin)/production/[id]/request-actions.ts');
    t.ok(ra.includes('insert into request_ledger') && ra.includes('request_ledger_wo') && ra.includes('is distinct from'),
      'F705 저장은 요청 대장으로 (없으면 새 요청 + 이음, 있으면 바뀐 칸만)');
  },
},

{
  id: 'RLGS-02', expect: '통과',
  name: '생산 › 요청: 대장(목적 · 상태 · 검색) · 한 건(발행 · 잇기 · 인계 · 닫기 · 취소) · 고정 안내 · 인쇄 지시서 경고 · 메뉴',
  async run(t) {
    const list = src('app/(admin)/production/requests/page.tsx');
    for (const w of ['request_no', 'received_on', 'request_dept', 'requester', 'purpose', 'request_ledger_wo', 'request_handover']) {
      t.ok(list.includes(w), `대장 질의에 ${w}`);
    }
    t.ok(/sp\.purpose/.test(list) && /sp\.status/.test(list) && /sp\.q/.test(list), '목적 · 상태 · 검색 거르기');

    const one = src('app/(admin)/production/requests/[id]/page.tsx');
    t.ok(one.includes('purpose=RND') && one.includes('purpose=STD'), '연구용 · 정식 배치 발행 (발행 폼을 요청 값으로 연다)');
    t.ok(/order by mine desc/.test(one), '인계 로트는 이어진 배치 것이 먼저');
    t.ok(/record_print[\s\S]{0,300}WORK_ORDER/.test(one), '이어진 지시 중 인쇄한 지시서를 센다');

    const forms = src('app/(admin)/production/requests/request-forms.tsx');
    for (const w of ['배치 잇기', '인계 더하기', '요청 닫기', '요청 취소',
                     '인계하면 그 로트의 남은 수량이 줄어듭니다', '취소한 요청은 다시 열 수 없습니다', '첫 장이 바뀝니다']) {
      t.ok(forms.includes(w), `요청 화면 «${w}»`);
    }
    const act = src('app/(admin)/production/requests/actions.ts');
    for (const f of ['createRequest', 'updateRequest', 'linkWorkOrder', 'unlinkWorkOrder', 'addHandover', 'cancelHandover', 'closeRequest']) {
      t.ok(new RegExp(`export async function ${f}\\(`).test(act), `액션 ${f}`);
    }
    const sec = src('app/(admin)/sections.ts');
    const prodNav = sec.slice(sec.indexOf('PRODUCTION_NAV'), sec.indexOf('MATERIAL_NAV'));
    t.ok(/href: '\/production\/requests', label: '요청'/.test(prodNav)
         && prodNav.indexOf("'/production/requests'") < prodNav.indexOf("href: '/production', label"), '생산 메뉴 «요청» 이 작업 지시 앞 (2026-12-17 출하에서 되돌림)');
    t.ok(!/href: '\/shipping\/requests'/.test(sec), '출하 메뉴에는 남기지 않는다');
    t.ok(src('app/(admin)/shipping/requests/page.tsx').includes("redirect(") && src('app/(admin)/shipping/requests/[id]/page.tsx').includes('/production/requests/'),
      '옛 주소(출하)는 생산으로 넘겨보낸다');
    t.ok(src('lib/access.ts').includes("path: '/production/requests'"), '권한 표에 요청 줄 - 권한 화면에서 닫을 수 있다');
    t.ok(src('app/(admin)/shipping/ship/page.tsx').includes('from request_handover h') && src('app/(admin)/shipping/ship/page.tsx').includes('title="인계 이력"'),
      '출고 화면에 인계 이력 (보기만)');
    t.ok(/request_handover:\s+'인계'/.test(src('lib/forms.ts')), '감사추적 이름표');
  },
},

{
  id: 'RLGS-03', expect: '통과',
  name: '추적 보고서에 «인계» 칸 · 배치 화면에서 열린 요청에 잇기 · 요청 화면 상태는 대장과 같은 말 (최종 검토)',
  async run(t) {
    const tr = src('app/print/trace/page.tsx');
    t.ok(tr.includes('from request_handover') && tr.includes('<Title>인계</Title>'), '추적 보고서 인계 칸');
    const rf = src('app/(admin)/production/[id]/request-form.tsx');
    t.ok(rf.includes('export function LinkRequestForm(') && rf.includes('linkWorkOrder'), '배치 화면 «요청 잇기» 폼');
    const bp = src('app/(admin)/production/[id]/page.tsx');
    t.ok(bp.includes('LinkRequestForm') && /from request_ledger where status = 'OPEN'/.test(bp), '배치 화면이 열린 요청을 고르게 한다');
    const one = src('app/(admin)/production/requests/[id]/page.tsx');
    t.ok(!one.includes('열림') && one.includes('접수') && one.includes('진행'), '요청 화면 상태는 접수 · 진행 · 완료 · 취소');
  },
},

{
  id: 'RLGS-04', expect: '통과',
  name: '서버 화면은 use client 파일의 상수를 가져다 쓰지 않는다 - 목적 목록은 lib 에 (12-03 운영 빌드 실패 «PURPOSES.map is not a function»)',
  async run(t) {
    const forms = src('app/(admin)/production/requests/request-forms.tsx');
    t.ok(!/^export const /m.test(forms), 'use client 파일은 상수를 내보내지 않는다');
    t.ok(src('lib/request-ledger.ts').includes('export const REQUEST_PURPOSES'), '목적 목록은 lib/request-ledger.ts');
    for (const f of ['app/(admin)/production/requests/page.tsx', 'app/(admin)/production/requests/[id]/page.tsx']) {
      const p = src(f);
      const fromForms = p.split('\n').some((l) => l.includes('PURPOSES') && l.includes('request-forms'));
      t.ok(!fromForms && p.includes("from '@/lib/request-ledger'"), `${f} 는 목적 목록을 lib 에서 읽는다`);
    }
  },
},

{
  id: 'RLGS-05', expect: '통과',
  name: '연구용 샘플 배치는 요청(F705)에 이어 발행한다 - 발행 폼이 요청을 고르게 하고 서버가 빈 요청을 거부, 이어지지 않은 연구용 배치는 배치 화면이 알린다',
  async run(t) {
    /*
     * 사용자 2026-12-03 «연구용 샘플배치도 작업지시서를 받을거니까 작업지시서에 따라 발생하는 주문이 연구용 샘플 배치에는
     * 연결되게» · «요청 대장 F705». 요청 대장에서 «연구용 배치 발행» 으로 내면 이어졌지만, 작업 지시 화면에서 바로
     * 연구용으로 내면 요청을 고르는 자리가 없어 B261201-01 처럼 요청 없이 남았다.
     */
    const page = src('app/(admin)/production/page.tsx');
    t.ok(/openRequests: readOnly \? \[\] : await db\.rows/.test(page) && /from request_ledger where status = 'OPEN'/.test(page),
      '작업 지시 화면이 열린 요청을 읽는다');
    t.ok(page.includes('openRequests={d.openRequests}'), '발행 폼에 넘긴다');

    const form = src('app/(admin)/production/issue-form.tsx');
    /* 사용자 2026-12-16 - 발행 폼이 요청을 묻는다: 여기서 적기 · 열린 요청 고르기 · 요청서 없이(정식만) */
    t.ok(form.includes('!fromRequest && (') && /name="request_id" required/.test(form), '요청에서 열지 않았으면 발행 폼이 요청을 묻는다');
    t.ok(form.includes("value=\"none\" checked={reqMode === 'none'} disabled={rnd}"), '연구용은 요청서 없이 낼 수 없다');
    t.ok(form.includes('name="request_dept"') && form.includes('name="req_purpose"'), '요청을 폼에서 바로 적는다');

    const act = src('app/(admin)/production/actions.ts');
    const fn = act.slice(act.indexOf('export async function issueWorkOrder('));
    const guard = fn.indexOf("if (rnd && !requestId) throw new Error(");
    t.ok(guard > 0 && guard < fn.indexOf('insert into work_order ('), '서버가 지시를 넣기 전에 빈 요청을 거부한다');

    const bp = src('app/(admin)/production/[id]/page.tsx');
    t.ok(/wo\.purpose === 'RND' && !d\.request/.test(bp) && bp.includes('이어진 요청(F705)이 없습니다'),
      '요청 없는 연구용 배치는 배치 화면이 알린다');
  },
},

];
