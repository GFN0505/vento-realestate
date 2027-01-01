import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyPermissionSet, type FeatureKey, PERMISSION_MODULES } from '@vento/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '@/access/context'
import { logger } from '@/lib/logger'
import { HELP_CATALOG } from './catalog'
import { helpArticles, helpDir, loadArticles } from './load'
import { cleanQuery, helpVocabulary, searchHelp } from './search'

// Help answers (spec "How it works" 6): every article has a catalog entry and the reverse; the
// search finds the right article, never one the person can't read; a broken file is skipped; a
// miss is logged with help words only: no names, numbers, emails or phones.

type Readable = Pick<ServiceContext, 'features' | 'member'>

const ALL_FEATURES: FeatureKey[] = [
  'land',
  'projects',
  'projects.costs',
  'projects.procurement',
  'projects.site_diary',
  'sales',
  'sales.applications',
  'finance',
  'ai.ask',
]

function reader(features: readonly FeatureKey[] = ALL_FEATURES, viewAll = true): Readable {
  const permissions = emptyPermissionSet()
  if (viewAll) for (const m of PERMISSION_MODULES) permissions[m] = ['view']
  return {
    features: { has: (k: FeatureKey) => features.includes(k) } as Readable['features'],
    member: { permissions } as Readable['member'],
  }
}

afterEach(() => vi.restoreAllMocks())

describe('help articles', () => {
  it('reads every article from docs/help, and the catalog has each one and no other', () => {
    expect(helpDir()).not.toBeNull()
    const paths = helpArticles().map((a) => a.path)
    expect(paths.length).toBeGreaterThan(50)
    expect(paths).toContain('ai/ask-about-your-business.md')
    expect([...paths].sort()).toEqual(Object.keys(HELP_CATALOG).sort())
  })

  it('skips a broken file with a warning, and keeps the rest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ask-help-'))
    mkdirSync(join(dir, 'sales'))
    writeFileSync(join(dir, 'README.md'), '# Help centre\n')
    writeFileSync(join(dir, 'sales', 'good.md'), '# Reserve a unit\n\nPick a unit.\n')
    writeFileSync(join(dir, 'sales', 'broken.md'), 'no title here\n')
    const warn = vi.spyOn(logger, 'warn')
    const articles = loadArticles(dir)
    expect(articles.map((a) => a.path)).toEqual(['sales/good.md'])
    expect(warn).toHaveBeenCalledWith('ask_help_article_skipped', {
      path: 'sales/broken.md',
      reason: 'no title',
    })
  })
})

describe('searchHelp', () => {
  const articles = helpArticles()

  it('finds the reschedule article first, with its page', () => {
    const [best] = searchHelp(reader(), articles, 'reschedule a payment plan')
    expect(best).toMatchObject({
      title: 'Reschedule a payment plan',
      link: 'subscriptions',
    })
    expect(best?.excerpt.length).toBeGreaterThan(100)
  })

  it('never uses an article whose feature is off: no reschedule help without Finance', () => {
    const noFinance = ALL_FEATURES.filter((f) => f !== 'finance')
    const found = searchHelp(reader(noFinance), articles, 'reschedule a payment plan')
    expect(found.map((a) => a.title)).not.toContain('Reschedule a payment plan')
  })

  const bills = [...ALL_FEATURES, 'finance.vendor_bills'] as FeatureKey[]

  it.each([
    [
      'how do I pay a bill and keep back WHT',
      'finance/pay-a-bill.md',
      'Click **Pay ₦20,678,000.00**',
    ],
    [
      'small company WHT exemption limit',
      'finance/wht-on-bill-payments.md',
      'counted before VAT, stay within the limit',
    ],
    [
      'reverse a bill payment',
      'finance/reverse-a-bill-payment.md',
      'Neither the person who asked nor the person who recorded the payment can approve it',
    ],
  ])('answers “%s” from %s, with the key sentence in its excerpt', (query, path, sentence) => {
    const [best] = searchHelp(reader(bills), articles, query)
    expect(best).toMatchObject({ path, link: 'finance_overview' })
    expect(best?.excerpt).toContain(sentence)
  })

  const taxes = [...bills, 'finance.tax'] as FeatureKey[]

  it.each([
    [
      'how do I record a WHT remittance',
      'finance/remit-wht.md',
      'Click **Record ₦892,000.00 remittance**',
    ],
    [
      'email WHT credit notes to a vendor',
      'finance/wht-credit-notes.md',
      'A credit note can be emailed at most 3 times a day',
    ],
    [
      'reverse a WHT remittance',
      'finance/reverse-a-wht-remittance.md',
      'Neither the person who asked nor the person who recorded the remittance can approve it',
    ],
  ])('answers “%s” from %s, with the key sentence in its excerpt', (query, path, sentence) => {
    const [best] = searchHelp(reader(taxes), articles, query)
    expect(best).toMatchObject({ path, link: 'finance_overview' })
    expect(best?.excerpt).toContain(sentence)
  })

  const paystack = [...ALL_FEATURES, 'finance.paystack'] as FeatureKey[]

  it.each([
    [
      'how do I connect Paystack',
      'finance/connect-paystack.md',
      'Neither the person who asked nor the person who tested the key can approve it',
    ],
    [
      'where do I paste the Paystack webhook address',
      'finance/connect-paystack.md',
      'paste it into Paystack → **Settings → API Keys & Webhooks** as the Live (or Test) Webhook URL',
    ],
    [
      'buyer needs attention no phone number virtual account',
      'finance/buyer-virtual-accounts.md',
      '**Add phone** or **Add email** opens the buyer',
    ],
    [
      'what buyer details does Paystack hold',
      'finance/buyer-virtual-accounts.md',
      'never a BVN, ID number or address',
    ],
  ])('answers “%s” from %s, with the key sentence in its excerpt', (query, path, sentence) => {
    const [best] = searchHelp(reader(paystack), articles, query)
    expect(best).toMatchObject({ path, link: null })
    expect(best?.excerpt).toContain(sentence)
  })

  it.each([
    [
      'check for a missed transfer, buyer paid but no receipt',
      'finance/paystack-payments.md',
      '**Check for a missed transfer**, pick the day they paid',
    ],
    [
      'should I record a Paystack transfer by hand',
      'finance/paystack-payments.md',
      'recording it too would count the money twice',
    ],
    [
      "payments couldn't be checked with Paystack try again",
      'finance/paystack-payments.md',
      'Click **Try again** to check them now',
    ],
    ['unmatched money in not in naira', 'finance/unmatched-money-in.md', 'Refund it in Paystack'],
  ])('answers “%s” from %s, from Receipts', (query, path, sentence) => {
    const [best] = searchHelp(reader(paystack), articles, query)
    expect(best).toMatchObject({ path, link: 'receipts' })
    expect(best?.excerpt).toContain(sentence)
  })

  // The excerpt is the article's opening, so it says what the article is for.
  it.each([
    [
      'match unmatched money to a buyer and issue the receipt',
      'finance/unmatched-money-in.md',
      'keeps its reason until someone in Finance matches it to a sale',
    ],
    [
      'paystack settlement short of its payments mark explained',
      'finance/paystack-payments.md',
      'become receipts by themselves, usually within a minute',
    ],
  ])('finds slice 13’s “%s” in %s, from Receipts', (query, path, sentence) => {
    const [best] = searchHelp(reader(paystack), articles, query)
    expect(best).toMatchObject({ path, link: 'receipts' })
    expect(best?.excerpt).toContain(sentence)
  })

  it('never uses the Paystack articles without Paystack', () => {
    const found = searchHelp(reader(), articles, 'connect Paystack virtual account')
    expect(found.map((a) => a.path)).not.toContain('finance/connect-paystack.md')
    expect(found.map((a) => a.path)).not.toContain('finance/buyer-virtual-accounts.md')
    const money = searchHelp(reader(), articles, 'Paystack payment unmatched money in')
    expect(money.map((a) => a.path)).not.toContain('finance/paystack-payments.md')
    expect(money.map((a) => a.path)).not.toContain('finance/unmatched-money-in.md')
  })

  it('never uses the Taxes articles without Taxes', () => {
    const found = searchHelp(reader(bills), articles, 'record a WHT remittance')
    expect(found.map((a) => a.path)).not.toContain('finance/remit-wht.md')
    expect(found.map((a) => a.path)).not.toContain('finance/wht-credit-notes.md')
  })

  it('never uses the bill payment articles without bills', () => {
    const found = searchHelp(reader(), articles, 'pay a bill and keep back WHT')
    expect(found.map((a) => a.path)).not.toContain('finance/pay-a-bill.md')
  })

  it('never uses an article whose page the person can’t open', () => {
    const found = searchHelp(reader(ALL_FEATURES, false), articles, 'record a receipt')
    expect(found.map((a) => a.path)).not.toContain('finance/record-a-receipt.md')
  })

  it('logs a miss with the query cleaned, and returns nothing', () => {
    const warn = vi.spyOn(logger, 'warn')
    const found = searchHelp(
      reader(),
      articles,
      'run payroll for ada@example.com on 08031234567 for 2026',
    )
    expect(found).toEqual([])
    const [message, fields] = warn.mock.calls.at(-1) ?? []
    expect(message).toBe('ask_help_miss')
    const query = (fields as { query: string }).query
    expect(query).not.toMatch(/ada|example|\d/)
    expect(query).toContain('for')
  })

  it('never logs a buyer’s name from a missed question', () => {
    const warn = vi.spyOn(logger, 'warn')
    searchHelp(reader(), articles, 'refund Chinedu Okafor deposit')
    const logged = JSON.stringify(warn.mock.calls)
    expect(logged).toContain('ask_help_miss')
    expect(logged).not.toMatch(/chinedu|okafor/i)
  })

  it('keeps only help words, at most 60 characters', () => {
    const vocabulary = helpVocabulary(articles)
    expect(vocabulary.has('refund')).toBe(true)
    expect(vocabulary.has('adaeze')).toBe(false)
    expect(cleanQuery('refund deposit '.repeat(10), vocabulary).length).toBeLessThanOrEqual(60)
    expect(cleanQuery('call +234 803 123 4567 now', vocabulary)).not.toMatch(/\d/)
  })
})
