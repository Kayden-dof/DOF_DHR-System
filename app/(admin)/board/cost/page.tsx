import React from 'react';
import { requireUser, blocksScreen } from '@/lib/session';
import Link from 'next/link';
import { withUser } from '@/lib/db';
import { fmtDate, num } from '@/lib/fmt';
import Denied from '@/components/denied';
import { Panel, Empty, Truncated } from '@/components/ui';
import { PageShell } from '@/components/shell';
import { SubNav } from '../../nav';
import { boardNav } from '../../sections';
import { InfoLine } from '@/components/info-tip';
import { RM006_QUOTE, rawQuoteCost, FIRST_LOT_GRAM, FIRST_LOT_NOTE } from '@/lib/raw-quote';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '원가' };

/* ---------------------------------------------------------------------------
   원가 (§9 M4 "제품 원가와 자재 지출이 분리 산출")

   두 가지는 다른 물건이다. 한 화면에 두되 절대 합치지 않는다.
     제품 원가  제품 로트에 실제로 들어간 자재의 매입가. 폐기분은 넣지 않는다 (§10)
     자재 지출  기간에 사들인 자재 금액. 어디에 쓰였는지와 무관하다
--------------------------------------------------------------------------- */

/** 연구용 샘플 배치의 생산 비용 (0198 · 사용자 2026-12-02 «연구용 샘플 생산 비용은 별도로 계산해주고») */
interface ResearchCost {
  work_order_id: string; batch_no: string; status: string; issued_at: Date; month: string;
  end_op: string | null; raw: number; material: number; labour: number; equip: number;
  /** 제조번호 · 크기 메모 */
  lots: string | null;
  /** 단가를 셈할 수 없는 연구용 투입 (그 품목에 입고 단가가 아직 없음) */
  unpriced: number;
}
interface BatchCost {
  work_order_id: string; batch_no: string;
  raw_cost: string; pre_cut_cost: string; post_cut_cost: string;
  /* 공수 · 설비 (0076) */
  pre_cut_labour: string; pre_cut_equip: string;
  post_cut_labour: string; post_cut_equip: string;
  /* 무엇이 빠졌는가 */
  untimed_records: number; no_rate_records: number; no_equip_cost: number;
  status: string; issued_at: Date; lot_count: number;
}
interface LotCost {
  product_lot_id: string; lot_no: string; item_code: string; item_name: string;
  qty_produced: number; shared_cost: string; own_cost: string; batch_no: string;
  shared_conv_cost: string; own_conv_cost: string;
}
/* 형명별 원가 · 판매 단가 (0178 · 사용자 2026-11-27 «생산 원가 대비 판매가의 비율») */
interface Margin {
  code: string; name: string; area: string | null; qty: number | null;
  unit_cost: string | null; price: string | null;
}
interface Spend {
  month: string; item_code: string; item_name: string; type: string;
  qty: string; amount: string;
}

const won = (v: string | number) => Math.round(Number(v)).toLocaleString();
const usd = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default async function CostPage() {
  const user = await requireUser();
  /*
   * 경영열람도 본다 (사용자 지시 2026-09-01). 대표이사 · 본부장이 보는 자리에
   * 원가가 빠지면 결론이 반쪽이다. 품질책임자는 넣지 않는다 - 그쪽이 보는 것은
   * 돈이 아니라 기준이다.
   */
  if (blocksScreen(user, '/board/cost')) {
    return <Denied what="원가 조회" need="생산관리자 · 시스템관리자 또는 경영열람" />;
  }

  const d = await withUser(user, async (db) => ({
    batches: await db.rows<BatchCost>(
      `select bc.*, wo.status::text as status, wo.issued_at,
              (select count(*)::int from product_lot pl
                where pl.work_order_id = wo.id) as lot_count
         from v_batch_cost bc
         join work_order wo on wo.id = bc.work_order_id
        /* 취소한 지시는 원가가 아니다 (정밀 점검 I) */
        where wo.status <> 'CANCELLED'
          and not wo_is_research(wo.id)   -- 연구용 샘플은 경영 원가에 넣지 않는다 (0197)
        order by wo.issued_at desc limit 50`),
    /*
     * 연구용 샘플 배치 (0198). 정식 원가 · 마진과 섞지 않고 따로 센다. 연구용 시약 로트의 값은 투입한 날 기준
     * 같은 품목의 최근 입고 단가(또는 그 로트에 적은 단가)로 v_batch_cost 가 이미 셈한다 (lot_unit_price).
     */
    research: await db.rows<ResearchCost>(
      `select wo.id as work_order_id, wo.batch_no, wo.status::text as status, wo.issued_at,
              to_char(timezone('Asia/Seoul', wo.issued_at), 'YYYY-MM') as month, eo.name as end_op,
              bc.raw_cost::float8 as raw, (bc.pre_cut_cost + bc.post_cut_cost)::float8 as material,
              (bc.pre_cut_labour + bc.post_cut_labour)::float8 as labour,
              (bc.pre_cut_equip + bc.post_cut_equip)::float8 as equip,
              (select string_agg(pl.lot_no || coalesce(' · ' || pl.size_note, ''), ' / ' order by pl.lot_no)
                 from product_lot pl where pl.work_order_id = wo.id) as lots,
              (select count(*)::int from v_issue_net n
                 join process_record pr on pr.id = n.process_record_id
                where pr.work_order_id = wo.id and n.net_qty > 0
                  and lot_unit_price(n.material_lot_id, pr.work_date) is null) as unpriced
         from v_batch_cost bc
         join work_order wo on wo.id = bc.work_order_id
         left join dmr_operation eo on eo.id = wo.end_operation_id
        where wo_is_research(wo.id) and wo.status <> 'CANCELLED'
        order by wo.issued_at desc limit 50`),
    lots: await db.rows<LotCost>(
      `select c.product_lot_id, pl.lot_no, i.code as item_code, i.name as item_name,
              c.qty_produced, c.shared_cost, c.own_cost,
              c.shared_conv_cost, c.own_conv_cost, wo.batch_no
         from v_product_lot_cost c
         join product_lot pl on pl.id = c.product_lot_id
         join item i on i.id = c.item_id
         join work_order wo on wo.id = c.work_order_id
        where not wo_is_research(wo.id)   -- 0197
          and wo.status <> 'CANCELLED'     -- 배치 표 · «원가에서 빠진 것» 과 같은 모집단 (연결 감사 3-9)
        order by wo.issued_at desc, i.code limit 100`),
    /*
     * 원가에서 빠진 것. 배치별 값을 더하지 않는다.
     *
     * v_batch_cost 는 배치마다 "그 배치에서 상각 정보가 없는 설비 몇 대" 를
     * 낸다. 그건 배치 안에서는 맞는 수인데, 배치를 가로질러 더하면 여러 배치에
     * 쓴 설비가 겹쳐 세어진다 - 설비 여섯 대가 여덟 대로 나왔다 (2026-09-01).
     *
     * 기록 수(시각 없음 · 단가 없음)는 기록이 배치 하나에 속하므로 더해도
     * 맞지만, 셋을 한 자리에서 세는 편이 다음에 또 헷갈리지 않는다.
     */
    /*
     * 넷 다 정식 · 취소 아닌 배치만 - 위 배치 표 · 단가 없는 로트(v_cost_no_price)와 같은 모집단 (연결 감사 1-12 · 3-9).
     * 연구용 배치의 빈칸은 정식 원가 누락이 아니다.
     */
    gaps: await db.one<{ untimed: number; no_rate: number; no_equip: number; no_pick: number; no_price: number }>(
      `with c as (select c.* from v_process_cost c join work_order wo on wo.id = c.work_order_id
                   where wo.status <> 'CANCELLED' and not wo_is_research(wo.id))
       select (select count(*)::int from c where not timed) as untimed,
              /* 시각을 적고 쓴 설비를 아직 고르지 않은 줄 (0179) */
              (select count(*)::int from v_br_time t join work_order wo on wo.id = t.work_order_id
                where not t.equip_set and wo.status <> 'CANCELLED' and not wo_is_research(wo.id)) as no_pick,
              (select count(*)::int from c
                where timed and labour_rate is null)                     as no_rate,
              (select count(distinct equipment_id)::int from c
                where equipment_id is not null and equip_rate is null)   as no_equip,
              /* 단가 없는 자재 로트가 든 배치 (0192) - 그 로트 몫은 0원으로 잡힌다 */
              (select count(distinct work_order_id)::int from v_cost_no_price) as no_price`),
    noPriceLots: await db.rows<{ lot_no: string; item_name: string }>(
      `select distinct lot_no, item_name from v_cost_no_price order by lot_no limit 6`),
    /*
     * 형명별 개당 원가(v_item_cost · 전 기간)와 판매 단가(v_sales_price · 주문 줄 가중 평균, VAT 별도).
     * 아직 만들지 않은 형명도 단가가 있으면 줄을 낸다 - cm² 당으로 다른 형명의 원가와 견줄 수 있다.
     */
    margin: await db.rows<Margin>(
      `with c as (
         select item_id, item_code, item_name, sum(qty)::int as qty,
                sum(shared_cost + own_cost + shared_conv_cost + own_conv_cost) as cost
           from v_item_cost group by 1, 2, 3)
       select coalesce(c.item_code, i.code) as code, coalesce(c.item_name, i.name) as name,
              item_area_cm2(coalesce(c.item_code, i.code))::text as area, c.qty,
              round(c.cost / nullif(c.qty, 0))::text as unit_cost, sp.unit_price::text as price
         from c
         full join v_sales_price sp on sp.item_id = c.item_id
         left join item i on i.id = coalesce(c.item_id, sp.item_id)
        order by 1`),
    spend: await db.rows<Spend>(
      `select month::text as month, code as item_code, name as item_name,
              type::text as type, qty, amount
         from v_material_spend order by month desc, amount desc limit 100`),
  }));

  const spendByMonth = new Map<string, Spend[]>();
  for (const s of d.spend) spendByMonth.set(s.month, [...(spendByMonth.get(s.month) ?? []), s]);

  return (
    <PageShell
      section="경영"
      title="원가"
      lede={
        <>
          <b className="text-ink">제품 원가</b>는 들어간 자재의 매입가에 공수와 설비
          감가상각을 더한 값입니다. 폐기분과 전기 · 멸균 위탁비는 아직 들어 있지
          않습니다. <b className="text-ink">자재 입고</b>는 기간에 발주로 사들인 금액이며
          어디에 쓰였는지와 무관합니다.
        </>
      }
      nav={<SubNav items={boardNav(true)} />}
    >

      {/*
        * 무엇이 빠졌는지 먼저 말한다 (0076).
        *
        * 시각이 없는 기록은 0 시간이고, 단가가 없는 역할은 0원이고, 상각 정보가
        * 없는 설비는 0원이다. 그 셋이 있으면 아래 숫자는 실제보다 적다. 조용히
        * 빼면 적게 나온 줄 모른다.
        *
        * 빠진 것이 없으면 아무것도 적지 않는다 - "이상 없음" 을 쓰지 않는
        * §8.5 와 같은 규율이다.
        */}
      {(() => {
        const { untimed = 0, no_rate: noRate = 0, no_equip: noEquip = 0, no_pick: noPick = 0, no_price: noPrice = 0 } = d.gaps ?? {};
        if (!untimed && !noRate && !noEquip && !noPick && !noPrice) return null;
        return (
          <div className="card border-warn/40 bg-warn-bg p-4">
            <h3 className="text-xs font-semibold text-ink">원가에서 빠진 것</h3>
            <ul className="mt-2 space-y-1 text-xs leading-relaxed text-ink">
              {untimed > 0 && (
                <li>
                  · 제조기록서에 시작 ~ 종료 시각이 적히지 않은 기록 <b className="tnum">{untimed}</b>건.
                  그 기록은 0시간으로 잡혀 공수와 설비 몫이 얹히지 않습니다.
                </li>
              )}
              {noPick > 0 && (
                <li>
                  · 쓴 설비를 고르지 않은 시각 줄 <b className="tnum">{noPick}</b>건.
                  그 줄의 시간에는 설비 몫이 얹히지 않습니다. 기록서의 시각 칸을 누르면 고릅니다.
                </li>
              )}
              {noRate > 0 && (
                <li>
                  · 그 날짜에 공수 단가가 없는 기록 <b className="tnum">{noRate}</b>건.{' '}
                  <Link href="/settings/users" className="underline">설정 · 사용자</Link>
                  에서 역할별 단가를 넣습니다.
                </li>
              )}
              {noEquip > 0 && (
                <li>
                  · 취득원가 · 내용연수 · 기준 월 가동시간이 비어 있는 설비{' '}
                  <b className="tnum">{noEquip}</b>대.{' '}
                  <Link href="/equipment" className="underline">설비</Link>
                  에서 넣습니다.
                </li>
              )}
              {noPrice > 0 && (
                <li>
                  · 단가가 없는 자재 로트가 든 배치 <b className="tnum">{noPrice}</b>건. 그 로트 몫은 0원으로 잡힙니다.
                  자재 로트에서 그 로트를 고쳐 단가를 넣습니다:{' '}
                  {d.noPriceLots.map((l, i) => (
                    <React.Fragment key={l.lot_no}>
                      {i > 0 && ' · '}
                      <Link href={`/material?q=${encodeURIComponent(l.lot_no)}`} className="underline">
                        {l.item_name} <span className="font-mono">{l.lot_no}</span>
                      </Link>
                    </React.Fragment>
                  ))}
                </li>
              )}
            </ul>
          </div>
        );
      })()}

      {/* 돼지진피 견적 단가 (사용자 2026-12-16). 첫 공급 전 - 실제 로트 원가와 섞지 않고 견적 기준으로 따로 */}
      {(() => {
        const q = RM006_QUOTE;
        const c = rawQuoteCost(q);
        return (
          <Panel
            title="원재료 매입 단가 · 돼지진피"
            note={`${q.item} · ${q.supplier} · ${q.docKind} ${q.quoteNo} (${q.quotedOn}) · 원 · VAT 별도`}
            info={
              <>
                실제로 산 {q.docKind}의 달러 금액을 원화로 셈한 값입니다. 배치 원가는 입고 로트 단가 x 장입 장수로 잡히고
                (로트 단가는 발주에 적은 발주서 금액에서), 이 판의 값과 섞이지 않습니다. 환율은 {q.fxNote} {num(q.fx)}원/$ 입니다.
                장당 · cm² 당 값은 {FIRST_LOT_NOTE}(장당 약 {num(Math.round(FIRST_LOT_GRAM * 10) / 10)} g)으로 셈합니다. 두께별로 잰 값은 아직 없습니다.
              </>
            }
          >
            <div className="qd-table-scroll">
              <table data-sort="off" className="qd-table qd-table--hangul" data-grow="0">
                <thead>
                  <tr>
                    <th className="th">항목</th>
                    <th className="th text-right">수량</th>
                    <th className="th text-right">US$</th>
                    <th className="th text-right">원</th>
                  </tr>
                </thead>
                <tbody>
                  {c.lines.map((l) => (
                    <tr key={l.spec}>
                      <td className="td">Porcine Dermis {q.sheetCm.join(' x ')} cm · {l.spec}
                        <span className="block text-xs text-faint">US${usd(q.usdPerKg)} / kg</span></td>
                      <td className="td tnum text-right">{num(l.kg)} kg</td>
                      <td className="td tnum text-right">{usd(l.goodsUsd)}</td>
                      <td className="td tnum text-right">{won(l.goodsUsd * q.fx)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td className="td">데이터로거 · 포장 <span className="text-xs text-faint">한 번 보낼 때</span></td>
                    <td className="td" />
                    <td className="td tnum text-right">{usd(q.packagingUsd)}</td>
                    <td className="td tnum text-right">{won(q.packagingUsd * q.fx)}</td>
                  </tr>
                  <tr>
                    <td className="td">항공 운송비</td>
                    <td className="td" />
                    <td className="td tnum text-right">{q.freightUsd == null ? <span className="text-warn">미정</span> : usd(q.freightUsd)}</td>
                    <td className="td tnum text-right">{q.freightUsd == null ? '' : won(q.freightUsd * q.fx)}</td>
                  </tr>
                  <tr>
                    <td className="td">관세 <span className="text-xs text-faint">운송비까지 든 금액(CIF)에 매김</span></td>
                    <td className="td tnum text-right text-muted">{q.dutyPct == null ? '' : `${q.dutyPct}%`}</td>
                    <td className="td" />
                    <td className="td tnum text-right">{c.dutyKrw == null ? <span className="text-warn">미정</span> : won(c.dutyKrw)}</td>
                  </tr>
                  <tr>
                    <td className="td">통관 · 국내 운송</td>
                    <td className="td" />
                    <td className="td" />
                    <td className="td tnum text-right">{q.clearKrw == null ? <span className="text-warn">미정</span> : won(q.clearKrw)}</td>
                  </tr>
                  <tr>
                    <th className="th text-right">{c.missing.length ? '지금 아는 합계' : '합계'}</th>
                    <td className="td tnum text-right">{num(c.kg)} kg</td>
                    <td className="td tnum text-right font-semibold">{usd(c.knownUsd)}</td>
                    <td className="td tnum text-right font-semibold">{won(c.knownKrw)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
              <li>kg 당 <b className="tnum text-ink">{won(c.krwPerKg)}</b>원
                <span className="text-xs"> (물품 값만 {won(c.goodsKrwPerKg)}원)</span></li>
              {c.lines.map((l) => (
                <li key={l.spec}>{l.spec} 장당 {l.estimated && '약 '}<b className="tnum text-ink">{won(l.krwPerSheet)}</b>원
                  <span className="text-xs"> · cm² 당 {won(l.krwPerCm2)}원 · 장당 {l.estimated ? '어림 ' : ''}{num(Math.round(l.sheetGram))} g · {num(l.kg)} kg 에 약 {num(l.sheets)}장</span></li>
              ))}
            </ul>
            {c.missing.length > 0 && (
              <p className="mt-2 text-xs text-warn">
                {c.missing.join(' · ')} 이(가) 아직 없어 위 값보다 실제 단가가 큽니다. 정해지면 넣습니다.
              </p>
            )}
          </Panel>
        );
      })()}

      <Truncated shown={d.batches.length} cap={50} hint="" />
      <Panel title="배치별 원가">
        {d.batches.length === 0 ? (
          <Empty hint="생산에서 작업 지시를 발행하면 그 배치의 원가가 여기 잡힙니다">
            배치가 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            {/* 숫자 표 - 남는 폭을 모든 열에 고르게 (data-grow="0" · 사용자 2026-11-25 «표 너비도 다시 다듬자») */}
            <table className="qd-table qd-table--hangul" data-grow="0">
              <thead>
                <tr>
                  <th className="th">배치</th>
                  <th className="th">발행일</th>
                  <th className="th text-right">원재료</th>
                  <th className="th text-right">배치 단위 공정</th>
                  <th className="th text-right">제품 로트 단위 공정</th>
                  <th className="th text-right">공수</th>
                  <th className="th text-right">설비</th>
                  <th className="th text-right">합계</th>
                  <th className="th text-right">제품 로트</th>
                </tr>
              </thead>
              <tbody>
                {d.batches.map((b) => {
                  const mat = Number(b.raw_cost) + Number(b.pre_cut_cost) + Number(b.post_cut_cost);
                  const lab = Number(b.pre_cut_labour) + Number(b.post_cut_labour);
                  const eqp = Number(b.pre_cut_equip) + Number(b.post_cut_equip);
                  return (
                    <tr key={b.work_order_id}>
                      <td className="td font-mono font-semibold">{b.batch_no}</td>
                      <td className="td tnum text-muted">{fmtDate(b.issued_at)}</td>
                      <td className="td tnum text-right">{won(b.raw_cost)}</td>
                      <td className="td tnum text-right">{won(b.pre_cut_cost)}</td>
                      <td className="td tnum text-right">{won(b.post_cut_cost)}</td>
                      <td className="td tnum text-right">{lab ? won(lab) : ''}</td>
                      <td className="td tnum text-right">{eqp ? won(eqp) : ''}</td>
                      <td className="td tnum text-right font-semibold">{won(mat + lab + eqp)}</td>
                      <td className="td tnum text-right text-muted">{b.lot_count || ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Truncated shown={d.research.length} cap={50} hint="" />
      <Panel title="연구용 샘플" note="원" info="정식 원가 · 마진과 따로 셉니다">
        {d.research.length === 0 ? (
          <Empty hint="생산에서 용도를 «연구용 샘플» 로 발행한 배치의 생산 비용이 여기 잡힙니다">
            연구용 샘플 배치가 없습니다
          </Empty>
        ) : (
          <>
            <div className="qd-table-scroll">
              <table className="qd-table qd-table--hangul" data-grow="0">
                <thead>
                  <tr>
                    <th className="th">배치</th>
                    <th className="th">끝 공정</th>
                    <th className="th text-right">원재료</th>
                    <th className="th text-right">자재</th>
                    <th className="th text-right">공수</th>
                    <th className="th text-right">설비</th>
                    <th className="th text-right">합계</th>
                    <th className="th">제조번호 · 크기</th>
                  </tr>
                </thead>
                <tbody>
                  {d.research.map((r) => (
                    <tr key={r.work_order_id}>
                      <td className="td">
                        <span className="font-mono font-semibold">{r.batch_no}</span>
                        <span className="block text-xs text-muted">{fmtDate(r.issued_at)}</span>
                      </td>
                      <td className="td text-muted">{r.end_op ?? ''}</td>
                      <td className="td tnum text-right">{won(r.raw)}</td>
                      <td className="td tnum text-right">
                        {won(r.material)}
                        {r.unpriced > 0 && <span className="block text-xs text-warn">단가 없는 투입 {r.unpriced}건</span>}
                      </td>
                      <td className="td tnum text-right">{r.labour ? won(r.labour) : ''}</td>
                      <td className="td tnum text-right">{r.equip ? won(r.equip) : ''}</td>
                      <td className="td tnum text-right font-semibold">{won(r.raw + r.material + r.labour + r.equip)}</td>
                      <td className="td text-xs text-muted">{r.lots ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* 달 합계 - 발행한 달로 묶는다 */}
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
              {[...d.research.reduce((m, r) => m.set(r.month, (m.get(r.month) ?? 0) + r.raw + r.material + r.labour + r.equip),
                                     new Map<string, number>())]
                .map(([month, sum]) => (
                  <li key={month}>{month} 합계 <b className="tnum text-ink">{won(sum)}</b>원</li>
                ))}
            </ul>
          </>
        )}
      </Panel>

      <Truncated shown={d.lots.length} cap={100} hint="" />
      <Panel
        title="제품 로트별 원가"
        info="배치 공통분은 조각 면적에 비례해 나눕니다"
      >
        {d.lots.length === 0 ? (
          <Empty hint="재단에서 제조번호가 붙어야 배치 원가가 로트별로 나뉩니다">
            제품 로트가 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            {/* 숫자 표 - 형명 열만 넓어지지 않게 남는 폭을 고르게 (사용자 2026-11-25) */}
            <table className="qd-table qd-table--hangul" data-grow="0">
              <thead>
                <tr>
                  <th className="th">제조번호</th>
                  <th className="th">형명</th>
                  <th className="th">배치</th>
                  <th className="th text-right">생산 수량</th>
                  <th className="th text-right">배치 공통분</th>
                  <th className="th text-right">전용 자재</th>
                  <th className="th text-right">공수 · 설비</th>
                  <th className="th text-right">합계</th>
                  <th className="th text-right">개당</th>
                </tr>
              </thead>
              <tbody>
                {d.lots.map((l) => {
                  const conv = Number(l.shared_conv_cost) + Number(l.own_conv_cost);
                  const sum = Number(l.shared_cost) + Number(l.own_cost) + conv;
                  return (
                    <tr key={l.product_lot_id}>
                      <td className="td font-mono font-semibold">{l.lot_no}</td>
                      <td className="td">
                        <div className="text-sm">{l.item_name}</div>
                        <div className="font-mono text-xs text-faint">{l.item_code}</div>
                      </td>
                      <td className="td font-mono text-muted">{l.batch_no}</td>
                      <td className="td tnum text-right">{num(l.qty_produced)}</td>
                      <td className="td tnum text-right text-muted">{won(l.shared_cost)}</td>
                      <td className="td tnum text-right text-muted">{won(l.own_cost)}</td>
                      <td className="td tnum text-right text-muted">{conv ? won(conv) : ''}</td>
                      <td className="td tnum text-right font-semibold">{won(sum)}</td>
                      <td className="td tnum text-right">
                        {l.qty_produced ? won(sum / l.qty_produced) : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* 원가율 (0178). 판매 단가가 적힌 형명과 원가가 나온 형명을 나란히 */}
      {d.margin.length > 0 && (
      <Panel title="형명별 원가율" note="원 · VAT 별도">
        <div className="qd-table-scroll">
          <table className="qd-table qd-table--hangul">
            <thead>
              <tr>
                <th className="th">형명</th>
                <th className="th text-right">면적</th>
                <th className="th text-right">생산</th>
                <th className="th text-right">개당 원가</th>
                <th className="th text-right">cm² 당 원가</th>
                <th className="th text-right">판매 단가</th>
                <th className="th text-right">cm² 당 판매가</th>
                <th className="th text-right">원가율</th>
              </tr>
            </thead>
            <tbody>
              {d.margin.map((m) => {
                const area = Number(m.area) || 0;
                const cost = m.unit_cost == null ? null : Number(m.unit_cost);
                const price = m.price == null ? null : Number(m.price);
                const per = (v: number | null) => (v != null && area ? won(v / area) : '');
                return (
                  <tr key={m.code}>
                    <td className="td">
                      <div className="font-mono text-sm">{m.code}</div>
                      <div className="text-xs text-faint">{m.name}</div>
                    </td>
                    <td className="td tnum text-right text-muted">{area ? `${num(area)} cm²` : ''}</td>
                    <td className="td tnum text-right text-muted">{m.qty ? num(m.qty) : ''}</td>
                    <td className="td tnum text-right">{cost == null ? '' : won(cost)}</td>
                    <td className="td tnum text-right text-muted">{per(cost)}</td>
                    <td className="td tnum text-right">{price == null ? '' : won(price)}</td>
                    <td className="td tnum text-right text-muted">{per(price)}</td>
                    <td className="td tnum text-right font-semibold">
                      {cost != null && price ? `${(cost / price * 100).toFixed(1)}%` : ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <InfoLine>
          원가율은 개당 원가를 판매 단가로 나눈 값입니다. 판매 단가는 주문 줄 단가의 수량 가중 평균이고,
          원가는 지금까지 만든 그 형명 전체의 평균입니다. 멸균 위탁비는 들어 있지 않습니다.
        </InfoLine>
      </Panel>
      )}

      {/* 경영 현황의 «이번 달 자재 입고» 가 여기로 내린다 (UI/UX 검수 2026-11-11) */}
      <div id="cost-spend" className="scroll-mt-6">
      <Truncated shown={d.spend.length} cap={100} hint="" />
      <Panel title="자재 입고" note="발주 입고 · 매입 기준">
        {d.spend.length === 0 ? (
          <Empty hint="자재 입고 등록에 매입 단가를 함께 넣으면 달별로 쌓입니다">
            입고 기록이 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul">
              <thead>
                <tr>
                  <th className="th">월</th>
                  <th className="th qd-col-grow">품목</th>
                  <th className="th text-right">수량</th>
                  <th className="th text-right">금액</th>
                </tr>
              </thead>
              <tbody>
                {[...spendByMonth.entries()].map(([month, rows]) => (
                  // 조각에도 키가 있어야 한다. 없으면 월이 늘었을 때 React가
                  // 행을 잘못 이어 붙여 다른 달 금액이 섞여 보인다.
                  <React.Fragment key={month}>
                    {rows.map((s, i) => (
                      <tr key={`${month}-${s.item_code}`}>
                        {i === 0 && (
                          <td className="td tnum align-top font-semibold" rowSpan={rows.length + 1}>
                            {month.slice(0, 7)}
                          </td>
                        )}
                        <td className="td qd-col-grow">
                          <div className="text-sm">{s.item_name}</div>
                          <div className="font-mono text-xs text-faint">{s.item_code}</div>
                        </td>
                        <td className="td tnum text-right text-muted">{num(s.qty)}</td>
                        <td className="td tnum text-right">{won(s.amount)}</td>
                      </tr>
                    ))}
                    <tr key={`${month}-sum`}>
                      <th className="th text-right" colSpan={2}>{month.slice(0, 7)} 합계</th>
                      <td className="td tnum text-right font-semibold">
                        {won(rows.reduce((a, r) => a + Number(r.amount), 0))}
                      </td>
                    </tr>
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      </div>

      <section className="card py-4">
        <h3 className="text-xs font-semibold text-ink">계산 방식</h3>
        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-muted">
          <li>
            · <b className="text-ink">원재료</b>는 로트 단가 x 장입 수량입니다.
          </li>
          <li>
            · <b className="text-ink">배치 단위 공정 자재</b>는 원재료와 함께 배치 전체에 걸리므로
            제품 로트에 <b className="text-ink">조각 면적(형명 넓이 x 생산 수량)</b>에 비례해 나눕니다.
            경영 현황의 제품코드별 원가도 같은 몫입니다. 넓이를 모르는 형명이 섞인 배치는 생산 수량으로 나눕니다.
          </li>
          <li>
            · 공정 자재는 <b className="text-ink">반납을 뺀 양</b>으로 셉니다. 제조기록서 결과 칸 · 편철 표지와 같은 양입니다.
          </li>
          <li>
            · <b className="text-ink">제품 로트 단위 공정 자재</b>는 이미 로트별로 갈려 있어 그대로 붙습니다.
          </li>
          <li>
            · <b className="text-ink">폐기분은 제품 원가에 넣지 않습니다.</b> 재고 증감으로 빠진
            자재는 그 제품에 들어간 것이 아니기 때문입니다.
          </li>
        </ul>
      </section>
    </PageShell>
  );
}
