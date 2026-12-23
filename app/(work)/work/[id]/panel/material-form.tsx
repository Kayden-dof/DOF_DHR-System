'use client';

import { useState } from 'react';
import { useActionState } from '@/components/keep-form';
import Link from 'next/link';
import type { FormState } from '@/lib/forms';
import { daysUntilKST } from '@/lib/kst';
import { fmtDate, num } from '@/lib/fmt';
import { Msg, Tag } from '@/components/ui';
import NumPad from '@/components/num-pad';
import { SolutionLotForm } from '@/app/(admin)/material/movement/movement-forms';
import { altSuffix } from '@/lib/units';
import { issueMaterial } from '../../actions';
import { lotLeft, type LotOpt, type Op, type Rec } from './shared';
import { InfoLine } from '@/components/info-tip';

export function MaterialForm({ woId, rec, op, lots, sheets, loadUnit, expiryWarnDays }: {
  woId: string; rec: Rec; op: Op; lots: LotOpt[]; sheets: number;
  loadUnit: string | null; expiryWarnDays: number;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(issueMaterial, {});
  const [lotId, setLotId] = useState('');
  /*
   * 구성표 밖 로트도 고를 수 있게 한다 (사용자 2026-11-11 «기록에 없는 경우라면 버튼
   * 한번 더 눌러서 전체 리스트»). 전에는 구성표에 자재가 있으면 그 밖의 로트는 고를
   * 길이 없었다. 고른 것은 그대로 기록되고 검토가 «표준서 밖» 으로 짚는다 (0135).
   */
  const [all, setAll] = useState(false);

  const bomItems = new Set(op.bom.map((b) => b.item_id));
  const listed = lots.filter((l) => bomItems.size === 0 || bomItems.has(l.item_id));
  const pool = all ? lots : listed;
  const lot = pool.find((l) => l.id === lotId);
  const bom = op.bom.find((b) => b.item_id === lot?.item_id);
  /* 개당 자재는 이 기록의 개수로 (0194 expected_units). 공정 단위 값(required)은 그 배치의 개수다 */
  const reqOf = (b: Op['bom'][number]): string | null =>
    b.per_unit != null && rec.units != null ? String(Number(b.per_unit) * rec.units) : b.required;
  const needRaw = bom ? reqOf(bom) : null;
  const need = needRaw ? Number(needRaw) : null;

  /*
   * 이 공정에 무엇이 들어가는지 먼저 보인다 (사용자 요청 2026-09-01).
   *
   * 전에는 머리줄에 "자재 3종" 이라는 숫자만 있었다. 무엇 셋인지는 공정 마감을
   * 눌러 막혀야 알았다. 작업자가 종이 제조기록서를 따로 펴 놓고 대조하고 있었던
   * 셈이다.
   *
   * 기록된 것과 아직인 것을 함께 표시하되 **판정하지 않는다** (§1). "빠졌다"
   * 가 아니라 "아직 기록되지 않았다" 이고, S05 는 해당없음 사유를 적으면
   * 넘어간다 - 정말 안 쓰는 경우가 있기 때문이다.
   *
   * 원재료는 여기 없다. 지시서에 이미 지정되어 있어 자재 구성표에 넣지 않는다 (§5).
   */
  const recordedItems = new Set(rec.issues.map((x) => x.item_id));

  const guide = op.bom.length === 0 ? (
    <p className="rounded-lg border border-line bg-surface-sub px-3.5 py-3 text-sm leading-relaxed text-muted">
      이 공정은 자재 구성표에 등록된 자재가 없습니다. 원재료는 작업 지시서에
      이미 지정되어 있습니다.
    </p>
  ) : (
    <div className="rounded-lg border border-line bg-surface-sub p-3">
      <p className="text-xs font-semibold tracking-wide text-muted">이 공정에 들어가는 자재</p>
      <ul className="mt-2 space-y-1.5">
        {op.bom.map((b) => {
          const done = recordedItems.has(b.item_id);
          const noLot = b.lot_tracked === false;
          return (
            <li key={b.item_id} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className={done || noLot ? 'text-muted' : 'font-semibold text-ink'}>
                  <span className={done ? 'line-through' : ''}>{b.item_name}</span>
                </span>
                <span className="ml-1.5 font-mono text-xs text-faint">{b.item_code}</span>
              </span>
              <span className="shrink-0 text-xs tnum">
                {reqOf(b) !== null && reqOf(b) !== undefined && (
                  <span className="text-muted">
                    예상 {num(reqOf(b))}
                    {b.per_unit == null && b.required_max != null && Number(b.required_max) > Number(b.required)
                      ? `~${num(b.required_max)}` : ''} {b.usage_uom}{altSuffix(reqOf(b), b)}
                  </span>
                )}
                {noLot ? (
                  <span className="ml-2 text-muted">로트 없음</span>
                ) : (
                  <span className={`ml-2 font-semibold ${done ? 'text-brand' : 'text-warn'}`}>
                    {done ? '기록함' : '아직'}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <InfoLine className="mt-2" touch>
        예상 수량은 자재 구성표와 장입 {sheets}{loadUnit ?? ''}으로 계산한 값입니다. 실제로 넣은
        양이 다르면 그대로 적으십시오.
      </InfoLine>
    </div>
  );

  /*
   * 원액(20X PBS)은 재고부터 보인다 (사용자 2026-11-25 «최초로 20X PBS 를 입력할때 재고가 있으면
   * 재고번호를 띄우는걸로 하고, 없으면 제조기록서를 작성하는쪽으로»). 이 기록에 아직 넣지 않은 원액만
   * 본다. 재고가 없으면 그 자리에서 만든다 - 원료가 차감되고 원액 로트가 서며, 서면 이 자리에 재고로
   * 나온다. 그 로트의 PBS 제조기록서는 현장 원액 화면(/work/solution/[id])에서 적는다.
   */
  const solutionNeeds = op.bom.filter((b) => b.solution && !recordedItems.has(b.item_id));
  const solutionBlock = solutionNeeds.length === 0 ? null : (
    <div className="space-y-3">
      {solutionNeeds.map((b) => {
        const stock = lots.filter((l) => l.item_id === b.item_id && (Number(l.qty_available) > 0 || l.research));
        return stock.length > 0 ? (
          <div key={b.item_id}
               className="rounded-lg border border-line bg-surface-sub px-3.5 py-3 text-sm leading-relaxed text-ink">
            <p><b>{b.item_name}</b> 재고가 있습니다. 쓸 로트를 고르십시오.</p>
            <ul className="mt-2 space-y-2">
              {stock.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <button type="button" onClick={() => setLotId(l.id)} data-on={lotId === l.id}
                          className="tile font-mono text-base font-semibold">
                    {l.lot_no}
                  </button>
                  <span className="text-xs text-muted">
                    {lotLeft(l)}
                    {l.expiry_date && <> · 기한 <span className="tnum">{fmtDate(l.expiry_date)}</span></>}
                  </span>
                  {!l.research && (
                    <Link href={`/work/solution/${l.id}?wo=${woId}`}
                          className="text-xs font-semibold text-brand underline">
                      {l.sheet_entries ? '제조기록서 보기' : '제조기록서 아직 · 적기'}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div key={b.item_id}
               className="rounded-lg border border-warn/40 bg-warn-bg px-3.5 py-3 text-sm leading-relaxed text-ink">
            <p><b>{b.item_name}</b> 재고가 없습니다. 지금 만들고 그 로트의 제조기록서를 적으십시오.</p>
            <InfoLine className="mt-1" touch>
              만들면 원료가 차감되고 원액 로트가 섭니다. 그 로트가 이 자리에 재고로 나오고, 거기서
              제조기록서로 갑니다.
            </InfoLine>
            <div className="mt-2 rounded-lg border border-line bg-surface">
              <SolutionLotForm fixed lots={lots.filter((l) => !l.solution && !l.research)}
                               items={[{ id: b.item_id, code: b.item_code, name: b.item_name,
                                         usage_uom: b.usage_uom, shelf_life_months: b.shelf_life_months ?? null }]} />
            </div>
          </div>
        );
      })}
    </div>
  );

  const widen = !all && lots.length > listed.length && (
    <button type="button" onClick={() => setAll(true)} className="btn-ghost w-full">
      전체 자재 로트 보기 ({lots.length - listed.length})
    </button>
  );

  if (pool.length === 0) {
    /* 로트 없이 쓰는 소모품만 걸린 공정이면 적을 것이 없다. 입고를 요청할 일도 아니다 */
    const allNoLot = op.bom.length > 0 && op.bom.every((b) => b.lot_tracked === false);
    return (
      <div className="space-y-4 py-4">
        {solutionBlock}
        {guide}
        <p className="text-sm leading-relaxed text-muted">
          {allNoLot
            ? '이 공정의 자재는 로트 없이 쓰는 소모품이라 적을 것이 없습니다. 공정 마감으로 넘어가십시오.'
            : '이 공정에 넣을 수 있는 자재 로트가 없습니다. 관리자에게 입고를 요청하십시오.'}
        </p>
        {widen}
      </div>
    );
  }

  return (
    <>
    {/* 원액 제조 폼은 그 자체가 폼이라 투입 폼 밖에 둔다 */}
    {solutionBlock && <div className="pt-4">{solutionBlock}</div>}
    <form action={action} className="space-y-4 py-4">
      <input type="hidden" name="work_order_id" value={woId} />
      <input type="hidden" name="process_record_id" value={rec.id} />
      <input type="hidden" name="material_lot_id" value={lotId} />

      {guide}

      <div>
        <span className="label">자재 로트</span>
        <div className="grid gap-2 sm:grid-cols-2">
          {/*
            * 로트는 유효기한 순으로 온다 (work/[id]/page.tsx 의 order by).
            * 그런데 기한을 그리지 않아, 왜 그 차례인지도 무엇이 임박했는지도
            * 화면에 없었다. 임박 경고는 관리자 현황 화면에만 있었고 정작
            * 로트를 집는 사람은 못 봤다 (사용자 지적 2026-09-10).
            *
            * 표시일 뿐 막지 않는다. 기한이 지난 로트라도 고를 수 있다 -
            * 차단은 S01~S05 뿐이다 (§2).
            */}
          {pool.map((l) => {
            /* 날짜는 글자다. Date 산술은 자정 언저리에서 하루 밀린다 (lib/kst) */
            const left = daysUntilKST(l.expiry_date);
            const over = left !== null && left < 0;
            const soon = left !== null && left >= 0 && left < expiryWarnDays;
            return (
              <button key={l.id} type="button" onClick={() => setLotId(l.id)}
                      data-on={lotId === l.id} className="tile">
                <span className="flex flex-wrap items-center gap-2 font-mono text-base font-semibold">
                  {l.lot_no}
                  {bomItems.size > 0 && !bomItems.has(l.item_id) && (
                    <Tag tone="warn">구성표 밖</Tag>
                  )}
                </span>
                <span className="text-xs text-muted">
                  {l.item_name} · {lotLeft(l)}
                </span>
                {l.expiry_date && (
                  <span className={`tnum text-xs ${
                    over ? 'font-semibold text-danger'
                    : soon ? 'font-semibold text-warn' : 'text-faint'}`}>
                    {fmtDate(l.expiry_date)}
                    {over ? ' · 기한 지남' : soon ? ` · ${left}일 남음` : ''}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {widen && <div className="mt-2">{widen}</div>}
        {all && bomItems.size > 0 && (
          <InfoLine className="mt-2" touch>
            «구성표 밖» 로트는 이 공정의 자재 구성표에 없는 품목입니다. 넣으면 그대로 기록되고,
            제품표준서는 바뀌지 않으며, 검토에서 짚습니다.
          </InfoLine>
        )}
      </div>

      {lot && (
        <NumPad
          /*
           * 로트를 고를 때마다 패드를 새로 만든다. key 가 없으면 앞 로트의
           * 예상값이 그대로 남아 다음 자재에 딸려 들어간다.
           */
          key={lot.id}
          name="qty"
          label={`투입 수량 (${lot.usage_uom})`}
          unit={lot.usage_uom}
          max={lot.research ? undefined : Number(lot.qty_available)}
          /*
           * 자재 구성표에서 계산한 예상 소요량을 미리 채운다. 장갑 낀 손으로
           * 같은 숫자를 매번 찍는 일을 없앤다.
           *
           * 채워 넣은 값이지 확인된 값이 아니다. 그래서 아래에 예상값임을 그대로
           * 적어 두고, 다르면 지우고 실제 넣은 양을 적게 한다. 시스템은 둘을
           * 비교해 판정하지 않는다 (§7 "예정과 실제가 달라도 고쳐주지 않는다").
           */
          initial={need !== null ? String(need) : ''}
          hint={
            need !== null ? (
              <>
                자재 구성표 기준 장입 {sheets}{loadUnit ?? ''}의 <b className="text-ink">예상</b> 소요량{' '}
                <b className="text-ink tnum">{need} {lot.usage_uom}</b>을 미리 채웠습니다.
                실제로 넣은 양이 다르면 고쳐 입력하십시오.
              </>
            ) : null
          }
        />
      )}

      <Msg state={state} />

      {/* 폰에서는 이 단추가 화면 아래에 붙어 따라온다 - 로트 목록이 길다 (.phone-dock · 사용자 2026-12-17) */}
      <div className="phone-dock">
        <button type="submit" disabled={pending || !lotId} className="btn-primary w-full">
          {pending ? '기록하는 중' : '자재 기록'}
        </button>
      </div>
    </form>
    </>
  );
}
