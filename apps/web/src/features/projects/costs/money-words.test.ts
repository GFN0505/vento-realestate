import { describe, expect, it } from 'vitest'
import {
  changeWords,
  compactNaira,
  differs,
  isPositive,
  naira,
  signedNaira,
  signedPercent,
  wholeNaira,
} from './money-words'

describe('money words', () => {
  it('shows whole naira, and kobo only when there are some', () => {
    expect(naira('3050000000.00')).toBe('₦3,050,000,000')
    expect(naira('9812.50')).toBe('₦9,812.50')
    expect(naira('0.00')).toBe('₦0')
    expect(naira('-28000000.00')).toBe('−₦28,000,000')
  })

  it('signs a difference, and says zero plainly', () => {
    expect(signedNaira('38400000.00')).toBe('+₦38,400,000')
    expect(signedNaira('-1200.00')).toBe('−₦1,200')
    expect(signedNaira('0.00')).toBe('₦0')
    expect(signedNaira('-0.00')).toBe('₦0')
  })

  it('compacts billions and millions to the precision that tells them apart', () => {
    expect(compactNaira('3100000000.00')).toBe('₦3.1bn')
    expect(compactNaira('3050000000.00')).toBe('₦3.05bn')
    expect(compactNaira('38400000.00')).toBe('₦38.4m')
    expect(compactNaira('930000000.00')).toBe('₦930m')
    expect(compactNaira('1080000.00')).toBe('₦1.08m')
    expect(compactNaira('1600000000.00')).toBe('₦1.6bn')
    expect(compactNaira('1234567890123.00')).toBe('₦1,235bn')
    expect(compactNaira('360000.00')).toBe('₦360,000')
  })

  it('rounds half up on the kobo, never through floats', () => {
    expect(compactNaira('9995000.00')).toBe('₦10m')
    expect(compactNaira('3104999999.99')).toBe('₦3.1bn')
    expect(compactNaira('3105000000.00')).toBe('₦3.11bn')
  })

  it('rolls a figure that rounds to 1,000 of one scale up to the next', () => {
    expect(compactNaira('999950000.00')).toBe('₦1bn')
    expect(compactNaira('999499999.99')).toBe('₦999m')
    expect(compactNaira('-999950000.00')).toBe('−₦1bn')
  })

  it('rounds an average rate to whole naira, half up', () => {
    expect(wholeNaira('8598.75')).toBe('₦8,599')
    expect(wholeNaira('8598.49')).toBe('₦8,598')
    expect(wholeNaira('8600.00')).toBe('₦8,600')
  })

  it('compares amounts on the kobo', () => {
    expect(differs('3100000000.00', '3100000000')).toBe(false)
    expect(differs('3100000000.00', '3050000000.00')).toBe(true)
    expect(isPositive('0.00')).toBe(false)
    expect(isPositive('0.01')).toBe(true)
    expect(isPositive('-5.00')).toBe(false)
  })

  it('words a price change with an arrow as well as a colour', () => {
    expect(changeWords('13.9')).toEqual({ text: '↑ 13.9%', tone: 'rose', direction: 'up' })
    expect(changeWords('-2.1')).toEqual({ text: '↓ 2.1%', tone: 'emerald', direction: 'down' })
    expect(changeWords('0.0')).toEqual({ text: 'No change', tone: null, direction: 'none' })
    expect(signedPercent('13.9')).toBe('+13.9%')
    expect(signedPercent('-5.3')).toBe('−5.3%')
    expect(signedPercent('0.0')).toBe('0.0%')
  })
})
