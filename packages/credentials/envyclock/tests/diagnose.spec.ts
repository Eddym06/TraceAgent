import { describe, expect, it } from 'vitest'
import { diagnose, repaired } from '../src/diagnose.ts'
import { parseEnv } from '../src/dotenv.ts'

const check = (text: string, template = ''): string[] =>
  diagnose(parseEnv(text), text, parseEnv(template)).map(({ variable, line, problem, remedy }) => `${variable}:${String(line)} ${problem} (${remedy})`)

const GROQ = `gsk_${'FAKE'.repeat(13)}`

describe('diagnose', () => {
  it('finds nothing wrong with sound values', () => {
    expect(check([
      `GROQ_API_KEY=${GROQ}`, 'OPENAI_API_KEY=sk-proj-FAKE1234567890', 'ANTHROPIC_API_KEY="sk-ant-FAKE1234567890"', 'PORT=3000', 'EMPTY=', '#OLD= x',
      'DATABASE_URL=postgres://u:p%40ss@db/x', 'SITE=https://example.com/@me', 'GITHUB_TOKEN=github_pat_FAKE1234', 'APP_NAME="Mi tienda"', 'SHOP=Магазин', 'APP=my-app', 'PROXY=http://localhost:8080/@x',
      `GH_TOKEN=ghp_${'FAKE'.repeat(9)}`, '',
    ].join('\n'))).toEqual([])
  })

  it.each([
    ['A_KEY="abc', 'its opening quote is never closed (edit)'],
    ['A_KEY=" FAKE-1234 "', 'there are spaces at the start or the end of the value (edit)'],
    ['A_KEY="\'FAKE-1234\'"', 'the quotes are part of the value (edit)'],
    ['A_KEY=\u201CFAKE-1234\u201D', 'it has curly quotes, which programs take as part of the value (edit)'],
    ['A_KEY=A_KEY=FAKE-1234', 'the name is written again inside the value (edit)'],
    ['A_KEY="Bearer FAKE-1234"', 'it starts with "Bearer", which programs usually add themselves (edit)'],
    ['A_KEY=FAKE\u200B-1234', 'it holds invisible characters (repair)'],
    ['A_KEY=your-api-key', 'it is still a placeholder (user)'],
    ['A_KEY=FAKE\u0410-1234', 'it holds letters or dashes that only look like the usual ones, so it was probably not copied from the service itself (user)'],
    ['GROQ_API_KEY="gsk_FAKE FAKE"', 'there is a space or a line break inside the key (repair)'],
    ['OPENAI_API_KEY=ghp_FAKE12345678901234567890123456789012', 'it is a GitHub key, and the name asks for one of OpenAI (user)'],
    ['OPENAI_API_KEY=k-proj-FAKE1234567890', 'OpenAI keys start with sk-, and this one does not, so it is another kind of value or its start is missing (user)'],
    [`GROQ_API_KEY=${GROQ.slice(1)}`, 'Groq keys start with gsk_, and this one does not, so it is another kind of value or its start is missing (user)'],
    [`GROQ_API_KEY=${GROQ.slice(0, -1)}`, 'it is 1 character short, so part of it is missing (user)'],
    [`GROQ_API_KEY=${GROQ}xy`, 'it is 2 characters too long, so something was added (user)'],
    [`GITHUB_TOKEN=ghp_${'FAKE'.repeat(9)}x`, 'it is 1 character too long, so something was added (user)'],
    ['DATABASE_URL=postgres://u:p@ss@db/x', 'the password in the address holds characters that must be percent-encoded (repair)'],
  ])('explains what is wrong with %s', (text, expected) => {
    const found = check(text)
    expect(found.map(line => line.slice(line.indexOf(' ') + 1))).toContain(expected)
    expect(found.join('\n')).not.toMatch(/FAKE/)
  })

  it('reports swapped keys once, for the pair', () => {
    expect(check('OPENAI_API_KEY=sk-ant-FAKE1234567890\nPORT=1\nANTHROPIC_API_KEY=sk-proj-FAKE1234567890\nSTRIPE_SECRET_KEY=sk_live_FAKE1234567890')).toEqual([
      'OPENAI_API_KEY:1 its value and the one of ANTHROPIC_API_KEY are swapped (edit)',
    ])
  })

  it('reports repeated variables, and those a template asks for', () => {
    expect(check('A=1\nA=2\nC=\n', '#D=\nA=\nB=\nC=\n')).toEqual([
      'A:1 it is set again on line 2, and most programs use only one of the two (edit)',
      'B:0 the template asks for it and it is missing (user)',
      'C:3 it is empty (user)',
    ])
  })
})

describe('repaired', () => {
  it.each([
    ['FAKE\u200B-12\uFEFF34', false, 'FAKE-1234'],
    [`${GROQ.slice(0, 9)}\n ${GROQ.slice(9)}`, false, GROQ],
    ['a phrase with spaces', false, 'a phrase with spaces'],
    ['p@ss/w%rd%20', true, 'p%40ss%2Fw%25rd%20'],
  ])('repairs %j', (value, password, expected) => {
    expect(repaired(value, password)).toBe(expected)
  })
})
