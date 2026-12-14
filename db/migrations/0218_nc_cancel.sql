/* ===========================================================================
   0218 · 제품 부적합 기록 취소 (전수 감사 F-03 · 사용자 2026-12-15 «권고대로 진행» = 취소만)

   잘못 적은 재작업 · 특채 · 불량을 되돌릴 길이 없었다. 지우기는 막혀 있고(0045 · §10) 고치기 길도 없다.
   인계 취소(0201)와 같은 모양으로 «취소» 하나만 둔다. 수량 고치기는 두지 않는다 - 취소하고 다시 적는다.

     1. product_nonconformity 에 cancelled_at · cancelled_by · cancel_reason. 고치기는 취소 하나뿐이고
        사유는 필수다. 이미 취소한 기록은 다시 건드리지 않는다.
     2. 막는 자리 - 출고한 로트(F-02 와 같은 까닭), 편철 표지를 인쇄한 배치(표지의 특채 기록지 목록이
        종이와 어긋난다. 표지를 회수하면 취소할 수 있다).
     3. 불량(SCRAP)을 취소하면 뺀 수량을 로트에 돌린다. 그 불량으로 «폐기» 가 된 로트(남은 수량 0)는
        폐기 직전 상태로 - 감사추적의 마지막 «→ 폐기» 줄에서 읽고, 없으면 출고 되돌림(0180)과 같은 셈.
     4. 부적합을 읽는 뷰 다섯 · find_unit 은 마지막 정의(0045 · 0046 · 0205 · 0206)를 옮기고
        «취소하지 않은 기록» 조건만 더한다. 돌려주는 칸은 그대로다.
   지우기(관리자 직접 SQL)는 그대로 app_role 에 권한이 없다 - 취소가 유일한 길이다 (0217 머리말의 남은 몫).
=========================================================================== */


/* === 1. 칸 ================================================================ */
alter table product_nonconformity
  add column if not exists cancelled_at  timestamptz,
  add column if not exists cancelled_by  uuid references app_user(id),
  add column if not exists cancel_reason text;

comment on column product_nonconformity.cancelled_at is
  '취소한 때 (0218). 취소한 기록은 수량 · 품질 집계 · 추적에서 빠진다. 불량이면 뺀 수량을 돌린다';


/* === 2. 고치기는 취소 하나 ================================================ */
create or replace function trg_nc_cancel()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  pl product_lot%rowtype;
  v_before pl_status;
begin
  if old.cancelled_at is not null then
    raise exception '이미 취소한 부적합 기록입니다';
  end if;
  if (to_jsonb(new) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason')
     is distinct from (to_jsonb(old) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason') then
    raise exception '부적합 기록은 고칠 수 없습니다. 취소하고 다시 적으십시오';
  end if;
  if new.cancelled_at is null then
    return new;
  end if;
  if btrim(coalesce(new.cancel_reason, '')) = '' then
    raise exception '부적합 기록을 취소하는 사유를 적으십시오';
  end if;

  select * into pl from product_lot where id = old.product_lot_id for update;
  if pl.status = 'SHIPPED' then
    raise exception '출고한 로트 %의 부적합 기록은 취소할 수 없습니다', pl.lot_no;
  end if;
  if exists (select 1 from record_print rp
              where rp.kind = 'COVER' and rp.work_order_id = pl.work_order_id and rp.retrieved_at is null) then
    raise exception '편철 표지를 인쇄한 배치입니다 (로트 %). 표지를 회수한 뒤 취소하십시오', pl.lot_no;
  end if;

  new.cancelled_at := now();
  new.cancelled_by := current_user_id();
  new.cancel_reason := btrim(new.cancel_reason);

  if old.outcome = 'SCRAP' then
    if pl.status = 'DISPOSED' and pl.qty_available = 0 then
      select (a.old_value->>'status')::pl_status into v_before
        from audit_log a
       where a.table_name = 'product_lot' and a.record_id = pl.id and a.action = 'UPDATE'
         and a.new_value->>'status' = 'DISPOSED' and coalesce(a.old_value->>'status', '') <> 'DISPOSED'
       order by a.id desc limit 1;
      v_before := coalesce(v_before,
                    case when pl.release_approved_by is not null and pl.release_approved_on is not null
                           then 'RELEASE_APPROVED'::pl_status
                         when lot_steril_ok(pl.id) then 'TESTED'::pl_status
                         else 'PACKED'::pl_status end);
    end if;
    update product_lot
       set qty_available = qty_available + old.qty,
           status = coalesce(v_before, status)
     where id = pl.id;
  end if;
  return new;
end $fn$;

comment on function trg_nc_cancel() is
  '제품 부적합 기록의 고치기는 취소 하나 - 사유 필수, 출고한 로트 · 표지를 인쇄한 배치는 거부, 불량이면 수량을 돌린다 (0218)';

drop trigger if exists product_nc_cancel on product_nonconformity;
create trigger product_nc_cancel before update on product_nonconformity
  for each row execute function trg_nc_cancel();


/* === 3. 읽는 자리 - 취소한 기록을 뺀다 ==================================== */
create or replace view v_lot_quality as
select pl.id as product_lot_id,
       coalesce(sum(n.qty) filter (where n.outcome = 'REWORK'), 0)::int     as rework,
       coalesce(sum(n.qty) filter (where n.outcome = 'CONCESSION'), 0)::int as concession,
       coalesce(sum(n.qty) filter (where n.outcome = 'SCRAP'), 0)::int      as scrap
  from product_lot pl
  left join product_nonconformity n on n.product_lot_id = pl.id and n.cancelled_at is null
 group by pl.id;

create or replace view v_quality_monthly as
with made as (
  select date_trunc('month', pl.manufactured_on)::date as month,
         sum(pl.qty_produced)::int as produced
    from product_lot pl group by 1
),
nc as (
  select date_trunc('month', pl.manufactured_on)::date as month,
         sum(n.qty) filter (where n.outcome = 'REWORK')::int     as rework,
         sum(n.qty) filter (where n.outcome = 'CONCESSION')::int as concession,
         sum(n.qty) filter (where n.outcome = 'SCRAP')::int      as scrap
    from product_nonconformity n
    join product_lot pl on pl.id = n.product_lot_id
   where n.cancelled_at is null
   group by 1
)
select made.month,
       made.produced,
       coalesce(nc.rework, 0)     as rework,
       coalesce(nc.concession, 0) as concession,
       coalesce(nc.scrap, 0)      as scrap,
       coalesce(nc.rework, 0) + coalesce(nc.concession, 0) + coalesce(nc.scrap, 0) as found,
       case when made.produced > 0
            then round(coalesce(nc.scrap, 0)::numeric  * 100 / made.produced, 2) end as scrap_pct,
       case when made.produced > 0
            then round(coalesce(nc.rework, 0)::numeric * 100 / made.produced, 2) end as rework_pct
  from made
  left join nc on nc.month = made.month;

create or replace view v_batch_concession as
select wo.id as work_order_id,
       n.concession_doc_no,
       sum(n.qty)::int as qty,
       min(n.approved_on) as approved_on,
       min(n.approved_by) as approved_by
  from product_nonconformity n
  join product_lot pl on pl.id = n.product_lot_id
  join work_order wo  on wo.id = pl.work_order_id
 where n.outcome = 'CONCESSION' and n.cancelled_at is null
 group by wo.id, n.concession_doc_no;

create or replace view v_board_period as
with p as (
  select unnest(array['day', 'week', 'month']) as period
),
made as (
  select p.period,
         case p.period
           when 'day'   then pl.manufactured_on
           when 'week'  then date_trunc('week',  pl.manufactured_on)::date
           else              date_trunc('month', pl.manufactured_on)::date
         end as bucket,
         count(*)::int             as lots,
         sum(pl.qty_produced)::int as produced,
         sum(pl.qty_sample)::int   as sampled
    from product_lot pl, p
   where not pl_is_research(pl.id)   -- 0197
   group by 1, 2
),
shipped as (
  select p.period,
         case p.period
           when 'day'   then s.shipped_at
           when 'week'  then date_trunc('week',  s.shipped_at)::date
           else              date_trunc('month', s.shipped_at)::date
         end as bucket,
         sum(s.qty)::int as shipped
    from shipment s, p
   group by 1, 2
),
/* 제품 부적합. 제조일 기준으로 묶는다 - 만든 것과 견주는 값이므로 */
nc as (
  select p.period,
         case p.period
           when 'day'   then pl.manufactured_on
           when 'week'  then date_trunc('week',  pl.manufactured_on)::date
           else              date_trunc('month', pl.manufactured_on)::date
         end as bucket,
         sum(n.qty) filter (where n.outcome = 'REWORK')::int     as rework,
         sum(n.qty) filter (where n.outcome = 'CONCESSION')::int as concession,
         sum(n.qty) filter (where n.outcome = 'SCRAP')::int      as scrap
    from product_nonconformity n
    join product_lot pl on pl.id = n.product_lot_id, p
   where not pl_is_research(pl.id)   -- 0197
     and n.cancelled_at is null      -- 0218
   group by 1, 2
),
/* 재단 전. 장 단위이고 배치 발행일 기준이다 */
charged as (
  select p.period,
         case p.period
           when 'day'   then (timezone('Asia/Seoul', wo.issued_at))::date
           when 'week'  then date_trunc('week',  timezone('Asia/Seoul', wo.issued_at))::date
           else              date_trunc('month', timezone('Asia/Seoul', wo.issued_at))::date
         end as bucket,
         sum(wo.sheet_count)::int as sheets
    from work_order wo, p
   where wo.status <> 'CANCELLED'
     and not wo_is_research(wo.id)   -- 0197
   group by 1, 2
),
wip as (
  select p.period,
         case p.period
           when 'day'   then (timezone('Asia/Seoul', wo.issued_at))::date
           when 'week'  then date_trunc('week',  timezone('Asia/Seoul', wo.issued_at))::date
           else              date_trunc('month', timezone('Asia/Seoul', wo.issued_at))::date
         end as bucket,
         sum(n.sheets) filter (where n.outcome = 'SCRAP')::int  as sheet_scrap,
         sum(n.sheets) filter (where n.outcome = 'REWORK')::int as sheet_rework
    from wip_nonconformity n
    join work_order wo on wo.id = n.work_order_id, p
   where not wo_is_research(wo.id)   -- 0197
     and wo.status <> 'CANCELLED'     -- 분모(charged)와 같은 배치 (0205 · 연결 감사 3-6)
   group by 1, 2
),
spend as (
  select p.period,
         case p.period
           when 'day'   then (timezone('Asia/Seoul', ml.received_at))::date
           when 'week'  then date_trunc('week',  timezone('Asia/Seoul', ml.received_at))::date
           else              date_trunc('month', timezone('Asia/Seoul', ml.received_at))::date
         end as bucket,
         sum(ml.qty_received * coalesce(ml.unit_price, 0)) as amount
    from material_lot ml, p
   where ml.made_on is null
   group by 1, 2
),
keys as (
  select period, bucket from made
  union select period, bucket from shipped
  union select period, bucket from charged
  union select period, bucket from spend
)
select k.period, k.bucket,
       coalesce(made.lots, 0)         as lots,
       coalesce(made.produced, 0)     as produced,
       coalesce(made.sampled, 0)      as sampled,
       coalesce(shipped.shipped, 0)   as shipped,
       coalesce(nc.rework, 0)         as rework,
       coalesce(nc.concession, 0)     as concession,
       coalesce(nc.scrap, 0)          as scrap,
       coalesce(nc.rework, 0) + coalesce(nc.concession, 0) + coalesce(nc.scrap, 0) as found,
       case when coalesce(made.produced, 0) > 0
            then round(coalesce(nc.scrap, 0)::numeric  * 100 / made.produced, 2) end as scrap_pct,
       case when coalesce(made.produced, 0) > 0
            then round(coalesce(nc.rework, 0)::numeric * 100 / made.produced, 2) end as rework_pct,
       coalesce(charged.sheets, 0)      as sheets,
       coalesce(wip.sheet_scrap, 0)     as sheet_scrap,
       coalesce(wip.sheet_rework, 0)    as sheet_rework,
       case when coalesce(charged.sheets, 0) > 0
            then round(coalesce(wip.sheet_scrap, 0)::numeric * 100 / charged.sheets, 2)
       end as sheet_scrap_pct,
       coalesce(spend.amount, 0)        as spend
  from keys k
  left join made    on made.period    = k.period and made.bucket    = k.bucket
  left join shipped on shipped.period = k.period and shipped.bucket = k.bucket
  left join nc      on nc.period      = k.period and nc.bucket      = k.bucket
  left join charged on charged.period = k.period and charged.bucket = k.bucket
  left join wip     on wip.period     = k.period and wip.bucket     = k.bucket
  left join spend   on spend.period   = k.period and spend.bucket   = k.bucket;

create or replace view v_lot_outflow as
select pl.id                                as product_lot_id,
       pl.work_order_id,
       pl.qty_produced                      as produced,
       pl.qty_sample                        as sample,
       coalesce(s.qty, 0)::int              as shipped,
       coalesce(h.qty, 0)::int              as handed,
       coalesce(n.qty, 0)::int              as scrapped,
       pl.qty_available                     as left_qty,
       pl_is_research(pl.id)                as research,
       s.customers,
       h.receivers
  from product_lot pl
  left join lateral (
    select sum(sh.qty) as qty, string_agg(distinct sh.customer_name, ', ') as customers
      from shipment sh where sh.product_lot_id = pl.id
  ) s on true
  left join lateral (
    select sum(x.qty) as qty, string_agg(distinct x.receiver, ', ') as receivers
      from request_handover x where x.product_lot_id = pl.id and x.cancelled_at is null
  ) h on true
  left join lateral (
    select sum(c.qty) as qty
      from product_nonconformity c where c.product_lot_id = pl.id and c.outcome = 'SCRAP' and c.cancelled_at is null
  ) n on true;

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
           /* 순번 없이 나간 출고 (0160) · 요청 인계 (0201) · 불량 (0206) - 다 나갔으면 어디로 갔는지,
              남았으면 어느 개체인지 모른다 */
           when lo.n = 0 and hv.n = 0 and nc.n = 0
             then case when pl_is_research(pl.id) then '연구용 샘플 · 남음' else '재고' end
           when pl.qty_available = 0 and lo.n > 0 and hv.n = 0 and nc.n = 0 then '출고됨'
           when pl.qty_available = 0 and hv.n > 0 and lo.n = 0 and nc.n = 0 then '인계됨'
           when pl.qty_available = 0 and nc.n > 0 and lo.n = 0 and hv.n = 0 then '불량 처리됨'
           when pl.qty_available = 0
             then concat_ws(' · ', case when lo.n > 0 then '출고' end, case when hv.n > 0 then '인계' end,
                                   case when nc.n > 0 then '불량' end) || '됨 (개체 미상)'
           else '일부 ' || concat_ws(' · ', case when lo.n > 0 then '출고' end, case when hv.n > 0 then '인계' end,
                                           case when nc.n > 0 then '불량' end) || ' (개체 미상)'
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
    /* 불량 (0045 SCRAP) - 남은 수량을 줄인 부적합 (0206) */
    left join lateral (
      select count(*)::int as n
        from product_nonconformity c
       where c.product_lot_id = pl.id and c.outcome = 'SCRAP' and c.cancelled_at is null
    ) nc on true
$fn$;
