/* ---------------------------------------------------------------------------
   생산 진행 읽기 (구역 개요 · 2026-11-30). 서버만 부른다.

   현황(/)과 생산 › 개요가 «진행 중인 배치» · «마감 대기» 를 같은 질의 · 같은 잣대로 읽는다 - 질의는 현황에
   있던 그대로이고, 몇 줄 받을지만 부르는 쪽이 정한다.
--------------------------------------------------------------------------- */
import type { Db } from './db';

/** 진행 중인 배치 (발행 · 공정 중 · 재단) - 공정 진행은 끝난 공정 / 전체 공정 */
export interface OpenBatch {
      id: string; batch_no: string; wo_no: string; status: string;
      item_name: string; item_code: string;
      sheet_count: number; issued_at: Date; day_count: number; lot_count: number;
      last_op: string | null;
      /* 이 배치가 어디쯤인가. 끝난 공정 / 전체 공정 */
      ops_done: number; ops_total: number;
      /** 용도 (0197) - 연구용 샘플이면 꼬리표 */
      purpose: string;
    }

export function openBatches(db: Db, limit: number): Promise<OpenBatch[]> {
  return db.rows<OpenBatch>(
      `select wo.id, wo.batch_no, wo.wo_no, wo.status::text as status, wo.purpose,
              i.name as item_name, i.code as item_code,
              wo.sheet_count, wo.issued_at,
              (select count(distinct pr.day_no)::int from process_record pr
                where pr.work_order_id = wo.id) as day_count,
              (select count(*)::int from product_lot pl
                where pl.work_order_id = wo.id) as lot_count,
              (select o.name from process_record pr
                 join dmr_operation o on o.id = pr.operation_id
                where pr.work_order_id = wo.id
                order by o.seq desc, pr.attempt desc limit 1) as last_op,
              /*
               * 끝난 공정을 센다. 재단 이후 공정은 제품 로트마다 기록이 갈리므로
               * **하나라도 안 끝났으면 안 끝난 것**으로 본다 - 현장 준비 카드가
               * 쓰는 잣대와 같다 (work-panel 의 doneOf). 두 곳이 다른 잣대를
               * 쓰면 같은 배치가 화면마다 다른 진행을 말한다.
               */
              /* 연구용 샘플은 끝 공정까지가 전체다 (0197) */
              (select count(*)::int from dmr_operation o
                where o.device_master_id = wo.device_master_id and wo_op_in_scope(wo.id, o.id)) as ops_total,
              (select count(*)::int from dmr_operation o
                where o.device_master_id = wo.device_master_id and wo_op_in_scope(wo.id, o.id)
                  and exists (select 1 from process_record pr
                               where pr.work_order_id = wo.id and pr.operation_id = o.id)
                  and not exists (select 1 from process_record pr
                                   where pr.work_order_id = wo.id and pr.operation_id = o.id
                                     and pr.ended_at is null)) as ops_done
         from work_order wo
         join device_master dm on dm.id = wo.device_master_id
         join item i on i.id = dm.item_id
        where wo.status in ('ISSUED','IN_PROCESS','CUT')
        order by wo.issued_at desc limit $1`, [limit]);
}

/** 마감하지 않은 일차 - 묶음 키는 (지시서, 일차, 작업자) */
export interface PendingDay {
      wo_id: string; batch_no: string; day_no: number;
      worker_name: string; records: number; open: number; work_date: string;
    }

export function pendingDays(db: Db, limit: number): Promise<PendingDay[]> {
  return db.rows<PendingDay>(
      `select pr.work_order_id as wo_id, wo.batch_no, pr.day_no,
              u.full_name as worker_name,
              count(*)::int as records,
              count(*) filter (where pr.ended_at is null)::int as open,
              max(pr.work_date)::text as work_date
         from process_record pr
         join work_order wo on wo.id = pr.work_order_id
         join app_user u on u.id = pr.worker_id
        /* 취소한 배치는 뺀다 - 현황 · 생산 목록과 같은 규칙 (연결 감사 3-11) */
        where wo.status <> 'CANCELLED'
          and not exists (select 1 from day_lock dl
                           where dl.work_order_id = pr.work_order_id
                             and dl.day_no = pr.day_no
                             and dl.worker_id = pr.worker_id)
        group by 1,2,3,4
        order by max(pr.work_date) desc, wo.batch_no, pr.day_no
        limit $1`, [limit]);
}
