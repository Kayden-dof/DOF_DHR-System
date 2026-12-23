/* ---------------------------------------------------------------------------
   달별 흐름 그래프의 자료 (사용자 2026-12-23 · UI 디자인 감사 24)

   새로 세지 않는다. 경영 현황의 «달별» 표(v_board_period)와 «수입 · 지출» 표(v_board_money)가
   쓰는 값을 달로 맞추기만 한다 - 그래프와 표가 다른 숫자를 말하면 둘 다 못 믿는다.
--------------------------------------------------------------------------- */

export interface MonthPoint {
  /** 'YYYY-MM' */
  month: string;
  produced: number; shipped: number;
  revenue: number; spend: number;
  /** 생산이 없던 달은 불량률이 0 이 아니라 «없음» 이다 */
  scrapPct: number | null;
}

interface PeriodRow { bucket: string; produced: number; shipped: number; scrap_pct: string | null }
interface MoneyRow { month: string; revenue: string; spend: string }

/** ym 에서 n 달 뒤 (앞이면 음수) */
function shift(ym: string, n: number): string {
  const at = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`;
}

/**
 * 이번 달까지 이어진 달. 빈 달은 0 으로 채운다 - 빼면 간격이 거짓이 된다.
 * 기록이 있는 첫 달부터 그리되, 막대 한둘로 휑하지 않게 여섯 달은 둔다. 길어도 열두 달.
 */
export function monthFlow(periods: PeriodRow[], money: MoneyRow[], thisMonth: string): MonthPoint[] {
  const p = new Map(periods.map((r) => [r.bucket.slice(0, 7), r]));
  const m = new Map(money.map((r) => [r.month.slice(0, 7), r]));
  const span = Array.from({ length: 12 }, (_, i) => shift(thisMonth, i - 11));
  const has = (k: string) => {
    const a = p.get(k), b = m.get(k);
    return !!(a && (a.produced || a.shipped || a.scrap_pct !== null)) || !!(b && (Number(b.revenue) || Number(b.spend)));
  };
  const first = span.findIndex(has);
  if (first < 0) return [];
  return span.slice(Math.min(first, 6)).map((k) => {
    const a = p.get(k), b = m.get(k);
    return {
      month: k,
      produced: Number(a?.produced ?? 0), shipped: Number(a?.shipped ?? 0),
      revenue: Number(b?.revenue ?? 0), spend: Number(b?.spend ?? 0),
      scrapPct: a?.scrap_pct == null ? null : Number(a.scrap_pct),
    };
  });
}

/** 눈금 끝. 반으로 나눠도 똑떨어지는 수 (2·4·6·8·10 의 십의 배) */
export function niceMax(v: number, least = 2): number {
  const top = Math.max(v, least);
  const pow = 10 ** Math.floor(Math.log10(top));
  /* 소수 자리의 끝전(0.6000000000000001)을 떼어 낸다 */
  const step = [1, 2, 4, 6, 8, 10].find((s) => s * pow >= top * (1 - 1e-9)) ?? 10;
  return Number((step * pow).toPrecision(2));
}

/** 눈금에 적는 짧은 돈 - 만 · 억 */
export function shortWon(v: number): string {
  const f = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  return v >= 1e8 ? `${f(v / 1e8)}억` : v >= 1e4 ? `${f(v / 1e4)}만` : f(v);
}
