/**
 * The script one `perf_profile` call runs through the session's shell tool. It makes a temporary
 * folder, runs the command with the profiler turned on for every Node or Python process it starts,
 * reads the profiles with a small summary program, prints the end of the command's output, and
 * removes the folder. Its own lines start with the plan's marker, which `parseRun` reads.
 * @module @eddym06/traceagent-tool-perf-profile/script
 */

import { NODE_SUMMARY, PYTHON_SITE, PYTHON_SUMMARY } from './helpers.ts'

/** The shell a script is written for. */
export type ShellKind = 'bash' | 'pwsh'

/** The profiler a run uses. */
export type Runtime = 'node' | 'python'

/** What one profiled run needs. */
export interface ProfilePlan {
  /** The command to profile. */
  readonly command: string
  /** Which profiler to turn on. */
  readonly runtime: Runtime
  /** The executable that runs the summary program: Node for `node`, Python for `python`. */
  readonly executable: string
  /** How many rows the summary keeps. */
  readonly top: number
  /** The column the rows are sorted by. */
  readonly sort: 'self' | 'total'
  /** Keeps only rows whose function or file contains this text. */
  readonly filter?: string
  /** How many lines of the command's output to print. */
  readonly outputLines: number
  /** The word that starts each of the script's own lines, unique per call so no output is taken for one. */
  readonly marker: string
}

/**
 * Quotes a value for the shell.
 * @param shell - the shell
 * @param value - the value
 * @returns the value as one single-quoted word
 */
export function quote(shell: ShellKind, value: string): string {
  return shell === 'bash' ? `'${value.replaceAll('\'', '\'\\\'\'')}'` : `'${value.replaceAll('\'', '\'\'')}'`
}

function base64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64')
}

function summaryFile(runtime: Runtime): string {
  return runtime === 'node' ? 'summary.cjs' : 'summary.py'
}

/**
 * The bash script for a profiled run.
 * @param plan - the run
 * @returns the script
 */
export function bashScript(plan: ProfilePlan): string {
  const q = (value: string): string => quote('bash', value)
  const summary = summaryFile(plan.runtime)
  const turnOn = plan.runtime === 'node'
    ? ['  export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--cpu-prof --cpu-prof-dir=\\"$ta_dir/prof\\""']
    : [
      '  export TA_PERF_DIR="$ta_dir/prof"',
      '  export PYTHONPATH="$ta_dir/site${PYTHONPATH:+:$PYTHONPATH}"',
    ]
  const body = [
    'ta_dir=$(mktemp -d "${TMPDIR:-/tmp}/ta-perf-XXXXXX") || { echo \'## error could not make a temporary folder\'; exit 0; }',
    'trap \'rm -rf "$ta_dir"\' EXIT',
    'mkdir -p "$ta_dir/prof" "$ta_dir/site"',
    `printf '%s' '${base64(plan.runtime === 'node' ? NODE_SUMMARY : PYTHON_SUMMARY)}' | base64 -d > "$ta_dir/${summary}"`,
    ...plan.runtime === 'python' ? [`printf '%s' '${base64(PYTHON_SITE)}' | base64 -d > "$ta_dir/site/sitecustomize.py"`] : [],
    '(',
    ...turnOn,
    '  bash -c "$TA_PERF_COMMAND"',
    ') > "$ta_dir/out.log" 2>&1 < /dev/null',
    'echo "## exit $?"',
    'echo \'## summary\'',
    `NODE_OPTIONS= ${q(plan.executable)} "$ta_dir/${summary}" "$ta_dir" ${String(plan.top)} ${plan.sort} 2>&1`,
    'echo "## output $(awk \'END { print NR }\' "$ta_dir/out.log")"',
    `tail -n ${String(plan.outputLines)} "$ta_dir/out.log"`,
  ].join('\n').replaceAll('## ', `${plan.marker} `)
  return [`export TA_PERF_COMMAND=${q(plan.command)}`, `export TA_PERF_FILTER=${q(plan.filter ?? '')}`, body].join('\n')
}

/**
 * The PowerShell script for a profiled run: the same steps as {@link bashScript}, with the command
 * run as a PowerShell script block.
 * @param plan - the run
 * @returns the script
 */
export function pwshScript(plan: ProfilePlan): string {
  const q = (value: string): string => quote('pwsh', value)
  const summary = summaryFile(plan.runtime)
  // Node reads a backslash inside a quoted NODE_OPTIONS value as an escape, so the folder is passed with forward slashes.
  const turnOn = plan.runtime === 'node'
    ? ['  $env:NODE_OPTIONS = ((@($taNodeOptions, (\'--cpu-prof --cpu-prof-dir="\' + ((Join-Path $taDir \'prof\') -replace \'\\\\\', \'/\') + \'"\')) | Where-Object { $_ }) -join \' \')']
    : [
      '  $env:TA_PERF_DIR = Join-Path $taDir \'prof\'',
      '  $env:PYTHONPATH = ((@((Join-Path $taDir \'site\'), $taPythonPath) | Where-Object { $_ }) -join [IO.Path]::PathSeparator)',
    ]
  const body = [
    '$taDir = Join-Path ([IO.Path]::GetTempPath()) (\'ta-perf-\' + [guid]::NewGuid().ToString(\'N\'))',
    '$taLog = Join-Path $taDir \'out.log\'',
    '$taNodeOptions = $env:NODE_OPTIONS',
    '$taPythonPath = $env:PYTHONPATH',
    'try {',
    '  New-Item -ItemType Directory -Force -Path (Join-Path $taDir \'prof\'), (Join-Path $taDir \'site\') | Out-Null',
    `  [IO.File]::WriteAllBytes((Join-Path $taDir '${summary}'), [Convert]::FromBase64String('${base64(plan.runtime === 'node' ? NODE_SUMMARY : PYTHON_SUMMARY)}'))`,
    ...plan.runtime === 'python' ? [`  [IO.File]::WriteAllBytes((Join-Path $taDir 'site/sitecustomize.py'), [Convert]::FromBase64String('${base64(PYTHON_SITE)}'))`] : [],
    ...turnOn,
    '  $global:LASTEXITCODE = 0',
    '  $taOk = $true',
    '  try { & ([scriptblock]::Create($env:TA_PERF_COMMAND)) *> $taLog; $taOk = $? } catch { $_ | Out-File -Append -LiteralPath $taLog; $taOk = $false }',
    '  $taCode = $LASTEXITCODE',
    '  if ($taCode -eq 0 -and -not $taOk) { $taCode = 1 }',
    '  $env:NODE_OPTIONS = $taNodeOptions',
    '  $env:PYTHONPATH = $taPythonPath',
    '  Remove-Item Env:TA_PERF_DIR -ErrorAction SilentlyContinue',
    '  "## exit $taCode"',
    '  \'## summary\'',
    `  & ${q(plan.executable)} (Join-Path $taDir '${summary}') $taDir ${String(plan.top)} ${plan.sort} 2>&1 | ForEach-Object { "$_" }`,
    '  $taLines = @(Get-Content -LiteralPath $taLog -ErrorAction SilentlyContinue)',
    '  "## output $($taLines.Count)"',
    `  $taLines | Select-Object -Last ${String(plan.outputLines)}`,
    '} finally {',
    '  $env:NODE_OPTIONS = $taNodeOptions',
    '  $env:PYTHONPATH = $taPythonPath',
    '  Remove-Item -LiteralPath $taDir -Recurse -Force -ErrorAction SilentlyContinue',
    '}',
  ].join('\n').replaceAll('## ', `${plan.marker} `)
  return [`$env:TA_PERF_COMMAND = ${q(plan.command)}`, `$env:TA_PERF_FILTER = ${q(plan.filter ?? '')}`, body].join('\n')
}
