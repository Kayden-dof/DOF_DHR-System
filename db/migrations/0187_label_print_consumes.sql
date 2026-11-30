/* ===========================================================================
   0187 · 라벨 출력 수량으로 그 라벨 재고도 줄인다 - 차트 라벨 (사용자 2026-11-30 «차트 라벨도 출력 수량으로 재고 차감해줘»)

   0186 은 라벨 출력으로 리본만 줄였다. 차트 라벨(PM-029)은 구성표 밖이라 투입으로 적는 자리가 없어 아무 데서도
   줄지 않았다. 무지 라벨(PM-006)은 구성표 자재라 투입으로 줄이므로 여기서 다시 줄이지 않는다.

     item.print_consumes  라벨 출력 수량만큼 그 라벨 재고도 줄인다

   줄이는 길은 리본과 같다 - 재고 증감(조정 · 사유 '라벨 출력' · label_print_id), 오래된 입고부터, 모자라면 있는
   만큼만. 출력 줄을 지우면 0186 의 지우기 트리거가 label_print_id 로 줄인 것을 모두 되돌린다.

   다시 돌려도 된다. 자료는 넣지 않는다.
=========================================================================== */

alter table item add column if not exists print_consumes boolean not null default false;
comment on column item.print_consumes is '라벨 출력 수량만큼 그 라벨 재고도 줄인다 - 구성표 밖이라 투입으로 줄지 않는 라벨 (0187)';

create or replace function trg_label_print_after()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_wo uuid; v_left numeric; v_take numeric; l record; v_label text; v_m numeric; v_self boolean;
begin
  select work_order_id into v_wo from process_record where id = new.process_record_id;
  select code, print_consumes into v_label, v_self from item where id = new.label_item_id;

  /* 리본 (0186) */
  if new.ribbon_qty is not null and new.ribbon_qty > 0 then
    v_m := new.qty * (select ribbon_mm from item where id = new.label_item_id) / 1000.0;
    v_left := new.ribbon_qty;
    for l in
      select id, qty_available from material_lot
       where item_id = new.ribbon_item_id and status = 'AVAILABLE' and qty_available > 0
         and (expiry_date is null or expiry_date >= (now() at time zone 'Asia/Seoul')::date)
       order by received_at, lot_no
       for update
    loop
      exit when v_left <= 0;
      v_take := least(v_left, l.qty_available);
      insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail,
                                  registered_by, label_print_id)
      values (l.id, 'ADJUSTMENT', -v_take, v_wo, '라벨 출력',
              format('%s %s장 출력 · 리본 %s m', v_label, new.qty, round(v_m, 2)),
              new.recorded_by, new.id);
      v_left := v_left - v_take;
    end loop;
  end if;

  /* 그 라벨 (0187) - 출력한 장수만큼 */
  if coalesce(v_self, false) then
    v_left := new.qty;
    for l in
      select id, qty_available from material_lot
       where item_id = new.label_item_id and status = 'AVAILABLE' and qty_available > 0
         and (expiry_date is null or expiry_date >= (now() at time zone 'Asia/Seoul')::date)
       order by received_at, lot_no
       for update
    loop
      exit when v_left <= 0;
      v_take := least(v_left, l.qty_available);
      insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail,
                                  registered_by, label_print_id)
      values (l.id, 'ADJUSTMENT', -v_take, v_wo, '라벨 출력',
              format('%s %s장 출력', v_label, new.qty), new.recorded_by, new.id);
      v_left := v_left - v_take;
    end loop;
  end if;
  return new;
end $fn$;
comment on function trg_label_print_after() is
  '라벨 출력 줄을 넣으면 리본(0186)과, print_consumes 인 라벨은 그 라벨 재고(0187)를 재고 증감으로 줄인다';
