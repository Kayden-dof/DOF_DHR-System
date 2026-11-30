/* ===========================================================================
   0194 · 기록 · 투입 대조 (겹침 · 끊김 점검 H · 사용자 2026-11-30 «H 진행»)

   9   관리자 «투입 더하기»(force_material_issue) 가 잠기지 않은 일차에서도 forced 로 들어가, 그날 처음 뽑는
       제조기록서(인쇄 자료는 forced 를 거른다)에서 빠졌다. forced 는 그 일차가 잠겼을 때만 세운다 -
       이미 나간 종이의 자료 식별자를 지키는 표시이기 때문이다.
   10  기록서 칸에 적은 로트가 투입에 없어도 알림이 없었다 (0165 의 원액 L261105-01 이 그렇게 생겼다).
       br_unissued_lots(기록) 하나가 «기록서에 적었는데 순 투입이 없는 자재 로트» 를 내고, 확인해 볼 항목
       «기록서 ≠ 투입» 갈래와 기록서 화면 알림이 같이 쓴다. 알림만 한다 - 막지 않는다.
       그 배치의 원재료 로트(장입)와, 이 기록에 투입한 원액의 원료 로트(별첨에 적는 시약)는 투입이 아니라서 뺀다.
   22  개당 자재의 «개수» 가 자리마다 달랐다 (현장 0 · 마감 생산 또는 예정 · 검토 생산 + 재포장).
       expected_units(지시, 제품 로트, 재포장) 하나 - 제품 로트가 있으면 생산 + 재포장, 없으면 그 배치에서 재단한
       개수, 그것도 없으면 예정 개수. 공정 마감 자동 투입 · 검토 · 현장 화면이 부른다.
   23  현장에서 한 품목에 «-» 를 적으면 사유(«사용 안 함 · 품목 …»)가 들어가고, 공정 마감이 사유가 있다는 이유로
       로트 없는 소모품 자동 투입을 통째로 건너뛰었다. «사용 안 함 · » 사유면 거기 적힌 품목만 빼고 돈다.
       다른 사유(공정을 안 함 등)는 지금처럼 건너뛴다.

   몸은 마지막 정의(0165 · 0190 · 0192)를 옮기고 위 자리만 바꾼다. 돌려주는 칸은 그대로다.
=========================================================================== */


/* === 1. 예정 개수 한 곳 (22) ============================================== */
create or replace function expected_units(p_wo uuid, p_lot uuid default null, p_rework int default 0)
returns int language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case
    when p_lot is not null then
      (select pl.qty_produced from product_lot pl where pl.id = p_lot) + coalesce(p_rework, 0)
    else coalesce(
      nullif((select sum(pl.qty_produced)::int from product_lot pl where pl.work_order_id = p_wo), 0),
      (select w.planned_units from work_order w where w.id = p_wo),
      0)
  end
$fn$;

comment on function expected_units(uuid, uuid, int) is
  '개당 자재의 개수 (0194). 제품 로트가 있으면 생산 + 재포장, 없으면 그 배치 재단 개수, 그것도 없으면 예정 개수';

grant execute on function expected_units(uuid, uuid, int) to app_role, app_readonly;


/* === 2. 기록서에 적었는데 투입이 없는 로트 (10) ============================ */
create or replace function br_unissued_lots(p_pr uuid)
returns table (material_lot_id uuid, lot_no text, item_name text)
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select distinct ml.id, ml.lot_no, i.name
    from br_entry e
    join process_record pr on pr.id = e.process_record_id
    join work_order w on w.id = pr.work_order_id
    /* 칸 값을 낱말로 쪼개 로트번호와 똑같은 낱말만 (L261105-01 · 0.8 L → L261105-01) */
    cross join lateral unnest(regexp_split_to_array(e.value, '[^0-9A-Za-z_-]+')) as tok(t)
    join material_lot ml on ml.lot_no = tok.t
    join item i on i.id = ml.item_id
   where e.process_record_id = p_pr
     and ml.id <> w.material_lot_id                     -- 원재료는 장입이다 (투입이 아니다)
     and not exists (select 1 from v_issue_net n
                      where n.process_record_id = p_pr and n.material_lot_id = ml.id and n.net_qty > 0)
     /* 이 기록에 투입한 원액의 원료 로트 - 별첨에 적는 시약은 원액을 만들 때 이미 빠졌다 (0119) */
     and not exists (select 1 from stock_movement sm
                       join v_issue_net n on n.material_lot_id = sm.solution_lot_id
                      where sm.type = 'SOLUTION' and sm.material_lot_id = ml.id
                        and n.process_record_id = p_pr and n.net_qty > 0)
$fn$;

comment on function br_unissued_lots(uuid) is
  '기록서 칸에 적었는데 그 기록의 순 투입이 없는 자재 로트 (0194). 원재료 · 투입한 원액의 원료 로트는 뺀다';

grant execute on function br_unissued_lots(uuid) to app_role, app_readonly;

/* === 3. 관리자 투입 더하기 - forced 는 잠긴 일차만 (9) ===================== */
create or replace function force_material_issue(p_pr uuid, p_lot uuid, p_qty numeric, p_why text)
returns uuid
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_actor uuid := current_user_id();
  v_why   text := btrim(coalesce(p_why, ''));
  v_id    uuid;
  v_item  uuid;
  v_label text;
  r       record;
begin
  if v_actor is null then
    raise exception '세션 사용자가 설정되지 않았습니다 (app.user_id)';
  end if;
  if not exists (select 1 from user_role
                  where user_id = v_actor and role in ('PROD_MGR', 'SYS_ADMIN')) then
    raise exception '투입 정정은 생산관리자 또는 시스템관리자가 합니다';
  end if;
  if v_why = '' then
    raise exception '왜 더하는지 적으십시오';
  end if;
  if p_qty is null or p_qty <= 0 then
    raise exception '수량은 0 보다 커야 합니다';
  end if;
  select work_order_id, day_no, worker_id, operation_id into r
    from process_record where id = p_pr;
  if not found then
    raise exception '공정 기록을 찾을 수 없습니다';
  end if;
  select ml.item_id, i.code || ' ' || ml.lot_no || ' '
         || rtrim(to_char(p_qty, 'FM999999990.999'), '.') || ' ' || i.usage_uom
    into v_item, v_label
    from material_lot ml join item i on i.id = ml.item_id
   where ml.id = p_lot;
  if v_item is null then
    raise exception '자재 로트를 찾을 수 없습니다';
  end if;
  /* 구성표 밖 자재도 받는다 (현장 투입의 «전체 자재 로트 보기» 와 같다 · 0135). 정정 내역에 표시만 남긴다 */
  if not exists (select 1 from dmr_bom b
                  where b.operation_id = r.operation_id and b.component_item_id = v_item) then
    v_label := v_label || ' (구성표 밖)';
  end if;

  perform set_config('app.change_reason', '투입 정정 · ' || v_why, true);
  perform set_config('app.force_issue', p_pr::text, true);
  insert into material_issue (process_record_id, material_lot_id, qty, issued_by, forced)
  /* forced 는 잠긴 일차일 때만 (0194) - 안 잠긴 일차의 투입은 그날 처음 뽑는 종이에 들어가야 한다 */
  values (p_pr, p_lot, p_qty, v_actor, is_locked(r.work_order_id, r.day_no, r.worker_id))
  returning id into v_id;
  perform set_config('app.force_issue', '', true);

  insert into record_correction (process_record_id, field, old_value, new_value, why, corrected_by, before_close)
  values (p_pr, 'material_issue', '(없음)', v_label, v_why, v_actor,
          not is_locked(r.work_order_id, r.day_no, r.worker_id));
  return v_id;
end $fn$;

comment on function force_material_issue(uuid, uuid, numeric, text) is
  '생산관리자 · 시스템관리자가 투입 한 줄을 사유와 함께 더한다. 잠긴 일차여도. forced 는 잠긴 일차일 때만 (0165 · 0194)';


/* === 4. 공정 마감 - 개수 한 곳 · «사용 안 함» 은 그 품목만 (22 · 23) ========= */
create or replace function complete_process(p_pr uuid)
returns void language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_wo uuid; v_op uuid; v_reason text; missing text;
  v_worker uuid; v_sheets int; v_units int;
  c record; l record; v_left numeric; v_take numeric; v_unused text[];
begin
  select pr.work_order_id, pr.operation_id, pr.no_material_reason, pr.worker_id,
         w.sheet_count, expected_units(pr.work_order_id, pr.product_lot_id, pr.rework_qty)  -- 개수 한 곳 (0194)
    into v_wo, v_op, v_reason, v_worker, v_sheets, v_units
    from process_record pr
    join work_order w on w.id = pr.work_order_id
    left join product_lot pl on pl.id = pr.product_lot_id
   where pr.id = p_pr for update of pr;

  if not found then
    raise exception '공정 기록을 찾을 수 없습니다';
  end if;

  if v_reason is null then
    select string_agg(i.name, ', ') into missing
      from dmr_bom b join item i on i.id = b.component_item_id
     where b.operation_id = v_op
       and i.lot_tracked
       and not exists (
         select 1 from material_issue mi
           join material_lot ml on ml.id = mi.material_lot_id
          where mi.process_record_id = p_pr
            and ml.item_id = b.component_item_id);

    if missing is not null then
      raise exception 'S05: 자재가 기록되지 않았습니다 (%). 기록하거나 해당없음 사유를 입력하십시오', missing;
    end if;

  end if;

  /* «사용 안 함 · 품목 …» 사유(현장 «-»)는 그 품목만 뺀다 (0194). 다른 사유는 지금처럼 자동 투입을 건너뛴다 */
  if v_reason like '사용 안 함 · %' then
    v_unused := string_to_array(substr(v_reason, length('사용 안 함 · ') + 1), ' · ');
  end if;

  if v_reason is null or v_unused is not null then
    /* 로트 없이 쓰는 소모품: 구성표 소요량만큼 오래된 입고부터 (0144) */
    for c in
      select b.component_item_id as item_id,
             required_qty(v_op, b.component_item_id, v_sheets, v_units) as need
        from dmr_bom b join item i on i.id = b.component_item_id
       where b.operation_id = v_op and not i.lot_tracked
         and i.is_active   -- 쓰지 않는(비활성) 품목은 구성표에 남아 있어도 투입하지 않는다 (0190)
         and not (i.name = any(coalesce(v_unused, '{}'::text[])))   -- 기록서에 «-» 로 적은 품목 (0194)
    loop
      continue when c.need is null or c.need <= 0;
      continue when exists (
        select 1 from material_issue mi join material_lot ml on ml.id = mi.material_lot_id
         where mi.process_record_id = p_pr and ml.item_id = c.item_id);
      v_left := c.need;
      for l in
        select id, qty_available from material_lot
         where item_id = c.item_id and status = 'AVAILABLE' and qty_available > 0
           and (expiry_date is null or expiry_date >= (now() at time zone 'Asia/Seoul')::date)
         order by received_at, lot_no
         for update
      loop
        exit when v_left <= 0;
        v_take := least(v_left, l.qty_available);
        insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
        values (p_pr, l.id, v_take, coalesce(current_user_id(), v_worker));
        v_left := v_left - v_take;
      end loop;
    end loop;
  end if;

  update process_record set ended_at = coalesce(ended_at, now()) where id = p_pr;

  update work_order set status = 'IN_PROCESS'
   where id = v_wo and status = 'ISSUED';
end $fn$;

comment on function complete_process(uuid) is
  '공정 마감. S05 확인, 로트 없이 쓰는 소모품은 구성표 소요량만큼 오래된 입고부터 자동 투입(쓰지 않는 품목 · «사용 안 함» 으로 적은 품목은 빼고), 지시를 공정 중으로 (0144 · 0190 · 0194)';


/* === 5. 확인해 볼 항목 - «기록서 ≠ 투입» 갈래 · 개수 한 곳 (10 · 22) ========== */
/* 본문은 0192 그대로이고, 제품 개수 기준 갈래의 개수와 마지막 갈래 하나만 바뀐다 */
create or replace function review_flags(p_wo uuid)
returns table (kind text, detail text, day_no int, ref text)
language plpgsql stable
security definer
set search_path = pg_catalog, public, pg_temp
set plan_cache_mode = force_generic_plan as $$
#variable_conflict use_column
begin
  return query
  select r.kind, r.detail, r.day_no, r.ref
    from review_flags_base(p_wo) r

  union all

  /* 유효기한이 지난 자재가 들어갔는가 (§8.5 "기입 누락" 이 아니라 사실 대조) */
  select distinct '기한 경과'::text,
         format('%s %s일차: %s %s - 유효기한 %s, 투입일 %s',
                o.code, pr.day_no, i.name, ml.lot_no,
                to_char(ml.expiry_date, 'YYYY-MM-DD'),
                to_char(pr.work_date,  'YYYY-MM-DD')),
         pr.day_no, ml.lot_no
    from material_issue mi
    join process_record pr on pr.id = mi.process_record_id
    join dmr_operation o on o.id = pr.operation_id
    join material_lot ml on ml.id = mi.material_lot_id
    join item i on i.id = ml.item_id
   where pr.work_order_id = p_wo
     and ml.expiry_date is not null
     and ml.expiry_date < pr.work_date

  union all

  /*
   * 공급자.
   *
   * 승인기한은 날짜라 그 날 유효했는지 물을 수 있다. 상태는 이력이 없어서
   * 그 날 무엇이었는지 모른다 - 그래서 "지금" 이라고 밝혀 적는다.
   */
  select distinct '미승인 공급자'::text,
         format('%s %s일차: %s %s - 공급자 %s %s',
                o.code, pr.day_no, i.name, ml.lot_no, s.name,
                case when s.approved_until is not null and s.approved_until < pr.work_date
                     then '승인기한이 ' || to_char(s.approved_until, 'YYYY-MM-DD')
                          || ' 로 투입일 ' || to_char(pr.work_date, 'YYYY-MM-DD') || ' 이전'
                     else '상태가 지금 ' || s.status end),
         pr.day_no, ml.lot_no
    from material_issue mi
    join process_record pr on pr.id = mi.process_record_id
    join dmr_operation o on o.id = pr.operation_id
    join material_lot ml on ml.id = mi.material_lot_id
    join item i on i.id = ml.item_id
    join supplier s on s.id = ml.supplier_id
   where pr.work_order_id = p_wo
     and (s.status <> 'APPROVED'
          or (s.approved_until is not null and s.approved_until < pr.work_date))

  union all

  /*
   * 제품 개수 기준 자재 (§8.5 "수량 불일치").
   *
   * 장입 구간 기준은 0023 부터 보고 있었는데 제품 개수 기준은 아무도 안 봤다.
   * 포장재 · 라벨이 여기 해당한다. 다시 포장한 것이 있으면 그만큼 더 드므로
   * 기록에 적힌 재포장 수량을 더해 견준다.
   */
  select '수량 불일치'::text,
         format('%s %s일차 %s: %s - 제품 %s개%s 기준 %s %s 인데 %s %s 기입',
                o.code, pr.day_no, pl.lot_no, i.name, pl.qty_produced,
                case when coalesce(pr.rework_qty, 0) > 0
                     then ' + 재포장 ' || pr.rework_qty || '개' else '' end,
                trim(to_char(x.need, 'FM999999990.###')), i.usage_uom,
                trim(to_char(x.put,  'FM999999990.###')), i.usage_uom),
         pr.day_no, o.code
    from (
      select pr2.id as pr_id, ml2.item_id, sum(n2.net_qty) as put,
             required_qty(pr2.operation_id, ml2.item_id, wo2.sheet_count,
                          expected_units(pr2.work_order_id, pr2.product_lot_id, pr2.rework_qty)) as need   -- 개수 한 곳 (0194)
        from material_issue mi2
        join v_issue_net n2 on n2.material_issue_id = mi2.id   /* 반납을 뺀 양 (0192) */
        join process_record pr2 on pr2.id = mi2.process_record_id
        join work_order wo2 on wo2.id = pr2.work_order_id
        join product_lot pl2 on pl2.id = pr2.product_lot_id
        join material_lot ml2 on ml2.id = mi2.material_lot_id
       where pr2.work_order_id = p_wo
       group by pr2.id, ml2.item_id, pr2.operation_id, wo2.sheet_count,
                pl2.qty_produced, pr2.rework_qty
    ) x
    join process_record pr on pr.id = x.pr_id
    join product_lot pl on pl.id = pr.product_lot_id
    join dmr_operation o on o.id = pr.operation_id
    join item i on i.id = x.item_id
    join dmr_bom b on b.operation_id = pr.operation_id
                  and b.component_item_id = x.item_id
   where b.basis = 'PER_UNIT'
     and x.need is not null
     and x.put <> x.need


  union all

  /* 기록서에 적은 로트가 이 공정의 투입에 없다 (0194 · 알림만) */
  select '기록서 ≠ 투입'::text,
         format('%s %s일차: 기록서에 %s %s 을(를) 적었는데 이 공정의 투입 기록이 없습니다',
                o.code, pr.day_no, u.item_name, u.lot_no),
         pr.day_no, u.lot_no
    from process_record pr
    join dmr_operation o on o.id = pr.operation_id
    cross join lateral br_unissued_lots(pr.id) u
   where pr.work_order_id = p_wo

  order by 3 nulls last, 1, 2;
end
$$;

grant execute on function review_flags(uuid) to app_role;
