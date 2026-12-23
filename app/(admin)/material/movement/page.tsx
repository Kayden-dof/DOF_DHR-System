import { requireUser, blocksScreen } from '@/lib/session';
import { canOpen } from '@/lib/access';
import { fixAt } from '@/lib/unblock';
import Denied from '@/components/denied';
import { withActor } from '@/lib/db';
import { RECEIVE_ORDERS_SQL } from '@/lib/purchase-forms-db';
import { PageShell } from '@/components/shell';
import { FormWindow } from '@/components/form-window';
import { SubNav } from '../../nav';
import { MATERIAL_NAV } from '../../sections';
import { fmtDateTime } from '@/lib/fmt';
import Link from 'next/link';
import { MOVEMENT_TYPE_LABEL } from '@/lib/forms';
import type { ItemOpt as ReceiveItemOpt, SupplierOpt, OrderOpt } from '../receive-form';
import { Panel, Empty, Tag, ListSearch, Truncated } from '@/components/ui';
import {
  MovementForm, type LotOpt, type WoOpt,
} from './movement-forms';
import { todayKST } from '@/lib/kst';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '증감' };

interface MoveRow {
  id: string; type: string; qty: string; reason_code: string; reason_detail: string | null;
  registered_at: Date; lot_no: string; item_code: string; item_name: string;
  usage_uom: string; batch_no: string | null; registered_by_name: string | null;
  /** 원액을 가리키는 줄(원액 제조 · 원액 정정)이면 그 원액 로트 */
  solution_lot_id: string | null;
}

export default async function MovementPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser();
  /* 열람자에게 열어 둔 화면이 아니다. 주소를 직접 쳐도 들어가지 못한다 */
  if (blocksScreen(user, '/material/movement')) return <Denied what="이 화면" need="생산관리자 또는 시스템관리자" />;
  const q = ((await searchParams).q || '').trim() || null;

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
      today: (todayKST()) ?? '',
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
       where ($1::text is null
              or x.lot_no ilike concat('%', $1::text, '%')
              or x.item_code ilike concat('%', $1::text, '%')
              or x.item_name ilike concat('%', $1::text, '%')
              or x.batch_no ilike concat('%', $1::text, '%')
              or x.reason_code ilike concat('%', $1::text, '%')
              or x.reason_detail ilike concat('%', $1::text, '%'))
       order by registered_at desc limit 100`, [q]),
  }));

  const label = (t: string) => (t === 'RECEIVE' ? '입고' : MOVEMENT_TYPE_LABEL[t] ?? t);

  return (
    <PageShell
      section="자재"
      title="재고 증감"
      lede="반납은 원 로트로 복귀시킵니다. 성적서 연결을 유지하기 위함입니다."
      /*
       * 원액 제조는 생산 › 원액으로 옮겼다 (메뉴 위치 감사 2026-12-18) - 기록서가 있는 제조 일이다.
       * 원액 제조 · 원료 차감 줄은 재고가 움직인 기록이라 아래 «최근 기록» 에 그대로 남는다.
       */
      action={
        <>
          {canOpen('/production/solution', user.seat, user.screens)
            && <Link href="/production/solution" className="btn-ghost">원액 제조</Link>}
          <FormWindow label="증감 기록" title="재고 증감 기록" note="반납 · 폐기 · 조정">
            <MovementForm lots={d.lots} orders={d.orders} fix={fixAt(user, '/material')}
                          lotless={d.lotless} receive={d.receive} />
          </FormWindow>
        </>
      }
      nav={<SubNav items={MATERIAL_NAV} />}
    >

      <Truncated shown={d.moves.length} cap={100} hint="더 앞의 기록은 로트번호 · 품목 · 배치번호 · 사유로 검색하십시오" />

      <Panel title="최근 기록"
             action={<ListSearch q={q} label="증감 기록 찾기" placeholder="로트 · 품목 · 배치 · 사유" />}>
        {d.moves.length === 0 && q ? (
          <Empty hint="검색어를 지워 보십시오">찾는 기록이 없습니다</Empty>
        ) : d.moves.length === 0 ? (
          <Empty hint="반납 · 폐기 · 조정 · 원액 제조를 적거나 자재를 입고하면 여기 남습니다">
            기록이 없습니다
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
