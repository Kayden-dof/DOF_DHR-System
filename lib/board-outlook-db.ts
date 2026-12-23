/* ---------------------------------------------------------------------------
   경영 현황 «앞으로 괜찮은가» 읽기 (서버만 · 셈은 lib/board-outlook)

   네 판은 서로 기대지 않는다. 한 판의 자료가 어긋나도(시간표가 비었다든지) 나머지 판과 경영 현황 전체는
   그린다 - 생산 개요가 생산 차례를 savepoint 안에서 세는 것과 같은 까닭이다. 못 센 판은 null 이고 화면이
   그렇다고 말한다.
--------------------------------------------------------------------------- */
import type { Db } from './db';
import { loadCalendar } from './timeline-db';
import { loadProductionQueue, orderMaterialCheck } from './order-plan-db';
import type { QueueResult } from './production-queue';
import {
  batchesLeft, batchYields, pipeline, riskLines,
  type BatchesLeft, type PipeRow, type RiskLine, type YieldRow,
} from './board-outlook';

async function guarded<T>(db: Db, name: string, fn: () => Promise<T>): Promise<T | null> {
  await db.rows(`savepoint board_${name}`);
  try {
    const v = await fn();
    await db.rows(`release savepoint board_${name}`);
    return v;
  } catch (e) {
    console.error(`경영 현황 - ${name} 을(를) 셀 수 없습니다`, e);
    await db.rows(`rollback to savepoint board_${name}`);
    return null;
  }
}

/** 출고 전 단계의 제품 로트 - 남은 수량(qty_available)만. 연구용은 경영 현황에 넣지 않는다 (0197) */
export const PIPE_SQL = `
  select pl.status::text as status, count(*)::int as lots, sum(pl.qty_available)::int as qty,
         min(pl.manufactured_on)::text as oldest
    from product_lot pl
   where pl.status in ('CUT', 'PACKED', 'STERILIZING', 'TESTED', 'RELEASE_APPROVED')
     and pl.qty_available > 0
     and not pl_is_research(pl.id)
   group by 1`;

/*
 * 표준 배치 - 제품마다 가장 최근 정식 지시의 판 · 장입 장수 · 가장 많이 만든 형명. 계획을 새로 세우지 않고
 * 실제로 돌린 배치를 잣대로 삼는다 (판이 개정되면 다음 지시부터 따라온다).
 */
export const STD_BATCH_SQL = `
  select distinct on (dm.product_code)
         wo.device_master_id::text as dm, coalesce(dm.product_code, '') as product_code, dm.product_name,
         wo.sheet_count as sheets, wo.batch_no,
         coalesce(
           (select pl.item_id::text from product_lot pl
              join work_order w2 on w2.id = pl.work_order_id
              join device_master d2 on d2.id = w2.device_master_id
             where d2.product_code is not distinct from dm.product_code and not wo_is_research(w2.id)
             group by pl.item_id order by sum(pl.qty_produced) desc, pl.item_id limit 1),
           (select m.id::text from dm_models(wo.device_master_id) m order by m.code limit 1)) as item
    from work_order wo
    join device_master dm on dm.id = wo.device_master_id
   where wo.status <> 'CANCELLED' and not wo_is_research(wo.id) and wo.sheet_count > 0
   order by dm.product_code, wo.issued_at desc`;

/** 최근 정식 배치 - 제품 로트가 붙은(재단한) 것만, 제조일 늦은 순 */
export const YIELD_SQL = `
  select wo.id::text as wo_id, wo.batch_no, i.code as item_code, wo.status::text as status,
         min(pl.manufactured_on)::text as made_on, wo.sheet_count as sheets,
         sum(pl.qty_produced)::int as produced, sum(pl.qty_sample)::int as sampled,
         coalesce((select sum(n.qty) from product_nonconformity n
                     join product_lot p2 on p2.id = n.product_lot_id
                    where p2.work_order_id = wo.id and n.outcome = 'SCRAP' and n.cancelled_at is null), 0)::int as scrap,
         (bc.raw_cost + bc.pre_cut_cost + bc.post_cut_cost)::text as material,
         (bc.pre_cut_labour + bc.pre_cut_equip + bc.post_cut_labour + bc.post_cut_equip)::text as conv
    from work_order wo
    join product_lot pl on pl.work_order_id = wo.id
    join device_master dm on dm.id = wo.device_master_id
    join item i on i.id = dm.item_id
    left join v_batch_cost bc on bc.work_order_id = wo.id
   where wo.status <> 'CANCELLED' and not wo_is_research(wo.id)
   group by wo.id, wo.batch_no, i.code, wo.status, wo.sheet_count,
            bc.raw_cost, bc.pre_cut_cost, bc.post_cut_cost,
            bc.pre_cut_labour, bc.pre_cut_equip, bc.post_cut_labour, bc.post_cut_equip
   order by min(pl.manufactured_on) desc, wo.batch_no desc
   limit $1`;

export interface StdMaterials {
  productCode: string; productName: string | null; sheets: number; batchNo: string;
  rows: BatchesLeft[];
}

export interface Outlook {
  risk: { lines: RiskLine[]; result: QueueResult } | null;
  pipe: ReturnType<typeof pipeline> | null;
  materials: StdMaterials[] | null;
  yields: ReturnType<typeof batchYields> | null;
}

export async function loadOutlook(db: Db, today: string, opts: { yieldLimit?: number } = {}): Promise<Outlook> {
  const risk = await guarded(db, 'risk', async () => {
    const q = await loadProductionQueue(db, await loadCalendar(db), today);
    return { lines: riskLines(q.lines, q.result), result: q.result };
  });
  const pipe = await guarded(db, 'pipe', async () => pipeline(await db.rows<PipeRow>(PIPE_SQL)));
  const materials = await guarded(db, 'materials', async () => {
    const std = await db.rows<{ dm: string; product_code: string; product_name: string | null;
                                sheets: number; batch_no: string; item: string | null }>(STD_BATCH_SQL);
    const out: StdMaterials[] = [];
    for (const s of std) {
      if (!s.item) continue;
      const rows = await orderMaterialCheck(db, [{ dm: s.dm, item: s.item, sheets: s.sheets, n: 1, on: today, kind: 'THIS' }]);
      out.push({ productCode: s.product_code, productName: s.product_name, sheets: s.sheets, batchNo: s.batch_no, rows: batchesLeft(rows) });
    }
    return out;
  });
  const yields = await guarded(db, 'yields', async () =>
    batchYields(await db.rows<YieldRow>(YIELD_SQL, [opts.yieldLimit ?? 8])));
  return { risk, pipe, materials, yields };
}
