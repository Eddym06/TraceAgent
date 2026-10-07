import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseBing, parseDuckDuckGoHtml, parseDuckDuckGoLite, resolveResultUrl, searchUrl, textOf } from '../src/parse.ts'

const fixture = (name: string): string => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8')

describe('resolveResultUrl', () => {
  it('unwraps DuckDuckGo redirect links', () => {
    expect(resolveResultUrl('//duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com%2Ftraceagent&amp;rut=abc')).toBe('https://github.com/traceagent')
    expect(resolveResultUrl('https://duckduckgo.com/l/?uddg=https%3A%2F%2Fa.example%2Fp%3Fq%3D1%26r%3D2')).toBe('https://a.example/p?q=1&r=2')
  })
  it('passes direct links and rejects anything that is not absolute http(s)', () => {
    expect(resolveResultUrl('https://nodejs.org/en')).toBe('https://nodejs.org/en')
    expect(resolveResultUrl('/relative/path')).toBeUndefined()
    expect(resolveResultUrl('javascript:alert(1)')).toBeUndefined()
    expect(resolveResultUrl('//duckduckgo.com/l/?uddg=javascript%3Aalert(1)')).toBeUndefined()
    expect(resolveResultUrl('//duckduckgo.com/l/?rut=only')).toBeUndefined()
  })
  it('unwraps Bing click-tracking links', () => {
    const target = Buffer.from('https://example.org/page').toString('base64url')
    expect(resolveResultUrl(`https://www.bing.com/ck/a?!&&p=x&u=a1${target}&ntb=1`)).toBe('https://example.org/page')
  })
})

describe('textOf', () => {
  it('keeps inline emphasis inside words and decodes entities', () => {
    expect(textOf('<b>Node</b>.js &amp; <i>V8</i>&nbsp;&#x2014;&#169; <p>next</p>')).toBe('Node.js & V8 —© next')
  })
})

describe('DuckDuckGo HTML fixture (real page captured through Obscura)', () => {
  const parsed = parseDuckDuckGoHtml(fixture('ddg-results.html'))
  it('extracts title, resolved URL, and snippet for each result', () => {
    expect(parsed.blocked).toBe(false)
    expect(parsed.sources.length).toBeGreaterThanOrEqual(5)
    expect(parsed.sources[0]).toEqual({
      url: 'https://github.com/traceagent',
      title: 'traceagent · GitHub',
      snippet: 'traceagent has one repository available. Follow their code on GitHub.',
    })
    for (const source of parsed.sources) {
      expect(source.url).toMatch(/^https?:\/\//)
      expect(source.url).not.toContain('duckduckgo.com/l/')
    }
  })
  it('contains no duplicate URLs', () => {
    const urls = parsed.sources.map(source => source.url)
    expect(new Set(urls).size).toBe(urls.length)
  })
})

describe('DuckDuckGo Lite fixture', () => {
  it('extracts results from the table layout', () => {
    const parsed = parseDuckDuckGoLite(fixture('ddg-lite-results.html'))
    expect(parsed.sources.length).toBeGreaterThanOrEqual(5)
    expect(parsed.sources[0]).toMatchObject({ url: 'https://nodejs.org/en/blog/release/v24.0.0', title: 'Node.js — Node.js 24.0.0 (Current)' })
    expect(parsed.sources[0]?.snippet).toContain('We\'re excited to announce the release of Node.js 24!')
  })
})

describe('blocked and empty pages', () => {
  it('flags a DuckDuckGo bot challenge instead of returning zero silently', () => {
    const challenge = '<html><body><div class="anomaly-modal__modal"><div>Unfortunately, bots use DuckDuckGo too.</div></div></body></html>'
    expect(parseDuckDuckGoHtml(challenge)).toEqual({ sources: [], blocked: true })
    expect(parseDuckDuckGoLite(challenge)).toEqual({ sources: [], blocked: true })
  })
  it('reports a plain empty page as not blocked', () => {
    expect(parseDuckDuckGoHtml('<html><body>No results.</body></html>')).toEqual({ sources: [], blocked: false })
  })
  it('parses Bing result blocks and treats its fake "no results" page as empty', () => {
    const html = '<ol><li class="b_algo" data-id><h2><a href="https://example.org/a">Example <strong>A</strong></a></h2><div class="b_caption"><p class="b_lineclamp2">First &amp; best</p></div></li></ol>'
    expect(parseBing(html).sources).toEqual([{ url: 'https://example.org/a', title: 'Example A', snippet: 'First & best' }])
    expect(parseBing('<li class="b_no"><h1>There are no results for x</h1></li>')).toEqual({ sources: [], blocked: false })
  })
})

describe('searchUrl', () => {
  it('encodes the query for each engine', () => {
    expect(searchUrl('duckduckgo', 'node 24 & más')).toBe('https://html.duckduckgo.com/html/?q=node+24+%26+m%C3%A1s')
    expect(searchUrl('duckduckgo-lite', 'a b')).toBe('https://lite.duckduckgo.com/lite/?q=a+b')
    expect(searchUrl('bing', 'a')).toBe('https://www.bing.com/search?q=a&setlang=en')
  })
})
