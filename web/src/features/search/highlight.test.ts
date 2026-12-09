import { describe, expect, it } from 'vitest'
import { fold, matchRanges, searchTerms, snippet, splitHighlight } from './highlight'

const join = (s: { text: string }[]) => s.map((x) => x.text).join('')
const marked = (text: string, q: string) => splitHighlight(text, searchTerms(q)).filter((s) => s.match).map((s) => s.text)

describe('searchTerms', () => {
  it('splits like the server: words, edge punctuation dropped, folded', () => {
    expect(searchTerms('Faucet  "washer"')).toEqual(['faucet', 'washer'])
    expect(searchTerms('(Kyōto)* -ryokan')).toEqual(['kyoto', 'ryokan'])
    expect(searchTerms('   ')).toEqual([])
  })

  it('splits inside a word on punctuation and deduplicates', () => {
    expect(searchTerms('WH-1000XM5 wh')).toEqual(['wh', '1000xm5'])
  })
})

describe('fold', () => {
  it('keeps the length so indexes line up', () => {
    for (const s of ['Crème brûlée', 'ŁÓDŹ', 'İstanbul', 'a😀b']) expect(fold(s)).toHaveLength(s.length)
    expect(fold('Crème brûlée')).toBe('creme brulee')
  })
})

describe('splitHighlight', () => {
  it('marks the start of every word that begins with a term', () => {
    expect(marked('Fix leaky kitchen faucet', 'fau kit')).toEqual(['kit', 'fau'])
    expect(join(splitHighlight('Fix leaky kitchen faucet', ['fau']))).toBe('Fix leaky kitchen faucet')
  })

  it('does not mark the middle of a word', () => {
    expect(marked('Fix leaky kitchen faucet', 'itch')).toEqual([])
  })

  it('ignores case and accents in both directions', () => {
    expect(marked('Book ryokan in Kyōto', 'KYOTO')).toEqual(['Kyōto'])
    expect(marked('Crème brûlée', 'creme brul')).toEqual(['Crème', 'brûl'])
    expect(marked('Cafe', 'café')).toEqual(['Cafe'])
  })

  it('merges overlapping matches and splits segments in order', () => {
    expect(splitHighlight('washer wash', ['wash', 'washer'])).toEqual([
      { text: 'washer', match: true },
      { text: ' ', match: false },
      { text: 'wash', match: true },
    ])
  })

  it('returns the whole text unmarked without terms, and nothing for empty text', () => {
    expect(splitHighlight('hello', [])).toEqual([{ text: 'hello', match: false }])
    expect(splitHighlight('', ['a'])).toEqual([])
  })

  it('marks a term after punctuation', () => {
    expect(marked('Sony WH-1000XM5 flash sale', 'wh 1000')).toEqual(['WH', '1000'])
    // XM5 sits inside a token (1000XM5), so it is not a word start.
    expect(marked('Sony WH-1000XM5 flash sale', 'xm5')).toEqual([])
  })
})

describe('matchRanges', () => {
  it('returns sorted, merged ranges', () => {
    expect(matchRanges('ab abc ab', ['ab'])).toEqual([[0, 2], [3, 5], [7, 9]])
  })
})

describe('snippet', () => {
  const long = 'Lorem ipsum dolor sit amet. '.repeat(12) + 'The washer kit is under the sink. ' + 'More text follows here. '.repeat(10)

  it('keeps short text as is', () => {
    expect(snippet('short', ['x'])).toBe('short')
  })

  it('starts at the beginning when the match is early or missing', () => {
    expect(snippet(long, ['lorem'], 80).startsWith('Lorem')).toBe(true)
    expect(snippet(long, ['nomatch'], 80)).toHaveLength(80)
  })

  it('starts shortly before a match that would be off the visible line', () => {
    const s = snippet(long, ['washer'], 80)
    expect(s.startsWith('…')).toBe(true)
    expect(s.indexOf('washer')).toBeLessThan(40)
    expect(s.length).toBeLessThanOrEqual(82)
  })
})
