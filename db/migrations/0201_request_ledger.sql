/* ===========================================================================
   0201 · 요청 대장 - F705 작업요청서를 대장으로 (사용자 2026-12-01 · 12-03)

   품질 · 연구개발의 샘플 요청을 수주와 따로 한곳에서 관리한다 («아예 별도로 관리» · 형명 있는 요청도 «둘 다 넣기» ·
   방식 «A F705 올리기»). 지금 F705(work_request, 0136)는 작업 지시 하나에 붙어 지시를 낸 뒤에만 적혔다.

     request_ledger      요청 - F705 1 · 2번 칸 + 번호(SR-YYMMDD-nn, 접수일, 고정) · 상태(OPEN · DONE · CANCELLED)
     request_ledger_wo   요청 ↔ 지시 이음. 한 지시에 요청 하나, 한 요청에 지시 여럿. 3번 칸(완료예정일 · 지시사항)은 지시마다
     request_handover    인계 - 만든 샘플을 넘긴 것. 그 로트의 남은 수량을 줄이고, 취소(사유)하면 돌린다
     v_work_request      지시서 첫 장이 읽는 F705 - 지금 work_request 와 같은 칸 · 키(work_order_id). payload 가 그대로다

   설계: docs/superpowers/specs/2026-12-03-work-request-ledger-design.md
=========================================================================== */


/* === 1. 요청 ============================================================= */
create table if not exists request_ledger (
  id            uuid primary key default gen_random_uuid(),
  request_no    text not null unique,
  received_on   date not null default (timezone('Asia/Seoul', now()))::date,   -- 접수일 (종이 기준)
  request_dept  text,                                -- 요청부서
  requester     text,                                -- 담당자 (요청자)
  purpose       text check (purpose in ('SALES', 'PLAN', 'RND', 'OTHER')),
  purpose_note  text,                                -- 기타 ( ) 안의 말
  urgent        boolean not null default false,      -- 작업구분: 긴급 생산
  /* 요청 품목 줄. [{ product, model, qty, due, note }] - F705 양식 다섯 줄. 형명이 없으면 크기를 note 에 */
  lines         jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array'),
  notes         text,                                -- 2 특이사항 및 요구사항
  status        text not null default 'OPEN' check (status in ('OPEN', 'DONE', 'CANCELLED')),
  closed_reason text,
  closed_by     uuid references app_user(id),
  closed_at     timestamptz,
  registered_by uuid not null default current_user_id() references app_user(id),
  registered_at timestamptz not null default now()
);
comment on table request_ledger is
  '요청 대장 - F705 작업요청서를 작업 지시 없이 먼저 등록한다. 진행은 이음 · 인계가 있는지로 보인다 (0201)';

/* 접수일의 그 날 차례. 동시 등록은 한 줄로 세운다 */
create or replace function next_request_no(p_on date) returns text
language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_pre text := 'SR-' || to_char(p_on, 'YYMMDD') || '-'; v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('request_ledger_no'));
  select coalesce(max(substring(request_no from length(v_pre) + 1)::int), 0) + 1 into v_n
    from request_ledger
   where request_no like v_pre || '%'
     and substring(request_no from length(v_pre) + 1) ~ '^[0-9]+$';
  return v_pre || lpad(v_n::text, 2, '0');
end $fn$;

create or replace function trg_request_ledger_rules()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if tg_op = 'INSERT' then
    if new.request_no is null or btrim(new.request_no) = '' then
      new.request_no := next_request_no(new.received_on);
    end if;
    return new;
  end if;

  if new.request_no is distinct from old.request_no then
    raise exception '요청 번호는 바꿀 수 없습니다 (%)', old.request_no;
  end if;
  if old.status <> 'OPEN' then
    raise exception '닫힌 요청은 고칠 수 없습니다 (%)', old.request_no;
  end if;
  if new.status is distinct from old.status then
    if new.status = 'CANCELLED' and btrim(coalesce(new.closed_reason, '')) = '' then
      raise exception '요청을 취소하는 사유를 적으십시오';
    end if;
    new.closed_by := current_user_id();
    new.closed_at := now();
  end if;
  return new;
end $fn$;
drop trigger if exists request_ledger_rules on request_ledger;
create trigger request_ledger_rules before insert or update on request_ledger
  for each row execute function trg_request_ledger_rules();


/* === 2. 요청 ↔ 지시 이음 =================================================== */
create table if not exists request_ledger_wo (
  id             uuid primary key default gen_random_uuid(),
  request_id     uuid not null references request_ledger(id),
  work_order_id  uuid not null references work_order(id),
  complete_by    date,                              -- 3 완료예정일 (지시마다)
  instruction    text,                              -- 3 생산팀 검토 & 지시사항 (지시마다)
  linked_by      uuid not null default current_user_id() references app_user(id),
  linked_at      timestamptz not null default now(),
  unlinked_at    timestamptz,
  unlinked_by    uuid references app_user(id),
  unlink_reason  text
);
create unique index if not exists request_ledger_wo_one on request_ledger_wo (work_order_id) where unlinked_at is null;
create index if not exists request_ledger_wo_req on request_ledger_wo (request_id);
comment on table request_ledger_wo is
  '요청과 작업 지시의 이음. 한 지시에 요청 하나. 3번 칸(완료예정일 · 지시사항)은 지시마다 여기 (0201)';

create or replace function trg_request_ledger_wo_rules()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if tg_op = 'INSERT' then
    if (select status from request_ledger where id = new.request_id) <> 'OPEN' then
      raise exception '닫힌 요청에는 배치를 잇지 않습니다';
    end if;
    return new;
  end if;

  if new.request_id is distinct from old.request_id or new.work_order_id is distinct from old.work_order_id then
    raise exception '이음의 요청 · 지시는 바꿀 수 없습니다. 이음을 풀고 다시 이으십시오';
  end if;
  if old.unlinked_at is not null then
    raise exception '푼 이음은 고칠 수 없습니다';
  end if;
  if new.unlinked_at is not null then
    if btrim(coalesce(new.unlink_reason, '')) = '' then
      raise exception '이음을 푸는 사유를 적으십시오';
    end if;
    new.unlinked_by := current_user_id();
  end if;
  return new;
end $fn$;
drop trigger if exists request_ledger_wo_rules on request_ledger_wo;
create trigger request_ledger_wo_rules before insert or update on request_ledger_wo
  for each row execute function trg_request_ledger_wo_rules();


/* === 3. 인계 ============================================================= */
create table if not exists request_handover (
  id             uuid primary key default gen_random_uuid(),
  request_id     uuid not null references request_ledger(id),
  product_lot_id uuid not null references product_lot(id),
  qty            int  not null check (qty > 0),
  handed_on      date not null default (timezone('Asia/Seoul', now()))::date,   -- 인계일 (종이 기준)
  receiver       text not null check (btrim(receiver) <> ''),                    -- 받은 사람
  note           text,
  registered_by  uuid not null default current_user_id() references app_user(id),
  registered_at  timestamptz not null default now(),
  cancelled_at   timestamptz,
  cancelled_by   uuid references app_user(id),
  cancel_reason  text
);
create index if not exists request_handover_req on request_handover (request_id);
create index if not exists request_handover_lot on request_handover (product_lot_id);
comment on table request_handover is
  '요청한 샘플의 인계. 그 제품 로트의 남은 수량을 줄인다 - 출고가 아니다(수주 · 출하 승인 · 멸균 보고서와 무관). 취소하면 돌린다 (0201)';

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
    /* 남은 것을 출고해 «출고 완료» 가 된 로트는 출고 전 상태로 - 출고 되돌림(0180 trg_shipment_restore)과 같은 셈 (최종 검토) */
    update product_lot pl
       set qty_available = pl.qty_available + old.qty,
           status = case when pl.status = 'SHIPPED' then
                      case when pl.release_approved_by is not null and pl.release_approved_on is not null
                             then 'RELEASE_APPROVED'::pl_status
                           when lot_steril_ok(pl.id) then 'TESTED'::pl_status
                           else 'PACKED'::pl_status end
                    else pl.status end
     where pl.id = old.product_lot_id;
  end if;
  return new;
end $fn$;
drop trigger if exists request_handover_rules on request_handover;
create trigger request_handover_rules before insert or update on request_handover
  for each row execute function trg_request_handover_rules();


/* === 4. 감사추적 · 지우기 막기 · 권한 ===================================== */
do $$
declare t text;
begin
  foreach t in array array['request_ledger', 'request_ledger_wo', 'request_handover'] loop
    execute format('drop trigger if exists %I on %I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on %I for each row execute function trg_audit()', t || '_audit', t);
    execute format('drop trigger if exists %I on %I', t || '_no_delete', t);
    execute format('create trigger %I before delete on %I for each row execute function trg_block_delete()', t || '_no_delete', t);
    execute format('drop trigger if exists %I on %I', t || '_no_truncate', t);
    execute format('create trigger %I before truncate on %I for each statement execute function trg_block_delete()', t || '_no_truncate', t);
    execute format('grant select, insert, update on %I to app_role', t);
    if exists (select 1 from pg_roles where rolname = 'app_readonly') then
      execute format('grant select on %I to app_readonly', t);
    end if;
  end loop;
end $$;


/* === 5. 지시서 첫 장이 읽는 F705 (work_request 와 같은 칸 · 키) =========== */
create or replace view v_work_request as
select x.work_order_id, r.request_dept, r.requester, r.purpose, r.purpose_note, r.urgent, r.lines, r.notes,
       x.complete_by, x.instruction, r.id as request_id, r.request_no
  from request_ledger_wo x
  join request_ledger r on r.id = x.request_id
 where x.unlinked_at is null;
comment on view v_work_request is
  '지시마다 이어진 요청의 F705 - 지시서 첫 장 · payload req 가 읽는다. 칸 · 값은 0136 work_request 와 같다 (0201)';
grant select on v_work_request to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'grant select on v_work_request to app_readonly';
  end if;
end $$;
grant execute on function next_request_no(date) to app_role;


/* === 6. 기존 F705 옮기기 - 지시마다 요청 하나 + 이음 (접수일 = 지시 발행일) === */
create or replace function migrate_work_requests() returns int
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare w record; v_id uuid; n int := 0;
begin
  for w in
    select wr.*, (timezone('Asia/Seoul', wo.issued_at))::date as issued_on
      from work_request wr join work_order wo on wo.id = wr.work_order_id
     where not exists (select 1 from request_ledger_wo x where x.work_order_id = wr.work_order_id)
     order by wo.issued_at, wo.batch_no
  loop
    insert into request_ledger (received_on, request_dept, requester, purpose, purpose_note, urgent, lines, notes,
                                registered_by, registered_at)
    values (w.issued_on, w.request_dept, w.requester, w.purpose, w.purpose_note, w.urgent, w.lines, w.notes,
            w.registered_by, w.registered_at)
    returning id into v_id;
    insert into request_ledger_wo (request_id, work_order_id, complete_by, instruction, linked_by, linked_at)
    values (v_id, w.work_order_id, w.complete_by, w.instruction, w.registered_by, w.registered_at);
    n := n + 1;
  end loop;
  return n;
end $fn$;
comment on function migrate_work_requests() is
  '0136 work_request 를 요청 대장으로 옮긴다. 이미 이음이 있던(풀린 것 포함) 지시는 건너뛴다 - 두 번 돌아도 같다 (0201)';
revoke execute on function migrate_work_requests() from public;

select migrate_work_requests();

comment on table work_request is
  '작업요청 및 지시서(F705-01) 의 옛 자리 (0136). 0201 부터 요청 대장(request_ledger · request_ledger_wo)으로 옮겨 쓰지 않는다';


/* === 7. 시연 자료 비우기 (0179 그대로 + 요청 대장 세 표) ================== */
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


/* === 8. 개체 찾기가 인계를 안다 (0180 find_unit 그대로 + 인계 · 최종 검토) ===== */
create or replace function find_unit(p_text text)
returns table (
  product_lot_id uuid, lot_no text, seq int,
  item_code text, item_name text,
  product_code text, product_name text,
  batch_no text, work_order_id uuid,
  raw_lot_no text, manufactured_on date, expiry_date date,
  qty_produced int, qty_sample int,
  standing text, customer_name text, shipped_at date
) language sql stable as $fn$
  /* 적힌 그대로를 먼저 제조번호로, 없을 때만 뒤의 -숫자를 순번으로 (0044 그대로) */
  with t as (select btrim(p_text) as raw),
  parsed as (
    select
      case when exists (select 1 from product_lot p where p.lot_no = t.raw)
           then t.raw
           else regexp_replace(t.raw, '-(\d{1,4})$', '') end as lot,
      case when exists (select 1 from product_lot p where p.lot_no = t.raw)
           then null::int
           when t.raw ~ '-\d{1,4}$'
           then (regexp_replace(t.raw, '^.*-(\d{1,4})$', '\1'))::int
           else null::int end as seq
      from t
  )
  select pl.id, pl.lot_no, parsed.seq,
         i.code, i.name, dm.product_code, dm.product_name,
         wo.batch_no, wo.id,
         ml.lot_no, pl.manufactured_on, pl.expiry_date,
         pl.qty_produced, pl.qty_sample,
         case
           when parsed.seq is null                then '제조번호 전체'
           when parsed.seq > pl.qty_produced      then '이 제조번호에 없는 번호'
           when parsed.seq <= pl.qty_sample       then '완제품검사 시료'
           when sh.id is not null                 then '출고됨'
           /* 순번 없이 나간 출고 (0160) · 요청 인계 (0201) - 다 나갔으면 어디로 갔는지, 남았으면 어느 개체인지 모른다 */
           when lo.n > 0 and hv.n > 0 and pl.qty_available = 0 then '출고 · 인계됨 (개체 미상)'
           when lo.n > 0 and hv.n > 0             then '일부 출고 · 인계 (개체 미상)'
           when lo.n > 0 and pl.qty_available = 0 then '출고됨'
           when lo.n > 0                          then '일부 출고 (개체 미상)'
           when hv.n > 0 and pl.qty_available = 0 then '인계됨'
           when hv.n > 0                          then '일부 인계 (개체 미상)'
           else '재고'
         end,
         coalesce(sh.customer_name,
                  nullif(concat_ws(' · ', case when lo.n > 0 then lo.customers end,
                                          case when hv.n > 0 then '인계 ' || hv.receivers end), '')),
         coalesce(sh.shipped_at, greatest(case when lo.n > 0 then lo.last_on end, case when hv.n > 0 then hv.last_on end))
    from parsed
    join product_lot pl on pl.lot_no = parsed.lot
    join item i         on i.id = pl.item_id
    join work_order wo  on wo.id = pl.work_order_id
    join device_master dm on dm.id = wo.device_master_id
    join material_lot ml  on ml.id = wo.material_lot_id
    left join shipment sh on sh.product_lot_id = pl.id
                        and parsed.seq is not null
                        and sh.unit_from is not null
                        and parsed.seq between sh.unit_from and sh.unit_to
    left join lateral (
      select count(*)::int as n, string_agg(distinct s2.customer_name, ' · ') as customers, max(s2.shipped_at) as last_on
        from shipment s2
       where s2.product_lot_id = pl.id and s2.unit_from is null
    ) lo on true
    /* 요청 대장의 인계 (0201) - 출고가 아니라 품질 · 연구개발에 넘긴 샘플 */
    left join lateral (
      select count(*)::int as n, string_agg(distinct h.receiver, ' · ') as receivers, max(h.handed_on) as last_on
        from request_handover h
       where h.product_lot_id = pl.id and h.cancelled_at is null
    ) hv on true
$fn$;
