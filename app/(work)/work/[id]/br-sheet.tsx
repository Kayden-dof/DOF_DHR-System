'use client';

/* ---------------------------------------------------------------------------
   제조기록서 칸 적기 (0132 · 사용자 2026-11-10) · 기록서 중심 화면 (2026-11-11)

   "지금 제조기록서 상에 체크와 적어야 하는 부분들은 모두 생산자가 체크 하거나
   기록 할수 있도록 작업기록지에 기능 구현해줄것"

   "작업 시작하면 제조기록서가 바로 뜨고 거기에서 장비 시약 이런게 다 입력 가능한
   형태로 … 해당 공정에 미리 배치된 설비나 자재만 팝업에 뜰수 있도록 해주고, 만약
   기록에 없는경우라면 버튼 한번 더 눌러서 전체 리스트가 나오게끔"

   종이 제조기록서와 같은 모양을 그대로 보이고, 적어야 하는 칸을 누르면 그 칸에
   맞는 입력이 아래에 뜬다. 현장에는 키보드가 없다 - 고르기는 큰 단추, 수치는
   숫자판, 시각은 "지금" 단추로 찍는다. 적은 값은 바로 저장되고 종이에 파란
   글씨로 찍힌다. 일차를 마감하면 더 바뀌지 않는다 (DB 가 막는다).

     기기번호 칸      그 공정에 걸린 설비를 고른다 (여럿). 없으면 «전체 설비 보기»
     부여로트번호 칸  그 자재의 로트를 고르고 양을 적는다. 없으면 «전체 자재 로트 보기»
                      별첨에서는 로트 번호를 적기만 한다 (lib/br-form FieldKind lotno)
     아래 막대        빈 칸 수 · 닫기 · 공정 마감
     머리의 양식 줄   한 공정에 양식이 둘 이상이면 (본 기록서 + 별첨, 2026-11-12) 고른다

   판정하지 않는다 - 허용범위 밖이어도 적힌 대로 둔다 (§1).
--------------------------------------------------------------------------- */
import { Fragment, useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { FormBody } from '@/components/print-frame';
import NumPad from '@/components/num-pad';
import type { FormCell, SolutionCheckRow } from '@/lib/br-form';
import { blankCount, blankTokens, optionBlank, pairSep } from '@/lib/br-text';   // 칸 글 도우미만 (C-13)
import type { BrSheet, BrFormTab } from '@/lib/br-sheet';
import { Tag } from '@/components/ui';
import { daysUntilKST, todayKST } from '@/lib/kst';
import { fmtDate, num } from '@/lib/fmt';
import { isNoExpiry } from '@/lib/equipment-check';
import { loadBrSheet, saveBrEntry, setRecordEquipment, issueFromSheet, issueAsWritten } from '../actions';
import { ChangeNote } from '@/components/change-note';
import { InfoTip, InfoLine } from '@/components/info-tip';
import { guard, NET_FAIL, OfflineBanner, RetryContext, SaveBadge, SaveError, useFadeSaved, type SaveState } from './save-guard';

const PX = 4 / 3; // 1pt = 4/3 px

const hhmm = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const ymd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const mmdd = (iso: string) => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}` : '');
const isoOf = (mmddText: string, base: string) =>
  mmddText ? `${base.slice(0, 4)}-${mmddText.slice(0, 2)}-${mmddText.slice(3, 5)}` : '';
/* 자재 이름 맞대기 (lib/br-form 의 sameThing 과 같은 규칙) */
const key = (s: string | undefined) => (s ?? '').replace(/[\s\-()%.·,]/g, '').toLowerCase();
const same = (a?: string, b?: string) => {
  const A = key(a), B = key(b);
  return A.length >= 2 && B.length >= 2 && (A.includes(B) || B.includes(A));
};

/* --- 기록서 창이 고르는 데 쓰는 것 (현장 화면이 넘긴다) ------------------------ */
export interface EquipOpt {
  id: string; code: string; name: string; valid_until: string | null;
  check_cycle?: string | null;
}
export interface SheetLot {
  id: string; lot_no: string; item_id: string; item_code: string; item_name: string;
  usage_uom: string; qty_available: string; expiry_date: string | null;
  /** 연구용 시약 로트 (0198) - id 는 «rs:품목 id», 재고에서 빠지지 않아 잔여 한도가 없다 */
  research?: boolean;
}
export interface SheetCtx {
  woId: string;
  /** 이 공정에 걸린 설비 (제품표준서) */
  linked: EquipOpt[];
  /** 대장의 쓰는 설비 전부 («전체 설비 보기») */
  allEquipment: EquipOpt[];
  /** 이 공정의 자재 구성표 */
  bom: { item_id: string; item_code: string; item_name: string; usage_uom: string;
         required: string | null; required_max?: string | null; lot_tracked?: boolean }[];
  /** 쓸 수 있는 자재 로트 (품목 · 유효기한 차례) */
  lots: SheetLot[];
  /** 이 기록에 이미 넣은 것 */
  issues: { item_code: string; item_name: string; lot_no: string; qty: string; usage_uom: string }[];
  expiryWarnDays: number;
  sheets: number;
  loadUnit: string | null;
}

/* ---------------------------------------------------------------------------
   기록 하나의 기록서를 읽어 둔다. 양식이 없는 공정이면 noForm
--------------------------------------------------------------------------- */
export function useBrSheet(recordId: string | null) {
  const [sheet, setSheet] = useState<BrSheet | null>(null);
  const [noForm, setNoForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const load = useCallback(() => {
    if (!recordId) return;
    start(async () => {
      setError(null);
      const r = await guard(loadBrSheet(recordId));
      /*
       * 못 읽은 것을 «양식 없음» 으로 읽지 않는다 (개선 2 · 전수 감사 L-02). 전에는 연결이 끊긴
       * 것만 갈라 오류로 두고 그 밖의 오류는 «양식 없음» 으로 읽어 기록서 단추가 사라졌다.
       * 이제 서버가 양식이 없다고 밝힌 때(noForm)만 그렇게 읽고, 나머지는 오류로 두어
       * 화면이 «다시 읽기» 를 보인다.
       */
      if ('error' in r) {
        if ('noForm' in r && r.noForm) { setSheet(null); setNoForm(true); } else { setError(r.error); }
        return;
      }
      setNoForm(false); setSheet(r);
    });
  }, [recordId]);
  useEffect(() => { setSheet(null); setNoForm(false); setError(null); load(); }, [load]);
  const mine = sheet && sheet.recordId === recordId ? sheet : null;
  /* 양식 하나를 골라 읽고 (본 기록서 · 별첨), 다 읽으면 then */
  const pick = useCallback((docId: string, then?: () => void) => {
    if (!recordId) return;
    if (mine?.docId === docId) { setError(null); then?.(); return; }
    start(async () => {
      const r = await guard(loadBrSheet(recordId, docId));
      if ('error' in r) { setError(r.error); return; }
      setError(null);
      setSheet(r);
      then?.();
    });
  }, [recordId, mine?.docId]);
  return { sheet: mine, setSheet, noForm, pending, load, pick, error };
}

/** 빈 칸 수 - 본 기록서와 적기 시작한 별첨을 합친다 (lib/br-sheet emptyOfForms) */
export function emptyOf(s: BrSheet) { return s.empty; }

/** 양식 하나의 빈 칸 수. 적기 시작하지 않은 별첨은 세지 않는다 */
export function formEmpty(f: BrFormTab) { return f.inUse ? Math.max(0, f.total - f.done) : 0; }

/* ---------------------------------------------------------------------------
   기록서 창
--------------------------------------------------------------------------- */
/**
 * 저장 · 불러오기를 바꿔 끼운다 (0145). 원액 로트의 PBS 제조기록서는 공정 기록이 아니라
 * 원액 로트에 적는다 - 화면은 같고 가는 곳만 다르다. 기기번호 칸은 공정 기록이 없으니 고른 설비 코드를
 * 그 칸의 값으로 적는다 (2026-12-15). 관리자 정정 화면(공정 기록)의 기기번호 칸은 여기서 고치지 않는다.
 */
/**
 * 시각 칸에 쓴 설비 (0179 · 사용자 2026-11-27 «시간을 기입할때 … 해당 공정에 사용되는 장비 리스트를 같이 띄우고
 * 안썼으면 안쓰고, 썼으면 장비를 같이 클릭해서 전산상에는 기록을 쌓는거지»). 주면 시각 칸마다 설비를 고른다.
 * 종이에 찍지 않는 값이라 마감한 일차에서도 시각 칸을 누르면 설비만 고칠 수 있다.
 */
export interface TimeEquipApi {
  opts: EquipOpt[];
  save: (docId: string, field: string, ids: string[]) => Promise<BrSheet | { error: string }>;
}

/**
 * 걸린 시간을 숫자로 적는 칸 (0181 · 사용자 2026-11-27 «여기도 처리시간 30분에 진탕기 쓰는데»). 같은 줄 기준 칸
 * («30 ~ 35 분»)에서 빌려 온 단위가 분 · 시간인 숫자 칸이다. DB 의 br_cell_unit 과 같은 잣대.
 */
const durationCell = (c: FormCell) => c.k === 'number' && /^(분|시간|min|h|hr)$/.test((c.u ?? '').trim());

/** 시각을 적는 칸인가 - «시작 ~ 종료» 칸, 시각 빈칸이 딸린 보기, 걸린 시간 숫자 칸 */
const timeCell = (c: FormCell) =>
  c.k === 'time' || (c.k === 'choice' && (c.o ?? []).some((o) => optionBlank(o) === 'time')) || durationCell(c);

export interface SheetApi {
  save: (docId: string, field: string, value: string, why?: string) => Promise<BrSheet | { error: string }>;
  load: (docId: string) => Promise<BrSheet | { error: string }>;
}

export function BrSheetView({ sheet, onSheet, onClose, busy, ctx, endSlot, readOnly = false, api, notice, timeEquip }: {
  sheet: BrSheet; onSheet: (s: BrSheet) => void; onClose: () => void; busy: boolean;
  ctx: SheetCtx;
  api?: SheetApi;
  timeEquip?: TimeEquipApi;
  /** 양식 위에 둘 안내 (원액 로트 화면의 «이미 인쇄된 일차 · 고치는 사유» · 정밀 점검 C) */
  notice?: React.ReactNode;
  /** 공정 마감 자리. 진행 중인 기록일 때만 준다. 그만두면 cancel 을 부른다 */
  endSlot?: (cancel: () => void) => React.ReactNode;
  /**
   * 보기만 (사용자 2026-11-12 «마감된 공정을 누르면 제조기록서를 다시 한번 살펴 볼수 있도록.
   * 수정은 당연히 안돼지만 적은 내용은 볼수있게»). 일차가 잠긴 기록은 늘 보기만이다.
   * 다른 일차 · 다른 사람의 기록도 공정 판에서는 보기만으로 연다.
   */
  readOnly?: boolean;
}) {
  /* 원액 로트를 따르는 별첨은 배치에서 보기만 - 원액 로트 화면에서 적는다 (0145) */
  const ro = readOnly || sheet.locked || !!sheet.linked;
  /* 서버 호출은 모두 guard() 를 거친다 - 연결이 끊겨 던지면 오류 값으로 바뀐다 (save-guard.tsx) */
  const putEntry = (field: string, value: string, why?: string) =>
    guard(api ? api.save(sheet.docId, field, value, why) : saveBrEntry(sheet.recordId, sheet.docId, field, value, why));
  const wrap = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [cell, setCell] = useState<FormCell | null>(null);
  const [ending, setEnding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [wErr, setWErr] = useState<string | null>(null);
  const [saving, start] = useTransition();
  /*
   * 저장 상태 · 다시 시도 (사용자 2026-12-07 · 개선 2). 연결이 끊겨 실패한 저장만 다시 보낼 수 있다 -
   * DB 규칙이 거절한 저장(순서 · 잠금 · 값)은 같은 값으로 다시 보내도 같은 답이므로 단추를 내지 않는다.
   */
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [retry, setRetry] = useState<(() => void) | null>(null);
  useFadeSaved(saveState, setSaveState);
  const netFail = useRef(false);
  const fail = (msg: string) => { netFail.current = msg === NET_FAIL; setErr(msg); };
  /* 저장 한 건 - job 이 성공 여부를 돌려준다. 실패가 연결 탓이면 같은 job 을 다시 보낼 길을 남긴다 */
  const run = (job: () => Promise<boolean>) => {
    const go = () => {
      setRetry(null);
      netFail.current = false;
      setSaveState('saving');
      start(async () => {
        const ok = await job();
        setSaveState(ok ? 'saved' : 'failed');
        if (!ok && netFail.current) setRetry(() => go);
      });
    };
    go();
  };

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const fit = () => setScale(Math.min(1.2, (el.clientWidth - 16) / (sheet.size.w * PX)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sheet.size.w]);

  /* 다시 읽은 양식에서 고른 칸을 새 값으로 바꿔 든다 */
  const find = (id: string) => {
    for (const p of sheet.pages) for (const t of p.tables) for (const r of t.rows)
      for (const c of r.cells) if (c.id === id) return c;
    return null;
  };

  const take = (r: BrSheet | { error: string }, keepOpen = false) => {
    if ('error' in r) { fail(r.error); return false; }
    setErr(null);
    onSheet(r);
    if (!keepOpen) setCell(null);
    return true;
  };

  /* why: 서명 칸을 고칠 때의 사유 (0140) */
  const save = (value: string, why?: string) => {
    if (!cell?.id) return;
    const id = cell.id;
    run(async () => take(await putEntry(id, value, why)));
  };

  /* 시각 칸: 시각을 적고 그 줄에 쓴 설비를 함께 남긴다 (0179) */
  const equipOf = (id: string) => sheet.timeEquip?.[id] ?? sheet.timeEquipDefault?.[id] ?? [];
  const saveTime = (value: string, ids: string[]) => {
    if (!cell?.id || !timeEquip) return;
    const id = cell.id;
    run(async () => {
      const r = await putEntry(id, value);
      if ('error' in r) { fail(r.error); return false; }
      return take(await guard(timeEquip.save(sheet.docId, id, value ? ids : [])));
    });
  };
  const saveEquipOnly = (ids: string[]) => {
    if (!cell?.id || !timeEquip) return;
    const id = cell.id;
    run(async () => take(await guard(timeEquip.save(sheet.docId, id, ids))));
  };

  /* 설비: 고른 설비 묶음을 통째로 보낸다 (첫 설비부터) */
  const saveEquip = (refs: string[], keepOpen: boolean) =>
    run(async () => take(await guard(setRecordEquipment(sheet.recordId, ctx.woId, refs, sheet.docId)), keepOpen));

  /* 자재: 투입 한 줄 */
  const saveLot = (lotId: string, qty: number) =>
    run(async () => take(await guard(issueFromSheet(sheet.recordId, ctx.woId, lotId, qty, sheet.docId))));

  /*
   * 기록서대로 투입 - 양은 서버가 지금 기록서에서 다시 읽는다 (actions issueAsWritten).
   * 오류는 알림 안에 보인다 - 아래 오류 줄은 양식 끝이라 위에서 누른 사람에게 안 보인다.
   */
  const written = ro || api ? [] : (sheet.unissued ?? []).filter((u) => u.qty);
  const putWritten = (lotId: string) =>
    start(async () => {
      const r = await guard(issueAsWritten(sheet.recordId, ctx.woId, lotId, sheet.docId));
      if ('error' in r) { setWErr(r.error); return; }
      setWErr(null);
      take(r);
    });

  /* 양식 바꾸기 (본 기록서 · 별첨). 고른 칸 · 마감 자리는 접고 맨 위로 */
  const switchTo = (docId: string) => {
    setCell(null);
    setEnding(false);
    setErr(null);
    start(async () => {
      if (take(await guard(api ? api.load(docId) : loadBrSheet(sheet.recordId, docId)))) wrap.current?.scrollTo({ top: 0 });
    });
  };

  /*
   * 보기가 하나뿐인 고르기 칸(«□ 확인» 같은)은 누르면 바로 ■ 로 저장하고, 다시 누르면
   * 지운다 (사용자 2026-11-11 «확인은 한번에 체크 되게 해줘. 손이 한번 더 가는데»).
   * 기기번호가 하나뿐인 칸도 같다 - 그 설비를 넣거나 뺀다.
   * 빈칸이 딸린 보기(시각 · 수치)는 적을 것이 있어 그대로 연다.
   */
  const byCode = (code: string) => ctx.allEquipment.find((e) => e.code === code)
    ?? ctx.linked.find((e) => e.code === code);
  /*
   * 원액 로트의 기록서는 공정 기록이 없다 - 기기번호 칸은 인쇄된 설비 코드를 그 칸에 적는다
   * (사용자 2026-12-15 «20X PBS 제조기록서 기기번호 노란칸 클릭이 안돼»). 전에는 누름을 버렸다.
   */
  const solEquip = !!api && !!sheet.solutionLot;
  const saveCodes = (c: FormCell, codes: string[], keepOpen: boolean) => {
    const id = c.id!;
    const v = (c.o ?? []).filter((x) => codes.includes(x)).join(' · ');
    run(async () => take(await putEntry(id, v), keepOpen));
  };
  const oneTap = (c: FormCell) =>
    (c.k === 'choice' && (c.o?.length ?? 0) === 1 && !optionBlank(c.o![0]) && !c.pre)
    || (c.k === 'equip' && (c.o?.length ?? 0) === 1 && (solEquip || !!byCode(c.o![0])));
  const toggle = (c: FormCell) => {
    setCell(null);
    if (c.k === 'equip' && solEquip) {
      saveCodes(c, c.v ? [] : [c.o![0]], false);
      return;
    }
    if (c.k === 'equip') {
      const id = byCode(c.o![0])!.id;
      const cur = sheet.equipRefs;
      saveEquip(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id], false);
      return;
    }
    const id = c.id!;
    const next = c.v ? '' : c.o![0];
    run(async () => {
      /* 하나만 고르는 묶음 (합격 · 불합격): 이것을 고르면 먼저 고른 다른 칸을 푼다 */
      if (next && c.grp?.length) {
        for (const sid of c.grp) {
          if (!find(sid)?.v) continue;
          const r0 = await putEntry(sid, '');
          if ('error' in r0) { fail(r0.error); setCell(c); return false; }
        }
      }
      const r = await putEntry(id, next);
      if ('error' in r) { fail(r.error); setCell(c); return false; }
      setErr(null);
      onSheet(r);
      return true;
    });
  };

  /*
   * 아래 막대의 빈 칸: 이 양식 것과 다른 양식(본 기록서 · 적기 시작한 별첨) 것을 따로.
   * 안 적은 별첨은 해당할 때만 적는 양식이라 세지 않는다.
   */
  const tabs = ro ? sheet.forms.filter((f) => f.inUse) : sheet.forms;
  const cur = sheet.forms.find((f) => f.docId === sheet.docId);
  const counted = cur?.inUse ?? true;
  const here = counted ? Math.max(0, sheet.total - sheet.done) : 0;
  const elsewhere = Math.max(0, emptyOf(sheet) - here);
  const live = cell ? find(cell.id!) ?? cell : null;

  /*
   * 적는 법 안내. 현장 패드(app/(work))에서는 양식 위에 늘 보이고, 관리 화면(원액 로트 · 기록 정정 -
   * api 를 주는 쪽)에서는 머리의 (i) 안에 둔다 (50473ab «화면 설명 줄글을 (i) 로» · 사용자 2026-12-15
   * «이부분 설명은 인포메이션 마크 안을 숨기기로 하지않았나?»).
   */
  const howTo = (
    <>
      노란 칸을 누르면 아래에 적는 칸이 나옵니다. 점선 칸은 해당할 때만 적습니다. □ 확인 칸은 누르면 바로
      체크되고, 다시 누르면 지워집니다.{' '}
      {solEquip ? '기기번호 칸은 누르면 그 설비 번호가 적히고, 다시 누르면 지워집니다.'
        : api ? '기기번호 칸은 여기서 고치지 않습니다.'
        : '기기번호 칸은 쓴 설비를 고릅니다.'}{' '}
      {sheet.appendix ? '부여로트번호 칸은 로트 번호를 적고 재고에서 빼지 않습니다.'
        : '부여로트번호 칸은 자재 로트와 양을 고릅니다.'}{' '}
      적은 값은 파란 글씨로 바로 저장됩니다. 작업(검사)자 · 일자 칸도 눌러 고칠 수 있습니다.
    </>
  );

  return (
    <RetryContext.Provider value={{ retry, busy: saving || !!busy }}>
    <div className="fixed inset-0 z-50 flex flex-col bg-canvas">
      {!ro && <OfflineBanner />}
      <header className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold text-ink">{sheet.title}</p>
          <p className="text-sm text-muted">
            {ro && (
              <>{sheet.dayNo}일차 · {sheet.worker} · <span className="tnum">{sheet.workDate}</span> · </>
            )}
            적을 칸 <b className="tnum text-ink">{sheet.total}</b> · 적은 칸{' '}
            <b className="tnum text-brand">{sheet.done}</b>
            {sheet.optTotal > 0 && (
              <> · 해당할 때만 <b className="tnum text-ink">{sheet.optTotal}</b>
                {sheet.optDone > 0 && <> (적은 칸 <b className="tnum text-brand">{sheet.optDone}</b>)</>}</>
            )}
            {/* 고친 서명은 칸에 드러내지 않고 이 안내 하나로 접는다 (사용자 2026-11-20) */}
            {sheet.changes.length > 0 && (
              <>{' '}<ChangeNote className="align-middle" lines={sheet.changes.map((c) => ({
                tag: c.kind === 'result' ? '결과 고침' : '서명 고침',
                what: c.kind === 'result' ? c.label : `${c.label} · ${c.kind === 'worker' ? '작업(검사)자' : '일자'}`,
                from: c.from, to: c.to, by: c.by, at: c.at, why: c.why,
              }))} /></>
            )}
            {!ro && api && <>{' '}<InfoTip label="제조기록서 적는 법" className="align-middle">{howTo}</InfoTip></>}
          </p>
        </div>
        {!ro && <SaveBadge state={saveState} />}
        <button type="button" onClick={onClose} className="btn-ghost">닫기</button>
      </header>

      {/*
        * 한 공정에 양식이 둘 이상이면 고른다. 본 기록서가 처음 (2026-11-12).
        * 보기만일 때는 적은 것이 있는 양식만 - 안 적은 별첨은 빈 종이다.
        */}
      {tabs.length > 1 && (
        <div className="qd-tabs !mb-0 border-b border-line bg-surface px-4" role="tablist" aria-label="양식">
          {tabs.map((f) => {
            const on = f.docId === sheet.docId;
            const left = formEmpty(f);
            return (
              <button key={f.docId} type="button" role="tab" aria-selected={on}
                      id={`brtab-${f.docId}`} aria-controls="br-sheet-panel"
                      disabled={saving || busy} onClick={() => { if (!on) switchTo(f.docId); }}
                      className={`qd-tab flex items-center gap-1.5${on ? ' qd-tab--active' : ''}`}>
                {f.label}
                <span className="font-mono text-xs text-faint">{f.docNo}</span>
                {ro ? null
                  : !f.inUse ? <Tag tone="quiet">해당할 때만</Tag>
                  : left > 0 ? <Tag tone="warn">빈 칸 {left}</Tag> : null}
              </button>
            );
          })}
        </div>
      )}

      {notice && <div className="border-b border-line bg-surface px-4 py-3">{notice}</div>}

      <div ref={wrap} className="flex-1 overflow-auto px-2 py-3"
           {...(tabs.length > 1 ? { id: 'br-sheet-panel', role: 'tabpanel', 'aria-labelledby': `brtab-${sheet.docId}` } : {})}>
        {sheet.solutionCheck && sheet.solutionCheck.length > 0 && <SolutionCheckPanel rows={sheet.solutionCheck} />}
        {/* 적으면 바로 투입 (사용자 2026-12-03 «넣고 자동으로도») - 방금 칸을 적으며 넣은 원액 */}
        {sheet.autoIssued && sheet.autoIssued.length > 0 && (
          <p className="mx-auto mb-3 max-w-3xl rounded-md border border-ok/30 bg-ok-bg px-3 py-2 text-sm leading-relaxed text-ink">
            기록서에 적은 대로 투입했습니다:{' '}
            {sheet.autoIssued.map((u, i) => (
              <span key={u.lot_no}>
                {i > 0 && ' · '}<b>{u.item_name}</b> <span className="font-mono">{u.lot_no}</span>{' '}
                <span className="tnum">{num(u.qty)} {u.uom}</span>
              </span>
            ))}
            . 재고에서 빠졌습니다. 양을 잘못 골랐으면 칸을 고쳐도 투입은 그대로이니 공정 화면 «넣은 자재» 에서 그 줄을 눌러 정정합니다.
          </p>
        )}
        {sheet.unissued && sheet.unissued.length > 0 && (
          <div className="mx-auto mb-3 max-w-3xl rounded-md border border-warn/40 bg-warn-bg px-3 py-2 text-sm leading-relaxed text-ink">
            <p>
              기록서에 적은{' '}
              {sheet.unissued.map((u, i) => (
                <span key={u.lot_no}>
                  {i > 0 && ' · '}<b>{u.item_name}</b> <span className="font-mono">{u.lot_no}</span>
                </span>
              ))}
              {' '}이(가) 이 공정의 투입에 없습니다.{' '}
              {written.length === 0 ? '재고에서 빼려면 «자재 기록» 으로 투입을 남기십시오.'
                : written.length < sheet.unissued.length
                  ? '«기록서대로 투입» 을 누르면 기록서에 고른 양만큼 재고에서 뺍니다. 양을 읽지 못한 로트는 «자재 기록» 으로 투입을 남기십시오.'
                  : '«기록서대로 투입» 을 누르면 기록서에 고른 양만큼 재고에서 뺍니다.'}
              {' '}일차가 잠겼으면 생산관리자가 배치 화면의 «투입 더하기» 로 넣습니다.
            </p>
            {/*
              * 기록서대로 투입 (사용자 2026-12-02 «0.8L PBS 쓴다고 기입하는데.. 왜 사용량 정보가 없다고 함?»).
              * 세부공정 줄에서 양을 읽은 로트만. 잠긴 일차 · 보기만 · 원액 로트 화면에서는 내지 않는다.
              */}
            {written.map((u) => (
              <div key={u.lot_id} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" className="btn-primary" disabled={saving || busy}
                        onClick={() => putWritten(u.lot_id)}>
                  기록서대로 투입 · {u.item_name} <span className="font-mono">{u.lot_no}</span>{' '}
                  <span className="tnum">{num(u.qty)} {u.uom}</span>
                </button>
                <span className="text-xs text-muted">
                  기록서 «{u.text}» · 바로 재고에서 빠집니다. 틀리면 공정 화면 «넣은 자재» 에서 그 줄을 눌러 정정합니다.
                </span>
              </div>
            ))}
            {wErr && written.length > 0 && (
              <p role="alert" className="mt-2 text-sm font-semibold text-danger">{wErr}</p>
            )}
          </div>
        )}
        {ro ? (
          <p className="mb-2 px-1 text-sm text-muted">
            {sheet.linked ? (
              <>
                이 별첨은 원액 로트 {sheet.solutionLot ?? ''} 의 PBS 제조기록서입니다.{' '}
                {sheet.solutionLotId ? (
                  <a href={ctx.woId ? `/work/solution/${sheet.solutionLotId}?wo=${ctx.woId}`
                                    : `/production/solution/${sheet.solutionLotId}`}
                     className="font-semibold text-brand underline">
                    원액 로트 제조기록서
                  </a>
                ) : '재고 증감 화면의 원액 로트'}
                에서 적습니다.
              </>
            ) : sheet.locked ? '일차가 마감되어 고칠 수 없습니다.' : '여기서는 볼 수만 있습니다.'}{' '}
            파란 글씨가 적은 값입니다.
          </p>
        ) : !api && (
          <p className="mb-2 px-1 text-sm text-muted">{howTo}</p>
        )}
        {sheet.appendix && !ro && !api && (
          <InfoLine className="mb-2" touch>
            별첨은 해당할 때만 적습니다. 한 칸이라도 적으면 빈 칸을 함께 세고, 제조기록서 인쇄에 이 양식이
            붙습니다.
          </InfoLine>
        )}
        {sheet.pages.map((pg, i) => (
          <div key={i} className="mx-auto mb-3 overflow-hidden rounded-md border border-line bg-white"
               style={{ width: sheet.size.w * PX * scale, height: sheet.size.h * PX * scale }}>
            <div className="sheet--form relative bg-white"
                 style={{ width: `${sheet.size.w}pt`, height: `${sheet.size.h}pt`,
                          transform: `scale(${scale})`, transformOrigin: 'top left' }}>
              <FormBody page={pg} size={sheet.size} formPage={{ n: i + 1, of: sheet.pages.length }}
                        onCell={ro ? (timeEquip && !sheet.linked ? (c) => {
                          /* 보기만인 양식에서도 시각 칸의 설비는 고친다 - 종이에 찍지 않는 값이다 (0179) */
                          if (timeCell(c) && c.v) { setErr(null); setCell(c); }
                        } : undefined) : (c) => {
                          if (api && c.k === 'equip' && !solEquip) return;
                          setErr(null);
                          setEnding(false);
                          if (oneTap(c)) toggle(c); else setCell(c);
                        }}
                        active={cell?.id} />
            </div>
          </div>
        ))}
        {!live && <SaveError error={err} className="mx-auto max-w-3xl px-1" />}
      </div>

      {live && ro && timeEquip && timeCell(live) && (
        <TimeEquipEditor key={live.id} cell={live} opts={timeEquip.opts} initial={equipOf(live.id!)}
                         busy={saving || busy} error={err} onSave={saveEquipOnly} onClose={() => setCell(null)} />
      )}
      {live && !ro && (live.sg ? (
        <SignEditor key={live.id} cell={live} sheet={sheet} busy={saving || busy} error={err}
                    onSave={save} onCancel={() => setCell(null)} />
      ) : live.k === 'equip' && solEquip ? (
        <CodePicker key={live.id} cell={live} busy={saving || busy} error={err}
                    onSave={(codes) => saveCodes(live, codes, true)} onClose={() => setCell(null)} />
      ) : live.k === 'equip' ? (
        <EquipPicker key={live.id} cell={live} refs={sheet.equipRefs} ctx={ctx}
                     busy={saving || busy} error={err}
                     onSave={(refs) => saveEquip(refs, true)} onClose={() => setCell(null)} />
      ) : live.k === 'lot' ? (
        <LotPicker key={live.id} cell={live} ctx={ctx} busy={saving || busy} error={err}
                   onSave={saveLot} onNone={(v) => save(v)} onClose={() => setCell(null)} />
      ) : live.k === 'lotno' ? (
        <LotNoPicker key={live.id} cell={live} ctx={ctx} busy={saving || busy} error={err}
                     onSave={save} onClose={() => setCell(null)} />
      ) : (
        <FieldEditor key={live.id} cell={live} workDate={sheet.workDate}
                     equip={timeEquip && timeCell(live) ? { opts: timeEquip.opts, initial: equipOf(live.id!) } : undefined}
                     onSaveTime={saveTime} onSaveEquip={saveEquipOnly}
                     basis={live.bs ? {
                       value: find(live.bs.id)?.v ?? null,
                       /* 기준 칸에 적고 이 칸은 연 채로 둔다 - 기준을 적은 뒤 바로 수치를 적는다 */
                       set: (v: string) => {
                         const at = live.bs!.id;
                         run(async () => take(await putEntry(at, v), true));
                       },
                     } : undefined}
                     busy={saving || busy} error={err}
                     onSave={save} onCancel={() => setCell(null)} />
      ))}

      {/*
        * 아래 막대 - 빈 칸 수 · 닫기 · 공정 마감 (기록서 중심 화면 2026-11-11).
        * 공정 마감까지 이 창에서 끝낸다. 빈 칸이 있어도 막지 않는다 - 알린다.
        */}
      {ro && (
        <footer className="flex flex-wrap items-center gap-2 border-t border-line bg-surface px-4 py-3">
          <span className="min-w-0 flex-1 text-sm text-muted">볼 수만 있습니다</span>
          <button type="button" onClick={onClose} className="btn-ghost">닫기</button>
        </footer>
      )}
      {!live && !ro && (
        ending && endSlot ? (
          <section className="max-h-[60vh] overflow-auto border-t-2 border-brand bg-surface px-4 py-3 shadow-lg">
            {endSlot(() => setEnding(false))}
          </section>
        ) : (
          <footer className="flex flex-wrap items-center gap-2 border-t border-line bg-surface px-4 py-3">
            <span className={`min-w-0 flex-1 text-sm ${here + elsewhere > 0 ? 'font-semibold text-warn' : 'text-muted'}`}>
              {!counted ? '해당할 때만 적는 별첨입니다'
                : here > 0 ? <>빈 노란 칸 <b className="tnum">{here}</b>곳</> : '노란 칸을 다 적었습니다'}
              {elsewhere > 0 && <> · 다른 양식에 <b className="tnum">{elsewhere}</b>곳</>}
            </span>
            <button type="button" onClick={onClose} className="btn-ghost">닫기</button>
            {endSlot && (
              <button type="button" onClick={() => setEnding(true)} className="btn-primary">공정 마감</button>
            )}
          </footer>
        )
      )}
    </div>
    </RetryContext.Provider>
  );
}

/* ---------------------------------------------------------------------------
   마감한 기록 보기 - 기록 하나의 기록서를 읽어 보기만으로 연다
   (사용자 2026-11-12 «마감된 공정을 누르면 제조기록서를 다시 한번 살펴 볼수 있도록»)

   공정 판의 «앞서 마감한 기록» 이 부른다 - 다른 일차 · 다른 사람의 기록이다.
--------------------------------------------------------------------------- */
export function SheetViewer({ recordId, ctx, onClose }: {
  recordId: string; ctx: SheetCtx; onClose: () => void;
}) {
  const br = useBrSheet(recordId);
  if (br.sheet) {
    return <BrSheetView sheet={br.sheet} onSheet={br.setSheet} onClose={onClose} busy={br.pending}
                        ctx={ctx} readOnly />;
  }
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-canvas">
      <p className="text-sm text-muted">
        {br.noForm ? '이 공정에는 등록된 제조기록서 양식이 없습니다'
          : br.error && !br.pending ? `기록서를 읽지 못했습니다 - ${br.error}` : '기록서를 읽는 중'}
      </p>
      {br.error && !br.pending && !br.noForm && (
        <button type="button" onClick={br.load} className="btn-primary">다시 읽기</button>
      )}
      <button type="button" onClick={onClose} className="btn-ghost">닫기</button>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   기기번호 칸 - 그 공정에 걸린 설비를 고른다 (여럿)

   누를 때마다 바로 저장된다. 한 칸에 기기번호가 둘 이상 인쇄된 줄(동결건조기
   M-012 · M-013)은 그 칸의 설비를 앞에 둔다. 걸린 설비에 없으면 «전체 설비 보기».
--------------------------------------------------------------------------- */
function EquipPicker({ cell, refs, ctx, busy, error, onSave, onClose }: {
  cell: FormCell; refs: string[]; ctx: SheetCtx; busy: boolean; error: string | null;
  onSave: (refs: string[]) => void; onClose: () => void;
}) {
  const [all, setAll] = useState(false);
  const printed = cell.o ?? [];
  const linkedIds = new Set(ctx.linked.map((e) => e.id));
  const first = [...ctx.linked].sort((a, b) =>
    Number(printed.includes(b.code)) - Number(printed.includes(a.code)) || a.code.localeCompare(b.code));
  const rest = ctx.allEquipment.filter((e) => !linkedIds.has(e.id));
  /* 지금 고른 것 가운데 걸린 설비가 아닌 것은 «전체» 를 펴지 않아도 보이게 */
  const pickedOutside = rest.filter((e) => refs.includes(e.id));
  const shown = all ? [...first, ...rest] : [...first, ...pickedOutside];
  const flip = (id: string) => onSave(refs.includes(id) ? refs.filter((x) => x !== id) : [...refs, id]);

  return (
    <section className="max-h-[60vh] overflow-auto border-t-2 border-brand bg-surface px-4 py-4 shadow-lg">
      <p className="text-sm text-muted">기기번호 · 누르면 넣고, 다시 누르면 뺍니다 (여럿 고를 수 있음)</p>
      <p className="text-base font-semibold text-ink">{cell.lb ?? '사용설비'}</p>

      {shown.length === 0 && (
        <p className="mt-3 text-sm text-muted">이 공정에 걸린 설비가 없습니다. 아래에서 전체 설비를 보십시오.</p>
      )}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {shown.map((q) => {
          const on = refs.includes(q.id);
          const exempt = q.check_cycle === 'NONE';
          const gone = !exempt && (!q.valid_until || q.valid_until < todayKST());
          return (
            <button key={q.id} type="button" disabled={busy} onClick={() => flip(q.id)}
                    data-on={on} className="tile">
              <span className="flex flex-wrap items-center gap-2 font-mono text-base font-semibold">
                {on ? '■' : '□'} {q.code}
                {!linkedIds.has(q.id) && <Tag tone="warn">표준서 밖</Tag>}
                {gone && (
                  <Tag tone="danger">
                    {q.valid_until ? '밸리데이션 기한 경과' : '밸리데이션 기록 없음'}
                  </Tag>
                )}
              </span>
              <span className="text-xs text-muted">
                {q.name}
                {exempt && <> · 검교정 대상 아님</>}
                {!exempt && q.valid_until && !gone && (
                  <> · {isNoExpiry(q.valid_until) ? '최초 1회 검교정' : <>밸리데이션 만료 {q.valid_until}</>}</>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {!all && rest.length > 0 && (
        <button type="button" onClick={() => setAll(true)} className="btn-ghost mt-3 w-full">
          전체 설비 보기 ({rest.length})
        </button>
      )}
      {all && (
        <InfoLine className="mt-2" touch>
          «표준서 밖» 설비는 이 공정에 걸리지 않은 설비입니다. 고르면 그대로 기록되고, 제품표준서는
          바뀌지 않으며, 검토에서 짚습니다.
        </InfoLine>
      )}

      <SaveError error={error} />
      <button type="button" onClick={onClose} className="btn-ghost mt-4 w-full">닫기</button>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   원액 로트 기록서의 기기번호 칸 - 인쇄된 설비 코드 가운데 쓴 것을 고른다 (여럿)
--------------------------------------------------------------------------- */
function CodePicker({ cell, busy, error, onSave, onClose }: {
  cell: FormCell; busy: boolean; error: string | null;
  onSave: (codes: string[]) => void; onClose: () => void;
}) {
  const picked = (cell.v ?? '').split(/\s*·\s*/).filter(Boolean);
  const flip = (code: string) => onSave(picked.includes(code) ? picked.filter((x) => x !== code) : [...picked, code]);
  return (
    <section className="max-h-[60vh] overflow-auto border-t-2 border-brand bg-surface px-4 py-4 shadow-lg">
      <p className="text-sm text-muted">기기번호 · 누르면 넣고, 다시 누르면 뺍니다 (여럿 고를 수 있음)</p>
      <p className="text-base font-semibold text-ink">{cell.lb ?? '사용설비'}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {(cell.o ?? []).map((code) => {
          const on = picked.includes(code);
          return (
            <button key={code} type="button" disabled={busy} onClick={() => flip(code)} data-on={on} className="tile">
              <span className="font-mono text-base font-semibold">{on ? '■' : '□'} {code}</span>
            </button>
          );
        })}
      </div>
      <SaveError error={error} />
      <button type="button" onClick={onClose} className="btn-ghost mt-4 w-full">닫기</button>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   부여로트번호 칸 - 그 자재의 로트를 고르고 양을 적는다

   유효기한이 가장 이른 (지나지 않은) 로트를 미리 고르고, 자재 구성표의 예상
   소요량을 미리 채운다. 그 품목 로트가 없거나 다른 것을 넣었으면
   «전체 자재 로트 보기». 막지 않는다 - 기한이 지난 로트도 고를 수 있다 (§2).
--------------------------------------------------------------------------- */
/* 쓰지 않을 수도 있는 자재 - 칸에 «-» 를 적을 수 있다 (사용자 2026-11-20 «파우치 라벨이랑 인디케이터») */
const MAY_SKIP = /라벨|인디케이터/;

function LotPicker({ cell, ctx, busy, error, onSave, onNone, onClose }: {
  cell: FormCell; ctx: SheetCtx; busy: boolean; error: string | null;
  onSave: (lotId: string, qty: number) => void;
  /** «-» 사용 안 함을 적거나('-') 지운다('') */
  onNone?: (v: string) => void;
  onClose: () => void;
}) {
  const bom = ctx.bom.find((b) => cell.ic && b.item_code === cell.ic)
    ?? ctx.bom.find((b) => same(b.item_name, cell.lb));
  const mine = (l: SheetLot) => bom ? l.item_id === bom.item_id
    : cell.ic ? l.item_code === cell.ic : same(l.item_name, cell.lb);
  const pool = ctx.lots.filter(mine);
  const bomIds = new Set(ctx.bom.map((b) => b.item_id));
  const left = (l: SheetLot) => daysUntilKST(l.expiry_date);
  const fefo = pool.find((l) => { const n = left(l); return n === null || n >= 0; });

  const [all, setAll] = useState(pool.length === 0);
  const [lotId, setLotId] = useState(fefo?.id ?? '');
  const shown = all ? ctx.lots : pool;
  const lot = ctx.lots.find((l) => l.id === lotId);
  const need = lot && bom && lot.item_id === bom.item_id && bom.required != null ? Number(bom.required) : null;
  const [qty, setQty] = useState(need !== null ? String(need) : '');
  const already = ctx.issues.filter((x) =>
    bom ? x.item_code === bom.item_code : cell.ic ? x.item_code === cell.ic : same(x.item_name, cell.lb));

  return (
    <section className="max-h-[65vh] overflow-auto border-t-2 border-brand bg-surface px-4 py-4 shadow-lg">
      <p className="text-sm text-muted">부여로트번호 · 로트를 고르고 넣은 양을 적습니다</p>
      <p className="text-base font-semibold text-ink">{cell.lb ?? '자재'}
        {cell.ic && <span className="ml-2 font-mono text-sm text-faint">{cell.ic}</span>}</p>

      {onNone && already.length === 0 && (cell.v === '-' ? (
        <div className="mt-2 flex items-center gap-2 rounded-md bg-surface-sub px-3 py-2 text-sm text-ink">
          <span className="flex-1">사용 안 함(-)으로 적었습니다. 공정 마감 때 사유로 남습니다.</span>
          <button type="button" disabled={busy} onClick={() => onNone('')} className="btn-ghost">되돌리기</button>
        </div>
      ) : MAY_SKIP.test(cell.lb ?? '') && (
        <button type="button" disabled={busy} onClick={() => onNone('-')} className="btn-ghost mt-2 w-full">
          이번에는 사용 안 함 (-)
        </button>
      ))}

      {already.length > 0 && (
        <p className="mt-2 rounded-md bg-surface-sub px-3 py-2 text-sm text-ink">
          이미 넣은 것:{' '}
          {already.map((x) => `${x.lot_no} ${num(x.qty)} ${x.usage_uom}`).join(' · ')}
          <span className="block text-xs text-muted">고치려면 공정 화면 «넣은 자재» 의 그 줄을 누르십시오. 여기서는 한 줄을 더합니다.</span>
        </p>
      )}

      {shown.length === 0 && (
        <p className="mt-3 text-sm text-muted">넣을 수 있는 로트가 없습니다. 관리자에게 입고를 요청하십시오.</p>
      )}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {shown.map((l) => {
          const n = left(l);
          const over = n !== null && n < 0;
          const soon = n !== null && n >= 0 && n < ctx.expiryWarnDays;
          const outside = bomIds.size > 0 && !bomIds.has(l.item_id);
          return (
            <button key={l.id} type="button"
                    onClick={() => {
                      setLotId(l.id);
                      const b = ctx.bom.find((x) => x.item_id === l.item_id);
                      setQty(b?.required != null ? String(Number(b.required)) : '');
                    }}
                    data-on={lotId === l.id} className="tile">
              <span className="flex flex-wrap items-center gap-2 font-mono text-base font-semibold">
                {l.lot_no}
                {outside && <Tag tone="warn">구성표 밖</Tag>}
              </span>
              <span className="text-xs text-muted">
                {l.item_name} · {l.research
                  ? <>연구용 · 재고 무제한</>
                  : <>잔여 <span className="tnum">{num(l.qty_available)}</span> {l.usage_uom}</>}
              </span>
              {l.expiry_date && (
                <span className={`tnum text-xs ${over ? 'font-semibold text-danger' : soon ? 'font-semibold text-warn' : 'text-faint'}`}>
                  {fmtDate(l.expiry_date)}{over ? ' · 기한 지남' : soon ? ` · ${n}일 남음` : ''}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {!all && ctx.lots.length > pool.length && (
        <button type="button" onClick={() => setAll(true)} className="btn-ghost mt-3 w-full">
          전체 자재 로트 보기 ({ctx.lots.length - pool.length})
        </button>
      )}
      {all && bomIds.size > 0 && (
        <InfoLine className="mt-2" touch>
          «구성표 밖» 로트는 이 공정의 자재 구성표에 없는 품목입니다. 넣으면 그대로 기록되고, 제품표준서는
          바뀌지 않으며, 검토에서 짚습니다.
        </InfoLine>
      )}

      {lot && (
        <div className="mt-3">
          <NumPad key={lot.id} name="qty" label={`넣은 양 (${lot.usage_uom})`} unit={lot.usage_uom}
                  max={lot.research ? undefined : Number(lot.qty_available)} initial={qty} onChange={setQty}
                  onEnter={() => { if (!busy && Number(qty) > 0) onSave(lot.id, Number(qty)); }}
                  hint={need !== null ? (
                    <>장입 {ctx.sheets}{ctx.loadUnit ?? ''} 의 <b className="text-ink">예상</b> 소요량{' '}
                      <b className="tnum text-ink">{need} {lot.usage_uom}</b>을 미리 채웠습니다. 실제로 넣은 양이
                      다르면 고쳐 적으십시오.</>
                  ) : null} />
        </div>
      )}

      <SaveError error={error} />
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onClose} className="btn-ghost flex-1">닫기</button>
        <button type="button" disabled={busy || !lot || !(Number(qty) > 0)}
                onClick={() => lot && onSave(lot.id, Number(qty))} className="btn-primary flex-1">
          {busy ? '기록하는 중' : '투입 기록'}
        </button>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   별첨의 부여로트번호 칸 - 로트 번호를 적기만 한다 (2026-11-12)

   별첨(20X PBS 제조)의 시약은 원액을 만들 때 이미 재고에서 빠졌다. 그래서 투입을
   적지 않고 번호만 적는다 (lib/br-form FieldKind lotno). 그 품목의 로트를 누르면
   바로 저장되고, 목록에 없으면 (다 써서 잔여가 없으면) 번호를 적는다.
--------------------------------------------------------------------------- */
function LotNoPicker({ cell, ctx, busy, error, onSave, onClose }: {
  cell: FormCell; ctx: SheetCtx; busy: boolean; error: string | null;
  onSave: (v: string) => void; onClose: () => void;
}) {
  /* 별첨 로트번호 칸은 실제 로트만 - 연구용 줄(rs:)을 적으면 0194 대조가 원료를 한 번 더 넣으라고 권한다 (0198 · 최종 검토 I-2) */
  const pool = ctx.lots.filter((l) => !l.research && (cell.ic ? l.item_code === cell.ic : same(l.item_name, cell.lb)));
  const [text, setText] = useState(cell.v ?? '');
  return (
    <section className="max-h-[60vh] overflow-auto border-t-2 border-brand bg-surface px-4 py-4 shadow-lg">
      {/*
        * 원액 관리번호 칸은 저장하면 투입까지 한다 (3551194 적으면 바로 투입). 전에는 이 칸에도 «재고에서 빼지 않음» 이
        * 보였다 (전수 감사 U-09)
        */}
      <p className="text-sm text-muted">
        {cell.sl
          ? '원액 관리번호 · 기록서에 투입량까지 적혀 있으면 저장할 때 그 양만큼 재고에서 빠집니다'
          : '부여로트번호 · 로트 번호를 적습니다 (재고에서 빼지 않음)'}
      </p>
      <p className="text-base font-semibold text-ink">{cell.lb ?? '자재'}
        {cell.ic && <span className="ml-2 font-mono text-sm text-faint">{cell.ic}</span>}</p>

      {pool.length > 0 && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {pool.map((l) => (
            <button key={l.id} type="button" disabled={busy} onClick={() => onSave(l.lot_no)}
                    data-on={cell.v === l.lot_no} className="tile">
              <span className="font-mono text-base font-semibold">{cell.v === l.lot_no ? '■' : '□'} {l.lot_no}</span>
              <span className="text-xs text-muted">
                {l.item_name}{l.expiry_date && <> · <span className="tnum">{fmtDate(l.expiry_date)}</span></>}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <input aria-label="로트 번호" value={text} onChange={(ev) => setText(ev.target.value)}
               placeholder={pool.length ? '목록에 없으면 로트 번호를 적으십시오' : '로트 번호'}
               className="input min-w-0 flex-1 font-mono" />
        <button type="button" disabled={busy || !text.trim() || text.trim() === cell.v}
                onClick={() => onSave(text.trim())} className="btn-primary">저장</button>
      </div>

      <SaveError error={error} />
      <div className="mt-4 flex gap-2">
        {cell.v && (
          <button type="button" disabled={busy} onClick={() => onSave('')} className="btn-danger">비우기</button>
        )}
        <button type="button" onClick={onClose} className="btn-ghost flex-1">닫기</button>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   칸 하나 적기 - 칸의 종류에 맞는 입력
--------------------------------------------------------------------------- */
/* ---------------------------------------------------------------------------
   시각 줄에 쓴 설비 (0179). 그 공정의 설비를 늘어놓고, 쓴 것만 누른다. 안 썼으면 아무것도 누르지 않는다.
--------------------------------------------------------------------------- */
function EquipChips({ opts, sel, onChange, busy, tail }: {
  opts: EquipOpt[]; sel: string[]; onChange: (ids: string[]) => void; busy: boolean;
  /** 줄 끝에 둘 것 («설비만 저장») */
  tail?: React.ReactNode;
}) {
  if (opts.length === 0) return null;
  /*
   * 시작 · 종료 줄과 같은 모양의 한 줄 (사용자 2026-11-27 «뭐야 이 어중간한 배치는»). 이름 칸 폭(w-12)을 맞추고
   * 설비는 가로로 늘어놓는다. 안 썼으면 누르지 않는다.
   */
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-12 text-base font-semibold text-ink">설비</span>
      {opts.map((o) => {
        const on = sel.includes(o.id);
        return (
          <button key={o.id} type="button" disabled={busy} aria-pressed={on} title={o.name}
                  onClick={() => onChange(on ? sel.filter((x) => x !== o.id) : [...sel, o.id])}
                  className={`inline-flex h-11 items-center gap-1.5 rounded-md border px-3 text-sm
                              ${on ? 'border-brand bg-brand-soft font-semibold text-ink' : 'border-line bg-surface text-muted'}`}>
            <span aria-hidden>{on ? '■' : '□'}</span>
            <span className="font-mono">{o.code}</span>
            <span className="text-xs">{o.name}</span>
          </button>
        );
      })}
      <span className="text-xs text-faint">안 썼으면 비워 둡니다</span>
      {tail}
    </div>
  );
}

/** 보기만인 양식의 시각 칸 - 설비만 고친다 (0179) */
function TimeEquipEditor({ cell, opts, initial, busy, error, onSave, onClose }: {
  cell: FormCell; opts: EquipOpt[]; initial: string[]; busy: boolean; error: string | null;
  onSave: (ids: string[]) => void; onClose: () => void;
}) {
  const [sel, setSel] = useState<string[]>(initial);
  return (
    <section className="max-h-[55vh] overflow-auto border-t-2 border-brand bg-surface px-4 py-4 shadow-lg">
      <p className="text-sm text-muted">쓴 설비 고르기</p>
      <p className="text-base font-semibold text-ink">{cell.lb ?? '칸'} <span className="tnum font-normal text-muted">{cell.t}</span></p>
      {opts.length === 0
        ? <p className="mt-3 text-sm text-muted">이 공정에 걸린 설비가 없습니다.</p>
        : <div className="mt-3"><EquipChips opts={opts} sel={sel} onChange={setSel} busy={busy} /></div>}
      <SaveError error={error} className="mt-2" />
      <div className="mt-4 flex gap-2">
        <button type="button" disabled={busy || opts.length === 0} onClick={() => onSave(sel)} className="btn-primary flex-1">저장</button>
        <button type="button" onClick={onClose} className="btn-ghost">닫기</button>
      </div>
    </section>
  );
}

function FieldEditor({ cell, workDate, basis, busy, error, onSave, onCancel, equip, onSaveTime, onSaveEquip }: {
  cell: FormCell; workDate: string; busy: boolean; error: string | null;
  onSave: (v: string) => void; onCancel: () => void;
  /** 시각 칸이면 그 줄에 쓴 설비를 함께 고른다 (0179) */
  equip?: { opts: EquipOpt[]; initial: string[] };
  onSaveTime?: (v: string, ids: string[]) => void;
  /** 이미 적힌 시각은 그대로 두고 설비만 (정정 화면에서 시각 정정이 한 번 더 남지 않게) */
  onSaveEquip?: (ids: string[]) => void;
  /** 기준 생산량 칸의 지금 값과 적기 (cell.bs 가 있을 때) */
  basis?: { value: string | null; set: (v: string) => void };
}) {
  /*
   * 기준 생산량 (PBS 제조기록서 · 사용자 2026-11-25 «결과 칸에 용량 적은건 몇L 생산이냐에 따라
   * 다르니까 기준값을 먼저 물어보고 수치를 입력할수있도록»). 기준이 없으면 그것부터 묻고,
   * 있으면 그 기준으로 셈한 허용범위를 보이며 수치를 받는다.
   */
  const [askBasis, setAskBasis] = useState(false);
  const [basisNum, setBasisNum] = useState(basis?.value ?? '');
  const needBasis = !!cell.bs && (!basis?.value || askBasis);
  const bv = basis?.value ? parseFloat(basis.value) : NaN;
  const r3 = (n: number) => String(+n.toFixed(3));
  const scaled = cell.bs && bv > 0
    ? `${r3(cell.bs.lo * bv / cell.bs.base)} ~ ${r3(cell.bs.hi * bv / cell.bs.base)} ${cell.bs.u}` : null;
  const putBasis = () => {
    if (busy || !basisNum || !(parseFloat(basisNum) > 0)) return;
    basis?.set(basisNum);
    setAskBasis(false);
  };
  const [sel, setSel] = useState<string[]>(() => equip?.initial ?? []);
  /* 시각을 저장할 때 고른 설비도 함께 (설비 목록이 있을 때만) */
  const putTime = (v: string) => (equip && onSaveTime ? onSaveTime(v, sel) : onSave(v));
  const [pick, setPick] = useState(() => (cell.v ?? '').split('|')[0] ?? '');
  const [extra, setExtra] = useState(() => (cell.v ?? '').split('|')[1] ?? '');
  /* 고르기와 따로 붙은 확인 □ (출력 기록 첨부 · Log-data 첨부 - 사용자 2026-12-08 «응»). 값 "보기|■" */
  const [axOn, setAxOn] = useState(() => cell.ax !== undefined && (cell.v ?? '').split('|')[1] === '■');
  const axValue = (p: string, on: boolean) => (on ? `${p}|■` : p);
  /* 빈자리가 둘 이상인 보기 - 칸마다 따로 적는다 (사용자 2026-11-20 «쓰는칸 나눠줘») */
  const [fills, setFills] = useState<string[]>(() => (cell.v ?? '').split('|').slice(1));
  const fillValue = () => [pick, ...fills.map((x) => x.trim())].join('|').replace(/\|+$/, '');
  /*
   * 보기 앞 빈칸 글(pre · 확정본 06 «생산 두께 범위 ___ ~ ___ mm / 수량 ___») 과 빈칸 글 칸(fill · «치수 결과
   * NO. ___») - 사용자 2026-12-07 «지금 니가 말한곳은 다 칸이 필요해». 값의 빈칸 차례는 pre 가 먼저다.
   */
  const nPre = cell.pre ? blankCount(cell.pre) : 0;
  const [blanks, setBlanks] = useState<string[]>(() =>
    (cell.v ?? '').split('|').slice(cell.k === 'fill' ? 0 : 1));
  const blankValue = (p: string) => [p, ...blanks.map((x) => x.trim())].join('|').replace(/\|+$/, '');
  /*
   * 빈칸 자리마다 알맞은 칸 (사용자 2026-12-08 «응 당연히» - DX2402 빈칸 글 전부):
   * «____ : ____» 는 시각 하나, «____ . ____ . ____» 는 날짜 하나, □ 는 누르면 ■, 단위가 붙은 자리는 숫자 자판.
   * 값의 자리 차례(blankTokens 의 i)는 그대로 - 시각 하나가 두 자리(시 · 분)를 채운다.
   */
  const [blankErr, setBlankErr] = useState('');
  const setSlot = (pairs: [number, string][]) =>
    setBlanks((f) => { const n = [...f]; for (const [i, v] of pairs) n[i] = v.replace(/\|/g, ''); return n; });
  const blankLine = (tpl: string, offset: number, boxes = false) => {
    const toks = blankTokens(tpl, boxes);
    const val = (i: number) => blanks[offset + i] ?? '';
    const lines: ReactNode[][] = [[]];
    for (let j = 0; j < toks.length; j++) {
      const t = toks[j];
      if (t.s !== undefined) {
        t.s.split('\n').forEach((part, q) => {
          if (q) lines.push([]);
          if (part.trim()) lines[lines.length - 1].push(<span key={`${j}.${q}`} className="whitespace-pre-wrap">{part.trim()}</span>);
        });
        continue;
      }
      const i = t.i!;
      const at = offset + i;
      const line = lines[lines.length - 1];
      if (t.k === 'box') {
        line.push(
          <button key={j} type="button" disabled={busy} data-on={!!val(i)} aria-label={`표시 ${i + 1}`}
                  onClick={() => setSlot([[at, val(i) ? '' : 'v']])} className="tile px-3 py-1">
            {val(i) ? '■' : '□'}
          </button>);
        continue;
      }
      const mm = toks[j + 2];
      if (t.k === 'hh' && mm?.k === 'mm') {
        const v = val(i) && val(mm.i!) ? `${val(i).padStart(2, '0')}:${val(mm.i!).padStart(2, '0')}` : '';
        line.push(
          <input key={j} type="time" value={v} disabled={busy} aria-label={`시각 ${i + 1}`}
                 onChange={(ev) => { const [h = '', m = ''] = ev.target.value.split(':'); setSlot([[at, h], [offset + mm.i!, m]]); }}
                 className="input w-32 tnum" />);
        j += 2;
        continue;
      }
      const mo = toks[j + 2];
      const dd = toks[j + 4];
      if (t.k === 'y' && mo?.k === 'mo' && dd?.k === 'd') {
        const v = val(i) && val(mo.i!) && val(dd.i!)
          ? `${val(i)}-${val(mo.i!).padStart(2, '0')}-${val(dd.i!).padStart(2, '0')}` : '';
        line.push(
          <input key={j} type="date" value={v} disabled={busy} aria-label={`날짜 ${i + 1}`}
                 onChange={(ev) => {
                   const [y = '', m = '', d = ''] = ev.target.value.split('-');
                   setSlot([[at, y], [offset + mo.i!, m], [offset + dd.i!, d]]);
                 }}
                 className="input w-40 tnum" />);
        j += 4;
        continue;
      }
      line.push(
        <input key={j} value={val(i)} disabled={busy} aria-label={`빈칸 ${i + 1}`}
               inputMode={t.k === 'n' ? 'decimal' : undefined}
               onChange={(ev) => setSlot([[at, ev.target.value]])}
               className={`input tnum ${t.k === 'x' ? 'w-40' : 'w-24'}`} />);
    }
    return (
      <div className="space-y-2 text-base text-ink">
        {lines.map((l, q) => <div key={q} className="flex flex-wrap items-center gap-2">{l}</div>)}
      </div>
    );
  };
  /* 단위가 붙은 자리(n)는 수치만 - 저장 전에 가린다 */
  const blanksOk = (parts: [string, number, boolean][]) => {
    for (const [tpl, offset, boxes] of parts) {
      for (const t of blankTokens(tpl, boxes)) {
        const v = (blanks[offset + (t.i ?? 0)] ?? '').trim();
        if (t.k === 'n' && v && !/^-?\d+(\.\d+)?$/.test(v)) {
          setBlankErr('단위가 붙은 칸에는 숫자만 적습니다');
          return false;
        }
      }
    }
    setBlankErr('');
    return true;
  };
  /* 시스템이 셈한 결과 칸 (sv). 고친 값이 없으면 셈한 수에서 시작한다 */
  const sysNum = cell.sv !== undefined && cell.u && cell.sv.endsWith(cell.u)
    ? cell.sv.slice(0, -cell.u.length).trim() : (cell.sv ?? '');
  const [num, setNum] = useState(() => (cell.k === 'number' ? cell.v ?? sysNum : ''));
  const [neg, setNeg] = useState(() => (cell.v ?? '').startsWith('-'));
  const [text, setText] = useState(() => (cell.k === 'text' ? cell.v ?? '' : ''));
  const [day, setDay] = useState(() => (cell.k === 'date' ? cell.v ?? '' : ''));
  const parts = (cell.v ?? '').split('~').map((x) => x.trim());
  const split = (p: string) => {
    const m = p.match(/^(\d\d\/\d\d)\s+(\d\d:\d\d)$/);
    return m ? { d: isoOf(m[1], workDate), t: m[2] } : { d: workDate, t: p };
  };
  const s = split(parts[0] ?? '');
  /*
   * 종료가 비었으면 날짜는 시작한 날에서 (사용자 2026-12-03 - 동결 시작 12/03 인데 종료 날짜가 작업일 12/02 로
   * 떠 있었다). 손으로 종료 시각만 넣으면 끝이 시작보다 앞서는 기록이 된다.
   */
  const e = parts[1] ? split(parts[1]) : { d: s.d, t: '' };

  const timeValue = (a: { d: string; t: string }, b: { d: string; t: string }) => {
    const one = (x: { d: string; t: string }) => (cell.dt && x.t ? `${mmdd(x.d)} ${x.t}` : x.t);
    return `${one(a)}~${one(b)}`;
  };
  const blank = pick ? optionBlank(pick) : null;

  return (
    <section className="max-h-[55vh] overflow-auto border-t-2 border-brand bg-surface px-4 py-4 shadow-lg">
      <p className="text-sm text-muted">{cell.sv !== undefined ? '고칠 칸' : '적을 칸'}</p>
      <p className="text-base font-semibold text-ink">{cell.lb ?? '칸'}</p>
      {cell.sv !== undefined && (
        <p className="mt-1 text-sm text-muted">
          처음 값 <span className="tnum">{cell.sv}</span>
          {cell.v && <> · 지금 <b className="tnum text-ink">{cell.v}{cell.u ? ` ${cell.u}` : ''}</b></>}
        </p>
      )}

      {cell.k === 'fill' && (
        <div className="mt-3">
          {blankLine(cell.bt ?? '', 0, !!cell.bx)}
          {blankErr && <p className="mt-2 text-sm text-danger">{blankErr}</p>}
          <button type="button" disabled={busy}
                  onClick={() => {
                    if (!blanksOk([[cell.bt ?? '', 0, !!cell.bx]])) return;
                    onSave(blanks.map((x) => (x ?? '').trim()).join('|').replace(/\|+$/, ''));
                  }}
                  className="btn-primary mt-3 w-full">저장</button>
        </div>
      )}

      {cell.k === 'choice' && cell.pre && (
        <div className="mt-3 space-y-3">
          {blankLine(cell.pre, 0)}
          <div className="grid gap-2 sm:grid-cols-2">
            {(cell.o ?? []).map((o) => (
              <button key={o} type="button" disabled={busy} onClick={() => setPick(pick === o ? '' : o)}
                      data-on={pick === o} className="tile justify-start text-left">
                {pick === o ? '■' : '□'} {o}
              </button>
            ))}
          </div>
          {pick && blankCount(pick) > 0 && blankLine(pick, nPre)}
          {blankErr && <p className="text-sm text-danger">{blankErr}</p>}
          <button type="button" disabled={busy}
                  onClick={() => { if (blanksOk([[cell.pre!, 0, false], [pick, nPre, false]])) onSave(blankValue(pick)); }}
                  className="btn-primary w-full">저장</button>
        </div>
      )}

      {cell.k === 'choice' && !cell.pre && (
        <div className="mt-3 space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {(cell.o ?? []).map((o) => (
              <button key={o} type="button" disabled={busy}
                      onClick={() => {
                        setPick(o);
                        if (cell.ax !== undefined) onSave(axValue(o, axOn));
                        else if (!optionBlank(o)) onSave(o);
                      }}
                      data-on={pick === o} className="tile justify-start text-left">
                {pick === o ? '■' : '□'} {o}
              </button>
            ))}
          </div>
          {cell.ax !== undefined && (
            <button type="button" disabled={busy}
                    onClick={() => {
                      /* 아직 고르지 않았으면 표시만 해 두고 적합 · 부적합을 누를 때 함께 저장 (누름 한 번) */
                      const on = !axOn;
                      setAxOn(on);
                      if (pick) onSave(axValue(pick, on));
                    }}
                    data-on={axOn} className="tile w-full justify-start text-left">
              {axOn ? '■' : '□'} {cell.ax}
            </button>
          )}
          {blank === 'time' && (
            <div className="space-y-2">
              {equip && (
            <EquipChips opts={equip.opts} sel={sel} onChange={setSel} busy={busy}
                        tail={cell.v && onSaveEquip ? (
                          <button type="button" disabled={busy} onClick={() => onSaveEquip(sel)}
                                  className="btn-ghost ml-auto">설비만 저장</button>
                        ) : undefined} />
          )}
              <TimePair s={{ d: workDate, t: extra.split('~')[0] ?? '' }} e={{ d: workDate, t: extra.split('~')[1] ?? '' }}
                        dated={false}
                        onDone={(a, b) => putTime(`${pick}|${a.t}~${b.t}`)} busy={busy} />
            </div>
          )}
          {blank === 'fill' && (
            <div>
              <div className="flex flex-wrap items-center gap-2 text-base text-ink">
                {pick.split(/_{2,}/).map((part, i, all) => (
                  <Fragment key={i}>
                    {/* 가로 · 세로 짝 사이 쉼표는 «*» 로 보인다 (lib/br-form fillBlanks) */}
                    {part.trim() && (
                      <span className="whitespace-nowrap">{i > 0 && i < all.length - 1 && pairSep(part) ? '*' : part.trim()}</span>
                    )}
                    {i < all.length - 1 && (
                      <input value={fills[i] ?? ''} disabled={busy} aria-label={`빈칸 ${i + 1}`} inputMode="decimal"
                             onChange={(ev) => {
                               const v = ev.target.value.replace(/\|/g, '');
                               setFills((f) => { const n = [...f]; n[i] = v; return n; });
                             }}
                             onKeyDown={(ev) => { if (ev.key === 'Enter' && !busy) onSave(fillValue()); }}
                             className="input w-28 tnum" />
                    )}
                  </Fragment>
                ))}
              </div>
              <button type="button" disabled={busy} onClick={() => onSave(fillValue())}
                      className="btn-primary mt-3 w-full">저장</button>
            </div>
          )}
          {blank === 'number' && (
            <div>
              <NumPad name="extra" label="빈칸에 적을 수" initial={extra} onChange={setExtra}
                      onEnter={() => { if (!busy && extra) onSave(`${pick}|${extra}`); }} />
              <button type="button" disabled={busy || !extra} onClick={() => onSave(`${pick}|${extra}`)}
                      className="btn-primary mt-3 w-full">저장</button>
            </div>
          )}
        </div>
      )}

      {cell.k === 'time' && (
        /*
         * 쓴 설비를 시각보다 먼저 (사용자 2026-11-27 «먼저 클릭하고 시간을 입력할수있도록»). «지금» 은 누르면 바로
         * 저장되므로 설비를 먼저 고르는 차례가 맞다. 시작 · 종료와 같은 모양의 줄로 그 위에 둔다.
         */
        <div className="mt-3 space-y-2">
          {equip && (
            <EquipChips opts={equip.opts} sel={sel} onChange={setSel} busy={busy}
                        tail={cell.v && onSaveEquip ? (
                          <button type="button" disabled={busy} onClick={() => onSaveEquip(sel)}
                                  className="btn-ghost ml-auto">설비만 저장</button>
                        ) : undefined} />
          )}
          <TimePair s={s} e={e} dated={!!cell.dt} busy={busy}
                    onDone={(a, b) => putTime(timeValue(a, b))} />
        </div>
      )}

      {cell.bb !== undefined && (
        <InfoLine className="mt-2" touch>
          기준 생산량 칸입니다. 양식의 시약 허용범위는 <b className="tnum text-ink">{cell.bb} L</b> 기준이고,
          여기 적은 양에 맞춰 시약 결과 칸의 허용범위가 셈해집니다.
        </InfoLine>
      )}
      {cell.bs && !needBasis && scaled && (
        <p className="mt-2 rounded-md bg-canvas px-3 py-2 text-sm leading-relaxed text-ink">
          기준 생산량 <b className="tnum">{basis?.value} L</b> · 허용범위 <b className="tnum">{scaled}</b>
          <button type="button" onClick={() => { setBasisNum(basis?.value ?? ''); setAskBasis(true); }}
                  className="ml-2 text-xs font-semibold text-brand underline">기준 바꾸기</button>
        </p>
      )}
      {cell.k === 'number' && needBasis && cell.bs && (
        <div className="mt-3">
          <p className="text-sm leading-relaxed text-ink">
            먼저 이번에 몇 L 를 만드는지 적으십시오. 양식의 허용범위는
            {' '}<b className="tnum">{cell.bs.base} L</b> 기준입니다.
          </p>
          <div className="mt-2">
            <NumPad name="basis" label="기준 생산량 (L)" unit="L"
                    initial={basisNum} onChange={setBasisNum} onEnter={putBasis} />
          </div>
          <button type="button" disabled={busy || !(parseFloat(basisNum) > 0)} onClick={putBasis}
                  className="btn-primary mt-3 w-full">기준 저장</button>
        </div>
      )}

      {cell.k === 'number' && !needBasis && (
        <div className="mt-3 space-y-3">
          {/* 걸린 시간 칸이면 쓴 설비를 먼저 고른다 (0181) */}
          {equip && (
            <EquipChips opts={equip.opts} sel={sel} onChange={setSel} busy={busy}
                        tail={cell.v && onSaveEquip ? (
                          <button type="button" disabled={busy} onClick={() => onSaveEquip(sel)}
                                  className="btn-ghost ml-auto">설비만 저장</button>
                        ) : undefined} />
          )}
          <NumPad name="num" label={`값${cell.u ? ` (${cell.u})` : ''}`} unit={cell.u}
                  initial={num.replace(/^-/, '')} onChange={setNum}
                  onEnter={() => {
                    const v = num.replace(/^-/, '');
                    if (!busy && v) putTime(`${neg ? '-' : ''}${v}`);
                  }} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setNeg((x) => !x)} data-on={neg} className="tile w-24 justify-center">
              {neg ? '− 영하' : '+'}
            </button>
            <button type="button" disabled={busy || !num.replace(/^-/, '')}
                    onClick={() => putTime(`${neg ? '-' : ''}${num.replace(/^-/, '')}`)}
                    className="btn-primary flex-1">저장</button>
          </div>
        </div>
      )}

      {/* 제안 값 (별첨 머리 · 따르는 원액 로트의 관리번호 · 제조일자). 누르면 바로 저장 */}
      {cell.hint && cell.v !== cell.hint && (
        <button type="button" disabled={busy} onClick={() => onSave(cell.hint!)}
                className="tile mt-3 w-full justify-start">
          <span className="text-sm text-muted">이 원액 로트의 값</span>
          <span className="font-mono text-base font-semibold text-ink">{cell.hint}</span>
        </button>
      )}

      {cell.k === 'text' && (
        <div className="mt-3">
          <textarea aria-label="적을 내용" value={text} onChange={(ev) => setText(ev.target.value)} rows={3}
                    placeholder={cell.u ? `${cell.u} 로 시작하는 번호` : '적을 내용'}
                    className="input min-h-24 w-full py-2" />
          <button type="button" disabled={busy} onClick={() => onSave(text.trim())}
                  className="btn-primary mt-3 w-full">저장</button>
        </div>
      )}

      {/* 날짜 (별첨 머리의 제조일자). «오늘» 은 누르면 바로 저장된다 - 시각의 «지금» 과 같다 */}
      {cell.k === 'date' && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <input aria-label="날짜" type="date" value={day} onChange={(ev) => setDay(ev.target.value)} className="input w-44 tnum" />
            <button type="button" disabled={busy} onClick={() => { const t = ymd(); setDay(t); onSave(t); }}
                    className="btn-ghost">오늘</button>
          </div>
          <p className="text-xs text-muted">«오늘» 은 누르면 바로 저장됩니다. 날짜를 골랐으면 «저장» 을 누르십시오.</p>
          <button type="button" disabled={busy || !day || day === cell.v} onClick={() => onSave(day)}
                  className="btn-primary w-full">저장</button>
        </div>
      )}

      <SaveError error={error} />

      <div className="mt-4 flex gap-2">
        {cell.v && (cell.sv !== undefined ? (
          /* 덮어쓴 값을 걷으면 투입 기록으로 셈한 값으로 돌아간다 */
          <button type="button" disabled={busy} onClick={() => onSave('')} className="btn-ghost">처음 값으로</button>
        ) : (
          <button type="button" disabled={busy} onClick={() => onSave('')} className="btn-danger">비우기</button>
        ))}
        <button type="button" onClick={onCancel} className="btn-ghost flex-1">닫기</button>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   서명 칸 고치기 (0140 · 사용자 2026-11-20 «이부분도 수정 가능하도록 열어주세요. 대신
   다른 계정이 수정하거나, 날짜가 다른 경우에는 사유를 적도록»)

   기록한 작업자가 아닌 계정이 고치거나, 일자가 작업일과 다르면 사유를 받는다. 같은
   판정을 DB 가 한 번 더 한다 (br_entry_who_sign). 현장에는 키보드가 없어 자주 쓰는
   사유는 눌러서 고른다.
--------------------------------------------------------------------------- */
const SIGN_WHY = ['종이 기록서에 맞춤', '다른 작업자가 한 공정', '입력 착오 정정'];

function SignEditor({ cell, sheet, busy, error, onSave, onCancel }: {
  cell: FormCell; sheet: BrSheet; busy: boolean; error: string | null;
  onSave: (v: string, why?: string) => void; onCancel: () => void;
}) {
  const isDate = cell.sg === 'date';
  const [val, setVal] = useState(cell.v ?? '');
  const [why, setWhy] = useState('');
  const changed = val !== (cell.v ?? '');
  /* 확인자 · 확인일자 칸은 확인하는 사람이 적는다 - 사유를 묻지 않는다 */
  const needWhy = !cell.ck && (!sheet.mine || (isDate && val !== sheet.workDate));
  const ready = !!val && changed && (!needWhy || why.trim().length > 0);
  const overridden = (cell.v ?? '') !== (cell.sv ?? '');

  return (
    <section className="max-h-[60vh] overflow-auto border-t-2 border-brand bg-surface px-4 py-4 shadow-lg">
      <p className="text-sm text-muted">{cell.ck ? '적을 확인 칸' : cell.sv ? '고칠 서명 칸' : '적을 서명 칸'}</p>
      <p className="text-base font-semibold text-ink">{cell.lb ?? '서명'}</p>
      {cell.sv ? (
        <p className="mt-1 text-sm text-muted">
          처음 값 <span className="tnum">{cell.sv}</span>
          {overridden && <> · 지금 <b className="tnum text-ink">{cell.v}</b></>}
        </p>
      ) : cell.v ? (
        <p className="mt-1 text-sm text-muted">지금 <b className="tnum text-ink">{cell.v}</b></p>
      ) : null}

      {isDate ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <input aria-label="날짜" type="date" value={val} max={ymd()} onChange={(ev) => setVal(ev.target.value)}
                 className="input w-44 tnum" />
          {/*
            * .tile 은 세로로 쌓는 판이라 «작업일» 과 날짜가 두 줄로 갈라져 옆 날짜 칸보다
            * 높아졌다 (사용자 2026-11-20 «이런 부분도 디자인 좀 맞추고»). 한 줄로 눕혀
            * 날짜 칸 · 사유 단추와 같은 높이로 둔다.
            */}
          <button type="button" disabled={busy} onClick={() => setVal(sheet.workDate)}
                  data-on={val === sheet.workDate} className="tile flex-row items-center gap-1.5 whitespace-nowrap">
            작업일 <span className="tnum">{sheet.workDate}</span>
          </button>
        </div>
      ) : (
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          {sheet.people.map((n) => (
            <button key={n} type="button" disabled={busy} onClick={() => setVal(n)}
                    data-on={val === n} className="tile justify-start">{n}</button>
          ))}
        </div>
      )}

      {needWhy && changed && (
        <div className="mt-3">
          <p className="text-sm font-semibold text-warn">
            {!sheet.mine ? '기록한 작업자가 아닌 계정이 고칩니다.' : `작업일(${sheet.workDate})과 다른 날입니다.`}{' '}
            사유를 적으십시오.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {SIGN_WHY.map((w) => (
              <button key={w} type="button" disabled={busy} onClick={() => setWhy(w)}
                      data-on={why === w} className="tile">{w}</button>
            ))}
          </div>
          <textarea aria-label="사유" value={why} onChange={(ev) => setWhy(ev.target.value)} rows={2} placeholder="사유"
                    className="input mt-2 min-h-20 w-full py-2" />
        </div>
      )}

      <SaveError error={error} />

      <div className="mt-4 flex flex-wrap gap-2">
        {overridden && (
          <button type="button" disabled={busy} onClick={() => onSave('')} className="btn-ghost">
            {cell.sv ? '처음 값으로' : '지우기'}
          </button>
        )}
        <button type="button" onClick={onCancel} className="btn-ghost">닫기</button>
        <button type="button" disabled={busy || !ready} onClick={() => onSave(val, why.trim())}
                className="btn-primary flex-1">저장</button>
      </div>
    </section>
  );
}

/*
 * 시작 · 종료 - "지금" 으로 찍거나 고친다. 여러 날에 걸치는 칸은 날짜도.
 *
 * «지금» 은 누르는 순간 저장된다 (UI/UX 검수 2026-11-11). 전에는 «지금» 을 누르고
 * «저장» 을 한 번 더 눌러야 했다 - 시각 한 쌍에 여섯 번. 손으로 고친 시각만
 * «저장» 을 누른다.
 */
function TimePair({ s, e, dated, busy, onDone }: {
  s: { d: string; t: string }; e: { d: string; t: string }; dated: boolean; busy: boolean;
  onDone: (a: { d: string; t: string }, b: { d: string; t: string }) => void;
}) {
  const [a, setA0] = useState(s);
  const [b, setB] = useState(e);
  /* 종료를 아직 안 적었으면 종료 날짜가 시작 날짜를 따라간다 */
  const setA = (x: { d: string; t: string }) => {
    setA0(x);
    if (!b.t) setB((y) => ({ ...y, d: x.d }));
  };
  const row = (label: '시작' | '종료', v: { d: string; t: string }, set: (x: { d: string; t: string }) => void) => (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-12 text-base font-semibold text-ink">{label}</span>
      {dated && (
        <input aria-label={`${label} 날짜`} type="date" value={v.d} onChange={(ev) => set({ ...v, d: ev.target.value })} className="input w-44 tnum" />
      )}
      {/* «오후 12:10» 과 시계 표시가 다 보이는 폭 (사용자 2026-11-20 «오른쪽 짤려서 시간 잘 안보인다») */}
      <input aria-label={`${label} 시각`} type="time" value={v.t} onChange={(ev) => set({ ...v, t: ev.target.value })} className="input w-48 tnum" />
      <button type="button" disabled={busy}
              onClick={() => {
                const now = { d: ymd(), t: hhmm() };
                set(now);
                onDone(label === '시작' ? now : a, label === '종료' ? now : b);
              }}
              className="btn-ghost">지금</button>
    </div>
  );
  return (
    <div className="space-y-2">
      {row('시작', a, setA)}
      {row('종료', b, setB)}
      <p className="text-xs text-muted">«지금» 은 누르면 바로 저장됩니다. 시각을 손으로 고쳤으면 «저장» 을 누르십시오.</p>
      <button type="button" disabled={busy || (!a.t && !b.t)} onClick={() => onDone(a, b)}
              className="btn-primary w-full">저장</button>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   원료 차감과 기록서 (정밀 점검 C · 2026-11-27)

   원액 제조 때 차감한 원료(재고)와 PBS 제조기록서에 적은 부여로트번호 · 결과를 품목마다
   나란히 둔다. 같은 사실을 두 곳에 적으므로 갈리면 보이게 한다. 판정하지 않고 막지 않는다 -
   다른 줄이 있으면 펼쳐 둔다.
--------------------------------------------------------------------------- */
function SolutionCheckPanel({ rows }: { rows: SolutionCheckRow[] }) {
  const diff = rows.filter((r) => r.state === 'diff').length;
  const blank = rows.filter((r) => r.state === 'blank').length;
  const q = (n: number | null, u: string) => (n === null ? '' : `${Number(n.toFixed(4)).toLocaleString('ko-KR')} ${u}`);
  const tag = (s: SolutionCheckRow['state']) =>
    s === 'diff' ? <Tag tone="warn">다름</Tag> : s === 'blank' ? <Tag>안 적음</Tag> : <Tag tone="ok">같음</Tag>;
  return (
    <details open={diff > 0} className="mx-auto mb-3 max-w-3xl rounded-md border border-line-soft bg-surface px-3 py-2">
      <summary className="cursor-pointer py-4 leading-6 text-sm font-semibold text-ink">
        원료 차감과 기록서{' '}
        {diff > 0 ? <Tag tone="warn">다름 {diff}</Tag> : blank > 0 ? <Tag>안 적음 {blank}</Tag> : <Tag tone="ok">같음</Tag>}
      </summary>
      <div className="qd-table-scroll mt-2">
        <table className="qd-table qd-table--hangul">
          <thead>
            <tr>
              <th className="th">원료</th>
              <th className="th">원액 제조 때 차감</th>
              <th className="th">기록서에 적은 값</th>
              <th className="th" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code}>
                <td className="td">
                  <div className="text-sm">{r.name}</div>
                  <div className="font-mono text-xs text-faint">{r.code}</div>
                </td>
                <td className="td tnum">{r.usedLots.length ? `${r.usedLots.join(', ')} · ${q(r.usedQty, r.uom)}` : '차감 없음'}</td>
                <td className="td tnum">
                  {[r.writtenLot, q(r.writtenQty, r.uom)].filter(Boolean).join(' · ') || <span className="text-faint">-</span>}
                </td>
                <td className="td">{tag(r.state)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
