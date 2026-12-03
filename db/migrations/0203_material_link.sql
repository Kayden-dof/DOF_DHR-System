/* ===========================================================================
   0203 · 자재 로트 · 발주 · 유효기한 - 연결 감사 묶음 B (사용자 2026-12-03 «서로간의 데이터 연결이
   끊이지 않도록 연결해놔줄것»)

   ── 1. 발주와 입고 로트의 품목이 같다 (감사 5-1) ──────────────────────────────────
   쓰지 않음으로 내린 품목의 열린 발주를 입고 창에서 열면 품목 목록에 그 품목이 없어 첫 품목으로 바뀐 채 입고되고,
   발주는 «입고 완료» 가 되었다. 로트가 발주에 이어지면 그 발주의 품목이어야 한다.

   ── 2. 자재 로트를 지우면 발주 상태를 다시 센다 (감사 5-5) ─────────────────────────────
   상태 트리거가 insert · update 에만 있어, 입고 로트를 지운 발주는 «입고 완료 · 0/300» 으로 남아 다시 이을 수 없었다.

   ── 3. 유효기한을 고치면 기한 경과 상태가 따라간다 (감사 5-12) ───────────────────────
   매일 돌아 «기한 경과» 로 넘기기만 하고 되돌리는 길이 없어, 기한 오기를 고쳐도 로트가 투입 · 재고에서 빠진 채였다.
   고친 기한이 오늘 이후면 사용 가능(남은 양이 없으면 소진)으로, 오늘보다 앞이면 바로 기한 경과로.

   투입 판정(기한 경과 · 폐기 로트)은 더 막지 않는다 - 경고만(§2, SL-15 · RM-01). 관리자 투입 정정 목록에 그 배치에
   장입한 원재료 로트가 나오던 것(감사 1-5)은 화면에서 뺀다 - 지시된 원재료를 기입한 것은 받아 왔다(RM-03).

   다시 돌려도 된다 (함수 · 트리거는 다시 정의).
=========================================================================== */


/* === 1. 발주와 입고 로트의 품목 ============================================== */
create or replace function trg_ml_po_item()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_po text; v_want text; v_got text;
begin
  if new.purchase_order_id is null then
    return new;
  end if;
  select po.po_no, i.code || ' ' || i.name into v_po, v_want
    from purchase_order po join item i on i.id = po.item_id
   where po.id = new.purchase_order_id and po.item_id is distinct from new.item_id;
  if v_po is not null then
    select code || ' ' || name into v_got from item where id = new.item_id;
    raise exception '발주 %은(는) %의 발주입니다. 입고할 품목(%)과 다릅니다. 품목을 맞추거나 발주 연결을 빼십시오',
      v_po, v_want, v_got;
  end if;
  return new;
end $fn$;
drop trigger if exists material_lot_po_item on material_lot;
create trigger material_lot_po_item before insert or update of purchase_order_id, item_id on material_lot
  for each row execute function trg_ml_po_item();


/* === 2. 로트를 지우면 발주 상태를 다시 센다 ====================================== */
create or replace function trg_ml_po_status()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    perform sync_po_status(old.purchase_order_id);
    return null;
  end if;
  /* 로트가 다른 발주로 옮겨 붙었으면 양쪽을 다시 센다 */
  if tg_op = 'UPDATE' and old.purchase_order_id is distinct from new.purchase_order_id then
    perform sync_po_status(old.purchase_order_id);
  end if;
  perform sync_po_status(new.purchase_order_id);
  return null;
end $$;
drop trigger if exists material_lot_po_status on material_lot;
create trigger material_lot_po_status after insert or update or delete
  on material_lot for each row execute function trg_ml_po_status();


/* === 3. 유효기한을 고치면 상태가 따라간다 ======================================= */
create or replace function trg_ml_expiry_status()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_today date := (timezone('Asia/Seoul', now()))::date;
begin
  if new.expiry_date is distinct from old.expiry_date and new.status is not distinct from old.status then
    if old.status = 'EXPIRED' and (new.expiry_date is null or new.expiry_date >= v_today) then
      new.status := case when new.qty_available > 0 then 'AVAILABLE' else 'CONSUMED' end;
    elsif old.status = 'AVAILABLE' and new.expiry_date is not null and new.expiry_date < v_today then
      new.status := 'EXPIRED';
    end if;
  end if;
  return new;
end $fn$;
drop trigger if exists material_lot_expiry_status on material_lot;
create trigger material_lot_expiry_status before update of expiry_date on material_lot
  for each row execute function trg_ml_expiry_status();
