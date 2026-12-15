# 0050 · JIT off for the app's connections

- **Date:** 2026-12-15
- **Status:** accepted 15 Dec 2026 (Sales slice 6 PR 2 review). Built: the pool option, the startup check and RUNBOOK §15.

## Context
Postgres compiles a query with JIT once its estimated cost passes `jit_above_cost` (100,000 by default). Vento Real Estate's reads are short OLTP queries, but the shared rules that are worked out on read (money, overdue, readiness: decisions 0042 and 0049) are correlated subqueries, which Postgres costs high whatever the rows. At 2,000 active sales, Home's Sales read spent about 0.5 s compiling a query that ran in 40 ms, and its p95 was 734 ms against a 200 ms budget. With JIT off the same read was 63 ms.

## Decision
- The API's pool connects with `options: '-c jit=off'`.
- Production also sets `ALTER ROLE <app_role> SET jit = off` (RUNBOOK §15), because a connection pooler may drop startup options.
- At startup the API runs `SHOW jit` once and logs `postgres_jit_on` as a warning if it is still on.

## Consequences
- Every app query runs without JIT. Analytical queries (exports, statements, executive analytics) that might gain from JIT can turn it on in their own transaction (`SET LOCAL jit = on`) once measured.
- The perf tests run with JIT off, as production does.
- Migrations and ad-hoc sessions keep the server default.

## Alternatives considered
- Raise `jit_above_cost` on the server: a managed host may not allow it, and it still compiles once a plan's estimate grows.
- `SET LOCAL jit = off` around the heavy reads only: easy to forget on the next correlated read, and it needs a transaction around reads that have none.
- Rewrite the fragments to cost less: estimates for correlated subqueries stay high, and the rules' SQL twins should stay readable.
