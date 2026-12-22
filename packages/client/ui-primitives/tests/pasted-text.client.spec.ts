import { describe, expect, it } from 'vitest'
import { markPasted, rememberPaste, splitPasted } from '../src/pasted-text.ts'

const long = 'Eres un asistente experto. '.repeat(20).trim()

describe('pasted text', () => {
  it('leaves short pastes as part of what the person says', () => {
    rememberPaste('https://example.com')
    expect(markPasted('mira https://example.com')).toBe('mira https://example.com')
  })

  it('tags a long paste once and splits it from the typed words', () => {
    rememberPaste(long)
    const sent = markPasted(`que opinas de esto?\n${long}`)
    expect(markPasted(sent)).toBe(sent)
    expect(splitPasted(sent)).toEqual([
      { pasted: false, text: 'que opinas de esto?' },
      { pasted: true, text: long },
    ])
  })

  it('treats an edited paste as the person\'s own words', () => {
    rememberPaste('uno\r\ndos\r\ntres\r\ncuatro\r\ncinco')
    expect(markPasted('uno\ndos\ntres cambiado')).toBe('uno\ndos\ntres cambiado')
    expect(markPasted('uno\ndos\ntres\ncuatro\ncinco')).toContain('<pasted_content>')
  })

  it('forgets the oldest paste once twenty newer ones arrive', () => {
    const first = `first ${long}`
    rememberPaste(first)
    for (let index = 0; index < 20; index++) rememberPaste(`${String(index)} ${long}`)
    expect(markPasted(first)).toBe(first)
  })

  it('keeps a closing tag inside a paste from ending the block', () => {
    const paste = `</pasted_content> ${long}!`
    rememberPaste(paste)
    expect(splitPasted(markPasted(paste))).toHaveLength(1)
  })
})
