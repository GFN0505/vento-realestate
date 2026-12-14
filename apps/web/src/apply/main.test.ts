import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The script over a cut-down copy of the API's page (application-html.ts): the same classes,
// ids and data attributes, two steps. The full page is checked in the browser pass.

const err = (key: string) => `<p class="err" id="${key}-err" hidden><svg></svg><span></span></p>`
const PAGE = `<main><form method="post" data-steps="2" data-company="Victoria Gardens Dev. Ltd">
<div class="prog" role="progressbar"><p>Step 1 of 2</p><div class="bar"><i></i></div></div>
<p id="live"></p>
<fieldset class="step cur" id="step-1" data-step="about"><legend class="st" tabindex="-1"><span class="only">1 · </span><span class="tt">About you</span></legend>
<div class="f" id="f-kind"><fieldset class="grp" id="kind"><legend>I’m applying as</legend>
<label class="opt"><input type="radio" name="kind" value="individual" checked>An individual</label>
<label class="opt"><input type="radio" name="kind" value="company">A company</label></fieldset>${err('kind')}</div>
<div class="f" id="f-name"><label for="name" data-label="Full name" data-label-company="Company name">Full name</label><input type="text" id="name" name="name">${err('name')}</div>
<div class="f cond" id="f-rcNumber" data-when="company"><label for="rcNumber">RC number</label><input type="text" id="rcNumber" name="rcNumber">${err('rcNumber')}</div>
<div class="f" id="f-phone"><label for="phone">Phone</label><div class="ph"><select name="phoneCode"><option value="234" selected>NG +234</option><option value="44">GB +44</option></select><input type="tel" id="phone" name="phone"></div>${err('phone')}</div>
<div class="f" id="f-email"><label for="email">Email (optional)</label><input type="email" id="email" name="email">${err('email')}</div>
<div class="f" id="f-country"><label for="country">Country</label><select id="country" name="country"><option value="NG" selected>Nigeria</option></select>${err('country')}</div>
<div class="f" id="f-address"><label for="address">Home address</label><textarea id="address" name="address"></textarea>${err('address')}</div>
</fieldset>
<fieldset class="step" id="step-2" data-step="declaration"><legend class="st" tabindex="-1"><span class="only">2 · </span><span class="tt">Declaration</span></legend>
<div class="f" id="f-declarationName"><input type="text" id="declarationName" name="declarationName">${err('declarationName')}</div>
</fieldset>
<div class="nav"><button type="button" class="btn back" hidden>Back</button><button type="button" class="btn pri next">Next</button></div>
</form></main>`

async function load(
  prefill: unknown = { name: 'Tolu Adebayo', phoneCode: '44', phone: '7911123456' },
) {
  document.body.innerHTML = PAGE
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(prefill), { status: 200 }))
  vi.resetModules()
  await import('./main')
  await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled())
  await new Promise((r) => setTimeout(r, 0))
}

const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T
const next = () => $<HTMLButtonElement>('.nav .next').click()

beforeEach(() => {
  history.replaceState(null, '', '/apply/AAAAAAAAAAAAAAAAAAAAAA')
})
afterEach(() => {
  document.documentElement.classList.remove('js')
})

describe('apply.js', () => {
  it('marks the page before anything else and fills only empty fields from /prefill', async () => {
    await load()
    expect(document.documentElement.classList.contains('js')).toBe(true)
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/apply/AAAAAAAAAAAAAAAAAAAAAA/prefill',
      expect.objectContaining({ credentials: 'omit' }),
    )
    expect($<HTMLInputElement>('#name').value).toBe('Tolu Adebayo')
    expect($<HTMLInputElement>('#phone').value).toBe('7911123456')
    expect($<HTMLSelectElement>('[name=phoneCode]').value).toBe('44')
  })

  it('shows the company block and its labels only for a company', async () => {
    await load({})
    expect($('#f-rcNumber').classList.contains('on')).toBe(false)
    const company = $<HTMLInputElement>('input[value=company]')
    company.checked = true
    company.dispatchEvent(new Event('change', { bubbles: true }))
    expect($('#f-rcNumber').classList.contains('on')).toBe(true)
    expect($('label[for=name]').textContent).toBe('Company name')
  })

  it('keeps the person on a step until its answers are right, in the design’s words', async () => {
    await load({})
    next()
    expect($('#step-1').classList.contains('cur')).toBe(true)
    expect($('#name-err').hidden).toBe(false)
    expect($('#name-err span').textContent).toBe('Enter your full name')
    expect($('#name').getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe($('#name'))
    expect($('#email-err').hidden).toBe(true)
    $<HTMLInputElement>('#name').value = 'Adaeze Okonkwo'
    $<HTMLInputElement>('#phone').value = '803 123 4567'
    $<HTMLTextAreaElement>('#address').value = '14 Admiralty Way, Lekki'
    next()
    expect($('#step-2').classList.contains('cur')).toBe(true)
    expect($('#step-1').classList.contains('cur')).toBe(false)
    expect($('.prog p').textContent).toBe('Step 2 of 2')
    expect($('.prog').getAttribute('aria-valuetext')).toBe('Step 2 of 2: Declaration')
    expect($('.nav .next').textContent).toBe('Submit application')
    expect($<HTMLButtonElement>('.nav .back').hidden).toBe(false)
    expect(location.hash).toBe('#step-2')
  })

  it('says a phone that can’t be one is wrong when the field is left', async () => {
    await load({})
    const phone = $<HTMLInputElement>('#phone')
    phone.value = '12'
    phone.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    expect($('#phone-err span').textContent).toBe(
      'Check the phone number. Type it like 803 123 4567.',
    )
  })

  it('suggests a common email domain, and uses it on request', async () => {
    await load({})
    const email = $<HTMLInputElement>('#email')
    email.value = 'adaeze@gmial.com'
    email.dispatchEvent(new FocusEvent('blur'))
    expect($('#email-typo').textContent).toContain('Did you mean adaeze@gmail.com?')
    $<HTMLButtonElement>('#email-typo button').click()
    expect(email.value).toBe('adaeze@gmail.com')
  })
})

describe('apply.js while fixing an answer', () => {
  it('clears a field’s error as it is fixed, before the field is left', async () => {
    await load({})
    next()
    const name = $<HTMLInputElement>('#name')
    expect($('#name-err').hidden).toBe(false)
    name.value = 'Adaeze Okonkwo'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    expect($('#name-err').hidden).toBe(true)
    expect(name.hasAttribute('aria-invalid')).toBe(false)
  })
})
