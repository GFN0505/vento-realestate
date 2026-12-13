import { describe, expect, it } from 'vitest'
import { LOGO_RULE, LogoProblem, logoTarget, logoType, prepareLogoFile } from './prepare-logo'

const file = (name: string, type: string) => new File(['x'], name, { type })

describe('preparing a logo', () => {
  it('takes PNG and JPEG, by type or by name when the type is missing', () => {
    expect(logoType(file('logo.png', 'image/png'))).toBe('image/png')
    expect(logoType(file('logo.JPG', ''))).toBe('image/jpeg')
    expect(logoType(file('logo.jpeg', 'image/jpeg'))).toBe('image/jpeg')
  })

  it('refuses SVG, WebP and PDF with the rule', async () => {
    expect(logoType(file('logo.svg', 'image/svg+xml'))).toBeNull()
    expect(logoType(file('logo.webp', 'image/webp'))).toBeNull()
    await expect(prepareLogoFile(file('logo.svg', 'image/svg+xml'))).rejects.toThrow(LOGO_RULE)
  })

  it('refuses a logo under 400 px wide, saying how wide it is', () => {
    expect(() => logoTarget(320, 120)).toThrow(LogoProblem)
    expect(() => logoTarget(320, 120)).toThrow('This logo is 320 px wide.')
  })

  it('keeps a logo up to 1,200 px as it is and scales a wider one down to 1,200', () => {
    expect(logoTarget(400, 100)).toBeNull()
    expect(logoTarget(1200, 300)).toBeNull()
    expect(logoTarget(2400, 600)).toEqual({ width: 1200, height: 300 })
    expect(logoTarget(1600, 3200)).toEqual({ width: 1200, height: 2400 })
  })

  it('refuses a logo over 2 MB before decoding it, saying how big it is', async () => {
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'logo.png', { type: 'image/png' })
    await expect(prepareLogoFile(big)).rejects.toThrow(
      'This file is 2.1 MB. Upload files up to 2 MB.',
    )
  })
})
