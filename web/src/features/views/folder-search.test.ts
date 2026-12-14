import { describe, expect, it } from 'vitest'
import { validateFolderSearch } from './FolderPage'

describe('validateFolderSearch', () => {
  it('opens on All items: only ?tab=views is kept', () => {
    expect(validateFolderSearch({})).toEqual({})
    expect(validateFolderSearch({ tab: 'all' })).toEqual({})
    expect(validateFolderSearch({ tab: 'contents' })).toEqual({})
    expect(validateFolderSearch({ tab: 'views' })).toEqual({ tab: 'views' })
  })
})
