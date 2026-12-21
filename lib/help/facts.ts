/* ---------------------------------------------------------------------------
   질문창 숫자 질문 - DB 가 먼저 센다 (사용자 2026-12-10 «DB 먼저 확인해서 답을 하고
   그다음 그 답이 아니라고 할때 AI 로 판단을 해보는 형태로»)

   «이번 달에 몇 배치나 만들었지» 처럼 기간과 숫자를 함께 물으면 바깥 AI 를 부르지
   않고 여기서 세어 바로 답한다. 값이 들지 않고, 숫자는 화면과 같은 자리에서 센다
   (경영 현황의 v_board_period · v_board_money 와 같은 셈). 묻는 사람이 «원하는 답이
   아닙니다» 를 누르면 그때 AI 가 이 답을 앞선 말로 받아 다시 판단한다 (route.ts).

   ── 알아듣는 것 ──────────────────────────────────────────────────────────
   기간 낱말 하나 + 대상 낱말 + 숫자를 묻는 말. 셋이 다 있어야 한다. «어디서 · 어떻게 ·
   왜» 처럼 쓰는 법을 묻는 말이 있으면 손대지 않는다 - 화면 안내는 AI 몫이다.

   ── 누구에게 ──────────────────────────────────────────────────────────────
   숫자는 그 사람이 지금 앉은 역할로 여는 화면의 것만 답한다. 배치는 작업 지시
   (/production), 생산 · 출고 · 부적합은 경영 현황(/board). 하나도 못 열면 답하지 않고
   AI 로 넘긴다 (작업자는 늘 그렇다).

   test 에서도 읽으므로 상대 경로 .ts 로만 끌어온다.
--------------------------------------------------------------------------- */

import { normQ } from './gate.ts';

export type PeriodKey = 'today' | 'yesterday' | 'week' | 'lastweek' | 'month' | 'lastmonth' | 'year' | `m${number}`;
export type Metric = 'batch' | 'made' | 'ship' | 'nc';

export interface NumQuestion { period: PeriodKey; metrics: Metric[] }

/* 기간 낱말. 빈칸을 걷어 낸 글(normQ)에 맞춘다 */
const PERIODS: [PeriodKey, RegExp][] = [
  ['lastweek',  /지난주|저번주|전주/],
  ['lastmonth', /지난달|저번달|전월|지난월/],
  ['yesterday', /어제|전일/],
  ['today',     /오늘|금일/],
  ['week',      /이번주|금주/],
  ['month',     /이번달|이달|금월|당월|이번월/],
  ['year',      /올해|금년|이번년도|올한해/],
];

const METRICS: [Metric, RegExp][] = [
  ['batch', /배치|작업지시|작지/],
  ['made',  /생산|제조|만들|만든|만듦/],
  ['ship',  /출고|출하|매출|나간|내보낸/],
  ['nc',    /불량|특채|재작업|부적합/],
];

/** 숫자를 묻는 말 */
const ASKS_NUMBER = /몇|얼마|개수|건수|수량|합계|총|실적|생산량|출고량|불량률|현황|숫자|배치수|알려/;

/** 쓰는 법을 묻는 말 - 이것이 있으면 AI 로 */
const ASKS_HOW = /어디|어떻게|방법|하는법|하려면|왜|안돼|안되|안됨|등록|입력|적어|적나|적는|고치|지우|취소하/;

/** 숫자 질문이면 기간과 대상을 돌려준다. 아니면 null */
export function readNumberQuestion(question: string): NumQuestion | null {
  const q = normQ(question);
  if (!q || q.length > 120) return null;
  if (ASKS_HOW.test(q) || !ASKS_NUMBER.test(q)) return null;

  /* 기간: 글에서 먼저 나온 것. «11월» 처럼 달 이름도 받는다 */
  let period: PeriodKey | null = null;
  let at = Infinity;
  for (const [key, re] of PERIODS) {
    const m = re.exec(q);
    if (m && m.index < at) { period = key; at = m.index; }
  }
  const mm = /(?:^|[^0-9])(1[0-2]|0?[1-9])월/.exec(q);
  if (mm && mm.index < at) { period = `m${Number(mm[1])}`; at = mm.index; }
  if (!period) return null;

  const hits = METRICS.filter(([, re]) => re.test(q)).map(([k]) => k);
  /* «몇 배치 만들었어» 의 «만들» 은 배치를 묻는 말이다. 생산 개수는 따로 물을 때만 */
  const metrics = hits.includes('batch') && hits.includes('made') && !/생산량|생산개수|몇개|개수/.test(q)
    ? hits.filter((k) => k !== 'made')
    : hits;
  return metrics.length ? { period, metrics } : null;
}

/* ---------------------------------------------------------------------------
   기간 → 날짜 (한국 날짜). 주는 월요일에 시작한다 (경영 현황과 같다)
--------------------------------------------------------------------------- */

export interface Range { from: string; to: string; label: string }

const iso = (d: Date) => d.toISOString().slice(0, 10);
/* 날짜는 «12-01» 로 줄인다. 해가 다르면 해를 붙인다 */
const mdOf = (year: string) => (s: string) => (s.slice(0, 4) === year ? `${s.slice(5, 7)}-${s.slice(8, 10)}` : s);

export function periodRange(p: PeriodKey, today: string): Range {
  const t = new Date(`${today}T00:00:00Z`);
  const md = mdOf(today.slice(0, 4));
  const day = (n: number) => { const d = new Date(t); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const monday = -((t.getUTCDay() + 6) % 7);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const first = (yy: number, mo: number) => iso(new Date(Date.UTC(yy, mo, 1)));
  const last = (yy: number, mo: number) => iso(new Date(Date.UTC(yy, mo + 1, 0)));
  const span = (label: string, from: string, to: string): Range =>
    ({ from, to, label: from === to ? `${label}(${md(from)})` : `${label}(${md(from)} ~ ${md(to)})` });

  switch (p) {
    case 'today':     return span('오늘', today, today);
    case 'yesterday': return span('어제', day(-1), day(-1));
    case 'week':      return span('이번 주', day(monday), today);
    case 'lastweek':  return span('지난주', day(monday - 7), day(monday - 1));
    case 'month':     return span('이번 달', first(y, m), today);
    case 'lastmonth': return span('지난달', first(y, m - 1), last(y, m - 1));
    case 'year':      return span('올해', first(y, 0), today);
    default: {
      /* «11월» - 올해 그 달. 아직 안 온 달이면 지난해 그 달 */
      const mo = Number(p.slice(1)) - 1;
      const yy = mo > m ? y - 1 : y;
      const to = yy === y && mo === m ? today : last(yy, mo);
      return span(`${yy === y ? '' : `${yy}년 `}${mo + 1}월`, first(yy, mo), to);
    }
  }
}

/* ---------------------------------------------------------------------------
   세기
--------------------------------------------------------------------------- */

/** 읽기만 한다. 앱의 db 와 시험 틀이 같은 모양이다 */
export interface Reader { rows<T>(sql: string, params?: unknown[]): Promise<T[]> }

const n0 = (v: unknown) => Number(v ?? 0) || 0;
const num = (v: number) => v.toLocaleString('ko-KR');

const STATUS_ORDER: [string, string][] = [
  ['ISSUED', '발행'], ['IN_PROCESS', '진행 중'], ['CUT', '재단 완료'], ['DONE', '종료'],
];

async function batchText(db: Reader, r: Range): Promise<string> {
  /* 연구용 배치는 수에 넣지 않되 몇 건인지는 밝힌다 - «한 건 만들었는데 없다고?» 를 막는다 (12-10 운영 확인) */
  const rows = await db.rows<{ status: string; rs: boolean; n: number }>(
    `select wo.status::text as status, wo_is_research(wo.id) as rs, count(*)::int as n
       from work_order wo
      where wo.status <> 'CANCELLED'
        and (timezone('Asia/Seoul', wo.issued_at))::date between $1::date and $2::date
      group by 1, 2`, [r.from, r.to]);
  const by = new Map<string, number>();
  let research = 0;
  for (const x of rows) {
    if (x.rs) research += n0(x.n);
    else by.set(x.status, (by.get(x.status) ?? 0) + n0(x.n));
  }
  const total = [...by.values()].reduce((a, b) => a + b, 0);
  const parts = STATUS_ORDER.filter(([k]) => by.get(k)).map(([k, label]) => `${label} ${by.get(k)}`);
  const head = total
    ? `${r.label} 발행한 배치는 ${num(total)}건입니다 (${parts.join(' · ')}).`
    : `${r.label} 발행한 배치는 없습니다.`;
  const rs = research ? ` 연구용 배치 ${num(research)}건은 이 수에 넣지 않았습니다.` : '';
  return `${head}${rs} 발행일 기준이며 취소한 배치는 뺐습니다. [생산 › 작업 지시](/production)`;
}

interface PeriodSum {
  lots: number; produced: number; sampled: number; shipped: number;
  rework: number; concession: number; scrap: number;
  /* 재단 전 공정 중 부적합 - 장 단위, 배치 발행일 기준 (경영 현황과 같은 뷰 · 전수 감사 D-05) */
  sheet_scrap: number; sheet_rework: number;
}

async function periodSum(db: Reader, r: Range): Promise<PeriodSum> {
  const [s] = await db.rows<PeriodSum>(
    `select coalesce(sum(lots), 0)::int as lots, coalesce(sum(produced), 0)::int as produced,
            coalesce(sum(sampled), 0)::int as sampled, coalesce(sum(shipped), 0)::int as shipped,
            coalesce(sum(rework), 0)::int as rework, coalesce(sum(concession), 0)::int as concession,
            coalesce(sum(scrap), 0)::int as scrap,
            coalesce(sum(sheet_scrap), 0)::int as sheet_scrap, coalesce(sum(sheet_rework), 0)::int as sheet_rework
       from v_board_period
      where period = 'day' and bucket between $1::date and $2::date`, [r.from, r.to]);
  return s;
}

async function shipMoney(db: Reader, r: Range): Promise<{ won: number; unpriced: number }> {
  /* v_board_money 와 같은 셈 - 출고 한 건마다 주문 줄 단가(무상분 뺌) */
  const [s] = await db.rows<{ won: string | null; unpriced: number }>(
    `select round(sum(sh.qty * l.unit_price * (l.qty - l.free_qty) / l.qty))::text as won,
            coalesce(sum(sh.qty) filter (where l.unit_price is null), 0)::int as unpriced
       from shipment sh
       left join sales_order_line l on l.id = sh.sales_order_line_id
      where sh.shipped_at between $1::date and $2::date`, [r.from, r.to]);
  return { won: n0(s?.won), unpriced: n0(s?.unpriced) };
}

/* 요청 대장으로 넘긴 샘플 - 출고가 아니다. 인계일 기준 · 취소한 것은 뺀다 (v_board_money 0213 과 같은 규칙 · D-05) */
async function handedQty(db: Reader, r: Range): Promise<number> {
  const [s] = await db.rows<{ qty: number }>(
    `select coalesce(sum(qty), 0)::int as qty from request_handover
      where cancelled_at is null and handed_on between $1::date and $2::date`, [r.from, r.to]);
  return n0(s?.qty);
}

const BOARD = '[경영 › 경영 현황](/board)';

/**
 * 숫자 질문에 DB 로 답한다. 답할 수 없으면 null - 그때는 AI 로 간다.
 * can 은 화면 틀과 같은 canOpen (지금 앉은 역할 · 계정별 배정).
 */
export async function answerFromDb(
  db: Reader, question: string, today: string, can: (path: string) => boolean,
): Promise<string | null> {
  const nq = readNumberQuestion(question);
  if (!nq) return null;
  const metrics = nq.metrics.filter((k) => (k === 'batch' ? can('/production') : can('/board')));
  if (!metrics.length) return null;

  const r = periodRange(nq.period, today);
  const out: string[] = [];
  const sum = metrics.some((k) => k !== 'batch') ? await periodSum(db, r) : null;

  for (const k of metrics) {
    if (k === 'batch') out.push(await batchText(db, r));
    if (k === 'made' && sum) {
      out.push(sum.lots
        ? `${r.label} 생산은 ${num(sum.produced)}개입니다 (제조번호 ${num(sum.lots)}건${sum.sampled ? ` · 샘플 ${num(sum.sampled)}개` : ''}). 제조일 기준이며 연구용은 뺐습니다. ${BOARD}`
        : `${r.label} 생산은 없습니다. 제조일 기준이며 연구용은 뺐습니다. ${BOARD}`);
    }
    if (k === 'ship' && sum) {
      const handed = await handedQty(db, r);
      const hand = handed ? ` 샘플 인계 ${num(handed)}개는 출고가 아니라 이 수에 넣지 않았습니다.` : '';
      if (!sum.shipped) out.push(`${r.label} 출고는 없습니다.${hand} ${BOARD}`);
      else {
        const m = await shipMoney(db, r);
        const money = m.won ? ` · ${num(m.won)}원` : '';
        const unpriced = m.unpriced ? ` 단가가 없는 ${num(m.unpriced)}개는 금액에 들지 않았습니다.` : '';
        out.push(`${r.label} 출고는 ${num(sum.shipped)}개${money}입니다. 출고일 기준이며 금액은 주문 줄 단가(무상분 뺌)로 셉니다.${unpriced}${hand} ${BOARD}`);
      }
    }
    if (k === 'nc' && sum) {
      const any = sum.scrap || sum.concession || sum.rework;
      const wip = sum.sheet_scrap || sum.sheet_rework
        ? ` 공정 중 부적합은 폐기 ${num(sum.sheet_scrap)}장 · 재작업 ${num(sum.sheet_rework)}장입니다(배치 발행일 기준).`
        : '';
      out.push(any
        ? `${r.label} 부적합은 불량 ${num(sum.scrap)}개 · 특채 ${num(sum.concession)}개 · 재작업 ${num(sum.rework)}개입니다. 제조일 기준입니다.${wip} ${BOARD}`
        : `${r.label} 제품 부적합(불량 · 특채 · 재작업)은 없습니다. 제조일 기준입니다.${wip} ${BOARD}`);
    }
  }
  /* 같은 화면 링크는 한 번만 - 마지막 것만 남긴다 */
  const once = out.map((line, i) => (out.slice(i + 1).some((l) => l.endsWith(BOARD)) && line.endsWith(BOARD)
    ? line.slice(0, -BOARD.length).trimEnd() : line));
  return once.join('\n');
}
