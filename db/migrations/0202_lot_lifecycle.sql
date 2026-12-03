/* ===========================================================================
   0202 · 제품 로트 생애 한 벌 - 연결 감사 묶음 A (사용자 2026-12-03 «전체 연결이 어떻게 되어있는지 전수 감사를
   해서 서로간의 데이터 연결이 끊이지 않도록 연결해놔줄것»)

   출고 · 인계 · 불량 · 멸균 위탁 · 배치 취소 · 손 상태 바꾸기가 같은 로트의 수량과 상태를 저마다 다른 규칙으로
   움직였다. 고치는 것:

   ── 1. 0 이 된 로트는 수량이 돌아오면 그 전 상태로 (감사 4-1 · 4-11) ─────────────────────
   출고 지우기(0180)와 인계 취소(0201)는 상태가 «출고 완료» 일 때만 되돌렸다. 나머지를 불량으로 0 을 만들어
   «폐기» 가 된 로트는 출고를 지우면 수량 70 · 상태 폐기로 남아 출고 · 인계 · 덮인 개수에서 빠지고 재고에만 보였다.
   이제 남은 수량이 0 이 되며 «출고 완료» · «폐기» 가 될 때 그 전 상태(zeroed_from)를 남기고, 수량이 돌아오면
   그 상태로 돌린다. 출고 지우기는 지금처럼 그 출고의 lot_status_before 를 먼저 쓴다. 남은 수량이 있는데 손으로
   «폐기» 한 로트는 돌리지 않는다 - 사람이 정한 것이다.

   ── 2. 인계도 멸균 출고 상한에 든다 (감사 4-2 · 4-5) ────────────────────────────────
   출고 상한은 «보고서 있는 멸균 수량 - 출고 합» 이었다. 인계(0201)도 남은 수량을 줄이지만 셈에 없어, 멸균된 60개를
   인계하고도 멸균 안 된 것까지 나갈 수 있었다. 어느 개체를 넘겼는지 기록이 없으므로 인계는 멸균된 것에서 먼저
   나간 것으로 센다 - 출고 쪽이 안전하다. 출고 전 검사(DB)도 lot_ship_left 와 같이 상태를 본다. 화면을 열어 둔 사이
   다른 사람이 «폐기» 한 로트가 나가지 않는다.

   ── 3. 멸균 위탁은 보낼 수 있는 수량까지 (감사 4-3 · 4-4) ──────────────────────────────
   위탁 수량에 상한이 없고 목록이 이미 담은 수량을 빼지 않아, 같은 실물을 두 위탁에 담을 수 있었다(멸균 합 > 생산).
   일부만 멸균한 로트의 나머지는 «검사» 상태라 목록에 없어 갈 길이 없었다.
     lot_steril_room = 남은 수량 - 회수 전 위탁에 담긴 것 - (회수된 멸균분 - 출고 - 인계)
   목록 · 폼 기본값 · 위탁 줄 넣기가 이 하나를 쓴다. 상태가 포장 · 멸균 중 · 검사 · 승인이면 목록에 오른다.

   ── 4. 남은 로트가 있는 배치는 취소하지 않는다 (감사 3-1) ───────────────────────────────
   재단 뒤에도 취소할 수 있었고, 취소해도 로트는 그대로라 재고 · 계획 «완제품 재고» · 경영 생산 · 멸균 목록에 남았다.
   로트를 불량으로 처리하거나 폐기 상태로 바꾼 뒤에 취소한다. 종료한 배치는 취소하지 않는다.
   완제품 재고(v_finished_stock)는 폐기 로트 · 취소 배치를 뺀다.

   ── 5. 손 상태 바꾸기 (감사 3-2 · 4-10) ────────────────────────────────────────────
   손으로는 재단 완료 · 포장 완료 · 폐기만 고르지만, 어느 상태에서든 «포장» 으로 되돌릴 수 있었다(멸균 중 로트가 다시
   멸균 목록에). 재단에서 끝나는 연구용 배치의 로트도 손으로 «포장 완료» 가 되었다(0197 이 막으려던 것).
   수량이 그대로인 상태 바꾸기(= 손)는 재단 · 포장 · 폐기 사이에서만 오가고, 포장은 wo_packs_on_finish 를 따른다.

   다시 돌려도 된다 (열 추가는 if not exists, 함수 · 트리거 · 뷰는 다시 정의).
=========================================================================== */


/* === 1. 0 이 된 로트의 그 전 상태 ============================================ */
alter table product_lot add column if not exists zeroed_from pl_status;
comment on column product_lot.zeroed_from is
  '남은 수량이 0 이 되며 출고 완료 · 폐기가 될 때의 그 전 상태. 수량이 돌아오면 이 상태로 돌린다 (0202)';

/* 그 전 상태를 모르는 로트(0202 전에 0 이 된 출고 완료)를 기록으로 짐작한다 - 0180 · 0201 의 짐작에 «멸균 중» 을 더함 */
create or replace function lot_status_guess(p_lot uuid)
returns pl_status language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case
           when pl.release_approved_by is not null and pl.release_approved_on is not null then 'RELEASE_APPROVED'::pl_status
           when lot_steril_ok(pl.id) then 'TESTED'::pl_status
           when exists (select 1 from steril_batch_lot sbl join steril_batch sb on sb.id = sbl.steril_batch_id
                         where sbl.product_lot_id = pl.id and sb.shipped_at is not null and sb.received_at is null)
             then 'STERILIZING'::pl_status
           else 'PACKED'::pl_status
         end
    from product_lot pl where pl.id = p_lot
$fn$;
comment on function lot_status_guess(uuid) is
  '그 전 상태를 남기지 않은 로트의 상태를 승인 · 멸균 기록으로 짐작한다 (0202)';

create or replace function trg_pl_zero_restore()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if new.qty_available = 0 and old.qty_available > 0 then
    if new.status in ('SHIPPED', 'DISPOSED') and old.status not in ('SHIPPED', 'DISPOSED') then
      new.zeroed_from := old.status;
    end if;
  elsif old.qty_available = 0 and new.qty_available > 0 then
    /* 되돌리는 쪽이 상태를 정하지 않았으면(인계 취소 · 0 에서 돌아온 폐기) 남겨 둔 상태로 */
    if new.status = old.status and old.status in ('SHIPPED', 'DISPOSED') then
      if old.zeroed_from is not null then
        new.status := old.zeroed_from;
      elsif old.status = 'SHIPPED' then
        new.status := lot_status_guess(new.id);
      end if;
    end if;
    new.zeroed_from := null;
  elsif new.status is distinct from old.status then
    new.zeroed_from := null;   -- 손 · 멸균 · 승인이 상태를 바꿨다
  end if;
  return new;
end $fn$;
comment on function trg_pl_zero_restore() is
  '남은 수량이 0 이 되며 출고 완료 · 폐기가 되면 그 전 상태를 남기고, 수량이 돌아오면 그 상태로 (0202)';
drop trigger if exists product_lot_zero_restore on product_lot;
create trigger product_lot_zero_restore before update on product_lot
  for each row execute function trg_pl_zero_restore();

/* 인계 취소는 수량만 돌린다 - 상태는 위 트리거가 (0201 의 짐작을 걷어냄). 나머지는 0201 그대로 */
create or replace function trg_request_handover_rules()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_left int; v_status text; v_lot text;
begin
  if tg_op = 'INSERT' then
    if (select status from request_ledger where id = new.request_id) <> 'OPEN' then
      raise exception '닫힌 요청에는 인계하지 않습니다';
    end if;
    select qty_available, status::text, lot_no into v_left, v_status, v_lot
      from product_lot where id = new.product_lot_id for update;
    if v_status = 'DISPOSED' then
      raise exception '폐기한 로트 %은(는) 인계하지 않습니다', v_lot;
    end if;
    if new.qty > v_left then
      raise exception '로트 %의 남은 수량(%)보다 많이 인계할 수 없습니다 (요청 %)', v_lot, v_left, new.qty;
    end if;
    update product_lot set qty_available = qty_available - new.qty where id = new.product_lot_id;
    return new;
  end if;

  /* 고치기는 취소 하나뿐 */
  if old.cancelled_at is not null then
    raise exception '이미 취소한 인계입니다';
  end if;
  if new.request_id is distinct from old.request_id or new.product_lot_id is distinct from old.product_lot_id
     or new.qty is distinct from old.qty or new.handed_on is distinct from old.handed_on
     or new.receiver is distinct from old.receiver or new.note is distinct from old.note then
    raise exception '인계 기록은 고칠 수 없습니다. 취소하고 다시 적으십시오';
  end if;
  if new.cancelled_at is not null then
    if btrim(coalesce(new.cancel_reason, '')) = '' then
      raise exception '인계를 취소하는 사유를 적으십시오';
    end if;
    new.cancelled_by := current_user_id();
    update product_lot set qty_available = qty_available + old.qty where id = old.product_lot_id;
  end if;
  return new;
end $fn$;


/* === 2. 인계를 멸균 출고 상한에 · 출고 전 검사가 상태를 본다 ====================== */
create or replace function lot_handed_qty(p_lot uuid)
returns int language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select coalesce(sum(h.qty), 0)::int from request_handover h
   where h.product_lot_id = p_lot and h.cancelled_at is null
$fn$;
comment on function lot_handed_qty(uuid) is '그 로트에서 요청으로 인계한 수량 (취소 뺌) (0202)';

create or replace function lot_ship_left(p_lot uuid)
returns int language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case
           when pl_is_research(pl.id) then 0   -- 연구용 샘플 (0197)
           when pl.status not in ('PACKED', 'STERILIZING', 'TESTED', 'RELEASE_APPROVED') or pl.qty_available <= 0 then 0
           when exists (select 1 from steril_report_skip k where k.product_lot_id = pl.id) then pl.qty_available
           when lot_steril_report(pl.id) is null then 0
           else greatest(0, least(pl.qty_available,
                                  lot_steril_qty(pl.id)
                                  - coalesce((select sum(sh.qty) from shipment sh where sh.product_lot_id = pl.id), 0)
                                  - lot_handed_qty(pl.id)))::int   -- 인계는 멸균된 것에서 먼저 (0202)
         end
    from product_lot pl where pl.id = p_lot
$fn$;
comment on function lot_ship_left(uuid) is
  '지금 출고할 수 있는 수량. 상태 · 멸균 보고서(또는 생략) · 보고서 있는 멸균 수량 - 출고 - 인계. 연구용 샘플은 0 (0180 · 0197 · 0202)';

create or replace function trg_shipment_needs_steril_report()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_lot text; v_status pl_status; v_left int; v_steril int; v_shipped int; v_handed int;
begin
  select lot_no, status, qty_available into v_lot, v_status, v_left from product_lot where id = new.product_lot_id;
  /* 출고할 수 있는 상태는 lot_ship_left 와 같다 (0202) */
  if v_status not in ('PACKED', 'STERILIZING', 'TESTED', 'RELEASE_APPROVED') then
    raise exception '제조번호 %은(는) % 상태라 출고하지 않습니다', v_lot,
      case v_status when 'CUT' then '재단 완료' when 'SHIPPED' then '출고 완료' when 'DISPOSED' then '폐기'
                    else v_status::text end;
  end if;
  /* 보고서를 사유와 함께 생략한 로트는 수량을 보지 않는다 (0166) */
  if exists (select 1 from steril_report_skip where product_lot_id = new.product_lot_id) then
    return new;
  end if;
  if lot_steril_report(new.product_lot_id) is null then
    raise exception '제조번호 %은(는) 멸균 보고서가 없어 출고할 수 없습니다. '
      '멸균 위탁에서 회수일과 멸균 보고서 번호를 먼저 적거나, 보고서 없이 내보내는 로트면 '
      '출고 화면의 멸균 보고서 대기에서 사유와 함께 생략하십시오', v_lot;
  end if;
  /* 남은 수량보다 많으면 출고 적용(shipment_apply)이 «출하 가능 수량» 으로 거부한다 - 그 말이 먼저다 */
  if new.qty > v_left then
    return new;
  end if;
  v_steril := lot_steril_qty(new.product_lot_id);
  select coalesce(sum(qty), 0)::int into v_shipped from shipment where product_lot_id = new.product_lot_id;
  v_handed := lot_handed_qty(new.product_lot_id);
  if v_shipped + v_handed + new.qty > v_steril then
    raise exception '제조번호 %은(는) 멸균 보고서가 있는 수량이 %개이고 이미 %개가 나갔습니다(출고 %, 인계 %). '
      '이번 출고 %개 가운데 %개는 멸균 보고서가 없습니다. 남은 수량을 멸균 위탁에 보내 보고서를 받거나, '
      '보고서 없이 내보내는 로트면 출고 화면의 멸균 보고서 대기에서 사유와 함께 생략하십시오',
      v_lot, v_steril, v_shipped + v_handed, v_shipped, v_handed, new.qty, v_shipped + v_handed + new.qty - v_steril;
  end if;
  return new;
end $fn$;
comment on function trg_shipment_needs_steril_report() is
  '출고할 수 있는 상태인가, 멸균 보고서(또는 생략)가 있는가, 보고서 있는 위탁 수량 - 출고 - 인계 까지인가 (0160 · 0166 · 0180 · 0202)';


/* === 3. 멸균 위탁에 보낼 수 있는 수량 ========================================== */
create or replace function lot_steril_room(p_lot uuid)
returns int language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case
           when not wo_runs_to_last(pl.work_order_id) then 0   -- 끝까지 안 가는 연구용 (0197)
           when pl.status not in ('PACKED', 'STERILIZING', 'TESTED', 'RELEASE_APPROVED') or pl.qty_available <= 0 then 0
           else greatest(0,
                  pl.qty_available
                  - coalesce((select sum(sbl.qty) from steril_batch_lot sbl join steril_batch sb on sb.id = sbl.steril_batch_id
                               where sbl.product_lot_id = pl.id and sb.received_at is null), 0)
                  - greatest(0,
                      coalesce((select sum(sbl.qty) from steril_batch_lot sbl join steril_batch sb on sb.id = sbl.steril_batch_id
                                 where sbl.product_lot_id = pl.id and sb.received_at is not null), 0)
                      - coalesce((select sum(sh.qty) from shipment sh where sh.product_lot_id = pl.id), 0)
                      - lot_handed_qty(pl.id)))::int
         end
    from product_lot pl where pl.id = p_lot
$fn$;
comment on function lot_steril_room(uuid) is
  '멸균 위탁에 더 보낼 수 있는 수량 = 남은 수량 - 회수 전 위탁에 담긴 것 - (회수된 멸균분 - 출고 - 인계). '
  '목록 · 폼 · 위탁 줄 넣기가 함께 쓴다 (0202)';

create or replace function trg_steril_lot_room()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_room int; v_lot text;
begin
  if only_demo_data() then
    return new;
  end if;
  v_room := lot_steril_room(new.product_lot_id)
            + case when tg_op = 'UPDATE' and old.product_lot_id = new.product_lot_id
                    and (select received_at from steril_batch where id = old.steril_batch_id) is null
                   then old.qty else 0 end;
  if new.qty > v_room then
    select lot_no into v_lot from product_lot where id = new.product_lot_id;
    raise exception '제조번호 %은(는) 멸균 위탁에 보낼 수 있는 수량이 %개입니다 (남은 수량에서 회수 전 위탁에 담긴 것과 '
      '멸균을 마치고 남은 것을 뺀 수). 요청 %개', v_lot, v_room, new.qty;
  end if;
  return new;
end $fn$;
drop trigger if exists steril_batch_lot_room on steril_batch_lot;
create trigger steril_batch_lot_room before insert or update of qty, product_lot_id on steril_batch_lot
  for each row execute function trg_steril_lot_room();


/* === 4. 남은 로트가 있는 배치는 취소하지 않는다 ================================= */
create or replace function trg_wo_cancel_guard()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_lots text;
begin
  if new.status = 'CANCELLED' and old.status is distinct from 'CANCELLED' then
    if old.status = 'DONE' then
      raise exception '종료한 배치는 취소하지 않습니다';
    end if;
    select string_agg(lot_no, ', ' order by lot_no) into v_lots
      from product_lot where work_order_id = new.id and qty_available > 0 and status <> 'DISPOSED';
    if v_lots is not null then
      raise exception '제품 로트 %에 남은 수량이 있습니다. 배치를 취소하기 전에 그 로트를 부적합(불량)으로 처리하거나 '
        '상태를 폐기로 바꾸십시오', v_lots;
    end if;
  end if;
  return new;
end $fn$;
drop trigger if exists work_order_cancel_guard on work_order;
create trigger work_order_cancel_guard before update of status on work_order
  for each row execute function trg_wo_cancel_guard();

create or replace view v_finished_stock as
select pl.id, pl.lot_no, pl.item_id, i.code, i.name,
       pl.qty_available, pl.qty_produced, pl.qty_sample,
       pl.manufactured_on, pl.expiry_date, pl.status, pl.location,
       (pl.expiry_date - (timezone('Asia/Seoul', now()))::date) as days_left,
       wo.batch_no
  from product_lot pl
  join item i on i.id = pl.item_id
  join work_order wo on wo.id = pl.work_order_id
 where not wo_is_research(wo.id)   -- 연구용 샘플은 완제품 재고가 아니다 (0197)
   and pl.status <> 'DISPOSED'     -- 폐기한 로트 · 취소한 배치는 재고가 아니다 (0202)
   and wo.status <> 'CANCELLED';


/* === 5. 손 상태 바꾸기 ====================================================== */
create or replace function trg_pl_manual_status()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  /* 수량이 그대로인 상태 바꾸기만 본다 - 출고 · 불량 · 인계 · 되돌림은 수량이 함께 움직인다 */
  if new.status is distinct from old.status and new.qty_available = old.qty_available
     and new.status in ('CUT', 'PACKED') then
    if old.status not in ('CUT', 'PACKED', 'DISPOSED') then
      raise exception '제조번호 %은(는) 지금 % 상태라 %(으)로 되돌리지 않습니다. 멸균 · 출하 승인 · 출고 상태는 그 일을 적은 화면에서만 바뀝니다',
        new.lot_no,
        case old.status when 'STERILIZING' then '멸균 중' when 'TESTED' then '멸균 회수' when 'RELEASE_APPROVED' then '출하 승인'
                        when 'SHIPPED' then '출고 완료' else old.status::text end,
        case new.status when 'CUT' then '재단 완료' else '포장 완료' end;
    end if;
    if new.status = 'PACKED' and not wo_packs_on_finish(new.work_order_id) then
      raise exception '제조번호 %은(는) 재단에서 끝나는 연구용 샘플 배치의 로트라 포장 완료로 두지 않습니다. '
        '포장까지 하려면 배치 화면에서 끝 공정을 바꾸십시오', new.lot_no;
    end if;
  end if;
  return new;
end $fn$;
drop trigger if exists product_lot_manual_status on product_lot;
create trigger product_lot_manual_status before update of status on product_lot
  for each row execute function trg_pl_manual_status();


/* === 권한 ================================================================= */
grant execute on function lot_status_guess(uuid) to app_role;
grant execute on function lot_handed_qty(uuid) to app_role;
grant execute on function lot_steril_room(uuid) to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'grant execute on function lot_status_guess(uuid) to app_readonly';
    execute 'grant execute on function lot_handed_qty(uuid) to app_readonly';
    execute 'grant execute on function lot_steril_room(uuid) to app_readonly';
  end if;
end $$;
