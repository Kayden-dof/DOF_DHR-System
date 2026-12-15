/* ===========================================================================
   0219 · 원가 · 시각 뷰를 한 번씩만 센다 (전수 감사 C-02 · C-03 · 사용자 2026-12-15 «권고대로 진행»)

   값은 그대로다. 같은 값을 덜 세어 빨라진다 - 시험 PF-01 · PF-02 가 앞 정의(0181 · 0205)와 줄마다 견준다.

     1. v_br_time (C-03) - 제조기록서 칸마다 시각 풀이(br_time_hours, 예외 블록이 있는 plpgsql)를 두세 번
        불렀다. 칸 값이 «시:분 ~» 모양일 때만 한 번 부르고, 걸린 시간 풀이(br_cell_unit)는 값이 숫자일
        때만 부른다. 두 거름은 두 함수가 값을 받아 주는 모양의 필요조건이라 걸러진 칸은 어차피 null 이었다.
     2. v_batch_cost (C-02) - 배치마다 v_process_cost 를 일곱 번, v_issue_net 을 두 번 다시 셌다.
        배치별로 한 번씩 묶어(group by work_order_id) 잇는다. 칸 이름 · 순서 · 형은 0205 그대로다.
   v_process_cost · v_product_lot_cost · v_equipment_hours · v_equipment_use · v_board_money 는 이 두 뷰를
   읽기만 하므로 정의를 옮기지 않는다.
=========================================================================== */


/* === 1. 시각 칸 (몸은 0181, 거름과 한 번 부르기만 더함) ======================= */
create or replace view v_br_time as
with x as (
  select be.process_record_id, be.doc_id, be.field, be.value,
         pr.work_order_id, pr.product_lot_id, pr.work_date,
         r.range_h, u.dur_h
    from br_entry be
    join process_record pr on pr.id = be.process_record_id
    join mfg_doc d on d.id = be.doc_id
    /* offset 0 - 풀이를 줄마다 한 번만 하게 막는다 (펼쳐 넣으면 select · where 에서 다시 부른다) */
    cross join lateral (
      select case when be.value ~ '\d:\d\d\s*~' then br_time_hours(be.value, pr.work_date) end as range_h
      offset 0) r
    cross join lateral (
      select case when r.range_h is null and be.value ~ '^\s*\d+(\.\d+)?\s*$'
                  then br_duration_hours(be.value, br_cell_unit(d.form, be.field)) end as dur_h
      offset 0) u
   where be.value ~ '\d:\d\d\s*~' or be.value ~ '^\s*\d+(\.\d+)?\s*$'
)
select x.process_record_id, x.doc_id, x.field, x.value,
       x.work_order_id, x.product_lot_id, x.work_date,
       coalesce(x.range_h, x.dur_h)           as hours,
       (te.id is not null)                    as equip_set,
       coalesce(te.equipment_ids, '{}')       as equipment_ids,
       case when x.range_h is not null then 'range' else 'duration' end as kind
  from x
  left join br_time_equipment te
         on te.process_record_id = x.process_record_id and te.doc_id = x.doc_id and te.field = x.field
 where coalesce(x.range_h, x.dur_h) is not null;

comment on view v_br_time is
  '제조기록서 시간 칸마다 시간과 고른 설비 (0179 · 0181 · 0219). kind: range = 시작 ~ 종료 칸, duration = 걸린 시간 숫자 칸';


/* === 2. 배치 원가 (값은 0205 그대로, 배치마다 한 번씩 묶어 잇는다) ============= */
create or replace view v_batch_cost as
with pc as (          -- 공수 · 설비 · 빠진 것 (v_process_cost 한 번)
  select c.work_order_id,
         coalesce(sum(c.hours * c.labour_rate) filter (where c.product_lot_id is null), 0)     as pre_cut_labour,
         coalesce(sum(c.hours * c.equip_rate)  filter (where c.product_lot_id is null), 0)     as pre_cut_equip,
         coalesce(sum(c.hours * c.labour_rate) filter (where c.product_lot_id is not null), 0) as post_cut_labour,
         coalesce(sum(c.hours * c.equip_rate)  filter (where c.product_lot_id is not null), 0) as post_cut_equip,
         (count(*) filter (where not c.timed))::int                                            as untimed_records,
         (count(*) filter (where c.timed and c.labour_rate is null))::int                      as no_rate_records,
         (count(distinct c.equipment_id)
            filter (where c.equipment_id is not null and c.equip_rate is null))::int           as no_equip_cost
    from v_process_cost c
   group by c.work_order_id
),
iss as (              -- 공정 자재 (반납을 뺀 양 · 0192) 재단 전 · 후
  select pr.work_order_id,
         sum(n.net_qty * coalesce(lot_unit_price(ml.id, pr.work_date), 0))
           filter (where pr.product_lot_id is null)     as pre,
         sum(n.net_qty * coalesce(lot_unit_price(ml.id, pr.work_date), 0))
           filter (where pr.product_lot_id is not null) as post
    from v_issue_net n
    join process_record pr on pr.id = n.process_record_id
    join material_lot ml on ml.id = n.material_lot_id
   group by pr.work_order_id
),
mu as (               -- 배치에 걸린 재고 조정 소모 (공정 소모 · 라벨 출력 · 0205)
  select u.work_order_id,
         sum(u.qty * coalesce(lot_unit_price(u.material_lot_id,
                                             (timezone('Asia/Seoul', u.used_at))::date), 0)) as cost
    from v_material_use u
   where u.how <> 'ISSUE'
   group by u.work_order_id
)
select wo.id as work_order_id, wo.batch_no,
       -- 원재료: 배치에 지정된 로트에서 장입 장수만큼
       coalesce((select ml.unit_price * wo.sheet_count
                   from material_lot ml where ml.id = wo.material_lot_id), 0) as raw_cost,
       coalesce(iss.pre, 0) + coalesce(mu.cost, 0)                            as pre_cut_cost,
       coalesce(iss.post, 0)                                                  as post_cut_cost,
       coalesce(pc.pre_cut_labour, 0)                                         as pre_cut_labour,
       coalesce(pc.pre_cut_equip, 0)                                          as pre_cut_equip,
       coalesce(pc.post_cut_labour, 0)                                        as post_cut_labour,
       coalesce(pc.post_cut_equip, 0)                                         as post_cut_equip,
       -- 무엇이 빠졌는가. 화면이 이 수를 그대로 적는다
       coalesce(pc.untimed_records, 0)                                        as untimed_records,
       coalesce(pc.no_rate_records, 0)                                        as no_rate_records,
       coalesce(pc.no_equip_cost, 0)                                          as no_equip_cost
  from work_order wo
  left join pc  on pc.work_order_id  = wo.id
  left join iss on iss.work_order_id = wo.id
  left join mu  on mu.work_order_id  = wo.id;

comment on view v_batch_cost is
  '배치 원가 (0076 · 0192 · 0205 · 0219). 값은 0205 그대로, 공수 · 자재 · 재고 조정을 배치마다 한 번씩 묶어 잇는다';
