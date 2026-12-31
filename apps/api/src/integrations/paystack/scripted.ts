import type { GatewayFailure, GatewayResult, PaystackGateway, PaystackTransport } from './gateway'

// Tests' gateway (plan §9): each method answers the next result queued for it, in order, and
// records the call. An empty queue throws, so a test names every call it expects Paystack to
// get. Never used outside tests.

type Method = keyof PaystackGateway

type ResultOf<M extends Method> = Awaited<ReturnType<PaystackGateway[M]>>

export type Script = { [M in Method]?: ResultOf<M>[] }

export type ScriptedCall = { method: Method; secretKey: string; args: unknown[] }

export type ScriptedGateway = PaystackTransport & {
  calls: ScriptedCall[]
  /** Queues more results for a method. */
  push<M extends Method>(method: M, ...results: ResultOf<M>[]): void
  /** What's still queued, so a test can assert it used everything. */
  left(): Partial<Record<Method, number>>
}

export function scriptedGateway(script: Script = {}): ScriptedGateway {
  const queues = new Map<Method, unknown[]>(
    Object.entries(script).map(([m, results]) => [m as Method, [...(results ?? [])]]),
  )
  const calls: ScriptedCall[] = []

  function next(method: Method, secretKey: string, args: unknown[]) {
    calls.push({ method, secretKey, args })
    const queue = queues.get(method)
    if (!queue || queue.length === 0) {
      return Promise.reject(
        new Error(`No scripted Paystack result for ${method}. Queue one in the test.`),
      )
    }
    return Promise.resolve(queue.shift())
  }

  const bind = (secretKey: string): PaystackGateway => {
    const gateway = {} as Record<Method, (...args: unknown[]) => Promise<unknown>>
    for (const m of METHODS) gateway[m] = (...args) => next(m, secretKey, args)
    // Every method of the interface is assigned above.
    return gateway as unknown as PaystackGateway
  }

  return {
    kind: 'scripted',
    bind,
    calls,
    push(method, ...results) {
      queues.set(method, [...(queues.get(method) ?? []), ...results])
    },
    left() {
      return Object.fromEntries(
        [...queues].filter(([, q]) => q.length > 0).map(([m, q]) => [m, q.length]),
      )
    },
  }
}

// A record, so adding a method to PaystackGateway fails to compile until it's listed here.
const METHOD_SET: Record<Method, true> = {
  checkKey: true,
  providers: true,
  fetchDedicatedAccount: true,
  fetchCustomer: true,
  createCustomer: true,
  createDedicatedAccount: true,
  listDedicatedAccounts: true,
  verifyTransaction: true,
  fetchTransaction: true,
  initializeTransaction: true,
  requeryDedicatedAccount: true,
  listSettlements: true,
  listSettlementTransactions: true,
}
const METHODS = Object.keys(METHOD_SET) as Method[]

/** A failure to queue: `paystackFailure('unavailable', 503)`. */
export function paystackFailure(
  kind: GatewayFailure['kind'],
  status: number,
  message = 'Scripted failure',
  retryAfter?: number,
): GatewayFailure {
  return { ok: false, kind, status, message, ...(retryAfter !== undefined && { retryAfter }) }
}

export const paystackOk = <T>(data: T): GatewayResult<T> => ({ ok: true, data })
