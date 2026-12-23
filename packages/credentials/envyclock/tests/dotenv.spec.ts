import { describe, expect, it } from 'vitest'
import { encodeEnvValue, maskAssignments, parseEnv, secretsOf } from '../src/dotenv.ts'

const values = (text: string): Record<string, string> => Object.fromEntries(parseEnv(text).map(pair => [pair.name, pair.value]))
const hidden = (name: string, value: string): string[] => secretsOf(name, value).map(secret => `${secret.label}=${secret.value} ${secret.visibility}`)

describe('parseEnv', () => {
  it('reads what common readers read', () => {
    expect(values([
      '\uFEFFFIRST=one', 'export SECOND = two # note', 'THIRD="a \\"b\\"\\nc\\\\" # note', 'FOURTH=\'a # b\\n\'', 'FIFTH=`x y`', 'EMPTY=', 'HASH=#note',
      'A.B-C=d', 'not an assignment', '',
    ].join('\r\n'))).toEqual({
      'FIRST': 'one', 'SECOND': 'two', 'THIRD': 'a "b"\nc\\', 'FOURTH': 'a # b\\n', 'FIFTH': 'x y', 'EMPTY': '', 'HASH': '', 'A.B-C': 'd',
    })
  })

  it('keeps offsets, lines, and comments', () => {
    const text = 'A=1\n# B="two\n#C=3\nPEM="-----\nabc\n-----"\nD=4'
    const pairs = parseEnv(text)
    expect(pairs.map(({ name, line, commented, unclosed }) => [name, line, commented, unclosed])).toEqual([
      ['A', 1, false, false], ['B', 2, true, true], ['C', 3, true, false], ['PEM', 4, false, false], ['D', 7, false, false],
    ])
    expect(pairs.map(pair => text.slice(pair.start, pair.end))).toEqual(['1', '"two', '3', '-----\nabc\n-----', '4'])
  })

  it('does not run into the next assignment when a quote is missing', () => {
    expect(parseEnv('A="one\nB="two"\nC="three').map(({ name, value, unclosed }) => [name, value, unclosed])).toEqual([
      ['A', '"one', true], ['B', 'two', false], ['C', '"three', true],
    ])
  })
})

describe('secretsOf', () => {
  it.each([
    ['PORT', '3000'], ['DEBUG', 'true'], ['MAX_TOKENS', '4096'], ['JWT_EXPIRES_IN', '7d'], ['APP_NAME', 'Mi tienda'], ['DB_HOST', 'db.internal'],
    ['API_URL', 'https://api.example.com/v1'], ['KEY_FILE', './certs/server.pem'], ['ADMIN_EMAIL', 'admin@example.com'], ['API_KEY', ''],
  ])('shows the setting %s=%s', (name, value) => {
    expect(secretsOf(name, value)).toEqual([])
  })

  it.each([
    ['OPENAI_API_KEY', 'sk-proj-FAKE1234567890', ['OPENAI_API_KEY=sk-proj-FAKE1234567890 secret']],
    ['ANYTHING', 'ghp_FAKE12345678901234', ['ANYTHING=ghp_FAKE12345678901234 secret']],
    ['ANYTHING', 'Zx8Kq2Lm9Pw4Rt6Yv1Bn', ['ANYTHING=Zx8Kq2Lm9Pw4Rt6Yv1Bn secret']],
    ['ODD', '¿qué es esto? ¡%€!', ['ODD=¿qué es esto? ¡%€! secret']],
    ['CLAVE_SMTP', 'a1b2', ['CLAVE_SMTP=a1b2 beside-name']],
    ['DB_PASSWORD', 'postgres', ['DB_PASSWORD=postgres beside-name']],
    ['PIN', '4821', ['PIN=4821 beside-name']],
    ['TOKEN', ' "Bearer fake-token-1" ', ['TOKEN=fake-token-1 secret']],
    ['DATABASE_URL', 'postgres://user:p@ss:w0rd@db:5432/app', ['DATABASE_URL.password=p@ss:w0rd secret']],
    ['DATABASE_URL', 'postgres://user:FAKE/pa?s#w@db:5432/app', ['DATABASE_URL.password=FAKE/pa?s#w secret']],
    ['DATABASE_URL', 'postgres://user:FAKE@pa/ss@db/app', ['DATABASE_URL.password=FAKE@pa/ss secret']],
    ['DATABASE_URL', 'postgres://user:FAKEpass1@db/app?owner=me@x.com', ['DATABASE_URL.password=FAKEpass1 secret']],
    ['DATABASE_URL', 'postgres://user:FAKE pass 1@db/app', ['DATABASE_URL.password=FAKE pass 1 secret']],
    ['DB_HOST', 'app:FAKEpass1@db:5432', ['DB_HOST.password=FAKEpass1 secret']],
    ['IMAGE', 'node:22', []],
    ['SITE', 'https://example.com:8080/@me', []],
    ['SITE', 'https://example.com/@me', []],
    ['REPO', 'https://user:@host/x', []],
    ['REDIS', 'redis://user@host/0', []],
    ['SENTRY_DSN', 'https://abc123def4567890aa@o1.ingest.example/99', ['SENTRY_DSN.token=abc123def4567890aa secret']],
    ['HOOK', 'https://hooks.slack.com/services/T0/B0/FAKEx1', ['HOOK.token=services/T0/B0/FAKEx1 secret']],
    ['URL', 'https://api.example.com/v1?region=eu&api_key=FAKEfake123#x', ['URL.api_key=FAKEfake123 secret']],
    ['LINK', 'https://example.com/in/a1b2c3d4e5f6a7b8c9d0', ['LINK.token=in/a1b2c3d4e5f6a7b8c9d0 secret']],
  ])('hides the secret part of %s=%s', (name, value, expected) => {
    expect(hidden(name, value)).toEqual(expected)
    for (const secret of secretsOf(name, value)) expect(value.slice(secret.offset, secret.offset + secret.value.length)).toBe(secret.value)
  })
})

describe('encodeEnvValue', () => {
  it.each(['plain-1.2/x', 'with space', 'a # b', 'it\'s "quoted" $HOME \\ back', 'two\r\nlines', ''])('gives %j back to a reader', (value) => {
    expect(parseEnv(`X=${encodeEnvValue(value)}\nY=1`)[0]?.value).toBe(value)
  })
})

describe('maskAssignments', () => {
  it('hides the secrets of a quoted file and leaves its settings', () => {
    expect(maskAssignments('.env:3:API_KEY="FAKEfake1234"\n4\tPORT=3000 DB=mysql://u:FAKEpw12@h/x $TOKEN=no T=[EnvyClock:T]\n5: MY_KEY="Bearer [EnvyClock:MY_KEY]"')).toBe(
      '.env:3:API_KEY="[EnvyClock:API_KEY]"\n4\tPORT=3000 DB=mysql://u:[EnvyClock:DB.password]@h/x $TOKEN=no T=[EnvyClock:T]\n5: MY_KEY="Bearer [EnvyClock:MY_KEY]"',
    )
  })
})
