import { bankChild, chartRows, expect, rowOf, rpc, test } from '../support/chart'
import { sql } from '../support/sql'

// Chart of accounts, the server's side of the screen (Finance slice 2 plan §4, §6): what the UI
// hides the API must refuse, in the plan's own words, and what looks refused in the UI must be
// refused for real. API-only, so the phone project skips them (same calls, same answers).

test.setTimeout(120_000)
test.beforeEach(({ browserName: _b }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'no screen involved')
})

const SHARED = /^The chart is shared by every company\./

test('a member limited to one company, a Viewer and a project-limited member are refused every chart change', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  const rows = await chartRows(aisha)
  const marketing = rowOf(rows, '6100')
  const writes: [string, unknown][] = [
    ['create', { code: '6155', name: 'Sneaky', class: 'expense', subtype: 'operating_expense' }],
    ['rename', { id: marketing.id, name: 'Adverts', version: marketing.version }],
    ['archive', { id: marketing.id, version: marketing.version }],
    ['restore', { id: marketing.id, version: marketing.version }],
  ]

  const bisi = await signIn('limitedFinance')
  for (const [name, input] of writes) {
    const answer = await rpc(bisi, `accounting/chart/${name}`, input)
    expect(answer, `Bisi ${name}`).toMatchObject({ status: 403, code: 'FORBIDDEN' })
    expect(answer.message).toMatch(SHARED)
  }
  // Switching works in her own company only: another company is not hers to see.
  const other = await rpc(bisi, 'accounting/chart/switch', {
    id: marketing.id,
    entityId: fixture.entities.lekki.id,
    on: false,
  })
  expect(other).toMatchObject({ status: 404, code: 'NOT_FOUND' })

  for (const role of ['viewer', 'projectFinance'] as const) {
    const page = await signIn(role)
    for (const [name, input] of writes) {
      const answer = await rpc(page, `accounting/chart/${name}`, input)
      expect(answer.status, `${role} ${name}`).toBe(403)
    }
    const switched = await rpc(page, 'accounting/chart/switch', {
      id: marketing.id,
      entityId: fixture.entities.victoria.id,
      on: false,
    })
    expect(switched.status, `${role} switch`).toBe(403)
    const list = await rpc(page, 'accounting/chart/list', {})
    const items = (list.body as { items?: unknown[] } | undefined)?.items ?? []
    expect(items, `${role} list shows no accounts`).toHaveLength(0)
  }

  // Nothing changed for anyone.
  const after = rowOf(await chartRows(aisha), '6100')
  expect(after).toMatchObject({
    name: 'Marketing',
    archived: false,
    off: [],
    version: marketing.version,
  })
  expect((await chartRows(aisha)).some((r) => r.code === '6155')).toBe(false)
})

test('a project-limited member is told accounting is kept per company', async ({ signIn }) => {
  const aisha = await signIn('finance')
  const marketing = rowOf(await chartRows(aisha), '6100')
  const yinka = await signIn('projectFinance')
  const answer = await rpc(yinka, 'accounting/chart/rename', {
    id: marketing.id,
    name: 'Adverts',
    version: marketing.version,
  })
  expect(answer.message).toBe(
    "Accounting is kept per company, so it isn't available to people limited to projects.",
  )
})

test('the chart refuses role accounts, a bank account’s own account and stale or malformed changes in its own words', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  const rows = await chartRows(aisha)
  const held = rowOf(rows, '2200')
  const bank = bankChild(rows)
  const marketing = rowOf(rows, '6100')
  const call = (name: string, input: unknown) => rpc(aisha, `accounting/chart/${name}`, input)

  // A role account stays: no archive, no switching off anywhere.
  const roleWords = /^Vento Real Estate posts .+ here, so it stays\.$/
  const archiveRole = await call('archive', { id: held.id, version: held.version })
  expect(archiveRole).toMatchObject({ status: 409, code: 'CONFLICT' })
  expect(archiveRole.message).toMatch(roleWords)
  const switchRole = await call('switch', {
    id: held.id,
    entityId: fixture.entities.parkview.id,
    on: false,
  })
  expect(switchRole.status).toBe(409)
  expect(switchRole.message).toMatch(roleWords)

  // A bank account's own account: no rename, archive or switching off.
  // The message names the bank account ("Wema Bank ··6789"), which the row carries as its label.
  const keptWords = ' keeps its own ledger account while the bank account exists.'
  const rename = await call('rename', { id: bank.id, name: 'Mine', version: bank.version })
  expect(rename.message).toBe(
    'This account belongs to a bank account. Change the bank account in Bank accounts instead.',
  )
  const archive = await call('archive', { id: bank.id, version: bank.version })
  expect(archive.status).toBe(409)
  expect(archive.message).toBe(`${bank.bankAccount?.label}${keptWords}`)
  const off = await call('switch', { id: bank.id, entityId: bank.bankAccount?.entityId, on: false })
  expect(off.status).toBe(409)
  expect(off.message).toBe(`${bank.bankAccount?.label}${keptWords}`)

  // Restoring one that was archived behind the app's back is for support.
  sql(
    'update ledger_accounts set archived_at = now(), archived_by_user_id = created_by_user_id where id = $1',
    [bank.id],
  )
  const restore = await call('restore', { id: bank.id, version: bank.version })
  expect(restore.status).toBe(409)
  expect(restore.message).toMatch(/can't be restored here\. Ask Vento Real Estate support\.$/)

  // Taken code, the wrong class for the first digit, and an old version.
  const taken = await call('create', {
    code: '6100',
    name: 'Adverts',
    class: 'expense',
    subtype: 'operating_expense',
  })
  expect(taken.message).toBe('Code 6100 is already used by Marketing.')
  const range = await call('create', {
    code: '6151',
    name: 'Cash box',
    class: 'asset',
    subtype: 'cash',
  })
  expect(range.message).toBe('Codes starting 6 are costs. Pick Costs or another code.')
  const first = await call('rename', {
    id: marketing.id,
    name: 'Adverts',
    version: marketing.version,
  })
  expect(first.status).toBe(200)
  const stale = await call('rename', {
    id: marketing.id,
    name: 'Promotions',
    version: marketing.version,
  })
  expect(stale).toMatchObject({
    status: 409,
    message: 'Someone changed this account. Check it and try again.',
  })

  // Malformed input never reaches the chart.
  for (const code of ['615', '61500', '0150', '9150', '1100-01', 'ABCD', '６１５０']) {
    const bad = await call('create', {
      code,
      name: 'Ok name',
      class: 'expense',
      subtype: 'operating_expense',
    })
    expect(bad.status, `code ${code}`).toBe(400)
  }
  const mismatch = await call('create', {
    code: '6152',
    name: 'Ok',
    class: 'expense',
    subtype: 'cash',
  })
  expect(mismatch.status).toBe(400)
  const short = await call('create', {
    code: '6153',
    name: 'A',
    class: 'expense',
    subtype: 'operating_expense',
  })
  expect(short.status).toBe(400)
  const long = await call('create', {
    code: '6154',
    name: 'x'.repeat(81),
    class: 'expense',
    subtype: 'operating_expense',
  })
  expect(long.status).toBe(400)
})

test('a company whose books are not set up says so when an account is switched there', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  const marketing = rowOf(await chartRows(aisha), '6100')
  const ikoyi = fixture.entities.ikoyi.id
  sql('delete from ledger_account_companies where entity_id = $1', [ikoyi])
  sql('delete from books_settings where entity_id = $1', [ikoyi])
  const answer = await rpc(aisha, 'accounting/chart/switch', {
    id: marketing.id,
    entityId: ikoyi,
    on: false,
  })
  expect(answer).toMatchObject({ status: 409, code: 'CONFLICT' })
  expect(answer.message).toBe(
    "This company's books aren't set up yet. Open Accounting first, then try again.",
  )
  // Opening Accounting sets it up again, and the switch then works.
  await chartRows(aisha)
  const retry = await rpc(aisha, 'accounting/chart/switch', {
    id: marketing.id,
    entityId: ikoyi,
    on: false,
  })
  expect(retry.status).toBe(200)
})

test('an account id the organization does not have is not found', async ({ signIn }) => {
  const aisha = await signIn('finance')
  await chartRows(aisha)
  const missing = '019b0000-0000-7000-8000-000000000000'
  for (const name of ['rename', 'archive', 'restore']) {
    const input =
      name === 'rename' ? { id: missing, name: 'Xx', version: 1 } : { id: missing, version: 1 }
    const answer = await rpc(aisha, `accounting/chart/${name}`, input)
    expect(answer.status, name).toBe(404)
  }
})
