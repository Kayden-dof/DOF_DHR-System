import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser, canWrite, blocksScreen } from '@/lib/session';
import { withUser } from '@/lib/db';
import { fmtDate, num } from '@/lib/fmt';
import { WO_STATUS_LABEL } from '@/lib/forms';
import Denied from '@/components/denied';
import { Panel, Empty, Tag } from '@/components/ui';
import {
  EditRequestForm, LinkForm, UnlinkForm, HandoverForm, CancelHandoverForm, CloseForm,
  type RequestValue, type WoOpt, type LotOpt,
} from '../request-forms';
import { REQUEST_PURPOSE_LABEL as PURPOSE_LABEL } from '@/lib/request-ledger';
import { todayKST } from '@/lib/kst';

/* 브라우저 탭 · 열린 화면 탭의 이름. 없으면 모두 시스템 이름으로 떠 어느 화면인지 알 수 없다 (2026-12-23) */
export const metadata = { title: '요청 상세' };

/* ---------------------------------------------------------------------------
   요청 한 건 (0201). F705 1 · 2번 칸, 이어진 배치(3번 칸은 그 배치 화면), 인계, 닫기.
--------------------------------------------------------------------------- */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/* 대장과 같은 말 - 열린 요청은 이어진 배치나 인계가 있으면 진행 */
const STAGE: Record<string, { label: string; tone: string }> = {
  OPEN: { label: '접수', tone: 'info' }, PROGRESS: { label: '진행', tone: 'brand' },
  DONE: { label: '완료', tone: 'ok' }, CANCELLED: { label: '취소', tone: 'faint' },
};

interface Head extends RequestValue { status: string; closed_reason: string | null; closed_at: Date | null }
interface LinkRow {
  link_id: string; wo_id: string; batch_no: string; wo_no: string; purpose: string; status: string;
  issued_at: Date; complete_by: string | null; printed: boolean;
}
interface HandRow {
  id: string; lot_no: string; item_code: string; item_name: string; size_note: string | null; qty: number;
  handed_on: string; receiver: string; note: string | null; cancelled: boolean; cancel_reason: string | null;
}

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (blocksScreen(user, '/production/requests')) return <Denied what="요청" need="생산관리자 또는 시스템관리자" />;
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const writable = canWrite(user);

  const d = await withUser(user, async (db) => {
    const head = await db.one<Head>(
      `select id, request_no, received_on::text as received_on, request_dept, requester, purpose, purpose_note,
              urgent, notes, lines, status, closed_reason, closed_at
         from request_ledger where id = $1`, [id]);
    if (!head) return null;
    return {
      head,
      links: await db.rows<LinkRow>(
        `select x.id as link_id, wo.id as wo_id, wo.batch_no, wo.wo_no, wo.purpose, wo.status::text as status,
                wo.issued_at, x.complete_by::text as complete_by,
                /* 지시서를 인쇄했는가 - 요청을 고치면 그 첫 장이 바뀐다 */
                exists (select 1 from record_print p where p.work_order_id = wo.id and p.kind = 'WORK_ORDER') as printed
           from request_ledger_wo x join work_order wo on wo.id = x.work_order_id
          where x.request_id = $1 and x.unlinked_at is null
          order by wo.issued_at`, [id]),
      hands: await db.rows<HandRow>(
        `select h.id, pl.lot_no, i.code as item_code, i.name as item_name, pl.size_note, h.qty,
                h.handed_on::text as handed_on, h.receiver, h.note, h.cancelled_at is not null as cancelled, h.cancel_reason
           from request_handover h join product_lot pl on pl.id = h.product_lot_id join item i on i.id = pl.item_id
          where h.request_id = $1
          order by h.handed_on, h.registered_at`, [id]),
      /*
       * 인계할 로트: 이 요청에 이어진 배치의 로트가 먼저, 그다음 요청 품목 줄의 형명 로트 (연구용 로트는 그 배치 것만).
       * 주문에 걸린 배치의 로트는 뒤로 미루고 «주문 … 몫» 을 붙인다 - 인계하면 그 주문의 덮인 개수가 준다.
       * 포장 전 · 멸균 위탁 중(실물이 밖에 있음)도 이름표에 적는다. 막지는 않는다 (연결 감사 3-4 · 4-8)
       */
      lots: await db.rows<LotOpt>(
        `select pl.id, concat(pl.lot_no, ' · ', i.code, coalesce(' · ' || pl.size_note, ''), ' · 남음 ', pl.qty_available,
                              ' · ', wo.batch_no,
                              case pl.status when 'CUT' then ' · 포장 전'
                                             when 'STERILIZING' then ' · 멸균 위탁 중 (밖에 있음)' else '' end,
                              ' · 주문 ' || so.po_nos || ' 몫') as label,
                exists (select 1 from request_ledger_wo x where x.request_id = $1 and x.unlinked_at is null
                                                           and x.work_order_id = pl.work_order_id) as mine
           from product_lot pl join item i on i.id = pl.item_id join work_order wo on wo.id = pl.work_order_id
           left join lateral (
             select string_agg(distinct o.customer_po_no, ', ') as po_nos
               from work_order_so_line w
               join sales_order_line l on l.id = w.sales_order_line_id
               join sales_order o on o.id = l.sales_order_id
              where w.work_order_id = wo.id and w.unlinked_at is null and l.item_id = pl.item_id
                and l.cancelled_at is null and o.cancelled_at is null
           ) so on true
          where pl.qty_available > 0 and pl.status <> 'DISPOSED' and wo.status <> 'CANCELLED'
            and (exists (select 1 from request_ledger_wo x where x.request_id = $1 and x.unlinked_at is null
                                                            and x.work_order_id = pl.work_order_id)
                 or (not pl_is_research(pl.id)
                     and i.code in (select nullif(l->>'model', '') from request_ledger r, jsonb_array_elements(r.lines) l
                                     where r.id = $1)))
          order by mine desc, (so.po_nos is not null), i.code, pl.lot_no`, [id]),
      /* 이을 수 있는 배치: 취소하지 않았고 다른 요청에 이어지지 않은 것 */
      woOpts: await db.rows<WoOpt>(
        `select wo.id, concat(wo.batch_no, ' · ', wo.wo_no, case when wo.purpose = 'RND' then ' · 연구용 샘플' else '' end,
                              ' · ', to_char(timezone('Asia/Seoul', wo.issued_at), 'YYYY-MM-DD')) as label
           from work_order wo
          where wo.status <> 'CANCELLED'
            and not exists (select 1 from request_ledger_wo x where x.work_order_id = wo.id and x.unlinked_at is null)
          order by wo.issued_at desc limit 100`),
      /* 형명 줄마다 그 형명 로트의 인계 합계, 나머지는 요청 전체 합계 */
      byModel: await db.rows<{ code: string; qty: number }>(
        `select i.code, sum(h.qty)::int as qty
           from request_handover h join product_lot pl on pl.id = h.product_lot_id join item i on i.id = pl.item_id
          where h.request_id = $1 and h.cancelled_at is null group by i.code`, [id]),
      today: todayKST(),
    };
  });
  if (!d) notFound();
  const { head } = d;
  const open = head.status === 'OPEN' && writable;
  const handed = d.hands.filter((h) => !h.cancelled).reduce((a, h) => a + h.qty, 0);
  const modelSum = new Map(d.byModel.map((x) => [x.code, x.qty]));
  const printed = d.links.filter((l) => l.printed).length;
  /* 취소한 배치는 이음을 두되 «진행» 으로 세지 않는다 - 이을 때 고르는 목록(woOpts)과 같은 규칙 (연결 감사 3-7) */
  const live = d.links.filter((l) => l.status !== 'CANCELLED');
  const stage = head.status !== 'OPEN' ? head.status
    : live.length > 0 || d.hands.some((h) => !h.cancelled) ? 'PROGRESS' : 'OPEN';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <Link href="/production/requests"
                className="inline-flex h-8 items-center gap-1 text-sm font-semibold text-muted hover:text-ink">
            <span aria-hidden>‹</span> 요청 대장으로
          </Link>
          <h1 className="mt-1 flex flex-wrap items-center gap-3 text-2xl font-semibold leading-[1.2] tracking-[-0.02em] text-ink">
            <span className="font-mono">{head.request_no}</span>
            <Tag tone={STAGE[stage].tone}>
              {STAGE[stage].label}
            </Tag>
            {head.urgent && <Tag tone="warn">긴급</Tag>}
          </h1>
          <p className="mt-2 text-sm text-muted">
            접수 {fmtDate(head.received_on)} · {head.request_dept ?? '부서 미기재'} {head.requester ?? ''}
            {head.purpose ? ` · ${PURPOSE_LABEL[head.purpose]}${head.purpose_note ? ` (${head.purpose_note})` : ''}` : ''}
          </p>
          {head.status !== 'OPEN' && (
            <p className="mt-1 text-sm text-muted">
              {fmtDate(head.closed_at)} {head.status === 'DONE' ? '완료' : '취소'}{head.closed_reason ? ` · ${head.closed_reason}` : ''}
            </p>
          )}
        </div>
        {open && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <EditRequestForm value={head} today={d.today ?? ''} linked={d.links.length} printed={printed} />
            <CloseForm id={head.id} />
            <CloseForm id={head.id} cancel />
          </div>
        )}
      </div>

      <Panel title="요청 품목" note={`인계 ${num(handed)}개`}>
        {head.lines.length === 0 ? (
          <Empty hint="요청 고치기에서 종이의 품목 줄을 옮겨 적습니다">품목 줄이 없습니다</Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="2">
              <thead>
                <tr>
                  <th className="th">제품</th><th className="th">형명</th><th className="th text-right">수량</th>
                  <th className="th">납기</th><th className="th">비고</th><th className="th text-right">그 형명 인계</th>
                </tr>
              </thead>
              <tbody>
                {head.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="td">{l.product ?? ''}</td>
                    <td className="td font-mono">{l.model ?? ''}</td>
                    <td className="td tnum text-right">{l.qty ?? ''}</td>
                    <td className="td tnum">{l.due ?? ''}</td>
                    <td className="td text-muted">{l.note ?? ''}</td>
                    <td className="td tnum text-right">{l.model ? (modelSum.get(l.model) ?? 0) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {head.notes && <p className="mt-3 text-sm text-ink">특이사항 · {head.notes}</p>}
      </Panel>

      <Panel title="배치" info="완료예정일 · 지시사항은 그 배치 화면의 작업요청에서 적습니다"
             action={open ? (
               <div className="flex flex-wrap gap-2">
                 <Link href={`/production?request=${head.id}&purpose=RND`} className="btn-quiet">연구용 배치 발행</Link>
                 <Link href={`/production?request=${head.id}&purpose=STD`} className="btn-quiet">정식 배치 발행</Link>
                 <LinkForm id={head.id} options={d.woOpts} />
               </div>
             ) : null}>
        {d.links.length === 0 ? (
          <Empty hint="형명 없는 요청은 연구용 배치로, 형명 있는 요청은 정식 배치로 냅니다">이어진 배치가 없습니다</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {d.links.map((l) => (
              <li key={l.link_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
                <Link href={`/production/${l.wo_id}`} className="font-mono font-semibold text-ink underline">{l.batch_no}</Link>
                <span className="font-mono text-muted">{l.wo_no}</span>
                <Tag tone={l.status === 'CANCELLED' ? 'warn' : 'quiet'}>{WO_STATUS_LABEL[l.status] ?? l.status}</Tag>
                {l.status === 'CANCELLED' && open && (
                  <span className="text-xs text-muted">취소한 배치입니다. 샘플을 다시 만들려면 새 배치를 잇습니다.</span>
                )}
                {l.purpose === 'RND' && <Tag tone="warn">연구용 샘플</Tag>}
                {/* 요청 목적과 배치 용도가 다르면 (연결 감사 2-7) */}
                {(head.purpose === 'RND') !== (l.purpose === 'RND') && l.status !== 'CANCELLED' && (
                  <Tag tone="warn">{head.purpose === 'RND' ? '요청은 연구개발 · 배치는 정식' : '요청은 연구개발 아님 · 배치는 연구용'}</Tag>
                )}
                <span className="text-muted">발행 {fmtDate(l.issued_at)}{l.complete_by ? ` · 완료예정 ${fmtDate(l.complete_by)}` : ''}</span>
                {l.printed && <span className="text-xs text-faint">지시서 인쇄함</span>}
                {open && <span className="ml-auto"><UnlinkForm id={head.id} linkId={l.link_id} batchNo={l.batch_no} /></span>}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="인계" note="받은 사람 · 인계일은 종이 그대로"
             action={open ? <HandoverForm id={head.id} lots={d.lots} today={d.today ?? ''} receiver={head.requester} /> : null}>
        {d.hands.length === 0 ? (
          <Empty hint="만든 샘플을 넘기면 로트 · 수량 · 받은 사람을 적습니다">인계가 없습니다</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {d.hands.map((h) => (
              <li key={h.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm ${h.cancelled ? 'text-faint line-through' : ''}`}>
                <span className="tnum">{fmtDate(h.handed_on)}</span>
                <span className="font-mono font-semibold">{h.lot_no}</span>
                <span>{h.item_code}{h.size_note ? ` · ${h.size_note}` : ''}</span>
                <b className="tnum">{num(h.qty)}개</b>
                <span>→ {h.receiver}</span>
                {h.note && <span className="text-muted">{h.note}</span>}
                {h.cancelled && <span className="no-underline">취소 · {h.cancel_reason}</span>}
                {open && !h.cancelled && (
                  <span className="ml-auto">
                    <CancelHandoverForm id={head.id} handoverId={h.id} label={`${h.lot_no} ${h.qty}개 → ${h.receiver}`} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
