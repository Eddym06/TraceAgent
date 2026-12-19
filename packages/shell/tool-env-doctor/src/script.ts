/**
 * The script one `env_doctor` call runs through the session's shell tool. It changes nothing: it
 * prints the operating system, the shell, the PATH entries, where each tool is found and the first
 * line of its version, the git settings and line endings of the repository, and the Windows long
 * path setting. Each of its lines starts with the call's marker, which `parseReport` reads.
 * @module @eddym06/traceagent-tool-env-doctor/script
 */

/** The shell a script is written for. */
export type ShellKind = 'bash' | 'pwsh'

/** A program to look for, with the argument that prints its version; an empty one only finds it. */
export interface Probe {
  readonly name: string
  readonly versionArg: string
}

/** What one check needs. */
export interface CheckPlan {
  readonly probes: readonly Probe[]
  /** How many files with line ending problems to print. */
  readonly eolFiles: number
  /** The word that starts each of the script's own lines, unique per call so no output is taken for one. */
  readonly marker: string
}

/** The git settings the check prints. */
export const GIT_KEYS = ['core.autocrlf', 'core.eol', 'core.longpaths', 'core.symlinks', 'core.filemode']

/** The `git ls-files --eol` lines worth reporting: committed CRLF, mixed endings, or CRLF where the attributes ask for LF. */
export const EOL_PATTERN = 'i/(crlf|mixed)|w/mixed|w/crlf.*eol=lf'

/**
 * The bash script for a check. It runs in a subshell, so nothing it sets stays in a persistent shell.
 * @param plan - the check
 * @returns the script
 */
export function bashScript(plan: CheckPlan): string {
  const probes = plan.probes.map(probe => `ta_probe ${probe.name}${probe.versionArg === '' ? '' : ` ${probe.versionArg}`}`)
  return [
    '(',
    'ta_os=linux',
    'case "$(uname -s 2>/dev/null)" in MINGW*|MSYS*|CYGWIN*) ta_os=windows ;; Darwin) ta_os=macos ;; esac',
    'echo "## os|$ta_os|$(uname -srm 2>/dev/null)"',
    'echo "## shell|bash|$BASH_VERSION"',
    'echo "## cwd|$( (pwd -W) 2>/dev/null || pwd)"',
    'echo "## pathsep|:"',
    'printf \'%s\\n\' "$PATH" | tr \':\' \'\\n\' | while IFS= read -r ta_e; do',
    '  if [ -n "$ta_e" ] && [ -d "$ta_e" ]; then echo "## path|1|$ta_e"; else echo "## path|0|$ta_e"; fi',
    'done',
    'ta_probe() {',
    '  ta_n=$1; shift',
    '  ta_all=$(type -ap "$ta_n" 2>/dev/null)',
    '  printf \'%s\\n\' "$ta_all" | while IFS= read -r ta_p; do [ -n "$ta_p" ] && echo "## where|$ta_n|$ta_p"; done',
    '  ta_first=$(printf \'%s\\n\' "$ta_all" | head -n 1)',
    '  if [ -n "$ta_first" ] && [ $# -gt 0 ]; then',
    '    case "$ta_first" in',
    '      *WindowsApps*) ;;',
    '      *) echo "## version|$ta_n|$("$ta_first" "$@" 2>&1 < /dev/null | head -n 1)" ;;',
    '    esac',
    '  fi',
    '}',
    ...probes,
    'if [ "$ta_os" = windows ] && command -v reg.exe > /dev/null 2>&1; then',
    '  echo "## longpaths|$(MSYS2_ARG_CONV_EXCL=\'*\' reg.exe query \'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem\' /v LongPathsEnabled 2>/dev/null'
    + ' | awk \'/LongPathsEnabled/ { print $3 }\')"',
    'fi',
    'if command -v git > /dev/null 2>&1 && ta_top=$(git rev-parse --show-toplevel 2>/dev/null); then',
    '  echo "## repo|$ta_top"',
    `  for ta_k in ${GIT_KEYS.join(' ')}; do echo "## git|$ta_k|$(git config --get "$ta_k")"; done`,
    '  if [ -f "$ta_top/.gitattributes" ]; then echo "## attributes|1"; else echo "## attributes|0"; fi',
    `  ta_eol=$(git -c core.quotepath=false ls-files --eol 2>/dev/null | grep -E '${EOL_PATTERN}')`,
    '  echo "## eolcount|$(printf \'%s\' "$ta_eol" | grep -c .)"',
    `  printf '%s\\n' "$ta_eol" | head -n ${String(plan.eolFiles)} | while IFS= read -r ta_l; do [ -n "$ta_l" ] && echo "## eol|$ta_l"; done`,
    '  echo "## longest|$(git -c core.quotepath=false ls-files 2>/dev/null | awk \'length($0) > m { m = length($0); p = $0 } END { print p }\')"',
    'else',
    '  echo "## repo|"',
    'fi',
    ')',
  ].join('\n').replaceAll('## ', `${plan.marker} `)
}

/**
 * The PowerShell script for a check: the same lines as {@link bashScript}, in a script block so
 * nothing it sets stays in a persistent session. It runs in Windows PowerShell 5.1 and in pwsh.
 * @param plan - the check
 * @returns the script
 */
export function pwshScript(plan: CheckPlan): string {
  const probes = plan.probes.map(probe => `'${probe.name}|${probe.versionArg}'`).join(', ')
  return [
    '& {',
    '  $taWin = $env:OS -eq \'Windows_NT\'',
    '  $taOs = if ($taWin) { \'windows\' } elseif ($IsMacOS) { \'macos\' } else { \'linux\' }',
    '  "## os|$taOs|$([Environment]::OSVersion.VersionString)"',
    '  "## shell|pwsh|$($PSVersionTable.PSVersion)"',
    '  "## cwd|$((Get-Location).ProviderPath)"',
    '  if ($taWin) { "## policy|$(Get-ExecutionPolicy)" }',
    '  $taSep = [IO.Path]::PathSeparator',
    '  "## pathsep|$taSep"',
    '  foreach ($taE in ($env:PATH -split [regex]::Escape([string]$taSep))) {',
    '    $taDir = $taE.Trim(\'"\')',
    '    $taOk = if ($taDir -ne \'\' -and (Test-Path -LiteralPath $taDir -PathType Container -ErrorAction SilentlyContinue)) { 1 } else { 0 }',
    '    "## path|$taOk|$taE"',
    '  }',
    `  foreach ($taProbe in @(${probes})) {`,
    '    $taName, $taArg = $taProbe -split \'\\|\', 2',
    '    $taAll = @(Get-Command $taName -All -CommandType Application -ErrorAction SilentlyContinue)',
    '    foreach ($taC in $taAll) { "## where|$taName|$($taC.Path)" }',
    '    if ($taAll.Count -gt 0 -and $taArg -ne \'\' -and $taAll[0].Path -notmatch \'WindowsApps\') {',
    '      $taV = & $taAll[0].Path $taArg 2>&1 | Select-Object -First 1',
    '      "## version|$taName|$taV"',
    '    }',
    '  }',
    '  if ($taWin) {',
    '    $taLong = Get-ItemProperty -LiteralPath \'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\FileSystem\' -Name LongPathsEnabled -ErrorAction SilentlyContinue',
    '    "## longpaths|$($taLong.LongPathsEnabled)"',
    '  }',
    '  $taTop = $null',
    '  if (Get-Command git -CommandType Application -ErrorAction SilentlyContinue) { $taTop = git rev-parse --show-toplevel 2>$null }',
    '  if ($taTop) {',
    '    "## repo|$taTop"',
    `    foreach ($taK in ${GIT_KEYS.map(key => `'${key}'`).join(', ')}) { "## git|$taK|$(git config --get $taK)" }`,
    '    "## attributes|$(if (Test-Path -LiteralPath (Join-Path $taTop \'.gitattributes\')) { 1 } else { 0 })"',
    `    $taEol = @(git -c core.quotepath=false ls-files --eol 2>$null | Where-Object { $_ -match '${EOL_PATTERN}' })`,
    '    "## eolcount|$($taEol.Count)"',
    `    $taEol | Select-Object -First ${String(plan.eolFiles)} | ForEach-Object { "## eol|$_" }`,
    '    "## longest|$(git -c core.quotepath=false ls-files 2>$null | Sort-Object Length -Descending | Select-Object -First 1)"',
    '  } else {',
    '    \'## repo|\'',
    '  }',
    '}',
  ].join('\n').replaceAll('## ', `${plan.marker} `)
}
