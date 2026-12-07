/* ---------------------------------------------------------------------------
   공급내역 - 한 달 동안 밖으로 나간 제품을 보기만 한다 (사용자 2026-12-07)

   의료기기 공급내역 보고(별지 제48호의2서식) 엑셀을 만들려다 줄였다. 사용자 «필요 없을거 같아. … 볼수있는 정도의
   기능이면 충분하지않을까?» - 보고는 생산팀 몫이 아니고, 담당 부서가 필요할 때 이 표를 보고 옮겨 적으면 된다.
   그래서 서식 칸(영업형태 · 공급형태 · 허가번호 · 분류번호 · 포장단위 · 요양기관기호)을 새로 받지 않는다.

     공급으로 세는 것   출고(shipment)만. 출고는 지우면 줄이 사라지므로(잘못 적은 출고) 남은 줄이 곧 공급이다.
     세지 않는 것       요청 대장 인계(request_handover) - 회사 안 부서에 건넨 것이라 공급이 아니다.
                        불량 · 폐기 · 멸균 위탁 - 밖으로 판 것이 아니다. 반품은 이 시스템이 적지 않는다.
     달                 출고일(shipped_at · date)이 그 달 1일 이상 다음 달 1일 미만. 출고일은 사람이 적은 날짜라 시간대 셈이 없다.
     표준코드           형명(item.udi_di · 0158) 에 적힌 값 그대로. 비어 있으면 비어 보인다.

   'use client' 가 아니다 - 서버 화면과 시험이 함께 쓴다.
--------------------------------------------------------------------------- */

/** «YYYY-MM» 을 고르고 [그 달 1일, 다음 달 1일) 을 준다. 틀린 값이면 오늘(KST) 달 */
export function supplyMonth(m: string | undefined | null, todayKst: string): { month: string; from: string; to: string } {
  const month = m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : todayKst.slice(0, 7);
  const [y, mo] = month.split('-').map(Number);
  const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  return { month, from: `${month}-01`, to: `${next}-01` };
}

/** 앞뒤 달 (이동 단추) */
export function shiftMonth(month: string, by: number): string {
  const [y, mo] = month.split('-').map(Number);
  const k = y * 12 + (mo - 1) + by;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`;
}

export interface SupplyRow {
  supplied_on: string; customer_name: string; po: string | null;
  item_code: string; item_name: string; udi_di: string | null;
  lot_no: string; manufactured_on: string | null; expiry_date: string | null; qty: number;
}

/** $1 = 그 달 1일, $2 = 다음 달 1일 */
export const SUPPLY_SQL = `
  select to_char(sh.shipped_at, 'YYYY-MM-DD') as supplied_on, sh.customer_name, o.customer_po_no as po,
         i.code as item_code, i.name as item_name, i.udi_di,
         pl.lot_no, to_char(pl.manufactured_on, 'YYYY-MM-DD') as manufactured_on,
         to_char(pl.expiry_date, 'YYYY-MM-DD') as expiry_date, sh.qty::int as qty
    from shipment sh
    join product_lot pl on pl.id = sh.product_lot_id
    join item i on i.id = pl.item_id
    left join sales_order_line sl on sl.id = sh.sales_order_line_id
    left join sales_order o on o.id = sl.sales_order_id
   where sh.shipped_at >= $1::date and sh.shipped_at < $2::date
   order by sh.shipped_at, sh.customer_name, i.code, pl.lot_no`;
