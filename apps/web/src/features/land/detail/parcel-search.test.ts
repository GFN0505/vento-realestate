import { TITLE_STAGE_TYPES } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { STAGE_PARAM_VALUES, validateParcelSearch } from './parcel-search'

describe('a parcel’s address', () => {
  it('keeps the tab, the sheet and the stage the sheet opens on', () => {
    expect(validateParcelSearch({ tab: 'activity', sheet: 'stage', stage: 'c_of_o' })).toEqual({
      tab: 'activity',
      sheet: 'stage',
      stage: 'c_of_o',
      doc: undefined,
      enc: undefined,
      preview: undefined,
      page: undefined,
    })
  })

  it('keeps the document a new version goes to, the open preview and the activity page', () => {
    const doc = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
    expect(validateParcelSearch({ sheet: 'upload', doc }).doc).toBe(doc)
    expect(validateParcelSearch({ sheet: 'edit', doc }).doc).toBeUndefined()
    expect(validateParcelSearch({ preview: doc, page: '3' })).toMatchObject({
      preview: doc,
      page: 3,
    })
    expect(validateParcelSearch({ preview: 'nope', page: '1' })).toMatchObject({
      preview: undefined,
      page: undefined,
    })
  })

  it('drops a stage without the stage sheet, and anything unknown', () => {
    expect(validateParcelSearch({ tab: 'map', sheet: 'edit', stage: 'c_of_o' })).toEqual({
      tab: undefined,
      sheet: 'edit',
      stage: undefined,
      doc: undefined,
      enc: undefined,
      preview: undefined,
      page: undefined,
    })
    expect(validateParcelSearch({ sheet: 'stage', stage: 'deed' }).stage).toBeUndefined()
  })

  it('keeps the Encumbrances tab and the encumbrance a sheet edits or clears', () => {
    const enc = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
    expect(validateParcelSearch({ tab: 'encumbrances', sheet: 'encumbrance' })).toMatchObject({
      tab: 'encumbrances',
      sheet: 'encumbrance',
      enc: undefined,
    })
    expect(validateParcelSearch({ sheet: 'clear', enc }).enc).toBe(enc)
    expect(validateParcelSearch({ sheet: 'encumbrance-edit', enc }).enc).toBe(enc)
    expect(validateParcelSearch({ sheet: 'encumbrance', enc }).enc).toBeUndefined()
    expect(validateParcelSearch({ sheet: 'clear', enc: 'caveat' }).enc).toBeUndefined()
  })

  it('opens a clearing request’s evidence over the Encumbrances tab', () => {
    const version = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
    expect(validateParcelSearch({ tab: 'encumbrances', preview: version })).toMatchObject({
      tab: 'encumbrances',
      preview: version,
    })
  })

  it('keeps the Boundary tab and its Edit boundary sheet, so Back closes the sheet', () => {
    expect(validateParcelSearch({ tab: 'boundary', sheet: 'boundary' })).toMatchObject({
      tab: 'boundary',
      sheet: 'boundary',
      stage: undefined,
      enc: undefined,
    })
    // A preview never sits over a sheet.
    const version = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
    expect(validateParcelSearch({ sheet: 'boundary', preview: version }).preview).toBeUndefined()
  })

  it('knows every stage in the catalog', () => {
    expect([...STAGE_PARAM_VALUES]).toEqual([...TITLE_STAGE_TYPES])
  })

  it('keeps an Ask link’s activity=1 beside the Activity tab, and nothing else for it', () => {
    expect(validateParcelSearch({ tab: 'activity', activity: 1 })).toMatchObject({
      tab: 'activity',
      activity: 1,
    })
    expect(validateParcelSearch({ activity: '1' }).activity).toBe(1)
    expect(validateParcelSearch({ activity: 'yes' }).activity).toBeUndefined()
  })
})
