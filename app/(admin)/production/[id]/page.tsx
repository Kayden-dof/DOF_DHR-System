import Link from 'next/link';
import { fixAt } from '@/lib/unblock';
import { notFound } from 'next/navigation';
import { requireUser, hasRole, canWrite } from '@/lib/session';
import { withUser } from '@/lib/db';
import { openSteps } from '@/lib/batch-open';
import { fmtDate, fmtDateTime, chem, num } from '@/lib/fmt';
import { flagText, WO_STATUS_LABEL, PL_STATUS_LABEL } from '@/lib/forms';
import { KIND_LABEL, viewHref } from '@/lib/print';
import Denied from '@/components/denied';
import { ChangeNote } from '@/components/change-note';
import { Panel, Empty, Tag, Field, Truncated } from '@/components/ui';
import WorkRequestForm, { LinkRequestForm, type ReqValue } from './request-form';
import { OrderLinks, type OrderLinkRow } from './order-links';
import { InfoLine } from '@/components/info-tip';
import {
  CutForm, LotStatusForm, LotDeleteForm, CancelForm, WoNoForm, ForceReasonForm, FinishForm, RetrieveForm, EndForWorkerForm, DayPrintLink,
  EndOperationForm,
  BatchNoForm, IssuedAtForm, ForceTimesForm, FixRecordForm,
  NonconformityForm, WipNonconformityForm, type OpOpt, type NcRec,
  type LotRow, type FinOpt,
} from './batch-forms';
import { todayKST } from '@/lib/kst';

const FIELD_LABEL: Record<string, string> = {
  day_no: '일차', work_date: '작업일', started_at: '시작', ended_at: '종료',
  /* 관리자 기록서 정정 (0155). 이전 값 앞에 칸 이름이 붙어 있다 */
  br_entry: '기록서 칸',
};

export const dynamic = 'force-dynamic';

/*
 * 탭 제목에 배치번호를 넣는다. 배치 둘을 나란히 놓고 견주려면 탭 이름만 보고
 * 어느 쪽이 어느 배치인지 알아야 한다 (사용자 요청). 자료를 못 읽으면 조용히
 * 기본 제목으로 떨어진다 - 제목 때문에 화면이 죽으면 안 된다.
 */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const b = await withUser(user, (db) =>
      db.val<string>(`select batch_no from work_order where id = $1`, [id]));
    return b ? { title: `${b} 배치` } : {};
  } catch {
    return {};
  }
}


interface Wo {
  id: string; wo_no: string; batch_no: string; status: string; sheet_count: number;
  dmr_revision: string; issued_at: Date; cancelled_reason: string | null;
  planned_units: number | null;
  item_id: string; item_code: string; item_name: string;
  /** 제품명 (제품표준서, 없으면 형명 이름). 작업요청 첫 줄에 미리 둔다 */
  product_name: string | null;
  raw_lot_id: string; raw_lot_no: string; thickness_band: string | null;
  supplier_name: string; coa_no: string; coa_date: string;
  prod_name: string; qa_name: string; device_master_id: string;
  /* 화면의 낱말이 제품에서 나온다 (0101). 갈림 공정 이름과 장입 단위 */
  split_op: string | null; load_unit: string | null;
  /** 용도 · 끝 공정 (0197). 연구용이면 이 판의 공정 전부(끝 공정 바꾸기)와 끝 공정을 마쳤는지 */
  purpose: string; end_operation_id: string | null; end_op_name: string | null;
  end_done: boolean; packs_on_finish: boolean;
  /** 재단(갈림 공정)이 이 배치의 공정 범위 안인가 - 종료 뒤 재단 결과 적기 · 종료 권유 (2026-12-09) */
  cut_in_scope: boolean;
  /** 연구용이면 «연구용 샘플 (형명 없음)» 품목 id (재단 폼) */
  rs_item: string | null;
  dm_ops: { id: string; seq: number; name: string }[] | null;
  /** 원재료 로트에서 장입한 양 · 공정 기록이 있는가 - 취소 창의 «재고로 되돌릴 장수» (0193) */
  loaded: number; has_records: boolean;
}
interface DayRow {
  day_no: number; work_date: string; worker_id: string; worker_name: string;
  records: number; locked: boolean; printed: number;
  /** 마지막 인쇄의 회차 (record_print.seq). printed 는 그 회차의 장수다 (연결 감사 2-8) */
  print_seq: number;
}
interface PrintRow {
  id: string; kind: string; short_hash: string; seq: number; pages: number;
  printed_at: Date; printed_by_name: string;
  retrieved_at: Date | null; retrieve_reason: string | null;
  newer_count: number; day_no: number | null; worker_name: string | null;
  work_order_id: string | null;
  worker_id: string | null; material_lot_id: string | null; equipment_id: string | null;
}

interface RecRow {
  id: string; day_no: number; work_date: string; attempt: number;
  operation_code: string; operation_name: string; after_cutting: boolean;
  /** 재포장 수량을 받는 공정 - 대신 마감 창에 칸을 낸다 (0194) */
  takes_rework: boolean;
  worker_name: string; rotation_name: string | null;
  /** 기록한 작업자 - 확인해 볼 항목에서 그 일차 기록서를 여는 데 쓴다 */
  worker_id: string;
  started_at: Date | null; ended_at: Date | null; equipment_id: string | null;
  rework_qty: number | null; no_material_reason: string | null;
  /** 일차 마감으로 잠긴 기록인가. 강제 정정은 잠긴 기록에만 연다 (0128) */
  locked: boolean;
  work_date_text: string; started_local: string | null; ended_local: string | null;
  corrections: { field?: string; old_value: string | null; new_value: string | null; why: string;
                 /** 마감 전에 고친 줄 (0139). 아니면 잠긴 기록의 강제 정정 */
                 before_close?: boolean | null;
                 by_name: string; at: string }[];
  /** 고친 서명 칸 (0140). 지금 값만 - 지난 값은 감사추적에 있다 */
  signs: { sign: 'worker' | 'date'; value: string; why: string | null; by_name: string; at: string }[];
  product_lot_no: string | null; issues: number;
}

export default async function BatchPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!hasRole(user, 'SYS_ADMIN', 'PROD_MGR', 'VIEWER', 'QP')) {
    return <Denied what="배치 상세" need="생산관리자 또는 시스템관리자" />;
  }
  const { id } = await params;

  /*
   * 열람 계정은 이 화면을 읽기만 한다 (사용자 지시).
   *
   * 쓰기 단추뿐 아니라 인쇄 길도 감춘다. 인쇄는 보기가 아니라 쓰기이고
   * (record_print 가 생기고 제조기록서는 그 묶음이 잠긴다) 눌러 봐야 거부
   * 화면만 나온다. 갈 수 없는 곳으로 가는 문을 그려 두지 않는다.
   */
  /*
   * 쓰지 못하는 세션이면 쓰기 단추를 그리지 않는다 (사용자 결정 2026-09-11).
   *
   * 전에는 `isViewerOnly` 로 갈랐다. 그러면 **품질책임자에게 발행 단추가
   * 그대로 보인다** - 눌러도 인쇄 화면이 권한 거부를 내므로 아무 일도
   * 일어나지 않는다. lib/session.ts 가 `canWrite` 를 만들며 적어 둔 말이
   * 그대로 여기 남아 있었다 - "죽은 단추는 없느니만 못하다".
   *
   * 품질책임자가 로그인하게 되면서(§4.1) 실제로 보이게 됐다. 열람 링크
   * (`?view=`)는 그대로 둔다 - 그쪽은 대장을 건드리지 않는다 (§7.1).
   */
  const readOnly = !canWrite(user);

  const d = await withUser(user, async (db) => {
    const wo = await db.one<Wo>(
      `select wo.id, wo.wo_no, wo.batch_no, wo.status::text as status, wo.sheet_count,
              wo.planned_units,
              wo.dmr_revision, wo.issued_at, wo.cancelled_reason, wo.device_master_id,
              i.id as item_id, i.code as item_code, i.name as item_name,
              ml.id as raw_lot_id, ml.lot_no as raw_lot_no, ml.thickness_band,
              ml.coa_no, ml.coa_date, s.name as supplier_name,
              up.full_name as prod_name, uq.full_name as qa_name,
              split_op_name(dm.id) as split_op, dm.load_unit,
              coalesce(dm.product_name, i.name) as product_name,
              wo_loaded(wo.id, wo.material_lot_id)::float8 as loaded,
              exists (select 1 from process_record pr where pr.work_order_id = wo.id) as has_records,
              wo.purpose, wo.end_operation_id, eo.name as end_op_name, wo_packs_on_finish(wo.id) as packs_on_finish,
              coalesce(cut_operation_id(dm.id) is not null
                       and wo_op_in_scope(wo.id, cut_operation_id(dm.id)), false) as cut_in_scope,
              case when wo.purpose = 'RND' then research_item_id() end as rs_item,
              (wo.end_operation_id is not null
               and exists (select 1 from process_record pr where pr.work_order_id = wo.id and pr.operation_id = wo.end_operation_id)
               and not exists (select 1 from process_record pr where pr.work_order_id = wo.id and pr.ended_at is null)) as end_done,
              case when wo.purpose = 'RND' then
                (select json_agg(json_build_object('id', o.id, 'seq', o.seq, 'name', o.name) order by o.seq)
                   from dmr_operation o where o.device_master_id = wo.device_master_id) end as dm_ops
         from work_order wo
         join device_master dm on dm.id = wo.device_master_id
         join item i on i.id = dm.item_id
         join material_lot ml on ml.id = wo.material_lot_id
         join supplier s on s.id = ml.supplier_id
         join app_user up on up.id = wo.issued_by_prod
         join app_user uq on uq.id = wo.issued_by_qa
         left join dmr_operation eo on eo.id = wo.end_operation_id
        where wo.id = $1`, [id]);
    if (!wo) return null;

    return {
      wo,
      /* 이 지시에 이은 배치 계획 (0137). 일정표는 계획이라 언제 열어도 된다 */
      plan: await db.one<{ id: string; label: string }>(
        `select id, label from batch_plan where work_order_id = $1`, [id]),
      /* 로트마다 적은 (취소하지 않은) 제품 부적합 - «부적합» 창에서 취소한다 (0218 · 감사 F-03) */
      ncs: await db.rows<NcRec>(
        `select n.id, n.product_lot_id, n.outcome::text as outcome, n.qty, n.reason_code, n.found_at::text as found_at
           from product_nonconformity n join product_lot pl on pl.id = n.product_lot_id
          where pl.work_order_id = $1 and n.cancelled_at is null
          order by n.found_at, n.registered_at`, [id]),
      lots: await db.rows<LotRow>(
        `select pl.id, pl.lot_no, i.code as item_code, i.name as item_name,
                pl.qty_produced, pl.qty_sample, pl.qty_available,
                q.rework, q.concession, q.scrap,
                pl.manufactured_on, pl.expiry_date, pl.status::text as status, pl.location,
                h.months as shelf_months,
                /* 출고 · 인계 · 불량은 로트가 나간 길 한 벌에서 (0206) */
                o.shipped, o.handed,
                /* 이 번호로 적힌 기록이 있는가 - 없으면 지울 수 있다 (0151) */
                product_lot_used(pl.id) as used
           from product_lot pl
           join item i on i.id = pl.item_id
           join v_lot_quality q on q.product_lot_id = pl.id
           join v_lot_outflow o on o.product_lot_id = pl.id
           left join shelf_life_history h on h.id = pl.shelf_life_ref
          where pl.work_order_id = $1 order by i.code`, [id]),
      days: await db.rows<DayRow>(
        `select pr.day_no, min(pr.work_date)::text as work_date, pr.worker_id,
                u.full_name as worker_name, count(*)::int as records,
                exists (select 1 from day_lock dl
                         where dl.work_order_id = pr.work_order_id
                           and dl.day_no = pr.day_no and dl.worker_id = pr.worker_id) as locked,
                /* 인쇄 횟수가 아니라 마지막에 뽑은 장수. 편철 매수와 같은 값이다 */
                coalesce((
                  select rp.pages from record_print rp
                   where rp.kind = 'DAY_RECORD' and rp.work_order_id = pr.work_order_id
                     and rp.day_no = pr.day_no and rp.worker_id = pr.worker_id
                   order by rp.seq desc limit 1), 0) as printed,
                coalesce((
                  select max(rp.seq) from record_print rp
                   where rp.kind = 'DAY_RECORD' and rp.work_order_id = pr.work_order_id
                     and rp.day_no = pr.day_no and rp.worker_id = pr.worker_id), 0) as print_seq
           from process_record pr join app_user u on u.id = pr.worker_id
          where pr.work_order_id = $1
          group by pr.work_order_id, pr.day_no, pr.worker_id, u.full_name
          order by pr.day_no, u.full_name`, [id]),
      records: await db.rows<RecRow>(
        `select pr.id, pr.day_no, pr.work_date::text as work_date, pr.attempt,
                o.code as operation_code, o.name as operation_name, o.after_cutting, o.takes_rework,
                u.full_name as worker_name, ru.full_name as rotation_name, pr.worker_id,
                pr.started_at, pr.ended_at, pr.equipment_id, pr.rework_qty,
                pr.no_material_reason, pl.lot_no as product_lot_no,
                /* 반납을 뺀 순량이 남은 투입 줄만 센다 (연결 감사 1-18) */
                (select count(*)::int from v_issue_net n
                  where n.process_record_id = pr.id and n.net_qty > 0) as issues,
                is_locked(pr.work_order_id, pr.day_no, pr.worker_id) as locked,
                pr.work_date::text as work_date_text,
                to_char(timezone('Asia/Seoul', pr.started_at), 'YYYY-MM-DD"T"HH24:MI') as started_local,
                to_char(timezone('Asia/Seoul', pr.ended_at), 'YYYY-MM-DD"T"HH24:MI') as ended_local,
                coalesce((
                  select json_agg(json_build_object(
                           'field', rc.field, 'old_value', rc.old_value, 'new_value', rc.new_value, 'why', rc.why,
                           'before_close', rc.before_close,
                           'by_name', cu.full_name,
                           'at', to_char(timezone('Asia/Seoul', rc.corrected_at), 'YYYY-MM-DD HH24:MI'))
                         order by rc.corrected_at)
                    from record_correction rc join app_user cu on cu.id = rc.corrected_by
                   where rc.process_record_id = pr.id), '[]'::json) as corrections,
                coalesce((
                  select json_agg(json_build_object(
                           'sign', e.sign, 'value', e.value, 'why', e.why, 'by_name', eu.full_name,
                           'at', to_char(timezone('Asia/Seoul', e.entered_at), 'YYYY-MM-DD HH24:MI'))
                         order by e.entered_at)
                    from br_entry e join app_user eu on eu.id = e.entered_by
                   where e.process_record_id = pr.id and e.sign is not null and e.value <> ''), '[]'::json) as signs
           from process_record pr
           join dmr_operation o on o.id = pr.operation_id
           join app_user u on u.id = pr.worker_id
           left join app_user ru on ru.id = pr.rotation_worker_id
           left join product_lot pl on pl.id = pr.product_lot_id
          where pr.work_order_id = $1
          order by pr.day_no, o.seq, pr.attempt`, [id]),
      /* 부적합을 어느 공정에서 발견했는지 고르는 데 쓴다. 재단 전후로 갈린다 */
      ops: await db.rows<OpOpt>(
        `select id, code, name, after_cutting from dmr_operation
          where device_master_id = $1 and wo_op_in_scope($2, id) order by seq`, [wo.device_master_id, id]),
      finished: await db.rows<FinOpt>(
        /* 두께 구간은 형명 체계가 정한다 (0075). 화면이 뒤 네 자리를 잘라
           쓰던 것을 DB 로 옮겼다 - 자리 수가 바뀌면 그 화면만 조용히 틀린다.
           고를 형명은 이 제품의 것만이다 (0138 dm_models) */
        `select x.id, x.code, x.name, x.band, x.udi from (
           select m.id, m.code, m.name, model_band(m.code) as band, i.udi_di as udi, 0 as k
             from dm_models($1) m join item i on i.id = m.id
           /* 연구용 샘플 배치면 «연구용 샘플 (형명 없음)» 품목을 끝에 (0197) */
           union all
           select i.id, i.code, i.name, null, null, 1 from item i
            where i.id = research_item_id() and wo_is_research($2)
         ) x order by x.k, x.code`, [wo.device_master_id, id]),
      /* 이 배치로 채우는 주문 줄 · 더 걸 수 있는 열린 줄 (0159). 취소한 주문은 이음을 남기고 «(취소)» 로 (감사 D-04) */
      orderLinks: await db.rows<OrderLinkRow>(
        `select w.id, o.customer_po_no || ' · ' || c.name || ' · ' || i.code
                || case when o.cancelled_at is not null or l.cancelled_at is not null then ' (취소)'
                        else ' · 남음 ' || so_line_left(l.id) end as label
           from work_order_so_line w
           join sales_order_line l on l.id = w.sales_order_line_id
           join sales_order o on o.id = l.sales_order_id
           join customer c on c.id = o.customer_id
           join item i on i.id = l.item_id
          where w.work_order_id = $1 and w.unlinked_at is null
          order by w.linked_at`, [id]),
      orderLinkOpts: await db.rows<OrderLinkRow>(
        `select l.id, o.customer_po_no || ' · ' || c.name || ' · ' || i.code || ' · 남음 ' || so_line_left(l.id) as label
           from sales_order_line l
           join sales_order o on o.id = l.sales_order_id
           join customer c on c.id = o.customer_id
           join item i on i.id = l.item_id
          where o.cancelled_at is null and l.cancelled_at is null and so_line_left(l.id) > 0
            and exists (select 1 from dm_models($2) d where d.id = l.item_id)
            and not exists (select 1 from work_order_so_line w
                             where w.work_order_id = $1 and w.sales_order_line_id = l.id and w.unlinked_at is null)
          order by coalesce(o.ship_by, o.due_on) nulls last, o.customer_po_no, l.seq`, [id, wo.device_master_id]),
      today: todayKST(),
      /* 마감 안 된 공정 · 남은 로트 - 배치 종료의 «아직 남은 것» (lib/batch-open) */
      openSteps: await openSteps(db, id),
      /*
       * 검토 지원 (§8.5). 산술로 판정되는 것만 돌아온다.
       * 이상이 없으면 빈 배열이고, 그때는 아무것도 그리지 않는다.
       */
      /* 옮겨 적은 작업요청 (F705-01 · 0136). 작업 지시서 인쇄 첫 장이 이 값을 쓴다 */
      /* 이을 수 있는 열린 요청 (0201) - 이 지시에 요청이 없을 때 «요청 잇기» */
      openRequests: await db.rows<{ id: string; label: string }>(
        `select id::text as id, concat(request_no, ' · ', coalesce(request_dept, ''), ' ', coalesce(requester, '')) as label
           from request_ledger where status = 'OPEN' order by received_on desc, request_no desc limit 100`),
      /* 이어진 요청의 F705 (0201 요청 대장) - 번호를 누르면 그 요청으로 간다 */
      request: await db.one<ReqValue>(
        `select request_dept, requester, purpose, purpose_note, urgent, lines, notes,
                complete_by::text as complete_by, instruction, request_id::text as request_id, request_no
           from v_work_request where work_order_id = $1`, [id]),
      review: (await db.rows<{ kind: string; detail: string; day_no: number | null; ref: string }>(
        `select kind, detail, day_no, ref from review_flags($1)`, [id])).map((r) => ({ ...r, detail: flagText(r.detail) })),
      prints: await db.rows<PrintRow>(
        `select v.id, v.kind, v.short_hash, v.seq, v.pages, v.printed_at,
                v.printed_by_name, v.retrieved_at, v.retrieve_reason,
                v.newer_count, v.day_no, v.worker_name,
                /*
                 * 열람 주소를 세우는 데 쓴다. work_order_id 를 **거르는 데만**
                 * 쓰고 뽑지 않았더니 viewHref 가 전부 null 을 냈고, 인쇄 이력의
                 * 보기가 통째로 "보기 없음" 이 되어 있었다 (2026-09-09).
                 */
                v.work_order_id, v.worker_id, v.material_lot_id, v.equipment_id
           from v_print_lookup v
          where v.work_order_id = $1 order by v.printed_at desc limit 40`, [id]),
    };
  });

  if (!d) notFound();
  const { wo } = d;
  /*
   * 갈림 공정을 무엇이라 부르는가. 제품표준서가 답한다 (0101).
   * 갈림이 없는 품목이면 null 이고, 그때는 그 말을 쓰지 않는다.
   */
  const splitOp = wo.split_op;

  /*
   * 재단 공정을 적은 날. 제조일 기본값이 된다 (사용자 지시 2026-09-11).
   *
   * 공정 이름으로 찾는다 - 무엇이 분할 공정인지는 제품표준서가 정하고
   * (`split_op_name`), 이 화면은 이미 그 이름으로 칸 제목을 짓고 있다.
   * 여기서 다시 판정하면 두 곳이 갈라진다 (§10).
   *
   * 여러 날에 걸쳐 적었으면 **가장 이른 날**이다. 재단을 시작한 날이 제조일
   * 이고, 제조기록서 머리도 같은 기준으로 찍는다 (lib/print-payload).
   */
  /*
   * 제조번호를 붙이는 길이 둘이다. 둘 다 적는다 (사용자 지적 2026-09-11).
   *
   * 전에는 "현장 화면에서 적으면 붙습니다" 한 줄뿐이었는데, 바로 아래에 부여
   * 폼이 있었다. 읽는 사람은 "그럼 이건 뭐지, 여기서 하면 잘못되나" 하게 되고,
   * 현장까지 갔다가 돌아오기도 한다. 둘 다 되는 것이 사실이면 둘 다 적는다.
   *
   * 폼이 안 그려지는 자리(종료·취소·읽기 전용)에서는 없는 길을 적지 않는다.
   */
  /*
   * 종료 뒤 재단 결과 적기 (사용자 2026-12-09 «종료된 배치라고 작업자 화면에서 해당 화면이 안열려»).
   * B261201-01 은 재단 공정만 마감하고 재단 결과(제조번호) 없이 종료했다. 종료한 배치는 현장 목록에서
   * 빠지므로(2026-09-11) 이 화면이 늦은 재단 결과를 받는다. 재단이 공정 범위 안인 종료 배치만.
   */
  const lateCut = wo.status === 'DONE' && wo.cut_in_scope && canWrite(user);
  const cutHint = wo.status !== 'CANCELLED' && wo.status !== 'DONE' && canWrite(user)
    ? '현장에서 재단 공정을 적으면 형명별로 붙습니다. 아래에서 직접 부여할 수도 있습니다.'
    : lateCut
      ? `종료한 배치입니다. ${splitOp ?? '재단'} 결과가 늦었으면 아래 «종료 뒤 ${splitOp ?? '재단'} 결과 적기» 에서 붙입니다.`
      : '현장 화면에서 재단 공정을 적으면 형명별로 제조번호가 붙습니다.';

  const cutDate = splitOp
    ? d.records
        .filter((r) => r.operation_name === splitOp)
        .map((r) => r.work_date)
        .sort()[0] ?? null
    : null;
  const used = new Set(d.lots.map((l) => l.item_code));
  const usedIds = new Set(
    d.finished.filter((f) => used.has(f.code)).map((f) => f.id));
  const active = wo.status !== 'CANCELLED' && wo.status !== 'DONE';

  // 편철 전에 남은 것. 사실만 세고 판정하지 않는다 (§10).
  const unprinted = d.days.filter((r) => r.printed === 0).length;
  const remaining = [
    active && '배치 미종료',
    ...(wo.status !== 'CANCELLED' ? d.openSteps : []),
    unprinted > 0 && `기록서 미발행 ${unprinted}건`,
    d.lots.length === 0 && wo.status !== 'CANCELLED' && (splitOp ? `${splitOp} 전` : '제조번호 전'),
  ].filter(Boolean) as string[];
  const totalPages = d.days.reduce((a, r) => a + r.printed, 0);

  /*
   * 확인해 볼 항목을 누르면 그 일차 제조기록서를 읽기로 연다 (사용자 2026-11-20 «클릭하면 해당 화면으로
   * 넘어갈수있도록»). 항목의 ref 가 공정 코드면 그 공정을 적은 작업자의 것, 아니면 그 일차의 첫 작업자.
   * 일차가 없는 항목(수량 불일치)은 제품 로트 판으로.
   */
  const flagHref = (r: { kind: string; day_no: number | null; ref: string }) => {
    if (r.day_no === null) return r.kind === '수량 불일치' ? '#lots' : null;
    const worker = d.records.find((x) => x.day_no === r.day_no && x.operation_code === r.ref)?.worker_id
      ?? d.days.find((x) => x.day_no === r.day_no)?.worker_id;
    return worker
      ? `/print/day-record/${wo.id}/${r.day_no}/${worker}?view=1&hl=${encodeURIComponent(`${r.kind}|${r.ref}`)}`
      : null;
  };

  return (
    <div className="space-y-5">
      {/*
        * 머리를 목록 화면(PageShell)과 같은 단계로 맞춘다 (디자인 점검 2026-11-06).
        * 전에는 제목이 20px 이라 목록(28px)에서 들어오면 화면이 한 칸 작아졌다.
        */}
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <Link href="/production"
                className="inline-flex h-8 items-center gap-1 text-sm font-semibold text-muted hover:text-ink lg:hidden">
            {/* 넓은 화면은 머리 띠의 «뒤로» · 경로가 대신한다 (디자인 감사 21) */}
            <span aria-hidden>‹</span> 생산으로
          </Link>
          <h1 className="mt-1 flex flex-wrap items-center gap-3 text-2xl font-semibold leading-[1.2] tracking-[-0.02em] text-ink">
            <span className="font-mono">{wo.batch_no}</span>
            <Tag tone={wo.status === 'CANCELLED' ? 'faint' : 'brand'}>
              {WO_STATUS_LABEL[wo.status] ?? wo.status}
            </Tag>
            {wo.purpose === 'RND' && <Tag tone="warn">연구용 샘플</Tag>}
          </h1>
          <p className="mt-2 text-sm text-muted">
            {wo.item_name} · {wo.item_code} · {wo.dmr_revision}
          </p>
        </div>
        {/*
          * 인쇄물은 각자 시점이 있다. 한 줄에 나란히 두면 아무 때나 뽑아도 되는
          * 것처럼 읽힌다. 여기에는 착수 전 문서만 두고, 라벨요청서는 재단 칸에,
          * 편철 표지는 배치를 닫는 칸에 둔다.
          *
          * 두 단추의 무게를 가른다 (디자인 점검 2026-11-06). 인쇄는 다시 뽑을 수
          * 있는 일이라 조용한 단추, 배치 종료는 되돌릴 수 없는 일이라 테두리 단추다.
          */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {d.plan && (
            <Link href={`/production/plan?id=${d.plan.id}`} className="btn-quiet">
              배치 일정
            </Link>
          )}
          {!readOnly && (
            <Link href={`/print/work-order/${wo.id}`} className="btn-quiet">
              작업 지시서 인쇄
            </Link>
          )}
          {/* 지시서 · 빈 제조기록서 · 일정표를 한 번에 (사용자 2026-12-15 · /print/work-order/[id]/start) */}
          {!readOnly && (
            <Link href={`/print/work-order/${wo.id}/start`} className="btn-quiet">
              착수 묶음 인쇄 (지시서 · 빈 기록서 · 일정표)
            </Link>
          )}
          {/*
            * 작업 지시서 첫 장은 회사 양식 F705-01 작업요청 및 지시서다 (사용자 2026-11-11).
            * 요청자가 종이에 적은 1 · 2 · 3 을 여기서 옮겨 적으면 그 장이 채워진다.
            */}
          {!readOnly && (
            <WorkRequestForm woId={wo.id} woNo={wo.wo_no} value={d.request ?? null}
                             productName={wo.product_name ?? wo.item_name} />
          )}
          {!readOnly && !d.request && d.openRequests.length > 0 && (
            <LinkRequestForm woId={wo.id} options={d.openRequests} />
          )}
          {active && !readOnly && (
            <FinishForm id={wo.id} batchNo={wo.batch_no}
                        remaining={remaining.filter((x) => x !== '배치 미종료')}
                        pages={totalPages} lots={d.lots.length} packs={wo.packs_on_finish} />
          )}
        </div>
      </div>

      {/* 긴 화면이라 판으로 바로 가는 줄을 붙잡아 둔다 (사용자 2026-12-23 · 전체 UX 점검 11) */}
      <nav className="dhr-jump" aria-label="이 화면의 판">
        {([
          ['#order', '지시 내용'],
          ['#lots', `제품 로트 ${d.lots.length}`],
          ['#days', '일차별 기록지'],
          ['#records', '공정 기록'],
          ...(d.prints.length > 0 ? [['#prints', '인쇄 이력']] : []),
          ['#finish', '배치 종료와 편철'],
        ] as [string, string][]).map(([href, label]) => <a key={href} href={href}>{label}</a>)}
      </nav>

      {/* 연구용 샘플 배치 (0197) - 끝 공정까지 기록하고, 제품은 출고 · 재고 · 경영 현황에 들어가지 않는다 */}
      {wo.purpose === 'RND' && (
        <div className="card flex flex-wrap items-center justify-between gap-3 border-warn/40 bg-warn-bg p-4">
          <div className="min-w-0 text-sm leading-relaxed text-ink">
            <p>
              연구용 샘플 배치입니다. 끝 공정은 <b>{chem(wo.end_op_name ?? '')}</b>이고, 이 배치의 제품은 출고 · 재고 · 경영
              현황에 들어가지 않습니다.
            </p>
            {/* 끝 공정 기록이 있어도 재단 뒤 끝 공정은 로트마다 - «남은 일» 과 같은 목록으로 본다 (감사 3-3) */}
            {/* 재단 결과(제조번호)가 비었으면 종료를 권하지 않는다 - 종료하면 현장 목록에서 빠진다 (2026-12-09 B261201-01) */}
            {active && wo.end_done && d.openSteps.length === 0 && (
              wo.cut_in_scope && d.lots.length === 0 ? (
                <p className="mt-1 font-semibold text-warn">
                  끝 공정까지 마쳤습니다. {splitOp ?? '재단'} 결과(제조번호)를 적은 뒤 배치를 종료하십시오.
                </p>
              ) : (
                <p className="mt-1 font-semibold text-warn">끝 공정까지 마쳤습니다. 배치를 종료하십시오.</p>
              )
            )}
            {/* 연구용 샘플은 요청(F705)에 이어 낸다 (사용자 2026-12-03) - 요청 없이 남은 배치는 여기서 알린다 */}
            {wo.purpose === 'RND' && !d.request && (
              <p className="mt-1 font-semibold text-warn">
                이어진 요청(F705)이 없습니다. 위 «요청 잇기» 나 «작업요청 옮겨 적기» 로 이으면 작업 지시서 첫 장에 나갑니다.
              </p>
            )}
          </div>
          {active && !readOnly && (
            <EndOperationForm id={wo.id} ops={wo.dm_ops ?? []} current={wo.end_operation_id} />
          )}
        </div>
      )}

      {wo.status === 'CANCELLED' && (
        <div className="card border-danger/30 bg-danger-bg p-4">
          <p className="text-sm font-semibold text-ink">이 작업 지시는 취소되었습니다.</p>
          <p className="mt-1 text-sm text-muted">사유: {wo.cancelled_reason}</p>
          <p className="mt-1 text-xs text-muted">
            지시서번호와 배치번호는 소멸했으며 재사용하지 않습니다.
          </p>
        </div>
      )}

      {/* ---------------------------------------------------------------
          검토 지원 (§8.5)

          명백히 어긋나거나 빠진 항목을 눈에 띄게 표시한다. 사실만 적고 판정
          문구를 쓰지 않는다. 이상이 없으면 이 칸 자체가 나오지 않는다.

          "이상 없음"을 절대 표시하지 않는다. 그 문구가 뜨는 순간 검토자가 그것을
          믿고 넘어가는데, 시스템이 잡을 수 있는 항목보다 잡을 수 없는 항목이
          훨씬 많다. 잘못된 안심을 만드는 것이 돕지 않는 것보다 위험하다.

          표시가 있어도 인쇄와 진행을 막지 않는다. 차단은 S01~S05 뿐이다.

          맨 위에 둔다. 검토자가 이 화면을 여는 이유가 이것이다. 지시 내용과
          예정 형명 아래에 두었더니 확인해야 할 것을 보려면 먼저 스크롤을
          내려야 했다.
      --------------------------------------------------------------- */}
      {d.review.length > 0 && (
        <section className="card border-warn/40">
          <header className="section-head bg-warn-bg">
            <div>
              <h3 className="text-lg font-semibold text-ink">
                확인해 볼 항목 <span className="tnum">{d.review.length}</span>
              </h3>
              <InfoLine className="mt-0.5">
                산술로 어긋나는 것만 표시했습니다. 적합 여부는 전체를 보는 검토자가 판단합니다.
              </InfoLine>
            </div>
          </header>

          <ul className="divide-y divide-line-soft">
            {d.review.map((r, i) => {
              const href = flagHref(r);
              const body = (
                <>
                  <Tag tone="warn">{r.kind}</Tag>
                  <span className="min-w-0 flex-1 text-sm leading-relaxed text-ink">
                    {chem(r.detail)}
                  </span>
                  {r.day_no !== null && (
                    <span className="shrink-0 tnum text-xs text-muted">{r.day_no}일차</span>
                  )}
                  {href && <span className="shrink-0 text-xs font-semibold text-brand">보기 ›</span>}
                </>
              );
              return (
                <li key={i}>
                  {href ? (
                    <Link href={href} className="flex items-start gap-3 px-4 py-3 hover:bg-surface-sub">{body}</Link>
                  ) : (
                    <div className="flex items-start gap-3 px-4 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>

          <InfoLine>
            여기에 없는 항목이 곧 문제가 없다는 뜻은 아닙니다. 시스템은 계산으로
            판정되는 것만 표시합니다.
          </InfoLine>
        </section>
      )}

      <div id="order" className="dhr-jump-to" />
      <Panel title="지시 내용">
        <div className="grid gap-x-6 gap-y-3 px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="지시서번호">
            <span className="font-mono">{wo.wo_no}</span>
            {active && !readOnly && <> <WoNoForm id={wo.id} current={wo.wo_no} /></>}
          </Field>
          <Field label="배치번호">
            <span className="font-mono font-semibold">{wo.batch_no}</span>
            {active && !readOnly && <> <BatchNoForm id={wo.id} current={wo.batch_no} /></>}
          </Field>
          <Field label="제품표준서 개정"><span className="font-mono">{wo.dmr_revision}</span></Field>
          <Field label="장입 수량">
            <span className="tnum font-semibold">{wo.sheet_count}{wo.load_unit ?? ''}</span>
          </Field>

          <Field label="원재료 로트">
            <span className="font-mono font-semibold">{wo.raw_lot_no}</span>
            {wo.thickness_band && (
              <span className="ml-2 text-xs text-muted">두께 {wo.thickness_band}</span>
            )}
          </Field>
          <Field label="공급자">{wo.supplier_name}</Field>
          <Field label="성적서">
            <span className="font-mono text-xs">{wo.coa_no}</span>
            <span className="ml-2 tnum text-xs text-muted">{fmtDate(wo.coa_date)}</span>
          </Field>
          <Field label="발행">
            <span className="tnum">{fmtDateTime(wo.issued_at)}</span>
            {/* 늦게 옮겨 적은 지시서를 종이 날짜에 맞춘다 (0141). 시스템관리자만 */}
            {!readOnly && hasRole(user, 'SYS_ADMIN') && (
              <> <IssuedAtForm id={wo.id} current={fmtDateTime(wo.issued_at).replace(' ', 'T')} /></>
            )}
            <div className="text-xs text-muted">생산 {wo.prod_name} · 품질 {wo.qa_name}</div>
          </Field>
        </div>
        <div className="border-t border-line-soft px-4 py-3">
          {/* 걸기 · 떼기는 처리 함수가 받는 사람(생산관리자 · 시스템관리자)에게만 (수주 검토 M11) */}
          {/* 연구용 샘플 배치는 주문 줄에 걸지 않는다 (0197 - DB 도 거부한다) */}
          {wo.purpose === 'RND'
            ? <p className="text-sm text-muted">연구용 샘플 배치는 주문 줄에 걸지 않습니다.</p>
            : <OrderLinks woId={wo.id} linked={d.orderLinks} options={d.orderLinkOpts}
                          readOnly={readOnly || !hasRole(user, 'SYS_ADMIN', 'PROD_MGR')} />}
        </div>
      </Panel>

      {/*
        * 예정과 실제. 형명이 아니라 개수로 견준다.
        *
        * 형명은 재단에서 정해지므로 (§3 ①) 발행 시점 계획에 형명이 없다.
        * 개수는 포장재 소요량 셈에 필요해 받아 두었고, 여기서 실제와 나란히
        * 놓는다. 차이는 사실만 적는다 - 많고 적음을 판정하지 않는다 (§10).
        */}
      {wo.planned_units !== null && (
        <Panel title="예정과 실제"
               info={`발행 시점의 계획입니다. 형명과 실제 수량은 ${splitOp ?? '제조번호 부여'}에서 정해집니다.`}>
          <div className="grid gap-x-6 gap-y-3 px-4 py-3 sm:grid-cols-3">
            <Field label="예정 생산 수량">
              <span className="tnum">{num(wo.planned_units)}개</span>
            </Field>
            <Field label={`${splitOp ?? '제조번호'} 실적`}>
              <span className="tnum font-semibold">
                {d.lots.reduce((a, l) => a + l.qty_produced, 0)}개
              </span>
            </Field>
            <Field label="차이">
              {d.lots.length === 0 ? (
                <span className="text-faint">{splitOp ? `${splitOp} 전` : '아직 없음'}</span>
              ) : (() => {
                const diff = d.lots.reduce((a, l) => a + l.qty_produced, 0) - wo.planned_units!;
                return (
                  <span className={`tnum ${diff === 0 ? 'text-faint' : 'text-ink'}`}>
                    {diff > 0 ? `+${diff}` : diff}
                  </span>
                );
              })()}
            </Field>
          </div>
        </Panel>
      )}

      {/* 확인해 볼 항목의 «수량 불일치» 가 여기로 온다 */}
      <div id="lots" className="dhr-jump-to" />
      <Panel
        title={`제품 로트${splitOp ? ` (${splitOp} 분할)` : ''}`}
        note="형명별 · 제조번호"
        action={d.lots.length > 0 ? (
          // 라벨요청서는 재단 뒤에 뽑는다 (§7). 재단 결과가 그대로 요청 내용이다.
          // 연구용 샘플에는 상용 UDI 라벨을 붙이지 않는다 (0197)
          readOnly || wo.purpose === 'RND' ? null : (
            <Link href={`/print/label-request/${wo.id}`} className="btn-ghost">
              라벨요청서
            </Link>
          )
        ) : null}
      >
        {d.lots.length === 0 ? (
          <Empty hint={cutHint}>
            아직 제조번호가 붙지 않았습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="2">
              <thead>
                <tr>
                  <th className="th">제조번호</th>
                  <th className="th">형명</th>
                  <th className="th text-right">생산</th>
                  <th className="th text-right">샘플</th>
                  {/* 연구용 로트는 출고가 막혀 있다 (0197) - 나갈 수 없는 수량에 «출하 가능» 을 붙이지 않는다 */}
                  <th className="th text-right">{wo.purpose === 'RND' ? '남음' : '출하 가능'}</th>
                  <th className="th text-right">출고</th>
                  <th className="th text-right">인계</th>
                  <th className="th text-right">불량</th>
                  <th className="th">제조일</th>
                  <th className="th">유효기한</th>
                  <th className="th">상태</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody>
                {d.lots.map((l) => (
                  <tr key={l.id}>
                    <td className="td font-mono font-semibold">{l.lot_no}</td>
                    <td className="td">
                      <div className="text-sm">{l.item_name}</div>
                      <div className="font-mono text-xs text-faint">{l.item_code}</div>
                    </td>
                    <td className="td tnum text-right">{num(l.qty_produced)}</td>
                    <td className="td tnum text-right text-muted">{l.qty_sample || ''}</td>
                    <td className="td tnum text-right font-semibold">{num(l.qty_available)}</td>
                    <td className="td tnum text-right text-muted">{l.shipped || ''}</td>
                    <td className="td tnum text-right text-muted">{l.handed || ''}</td>
                    <td className="td tnum text-right text-muted">{l.scrap || ''}</td>
                    <td className="td tnum ">{fmtDate(l.manufactured_on)}</td>
                    <td className="td tnum ">
                      {fmtDate(l.expiry_date)}
                      {l.shelf_months && (
                        <span className="ml-1 text-faint">{l.shelf_months}개월</span>
                      )}
                    </td>
                    <td className="td">
                      <Tag tone={l.status === 'SHIPPED' ? 'quiet' : 'ok'}>
                        {PL_STATUS_LABEL[l.status] ?? l.status}
                      </Tag>
                      {l.location && <div className="text-xs text-faint">{l.location}</div>}
                    </td>
                    <td className="td text-right">
                      {/* 부적합은 기록이지 판정이 아니다. 서면 결과를 적는다 */}
                      {!readOnly && <>
                        <NonconformityForm lot={l} woId={wo.id}
                                           today={d.today ?? ''} ops={d.ops}
                                           records={(d.ncs ?? []).filter((r) => r.product_lot_id === l.id)} />
                        <LotStatusForm lot={l} woId={wo.id} />
                        {active && !l.used && <LotDeleteForm lot={l} woId={wo.id} />}
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {/*
          * 제조일 기본값은 **재단 공정을 적은 날**이다 (사용자 지시 2026-09-11).
          *
          * 제조일과 유효기한은 붙고 나면 고칠 수 없고 (0052 · §2.1) 제조번호도
          * 이 날짜로 채번된다 (§4.10). 기본값이 오늘이면, 어제 재단한 것을
          * 오늘 적는 순간 틀린 날짜가 그대로 굳는다.
          *
          * 재단 기록이 아직 없으면 알 길이 없으므로 오늘로 둔다. 그때는
          * 폼이 그 사실을 적는다.
          */}
        {active && !readOnly && (
          <CutForm woId={wo.id} options={d.finished} today={d.today ?? ''} used={usedIds}
                   band={wo.thickness_band} cutDate={cutDate} researchId={wo.rs_item}
                   fix={fixAt(user, '/settings/items', '?type=FIN')} />
        )}
        {/* 종료 뒤 재단 결과 (2026-12-09). 아직 하나도 없으면 펼쳐 두고, 붙은 뒤에는 접어 둔다 */}
        {lateCut && (
          <details className="border-t border-line" open={d.lots.length === 0}>
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink">
              종료 뒤 {splitOp ?? '재단'} 결과 적기
            </summary>
            <p className="mx-4 mb-3 rounded-md bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
              종료한 배치입니다. 여기서 붙인 제조번호는 <b>지울 수 없으니</b> 형명 · 수량 · 제조일을 확인하고 붙이십시오.
              이미 출력한 편철 표지에는 없으므로 다 붙인 뒤 표지를 다시 출력하십시오.
            </p>
            <CutForm woId={wo.id} options={d.finished} today={d.today ?? ''} used={usedIds}
                     band={wo.thickness_band} cutDate={cutDate} researchId={wo.rs_item}
                     fix={fixAt(user, '/settings/items', '?type=FIN')} />
          </details>
        )}
      </Panel>

      {/*
        * 묶음 발행 (사용자 요청 2026-09-01).
        *
        * 일차가 여럿인 배치를 한 장씩 뽑으면 여는 횟수만큼 손이 간다. 편철할
        * 때는 어차피 전부 필요하다.
        *
        * **이미 마감된 묶음만 낸다.** 제조기록서는 발행이 곧 마감이라
        * (S04), 묶음 발행이 작성 중인 일차까지 끌고 가면 단추 한 번에 여러
        * 날이 한꺼번에 잠긴다. 잠금을 푸는 방법은 없다.
        *
        * 그래서 마감된 것이 하나도 없으면 단추를 내지 않는다. 눌러도 아무것도
        * 안 나오는 단추는 내걸지 않는다.
        */}
      <div id="days" className="dhr-jump-to" />
      <Panel
        title="일차별 기록지"
        note={d.days.some((r) => r.locked)
          ? '인쇄하면 그 묶음이 잠깁니다 · 재발행하면 앞 종이는 회수해 아래 인쇄 이력에 적습니다'
          : '인쇄하면 그 묶음이 잠깁니다'}
        action={!readOnly && d.days.some((r) => r.locked) ? (
          <Link href={`/print/day-record/${wo.id}/all`} className="btn-ghost">
            묶음 발행 ({d.days.filter((r) => r.locked).length}건)
          </Link>
        ) : undefined}
      >
        {d.days.length === 0 ? (
          <Empty hint="현장 화면에서 작업자가 공정을 시작하면 일차가 생깁니다">
            아직 공정 기록이 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="0">
              <thead>
                <tr>
                  <th className="th">일차</th>
                  <th className="th">작업일</th>
                  <th className="th">작업자</th>
                  <th className="th text-right">기록</th>
                  <th className="th">잠금</th>
                  <th className="th text-right">인쇄 회차 · 장</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody>
                {d.days.map((r) => (
                  <tr key={`${r.day_no}-${r.worker_id}`}>
                    <td className="td tnum font-semibold">{r.day_no}일차</td>
                    <td className="td tnum ">{fmtDate(r.work_date)}</td>
                    <td className="td">{r.worker_name}</td>
                    <td className="td tnum text-right text-muted">{r.records}</td>
                    <td className="td">
                      <Tag tone={r.locked ? 'ok' : 'quiet'}>{r.locked ? '잠김' : '작성 중'}</Tag>
                    </td>
                    <td className="td tnum text-right text-muted">
                      {r.print_seq > 0 ? `${r.print_seq}회 · ${r.printed}장` : ''}
                    </td>
                    <td className="td text-right">
                      <span className="inline-flex items-center gap-2">
                        {/* 읽기로 연다 - 인쇄하지 않고 잠그지 않는다 (사용자 2026-11-20 «관리자는 제조기록서 읽기로라도») */}
                        <Link href={`/print/day-record/${wo.id}/${r.day_no}/${r.worker_id}?view=1`} className="btn-quiet">
                          보기
                        </Link>
                        {!readOnly && (
                          <DayPrintLink
                            href={`/print/day-record/${wo.id}/${r.day_no}/${r.worker_id}`}
                            locked={r.locked}
                          />
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div id="records" className="dhr-jump-to" />
      <Panel
        title="공정 기록"
        action={
          /*
            * 재단 전 부적합은 여기서 적는다. 단위가 장이라 제품 로트 표가 아니라
            * 배치 쪽에 붙는다 (0047).
            */
          readOnly ? null
            : <WipNonconformityForm woId={wo.id} today={d.today ?? ''} ops={d.ops}
                                    sheets={wo.sheet_count} />
        }
      >
        {d.records.length === 0 ? (
          <Empty hint="현장 화면에서 적은 공정이 일차별로 여기 모입니다">
            기록이 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="0">
              <thead>
                <tr>
                  <th className="th">일차</th>
                  <th className="th">공정</th>
                  <th className="th">제품 로트</th>
                  <th className="th">작업자</th>
                  <th className="th">시작</th>
                  <th className="th">종료</th>
                  <th className="th text-right">투입 자재</th>
                  <th className="th">비고</th>
                  <th className="th" aria-label="동작" />
                </tr>
              </thead>
              <tbody>
                {d.records.map((r) => (
                  <tr key={r.id}>
                    <td className="td tnum ">
                      {r.day_no}
                      {r.attempt > 1 && <span className="ml-1 text-warn">{r.attempt}회차</span>}
                    </td>
                    <td className="td">
                      <div className="text-sm">{chem(r.operation_name)}</div>
                      <div className="font-mono text-xs text-faint">{r.operation_code}</div>
                    </td>
                    <td className="td font-mono ">{r.product_lot_no ?? ''}</td>
                    <td className="td ">
                      {r.worker_name}
                      {r.rotation_name && (
                        <div className="text-faint">순환 {r.rotation_name}</div>
                      )}
                    </td>
                    <td className="td tnum ">{fmtDateTime(r.started_at)}</td>
                    <td className="td tnum ">
                      {fmtDateTime(r.ended_at)}
                      {/*
                        * 종료가 비어 있으면 이 묶음은 잠기지 않는다 (0085).
                        * 현장 화면은 본인 것만 보여 주므로, 자리에 없는 사람의
                        * 공정을 푸는 자리가 여기 하나다.
                        */}
                      {!r.ended_at && !readOnly && (
                        <EndForWorkerForm
                          recordId={r.id} woId={wo.id} takesRework={r.takes_rework}
                          label={`${r.day_no}일차 · ${chem(r.operation_name)} · ${r.worker_name}`} />
                      )}
                    </td>
                    <td className="td tnum text-right text-muted">{r.issues || ''}</td>
                    <td className="td text-muted">
                      {r.equipment_id && <div>설비 {r.equipment_id}</div>}
                      {r.rework_qty ? <div>재포장 {r.rework_qty}</div> : null}
                      {r.no_material_reason && (
                        <div className="text-warn">{r.no_material_reason}</div>
                      )}
                      {/*
                        * 고친 내역은 «수정 사항 N건» 하나로 접는다 (사용자 2026-11-20 «이렇게까지
                        * 대놓고 표기» 하지 말고 올리면 뜨게). 정정 · 서명 고침을 함께 센다.
                        */}
                      {r.corrections.length + r.signs.length > 0 && (
                        <div className="mt-1">
                          <ChangeNote lines={[
                            ...r.corrections.map((c) => ({
                              tag: c.before_close ? '고침' : '강제 정정',
                              what: c.field && c.field !== 'no_material_reason'
                                ? FIELD_LABEL[c.field] ?? c.field : '해당 없음 사유',
                              from: c.old_value ?? '', to: c.new_value ?? '',
                              by: c.by_name, at: c.at, why: c.why,
                            })),
                            ...r.signs.map((g) => ({
                              tag: '서명 고침', what: g.sign === 'worker' ? '작업(검사)자' : '일자',
                              to: g.value, by: g.by_name, at: g.at, why: g.why,
                            })),
                          ]} />
                        </div>
                      )}
                    </td>
                    {/*
                      * 고치는 동작은 맨 오른쪽 칸에 (사용자 2026-11-27 «기록서 고치기 오른쪽으로 빼줘»). 비고 칸에는
                      * 기록의 사실(설비 · 재포장 · 수정 사항)만 남긴다.
                      */}
                    <td className="td whitespace-nowrap text-right [&_*]:!whitespace-nowrap">
                      <div className="flex flex-col items-end gap-1">
                      {/*
                        * 마감 전 기록의 일차 · 작업일 · 시각 (0139 · 사용자 2026-11-20). 누구의
                        * 기록이든 생산관리자 · 시스템관리자가 고친다. 잠긴 기록은 아래 강제 정정이다.
                        */}
                      {/* 관리자 기록서 정정 (0155) - 잠긴 일차여도 칸마다 사유와 함께 */}
                      {!readOnly && hasRole(user, 'SYS_ADMIN', 'PROD_MGR') && (
                        <div>
                          <Link href={`/production/${wo.id}/record/${r.id}`} className="qd-text-action">
                            기록서 고치기
                          </Link>
                        </div>
                      )}
                      {!r.locked && !readOnly && hasRole(user, 'SYS_ADMIN', 'PROD_MGR') && (
                        <div>
                          <FixRecordForm recordId={r.id} woId={wo.id} dayNo={r.day_no}
                                         workDate={r.work_date_text}
                                         started={r.started_local ?? ''} ended={r.ended_local ?? ''} />
                        </div>
                      )}
                      {r.locked && r.no_material_reason && hasRole(user, 'SYS_ADMIN') && (
                        <ForceReasonForm recordId={r.id} woId={wo.id} current={r.no_material_reason} />
                      )}
                      {r.locked && hasRole(user, 'SYS_ADMIN') && (
                        <div>
                          <ForceTimesForm recordId={r.id} woId={wo.id}
                                          workDate={r.work_date_text}
                                          started={r.started_local ?? ''} ended={r.ended_local ?? ''} />
                        </div>
                      )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Truncated shown={d.prints.length} cap={40} hint="앞의 회차는 추적 › 종이 확인에서 종이의 식별자로 찾습니다" />

      {d.prints.length > 0 && <div id="prints" className="dhr-jump-to" />}
      {d.prints.length > 0 && (
        <Panel
          title="인쇄 이력"
          note="재출력한 회차가 있으면 앞 종이를 회수하고 그 사실을 남깁니다"
        >
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="0">
              <thead>
                <tr>
                  <th className="th">양식</th>
                  <th className="th">대상</th>
                  <th className="th">자료 식별자</th>
                  <th className="th text-right">회차</th>
                  <th className="th text-right">매수</th>
                  <th className="th">일시 · 인쇄자</th>
                  <th className="th">상태</th>
                  <th className="th sticky right-0" />
                </tr>
              </thead>
              <tbody>
                {d.prints.map((p) => (
                  <tr key={p.id}>
                    <td className="td whitespace-nowrap ">
                      {KIND_LABEL[p.kind] ?? p.kind}
                    </td>
                    <td className="td whitespace-nowrap text-muted">
                      {p.day_no !== null
                        ? <>{p.day_no}일차 {p.worker_name ?? ''}</>
                        : '배치'}
                    </td>
                    <td className="td font-mono ">{p.short_hash}</td>
                    <td className="td tnum text-right ">{p.seq}</td>
                    <td className="td tnum text-right text-muted">{p.pages}</td>
                    <td className="td whitespace-nowrap text-muted">
                      <div className="tnum">{fmtDateTime(p.printed_at)}</div>
                      <div className="text-faint">{p.printed_by_name}</div>
                    </td>
                    <td className="td">
                      {/* 사실만 적는다. 무효라고 말하지 않는다 (§10) */}
                      {p.retrieved_at ? (
                        <Tag tone="ok">회수됨</Tag>
                      ) : p.newer_count > 0 ? (
                        <Tag tone="danger">뒤에 {p.newer_count}회 재출력</Tag>
                      ) : (
                        <Tag tone="quiet">최신</Tag>
                      )}
                    </td>
                    <td className="td sticky right-0 bg-[var(--qd-table-fill,var(--color-surface))] text-right">
                      {/*
                        * 이미 나간 회차를 다시 보는 자리 (2026-09-08).
                        *
                        * 열람은 대장에 아무것도 남기지 않는다. 그래서 열람자와
                        * 품질책임자에게도 열어 둔다 - 종이에 이름이 오르는
                        * 사람이 그 종이를 시스템에서 못 보는 상태였다.
                        */}
                      <span className="inline-flex gap-1.5">
                        {viewHref(p)
                          ? <Link href={viewHref(p)!} className="qd-text-action">
                              보기
                            </Link>
                          : <span className="text-xs text-faint" title="담긴 로트와 수량이 주소에만 있어 되살릴 수 없습니다">
                              보기 없음
                            </span>}
                        {!p.retrieved_at && p.newer_count > 0 && (
                          !readOnly && <RetrieveForm id={p.id} woId={wo.id} label={p.short_hash} />
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* ---------------------------------------------------------------
          배치를 닫는 칸

          편철 표지는 배치가 끝난 뒤에 뽑는다 (§7 "로트 종료"). 표지에 적히는
          매수와 목록이 기록이 쌓일수록 바뀌기 때문이다. 그래서 다른 인쇄물과
          같은 줄에 두지 않고 여기, 배치를 닫는 자리에 둔다.

          아직 안 끝났어도 막지는 않는다 (§2 차단은 다섯 개뿐이다). 대신 무엇이
          남았는지 적어 두고, 그렇게 뽑은 종이에도 같은 문장이 인쇄된다.
      --------------------------------------------------------------- */}
      <div id="finish" className="dhr-jump-to" />
      <Panel title="배치 종료와 편철" info="편철 표지는 배치가 끝난 뒤에 출력합니다">
        <div className="flex flex-wrap items-start justify-between gap-4 p-4">
          <div className="min-w-0 space-y-1.5">
            {remaining.length > 0 ? (
              <>
                <p className="text-sm text-ink">
                  아직 남은 것이 있습니다: <b>{remaining.join(' · ')}</b>
                </p>
                <p className="text-xs leading-relaxed text-muted">
                  지금 출력해도 되지만 매수와 목록이 확정값이 아닙니다.
                  그 종이에도 미완료 표시가 함께 인쇄됩니다.
                </p>
              </>
            ) : (
              <p className="text-sm leading-relaxed text-muted">
                기록서 <b className="tnum text-ink">{totalPages}</b>장 ·
                제품 로트 <b className="tnum text-ink">{d.lots.length}</b>건.
                표지를 출력하여 기록지 묶음 상단에 편철하고 매수를 대조하십시오.
              </p>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {!readOnly && (
              <Link href={`/print/cover/${wo.id}`}
                    className={remaining.length === 0 ? 'btn-primary' : 'btn-ghost'}>
                편철 표지
              </Link>
            )}
            {active && !readOnly && (
              <CancelForm id={wo.id} loaded={wo.loaded} lotNo={wo.raw_lot_no}
                          unit={wo.load_unit ?? '장'} started={wo.has_records} />
            )}
          </div>
        </div>
      </Panel>
    </div>
  );
}
