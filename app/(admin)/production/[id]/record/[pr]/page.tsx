import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser, hasRole } from '@/lib/session';
import Denied from '@/components/denied';
import { withActor } from '@/lib/db';
import { brSheet } from '@/lib/br-sheet';
import RecordSheetClient from './sheet-client';
import IssuePanel, { type IssueLot } from './issue-panel';
import { chem } from '@/lib/fmt';

/* 브라우저 탭 · 열린 화면 탭의 이름. 없으면 모두 시스템 이름으로 떠 어느 화면인지 알 수 없다 (2026-12-23) */
export const metadata = { title: '공정 기록 상세' };

export const dynamic = 'force-dynamic';

/* ---------------------------------------------------------------------------
   관리자 기록서 정정 (0155 · 사용자 2026-11-20 «틀린걸 알려주는건 좋은데 관리자는 수정 기록할수있게
   열어줘»)

   현장 기록서 화면을 그대로 쓴다. 잠긴 일차여도 칸을 열고, 칸마다 정정 사유를 받는다. 고친 칸은
   정정 내역 · 감사추적에 남고, 그 줄의 작업(검사)자 · 일자는 처음 적은 사람 · 날 그대로다.
--------------------------------------------------------------------------- */
export default async function RecordSheetPage({ params, searchParams }: {
  params: Promise<{ id: string; pr: string }>;
  searchParams: Promise<{ doc?: string }>;
}) {
  const { id, pr } = await params;
  const { doc } = await searchParams;
  const user = await requireUser();
  if (!hasRole(user, 'SYS_ADMIN', 'PROD_MGR')) {
    return <Denied what="기록서 정정" need="생산관리자 또는 시스템관리자" />;
  }
  const d = await withActor(user.id, async (db) => ({
    sheet: await brSheet(db, pr, doc ?? null),
    head: await db.one<{ batch_no: string; day_no: number; op_name: string; worker: string; locked: boolean }>(
      `select w.batch_no, r.day_no, o.name as op_name, u.full_name as worker,
              is_locked(r.work_order_id, r.day_no, r.worker_id) as locked
         from process_record r join work_order w on w.id = r.work_order_id
         join dmr_operation o on o.id = r.operation_id join app_user u on u.id = r.worker_id
        where r.id = $1 and r.work_order_id = $2`, [pr, id]),
    /* 시각 줄에 고를 설비 (0179) - 그 공정에 걸린 설비와 이 기록에 쓴 설비 */
    equip: await db.rows<{ id: string; code: string; name: string; valid_until: string | null }>(
      `select e.id::text, e.code, e.name, null::text as valid_until
         from equipment e
        where e.id in (select oe.equipment_id from operation_equipment oe
                         join process_record r on r.operation_id = oe.operation_id where r.id = $1)
           or e.id in (select v.equipment_id from v_process_equipment v where v.process_record_id = $1)
        order by e.code`, [pr]),
    /* 쓸 수 있는 로트: 이 공정 구성표 품목 먼저, 그 밖의 로트는 «구성표 밖» 으로 (투입 더하기 · 0165) */
    lots: await db.rows<IssueLot>(
      `select x.id, x.item, x.lot_no, x.left, x.uom, x.outside, x.research from (
         select ml.id::text as id, i.code || ' ' || i.name as item, ml.lot_no,
                rtrim(to_char(ml.qty_available, 'FM999999990.999'), '.') as left, i.usage_uom as uom,
                not exists (select 1 from dmr_bom b where b.operation_id = r.operation_id
                               and b.component_item_id = ml.item_id) as outside,
                false as research, i.code, 1 as k
           from process_record r
           cross join material_lot ml
           join item i on i.id = ml.item_id
          where r.id = $1 and ml.status = 'AVAILABLE' and ml.qty_available > 0
            and (ml.expiry_date is null or ml.expiry_date >= (timezone('Asia/Seoul', now()))::date)
            /* 이 배치에 장입한 원재료 로트는 장입으로 이미 들어갔다 - 투입으로 다시 고르지 않는다 (0203 · 감사 1-5) */
            and ml.id is distinct from (select wo.material_lot_id from work_order wo where wo.id = r.work_order_id)
            and not ml.is_research
         union all
         /* 연구용 샘플 배치면 품목마다 «연구용 RS-…» (0198) - 고르면 액션이 research_lot_for 로 바꾼다 */
         select 'rs:' || i.id, i.code || ' ' || i.name, 'RS-' || i.code, '', i.usage_uom,
                not exists (select 1 from dmr_bom b where b.operation_id = r.operation_id
                               and b.component_item_id = i.id),
                true, i.code, 0
           from process_record r
           cross join item i
          where r.id = $1 and wo_is_research(r.work_order_id)
            and i.is_active and i.type not in ('RAW', 'FIN') and i.id <> research_item_id()
       ) x
        order by x.outside, x.k, x.code, x.lot_no`, [pr]),
    /*
     * 기록서 칸에 적었는데 순 투입이 없는 자재 로트 (0194 br_unissued_lots). 현장의 «적으면 투입»(lib/auto-issue)은
     * 본인 · 잠기지 않은 일차만이라, 관리자가 여기서 적은 원액은 투입되지 않는다 - 투입 판에 띄우고 미리 고른다
     * (연결 감사 2-13). 자동으로 넣지는 않는다.
     */
    unissued: await db.rows<{ id: string; lot_no: string; item_name: string }>(
      `select material_lot_id::text as id, lot_no, item_name from br_unissued_lots($1) order by lot_no`, [pr]),
  }));
  if (!d.head) notFound();
  if (!d.sheet) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-16">
        <p className="text-sm text-muted">이 공정에 등록된 제조기록서 양식이 없습니다.</p>
        <Link href={`/production/${id}`} className="btn-ghost mt-4">배치로</Link>
      </main>
    );
  }
  return (
    <div className="space-y-3">
      <RecordSheetClient initial={{ ...d.sheet, locked: false }} recordId={pr} woId={id}
                         title={`${d.head.batch_no} · ${d.head.day_no}일차 · ${chem(d.head.op_name)} · ${d.head.worker}`}
                         locked={d.head.locked} equip={d.equip} />
      <IssuePanel recordId={pr} woId={id} lots={d.lots} unissued={d.unissued} />
    </div>
  );
}
