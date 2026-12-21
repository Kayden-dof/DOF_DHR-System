/* ===========================================================================
   0226 · 무게로 사는 자재 - 입고 때 받은 양을 발주 단위로도 적고, 그 단위로 발주를 마감한다
   (사용자 2026-12-16 «이부분 발주가 125장이 아니고 Kg 단위여야 할거 같음. 5Kg 발주 했고 5Kg 들어왔는데
   장수가 63장인거임»)

   돼지진피(RM-006)는 kg 으로 사고 장으로 쓴다. 1 kg 이 몇 장인지는 두께 · 손질에 따라 로트마다 다르다.
   발주 때 적은 «1 kg = 25장» 은 어림이라, 5 kg 발주(사용 단위로 125장)에 5 kg 이 다 들어와도 실제 63장이면
   입고 누계(po_received · 사용 단위)가 125 에 닿지 않아 발주가 «입고 기다리는 발주» 에 계속 남았다.

   ── 무엇을 더하나 ─────────────────────────────────────────────────────────
     material_lot.order_qty   입고 때 받은 양 (그 로트가 붙은 발주의 발주 단위, 예: 5 kg). 비면 모른다

   ── 마감 판정 ─────────────────────────────────────────────────────────────
   발주 단위를 따로 적은 발주(order_uom · 0170)는 발주 단위로 센다:
     받은 양 = 로트마다 order_qty, 그 값이 없는 로트는 사용 단위 입고량 x (order_qty ÷ qty)  ← 발주 때 환산
   그 합이 발주 order_qty 에 닿으면 입고 완료. 사용 단위로 낸 발주는 전과 같다 (po_received >= qty).

   미입고(on_order)를 세는 곳은 전부 status = 'ORDERED' 인 발주만 본다. 입고 완료가 되면 남은 장 수
   (125 - 63 = 62)는 더 이상 «오는 중» 으로 세지 않는다 - 실제로 더 오지 않으니 맞다.
=========================================================================== */

alter table material_lot add column if not exists order_qty numeric;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'material_lot_order_qty_ck') then
    alter table material_lot add constraint material_lot_order_qty_ck check (order_qty is null or order_qty > 0);
  end if;
end $$;

comment on column material_lot.order_qty is
  '입고 때 받은 양 - 붙은 발주의 발주 단위로 (예: 5 kg). 무게로 사서 장으로 쓰는 자재처럼 환산이 로트마다 다를 때 (0226)';


-- ── 그 발주로 받은 양 (발주 단위) ──────────────────────────────────────────
create or replace function po_received_order(p_po uuid)
returns numeric language sql stable
set search_path = public, pg_temp as $$
  select case when po.order_qty is null then null
              else coalesce((select sum(coalesce(ml.order_qty, ml.qty_received * po.order_qty / po.qty))
                               from material_lot ml where ml.purchase_order_id = po.id), 0)
         end
    from purchase_order po where po.id = p_po
$$;

comment on function po_received_order(uuid) is
  '그 발주로 받은 양을 발주 단위로. 로트에 적은 order_qty, 없으면 사용 단위 입고량을 발주 때 환산으로. 사용 단위로 낸 발주는 null (0226)';

grant execute on function po_received_order(uuid) to app_role, app_readonly;


-- ── 마감: 발주 단위로 낸 발주는 발주 단위로 ─────────────────────────────────
create or replace function sync_po_status(p_po uuid)
returns void language plpgsql
set search_path = public, pg_temp as $$
declare want text;
begin
  if p_po is null then return; end if;

  /* 취소된 발주는 건드리지 않는다 (0102) */
  select case when (case when po.order_qty is not null
                         then po_received_order(po.id) >= po.order_qty - 1e-9   -- 0226
                         else po_received(po.id) >= po.qty end)
              then 'RECEIVED' else 'ORDERED' end
    into want
    from purchase_order po
   where po.id = p_po and po.status <> 'CANCELLED';

  if want is null then return; end if;

  /* 값이 같으면 쓰지 않는다 - 감사추적에 빈 변경이 쌓이지 않게 (0102) */
  update purchase_order set status = want
   where id = p_po and status is distinct from want;
end $$;

comment on function sync_po_status(uuid) is
  '입고 누계가 발주 수량에 닿았는지로 발주 상태를 맞춘다. 발주 단위를 적은 발주는 발주 단위로 센다 (0226). 취소는 되돌리지 않는다';

revoke all on function sync_po_status(uuid) from public;
grant execute on function sync_po_status(uuid) to app_role;


-- ── 발주 단위 · 수량을 고치면 다시 센다 (자료 정정 · 이관 뒤 손질) ───────────────
create or replace function trg_po_resync()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  perform sync_po_status(new.id);
  return null;
end $$;

drop trigger if exists purchase_order_resync on purchase_order;
create trigger purchase_order_resync after update of qty, order_qty, order_uom
  on purchase_order for each row
  when (old.qty is distinct from new.qty or old.order_qty is distinct from new.order_qty
        or old.order_uom is distinct from new.order_uom)
  execute function trg_po_resync();


-- ── 단가: 무게로 산 로트는 받은 kg 로 나눈다 ─────────────────────────────────
--
-- 발주의 개당 단가(po_price · 0195)는 발주 금액 ÷ 사용 단위 수량(125장)이다. 실제로 63장이 왔으면 장당 값이
-- 절반으로 잡혀 원가가 반쪽이 된다. 발주 단위로 받은 양을 적은 로트는
--     장당 = 발주 금액 ÷ 발주 kg x 받은 kg ÷ 받은 장 수
-- 로 셈한다. 사람이 다른 단가를 적었으면 그 값을 둔다 (발주 단가와 같거나 비었을 때만 채운다 - 0205 와 같은 규율).
create or replace function po_lot_price(p_per_usage numeric, p_po_qty numeric, p_po_order_qty numeric,
                                        p_lot_order_qty numeric, p_lot_qty numeric)
returns numeric language sql immutable
set search_path = pg_catalog, pg_temp as $fn$
  select case when p_per_usage is null then null
              when p_po_order_qty is null or p_lot_order_qty is null or coalesce(p_lot_qty, 0) = 0 then p_per_usage
              else round(p_per_usage * p_po_qty / p_po_order_qty * p_lot_order_qty / p_lot_qty, 4)
         end
$fn$;

comment on function po_lot_price(numeric, numeric, numeric, numeric, numeric) is
  '발주로 들어온 로트의 사용 단위 단가. 발주 단위로 받은 양을 적은 로트는 발주 금액 ÷ 발주 단위 x 받은 양 ÷ 받은 사용 단위 수 (0226)';

grant execute on function po_lot_price(numeric, numeric, numeric, numeric, numeric) to app_role, app_readonly;

create or replace function trg_ml_order_price()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare po purchase_order; v_po numeric;
begin
  if new.purchase_order_id is null or new.is_research or new.order_qty is null then
    return new;
  end if;
  select * into po from purchase_order where id = new.purchase_order_id;
  if po.order_qty is null then return new; end if;
  v_po := po_price(po.id);
  if v_po is null then return new; end if;
  if new.unit_price is null or abs(new.unit_price - v_po) < 0.005
     or (tg_op = 'UPDATE' and old.unit_price is not null
         and abs(old.unit_price - po_lot_price(v_po, po.qty, po.order_qty, old.order_qty, old.qty_received)) < 0.005
         and new.unit_price is not distinct from old.unit_price) then
    new.unit_price := po_lot_price(v_po, po.qty, po.order_qty, new.order_qty, new.qty_received);
  end if;
  return new;
end $fn$;

drop trigger if exists material_lot_order_price on material_lot;
create trigger material_lot_order_price before insert or update of order_qty, purchase_order_id
  on material_lot for each row execute function trg_ml_order_price();

/* 발주 금액을 고치면 이은 로트 단가도 (0205) - 무게로 받은 로트는 위 셈으로 */
create or replace function trg_po_lot_price()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_old numeric; v_new numeric;
begin
  v_old := coalesce(old.doc_amount / nullif(old.qty, 0), old.unit_price, old.total_amount / nullif(old.qty, 0));
  v_new := po_price(new.id);
  if v_new is null or v_new is not distinct from v_old then
    return null;
  end if;
  update material_lot ml
     set unit_price = po_lot_price(v_new, new.qty, new.order_qty, ml.order_qty, ml.qty_received)
   where ml.purchase_order_id = new.id and not ml.is_research
     and (ml.unit_price is null
          or (v_old is not null
              and abs(ml.unit_price - po_lot_price(v_old, old.qty, old.order_qty, ml.order_qty, ml.qty_received)) < 0.005));
  return null;
end $fn$;
