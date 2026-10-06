import { describe, expect, it } from 'vitest'
import { baseName, findBareFileNames, findPaths, folderOf, guessPathKind, isBareFileName, isWholePath, joinPath } from '../src/path-refs.ts'

const paths = (text: string): string[] => findPaths(text).map(match => match.path)

describe('findPaths', () => {
  it('takes a Windows folder with spaces in it, up to its closing backslash', () => {
    expect(paths('La pareja está en C:\\Users\\eddym\\Downloads\\CV y portafolio\\ y es lo que buscabas.'))
      .toEqual(['C:\\Users\\eddym\\Downloads\\CV y portafolio\\'])
  })

  it('takes a file whose name has spaces only when it ends in an extension', () => {
    expect(paths('Abre C:\\Users\\me\\Docs\\Mi archivo final.pdf ahora')).toEqual(['C:\\Users\\me\\Docs\\Mi archivo final.pdf'])
    expect(paths('Mira C:\\Users\\me\\Docs\\notas y luego sigue')).toEqual(['C:\\Users\\me\\Docs\\notas'])
  })

  it('leaves sentence punctuation out of the path', () => {
    expect(paths('Está en C:\\temp\\log.txt.')).toEqual(['C:\\temp\\log.txt'])
    expect(paths('(ver C:\\temp\\log.txt)')).toEqual(['C:\\temp\\log.txt'])
    expect(paths('Están en C:\\temp\\logs\\, no en otro sitio')).toEqual(['C:\\temp\\logs\\'])
  })

  it('finds several paths in one text, with their positions', () => {
    const text = 'de C:\\a\\b.txt a D:\\c\\d.txt'
    const found = findPaths(text)
    expect(found.map(match => match.path)).toEqual(['C:\\a\\b.txt', 'D:\\c\\d.txt'])
    expect(text.slice(found[1]?.start, found[1]?.end)).toBe('D:\\c\\d.txt')
  })

  it('takes POSIX paths only under well-known roots, and home paths', () => {
    expect(paths('Mira /home/ana/proyecto/main.ts y /etc/hosts, además de ~/notas/hoy.md.'))
      .toEqual(['/home/ana/proyecto/main.ts', '/etc/hosts', '~/notas/hoy.md'])
    expect(paths('Usa y/o la opción /help o /src/index.ts')).toEqual([])
  })

  it('takes a network share, with folders that have spaces, and its files', () => {
    expect(paths('Está en \\\\nas\\documentos\\Mis cosas\\cv.pdf y también en \\\\nas\\fotos\\2026\\.'))
      .toEqual(['\\\\nas\\documentos\\Mis cosas\\cv.pdf', '\\\\nas\\fotos\\2026\\'])
    // A server name alone, or a doubled backslash in a longer word, is not a share.
    expect(paths('Escribe \\\\nas en la caja y a\\\\b')).toEqual([])
  })

  it('does not take a URL, a bare drive, or an ordinary word', () => {
    expect(paths('Visita https://example.com/home/ana y C:\\ también')).toEqual([])
    expect(paths('nada de esto: a:b, c/d, 12:30')).toEqual([])
  })
})

describe('isWholePath', () => {
  it('accepts a whole code span that is an absolute path, spaces included', () => {
    expect(isWholePath('C:\\Users\\eddym\\Downloads\\CV y portafolio\\Curriculum.pdf')).toBe(true)
    expect(isWholePath('C:/Users/me/x.txt')).toBe(true)
    expect(isWholePath('~/notas/hoy.md')).toBe(true)
    expect(isWholePath('/home/ana/main.ts')).toBe(true)
    expect(isWholePath('\\\\nas\\documentos\\Mis cosas\\cv.pdf')).toBe(true)
    expect(isWholePath('\\\\nas')).toBe(false)
    expect(isWholePath('\\\\nas\\docs\\*.pdf')).toBe(false)
  })

  it('rejects commands, relative paths, URLs and anything with wildcards', () => {
    expect(isWholePath('/help')).toBe(false)
    expect(isWholePath('src/index.ts')).toBe(false)
    expect(isWholePath('https://example.com/a')).toBe(false)
    expect(isWholePath('C:\\logs\\*.txt')).toBe(false)
    expect(isWholePath(' C:\\x\\y')).toBe(false)
    expect(isWholePath('npm run C:\\x')).toBe(false)
  })
})

describe('guessPathKind and baseName', () => {
  it('reads a trailing separator or a missing extension as a folder', () => {
    expect(guessPathKind('C:\\a\\b\\')).toBe('directory')
    expect(guessPathKind('C:\\a\\b')).toBe('directory')
    expect(guessPathKind('C:\\a\\b.pdf')).toBe('file')
    expect(guessPathKind('/home/ana/.bashrc')).toBe('file')
  })

  it('names the last segment in either spelling', () => {
    expect(baseName('C:\\a\\CV y portafolio\\')).toBe('CV y portafolio')
    expect(baseName('/home/ana/main.ts')).toBe('main.ts')
    expect(baseName('C:\\')).toBe('C:')
  })
})

describe('bare file names', () => {
  it('finds names with a common extension and no folder, and nothing else', () => {
    expect(findBareFileNames('Son Curriculum.pdf, Curriculum_PDF.html y notas.txt; y e.g. algo.').map(m => m.path))
      .toEqual(['Curriculum.pdf', 'Curriculum_PDF.html', 'notas.txt'])
    expect(findBareFileNames('en C:\\a\\b.pdf y https://x.com/c.pdf y a@b.pdf')).toEqual([])
  })

  it('reads a whole code span as a bare name only when it is one', () => {
    expect(isBareFileName('Curriculum.pdf')).toBe(true)
    expect(isBareFileName('C:\\a\\b.pdf')).toBe(false)
    expect(isBareFileName('two words.pdf')).toBe(false)
    expect(isBareFileName('README')).toBe(false)
  })

  it('joins a name to a folder in the folder\'s own spelling', () => {
    expect(joinPath('C:\\a\\CV y portafolio\\', 'x.pdf')).toBe('C:\\a\\CV y portafolio\\x.pdf')
    expect(joinPath('C:\\a\\b', 'x.pdf')).toBe('C:\\a\\b\\x.pdf')
    expect(joinPath('/home/ana', 'x.pdf')).toBe('/home/ana/x.pdf')
  })

  it('names the folder of a path, or the path itself when it is a folder', () => {
    expect(folderOf('C:\\a\\b\\c.pdf')).toBe('C:\\a\\b\\')
    expect(folderOf('C:\\a\\b\\')).toBe('C:\\a\\b\\')
    expect(folderOf('/home/ana/main.ts')).toBe('/home/ana/')
  })
})
