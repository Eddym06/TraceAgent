/**
 * The shell script that compiles a snippet from a temporary folder and runs it once. The source travels
 * as base64, so no quoting or here-document delimiter in the code can break the script.
 * @module @eddym06/traceagent-tool-probe/compiled
 */

/** How one compiled language is built and run. */
export interface CompiledLanguage {
  /** The source file's name, such as `main.c` or `Main.java`. */
  readonly file: string
  /** The build command; `{src}`, `{bin}`, and `{dir}` stand for the source, the program, and the folder. */
  readonly compile: string
  /** The run command, with the same placeholders. */
  readonly run: string
}

/** The line a failed build ends with on stderr, followed by the compiler's exit code. */
export const COMPILE_FAILED = 'TA_PROBE_COMPILE_FAILED'

function fill(template: string, file: string, bin: string): string {
  return template
    .replaceAll('{src}', `"$d/${file}"`)
    .replaceAll('{bin}', `"$d/${bin}"`)
    .replaceAll('{dir}', '"$d"')
}

/**
 * Build the script for one compile-and-run.
 * @param shell - the shell that runs it.
 * @param language - how the language is built and run.
 * @param code - the source.
 * @returns the command text.
 */
export function compiledScript(shell: 'bash' | 'pwsh', language: CompiledLanguage, code: string): string {
  const source = Buffer.from(code, 'utf8').toString('base64')
  if (shell === 'bash') {
    return [
      'd=$(mktemp -d "${TMPDIR:-/tmp}/ta-probe.XXXXXX") || exit 1',
      'trap \'rm -rf "$d"\' EXIT',
      `printf '%s' '${source}' | base64 -d > "$d/${language.file}" || exit 1`,
      `${fill(language.compile, language.file, 'main')} > "$d/build.log" 2>&1`,
      `s=$?; if [ "$s" -ne 0 ]; then cat "$d/build.log" >&2; echo "${COMPILE_FAILED} $s" >&2; exit 1; fi`,
      fill(language.run, language.file, 'main'),
    ].join('\n')
  }
  const run = fill(language.run, language.file, 'main.exe')
  return [
    '$d = Join-Path ([IO.Path]::GetTempPath()) (\'ta-probe-\' + [guid]::NewGuid())',
    'New-Item -ItemType Directory -Path $d | Out-Null',
    '$code = 0',
    'try {',
    `  [IO.File]::WriteAllBytes((Join-Path $d '${language.file}'), [Convert]::FromBase64String('${source}'))`,
    `  $log = & { ${fill(language.compile, language.file, 'main.exe')} } 2>&1 | Out-String`,
    `  if ($LASTEXITCODE -ne 0) { [Console]::Error.Write($log); [Console]::Error.WriteLine("${COMPILE_FAILED} $LASTEXITCODE"); $code = 1 }`,
    `  else { ${run.startsWith('"') ? `& ${run}` : run}; $code = $LASTEXITCODE }`,
    '} finally { Remove-Item -Recurse -Force -Path $d -ErrorAction SilentlyContinue }',
    'exit $code',
  ].join('\n')
}

/**
 * Split a failed build's report from the rest of stderr.
 * @param stderr - the script's stderr.
 * @returns the compiler output when the build failed, otherwise undefined.
 */
export function compileFailure(stderr: string): string | undefined {
  const at = stderr.lastIndexOf(COMPILE_FAILED)
  if (at < 0) return undefined
  return stderr.slice(0, at).trimEnd()
}
