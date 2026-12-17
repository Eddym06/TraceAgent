import { describe, expect, it } from 'vitest'
import { isLocalHost, reviewBrowserCall, type ApprovalEnv } from '../src/approval.ts'
import type { Elem } from '../src/observe.ts'

function elem(fields: Partial<Elem> & { id: number }): Elem {
  return { role: 'textbox', name: '', tag: 'input', ...fields } as unknown as Elem
}

function env(elems: Elem[] = [], visited: string[] = [], host?: string): ApprovalEnv {
  return { visitedHosts: new Set(visited), elem: id => elems.find(candidate => candidate.id === id), currentHost: () => host }
}

const ask = (reason: string) => ({ kind: 'ask', reason })
const allow = { kind: 'allow' }

describe('isLocalHost', () => {
  it.each(['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1', 'app.localhost'])('%s is local', (host) => {
    expect(isLocalHost(host)).toBe(true)
  })

  it.each(['example.com', '128.0.0.1', 'localhost.evil.test', '10.0.0.5', '169.254.169.254'])('%s is not local', (host) => {
    expect(isLocalHost(host)).toBe(false)
  })
})

describe('reviewBrowserCall: reading never asks', () => {
  it.each([
    ['browser_observe', {}],
    ['browser_screenshot', { marks: true }],
    ['browser_extract', { id: 3 }],
    ['browser_tabs', { action: 'list' }],
    ['browser_tabs', { action: 'switch', tab: 2 }],
    ['browser_tabs', { action: 'close' }],
    ['browser_wait', { ms: 100 }],
    ['browser_scroll', { direction: 'down' }],
    ['browser_close', {}],
    ['browser_dialog', { action: 'dismiss' }],
    ['browser_navigate', { action: 'reload' }],
    ['browser_select', { id: 4, value: 'x' }],
    ['browser_fill_form', { fields: [{ id: 4, value: 'x' }] }],
    ['browser_unknown', {}],
  ])('%s %j', (tool, args) => {
    expect(reviewBrowserCall(tool, args, env())).toEqual(allow)
  })
})

describe('reviewBrowserCall: navigation', () => {
  it('asks before opening a host the session has not loaded, naming the host', () => {
    expect(reviewBrowserCall('browser_navigate', { url: 'https://Example.com/a?x=1' }, env())).toEqual(ask('Open example.com in the agent browser'))
    expect(reviewBrowserCall('browser_navigate', { url: 'shop.example.org' }, env())).toEqual(ask('Open shop.example.org in the agent browser'))
    expect(reviewBrowserCall('browser_tabs', { action: 'new', url: 'https://new.test' }, env())).toEqual(ask('Open new.test in the agent browser'))
  })

  it('does not ask for local servers or hosts the session already loaded', () => {
    expect(reviewBrowserCall('browser_navigate', { url: 'localhost:5173' }, env())).toEqual(allow)
    expect(reviewBrowserCall('browser_navigate', { url: 'http://127.0.0.1:3000/login' }, env())).toEqual(allow)
    expect(reviewBrowserCall('browser_navigate', { url: 'https://example.com/b' }, env([], ['example.com']))).toEqual(allow)
    expect(reviewBrowserCall('browser_tabs', { action: 'new', url: 'https://example.com' }, env([], ['example.com']))).toEqual(allow)
  })

  it('leaves a missing or unparsable address to the URL policy when the tool runs', () => {
    expect(reviewBrowserCall('browser_navigate', {}, env())).toEqual(allow)
    expect(reviewBrowserCall('browser_navigate', { url: '' }, env())).toEqual(allow)
    expect(reviewBrowserCall('browser_navigate', { url: 'http://' }, env())).toEqual(allow)
    expect(reviewBrowserCall('browser_tabs', { action: 'new' }, env())).toEqual(allow)
  })

  it('still asks for a metadata address, which the URL policy then refuses', () => {
    expect(reviewBrowserCall('browser_navigate', { url: 'http://169.254.169.254/' }, env())).toEqual(ask('Open 169.254.169.254 in the agent browser'))
  })
})

describe('reviewBrowserCall: forms and script', () => {
  const field = elem({ id: 2, role: 'textbox', name: 'Email' })

  it('asks when typing submits the form, naming the field but never the text', () => {
    const verdict = reviewBrowserCall('browser_type', { id: 2, text: 'hunter2', submit: true }, env([field]))
    expect(verdict).toEqual(ask('Submit the form from field [2] textbox "Email"'))
    expect(JSON.stringify(verdict)).not.toContain('hunter2')
    expect(reviewBrowserCall('browser_type', { id: 9, text: 'x', submit: true }, env())).toEqual(ask('Submit the form from field [9]'))
  })

  it('lets typing without submit through', () => {
    expect(reviewBrowserCall('browser_type', { id: 2, text: 'a@b.c' }, env([field]))).toEqual(allow)
    expect(reviewBrowserCall('browser_type', { text: 'x', submit: true }, env())).toEqual(allow)
  })

  it('asks when Enter is pressed in a password field, and only then', () => {
    const password = elem({ id: 5, role: 'textbox', name: 'Password', type: 'password' })
    expect(reviewBrowserCall('browser_press', { key: 'Enter', id: 5 }, env([password]))).toEqual(ask('Submit the form from field [5] textbox "Password"'))
    expect(reviewBrowserCall('browser_press', { key: 'NumpadEnter', id: 5 }, env([password]))).toEqual(ask('Submit the form from field [5] textbox "Password"'))
    expect(reviewBrowserCall('browser_press', { key: 'Tab', id: 5 }, env([password]))).toEqual(allow)
    expect(reviewBrowserCall('browser_press', { key: 'Enter', id: 2 }, env([field]))).toEqual(allow)
    expect(reviewBrowserCall('browser_press', { key: 'Enter' }, env())).toEqual(allow)
    expect(reviewBrowserCall('browser_press', { id: 5 }, env([password]))).toEqual(allow)
  })

  it('asks when a click sends a form: submit controls and buttons named for a send', () => {
    const submit = elem({ id: 7, role: 'button', name: '', type: 'submit', tag: 'button' })
    const image = elem({ id: 8, role: 'button', name: 'Go', type: 'image', tag: 'input' })
    const pay = elem({ id: 9, role: 'button', name: 'Pay now' })
    const login = elem({ id: 10, role: 'button', name: 'Log in' })
    expect(reviewBrowserCall('browser_click', { id: 7 }, env([submit]))).toEqual(ask('Click [7] button, which sends a form'))
    expect(reviewBrowserCall('browser_click', { id: 8 }, env([image]))).toEqual(ask('Click [8] button "Go", which sends a form'))
    expect(reviewBrowserCall('browser_click', { id: 9 }, env([pay]))).toEqual(ask('Click [9] button "Pay now", which sends a form'))
    expect(reviewBrowserCall('browser_click', { id: 10 }, env([login]))).toEqual(ask('Click [10] button "Log in", which sends a form'))
  })

  it('lets ordinary clicks through: other buttons, links, hovering, cells, and unknown elements', () => {
    const menu = elem({ id: 11, role: 'button', name: 'Open menu' })
    const link = elem({ id: 12, role: 'link', name: 'Send feedback' })
    const submit = elem({ id: 13, role: 'button', name: 'Go', type: 'submit' })
    expect(reviewBrowserCall('browser_click', { id: 11 }, env([menu]))).toEqual(allow)
    expect(reviewBrowserCall('browser_click', { id: 12 }, env([link]))).toEqual(allow)
    expect(reviewBrowserCall('browser_click', { id: 13, hover: true }, env([submit]))).toEqual(allow)
    expect(reviewBrowserCall('browser_click', { cell: 'C4' }, env())).toEqual(allow)
    expect(reviewBrowserCall('browser_click', { id: 99 }, env())).toEqual(allow)
  })

  it('always asks before running script in the page', () => {
    expect(reviewBrowserCall('browser_eval', { expression: 'document.title' }, env())).toEqual(ask('Run script inside the page of the agent browser'))
  })

  it('always asks before uploading a file, naming the file and the site', () => {
    expect(reviewBrowserCall('browser_upload', { id: 3, path: '/work/docs/report.pdf' }, env([], [], 'files.example.com')))
      .toEqual(ask('Upload "report.pdf" to files.example.com'))
    expect(reviewBrowserCall('browser_upload', { id: 3, path: 'C:\\docs\\cv.docx' }, env())).toEqual(ask('Upload "cv.docx" to the current page'))
    expect(reviewBrowserCall('browser_upload', { id: 3 }, env())).toEqual(ask('Upload "" to the current page'))
  })

  it('lets a drag through, because it only moves the pointer over the page', () => {
    expect(reviewBrowserCall('browser_drag', { from: 1, to: 'C4' }, env())).toEqual(allow)
  })
})
