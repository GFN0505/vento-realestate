import { createHash } from 'node:crypto'
import type {
  BindScope,
  DedicatedAccount,
  GatewayFailure,
  GatewayResult,
  NewCustomer,
  PaystackCustomer,
  PaystackGateway,
  PaystackTransport,
} from './gateway'

// A deterministic stand-in for Paystack (plan §5; decision 0087): the default outside
// production, and what CI and e2e run against. It never touches the network. Words in the key
// script it, so the e2e world can reach every state:
// - `rejected`: every call answers 401 (Paystack didn't accept the key).
// - `novas`: virtual accounts unavailable for the business (a 400 on the providers call).
// - `slow`: every call times out.
// - `limit3`: the fourth virtual account is refused (Paystack's account limit).
// - `other`: a different Paystack account from keys without it, in the same mode.
// Listing a customer's accounts takes the customer's id; a code is refused (400).
// Within one organization (the bind scope), keys of one mode otherwise share one account, so a
// rotated key sees the same customers and accounts; another organization (another e2e world)
// never shares state, even with the same test key, and its ids and numbers differ. Like Paystack (unverified there), a customer is keyed by email: creating one with
// an email already used returns the same customer. Account numbers are "99" and 8 digits from a
// hash of the customer, at "Test Bank", named "VENTO/<FIRST LAST>".

const TEST_BANK = { slug: 'test-bank', bankName: 'Test Bank', bankId: '9999' } as const

type Account = {
  customers: Map<string, PaystackCustomer & { name: string }>
  dvas: Map<string, DedicatedAccount>
}

const digits = (seed: string, n: number) =>
  BigInt(`0x${createHash('sha256').update(seed).digest('hex').slice(0, 15)}`)
    .toString()
    .padStart(n, '0')
    .slice(-n)

const fail = (status: number, message: string): GatewayFailure => ({
  ok: false,
  kind:
    status === 401
      ? 'rejected'
      : status === 404
        ? 'not_found'
        : status === 0
          ? 'unavailable'
          : 'refused',
  status,
  message,
})

const ok = <T>(data: T): GatewayResult<T> => ({ ok: true, data })

function accountKey(secretKey: string, scope?: BindScope): string {
  const mode = secretKey.startsWith('sk_live_') ? 'live' : 'test'
  const account = secretKey.includes('other') ? `${mode}:other` : mode
  return `${scope?.organizationId ?? 'unscoped'}|${account}`
}

export function createFakeTransport(): PaystackTransport {
  const accounts = new Map<string, Account>()
  const accountFor = (key: string): Account => {
    let a = accounts.get(key)
    if (!a) {
      a = { customers: new Map(), dvas: new Map() }
      accounts.set(key, a)
    }
    return a
  }

  function bind(secretKey: string, scope?: BindScope): PaystackGateway {
    const scopeKey = accountKey(secretKey, scope)
    const state = accountFor(scopeKey)
    const blocked = (): GatewayFailure | null => {
      if (secretKey.includes('rejected')) return fail(401, 'Invalid key')
      if (secretKey.includes('slow')) return fail(0, "Paystack didn't answer in time.")
      return null
    }
    const guarded = async <T>(run: () => GatewayResult<T>): Promise<GatewayResult<T>> =>
      blocked() ?? run()
    const customerByCode = (code: string) =>
      [...state.customers.values()].find((c) => c.code === code)

    return {
      checkKey: () => guarded(() => ok({ currencies: ['NGN'] })),
      providers: () =>
        guarded(() =>
          secretKey.includes('novas')
            ? fail(400, 'Dedicated NUBAN not available for this business')
            : ok([{ ...TEST_BANK }]),
        ),
      fetchDedicatedAccount: (id) =>
        guarded(() => {
          const dva = state.dvas.get(id)
          return dva ? ok({ ...dva }) : fail(404, 'Dedicated account not found')
        }),
      fetchCustomer: (code) =>
        guarded(() => {
          const c = customerByCode(code)
          return c
            ? ok({ id: c.id, code: c.code, email: c.email })
            : fail(404, 'Customer not found')
        }),
      createCustomer: (input: NewCustomer) =>
        guarded(() => {
          const existing = state.customers.get(input.email)
          if (existing) return ok({ id: existing.id, code: existing.code, email: existing.email })
          const c = {
            id: digits(`${scopeKey}|id:${input.email}`, 8),
            code: `CUS_${digits(`${scopeKey}|code:${input.email}`, 12)}`,
            email: input.email,
            name: `${input.firstName} ${input.lastName}`.toUpperCase(),
          }
          state.customers.set(input.email, c)
          return ok({ id: c.id, code: c.code, email: c.email })
        }),
      createDedicatedAccount: (input) =>
        guarded(() => {
          const c =
            customerByCode(input.customer) ??
            [...state.customers.values()].find((x) => x.id === input.customer)
          if (!c) return fail(404, 'Customer not found')
          const existing = [...state.dvas.values()].find((d) => d.customerCode === c.code)
          if (existing) return fail(400, 'Customer already has an active dedicated account')
          if (secretKey.includes('limit3') && state.dvas.size >= 3) {
            return fail(400, 'You have reached the limit of dedicated accounts for your business')
          }
          const dva: DedicatedAccount = {
            id: digits(`${scopeKey}|dva:${c.code}`, 7),
            accountNumber: `99${digits(`${scopeKey}|nuban:${c.code}`, 8)}`,
            accountName: `VENTO/${c.name}`,
            bankName: TEST_BANK.bankName,
            bankSlug: input.preferredBank,
            active: true,
            customerCode: c.code,
          }
          state.dvas.set(dva.id, dva)
          return ok({ ...dva })
        }),
      // `?customer=` takes Paystack's customer id (an integer). A code is refused, so a caller
      // passing one is caught here (Paystack's own answer to a code is *unverified*).
      listDedicatedAccounts: (input) =>
        guarded(() => {
          if (!/^[0-9]+$/.test(input.customer)) {
            return fail(400, 'Customer ID must be an integer')
          }
          const c = [...state.customers.values()].find((x) => x.id === input.customer)
          if (!c) return ok([])
          return ok([...state.dvas.values()].filter((d) => d.customerCode === c.code && d.active))
        }),
    }
  }

  return { kind: 'fake', bind }
}
