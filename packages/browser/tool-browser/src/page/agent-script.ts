/**
 * The script injected into every frame before page code runs. It is plain
 * ES2020 kept in a string on purpose: it must reach the page untouched by any
 * bundler transform. It defines `window.__ta`:
 *
 * - `snapshot()` distills the live DOM (open shadow roots included) into an
 *   ordered list of headings, text, landmarks and indexed interactive
 *   elements, skipping hidden and covered ones;
 * - `resolve(i)` maps an index of the last snapshot back to its element;
 * - `pointer()/ripple()/hideAgent()` draw the agent cursor and glow as ordinary
 *   DOM, so rrweb records them and the replay shows them;
 * - `drawMarks()/clearMarks()` paint Set-of-Marks boxes and the grid on a
 *   canvas that rrweb ignores (`rr-block`);
 * - `markdown()` reads the main content as compact Markdown;
 * - `quiet()` resolves when the DOM stops changing.
 *
 * The script must not contain a backtick or a dollar-brace sequence.
 * @module @eddym06/traceagent-tool-browser/src/page/agent-script
 */

export const AGENT_SCRIPT = String.raw`(() => {
  if (window.__ta) return
  const AGENT_ID = '__ta_agent'
  const MARKS_ID = '__ta_marks'
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE', 'BASE', 'COLGROUP', 'COL', 'DATALIST', 'OPTION', 'OPTGROUP', 'SOURCE', 'TRACK', 'MAP', 'AREA', 'SLOT'])
  const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DETAILS', 'DIALOG', 'DIV', 'DL', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'UL', 'TR', 'TD', 'TH', 'DT', 'DD', 'BODY'])
  const ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'switch', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem'])
  const LANDMARK_TAG = { NAV: 'nav', MAIN: 'main', HEADER: 'header', FOOTER: 'footer', ASIDE: 'aside', DIALOG: 'dialog' }
  const LANDMARK_ROLE = new Set(['dialog', 'alertdialog', 'navigation', 'main', 'banner', 'contentinfo', 'search', 'complementary', 'alert', 'menu', 'listbox'])

  const uids = new WeakMap()
  const reg = new Map()
  let useq = 0
  const uidOf = (el) => { let u = uids.get(el); if (!u) { u = ++useq; uids.set(el, u) } reg.set(u, new WeakRef(el)); return u }
  const lookup = (i) => { const r = reg.get(i); const e = r && r.deref(); return e && e.isConnected ? e : null }

  const clip = (s, n) => {
    s = (s || '').replace(/\s+/g, ' ').trim()
    return s.length > n ? s.slice(0, n - 1) + '…' : s
  }
  const isOwn = (el) => !!(el && el.id && (el.id === AGENT_ID || el.id === MARKS_ID))
  const visible = (el) => {
    if (typeof el.checkVisibility === 'function') return el.checkVisibility({ checkVisibilityCSS: true })
    const s = getComputedStyle(el)
    return s.display !== 'none' && s.visibility !== 'hidden'
  }
  const deepAt = (x, y) => {
    let e = document.elementFromPoint(x, y)
    let guard = 0
    while (e && e.shadowRoot && guard++ < 8) {
      const inner = e.shadowRoot.elementFromPoint(x, y)
      if (!inner || inner === e) break
      e = inner
    }
    return e
  }
  const related = (el, top) => !top || el === top || el.contains(top) || top.contains(el) || (el.labels && Array.prototype.indexOf.call(el.labels, top) >= 0)
  const covered = (el, r) => {
    const vw = innerWidth
    const vh = innerHeight
    const px = (x) => Math.min(vw - 1, Math.max(0, x))
    const py = (y) => Math.min(vh - 1, Math.max(0, y))
    const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + Math.min(6, r.width / 2), r.top + Math.min(6, r.height / 2)], [r.right - Math.min(6, r.width / 2), r.bottom - Math.min(6, r.height / 2)]]
    for (const p of pts) if (related(el, deepAt(px(p[0]), py(p[1])))) return false
    return true
  }
  const textOf = (el) => clip(el.innerText || el.textContent || '', 90)
  const labelledBy = (el) => {
    const ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
    if (!ids.length) return ''
    const root = el.getRootNode()
    return clip(ids.map((id) => { const t = root.getElementById ? root.getElementById(id) : null; return t ? t.textContent : '' }).join(' '), 90)
  }
  const nameOf = (el) => {
    let n = clip(el.getAttribute('aria-label') || '', 90) || labelledBy(el)
    if (n) return n
    const tag = el.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      if (el.labels && el.labels.length) { n = clip(el.labels[0].textContent, 90); if (n) return n }
      const type = (el.getAttribute('type') || '').toLowerCase()
      if (tag === 'INPUT' && (type === 'button' || type === 'submit' || type === 'reset')) return clip(el.value, 60) || type
      n = clip(el.getAttribute('placeholder') || '', 90) || clip(el.getAttribute('title') || '', 90)
      if (n) return n
      return ''
    }
    n = clip(el.getAttribute('title') || '', 90)
    const t = textOf(el)
    if (t) return t
    if (n) return n
    const img = el.querySelector('img[alt]')
    if (img && img.getAttribute('alt')) return clip(img.getAttribute('alt'), 90)
    const svgTitle = el.querySelector('svg title')
    if (svgTitle) return clip(svgTitle.textContent, 90)
    return ''
  }
  const hintOf = (el) => {
    const id = el.getAttribute('data-testid') || el.getAttribute('name') || el.id
    if (id) return clip(id, 40)
    const c = (typeof el.className === 'string' ? el.className : '').split(/\s+/)[0]
    return c ? '.' + clip(c, 30) : ''
  }
  const roleOf = (el) => {
    const explicit = (el.getAttribute('role') || '').toLowerCase()
    if (explicit && ROLES.has(explicit)) return { role: explicit, native: true }
    const tag = el.tagName
    if (tag === 'A') return el.hasAttribute('href') ? { role: 'link', native: true } : null
    if (tag === 'BUTTON' || tag === 'SUMMARY') return { role: 'button', native: true }
    if (tag === 'SELECT') return { role: 'combobox', native: true }
    if (tag === 'TEXTAREA') return { role: 'textbox', native: true }
    if (tag === 'INPUT') {
      const t = (el.getAttribute('type') || 'text').toLowerCase()
      if (t === 'hidden') return null
      if (t === 'checkbox') return { role: 'checkbox', native: true }
      if (t === 'radio') return { role: 'radio', native: true }
      if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image') return { role: 'button', native: true }
      if (t === 'range') return { role: 'slider', native: true }
      if (t === 'search') return { role: 'searchbox', native: true }
      if (t === 'file') return { role: 'file', native: true }
      if (t === 'number') return { role: 'spinbutton', native: true }
      return { role: 'textbox', native: true }
    }
    const ce = el.getAttribute('contenteditable')
    if (ce !== null && ce !== 'false') return { role: 'textbox', native: true }
    return null
  }
  const heuristicRole = (el, style, parentPointer) => {
    if (el.hasAttribute('onclick') || el.hasAttribute('jsaction') || el.hasAttribute('data-action')) return 'clickable'
    const ti = el.getAttribute('tabindex')
    if (ti !== null && Number(ti) >= 0 && el.tagName !== 'BODY' && el.tagName !== 'HTML') return 'clickable'
    if (style.cursor === 'pointer' && !parentPointer && el.tagName !== 'BODY' && el.tagName !== 'HTML' && (el.textContent || '').trim().length > 0 && (el.textContent || '').length < 200) return 'clickable'
    return null
  }
  const shortHref = (h) => {
    if (!h) return ''
    if (h.startsWith('javascript:')) return 'js'
    if (h.startsWith(location.origin)) h = h.slice(location.origin.length) || '/'
    return clip(h, 70)
  }
  const scrollable = (el, style) => {
    if (el === document.body || el === document.documentElement) return false
    const oy = style.overflowY
    const ox = style.overflowX
    return ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 40) || ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 40)
  }

  function snapshot(opts) {
    opts = opts || {}
    const maxNodes = opts.maxNodes || 40000
    const vw = innerWidth
    const vh = innerHeight
    const items = []
    let nodes = 0
    let truncated = false
    let buf = ''
    let bufY = 0
    let bufV = false
    let headLevel = 0
    let modal = false
    const flush = () => {
      const t = clip(buf, 260)
      buf = ''
      if (!t) { headLevel = 0; return }
      const last = items[items.length - 1]
      if (!(last && last.k === 't' && last.t === t)) items.push(headLevel ? { k: 'h', l: headLevel, t: clip(t, 140), y: Math.round(bufY), v: bufV } : { k: 't', t, y: Math.round(bufY), v: bufV })
      headLevel = 0
    }
    const inView = (r) => r.bottom > -20 && r.top < vh + 20 && r.right > -20 && r.left < vw + 20
    const emit = (el, info, r, style) => {
      const tag = el.tagName
      const rec = { k: 'e', i: uidOf(el), r: info.role, n: nameOf(el), tag: tag.toLowerCase(), x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), v: inView(r) }
      if (!rec.n) { const hint = hintOf(el); if (hint) rec.a = hint }
      if (tag === 'A') { const href = shortHref(el.getAttribute('href')); if (href) rec.href = href }
      if (tag === 'BUTTON' && el.form && el.type === 'submit') rec.type = 'submit'
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        const type = (el.getAttribute('type') || '').toLowerCase()
        if (type === 'password') { if (el.value) rec.val = '•••' }
        else if (tag === 'SELECT') {
          const opts2 = Array.prototype.slice.call(el.options)
          rec.val = clip(el.selectedOptions && el.selectedOptions[0] ? el.selectedOptions[0].text : '', 40)
          rec.opts = opts2.slice(0, 8).map((o) => clip(o.text, 24))
          rec.optc = opts2.length
        } else if (el.value && type !== 'checkbox' && type !== 'radio' && type !== 'file' && type !== 'submit' && type !== 'button' && type !== 'reset') rec.val = clip(el.value, 60)
        if (type && type !== 'text') rec.type = type
        if (el.checked === true) rec.chk = true
        if (el.disabled) rec.dis = true
        if (el.required) rec.req = true
        if (el.readOnly) rec.ro = true
        if (tag !== 'SELECT' && el.placeholder && el.value) rec.ph = clip(el.placeholder, 30)
      } else {
        if (el.getAttribute('aria-checked') === 'true') rec.chk = true
        if (el.getAttribute('aria-disabled') === 'true' || el.disabled) rec.dis = true
        if (el.getAttribute('contenteditable') !== null && el.textContent) rec.val = clip(el.textContent, 60)
      }
      const exp = el.getAttribute('aria-expanded')
      if (exp === 'true') rec.exp = true
      else if (exp === 'false') rec.exp = false
      if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current') === 'page' || el.getAttribute('aria-pressed') === 'true') rec.sel = true
      if (document.activeElement === el) rec.foc = true
      items.push(rec)
      return rec
    }

    const visit = (node, inInteractive) => {
      if (nodes++ > maxNodes) { truncated = true; return }
      if (node.nodeType === 3) {
        if (inInteractive) return
        const v = node.nodeValue
        if (v && v.trim()) buf += v
        return
      }
      if (node.nodeType !== 1) return
      const el = node
      const tag = el.tagName
      if (SKIP.has(tag) || isOwn(el)) return
      if (!visible(el)) return
      if (el.getAttribute('aria-hidden') === 'true' && !el.matches('input,button,a,select,textarea')) return
      const block = BLOCK.has(tag)
      if (block) flush()
      const style = getComputedStyle(el)
      if (style.display === 'none') return
      const r = el.getBoundingClientRect()
      if (block || bufY === 0) { bufY = r.top; bufV = inView(r) }

      if (tag === 'IFRAME' || tag === 'FRAME') {
        if (r.width > 30 && r.height > 30) {
          let src = ''
          try { src = el.getAttribute('src') || '' } catch (e) { src = '' }
          items.push({ k: 'f', i: uidOf(el), src: clip(src, 80), n: clip(el.getAttribute('title') || el.getAttribute('name') || '', 50), x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), v: inView(r) })
        }
        return
      }

      const lm = LANDMARK_TAG[tag] || (LANDMARK_ROLE.has((el.getAttribute('role') || '').toLowerCase()) ? el.getAttribute('role').toLowerCase() : '')
      if (lm) {
        flush()
        const lbl = clip(el.getAttribute('aria-label') || '', 40)
        items.push({ k: 'g', n: lm + (lbl ? ' "' + lbl + '"' : ''), y: Math.round(r.top), v: inView(r) })
        if ((tag === 'DIALOG' && el.open) || el.getAttribute('aria-modal') === 'true' || lm === 'alertdialog') modal = true
      }

      if (/^H[1-6]$/.test(tag) || (el.getAttribute('role') === 'heading')) {
        flush()
        headLevel = /^H[1-6]$/.test(tag) ? Number(tag[1]) : Number(el.getAttribute('aria-level')) || 2
        bufY = r.top
        bufV = inView(r)
      }

      let info = roleOf(el)
      let native = !!info
      if (!info) {
        const parentPointer = el.parentElement ? getComputedStyle(el.parentElement).cursor === 'pointer' : false
        const h = inInteractive ? null : heuristicRole(el, style, parentPointer)
        if (h) info = { role: h, native: false }
      }
      if (info && inInteractive && !native) info = null
      if (info && !native && scrollable(el, style)) info = null

      let emitted = false
      if (info) {
        const tiny = r.width < 2 || r.height < 2
        const checkable = el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file')
        const shown = !tiny || checkable
        const vis = inView(r)
        const blocked = vis && shown && !checkable && covered(el, r)
        if (shown && !blocked) {
          if (bufV || buf) flush()
          emit(el, info, r, style)
          emitted = true
        } else if (blocked) return
      } else if (scrollable(el, style) && r.width > 120 && r.height > 80) {
        flush()
        const rec = emit(el, { role: 'scrollable' }, r, style)
        rec.n = ''
        rec.a = hintOf(el)
        rec.sy = Math.round(el.scrollTop)
        rec.sh = Math.round(el.scrollHeight)
        rec.ch = Math.round(el.clientHeight)
      }

      const childInteractive = inInteractive || emitted || (tag === 'LABEL' && !!el.control)
      if (el.shadowRoot) for (let c = el.shadowRoot.firstChild; c; c = c.nextSibling) visit(c, childInteractive)
      for (let c = el.firstChild; c; c = c.nextSibling) visit(c, childInteractive)
      if (block || headLevel) flush()
    }
    visit(document.body || document.documentElement, false)
    flush()

    let focus = -1
    let a = document.activeElement
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement
    if (a && uids.has(a)) focus = uids.get(a)
    return {
      url: location.href,
      title: clip(document.title, 120),
      vw, vh,
      sx: Math.round(scrollX), sy: Math.round(scrollY),
      sw: Math.max(document.documentElement.scrollWidth, vw),
      sh: Math.max(document.documentElement.scrollHeight, vh),
      items, focus, modal, truncated,
      ready: document.readyState,
    }
  }

  const resolve = (i) => lookup(i)
  const rectOf = (i) => {
    const el = lookup(i)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height }
  }

  // ---- agent cursor, glow and ripple: ordinary DOM so rrweb replays them ----
  let agent = null
  const mk = (tag, css) => { const e = document.createElement(tag); e.style.cssText = css; return e }
  const ensureAgent = () => {
    if (agent && agent.root.isConnected) return agent
    const root = mk('div', 'all:initial;position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483646;pointer-events:none;overflow:hidden;')
    root.id = AGENT_ID
    const glow = mk('div', 'all:initial;position:fixed;box-sizing:border-box;border:2px solid #818cf8;border-radius:8px;background:rgba(129,140,248,.10);box-shadow:0 0 0 4px rgba(129,140,248,.22),0 0 28px rgba(99,102,241,.55);opacity:0;transition:opacity .18s ease,left .28s cubic-bezier(.2,.8,.2,1),top .28s cubic-bezier(.2,.8,.2,1),width .28s cubic-bezier(.2,.8,.2,1),height .28s cubic-bezier(.2,.8,.2,1);pointer-events:none;')
    const tagEl = mk('div', 'all:initial;position:fixed;font:600 11px/1 ui-sans-serif,system-ui,sans-serif;color:#fff;background:linear-gradient(135deg,#6366f1,#06b6d4);padding:4px 8px;border-radius:999px;white-space:nowrap;opacity:0;transition:opacity .18s ease,left .28s cubic-bezier(.2,.8,.2,1),top .28s cubic-bezier(.2,.8,.2,1);box-shadow:0 4px 14px rgba(99,102,241,.45);pointer-events:none;')
    const cur = mk('div', 'all:initial;position:fixed;left:0;top:0;width:22px;height:22px;opacity:0;transform:translate(-100px,-100px);transition:transform .32s cubic-bezier(.2,.8,.2,1),opacity .18s ease;pointer-events:none;filter:drop-shadow(0 3px 6px rgba(15,23,42,.45));')
    const NS = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('width', '22'); svg.setAttribute('height', '22'); svg.setAttribute('viewBox', '0 0 24 24')
    const defs = document.createElementNS(NS, 'defs')
    const grad = document.createElementNS(NS, 'linearGradient')
    grad.setAttribute('id', '__ta_g'); grad.setAttribute('x1', '0'); grad.setAttribute('y1', '0'); grad.setAttribute('x2', '1'); grad.setAttribute('y2', '1')
    const s1 = document.createElementNS(NS, 'stop'); s1.setAttribute('offset', '0'); s1.setAttribute('stop-color', '#6366f1')
    const s2 = document.createElementNS(NS, 'stop'); s2.setAttribute('offset', '1'); s2.setAttribute('stop-color', '#06b6d4')
    grad.appendChild(s1); grad.appendChild(s2); defs.appendChild(grad); svg.appendChild(defs)
    const path = document.createElementNS(NS, 'path')
    path.setAttribute('d', 'M3 2l7.5 19 2.6-7.9L21 10.5z'); path.setAttribute('fill', 'url(#__ta_g)'); path.setAttribute('stroke', '#fff'); path.setAttribute('stroke-width', '1.6'); path.setAttribute('stroke-linejoin', 'round')
    svg.appendChild(path); cur.appendChild(svg)
    root.appendChild(glow); root.appendChild(tagEl); root.appendChild(cur)
    ;(document.body || document.documentElement).appendChild(root)
    agent = { root, glow, tagEl, cur, hideTimer: 0 }
    return agent
  }
  const pointer = (x, y, box, label) => {
    const a = ensureAgent()
    clearTimeout(a.hideTimer)
    a.cur.style.opacity = '1'
    a.cur.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)'
    if (box) {
      const pad = 3
      a.glow.style.left = Math.round(box.x - pad) + 'px'
      a.glow.style.top = Math.round(box.y - pad) + 'px'
      a.glow.style.width = Math.round(box.w + pad * 2) + 'px'
      a.glow.style.height = Math.round(box.h + pad * 2) + 'px'
      a.glow.style.opacity = '1'
    } else a.glow.style.opacity = '0'
    if (label) {
      a.tagEl.textContent = label
      a.tagEl.style.left = Math.round(Math.max(4, (box ? box.x : x) - 2)) + 'px'
      a.tagEl.style.top = Math.round(Math.max(4, (box ? box.y : y) - 26)) + 'px'
      a.tagEl.style.opacity = '1'
    } else a.tagEl.style.opacity = '0'
    a.hideTimer = setTimeout(hideAgent, 2600)
  }
  const ripple = (x, y) => {
    const a = ensureAgent()
    const ring = mk('div', 'all:initial;position:fixed;left:' + Math.round(x - 16) + 'px;top:' + Math.round(y - 16) + 'px;width:32px;height:32px;box-sizing:border-box;border:2px solid #22d3ee;border-radius:50%;opacity:.9;transform:scale(.3);transition:transform .5s ease-out,opacity .5s ease-out;pointer-events:none;')
    a.root.appendChild(ring)
    requestAnimationFrame(() => requestAnimationFrame(() => { ring.style.transform = 'scale(1.7)'; ring.style.opacity = '0' }))
    setTimeout(() => ring.remove(), 700)
  }
  const hideAgent = () => {
    if (!agent) return
    agent.glow.style.opacity = '0'
    agent.tagEl.style.opacity = '0'
    agent.cur.style.opacity = '0'
  }

  // ---- Set-of-Marks and grid, painted on a canvas that rrweb never records ----
  const COLORS = { link: '#2563eb', button: '#16a34a', textbox: '#ea580c', searchbox: '#ea580c', spinbutton: '#ea580c', combobox: '#9333ea', checkbox: '#db2777', radio: '#db2777', switch: '#db2777', scrollable: '#64748b', file: '#ea580c', slider: '#ea580c' }
  const clearMarks = () => { const c = document.getElementById(MARKS_ID); if (c) c.remove() }
  const drawMarks = (spec) => {
    clearMarks()
    const dpr = Math.max(1, devicePixelRatio || 1)
    const cv = document.createElement('canvas')
    cv.id = MARKS_ID
    cv.className = 'rr-block'
    cv.width = Math.round(innerWidth * dpr)
    cv.height = Math.round(innerHeight * dpr)
    cv.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647;pointer-events:none;'
    const g = cv.getContext('2d')
    g.scale(dpr, dpr)
    const pill = (text, x, y, color, font) => {
      g.font = font
      const w = Math.ceil(g.measureText(text).width) + 8
      const h = 15
      g.fillStyle = color
      g.beginPath()
      if (g.roundRect) g.roundRect(x, y, w, h, 4); else g.rect(x, y, w, h)
      g.fill()
      g.fillStyle = '#fff'
      g.textBaseline = 'middle'
      g.fillText(text, x + 4, y + h / 2 + 0.5)
      return { x, y, w, h }
    }
    if (spec.grid) {
      const gr = spec.grid
      g.lineWidth = 1
      g.setLineDash([4, 4])
      for (let c = 1; c < gr.cols; c++) {
        const x = Math.round(c * gr.cw) + 0.5
        g.strokeStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, gr.h); g.stroke()
        g.strokeStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.moveTo(x + 1, 0); g.lineTo(x + 1, gr.h); g.stroke()
      }
      for (let r = 1; r < gr.rows; r++) {
        const y = Math.round(r * gr.ch) + 0.5
        g.strokeStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.moveTo(0, y); g.lineTo(gr.w, y); g.stroke()
        g.strokeStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.moveTo(0, y + 1); g.lineTo(gr.w, y + 1); g.stroke()
      }
      g.setLineDash([])
      for (let r = 0; r < gr.rows; r++) for (let c = 0; c < gr.cols; c++) {
        const t = String.fromCharCode(65 + c) + (r + 1)
        g.font = '600 10px ui-monospace,Menlo,Consolas,monospace'
        g.fillStyle = 'rgba(15,23,42,.72)'
        const w = Math.ceil(g.measureText(t).width) + 6
        g.fillRect(Math.round(c * gr.cw) + 1, Math.round(r * gr.ch) + 1, w, 13)
        g.fillStyle = '#e2e8f0'
        g.textBaseline = 'middle'
        g.fillText(t, Math.round(c * gr.cw) + 4, Math.round(r * gr.ch) + 7.5)
      }
    }
    const placed = []
    const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
    for (const m of spec.marks || []) {
      const color = COLORS[m.r] || '#0891b2'
      g.lineWidth = 2
      g.strokeStyle = color
      g.fillStyle = color + '14'
      g.beginPath()
      if (g.roundRect) g.roundRect(m.x, m.y, m.w, m.h, 3); else g.rect(m.x, m.y, m.w, m.h)
      g.fill(); g.stroke()
      const label = String(m.i)
      g.font = '700 11px ui-monospace,Menlo,Consolas,monospace'
      const lw = Math.ceil(g.measureText(label).width) + 8
      const spots = [
        { x: m.x, y: m.y - 15 }, { x: m.x, y: m.y + m.h }, { x: m.x + m.w - lw, y: m.y - 15 },
        { x: m.x, y: m.y }, { x: m.x + m.w - lw, y: m.y + m.h }, { x: m.x + lw + 2, y: m.y - 15 },
      ]
      let spot = spots[0]
      for (const s of spots) {
        const box = { x: s.x, y: Math.min(innerHeight - 15, Math.max(0, s.y)), w: lw, h: 15 }
        if (!placed.some((p) => hit(p, box))) { spot = { x: s.x, y: box.y }; break }
      }
      const box = pill(label, Math.max(0, spot.x), Math.min(innerHeight - 15, Math.max(0, spot.y)), color, '700 11px ui-monospace,Menlo,Consolas,monospace')
      placed.push(box)
    }
    ;(document.documentElement).appendChild(cv)
  }

  // ---- reading ----
  const md = (root, maxChars) => {
    const out = []
    let len = 0
    const push = (s) => { if (len < maxChars) { out.push(s); len += s.length } }
    const inline = (el) => {
      let s = ''
      for (const c of el.childNodes) {
        if (c.nodeType === 3) s += c.nodeValue.replace(/\s+/g, ' ')
        else if (c.nodeType === 1 && !SKIP.has(c.tagName) && !isOwn(c) && visible(c)) {
          const t = c.tagName
          if (t === 'A') { const h = shortHref(c.getAttribute('href')); const txt = inline(c).trim(); s += txt ? (h && h !== 'js' && !h.startsWith('#') ? '[' + txt + '](' + h + ')' : txt) : '' }
          else if (t === 'IMG') { const alt = c.getAttribute('alt'); if (alt) s += '![' + clip(alt, 60) + ']' }
          else if (t === 'BR') s += '\n'
          else if (t === 'CODE') s += '` + '`' + String.raw`' + inline(c) + '` + '`' + String.raw`'
          else if (t === 'STRONG' || t === 'B') { const x = inline(c).trim(); s += x ? '**' + x + '**' : '' }
          else if (t === 'EM' || t === 'I') { const x = inline(c).trim(); s += x ? '_' + x + '_' : '' }
          else if (BLOCK.has(t)) s += ' ' + inline(c) + ' '
          else s += inline(c)
        }
      }
      return s.replace(/[ \t]+/g, ' ')
    }
    const block = (el, depth) => {
      if (len >= maxChars) return
      if (el.nodeType !== 1 || SKIP.has(el.tagName) || isOwn(el) || !visible(el)) return
      const t = el.tagName
      if (/^H[1-6]$/.test(t)) { const x = inline(el).trim(); if (x) push('\n' + '#'.repeat(Number(t[1])) + ' ' + x + '\n'); return }
      if (t === 'P' || t === 'BLOCKQUOTE' || t === 'FIGCAPTION' || t === 'DT' || t === 'DD' || t === 'SUMMARY') { const x = inline(el).trim(); if (x) push((t === 'BLOCKQUOTE' ? '> ' : '') + x + '\n'); return }
      if (t === 'PRE') { push('\n' + '` + '```' + String.raw`' + '\n' + (el.innerText || el.textContent || '').replace(/\n+$/, '') + '\n' + '` + '```' + String.raw`' + '\n'); return }
      if (t === 'LI') { const x = inline(el).trim(); if (x) push('  '.repeat(depth) + '- ' + x + '\n'); for (const c of el.children) if (c.tagName === 'UL' || c.tagName === 'OL') block(c, depth + 1); return }
      if (t === 'UL' || t === 'OL') { for (const c of el.children) block(c, depth); return }
      if (t === 'TABLE') {
        const rows = Array.prototype.slice.call(el.rows || []).slice(0, 40)
        rows.forEach((tr, ri) => {
          const cells = Array.prototype.slice.call(tr.cells).map((c) => clip(c.innerText || c.textContent, 60).replace(/\|/g, '/'))
          push('| ' + cells.join(' | ') + ' |\n')
          if (ri === 0) push('|' + cells.map(() => '---').join('|') + '|\n')
        })
        return
      }
      let direct = ''
      for (const c of el.childNodes) if (c.nodeType === 3) direct += c.nodeValue
      const hasBlockChild = Array.prototype.some.call(el.children, (c) => BLOCK.has(c.tagName) || c.tagName === 'TABLE')
      if (!hasBlockChild) { const x = inline(el).trim(); if (x) push(x + '\n'); return }
      if (direct.trim()) push(direct.replace(/\s+/g, ' ').trim() + '\n')
      for (const c of el.children) block(c, depth)
    }
    block(root, 0)
    return out.join('').replace(/\n{3,}/g, '\n\n').trim()
  }
  const markdown = (i, full, maxChars) => {
    let root = i > 0 ? lookup(i) : null
    if (!root) {
      root = document.body
      if (!full) {
        const cands = Array.prototype.slice.call(document.querySelectorAll('main,article,[role=main]')).filter(visible)
        cands.sort((a, b) => (b.innerText || '').length - (a.innerText || '').length)
        if (cands[0] && (cands[0].innerText || '').length > 200) root = cands[0]
      }
    }
    return { title: clip(document.title, 120), url: location.href, text: md(root, maxChars || 30000) }
  }

  const quiet = (quietMs, maxMs) => new Promise((done) => {
    let t = 0
    let finished = false
    const finish = () => { if (finished) return; finished = true; mo.disconnect(); clearTimeout(t); clearTimeout(cap); done(true) }
    const foreign = (recs) => recs.some((r) => { const n = r.target.nodeType === 1 ? r.target : r.target.parentElement; return !(n && n.closest && n.closest('#' + AGENT_ID + ',#' + MARKS_ID)) })
    const mo = new MutationObserver((recs) => { if (foreign(recs)) { clearTimeout(t); t = setTimeout(finish, quietMs) } })
    mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
    t = setTimeout(finish, quietMs)
    const cap = setTimeout(finish, maxMs)
  })

  const scrollBy = (i, dx, dy) => {
    const el = i > 0 ? lookup(i) : null
    if (el && el.scrollBy) { el.scrollBy({ left: dx, top: dy, behavior: 'instant' }); return { x: el.scrollLeft, y: el.scrollTop, sh: el.scrollHeight, ch: el.clientHeight } }
    window.scrollBy({ left: dx, top: dy, behavior: 'instant' })
    return { x: scrollX, y: scrollY, sh: document.documentElement.scrollHeight, ch: innerHeight }
  }

  window.__ta = { snapshot, resolve, rectOf, pointer, ripple, hideAgent, drawMarks, clearMarks, markdown, quiet, scrollBy }
})()`
