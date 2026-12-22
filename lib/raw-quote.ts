/* ---------------------------------------------------------------------------
   돼지진피(RM-006) 견적 단가 - 경영 «원가» 가 읽는다

   사용자 2026-12-16 «Porcine Dermis Kg 당 $896.10 - 원재료 단가다.. 경영화면에 반영해줘.
   저게 kg 당 단가고 +@ 금액으로 관세랑 운송비 같은게 있긴할거라».

   근거 (처음): Collagen Solutions 견적서 QUO-DOF-04072025 (2025-04-16, Ex-Works) - 2026-12-22 실제 발주서로 바뀜 (아래)
     Porcine Dermis 20x20 cm 1.5~2 mm (Dermis)                    6 kg  US$896.10/kg
     Porcine Dermis 20x20 cm 2~2.5 mm (Dermis + Subcutaneous Fat)  4 kg  US$896.10/kg
     Packaging / datalogger / solutions                              1    US$450.00 (한 번 보낼 때)
     Air Freight                                                     1    TBD
     Total Ex-Works                                                       US$9,411 + freight

   첫 공급 전이라 실제 입고 로트 단가가 없다. 배치 원가(v_batch_cost)는 지금처럼 로트 단가 x 장입 장수로만
   셈하고, 이 값은 «견적 기준» 으로 따로 보여 준다 - 실제 원가와 섞지 않는다.

   모르는 것은 null 로 둔다 (0 으로 두면 «없음» 으로 읽힌다).
     freightUsd  항공 운송비. 견적서에 TBD. 부킹해야 안다
     dutyPct     관세율. 품목분류(HS) · 원산지 증명(FTA) 에 따라 다르다. 관세는 CIF(물품 + 포장 + 운송) 기준
     clearKrw    통관 · 국내 운송 · 수수료 같은 원화 부대비용
   부가세(10%)는 매입세액으로 돌려받으므로 원가에 넣지 않는다 (화면의 다른 금액도 VAT 별도).

   장당 · cm² 당 값. 진피는 kg 으로 사고 장으로 쓴다(RM-006 사용 단위 = 장). 첫 입고 PO-260923-01 이
   5 kg = 63장이었다 (사용자 2026-12-16) - 장당 5000 ÷ 63 ≈ 79.4 g. 두께별로 따로 잰 값은 아직 없어 두 줄에 같이 쓴다.
   sheetGram 이 비면 20 x 20 cm x 두께 가운데 값 x 밀도(가정)로 어림한다.
--------------------------------------------------------------------------- */

export interface RawQuoteLine {
  spec: string;
  kg: number;
  /** 두께 mm (범위) */
  mm: [number, number];
  /** 잰 장당 무게 g. 비면 두께 x 밀도로 추정 */
  sheetGram: number | null;
}

export interface RawQuote {
  item: string;
  supplier: string;
  /** 근거 문서의 이름 (견적 · 발주서) */
  docKind: string;
  quoteNo: string;
  quotedOn: string;
  usdPerKg: number;
  packagingUsd: number;
  freightUsd: number | null;
  dutyPct: number | null;
  clearKrw: number | null;
  /** 원/달러 */
  fx: number;
  fxNote: string;
  sheetCm: [number, number];
  /** g/cm³. 장당 무게를 잰 적이 없을 때만 쓴다 */
  density: number;
  lines: RawQuoteLine[];
}

/** 첫 입고 실측 장당 무게 g (PO-260923-01 · 5 kg = 63장) */
export const FIRST_LOT_GRAM = 5000 / 63;
/** 실측의 출처 - 화면이 함께 적는다 */
export const FIRST_LOT_NOTE = '첫 입고 PO-260923-01 실측 5 kg = 63장';

/*
 * 2026-12-22 사용자 «응 바꿔주세요» - 2025 Collagen Solutions 견적(US$896.10/kg, 20 x 20 cm) 대신 실제로 산
 * 발주서로 바꾼다: Evergen PO No. QUO-DOF-09302026 (2026-10-10, 구매 명의 덕산하이켐, DAP · T/T 선불)
 *   Porcine Dermis 25 x 25 cm 0.5~1 mm (Dermis)  5 kg x US$985.71 = US$4,928.55
 *   Data logger · packaging                          US$450
 *   합계                                              US$5,378.55
 * 운송비 · 관세 · 통관비는 발주서에 없다 (사용자 «관세와 통관비는 빠져있어 운송비도»). 송금 원화를 몰라 2026-09 평균
 * 환율로 어림한다 - DHR 발주 PO-260923-01 의 발주서 금액 7,313,214원과 같은 셈.
 */
export const RM006_QUOTE: RawQuote = {
  item: 'RM-006',
  supplier: 'Evergen',
  docKind: '발주서',
  quoteNo: 'QUO-DOF-09302026',
  quotedOn: '2026-10-10',
  usdPerKg: 985.71,
  packagingUsd: 450,
  freightUsd: null,
  dutyPct: null,
  clearKrw: null,
  fx: 1359.7,
  fxNote: '2026-09 평균 (하나은행, 송금 원화 모름)',
  sheetCm: [25, 25],
  density: 1.1,
  lines: [
    { spec: '0.5~1 mm · 진피', kg: 5, mm: [0.5, 1], sheetGram: FIRST_LOT_GRAM },
  ],
};

export interface RawQuoteLineCost {
  spec: string;
  kg: number;
  goodsUsd: number;
  sheetGram: number;
  /** 장당 무게를 잰 값이 아니라 두께 x 밀도로 셈했다 */
  estimated: boolean;
  /** 이 kg 으로 나오는 장 수 (어림) */
  sheets: number;
  krwPerSheet: number;
  krwPerCm2: number;
}

export interface RawQuoteCost {
  kg: number;
  goodsUsd: number;
  /** 물품 + 포장 + (아는 경우) 운송 */
  knownUsd: number;
  dutyKrw: number | null;
  /** 지금 아는 것만 더한 원화 합계 */
  knownKrw: number;
  krwPerKg: number;
  /** 물품 값만의 kg 당 원화 (견적 단가 x 환율) */
  goodsKrwPerKg: number;
  /** 아직 모르는 항목. 비어 있으면 다 안다 */
  missing: string[];
  lines: RawQuoteLineCost[];
}

export function rawQuoteCost(q: RawQuote): RawQuoteCost {
  const kg = q.lines.reduce((a, l) => a + l.kg, 0);
  const goodsUsd = q.lines.reduce((a, l) => a + l.kg * q.usdPerKg, 0);
  const knownUsd = goodsUsd + q.packagingUsd + (q.freightUsd ?? 0);
  // 관세는 운송비까지 든 CIF 에 매긴다. 운송비를 모르면 관세도 모른다
  const dutyKrw = q.dutyPct == null || q.freightUsd == null ? null : knownUsd * q.fx * q.dutyPct / 100;
  const knownKrw = knownUsd * q.fx + (dutyKrw ?? 0) + (q.clearKrw ?? 0);
  const krwPerKg = kg ? knownKrw / kg : 0;
  const missing = [
    q.freightUsd == null && '항공 운송비',
    q.dutyPct == null && '관세',
    q.clearKrw == null && '통관 · 국내 운송',
  ].filter((s): s is string => !!s);
  const area = q.sheetCm[0] * q.sheetCm[1];
  const lines = q.lines.map((l) => {
    const est = l.sheetGram == null;
    const g = l.sheetGram ?? area * ((l.mm[0] + l.mm[1]) / 2 / 10) * q.density;
    const krwPerSheet = krwPerKg * g / 1000;
    return {
      spec: l.spec, kg: l.kg, goodsUsd: l.kg * q.usdPerKg,
      sheetGram: g, estimated: est,
      sheets: g ? Math.floor(l.kg * 1000 / g) : 0,
      krwPerSheet, krwPerCm2: area ? krwPerSheet / area : 0,
    };
  });
  return { kg, goodsUsd, knownUsd, dutyKrw, knownKrw, krwPerKg, goodsKrwPerKg: q.usdPerKg * q.fx, missing, lines };
}
