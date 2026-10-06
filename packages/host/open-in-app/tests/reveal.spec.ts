import { describe, expect, it } from 'vitest'
import { revealCommand } from '../src/reveal.ts'

describe('revealCommand', () => {
  it('selects a file in Explorer with its own quoting, and opens a folder directly', () => {
    expect(revealCommand('C:\\Users\\me\\My Docs\\cv.pdf', 'file', 'win32'))
      .toEqual({ command: 'explorer.exe', args: ['/select,"C:\\Users\\me\\My Docs\\cv.pdf"'], verbatim: true })
    expect(revealCommand('C:\\Users\\me\\My Docs', 'directory', 'win32'))
      .toEqual({ command: 'explorer.exe', args: ['"C:\\Users\\me\\My Docs"'], verbatim: true })
  })

  it('drops a folder\'s trailing backslash, which inside quotes would escape the closing quote and open Documents', () => {
    expect(revealCommand('C:\\Users\\eddym\\Downloads\\CV y portafolio\\', 'directory', 'win32'))
      .toEqual({ command: 'explorer.exe', args: ['"C:\\Users\\eddym\\Downloads\\CV y portafolio"'], verbatim: true })
    expect(revealCommand('C:/Users/me/My Docs/', 'directory', 'win32'))
      .toEqual({ command: 'explorer.exe', args: ['"C:/Users/me/My Docs"'], verbatim: true })
  })

  it('keeps a drive root\'s backslash and leaves it unquoted', () => {
    expect(revealCommand('C:\\', 'directory', 'win32')).toEqual({ command: 'explorer.exe', args: ['C:\\'], verbatim: true })
    expect(revealCommand('D:', 'directory', 'win32')).toEqual({ command: 'explorer.exe', args: ['D:\\'], verbatim: true })
  })

  it('refuses a Windows path whose quote would break out of Explorer\'s quoting', () => {
    expect(revealCommand('C:\\a"b\\c.txt', 'file', 'win32')).toBeUndefined()
  })

  it('reveals in Finder on macOS', () => {
    expect(revealCommand('/Users/me/cv.pdf', 'file', 'darwin')).toEqual({ command: 'open', args: ['-R', '/Users/me/cv.pdf'], verbatim: false })
    expect(revealCommand('/Users/me', 'directory', 'darwin')).toEqual({ command: 'open', args: ['/Users/me'], verbatim: false })
  })

  it('opens the containing folder on Linux, since xdg-open cannot select', () => {
    expect(revealCommand('/home/me/cv.pdf', 'file', 'linux')).toEqual({ command: 'xdg-open', args: ['/home/me'], verbatim: false })
    expect(revealCommand('/home/me', 'directory', 'linux')).toEqual({ command: 'xdg-open', args: ['/home/me'], verbatim: false })
  })
})
