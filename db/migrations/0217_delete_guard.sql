-- =============================================================================
-- 0217_delete_guard.sql · 마감한 일차의 기록은 지울 수 없다 · 지운 재고 줄은 남은 양을 돌려준다
--                         (전수 감사 F-01 · F-11)
--
-- 사용자 2026-12-15 «권고대로 진행» (감사 결정 2 - (가) 지우면 수량을 되돌리는 트리거).
--
-- ── 왜 ──────────────────────────────────────────────────────────────────────
-- 0124 가 지우기를 열었다 («규정 때문에 막힌 삭제는 다 풀고, 로그는 남긴다»). 그런데
--   1. 잠금 트리거 셋(process_record_s04 · material_issue_s04 · br_entry_s04)이 넣기 · 고치기에만
--      걸려 있어, 마감 · 인쇄한 일차의 기록을 지울 수 있었다. «인쇄가 곧 잠금» 이 지우기로 새었다.
--   2. 고칠 때는 옮겨 간 뒤의 자리만 보아, 잠긴 일차의 기록을 다른 일차 · 작업자로 옮기면 지나갔다 (F-11).
--   3. day_lock 줄을 지우면 인쇄한 일차가 다시 열렸다.
--   4. 투입 · 재고 이동 줄을 지워도 로트 남은 양이 돌아오지 않았다 - 지운 뒤의 재고가 실물과 갈렸다.
-- 화면에는 지우는 단추가 없고 운영에서 이 문으로 깨진 자료는 0건이다. 막는 것은 SQL 정정의 길이다.
--
-- ── 무엇을 ──────────────────────────────────────────────────────────────────
--   1. 잠금 트리거 셋을 지우기에도 건다. 고치기 · 지우기는 바뀌기 전 자리의 잠김도 본다.
--   2. day_lock 줄은 지우거나 고칠 수 없다. 푸는 함수는 만들지 않는다 - §10 «잠금 해제 함수는 없다»
--      (시험 S04-04). 잠긴 기록의 내용은 지금처럼 관리자 정정(force_correct_* · force_br_entry ·
--      force_material_issue)이 잠금을 풀지 않고 사유와 함께 고친다.
--   3. 투입을 지우면 그 양이 로트로 돌아오고, 재고 이동을 지우면 그 증감을 되돌린다. 더한 양을 이미 썼으면
--      그 재고 이동은 지울 수 없다. 연구용 로트는 재고를 세지 않으므로 그대로다 (0198).
--   4. 시연 자료 비우기(purge_demo_data)만 위 셋을 비켜 간다 - 표시 app.purge 는 security definer 안에서만
--      믿는다 (0128 강제 정정과 같은 방식).
-- 제품 부적합(폐기)의 지우기 · 취소는 감사 F-03(부적합 취소)에서 같은 셈으로 다룬다.
-- 다시 돌려도 된다.
-- =============================================================================


/* === 0. 시연 자료 비우기 중인가 ============================================= */
create or replace function dhr_purging()
returns boolean language sql stable as $fn$
  select coalesce(current_setting('app.purge', true) = 'on', false)
     and current_user not in ('app_role', 'app_readonly')
$fn$;

comment on function dhr_purging() is
  '시연 자료 비우기(purge_demo_data) 안인가. 표시는 security definer 안에서만 믿는다 (0217)';


/* === 1. 잠금 트리거 - 지우기에도, 바뀌기 전 자리도 (F-01 · F-11) ========== */
create or replace function trg_s04_locked()
returns trigger language plpgsql as $fn$
declare
  wo uuid; d int; w uuid; bn text;
  o_wo uuid; o_d int; o_w uuid;
  hit boolean := false;
begin
  if dhr_purging() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  /* 넣거나 고친 뒤의 자리 */
  if tg_op <> 'DELETE' then
    if tg_table_name = 'process_record' then
      wo := new.work_order_id; d := new.day_no; w := new.worker_id;
    else
      select pr.work_order_id, pr.day_no, pr.worker_id into wo, d, w
        from process_record pr where pr.id = new.process_record_id;
    end if;
    hit := is_locked(wo, d, w);
  end if;

  /* 고치기 · 지우기 전의 자리 - 잠긴 묶음에서 빼 가는 것도 막는다 (0217) */
  if not hit and tg_op <> 'INSERT' then
    if tg_table_name = 'process_record' then
      o_wo := old.work_order_id; o_d := old.day_no; o_w := old.worker_id;
    else
      select pr.work_order_id, pr.day_no, pr.worker_id into o_wo, o_d, o_w
        from process_record pr where pr.id = old.process_record_id;
    end if;
    if is_locked(o_wo, o_d, o_w) then
      hit := true; wo := o_wo; d := o_d;
    end if;
  end if;

  if hit then
    if tg_op <> 'DELETE' then
      /*
       * 강제 정정 (0128). force_correct_reason 이 그 기록 하나에 대해서만 연다.
       * 표시(app.force_correct)는 누구나 걸 수 있으므로, 실행 주체가 app_role ·
       * app_readonly 가 아닐 때 - 곧 security definer 함수 안일 때 - 만 믿는다.
       */
      if tg_table_name = 'process_record'
         and current_setting('app.force_correct', true) = new.id::text
         and current_user not in ('app_role', 'app_readonly') then
        return new;
      end if;
      /* 관리자 기록서 정정 (0155). force_br_entry 가 그 기록 하나의 칸에 대해서만 연다 */
      if tg_table_name = 'br_entry' then
        if current_setting('app.force_br', true) = new.process_record_id::text
           and current_user not in ('app_role', 'app_readonly') then
          return new;
        end if;
      end if;
      /* 관리자 강제 투입 (0165). force_material_issue 가 그 기록 하나에 투입 한 줄을 넣을 때만 (insert 만) */
      if tg_table_name = 'material_issue' and tg_op = 'INSERT' then
        if current_setting('app.force_issue', true) = new.process_record_id::text
           and current_user not in ('app_role', 'app_readonly') then
          return new;
        end if;
      end if;
    end if;
    select batch_no into bn from work_order where id = wo;
    if tg_op = 'DELETE' then
      raise exception 'S04: 인쇄 완료된 기록은 지울 수 없습니다 (배치 %, %일차)', coalesce(bn, wo::text), d;
    end if;
    raise exception 'S04: 인쇄 완료된 기록은 수정할 수 없습니다 (배치 %, %일차)',
      coalesce(bn, wo::text), d;
  end if;

  /* before delete 가 new(null)를 돌려주면 지우기가 말없이 건너뛰어진다 */
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $fn$;

drop trigger if exists process_record_s04 on process_record;
create trigger process_record_s04 before insert or update or delete
  on process_record for each row execute function trg_s04_locked();
drop trigger if exists material_issue_s04 on material_issue;
create trigger material_issue_s04 before insert or update or delete
  on material_issue for each row execute function trg_s04_locked();
drop trigger if exists br_entry_s04 on br_entry;
create trigger br_entry_s04 before insert or update or delete
  on br_entry for each row execute function trg_s04_locked();


/* === 2. 잠금 줄은 지우거나 고치지 않는다 (§10 - 푸는 함수는 없다) ========== */
create or replace function trg_day_lock_keep()
returns trigger language plpgsql as $fn$
declare bn text;
begin
  if dhr_purging() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  select batch_no into bn from work_order where id = old.work_order_id;
  raise exception 'S04: 마감한 묶음의 잠금은 지우거나 고칠 수 없습니다 (배치 %, %일차)',
    coalesce(bn, old.work_order_id::text), old.day_no;
end $fn$;

drop trigger if exists day_lock_keep on day_lock;
create trigger day_lock_keep before update or delete
  on day_lock for each row execute function trg_day_lock_keep();


/* === 3. 지운 재고 줄은 남은 양을 돌려준다 ================================== */
create or replace function trg_mi_unconsume()
returns trigger language plpgsql as $fn$
begin
  if dhr_purging() or ml_is_research(old.material_lot_id) then
    return old;
  end if;
  update material_lot
     set qty_available = qty_available + old.qty,
         status = case when status = 'CONSUMED' and qty_available + old.qty > 0
                       then 'AVAILABLE' else status end
   where id = old.material_lot_id;
  return old;
end $fn$;

drop trigger if exists material_issue_unconsume on material_issue;
create trigger material_issue_unconsume after delete
  on material_issue for each row execute function trg_mi_unconsume();

create or replace function trg_sm_unapply()
returns trigger language plpgsql as $fn$
declare v_left numeric; v_lot text;
begin
  if dhr_purging() or ml_is_research(old.material_lot_id) then
    return old;
  end if;
  select qty_available, lot_no into v_left, v_lot
    from material_lot where id = old.material_lot_id for update;
  if v_left - old.qty < 0 then
    raise exception '로트 %의 잔여(%)로는 이 재고 이동(%)을 되돌릴 수 없습니다. 더한 양을 이미 썼습니다',
      v_lot, trim_scale(v_left), trim_scale(old.qty);
  end if;
  update material_lot
     set qty_available = qty_available - old.qty,
         status = case
           when qty_available - old.qty = 0 and status = 'AVAILABLE' then 'CONSUMED'
           when qty_available - old.qty > 0 and status = 'CONSUMED'  then 'AVAILABLE'
           else status end
   where id = old.material_lot_id;
  return old;
end $fn$;

drop trigger if exists stock_movement_unapply on stock_movement;
create trigger stock_movement_unapply after delete
  on stock_movement for each row execute function trg_sm_unapply();


/* === 4. 시연 자료 비우기 (0201 그대로 + 비켜 가는 표시) ===================== */
CREATE OR REPLACE FUNCTION public.purge_demo_data()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  v_me uuid; v_seeded timestamptz; v_after bigint; v_counts jsonb;
begin
  v_me := current_user_id();
  if v_me is null then
    raise exception '로그인 정보가 없습니다';
  end if;

  if not exists (select 1 from user_role
                  where user_id = v_me and role = 'SYS_ADMIN') then
    raise exception '시스템관리자만 시연 자료를 비울 수 있습니다';
  end if;

  select seeded_at into v_seeded from demo_marker limit 1;
  if v_seeded is null then
    raise exception '시연 자료 표시가 없습니다. 비울 것이 없거나 이미 비웠습니다';
  end if;

  /*
   * 표시를 남긴 뒤에 한 줄이라도 움직였으면 거부한다.
   *
   * audit_log 는 모든 입력과 변경을 남기므로, 그 뒤에 행이 있다는 것은 지어낸
   * 자료와 실제 작업이 섞였다는 뜻이다. 섞인 뒤에는 갈라낼 방법이 없고,
   * 갈라내지 못하면 지워서는 안 된다.
   */
  select count(*) into v_after from audit_log where acted_at > v_seeded;
  if v_after > 0 then
    raise exception
      '시연 자료를 넣은 뒤에 기록이 %건 더 쌓였습니다. 지어낸 자료와 실제 기록을 '
      '갈라낼 수 없으므로 비우지 않습니다', v_after;
  end if;

  if not only_demo_data() then
    raise exception '시연 자료 표시 앞에 다른 기록이 있거나 기준선이 없습니다. '
      '이 DB 는 시연 전용이라고 증명되지 않습니다';
  end if;

  select jsonb_build_object(
      '작업지시', (select count(*) from work_order),
      '제품로트', (select count(*) from product_lot),
      '공정기록', (select count(*) from process_record),
      '자재로트', (select count(*) from material_lot),
      '출고',     (select count(*) from shipment),
      '주문',     (select count(*) from sales_order))
    into v_counts;

  /* 잠금 트리거 · 잠금 줄 막이 · 재고 되돌림이 이 비우기만 비켜 간다 (0217). 표시는 security definer
     안에서만 믿는다 - 화면(app_role)이 걸어도 소용없다 */
  perform set_config('app.purge', 'on', true);

  /* 배치에서 갈라져 나온 것부터. 참조가 걸린 순서를 거슬러 올라간다 */
  delete from shipment;
  /* 요청 대장 (0201) - 인계는 제품 로트를, 이음은 지시를 가리킨다. 지우기를 막는 표라 증명이 서 있는 앞쪽에서 */
  delete from request_handover;
  delete from request_ledger_wo;
  delete from request_ledger;
  /* 작업 지시 · 주문 줄을 가리킨다 (0159). 지우기를 막는 표라 증명이 서 있는 앞쪽에서 */
  delete from work_order_so_line;
  /*
   * 주문 장부도 비운다 (0159). 시연 자료는 출고마다 주문을 낸다 (seed-flow) - 남겨 두면 지어낸 거래처와
   * 주문이 첫날부터 남은 수량을 가진 채 서 있다. 줄이 주문서를, 주문서가 거래처를 가리키므로 그 차례로.
   * 지우기를 막는 표라 증명이 서 있는 앞쪽(출고 바로 뒤)에서 지운다.
   */
  delete from sales_order_line;
  delete from sales_order;
  delete from customer;
  delete from steril_batch_lot;
  delete from steril_batch;
  delete from product_nonconformity;
  delete from wip_nonconformity;
  delete from stock_movement;      -- material_issue 를 가리킨다 (0056). 먼저 지운다
  delete from material_issue;
  delete from day_lock;
  /* 인쇄물에 담긴 제품 로트. record_print 를 가리키므로 먼저 지운다 (0105) */
  delete from record_print_lot;
  delete from record_print;
  delete from record_correction;   -- process_record 를 가리킨다 (0128)
  delete from br_time_equipment;   -- process_record 를 가리킨다 (0179)
  delete from br_entry;            -- process_record 를 가리킨다 (0132)
  /* 원액 로트를 가리킨다 (0145). 지우기를 막는 표라 증명이 서 있는 앞쪽에서 지운다 */
  delete from solution_br_entry;
  /* 제품 로트 · 배치를 가리킨다 (0149). 지우기를 막는 표라 앞쪽에서 */
  delete from process_skip;
  delete from process_record;
  delete from product_lot;
  delete from work_order_plan;
  delete from work_request;        -- work_order 를 가리킨다 (0136)
  delete from work_order;

  /*
   * 자재 로트도 지운다. 남겨 두면 잔여 수량이 지어낸 불출만큼 깎인 채로 남아,
   * 실물과 맞지 않는 재고가 첫날부터 서 있게 된다. 실 운영은 실제 성적서 번호로
   * 다시 입고하면서 시작하는 것이 맞다.
   *
   * material_lot 이 purchase_order 를 가리키므로 로트를 먼저 지운다.
   */
  delete from material_lot;
  delete from purchase_order;

  delete from demo_marker;

  /* 지운 사실은 남긴다. 지우는 것과 지웠다는 사실을 지우는 것은 다르다 */
  insert into audit_log (table_name, record_id, action, actor_id, old_value, new_value)
  values ('demo_marker', gen_random_uuid(), 'PURGE', v_me, v_counts,
          jsonb_build_object('purged_at', now(), 'seeded_at', v_seeded));

  return format('시연 자료를 비웠습니다. 작업지시 %s · 제품로트 %s · 공정기록 %s · 자재로트 %s',
                v_counts->>'작업지시', v_counts->>'제품로트',
                v_counts->>'공정기록', v_counts->>'자재로트');
end $function$;
