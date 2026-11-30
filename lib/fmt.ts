/* 표시 시각은 전부 Asia/Seoul로 고정한다. 채번이 KST 기준이라 (§4.10 구현),
   화면이 브라우저 시간대를 따라가면 감사기록 시각과 로트번호 날짜가 어긋나 보인다. */
const TZ = 'Asia/Seoul';

const DATETIME = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hour12: false,
});

const DATE = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
});

/* 오늘 안의 일이라 날짜가 이미 문맥에 있는 자리. 시:분까지만 쓴다 */
const TIME = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false,
});

/* sv-SE 로캘은 ISO 형식(YYYY-MM-DD HH:mm:ss)을 그대로 준다. 파싱해서 다시
   조립할 필요가 없다. */

export function fmtDateTime(v: Date | string | null | undefined): string {
  if (!v) return '';
  return DATETIME.format(new Date(v));
}

export function fmtDate(v: Date | string | null | undefined): string {
  if (!v) return '';
  return DATE.format(new Date(v));
}

export function fmtTime(v: Date | string | null | undefined): string {
  if (!v) return '';
  return TIME.format(new Date(v));
}

export function shortId(v: string | null | undefined): string {
  return v ? v.slice(0, 8) : '';
}

/*
 * 화학식의 숫자를 아래첨자로 (사용자 2026-11-25 «H2O2 표기 저거 맞아?? 2는 아래첨자»). 제품표준서의 공정
 * 이름은 «H2O2 처리» 로 적혀 있고 회사 양식은 H₂O₂ 다. 이름을 고치면 표준서 대조가 풀리고 나간 종이의
 * 자료 식별자가 흔들리므로, 저장된 값은 두고 화면 · 종이에 낼 때만 바꾼다. 아는 식만, 낱말 단위로 -
 * 코드(DX2401 · WS-DX2401-04)는 건드리지 않는다.
 */
const SUB = '₀₁₂₃₄₅₆₇₈₉';
const FORMULA = /(?<![A-Za-z0-9])(H2O2|H2O|CO2|O2|N2|NaHCO3|H2SO4|Na2CO3|CaCl2|MgCl2)(?![A-Za-z0-9])/g;
export function chem(v: string | null | undefined): string {
  return (v ?? '').replace(FORMULA, (f) => f.replace(/\d/g, (d) => SUB[Number(d)]));
}

/*
 * 수량 · 금액 같은 숫자를 화면에 낼 때 (사용자 2026-11-26 «천 단위 , 표기 필요»).
 * DB 의 numeric 은 글자로 오므로 Number() 로 바꿔 그대로 찍던 자리가 많았다 - «5000 EA».
 * 천 단위 쉼표를 넣고, 소수는 있는 만큼만(끝의 0 없이, 여섯 자리까지) 쓴다. 비면 빈 글자.
 * 입력칸의 값(value · max · min)에는 쓰지 않는다 - 쉼표가 든 글자는 숫자 칸이 받지 않는다.
 */
export function num(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return n.toLocaleString('ko-KR', { maximumFractionDigits: 6 });
}

/* 원료 두께 구간 코드를 사람이 읽는 말로. 0510 → 0.5~1.0mm (자재 › 소요 · 부족 · 수주의 모자라는 자재) */
export function bandLabel(band: string | null | undefined): string {
  if (!band) return '구간 미정';
  if (/^\d{4}$/.test(band)) {
    const a = Number(band.slice(0, 2)) / 10, b = Number(band.slice(2)) / 10;
    return `${a.toFixed(1)}~${b.toFixed(1)}mm`;
  }
  return band;
}
