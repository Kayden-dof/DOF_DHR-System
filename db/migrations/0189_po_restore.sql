/* ===========================================================================
   0189 · 발주 취소 되돌리기 (사용자 2026-11-30)

   «아 내가 잘못해서 차트라벨 발주 취소했는데.. 이거 취소한걸 되돌리는 기능도 있으면 좋겠는데?»

   취소는 상태를 CANCELLED 로 바꿀 뿐 기록은 남는다 (자재 › 발주 «취소»). 되돌리기는 그 발주를 다시 발주중으로 돌리고,
   받은 양에 맞춰 상태를 다시 센다 (sync_po_status · 0102) - 취소 전에 다 받은 발주면 입고 완료가 된다.
   취소된 발주가 아니면 거부한다. 바뀐 것은 감사추적에 남는다 (purchase_order 감사 트리거).

   새 함수 하나. 표 · 옛 함수는 건드리지 않는다. 다시 돌려도 된다.
=========================================================================== */

create or replace function restore_po(p_po uuid)
returns text language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v text;
begin
  update purchase_order set status = 'ORDERED' where id = p_po and status = 'CANCELLED';
  if not found then
    raise exception '취소된 발주가 아닙니다';
  end if;
  perform sync_po_status(p_po);
  select status::text into v from purchase_order where id = p_po;
  return v;
end $fn$;

comment on function restore_po(uuid) is
  '취소한 발주를 되돌린다 - 발주중으로 돌리고 받은 양으로 상태를 다시 센다. 취소된 발주가 아니면 거부 (0189)';

revoke all on function restore_po(uuid) from public;
grant execute on function restore_po(uuid) to app_role;
