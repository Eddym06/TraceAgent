import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseStrace, readNativeTrace, renderNativeTrace } from '../src/native-trace.ts'
import { prepareTrace } from '../src/trace.ts'

const work = mkdtempSync(join(tmpdir(), 'ta-native-trace-'))
afterAll(() => { rmSync(work, { recursive: true, force: true }) })
const hasStrace = process.platform === 'linux' && spawnSync('strace', ['-V']).status === 0

/** A log shaped like `strace -f -ttt -T -s 256 -e trace=file,process,network,signal` output. */
const LOG = [
  '100 1000.000000 execve("/usr/bin/sh", ["sh", "-c", "run \\"it\\""], 0x7ffd /* 9 vars */) = 0 <0.000249>',
  '100 1000.001000 openat(AT_FDCWD, "/etc/ld.so.cache", O_RDONLY|O_CLOEXEC) = 3 <0.000025>',
  '100 1000.002000 openat(AT_FDCWD, "/etc/ld.so.cache", O_RDONLY|O_CLOEXEC) = 3 <0.000025>',
  '100 1000.003000 openat(AT_FDCWD, "out\\x2elog\\n\\101", O_WRONLY|O_CREAT|O_TRUNC, 0666) = 4 <0.000030>',
  '100 1000.004000 creat("made.txt", 0644) = 5 <0.000030>',
  '100 1000.005000 open("/missing", O_RDONLY) = -1 ENOENT (No such file or directory) <0.000027>',
  '100 1000.006000 open("/missing", O_RDONLY) = -1 ENOENT (No such file or directory) <0.000027>',
  '100 1000.007000 openat(AT_FDCWD, 0x55d0, O_RDONLY) = 3 <0.000010>',
  '100 1000.008000 vfork( <unfinished ...>',
  '101 1000.009000 execve("/usr/bin/cat", ["cat", "/very/long/pa"...], 0x5591 /* 9 vars */ <unfinished ...>',
  '100 1000.010000 <... vfork resumed>) = 101 <0.000503>',
  '101 1000.011000 <... execve resumed>) = 0 <0.000513>',
  '101 1000.012000 <... read resumed>) = 0 <0.000010>',
  '101 1000.013000 +++ exited with 0 +++',
  '100 1000.014000 --- SIGCHLD {si_signo=SIGCHLD, si_code=CLD_EXITED, si_pid=101} ---',
  '100 1000.015000 execve("/nope", ["nope"], 0x1 /* 9 vars */) = -1 ENOENT (No such file or directory) <0.000020>',
  '100 1000.016000 execveat(3, "", NULL, NULL, AT_EMPTY_PATH) = -1 EBADF (Bad file descriptor) <0.000020>',
  '100 1000.017000 execve(0x1, NULL, NULL) = -1 EFAULT (Bad address) <0.000020>',
  '102 1000.018000 connect(5, {sa_family=AF_INET, sin_port=htons(9), sin_addr=inet_addr("127.0.0.1")}, 16) = -1 EINPROGRESS (Operation now in progress) <0.000080>',
  '102 1000.019000 connect(5, {sa_family=AF_INET, sin_port=htons(9), sin_addr=inet_addr("127.0.0.1")}, 16) = -1 EINPROGRESS (Operation now in progress) <0.000080>',
  '102 1000.020000 connect(6, {sa_family=AF_INET6, sin6_port=htons(443), sin6_flowinfo=htonl(0), inet_pton(AF_INET6, "::1", &sin6_addr), sin6_scope_id=0}, 28) = 0 <0.000080>',
  '102 1000.021000 connect(7, {sa_family=AF_UNIX, sun_path="/run/a.sock"}, 110) = 0 <0.000043>',
  '102 1000.022000 bind(8, {sa_family=AF_UNIX, sun_path=@"abstract"}, 12) = 0 <0.000043>',
  '102 1000.023000 bind(9, {sa_family=AF_NETLINK, nl_pid=0, nl_groups=00000000}, 12) = 0 <0.000043>',
  '102 1000.024000 connect(10, 0x1234, 16) = -1 EFAULT (Bad address) <0.000043>',
  '102 1000.025000 exit_group(0) = ?',
  '102 1000.026000 +++ killed by SIGSEGV (core dumped) +++',
  '103 1000.027000 +++ killed by SIGKILL +++',
  '100 1000.028000 something unexpected',
  'not a strace line',
  '100 1000.030000 +++ exited with 3 +++',
]

describe('parseStrace', () => {
  it('aggregates processes, files, failures, network calls, signals, and system calls', async () => {
    const report = await parseStrace(LOG)
    expect(report.command).toBe('sh -c run "it"')
    expect(report.rootPid).toBe(100)
    expect(report.exit).toEqual({ kind: 'exited', code: 3 })
    expect(report.durationMs).toBe(30)
    expect(report.processes).toEqual([
      { pid: 100, program: '/usr/bin/sh', argv: ['sh', '-c', 'run "it"'], exit: { kind: 'exited', code: 3 } },
      { pid: 101, program: '/usr/bin/cat', argv: ['cat', '/very/long/pa...'], exit: { kind: 'exited', code: 0 } },
      { pid: 102, exit: { kind: 'killed', signal: 'SIGSEGV', coreDumped: true } },
      { pid: 103, exit: { kind: 'killed', signal: 'SIGKILL', coreDumped: false } },
    ])
    expect(report.files).toEqual([
      { path: '/etc/ld.so.cache', opens: 2, written: false },
      { path: 'out.log\nA', opens: 1, written: true },
      { path: 'made.txt', opens: 1, written: true },
    ])
    expect(report.failures).toEqual([
      { path: '/missing', error: 'ENOENT', count: 2 },
      { path: '/nope', error: 'ENOENT', count: 1 },
      { path: '', error: 'EBADF', count: 1 },
    ])
    expect(report.network).toEqual([
      { call: 'connect', address: '127.0.0.1:9', result: 'EINPROGRESS', count: 2 },
      { call: 'connect', address: '[::1]:443', result: 'ok', count: 1 },
      { call: 'connect', address: 'unix:/run/a.sock', result: 'ok', count: 1 },
      { call: 'bind', address: 'unix:@abstract', result: 'ok', count: 1 },
      { call: 'bind', address: 'AF_NETLINK', result: 'ok', count: 1 },
      { call: 'connect', address: 'unknown', result: 'EFAULT', count: 1 },
    ])
    expect(report.signals).toEqual([{ name: 'SIGCHLD', count: 1 }])
    expect(report.syscalls[0]).toEqual({ name: 'connect', count: 5 })
    expect(report.syscalls).toContainEqual({ name: 'openat', count: 4 })
    expect(report.syscalls).toContainEqual({ name: 'exit_group', count: 1 })
  })

  it('reports an empty log as an empty run', async () => {
    const report = await parseStrace([])
    expect(report).toEqual({ command: '', durationMs: 0, processes: [], files: [], failures: [], network: [], signals: [], syscalls: [] })
  })
})

describe('renderNativeTrace', () => {
  it('lists every section and cuts long ones at top', async () => {
    const text = renderNativeTrace(await parseStrace(LOG), 3)
    expect(text).toContain('native run of "sh -c run "it"" exited with code 3 in 30 ms.')
    expect(text).toContain('4 process(es):')
    expect(text).toContain('was killed by SIGSEGV (core dumped)  (fork, no exec)')
    expect(text).toContain('3 file(s) opened, 2 for writing:')
    expect(text).toContain('2×  /etc/ld.so.cache')
    expect(text).toContain('(write)')
    expect(text).toContain('2×  ENOENT  /missing')
    expect(text).toContain('2×  connect 127.0.0.1:9 → EINPROGRESS')
    expect(text).toContain('Signals received: SIGCHLD×1')
    expect(text).toContain('... 1 more')
    expect(text).toContain('... 3 more')
    expect(text).toContain('Traced system calls: connect 5, ')
    expect(text).toContain('1×  out.log\\nA  (write)')
  })

  it('says when the program did not finish and leaves out empty sections', async () => {
    const text = renderNativeTrace(await parseStrace(['7 1.5 execve("/bin/x", ["x\\001\\t"], 0x1) = 0 <0.1>']))
    expect(text).toContain('native run of "x\\x01\\t" did not finish inside the trace in 0 ms.')
    expect(text).toContain('0 file(s) opened, 0 for writing:')
    expect(text).not.toContain('Failed opens')
    expect(text).not.toContain('Network:')
    expect(text).not.toContain('Signals received')
  })

  it('names a kill without a core dump', async () => {
    expect(renderNativeTrace(await parseStrace(['7 1.0 +++ killed by SIGTERM +++']))).toContain('was killed by SIGTERM in 0 ms.')
  })
})

describe('readNativeTrace', () => {
  it('reads a log file line by line', async () => {
    const path = join(work, 'log.strace')
    writeFileSync(path, `${LOG.join('\r\n')}\r\n`)
    expect(await readNativeTrace(path, 3)).toContain('exited with code 3')
  })

  it('reads a last line that has no line ending', async () => {
    const path = join(work, 'tail.strace')
    writeFileSync(path, '5 1.0 execve("/bin/y", ["y"], 0x1) = 0 <0.1>\n5 1.25 +++ exited with 6 +++')
    expect(await readNativeTrace(path)).toContain('native run of "y" exited with code 6 in 250 ms.')
  })

  it.skipIf(!hasStrace)('traces a real program under strace', async () => {
    const prepared = prepareTrace('sh -c "cat /etc/hostname >/dev/null; exit 4"', join(work, 'runners'), join(work, 'out'), 'real1')
    const run = spawnSync(prepared.command, { cwd: work, shell: true })
    expect(run.status).toBe(4)
    const text = await readNativeTrace(prepared.report)
    expect(text).toContain('exited with code 4')
    expect(text).toContain('/etc/hostname')
  })
})
