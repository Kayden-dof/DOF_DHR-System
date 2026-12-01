# 배치 작업 일정표 흑백 인쇄 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 배치 작업 일정표가 «배경 그래픽» 을 켜지 않고 흑백으로 뽑아도 막대가 찍히고 손작업 · 대기가 갈리게 한다.

**Architecture:** 인쇄 CSS 모듈 한 장과 그 페이지만 고친다. 막대 색은 인라인 `background` 대신 CSS 변수 `--c` 로 넘기고, 모양(꽉 참 · 빗금)은 클래스가 정한다.

**Tech Stack:** Next.js 페이지(TSX) · CSS 모듈 · test/run.mjs 사례(원본 읽기 시험, 선례 44_force_issue FI · 14_purchase).

**Spec:** docs/superpowers/specs/2026-12-01-batch-plan-print-bw-design.md

## Global Constraints
- 공정 색(lib/timeline.ts PROC_COLORS)은 바꾸지 않는다. 화면 생산 계획 탭 · 공정 시간표 편집기는 건드리지 않는다.
- 범례 문구: «진한 막대 = 손작업, 빗금 막대 = 대기 · 외부 멸균».
- 시험은 `env -u DATABASE_URL -u MIGRATION_DATABASE_URL npm test` 로만 (운영 DB 보호).

## Review Focus
- 아주 짧은 대기 막대(폭 0.35%): 빗금이 안 보여도 테두리로 남아야 한다 - 테두리를 공정 색으로 둔다 (BW-01 이 `.w` 의 테두리를 본다).
- 병행 준비(prep) 막대는 opacity .65 그대로: 흑백에서 손작업보다 옅은 회색. 표에 «병행 준비» 꼬리표가 있어 그대로 둔다.
- 흰 글자 공정 칩 · «시작» 칸: exact 가 상속되어 함께 찍힌다 (BW-01 이 `.pg` 를 본다).

---

### Task 1: 일정표 흑백 인쇄

**Files:**
- Modify: `app/print/batch-plan/book.module.css` (`.pg`, `.seg`, `.w`, `.dh .we`, `.cl.we`, `.wt td`)
- Modify: `app/print/batch-plan/[id]/page.tsx` (전체 흐름 · 그날 시간 띠의 `.seg` 두 곳, 범례)
- Create: `test/cases/52_plan_print_bw.mjs`, Modify: `test/run.mjs` SECTIONS 에 `'52_plan_print_bw.mjs': '[0137] 배치 작업 일정표 흑백 인쇄'`

- [ ] **Step 1: 실패하는 시험 BW-01** - 원본을 읽어 본다:
  `.pg` 에 `print-color-adjust: exact` · `-webkit-print-color-adjust: exact`; `.seg` 에 `background: var(--c)`;
  `.w` 에 `repeating-linear-gradient` · `var(--c)` · 테두리(`border` 또는 `inset` 그림자), `opacity` 없음;
  `.wt td` · `.dh .we` · `.cl.we` 바탕 밝기 ≤ 0.95 (hex 평균 / 255); page.tsx 에 «빗금 막대 = 대기 · 외부 멸균», «옅은 막대» 없음,
  `'--c'` 두 번 이상, 막대 줄에 `background: procColor(q)` 없음.
- [ ] **Step 2: 시험 실행** - Expected: BW-01 FAIL (print-color-adjust 없음).
- [ ] **Step 3: 고침** - 값: `.wt td` `#eef0f2`, `.we` `#eceef0`, 빗금 `repeating-linear-gradient(135deg, var(--c) 0 1.5px, #fff 1.5px 4.5px)`, 테두리 1px `var(--c)`.
- [ ] **Step 4: 시험 실행** - Expected: 전체 통과.
- [ ] **Step 5: 커밋 · push** (공용 폴더: 임시 인덱스로 제 파일만, push 전 `git log origin/main..main` 확인).
