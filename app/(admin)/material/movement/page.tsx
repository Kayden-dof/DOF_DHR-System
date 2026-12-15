import { requireUser, blocksScreen } from '@/lib/session';
import { fixAt } from '@/lib/unblock';
import Denied from '@/components/denied';
import { withActor } from '@/lib/db';
import { RECEIVE_ORDERS_SQL } from '@/lib/purchase-forms-db';
import { PageShell } from '@/components/shell';
import { SubNav } from '../../nav';
import { MATERIAL_NAV } from '../../sections';
import { fmtDate, fmtDateTime, num } from '@/lib/fmt';
import Link from 'next/link';
import { MOVEMENT_TYPE_LABEL } from '@/lib/forms';
import type { ItemOpt as ReceiveItemOpt, SupplierOpt, OrderOpt } from '../receive-form';
import { Panel, Empty, Tag } from '@/components/ui';
import {
  MovementForm, SolutionLotForm, type LotOpt, type WoOpt, type SolutionItemOpt,
} from './movement-forms';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '증감 · 원액' };

interface MoveRow {
  id: string; type: string; qty: string; reason_code: string; reason_detail: string | null;
  registered_at: Date; lot_no: string; item_code: string; item_name: string;
  usage_uom: string; batch_no: string | null; registered_by_name: string | null;
  /** 원액을 가리키는 줄(원액 제조 · 원액 정정)이면 그 원액 로트 */
  solution_lot_id: string | null;
}

export default async function MovementPage() {
  const user = await requireUser();
  /* 열람자에게 열어 둔 화면이 아니다. 주소를 직접 쳐도 들어가지 못한다 */
  if (blocksScreen(user, '/material/movement')) return <Denied what="이 화면" need="생산관리자 또는 시스템관리자" />;


  const d = await withActor(user.id, async (db) => ({
    lots: await db.rows<LotOpt>(
      `select ml.id, ml.lot_no, i.code as item_code, i.name as item_name,
              i.usage_uom, ml.qty_available, ml.status = 'EXPIRED' as expired,
              /* 이 로트가 투입되어 있는 진행 중 배치 - «반납» 을 고르면 기록 화면으로 안내한다 (0192) */
              (select array_agg(distinct wo.batch_no order by wo.batch_no)
                 from v_issue_net n
                 join process_record pr on pr.id = n.process_record_id
                 join work_order wo on wo.id = pr.work_order_id
                where n.material_lot_id = ml.id and n.net_qty > 0
                  and wo.status in ('ISSUED','IN_PROCESS','CUT')) as in_batches
         from material_lot ml join item i on i.id = ml.item_id
        where (ml.status in ('AVAILABLE','CONSUMED')
               /* 기한이 지나 남은 양 - «재고 폐기» 를 적을 자리 (12-10, 목록에 없어 폐기를 못 적었다) */
               or (ml.status = 'EXPIRED' and ml.qty_available > 0))
          and not ml.is_research   -- 연구용 시약 로트는 자재 › 재고 «연구용 로트» 에만 (0198)
        order by i.code, ml.lot_no`),
    /* 원액 제조에서 고를 수 있는 품목. 유형이 원액인 것만 (T2 가 다른 품목의 제조일을 거부한다) */
    solutions: await db.rows<SolutionItemOpt>(
      `select id, code, name, usage_uom, shelf_life_months
         from item where type = 'SOLUTION' and is_active order by code`),
    /*
     * 원액 로트와 그 PBS 제조기록서 (0145 · 사용자 2026-11-20 «원액 제조 때»). 적은 칸 수만 센다 -
     * 빈 칸은 양식을 채워 봐야 알므로 로트 화면에서 본다.
     */
    solutionLots: await db.rows<{ id: string; lot_no: string; item_name: string; made_on: string;
                                  qty_available: string; usage_uom: string; entries: number }>(
      `select ml.id, ml.lot_no, i.name as item_name, ml.made_on::text as made_on,
              ml.qty_available::text as qty_available, i.usage_uom,
              (select count(*)::int from solution_br_entry e
                where e.material_lot_id = ml.id and e.value <> '') as entries
         from material_lot ml join item i on i.id = ml.item_id
        where ml.made_on is not null
        order by ml.made_on desc, ml.lot_no desc limit 30`),
    orders: await db.rows<WoOpt>(
      `select id, batch_no, wo_no from work_order
        where status in ('ISSUED','IN_PROCESS','CUT') order by issued_at desc`),
    /*
     * 로트가 없는 품목과 입고 폼 자료 (사용자 2026-11-26). 위 목록(사용 가능 · 소진 로트)에 하나도 없는
     * 품목을 고르면 입고 등록이 그 품목으로 열린다. 입고 폼은 자재 로트 화면과 같은 부품이다 (§10).
     */
    receive: {
      items: await db.rows<ReceiveItemOpt>(
        `select id, code, name, type::text as type, purchase_uom, usage_uom, conversion,
                shelf_life_months, default_supplier_id, lot_tracked
           from item where is_active and type not in ('SOLUTION', 'FIN') order by type, code`),
      suppliers: await db.rows<SupplierOpt>(
        `select id, name, status from supplier order by (status = 'APPROVED') desc, name`),
      orders: await db.rows<OrderOpt>(RECEIVE_ORDERS_SQL),
      today: (await db.val<string>(`select to_char(timezone('Asia/Seoul', now()),'YYYY-MM-DD')`)) ?? '',
    },
    lotless: await db.rows<{ id: string; code: string; name: string }>(
      `select i.id, i.code, i.name from item i
        where i.is_active and i.type not in ('SOLUTION', 'FIN')
          and not exists (select 1 from material_lot ml
                           where ml.item_id = i.id and ml.status in ('AVAILABLE','CONSUMED') and not ml.is_research)
        order by i.code`),
    /*
     * 입고도 함께 (사용자 2026-11-26 «넣었는데 최근 기록에 안 뜨네»). 재고 증감에서 «로트가 없는 품목» 을 골라
     * 입고하면 로트가 새로 생길 뿐 재고 증감 줄은 없어, 여기에 아무것도 남지 않았다. 입고(원액 제조 로트 빼고)를
     * «입고» 로 섞어 시각 순으로 낸다. 원액 제조는 위의 원액 기록과 증감 줄(원액 제조)로 이미 보인다.
     */
    moves: await db.rows<MoveRow>(
      `select * from (
         select 'm-' || sm.id::text as id, sm.type::text as type, sm.qty, sm.reason_code, sm.reason_detail,
                sm.registered_at, ml.lot_no, i.code as item_code, i.name as item_name,
                i.usage_uom, wo.batch_no, u.full_name as registered_by_name,
                sm.solution_lot_id::text as solution_lot_id
           from stock_movement sm
           join material_lot ml on ml.id = sm.material_lot_id
           join item i on i.id = ml.item_id
           join app_user u on u.id = sm.registered_by
           left join work_order wo on wo.id = sm.work_order_id
         union all
         select 'r-' || ml.id::text, 'RECEIVE', ml.qty_received, '입고', nullif(ml.coa_no, ''),
                ml.received_at, ml.lot_no, i.code, i.name, i.usage_uom, null, u.full_name, null
           from material_lot ml
           join item i on i.id = ml.item_id
           left join app_user u on u.id = ml.registered_by
          where ml.made_on is null and not ml.is_research   -- 0198
       ) x
       order by registered_at desc limit 100`),
  }));

  const label = (t: string) => (t === 'RECEIVE' ? '입고' : MOVEMENT_TYPE_LABEL[t] ?? t);

  return (
    <PageShell
      section="자재"
      title="재고 증감 · 원액 제조"
      lede="반납은 원 로트로 복귀시킵니다. 성적서 연결을 유지하기 위함입니다."
      nav={<SubNav items={MATERIAL_NAV} />}
    >

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="재고 증감" note="반납 · 폐기 · 조정">
          <MovementForm lots={d.lots} orders={d.orders} fix={fixAt(user, '/material')}
                        lotless={d.lotless} receive={d.receive} />
        </Panel>
        <Panel title="원액 제조" note="원료 차감 · 원액 로트">
          <SolutionLotForm items={d.solutions} lots={d.lots} fix={fixAt(user, '/material')} />
        </Panel>
      </div>

      <Panel title="원액 로트 · 제조기록서" info="로트마다 한 번 적습니다">
        {d.solutionLots.length === 0 ? (
          <Empty hint="위 원액 제조로 로트를 세우면 여기 나옵니다.">원액 로트가 없습니다.</Empty>
        ) : (
          <ul className="divide-y divide-line-soft">
            {d.solutionLots.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                <span className="font-mono text-sm font-semibold text-ink">{l.lot_no}</span>
                <span className="text-sm text-muted">{l.item_name}</span>
                <span className="tnum text-xs text-faint">제조 {fmtDate(l.made_on)} · 남은 {num(l.qty_available)} {l.usage_uom}</span>
                <span className="ml-auto flex items-center gap-3">
                  <span className="text-xs text-muted">{l.entries > 0 ? `적은 칸 ${l.entries}` : '아직 적지 않음'}</span>
                  <Link href={`/trace/material/${l.id}?correct=1#correct`} className="qd-text-action">투입량 정정</Link>
                  <Link href={`/material/solution/${l.id}`} className="qd-text-action">제조기록서</Link>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="최근 기록">
        {d.moves.length === 0 ? (
          <Empty hint="위에서 반납 · 폐기 · 조정 · 원액 제조를 적거나 자재를 입고하면 여기 남습니다.">
            기록이 없습니다.
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="5">
              <thead>
                <tr>
                  <th className="th">일시</th>
                  <th className="th">유형</th>
                  <th className="th">자재 로트</th>
                  <th className="th text-right">증감</th>
                  <th className="th">사유</th>
                  <th className="th">배치</th>
                  <th className="th">기록자</th>
                </tr>
              </thead>
              <tbody>
                {d.moves.map((m) => {
                  const q = Number(m.qty);
                  return (
                    <tr key={m.id}>
                      <td className="td tnum text-muted">{fmtDateTime(m.registered_at)}</td>
                      <td className="td">
                        <Tag tone={q > 0 ? 'ok' : m.type === 'SOLUTION' ? 'info' : 'warn'}>
                          {/* 장입 되돌림은 같은 유형의 양수 줄이다 (0193) */}
                          {m.type === 'BATCH_LOAD' && q > 0 ? '장입 되돌림' : label(m.type)}
                        </Tag>
                      </td>
                      <td className="td">
                        <div className="font-mono text-xs font-semibold">{m.lot_no}</div>
                        <div className="text-xs text-faint">{m.item_name}</div>
                      </td>
                      <td className={`td tnum text-right font-semibold ${q > 0 ? 'text-ok' : 'text-danger'}`}>
                        {q > 0 ? '+' : ''}{q} {m.usage_uom}
                      </td>
                      <td className="td ">
                        {m.reason_code}
                        {m.reason_detail && (
                          <span className="text-muted"> · {m.reason_detail}</span>
                        )}
                        {/* 원액 원료 줄은 원액 화면의 원료 줄 바로잡기로 고친다 (사용자 2026-12-15) */}
                        {m.solution_lot_id && (
                          <Link href={`/trace/material/${m.solution_lot_id}?correct=1#correct`}
                                className="qd-text-action ml-2 whitespace-nowrap">
                            투입량 정정
                          </Link>
                        )}
                      </td>
                      <td className="td font-mono text-muted">{m.batch_no ?? ''}</td>
                      <td className="td text-muted">{m.registered_by_name}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </PageShell>
  );
}
