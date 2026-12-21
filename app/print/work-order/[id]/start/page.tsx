import { notFound } from 'next/navigation';
import { requireUser, batchBack } from '@/lib/session';
import { screenAccess } from '@/lib/access';
import { withActor } from '@/lib/db';
import { FormBody, PrintBundle } from '@/components/print-frame';
import { printGate } from '@/lib/print';
import { PrintDenied } from '@/components/denied';
import type { BrForm } from '@/lib/br-form';
import { WorkOrderDoc } from '../page';
import { batchPlanSheets } from '../../../batch-plan/[id]/page';

export const dynamic = 'force-dynamic';
export const metadata = { title: '작업 착수 묶음' };

/* ---------------------------------------------------------------------------
   작업 착수 묶음 (사용자 2026-12-15 «작업 지시 후에 바로 작업지시서랑 같이 뽑을 수 있는
   형태 · 일정표도 같이 · 한번에»)

   지시를 낸 뒤 현장에 내릴 종이를 한 번에 뽑는다. 차례:
     1. 작업 지시서 - 낱장과 같은 것(WorkOrderDoc)을 bare 로 그린다. 발행권은 이 묶음의
        인쇄 단추가 올리고, 대장에는 지시서 한 줄이 남는다 (낱장 인쇄와 같다).
     2. 빈 제조기록서 - 이 지시의 공정(연구용은 끝 공정까지 · wo_op_in_scope)마다 이 판이
        쓰는 양식(br_form_in_scope · lib/br-sheet currentForms 와 같은 조건)을 본 기록서 ·
        별첨 차례로 빈 채로 그린다. 기록이 아니므로 대장에 남지 않고 아무것도 잠그지 않는다
        (/print/br-form 빈 양식 보기와 같다).
     3. 배치 작업 일정표 - 이 지시에 이은 배치 계획이 있을 때만. 계획표라 대장에 남지 않는다.
--------------------------------------------------------------------------- */

interface BlankDoc { id: string; op_seq: number; op_code: string; doc_no: string; revision: string; form: BrForm }

export default async function WorkOrderStartBundle({ params }: { params: Promise<{ id: string }> }) {
  /* 묶음에는 열람이 없다 (제조기록서 묶음과 같다) - 지시서 발행권은 미리보기로 받는다 */
  const { denied } = await printGate(false);
  if (denied) return <PrintDenied />;
  const user = await requireUser();
  const { id } = await params;

  const d = await withActor(user.id, async (db) => {
    const wo = await db.one<{ wo_no: string; batch_no: string; device_master_id: string; product_code: string }>(
      `select wo.wo_no, wo.batch_no, wo.device_master_id, dm.product_code
         from work_order wo join device_master dm on dm.id = wo.device_master_id
        where wo.id::text = $1`, [id]);
    if (!wo) return null;
    return {
      wo,
      docs: await db.rows<BlankDoc>(
        `select d.id, o.seq as op_seq, o.code as op_code, d.doc_no, d.revision, d.form
           from dmr_operation o
           join mfg_doc d on d.product_code = $2 and d.op_code = o.code and d.kind = 'BR' and d.form is not null
                         and br_form_in_scope(d.device_master_id, d.is_current, o.device_master_id)
          where o.device_master_id = $1
            and wo_op_in_scope($3::uuid, o.id)
          order by o.seq, length(d.doc_no), d.doc_no, d.revision desc`,
        [wo.device_master_id, wo.product_code, id]),
      plan: await db.one<{ id: string }>(`select id from batch_plan where work_order_id = $1::uuid`, [id]),
    };
  });
  if (!d) notFound();

  /* 일정표는 생산 > 일정 화면을 여는 사람에게만 (낱장 일정표와 같은 문) */
  const planOpen = screenAccess('/production/plan', user.seat, user.screens) === 'open';
  const plan = d.plan && planOpen ? await batchPlanSheets(user.id, d.plan.id, { twoUp: true }) : null;

  /* 같은 문서 번호가 두 판으로 잡히면 최신 판 하나만 (order by 의 revision desc 가 먼저) */
  const seen = new Set<string>();
  const docs = d.docs.filter((x) => (seen.has(x.doc_no) ? false : (seen.add(x.doc_no), true)));
  const blankPages = docs.reduce((a, x) => a + x.form.pages.length, 0);

  return (
    <PrintBundle
      back={batchBack(user, id)}
      label="작업 착수 묶음"
      right={
        <>
          배치 <b className="text-ink">{d.wo.batch_no}</b> · 작업 지시서
          {' '}· 빈 제조기록서 <b className="tnum text-ink">{docs.length}</b>종 {blankPages}쪽
          {plan ? <> · 일정표 {plan.n}쪽(2장씩 모아)</> : d.plan ? ' · 일정표 없음(권한)' : ' · 이은 배치 계획 없음'}
          <span className="block">대장에는 작업 지시서만 남습니다. 빈 기록서와 일정표는 기록이 아닙니다</span>
        </>
      }
    >
      <WorkOrderDoc id={id} bare />

      {docs.map((x) => x.form.pages.map((pg, i) => (
        /*
         * 종이에서는 세로 A4 에 돌려 앉힌다 (.sheet--turn). 묶음에 세로(지시서 · 일정표)와
         * 가로(기록서)가 섞이면 Chrome 이 프린터로 보낼 때 모든 장을 가장 큰 폭 · 높이
         * (297 × 297mm)로 잡고 줄여 찍어, 장마다 71% 로 왼쪽 위에 붙었다 (사용자 2026-12-18
         * «제조기록서도 왼쪽으로 구석에»). 장 크기를 하나로 맞추면 줄이지 않는다.
         * 화면 미리보기는 그대로 가로다.
         */
        <div key={`${x.id}-${i}`} className="sheet sheet--form sheet--turn relative mx-auto mb-4 shadow-sm print:mb-0 print:shadow-none">
          <div className="turn-in">
            <FormBody page={pg} size={x.form.page} formPage={{ n: i + 1, of: x.form.pages.length }} />
          </div>
        </div>
      )))}

      {plan?.sheets}
    </PrintBundle>
  );
}
