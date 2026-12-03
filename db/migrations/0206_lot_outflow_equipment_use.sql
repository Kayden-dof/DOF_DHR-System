/* ===========================================================================
   0206 · 로트가 나간 길 한 벌 · 설비 사용 한 벌 - 연결 감사 묶음 E (사용자 2026-12-03 «전체 연결이 어떻게
   되어있는지 전수 감사를 해서 서로간의 데이터 연결이 끊이지 않도록 연결해놔줄것»)

   ── 1. v_lot_outflow - 로트마다 생산 · 시료 · 출고 · 인계 · 불량 · 남음 (감사 4-7 · 4-12 · 2-6) ──────────
   인계(0201)는 남은 수량을 줄이지만 그것을 읽는 화면이 요청 대장 둘과 추적 인쇄뿐이었다. 배치 화면 · 관리 추적 ·
   편철 표지 · 출하 승인 요청서는 «생산 100 · 출고 0 · 출하 가능 70» 처럼 30 의 행방을 보이지 않았다. 불량도
   배치 화면 말고는 수량 줄에 없었다. 이 뷰 하나를 다섯 화면이 함께 읽는다. research 는 연구용 로트(0197) -
   출고가 막혀 있으니 화면은 «출하 가능» 대신 «남음» 이라 적는다.

   ── 2. find_unit - 불량 · 연구용을 안다 (감사 4-13) ──────────────────────────────────────
   0201 의 마지막 정의는 출고 · 인계만 보았다. 불량으로 0 이 된 로트의 개체가 «재고», 출고 뒤 나머지를 불량 처리한
   로트의 개체가 «출고됨» 으로 나왔다. 이제 나간 길(출고 · 인계 · 불량)을 함께 적는다. 연구용 로트는 «재고» 대신
   «연구용 샘플 · 남음». 0201 의 문구(출고됨 · 인계됨 · 일부 출고 (개체 미상) …)는 그대로다.

   ── 3. v_equipment_use - 설비를 언제 썼나 한 벌 (감사 2-5) ──────────────────────────────────
   0179 부터 시각 줄마다 쓴 설비(br_time_equipment)가 쌓이는데, 설비 일지 인쇄 · 설비 화면의 사용 횟수 · 추적
   인쇄는 공정 기록의 설비(v_process_equipment)만 읽었다. 시각 칸에 B 를 골라도 B 의 일지 · 횟수 · 추적에는 없었다.
   또 설비 일지의 시각은 옮겨 적은 때(started_at · ended_at)였다. 이제 두 원천을 합친다.
     via_record  공정 기록에 그 설비가 적혔다
     via_time    시각 칸에서 그 설비를 골랐다 (0179)
     times       그 설비를 고른 시각 칸 값(종이 그대로). 시각 칸에서 고르지 않았으면 그 기록의 시각 칸 전부
     hours       그 설비를 고른 시각 칸의 시간 합 (v_equipment_hours · 원가와 같은 셈). 고르지 않았으면 빈 값
   날짜는 작업일(work_date)이다.

   ── 4. material_lot_used - 자재 로트를 가리키는 기록이 있는가 (감사 1-16) ──────────────────────
   자재 로트 목록의 «쓰인 곳» 은 투입(material_issue)만 세어, 장입된 원재료 로트 · 재고 증감 · 라벨 인쇄 · 원액 원료로
   쓰인 로트가 «0» 으로 보이고 삭제 단추가 떴다(누르면 외래키 오류). 제품 로트(0151 product_lot_used)와 같이 외래키를
   전부 훑는 함수 하나로 판정한다. 새 표가 자재 로트를 가리켜도 따로 고치지 않아도 된다.

   다시 돌려도 된다 (뷰 · 함수는 다시 정의).
=========================================================================== */


/* === 1. 로트가 나간 길 ===================================================== */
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
      from product_nonconformity c where c.product_lot_id = pl.id and c.outcome = 'SCRAP'
  ) n on true;

comment on view v_lot_outflow is
  '로트마다 생산 · 시료 · 출고 · 인계 · 불량 · 남음 (0206). research = 연구용 로트 - 화면은 «출하 가능» 대신 «남음»';

grant select on v_lot_outflow to app_role, app_readonly;


/* === 2. 개체 찾기 - 불량 · 연구용 (0201 find_unit 그대로 + 불량 · 연구용) ========= */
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
       where c.product_lot_id = pl.id and c.outcome = 'SCRAP'
    ) nc on true
$fn$;

grant execute on function find_unit(text) to app_role, app_readonly;


/* === 3. 설비 사용 ========================================================= */
create or replace view v_equipment_use as
with t as (          -- 시각 칸에서 고른 설비 (0179)
  select b.process_record_id, x.equipment_id,
         sum(b.hours) as hours,
         string_agg(case when b.kind = 'range' then regexp_replace(b.value, '^[^|]*\|', '') end, ' · '
                    order by b.field) as times
    from v_br_time b
    cross join lateral unnest(b.equipment_ids) as x(equipment_id)
   group by 1, 2
),
r as (               -- 공정 기록에 적힌 설비 (0133)
  select process_record_id, equipment_id, min(code_snapshot) as code_snapshot
    from v_process_equipment
   where equipment_id is not null or nullif(code_snapshot, '') is not null
   group by 1, 2
),
rt as (              -- 그 기록의 시각 칸 전부 (설비를 시각 칸에서 고르지 않은 기록의 시각)
  select b.process_record_id,
         string_agg(regexp_replace(b.value, '^[^|]*\|', ''), ' · ' order by b.field) as times
    from v_br_time b where b.kind = 'range'
   group by 1
),
u as (
  select coalesce(r.process_record_id, t.process_record_id) as process_record_id,
         coalesce(r.equipment_id, t.equipment_id)           as equipment_id,
         r.code_snapshot,
         (r.process_record_id is not null)                  as via_record,
         (t.process_record_id is not null)                  as via_time,
         t.hours, t.times
    from r
    full join t on t.process_record_id = r.process_record_id and t.equipment_id = r.equipment_id
)
select u.process_record_id, u.equipment_id,
       coalesce(e.code, u.code_snapshot)  as code,
       pr.work_order_id, pr.product_lot_id, pr.operation_id, pr.work_date,
       u.via_record, u.via_time,
       round(u.hours, 2)                  as hours,
       coalesce(u.times, rt.times)        as times
  from u
  join process_record pr on pr.id = u.process_record_id
  left join equipment e  on e.id = u.equipment_id
  left join rt           on rt.process_record_id = u.process_record_id;

comment on view v_equipment_use is
  '설비를 언제 썼나 (0206). 공정 기록의 설비(via_record)와 시각 칸에서 고른 설비(via_time, 0179)를 합친다. '
  'times = 그 설비를 고른 시각 칸 값(종이 그대로), 고르지 않았으면 그 기록의 시각 칸 전부. 날짜는 작업일';

grant select on v_equipment_use to app_role, app_readonly;


/* === 4. 자재 로트를 가리키는 기록이 있는가 (0151 product_lot_used 와 같은 꼴) ============ */
create or replace function material_lot_used(p_lot uuid)
returns boolean
language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  f      record;
  v_used boolean;
begin
  for f in
    select c.conrelid::regclass as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.confrelid = 'material_lot'::regclass
  loop
    execute format('select exists (select 1 from %s where %I = $1)', f.tbl, f.col)
      into v_used using p_lot;
    if v_used then
      return true;
    end if;
  end loop;
  return false;
end $fn$;

comment on function material_lot_used(uuid) is
  '자재 로트를 가리키는 기록(장입 · 투입 · 재고 증감 · 원액 원료 · 라벨 인쇄 · 일탈 …)이 있는가 - 외래키를 전부 훑는다 (0206)';

grant execute on function material_lot_used(uuid) to app_role, app_readonly;
