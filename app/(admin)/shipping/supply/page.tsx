import Link from 'next/link';
import { requireUser, blocksScreen } from '@/lib/session';
import Denied from '@/components/denied';
import { withUser } from '@/lib/db';
import { PageShell } from '@/components/shell';
import { SubNav } from '../../nav';
import { SHIPPING_NAV } from '../../sections';
import { Panel, Empty } from '@/components/ui';
import { fmtDate, num } from '@/lib/fmt';
import { todayKST } from '@/lib/kst';
import { supplyMonth, shiftMonth, SUPPLY_SQL, type SupplyRow } from '@/lib/supply-ledger';

export const dynamic = 'force-dynamic';
export const metadata = { title: '공급내역' };

/*
 * 공급내역 - 한 달 동안 출고한 제품을 보기만 한다 (사용자 2026-12-07 «볼수있는 정도의 기능이면 충분»).
 * 무엇을 공급으로 세는지는 lib/supply-ledger.ts 머리말. 저장 단추가 없다.
 */
export default async function SupplyPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  if (blocksScreen(user, '/shipping/supply')) return <Denied what="이 화면" need="생산관리자 또는 시스템관리자" />;

  const sp = await searchParams;
  const { month, from, to } = supplyMonth(sp.m, todayKST());
  const rows = await withUser(user, (db) => db.rows<SupplyRow>(SUPPLY_SQL, [from, to]));
  const total = rows.reduce((s, r) => s + r.qty, 0);
  const [y, mo] = month.split('-');

  return (
    <PageShell
      section="수주 · 출하"
      title="공급내역"
      lede="고른 달에 출고한 제품입니다. 요청 대장 인계 · 불량 · 멸균 위탁은 공급이 아니라 넣지 않습니다."
      nav={<SubNav items={SHIPPING_NAV} />}
    >
      <form className="flex flex-wrap items-center gap-2" method="get">
        <Link href={`?m=${shiftMonth(month, -1)}`} className="btn-ghost">지난달</Link>
        <label className="sr-only" htmlFor="supply-m">달</label>
        <input id="supply-m" type="month" name="m" defaultValue={month} className="input w-auto" />
        <button type="submit" className="btn">보기</button>
        <Link href={`?m=${shiftMonth(month, 1)}`} className="btn-ghost">다음 달</Link>
      </form>

      <Panel title={`${y}년 ${Number(mo)}월`} note={`${num(rows.length)}건 · ${num(total)}개`}>
        {rows.length === 0 ? (
          <Empty>이 달에 출고한 제품이 없습니다</Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="2">
              <thead>
                <tr>
                  <th className="th">공급일자</th>
                  <th className="th">공급받은 곳</th>
                  <th className="th">모델 (형명)</th>
                  <th className="th">표준코드</th>
                  <th className="th">제조번호</th>
                  <th className="th">제조일</th>
                  <th className="th">사용기한</th>
                  <th className="th text-right">수량</th>
                  <th className="th">구분</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td className="td tnum">{fmtDate(r.supplied_on)}</td>
                    <td className="td">
                      <div className="text-sm">{r.customer_name}</div>
                      {r.po && <div className="font-mono text-xs text-faint">{r.po}</div>}
                    </td>
                    <td className="td">
                      <div className="text-sm">{r.item_name}</div>
                      <div className="font-mono text-xs text-faint">{r.item_code}</div>
                    </td>
                    <td className="td font-mono text-sm">{r.udi_di ?? <span className="text-faint">없음</span>}</td>
                    <td className="td font-mono font-semibold">{r.lot_no}</td>
                    <td className="td tnum">{r.manufactured_on ? fmtDate(r.manufactured_on) : ''}</td>
                    <td className="td tnum">{r.expiry_date ? fmtDate(r.expiry_date) : ''}</td>
                    <td className="td tnum text-right">{num(r.qty)}</td>
                    <td className="td text-sm">출고</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </PageShell>
  );
}
