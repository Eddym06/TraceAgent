/**
 * The script one `bisect` call runs through the session's shell tool. It checks both ends, then
 * runs `git bisect run` in a detached worktree under the repository's git directory, so the
 * user's working tree, index, and branch are never touched, and it removes the worktree at the
 * end. It prints its findings on lines that start with the plan's marker, which `parseReport` reads.
 * @module @eddym06/traceagent-tool-bisect/script
 */

/** The most characters kept of one line of a diff or of the command's output, so a minified file cannot flood the report. */
const LINE = 400

const CUT = `ForEach-Object { if ($_.Length -gt ${String(LINE)}) { $_.Substring(0, ${String(LINE)}) } else { $_ } }`

/** The shell a script is written for. */
export type ShellKind = 'bash' | 'pwsh'

/** What one bisect needs. */
export interface BisectPlan {
  /** The test command: exit 0 for good, 125 to skip a commit, anything else for bad. */
  readonly command: string
  /** A command run before the test at each commit (an install or a build); when it fails the commit is skipped. */
  readonly setup?: string
  /** A commit known to be good. */
  readonly good: string
  /** A commit known to be bad. */
  readonly bad: string
  /** A name for the worktree folder, unique per call. */
  readonly id: string
  /** Most lines of the first bad commit's diff. */
  readonly diffLines: number
  /** Most lines of the failing command's output. */
  readonly outputLines: number
  /** The word that starts each of the script's own report lines, unique per call so no output is taken for one. */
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

/**
 * The bash script for a bisect.
 * @param plan - the bisect
 * @returns the script
 */
export function bashScript(plan: BisectPlan): string {
  const q = (value: string): string => quote('bash', value)
  const output = String(plan.outputLines)
  const body = [
    'ta_common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || { echo \'## error: not inside a git repository\'; exit 0; }',
    'ta_root=$(git rev-parse --show-toplevel)',
    'export TA_PREFIX=$(git rev-parse --show-prefix)',
    `ta_bad=$(git rev-parse --verify --quiet ${q(`${plan.bad}^{commit}`)}) || { echo ${q(`## error: ${plan.bad} is not a commit`)}; exit 0; }`,
    `ta_good=$(git rev-parse --verify --quiet ${q(`${plan.good}^{commit}`)}) || { echo ${q(`## error: ${plan.good} is not a commit`)}; exit 0; }`,
    `git merge-base --is-ancestor "$ta_good" "$ta_bad" || { echo ${q(`## error: ${plan.good} is not an ancestor of ${plan.bad}`)}; exit 0; }`,
    'echo "## range: $(git rev-list --count "$ta_good..$ta_bad")"',
    `export TA_BISECT_DIR="$ta_common/${plan.id}"`,
    'ta_tree="$TA_BISECT_DIR/tree"',
    'ta_cleanup() {',
    '  cd "$ta_root" || return',
    '  git -C "$ta_tree" bisect reset >/dev/null 2>&1',
    '  git worktree remove --force "$ta_tree" >/dev/null 2>&1',
    '  rm -rf "$TA_BISECT_DIR"',
    '  git worktree prune >/dev/null 2>&1',
    '}',
    'trap ta_cleanup EXIT',
    'mkdir -p "$TA_BISECT_DIR"',
    'git worktree add --detach --quiet "$ta_tree" "$ta_bad" >/dev/null 2>&1 || { echo \'## error: could not create a worktree\'; exit 0; }',
    'cat > "$TA_BISECT_DIR/step.sh" <<\'TA_BISECT_STEP\'',
    'ta_sha=$(git rev-parse HEAD)',
    'cd "./$TA_PREFIX" 2>/dev/null || exit 125',
    'if [ -n "$TA_SETUP" ]; then bash -c "$TA_SETUP" > "$TA_BISECT_DIR/setup-$ta_sha" 2>&1 || exit 125; fi',
    'bash -c "$TA_COMMAND" > "$TA_BISECT_DIR/out-$ta_sha" 2>&1',
    'ta_code=$?',
    'if [ "$ta_code" -gt 127 ]; then exit 1; fi',
    'exit "$ta_code"',
    'TA_BISECT_STEP',
    'cd "$ta_tree" || exit 0',
    'ta_run() { git checkout --quiet --detach "$1" >/dev/null 2>&1 && bash "$TA_BISECT_DIR/step.sh"; }',
    'ta_tail() { if [ -f "$TA_BISECT_DIR/setup-$1" ] && [ ! -f "$TA_BISECT_DIR/out-$1" ]; then f=setup; else f=out; fi; '
      + `echo "## output $f"; tail -n ${output} "$TA_BISECT_DIR/$f-$1" 2>/dev/null | cut -c1-${LINE}; }`,
    'ta_run "$ta_bad"; ta_code=$?',
    'if [ "$ta_code" -eq 0 ]; then echo \'## bad passes\'; ta_tail "$ta_bad"; exit 0; fi',
    'if [ "$ta_code" -eq 125 ]; then echo \'## bad skipped\'; ta_tail "$ta_bad"; exit 0; fi',
    'ta_run "$ta_good"; ta_code=$?',
    'if [ "$ta_code" -ne 0 ]; then echo "## good fails $ta_code"; ta_tail "$ta_good"; exit 0; fi',
    'git bisect start "$ta_bad" "$ta_good" >/dev/null 2>&1',
    'git bisect run bash "$TA_BISECT_DIR/step.sh" > "$TA_BISECT_DIR/run.log" 2>&1',
    'echo "## tested $(git bisect log | grep -cE \'^git bisect (good|bad|skip) \')"',
    // Newer git quotes the term: "is the first 'bad' commit".
    'if git bisect log | grep -qE "^# first \'?bad\'? commit: " || grep -qE "is the first \'?bad\'? commit" "$TA_BISECT_DIR/run.log"; then',
    '  ta_first=$(git rev-parse refs/bisect/bad)',
    '  echo "## found $ta_first"',
    'elif grep -q "only \'skip\'ped commits left" "$TA_BISECT_DIR/run.log"; then',
    '  echo \'## ambiguous\'',
    '  for ta_sha in $(grep -E \'^[0-9a-f]{40}$\' "$TA_BISECT_DIR/run.log"); do git log -1 --format=\'%H %s\' "$ta_sha"; done',
    '  exit 0',
    'else',
    '  echo \'## stopped\'',
    '  tail -n 20 "$TA_BISECT_DIR/run.log"',
    '  exit 0',
    'fi',
    'echo \'## commit\'',
    'git show -s --date=short --format=\'%H%n%an <%ae>%n%ad%n%B\' "$ta_first"',
    'echo \'## files\'',
    'git show --stat=120 --stat-count=50 --format= "$ta_first"',
    'echo \'## diff\'',
    `git show --format= --patch "$ta_first" | head -n ${String(plan.diffLines + 1)} | cut -c1-${LINE}`,
    'ta_tail "$ta_first"',
  ].join('\n').replaceAll('## ', `${plan.marker} `)
  return ['set -u', `export TA_COMMAND=${q(plan.command)}`, `export TA_SETUP=${q(plan.setup ?? '')}`, body].join('\n')
}

/**
 * The PowerShell script for a bisect: the same steps as {@link bashScript}, with the test command
 * run as a PowerShell script block.
 * @param plan - the bisect
 * @returns the script
 */
export function pwshScript(plan: BisectPlan): string {
  const q = (value: string): string => quote('pwsh', value)
  const output = String(plan.outputLines)
  const step = [
    '$sha = git rev-parse HEAD',
    'if ($env:TA_PREFIX) { try { Set-Location -LiteralPath (Join-Path (Get-Location) $env:TA_PREFIX) -ErrorAction Stop } catch { exit 125 } }',
    'if ($env:TA_SETUP) {',
    '  $global:LASTEXITCODE = 0',
    '  & ([scriptblock]::Create($env:TA_SETUP)) *> (Join-Path $env:TA_BISECT_DIR "setup-$sha")',
    '  if (-not $? -or $LASTEXITCODE -ne 0) { exit 125 }',
    '}',
    '$global:LASTEXITCODE = 0',
    '& ([scriptblock]::Create($env:TA_COMMAND)) *> (Join-Path $env:TA_BISECT_DIR "out-$sha")',
    '$ok = $?',
    '$code = $LASTEXITCODE',
    'if ($code -eq 0 -and -not $ok) { $code = 1 }',
    'if ($code -gt 127 -or $code -lt 0) { $code = 1 }',
    'exit $code',
  ].join('\n')
  const body = [
    '$taCommon = git rev-parse --path-format=absolute --git-common-dir 2>$null',
    'if ($LASTEXITCODE -ne 0) { \'## error: not inside a git repository\'; exit 0 }',
    '$taRoot = git rev-parse --show-toplevel',
    '$env:TA_PREFIX = git rev-parse --show-prefix',
    `$taBad = git rev-parse --verify --quiet ${q(`${plan.bad}^{commit}`)}`,
    `if ($LASTEXITCODE -ne 0) { ${q(`## error: ${plan.bad} is not a commit`)}; exit 0 }`,
    `$taGood = git rev-parse --verify --quiet ${q(`${plan.good}^{commit}`)}`,
    `if ($LASTEXITCODE -ne 0) { ${q(`## error: ${plan.good} is not a commit`)}; exit 0 }`,
    'git merge-base --is-ancestor $taGood $taBad',
    `if ($LASTEXITCODE -ne 0) { ${q(`## error: ${plan.good} is not an ancestor of ${plan.bad}`)}; exit 0 }`,
    '"## range: $(git rev-list --count "$taGood..$taBad")"',
    `$env:TA_BISECT_DIR = Join-Path $taCommon ${q(plan.id)}`,
    '$taTree = Join-Path $env:TA_BISECT_DIR \'tree\'',
    'New-Item -ItemType Directory -Force -Path $env:TA_BISECT_DIR | Out-Null',
    'function Write-TaTail($sha) {',
    '  $f = if ((Test-Path (Join-Path $env:TA_BISECT_DIR "setup-$sha")) -and -not (Test-Path (Join-Path $env:TA_BISECT_DIR "out-$sha"))) { \'setup\' } else { \'out\' }',
    '  "## output $f"',
    `  Get-Content -Tail ${output} -LiteralPath (Join-Path $env:TA_BISECT_DIR "$f-$sha") -ErrorAction SilentlyContinue | ${CUT}`,
    '}',
    'try {',
    '  git worktree add --detach --quiet $taTree $taBad *> $null',
    '  if ($LASTEXITCODE -ne 0) { \'## error: could not create a worktree\'; return }',
    `  Set-Content -LiteralPath (Join-Path $env:TA_BISECT_DIR 'step.ps1') -Value ${q(step)}`,
    '  $taExe = (Get-Process -Id $PID).Path',
    '  $taStep = Join-Path $env:TA_BISECT_DIR \'step.ps1\'',
    '  Set-Location -LiteralPath $taTree',
    '  function Invoke-TaRun($sha) {',
    '    git checkout --quiet --detach $sha *> $null',
    '    & $taExe -NoProfile -NonInteractive -File $taStep',
    '    return $LASTEXITCODE',
    '  }',
    '  $code = Invoke-TaRun $taBad',
    '  if ($code -eq 0) { \'## bad passes\'; Write-TaTail $taBad; return }',
    '  if ($code -eq 125) { \'## bad skipped\'; Write-TaTail $taBad; return }',
    '  $code = Invoke-TaRun $taGood',
    '  if ($code -ne 0) { "## good fails $code"; Write-TaTail $taGood; return }',
    '  git bisect start $taBad $taGood *> $null',
    '  git bisect run $taExe -NoProfile -NonInteractive -File $taStep *> (Join-Path $env:TA_BISECT_DIR \'run.log\')',
    '  $log = Get-Content -LiteralPath (Join-Path $env:TA_BISECT_DIR \'run.log\')',
    '  "## tested $(@(git bisect log | Select-String -Pattern \'^git bisect (good|bad|skip) \').Count)"',
    '  if (@(git bisect log) -match "^# first \'?bad\'? commit: " -or $log -match "is the first \'?bad\'? commit") {',
    '    $first = git rev-parse refs/bisect/bad',
    '    "## found $first"',
    '  } elseif ($log -match "only \'skip\'ped commits left") {',
    '    \'## ambiguous\'',
    '    foreach ($sha in @($log -match \'^[0-9a-f]{40}$\')) { git log -1 --format=\'%H %s\' $sha }',
    '    return',
    '  } else {',
    '    \'## stopped\'',
    '    $log | Select-Object -Last 20',
    '    return',
    '  }',
    '  \'## commit\'',
    '  git show -s --date=short --format=\'%H%n%an <%ae>%n%ad%n%B\' $first',
    '  \'## files\'',
    '  git show --stat=120 --stat-count=50 --format= $first',
    '  \'## diff\'',
    `  git show --format= --patch $first | Select-Object -First ${String(plan.diffLines + 1)} | ${CUT}`,
    '  Write-TaTail $first',
    '} finally {',
    '  Set-Location -LiteralPath $taRoot',
    '  git -C $taTree bisect reset *> $null',
    '  git worktree remove --force $taTree *> $null',
    '  Remove-Item -LiteralPath $env:TA_BISECT_DIR -Recurse -Force -ErrorAction SilentlyContinue',
    '  git worktree prune *> $null',
    '}',
  ].join('\n').replaceAll('## ', `${plan.marker} `)
  return [`$env:TA_COMMAND = ${q(plan.command)}`, `$env:TA_SETUP = ${q(plan.setup ?? '')}`, body].join('\n')
}
