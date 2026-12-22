/**
 * The live-view page: one self-contained HTML document. It mirrors the agent's
 * page with rrweb's live player, follows the agent's actions on a timeline, and
 * switches to a scrubbable replay of everything retained. Written without
 * template literals in the browser script, so it can sit inside one TS string.
 * @module @eddym06/traceagent-tool-browser/src/viewer-page
 */

/** Inputs the server bakes into the page. */
export interface ViewerConfig {
  /** Path prefix of this session's routes. */
  readonly base: string
  /** Path prefix of the shared player assets. */
  readonly assets: string
  /** File names of the player's script and stylesheet under {@link assets}. */
  readonly playerScript: string
  readonly playerStyle: string
  readonly theme: 'dark' | 'light' | 'auto'
  /** Language of the page's own text; English when absent. */
  readonly lang?: ViewerLang
}

/** Languages the page's text is written in. */
export type ViewerLang = 'en' | 'es' | 'zh'

const EN = {
  live: 'Live', replay: 'Replay', closed: 'Closed', reconnecting: 'Reconnecting', backToLive: 'Back to live',
  following: 'Following the agent', inspecting: 'Inspecting another tab', watching: 'Watching a recorded moment',
  clickToControl: 'Click the page to take over. The agent pauses while you do.',
  takenTitle: 'You are controlling the browser', giveBack: 'Give back to the agent',
  followAgent: 'Follow agent', waiting: 'Waiting for the agent', activity: 'Activity',
  none: 'Nothing yet. Actions the agent takes in the browser are listed here.',
  empty: 'The agent browser is idle. Pages the agent opens appear here, live.',
  working: 'Working', needsChoice: 'Needs a choice', noChange: 'No change', failed: 'Failed', done: 'Done',
  replayAfter: 'Replay is available after the first page loads', replayFailed: 'Replay could not load. Try again.',
  back: 'Back', forward: 'Forward', reload: 'Reload', pickElement: 'Select element',
  pickHint: 'Click any element on the page to explain or ask for a change.',
  commentPlaceholder: 'What should the agent change or explain about this element?',
  sendComment: 'Send to agent', cancel: 'Cancel', elementEmpty: 'No element found at that spot.',
}

/** Text of the address-bar actions added after the first three languages shipped; `zh` falls back to English. */
const EXTRA = {
  en: { copyUrl: 'Copy address', copied: 'Copied', openExternal: 'Open in your browser', activityToggle: 'Agent activity' },
  es: { copyUrl: 'Copiar dirección', copied: 'Copiado', openExternal: 'Abrir en tu navegador', activityToggle: 'Actividad del agente' },
}

/** The page's text per language; every language lists every key. */
export const VIEWER_STRINGS: Record<ViewerLang, typeof EN & typeof EXTRA.en> = {
  en: { ...EN, ...EXTRA.en },
  es: {
    ...EXTRA.es,
    live: 'En vivo', replay: 'Repetición', closed: 'Cerrado', reconnecting: 'Reconectando', backToLive: 'Volver al directo',
    following: 'Siguiendo al agente', inspecting: 'Viendo otra pestaña', watching: 'Viendo un momento grabado',
    clickToControl: 'Haz clic en la página para tomar el control. El agente se pausa mientras tanto.',
    takenTitle: 'Estás controlando el navegador', giveBack: 'Devolver al agente',
    followAgent: 'Seguir al agente', waiting: 'Esperando al agente', activity: 'Actividad',
    none: 'Todavía nada. Las acciones del agente en el navegador aparecen aquí.',
    empty: 'El navegador del agente está inactivo. Las páginas que abra aparecen aquí, en vivo.',
    working: 'Trabajando', needsChoice: 'Requiere una decisión', noChange: 'Sin cambios', failed: 'Falló', done: 'Hecho',
    replayAfter: 'La repetición está disponible tras cargar la primera página', replayFailed: 'No se pudo cargar la repetición. Inténtalo de nuevo.',
    back: 'Atrás', forward: 'Adelante', reload: 'Recargar', pickElement: 'Seleccionar elemento',
    pickHint: 'Haz clic en cualquier elemento de la página para comentarlo o pedir un cambio.',
    commentPlaceholder: '¿Qué quieres que el agente modifique o explique de este elemento?',
    sendComment: 'Enviar al agente', cancel: 'Cancelar', elementEmpty: 'No se encontró ningún elemento ahí.',
  },
  zh: {
    ...EXTRA.en,
    live: '实时', replay: '回放', closed: '已关闭', reconnecting: '重新连接中', backToLive: '回到实时',
    following: '正在跟随智能体', inspecting: '正在查看其他标签页', watching: '正在查看录制的片段',
    clickToControl: '点击页面即可接管，接管期间智能体会暂停。',
    takenTitle: '你正在控制浏览器', giveBack: '交还给智能体',
    followAgent: '跟随智能体', waiting: '等待智能体', activity: '活动',
    none: '暂无内容。智能体在浏览器中的操作会列在这里。',
    empty: '智能体浏览器空闲。智能体打开的页面会实时显示在这里。',
    working: '进行中', needsChoice: '需要选择', noChange: '无变化', failed: '失败', done: '完成',
    replayAfter: '首个页面加载后即可回放', replayFailed: '无法加载回放，请重试。',
    back: '后退', forward: '前进', reload: '刷新', pickElement: '选择元素',
    pickHint: '点击页面上的任意元素以向智能体提问或请求修改。',
    commentPlaceholder: '希望智能体修改或解释这个元素的什么内容？',
    sendComment: '发送给智能体', cancel: '取消', elementEmpty: '该位置未找到元素。',
  },
}

/**
 * Pick the page language from a request's `lang` query value or `Accept-Language` header.
 * @param query - the `lang` query parameter, if any.
 * @param header - the `Accept-Language` header, if any.
 * @returns a supported language; English when nothing matches.
 */
export function pickViewerLang(query: string | null | undefined, header: string | undefined): ViewerLang {
  for (const tag of [query ?? '', ...(header ?? '').split(',').map(part => part.split(';')[0] ?? '')]) {
    const base = tag.trim().toLowerCase().split('-')[0]
    if (base === 'es' || base === 'zh' || base === 'en') return base
  }
  return 'en'
}

const CSS = String.raw`
:root{
  --bg:#f5f6f7;--panel:#ffffff;--raised:#f9fafb;--line:rgba(15,17,21,.08);--line2:rgba(15,17,21,.14);
  --text:#0f1115;--dim:#5d636c;--faint:#979da6;--accent:#2563eb;--accent2:#0891b2;--ok:#16a34a;--bad:#dc2626;--warn:#d97706;
  --stage:#e9ecf2;--shadow:0 1px 2px rgba(15,17,21,.06),0 8px 24px rgba(15,17,21,.08);color-scheme:light;
}
:root[data-theme=dark]{
  --bg:#151517;--panel:#1b1b1c;--raised:#222225;--line:rgba(255,255,255,.07);--line2:rgba(255,255,255,.14);
  --text:#f9fafb;--dim:#b4bac3;--faint:#7c828c;--accent:#60a5fa;--accent2:#22d3ee;--ok:#4ade80;--bad:#f87171;--warn:#fbbf24;
  --stage:#0d0d0f;--shadow:0 1px 2px rgba(0,0,0,.4),0 10px 30px rgba(0,0,0,.45);color-scheme:dark;
}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{background:var(--bg);color:var(--text);font:13px/1.4 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow:hidden}
.app{display:flex;flex-direction:column;height:100%;min-width:0}
.top{display:flex;align-items:center;gap:8px;padding:8px 10px 0;min-width:0}
.badge{flex:none;display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px;border-radius:999px;background:var(--panel);border:1px solid var(--line);font-size:11px;font-weight:600;letter-spacing:.06em;color:var(--dim);text-transform:uppercase}
.badge i{width:7px;height:7px;border-radius:50%;background:var(--faint)}
.badge[data-state=live]{color:var(--text)}
.badge[data-state=live] i{background:var(--bad);box-shadow:0 0 0 0 rgba(220,38,38,.55);animation:pulse 1.6s infinite}
.badge[data-state=replay]{color:var(--accent)}
.badge[data-state=replay] i{background:var(--accent)}
@keyframes pulse{70%{box-shadow:0 0 0 7px rgba(220,38,38,0)}100%{box-shadow:0 0 0 0 rgba(220,38,38,0)}}
.tabs{flex:1;display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;min-width:0}
.tabs::-webkit-scrollbar{display:none}
.tab{flex:none;max-width:170px;display:flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:7px;color:var(--dim);background:transparent;border:1px solid transparent;cursor:pointer;font:inherit;white-space:nowrap}
.tab span{overflow:hidden;text-overflow:ellipsis}
.tab:hover{background:var(--panel)}
.tab[aria-selected=true]{color:var(--text);background:var(--panel);border-color:var(--line);box-shadow:0 -1px 0 var(--accent) inset}
.tab b{width:6px;height:6px;border-radius:50%;background:var(--faint);flex:none}
.tab[aria-selected=true] b{background:var(--accent)}
.mode{flex:none;height:24px;padding:0 10px;border-radius:7px;border:1px solid var(--line);background:var(--panel);color:var(--text);font:inherit;font-weight:600;font-size:12px;cursor:pointer}
.mode:hover{border-color:var(--line2)}
.bar{display:flex;align-items:center;gap:6px;margin:8px 10px 0;height:34px;padding:0 6px;border-radius:10px;background:var(--panel);border:1px solid var(--line);min-width:0;box-shadow:0 1px 3px rgba(0,0,0,.04)}
.nav-group{display:flex;align-items:center;gap:2px;flex:none}
.nav-btn{width:26px;height:26px;display:grid;place-items:center;border:0;border-radius:7px;background:transparent;color:var(--dim);cursor:pointer;padding:0;transition:background .15s ease,color .15s ease}
.nav-btn:hover:not(:disabled){background:var(--raised);color:var(--text)}
.nav-btn:active:not(:disabled){transform:scale(.94)}
.nav-btn[aria-pressed=true]{background:rgba(37,99,235,.14);color:var(--accent)}
:root[data-theme=dark] .nav-btn[aria-pressed=true]{background:rgba(96,165,250,.18)}
.url-pill{flex:1;min-width:0;display:flex;align-items:center;gap:7px;height:26px;padding:0 9px;border-radius:7px;background:var(--raised);border:1px solid var(--line)}
.url-pill svg{flex:none;color:var(--faint)}
.url{flex:1;min-width:0;font:12px ui-monospace,"SF Mono",Menlo,Consolas,monospace;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.url em{font-style:normal;color:var(--text)}
.spin{flex:none;width:12px;height:12px;border-radius:50%;border:2px solid var(--line2);border-top-color:var(--accent);opacity:0;animation:spin .7s linear infinite}
.bar[data-busy=true] .spin{opacity:1}
@keyframes spin{to{transform:rotate(360deg)}}
.stagewrap{margin:8px 10px 0;position:relative;border-radius:12px;background:var(--stage);border:1px solid var(--line);box-shadow:var(--shadow);overflow:auto;flex:1 1 auto;min-height:0;width:calc(100% - 20px);scrollbar-color:var(--line2) transparent}
.canvas{position:relative;min-width:100%;min-height:100%}
.pick-box{position:absolute;z-index:8;pointer-events:none;border:2px solid var(--accent);border-radius:4px;background:rgba(37,99,235,.12);box-shadow:0 0 0 1px rgba(255,255,255,.5);display:none}
.pick-popover{position:fixed;left:16px;right:16px;bottom:48px;z-index:20;display:none;flex-direction:column;gap:8px;padding:12px;border-radius:12px;background:var(--panel);border:1px solid var(--line2);box-shadow:0 16px 40px rgba(0,0,0,.28)}
.pick-popover[data-open=true]{display:flex}
.pick-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.pick-tag{font:600 11.5px ui-monospace,"SF Mono",Menlo,Consolas,monospace;color:var(--accent);background:rgba(37,99,235,.1);padding:2px 8px;border-radius:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.pick-input{width:100%;min-height:60px;resize:vertical;padding:8px 10px;border-radius:8px;border:1px solid var(--line2);background:var(--raised);color:var(--text);font:inherit;font-size:12.5px;line-height:1.45;outline:none}
.pick-input:focus{border-color:var(--accent)}
.pick-actions{display:flex;justify-content:flex-end;gap:8px}
.pick-cancel{height:28px;padding:0 11px;border-radius:7px;border:1px solid var(--line2);background:transparent;color:var(--dim);font:600 12px inherit;cursor:pointer}
.pick-send{height:28px;padding:0 12px;border-radius:7px;border:0;background:var(--accent);color:#fff;font:600 12px inherit;cursor:pointer}
.pick-send:disabled{opacity:.45;cursor:default}
.stage{position:absolute;left:0;top:0;transform-origin:0 0}
.stage:not(:empty){box-shadow:0 18px 48px rgba(0,0,0,.35)}
.stage .replayer-wrapper{box-shadow:none}
.stage iframe{border:0;background:#fff}
.empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;color:var(--faint);text-align:center;padding:16px;transition:opacity .25s}
.empty[hidden]{display:none}
.orbit{position:relative;width:54px;height:54px}
.orbit i{position:absolute;inset:0;border-radius:50%;border:1.5px solid var(--accent);opacity:0;animation:ring 2.6s ease-out infinite}
.orbit i:nth-child(2){animation-delay:.85s}.orbit i:nth-child(3){animation-delay:1.7s}
.orbit b{position:absolute;left:50%;top:50%;width:10px;height:10px;margin:-5px;border-radius:50%;background:linear-gradient(135deg,var(--accent),var(--accent2))}
@keyframes ring{0%{transform:scale(.25);opacity:.9}100%{transform:scale(1);opacity:0}}
.empty p{margin:0;max-width:240px;font-size:12px;color:var(--dim)}
.pill{margin:8px 10px 0;display:flex;align-items:center;gap:9px;height:32px;padding:0 12px;border-radius:9px;font:12px ui-monospace,"SF Mono",Menlo,Consolas,monospace;color:var(--text);background:var(--panel);border:1px solid var(--line);position:relative;overflow:hidden;min-width:0}
.pill .dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--faint)}
.pill .txt{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pill .ms{flex:none;color:var(--faint);font-size:11px}
.pill[data-run=true]{border-color:transparent;background:linear-gradient(var(--panel),var(--panel)) padding-box,linear-gradient(100deg,var(--accent),var(--accent2),var(--accent)) border-box;background-size:auto,200% 100%;animation:flow 1.4s linear infinite}
.pill[data-run=true] .dot{background:var(--accent)}
.pill[data-ok=false] .dot{background:var(--bad)}
.pill[data-ok=true] .dot{background:var(--ok)}
@keyframes flow{to{background-position:0 0,200% 0}}
.list{flex:1;min-height:0;overflow:auto;margin:8px 0 0;padding:0 10px 10px}
.list h4{margin:0 0 6px;font-size:10.5px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--faint)}
.row{display:flex;align-items:center;gap:9px;height:29px;padding:0 8px;border-radius:7px;cursor:pointer;color:var(--dim);min-width:0}
.row:hover{background:var(--panel)}
.row[data-latest=true]{color:var(--text);background:var(--panel);box-shadow:0 0 0 1px var(--line) inset}
.row svg{flex:none;color:var(--faint)}
.row[data-latest=true] svg{color:var(--accent)}
.row .lbl{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font:12px ui-monospace,"SF Mono",Menlo,Consolas,monospace}
.row .t{flex:none;font-size:11px;color:var(--faint);font-variant-numeric:tabular-nums}
.row .state{flex:none;font-size:10px;color:var(--faint)}
.row[data-state=running] .state,.row[data-state=waiting] .state{color:var(--accent)}
.row[data-state=error] .state{color:var(--bad)}
.row[data-state=unchanged] .state{color:var(--warn)}
.row[data-ok=false] .lbl{color:var(--bad)}
.none{padding:10px 8px;color:var(--faint);font-size:12px}
.ctl{margin:8px 10px 0;display:none;align-items:center;gap:8px;padding:0 4px;height:34px}
body[data-mode=replay] .ctl{display:flex}
.btn{flex:none;width:28px;height:28px;display:grid;place-items:center;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--text);cursor:pointer}
.btn:hover{border-color:var(--line2)}
.scrub{position:relative;flex:1;height:28px;min-width:0}
.scrub input{position:absolute;inset:0;width:100%;margin:0;background:transparent;-webkit-appearance:none;appearance:none;z-index:2;cursor:pointer}
.scrub input::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:var(--line2)}
.scrub input::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;margin-top:-4px;border-radius:50%;background:var(--accent);border:2px solid var(--panel);box-shadow:0 0 0 1px var(--accent)}
.ticks{position:absolute;left:6px;right:6px;top:4px;height:8px;z-index:1;pointer-events:none}
.ticks i{position:absolute;top:0;width:2px;height:8px;margin-left:-1px;border-radius:1px;background:var(--faint);opacity:.7}
.ticks i[data-ok=false]{background:var(--bad);opacity:1}
.time{flex:none;font:11px ui-monospace,Menlo,Consolas,monospace;color:var(--faint);min-width:64px;text-align:right}
.speed{flex:none;height:28px;padding:0 9px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--dim);font:600 11px ui-monospace,Menlo,Consolas,monospace;cursor:pointer}
.speed[aria-pressed=true]{color:var(--accent);border-color:var(--accent)}
.golive{flex:none;height:28px;padding:0 11px;border-radius:999px;border:0;background:linear-gradient(135deg,var(--accent),var(--accent2));color:#fff;font:600 12px inherit;font-family:inherit;cursor:pointer}
.replayer-mouse,.replayer-mouse-tail{display:none!important}
.app{background:radial-gradient(ellipse 90% 40% at 52% -10%,rgba(37,99,235,.09),transparent 75%),var(--bg)}
.top{padding-top:10px}
.badge{border-color:var(--line2);box-shadow:0 1px 3px rgba(0,0,0,.035)}
.badge[data-state=live]{color:var(--accent)}
.badge[data-state=live] i{background:var(--accent);animation:pulse 2.4s ease-out infinite}
.badge[data-state=ended]{color:var(--dim)}
.badge[data-state=ended] i{background:currentColor;animation:none;box-shadow:none}
.badge[data-state=offline]{color:var(--warn)}
.badge[data-state=offline] i{background:var(--warn)}
.tab,.mode,.btn,.speed,.golive,.zoom button,.follow,.row,.open{
  transition:background .18s ease,border-color .18s ease,color .18s ease,transform .18s ease,box-shadow .18s ease
}
.tab:hover,.mode:hover,.btn:hover,.speed:hover,.zoom button:hover,.follow:hover{
  transform:translateY(-1px);box-shadow:0 2px 8px rgba(0,0,0,.08)
}
.tab[aria-selected=true]{box-shadow:0 -2px 0 var(--accent) inset,0 2px 8px rgba(0,0,0,.05)}
.tab[data-agent=true]:not([aria-selected=true]) b{background:var(--ok)}
.bar{box-shadow:0 2px 10px rgba(0,0,0,.025)}
.stagewrap{border-radius:12px;transition:box-shadow .3s ease;border-color:var(--line2)}
.stagewrap[data-active=true]{box-shadow:var(--shadow),0 0 0 1px rgba(37,99,235,.14),0 0 28px rgba(37,99,235,.09)}
.toolbar{display:flex;align-items:center;gap:8px;margin:6px 10px 8px;min-height:28px;color:var(--faint);font-size:11.5px;flex:none}
.toolbar .hint{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.follow{border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--accent);
  font-size:11px;font-weight:600;font-family:inherit;padding:3px 8px;cursor:pointer}
.follow[hidden]{display:none}
.touch{position:absolute;inset:0;z-index:6;display:none;cursor:default;touch-action:none;outline:none}
body[data-drive=true] .touch{display:block}
body[data-control=true] .touch{outline:2px solid var(--accent);outline-offset:-2px;cursor:crosshair}
body[data-pick=true] .touch{display:block;cursor:crosshair;outline:2px dashed var(--accent);outline-offset:-2px}
.list{display:none}
.banner{display:none;align-items:center;gap:10px;margin:6px 10px 0;padding:6px 6px 6px 12px;border-radius:8px;
  background:var(--accent);color:#fff;font-weight:600;font-size:12px}
.banner span{flex:1;min-width:0}
.banner button{border:0;border-radius:6px;background:#fff;color:#0f1115;font:inherit;font-size:12px;font-weight:600;padding:4px 10px;cursor:pointer;flex:none}
body[data-control=true] .banner{display:flex}
body[data-control=true] .toolbar .hint{display:none}
.zoom{display:flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--line);
  border-radius:8px;background:var(--panel);flex:none}
.zoom button{border:0;border-radius:6px;background:transparent;color:var(--dim);
  font-size:12px;font-weight:600;font-family:inherit;min-width:23px;height:20px;cursor:pointer}
.zoom button:hover{background:var(--raised);color:var(--text)}
.zoom .value{min-width:39px;text-align:center;color:var(--dim);font-variant-numeric:tabular-nums;font-size:10px}
.pill{border-radius:10px;box-shadow:0 2px 9px rgba(0,0,0,.025)}
.pill[data-run=true]{animation:flow 3s linear infinite}
.list{scrollbar-color:var(--line2) transparent}
.list h4{margin-top:3px;font-size:11px;letter-spacing:.07em}
.row{height:34px;border-left:2px solid transparent}
.row:hover{background:var(--panel);transform:translateX(2px)}
.row[data-latest=true]{border-left-color:var(--accent)}
.row[data-state=error]{border-left-color:var(--bad)}
.row{width:100%;border-top:0;border-right:0;border-bottom:0;background:transparent;
  text-align:left;font:inherit}
.row .lbl{font-size:11.5px}
.row .state{font-weight:600}
.none{line-height:1.5}
button:focus-visible,.row:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(max-width:460px){
  .top{gap:5px;padding-inline:8px}
  .bar,.stagewrap,.toolbar,.pill{margin-left:8px;margin-right:8px}
  .stagewrap{width:calc(100% - 16px)}
  .tabs{gap:2px}
  .tab{max-width:100px;padding:0 7px}
  .mode{padding:0 7px}
  .ctl{gap:5px;margin-inline:8px}
  .speed[data-s="4"]{display:none}
  .row .t{display:none}
}
/* Chrome of a modern browser: a soft tab strip, a floating address bar with a load line, and the agent's
   current action floating over the page instead of sitting in a separate row. */
.app{position:relative;background:radial-gradient(ellipse 80% 46% at 50% -14%,color-mix(in srgb,var(--accent) 15%,transparent),transparent 72%),var(--bg)}
.top{padding:10px 12px 0;gap:10px}
.badge{height:24px;padding:0 11px;background:color-mix(in srgb,var(--panel) 80%,transparent);backdrop-filter:blur(10px);border-color:var(--line2)}
.tabs{gap:6px}
.tab{height:28px;padding:0 12px 0 6px;border-radius:9px;gap:7px;font-size:12px;border-color:transparent}
.tab[aria-selected=true]{background:color-mix(in srgb,var(--panel) 92%,transparent);border-color:var(--line2);box-shadow:0 6px 18px -10px rgba(0,0,0,.5)}
.tab b{width:17px;height:17px;border-radius:6px;display:grid;place-items:center;background:var(--raised);color:var(--dim);font:700 9.5px/1 inherit;font-family:inherit;text-transform:uppercase}
.tab[aria-selected=true] b{background:linear-gradient(135deg,var(--accent),var(--accent2));color:#fff}
.tab[data-agent=true]:not([aria-selected=true]) b{box-shadow:0 0 0 1.5px var(--ok)}
.mode{height:26px;padding:0 12px;border-radius:999px;background:color-mix(in srgb,var(--panel) 80%,transparent);border-color:var(--line2)}
.bar{position:relative;height:42px;margin:10px 12px 0;padding:0 8px;gap:4px;border-radius:15px;background:color-mix(in srgb,var(--panel) 86%,transparent);backdrop-filter:blur(14px);border-color:var(--line2);box-shadow:inset 0 1px 0 rgba(255,255,255,.05),0 14px 34px -18px rgba(0,0,0,.55)}
.nav-btn{width:30px;height:30px;border-radius:10px}
.sep{flex:none;width:1px;height:18px;margin:0 4px;background:var(--line2)}
.url-pill{height:30px;padding:0 12px;border-radius:999px;background:color-mix(in srgb,var(--raised) 92%,transparent);border-color:var(--line);transition:border-color .18s ease,box-shadow .18s ease}
.url-pill:hover{border-color:var(--line2)}
.bar[data-busy=true] .url-pill{border-color:color-mix(in srgb,var(--accent) 45%,transparent)}
.spin{display:none}
.bar::after{content:'';position:absolute;left:16px;right:16px;bottom:-1px;height:2px;border-radius:2px;opacity:0;background:linear-gradient(90deg,transparent,var(--accent),var(--accent2),transparent) -60% 0/50% 100% no-repeat;transition:opacity .2s ease}
.bar[data-busy=true]::after{opacity:1;animation:loadline 1.1s ease-in-out infinite}
@keyframes loadline{to{background-position:160% 0}}
.stagehost{position:relative;flex:1 1 auto;min-height:0;display:flex;margin:10px 12px 0}
.stagehost .stagewrap{margin:0;width:100%;border-radius:15px}
.pill{position:absolute;left:50%;bottom:14px;z-index:12;margin:0;max-width:calc(100% - 28px);height:30px;padding:0 14px;border-radius:999px;transform:translateX(-50%);background-color:color-mix(in srgb,var(--panel) 84%,transparent);backdrop-filter:blur(12px);box-shadow:0 12px 30px -10px rgba(0,0,0,.55);animation:pillin .24s cubic-bezier(.16,1,.3,1)}
.pill[data-run=true]{animation:pillin .24s cubic-bezier(.16,1,.3,1),flow 3s linear infinite}
.pill[hidden]{display:none}
@keyframes pillin{from{opacity:0;transform:translate(-50%,8px) scale(.96)}}
.toolbar{margin:8px 14px 10px}
.zoom{border-radius:999px;padding:2px 3px}
body[data-activity=true] .list{display:block;position:absolute;left:12px;right:12px;bottom:56px;max-height:46%;z-index:18;margin:0;padding:10px;border-radius:15px;background:color-mix(in srgb,var(--panel) 95%,transparent);backdrop-filter:blur(16px);border:1px solid var(--line2);box-shadow:var(--shadow)}
.toast{position:absolute;left:50%;top:12px;z-index:30;transform:translateX(-50%);padding:5px 12px;border-radius:999px;font-size:11.5px;font-weight:600;color:var(--text);background:var(--panel);border:1px solid var(--line2);box-shadow:var(--shadow);opacity:0;pointer-events:none;transition:opacity .18s ease}
.toast[data-show=true]{opacity:1}
@media(prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;
    scroll-behavior:auto!important;transition-duration:.01ms!important}
}
`

const SCRIPT = String.raw`
(function () {
  var V = window.__V
  var $ = function (s) { return document.querySelector(s) }
  var ICONS = {
    browser_navigate: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 0c2.5 2.4 3.8 5.4 3.8 9s-1.3 6.6-3.8 9m0-18C9.5 5.4 8.2 8.4 8.2 12s1.3 6.6 3.8 9M3.5 9h17M3.5 15h17',
    browser_click: 'M5 3l13 6.5-5.5 1.8L10 17.5z',
    browser_type: 'M4 7h16v10H4zM7 11h.01M10 11h.01M13 11h.01M16 11h.01M8 14h8',
    browser_press: 'M4 7h16v10H4zM8 14h8',
    browser_scroll: 'M12 4v16m0-16l-4 4m4-4l4 4m-4 12l-4-4m4 4l4-4',
    browser_screenshot: 'M4 8h3l1.5-2h7L17 8h3v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    browser_extract: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
    browser_select: 'M5 8h14M5 12h14M5 16h9',
    browser_fill_form: 'M4 5h16v4H4zM4 11h16v4H4zM4 17h9',
    browser_tabs: 'M4 9l8-5 8 5-8 5zM4 14l8 5 8-5',
    browser_wait: 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
    browser_observe: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    browser_close: 'M6 6l12 12M18 6L6 18',
    browser_dialog: 'M4 5h16v12H8l-4 3zM8 10h8M8 13h5'
  }
  var st = { tab: '', cursor: 0, mode: 'live', ended: false, player: null, vp: { width: 1280, height: 800 }, actions: [], seen: {}, tabs: [], active: '', follow: true, zoom: 1, t0: 0, replay: null, raf: 0, speed: 1, busyUntil: 0, url: '', connected: true, lost: false, lastSync: 0 }

  function svg(tool) {
    var d = ICONS[tool] || ICONS.browser_click
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>'
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
  function hostOf(u) { try { var x = new URL(u); return x.host + (x.pathname === '/' ? '' : x.pathname) } catch (e) { return u || 'blank' } }
  function initialOf(t) { var s = String(t.title || hostOf(t.url) || '?').replace(/^www\./i, '').trim(); return (s.charAt(0) || '?').toUpperCase() }
  var toastTimer = 0, pillTimer = 0
  function toast(text) {
    var el = $('#toast')
    el.textContent = text
    el.setAttribute('data-show', 'true')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(function () { el.setAttribute('data-show', 'false') }, 1600)
  }
  function fmtMs(ms) { return ms < 1000 ? ms + 'ms' : (ms / 1000).toFixed(1) + 's' }
  function fmtClock(ms) { var s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2) }

  var theme = V.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : V.theme
  document.documentElement.setAttribute('data-theme', theme)
  window.addEventListener('message', function (e) { if (e.data && e.data.type === 'ta-theme') document.documentElement.setAttribute('data-theme', e.data.theme === 'light' ? 'light' : 'dark') })
  // The app asks for an address the user clicked. If the browser cannot take it (the agent is mid-action,
  // the policy blocks it, the page fails), say so and let the app open it the ordinary way.
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || e.data.type !== 'ta-open' || typeof e.data.url !== 'string') return
    var url = e.data.url
    st.follow = true
    $('#bar').setAttribute('data-busy', 'true')
    fetch(V.base + '/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: url }) })
      .then(function (r) { if (!r.ok) throw new Error('Open refused') })
      .catch(function () {
        $('#bar').setAttribute('data-busy', 'false')
        parent.postMessage({ type: 'ta-open-failed', url: url }, location.origin)
      })
  })

  var stageWrap = $('#stagewrap'), stageEl = $('#stage'), emptyEl = $('#empty'), canvasEl = $('#canvas')

  function fit() {
    var w = stageWrap.clientWidth - 2
    var h = stageWrap.clientHeight - 2
    var base = Math.min(1, w / st.vp.width)
    var k = base * st.zoom
    // The agent's page sits centred in the pane at its true proportions; the touch layer follows it exactly,
    // so a click lands on the page coordinates the agent would use.
    var sw = Math.round(st.vp.width * k), sh = Math.round(st.vp.height * k)
    var cw = Math.max(w, sw), ch = Math.max(h, sh)
    st.ox = Math.round((cw - sw) / 2)
    st.oy = Math.round((ch - sh) / 2)
    canvasEl.style.width = cw + 'px'
    canvasEl.style.height = ch + 'px'
    stageEl.style.width = st.vp.width + 'px'
    stageEl.style.height = st.vp.height + 'px'
    stageEl.style.left = st.ox + 'px'
    stageEl.style.top = st.oy + 'px'
    stageEl.style.transform = 'scale(' + k + ')'
    var touchEl = $('#touch')
    touchEl.style.left = st.ox + 'px'
    touchEl.style.top = st.oy + 'px'
    touchEl.style.width = sw + 'px'
    touchEl.style.height = sh + 'px'
    $('#zoom-value').textContent = Math.round(k * 100) + '%'
    if (st.picked && st.picked.rect) drawPickBox(st.picked.rect, k)
  }
  var fitRaf = 0
  new ResizeObserver(function () {
    if (fitRaf) return
    fitRaf = requestAnimationFrame(function () { fitRaf = 0; fit() })
  }).observe(stageWrap)

  function destroyPlayer() {
    if (st.raf) cancelAnimationFrame(st.raf)
    st.raf = 0
    if (st.player) { try { st.player.pause() } catch (e) {} try { st.player.destroy() } catch (e2) {} }
    st.player = null
    stageEl.innerHTML = ''
    stageWrap.setAttribute('data-active', 'false')
  }
  function newPlayer(events, live) {
    destroyPlayer()
    var p = new rrweb.Replayer(events, {
      root: stageEl,
      liveMode: !!live,
      // Keep CSS @keyframes running in live mode; rrweb defaults to pauseAnimation: true, which leaves opacity:0 reveal animations blank.
      pauseAnimation: !live,
      UNSAFE_replayCanvas: true,
      mouseTail: false,
      showWarning: false,
      showDebug: false,
      skipInactive: false,
      useVirtualDom: false,
      speed: st.speed,
    })
    p.on('resize', function (d) { if (d && d.width) { st.vp = { width: d.width, height: d.height }; fit() } })
    st.player = p
    if (live) p.startLive()
    return p
  }

  function setMode(mode) {
    st.mode = mode
    document.body.setAttribute('data-mode', mode)
    var b = $('#badge')
    b.setAttribute('data-state', mode === 'replay' ? 'replay' : !st.connected ? 'offline' : st.ended ? 'ended' : 'live')
    $('#badge-text').textContent = mode === 'replay' ? V.t.replay : !st.connected ? V.t.reconnecting : st.ended ? V.t.closed : V.t.live
    $('#mode').textContent = mode === 'replay' ? V.t.backToLive : V.t.replay
    renderControl()
  }

  function renderFollow() {
    $('#follow').hidden = st.follow || !st.active || st.tab === st.active
    $('#view-hint').textContent = st.pick ? V.t.pickHint : st.control ? V.t.takenTitle : st.mode === 'replay' ? V.t.watching : !st.active || st.ended ? V.t.following : st.follow ? V.t.clickToControl : V.t.inspecting
    renderControl()
  }

  function drawPickBox(rect, k) {
    var box = $('#pick-box')
    if (!rect) { box.style.display = 'none'; return }
    box.style.display = 'block'
    box.style.left = Math.round(rect.x * k + (st.ox || 0)) + 'px'
    box.style.top = Math.round(rect.y * k + (st.oy || 0)) + 'px'
    box.style.width = Math.max(4, Math.round(rect.width * k)) + 'px'
    box.style.height = Math.max(4, Math.round(rect.height * k)) + 'px'
  }
  function closePicker() {
    st.pick = false
    st.picked = null
    document.body.setAttribute('data-pick', 'false')
    $('#pick-btn').setAttribute('aria-pressed', 'false')
    $('#pick-box').style.display = 'none'
    $('#pick-popover').setAttribute('data-open', 'false')
    $('#pick-input').value = ''
    renderFollow()
  }
  $('#pick-btn').addEventListener('click', function () {
    if (st.pick) { closePicker(); return }
    st.pick = true
    st.picked = null
    setControl(false)
    document.body.setAttribute('data-pick', 'true')
    $('#pick-btn').setAttribute('aria-pressed', 'true')
    $('#pick-box').style.display = 'none'
    $('#pick-popover').setAttribute('data-open', 'false')
    renderFollow()
  })
  $('#pick-cancel').addEventListener('click', closePicker)
  $('#pick-input').addEventListener('input', function () {
    $('#pick-send').disabled = !this.value.trim()
  })
  $('#pick-send').addEventListener('click', function () {
    var comment = $('#pick-input').value.trim()
    if (!comment || !st.picked) return
    parent.postMessage({ type: 'ta-element-comment', element: st.picked, comment: comment, url: st.url }, location.origin)
    closePicker()
  })
  function navCmd(action) {
    $('#bar').setAttribute('data-busy', 'true')
    post('/nav', { action: action }).finally(function () { $('#bar').setAttribute('data-busy', 'false') })
  }
  $('#nav-back').addEventListener('click', function () { navCmd('back') })
  $('#nav-fwd').addEventListener('click', function () { navCmd('forward') })
  $('#nav-reload').addEventListener('click', function () { navCmd('reload') })
  var soundMuted = false
  var soundBtn = $('#nav-sound')
  if (soundBtn) {
    soundBtn.addEventListener('click', function () {
      soundMuted = !soundMuted
      soundBtn.setAttribute('aria-pressed', String(soundMuted))
      soundBtn.title = soundMuted ? (V.t.soundOff || 'Unmute browser audio') : (V.t.soundOn || 'Mute browser audio')
      soundBtn.setAttribute('aria-label', soundBtn.title)
      var onIcon = soundBtn.querySelector('.ico-sound-on')
      var offIcon = soundBtn.querySelector('.ico-sound-off')
      if (onIcon) onIcon.style.display = soundMuted ? 'none' : ''
      if (offIcon) offIcon.style.display = soundMuted ? '' : 'none'
      try {
        window.parent.postMessage({ type: 'ta-sound', muted: soundMuted }, window.location.origin)
      } catch (err) {
        console.error('sound toggle message failed', err)
      }
      post('/sound', { muted: soundMuted }).catch(function (err) {
        console.error('sound toggle request failed', err)
      })
    })
  }
  $('#copy-url').addEventListener('click', function () {
    if (!st.url) return
    var done = function () { toast(V.t.copied) }
    var fallback = function () {
      var ta = document.createElement('textarea')
      ta.value = st.url
      ta.style.cssText = 'position:fixed;opacity:0'
      document.body.appendChild(ta)
      ta.select()
      try { document.execCommand('copy'); done() } catch (err) {}
      document.body.removeChild(ta)
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(st.url).then(done, fallback)
    else fallback()
  })
  $('#open-ext').addEventListener('click', function () {
    if (/^https?:\/\//i.test(st.url)) parent.postMessage({ type: 'ta-open-external', url: st.url }, location.origin)
  })
  $('#activity-btn').addEventListener('click', function () {
    var on = document.body.getAttribute('data-activity') !== 'true'
    document.body.setAttribute('data-activity', on ? 'true' : 'false')
    this.setAttribute('aria-pressed', on ? 'true' : 'false')
    $('#list').setAttribute('aria-hidden', on ? 'false' : 'true')
  })

  // Using the page: the viewer is a live browser, so the first click, scroll or key over it takes control
  // and what the user does goes to the agent's browser, in the page's own coordinates. The agent's tools
  // wait while the hold lasts; a heartbeat renews it, it lapses by itself, and it is also released after
  // a stretch with no input or when the user hands the browser back.
  var ctl = $('#touch'), releaseBtn = $('#release'), sendChain = Promise.resolve(), beat = 0, wheel = null, lastInput = 0
  var IDLE_MS = 30000
  function post(path, body) {
    return fetch(V.base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  }
  function sendInput(input) {
    lastInput = Date.now()
    sendChain = sendChain.then(function () { return post('/input', input) }).catch(function () {})
  }
  function setControl(on) {
    if (on === !!st.control) return
    st.control = on
    document.body.setAttribute('data-control', on ? 'true' : 'false')
    clearInterval(beat)
    post('/control', { on: on }).catch(function () {})
    if (on) {
      lastInput = Date.now()
      beat = setInterval(function () {
        if (Date.now() - lastInput > IDLE_MS) { setControl(false); return }
        post('/control', { on: true }).catch(function () {})
      }, 8000)
      ctl.focus()
    } else {
      ctl.blur()
    }
    renderFollow()
  }
  function renderControl() {
    var away = st.mode !== 'live' || st.ended || !st.connected || !st.active
    document.body.setAttribute('data-drive', away ? 'false' : 'true')
    if (away && st.control) setControl(false)
  }
  releaseBtn.addEventListener('click', function () { setControl(false) })
  function pagePoint(e) {
    var r = ctl.getBoundingClientRect()
    var k = r.width / st.vp.width
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }
  }
  ctl.addEventListener('mousedown', function (e) { e.preventDefault(); if (st.pick) return; setControl(true); ctl.focus() })
  ctl.addEventListener('click', function (e) {
    var p = pagePoint(e)
    if (st.pick) {
      $('#bar').setAttribute('data-busy', 'true')
      post('/inspect', { x: p.x, y: p.y })
        .then(function (r) { return r.json() })
        .then(function (d) {
          if (!d || !d.element) { $('#view-hint').textContent = V.t.elementEmpty; return }
          st.picked = d.element
          var k = Math.min(1, (stageWrap.clientWidth - 2) / st.vp.width) * st.zoom
          drawPickBox(d.element.rect, k)
          var tagLabel = '<' + d.element.tag + (d.element.id ? '#' + d.element.id : '') + (d.element.classes && d.element.classes.length ? '.' + d.element.classes.slice(0, 2).join('.') : '') + '>'
          $('#pick-tag').textContent = tagLabel + '  ' + d.element.selector
          $('#pick-send').disabled = true
          $('#pick-popover').setAttribute('data-open', 'true')
          $('#pick-input').focus()
        })
        .catch(function () {})
        .finally(function () { $('#bar').setAttribute('data-busy', 'false') })
      return
    }
    sendInput({ kind: 'click', x: p.x, y: p.y, button: 'left', clicks: e.detail > 1 ? 2 : 1 })
  })
  ctl.addEventListener('contextmenu', function (e) {
    e.preventDefault()
    setControl(true)
    var p = pagePoint(e)
    sendInput({ kind: 'click', x: p.x, y: p.y, button: 'right' })
  })
  ctl.addEventListener('wheel', function (e) {
    e.preventDefault()
    setControl(true)
    var p = pagePoint(e)
    if (!wheel) {
      wheel = { kind: 'scroll', x: p.x, y: p.y, dx: 0, dy: 0 }
      setTimeout(function () { var w = wheel; wheel = null; if (w) sendInput(w) }, 80)
    }
    wheel.dx += e.deltaX
    wheel.dy += e.deltaY
  }, { passive: false })
  ctl.addEventListener('keydown', function (e) {
    if (e.isComposing) return
    var mod = e.ctrlKey || e.metaKey
    // Let the browser raise its own paste event; that carries the text.
    if (mod && e.key.toLowerCase() === 'v') return
    e.preventDefault()
    setControl(true)
    if (e.key === 'Control' || e.key === 'Shift' || e.key === 'Alt' || e.key === 'Meta') return
    if (e.key.length === 1 && !mod && !e.altKey) { sendInput({ kind: 'type', text: e.key }); return }
    var key = e.key === ' ' ? 'Space' : e.key
    var prefix = (e.ctrlKey ? 'Control+' : '') + (e.altKey ? 'Alt+' : '') + (e.metaKey ? 'Meta+' : '') + (e.shiftKey && key.length > 1 ? 'Shift+' : '')
    sendInput({ kind: 'press', key: prefix + key })
  })
  ctl.addEventListener('paste', function (e) {
    var text = e.clipboardData ? e.clipboardData.getData('text') : ''
    if (!text) return
    e.preventDefault()
    setControl(true)
    sendInput({ kind: 'type', text: text.slice(0, 2000) })
  })
  function renderTabs() {
    var el = $('#tabs')
    el.innerHTML = st.tabs.map(function (t) {
      return '<button class="tab" role="tab" data-id="' + esc(t.id) + '" data-agent="' + (t.id === st.active) + '" aria-selected="' + (t.id === st.tab) + '" title="' + (t.id === st.active ? 'Agent tab: ' : '') + esc(t.title || hostOf(t.url)) + '"><b>' + esc(initialOf(t)) + '</b><span>' + esc(t.title || hostOf(t.url)) + '</span></button>'
    }).join('')
    var a = st.tabs.filter(function (t) { return t.id === st.tab })[0]
    if (a) setUrl(a.url)
    renderFollow()
  }
  function setUrl(u) {
    st.url = u
    var box = $('#url')
    try { var x = new URL(u); box.innerHTML = '<em>' + esc(x.host) + '</em>' + esc(x.pathname + x.search + x.hash) } catch (e) { box.textContent = u || 'about:blank' }
  }

  function renderActions() {
    var list = $('#list')
    if (!st.actions.length) { list.innerHTML = '<h4>' + esc(V.t.activity) + '</h4><div class="none">' + esc(V.t.none) + '</div>'; return }
    var html = '<h4>' + esc(V.t.activity) + '</h4>'
    var rows = st.actions.slice().reverse()
    for (var i = 0; i < rows.length; i++) {
      var a = rows[i]
      var state = a.state || (a.ok ? 'done' : 'error')
      var stateText = state === 'running' ? V.t.working : state === 'waiting' ? V.t.needsChoice : state === 'unchanged' ? V.t.noChange : state === 'error' ? V.t.failed : V.t.done
      html += '<button type="button" class="row" title="' + esc(a.detail || '') + '" aria-label="' + esc(a.label + ': ' + stateText + (a.detail ? '. ' + a.detail : '')) + '" data-seq="' + a.seq + '" data-state="' + state + '" data-ok="' + a.ok + '" data-latest="' + (i === 0) + '">' + svg(a.tool) + '<span class="lbl">' + esc(a.label) + '</span><span class="state">' + stateText + '</span><span class="t">' + (state === 'running' || state === 'waiting' ? '…' : fmtMs(a.ms)) + '</span></button>'
    }
    list.innerHTML = html
    var last = st.actions[st.actions.length - 1]
    var pill = $('#pill')
    var running = last.state === 'running' || last.state === 'waiting'
    pill.setAttribute('data-run', running)
    pill.setAttribute('data-ok', last.ok)
    $('#pill-txt').textContent = last.label
    $('#pill-ms').textContent = fmtMs(last.ms)
    // The agent's current action floats over the page while it runs and for a moment after, then steps aside.
    pill.hidden = false
    clearTimeout(pillTimer)
    if (!running) pillTimer = setTimeout(function () { pill.hidden = true }, 3500)
    $('#bar').setAttribute('data-busy', last.tool === 'browser_navigate' && running)
    stageWrap.setAttribute('data-active', running)
    $('#pill-ico').innerHTML = ''
  }
  function addAction(a) {
    var changed = true
    if (st.seen[a.seq]) {
      for (var i = 0; i < st.actions.length; i++) {
        if (st.actions[i].seq === a.seq) {
          changed = JSON.stringify(st.actions[i]) !== JSON.stringify(a)
          if (changed) st.actions[i] = a
          break
        }
      }
    } else {
      st.seen[a.seq] = 1
      st.actions.push(a)
    }
    if (st.actions.length > 200) { var removed = st.actions.shift(); if (removed) delete st.seen[removed.seq] }
    if (changed) renderActions()
  }

  function ingest(events) {
    for (var i = 0; i < events.length; i++) {
      var e = events[i]
      if (e.type === 5) {
        var tag = e.data && e.data.tag
        if (tag === 'ta:action') addAction(e.data.payload)
        else if (tag === 'ta:nav') { setUrl(e.data.payload.url); $('#bar').setAttribute('data-busy', 'false') }
        continue
      }
      if (st.mode !== 'live') continue
      try {
        if (!st.player) {
          // A live player starts from the page's own snapshot; a later event cannot be applied to nothing.
          if (e.type !== 4 && e.type !== 2) { st.lost = true; continue }
          newPlayer([], true)
        }
        emptyEl.hidden = true
        st.player.addEvent(e)
      } catch (err) {
        // One event that cannot be applied must not freeze the view: drop the player and ask for a fresh snapshot.
        console.error('live replay event failed', err)
        st.lost = true
        destroyPlayer()
        emptyEl.hidden = false
      }
    }
  }

  var pollAbort = null
  function poll() {
    if (pollAbort) pollAbort.abort()
    st.lastSync = Date.now()
    var ctl = new AbortController()
    pollAbort = ctl
    ;(function loop() {
      if (ctl.signal.aborted) return
      var reqCtl = new AbortController()
      var onParentAbort = function () { reqCtl.abort() }
      ctl.signal.addEventListener('abort', onParentAbort, { once: true })
      // Guard against a stalled custom-protocol pipe in Electron: wait=20000 must settle within 26s.
      var reqTimer = setTimeout(function () { reqCtl.abort() }, 26000)
      fetch(V.base + '/events?tab=' + encodeURIComponent(st.tab) + '&since=' + st.cursor + '&wait=20000', { signal: reqCtl.signal })
        .then(function (r) { if (!r.ok) throw new Error('Events unavailable'); return r.json() })
        .then(function (d) {
          clearTimeout(reqTimer)
          ctl.signal.removeEventListener('abort', onParentAbort)
          if (ctl.signal.aborted) return
          if (!st.connected) { st.connected = true; setMode(st.mode) }
          if (d.tabId && !st.tab) st.tab = d.tabId
          if (d.reset && st.mode === 'live') { destroyPlayer(); emptyEl.hidden = false }
          if (d.events && d.events.length) ingest(d.events)
          st.cursor = d.next || st.cursor
          if (st.lost && Date.now() - st.lastSync > 2000) { st.lost = false; st.lastSync = Date.now(); st.cursor = 0 }
          setTimeout(loop, d.events && d.events.length ? 0 : 150)
        })
        .catch(function () {
          clearTimeout(reqTimer)
          ctl.signal.removeEventListener('abort', onParentAbort)
          if (ctl.signal.aborted) return
          st.connected = false
          setMode(st.mode)
          setTimeout(loop, 1200)
        })
    })()
  }

  function refreshStatus() {
    fetch(V.base + '/status').then(function (r) { if (!r.ok) throw new Error('Status unavailable'); return r.json() }).then(function (s) {
      st.tabs = s.tabs || []
      if (!!s.ended !== st.ended) { st.ended = !!s.ended; setMode(st.mode) }
      for (var i = 0; i < (s.actions || []).length; i++) addAction(s.actions[i])
      if (s.activeTabId && s.activeTabId !== st.active) {
        var first = !st.active
        st.active = s.activeTabId
        if (st.follow && (!first || st.tab !== s.activeTabId)) { st.tab = s.activeTabId; st.cursor = 0; poll() }
      }
      if (s.viewport && (!st.player)) { st.vp = s.viewport; fit() }
      renderTabs()
      if (!s.open && !st.player) emptyEl.hidden = false
      // Watchdog: a browser is open but nothing is on screen, so ask again from the latest snapshot.
      if (s.open && st.mode === 'live' && !st.player && Date.now() - st.lastSync > 3000) { st.lastSync = Date.now(); st.cursor = 0; poll() }
    }).catch(function () { st.connected = false; setMode(st.mode) })
  }

  function stopReplay() { setMode('live'); destroyPlayer(); st.cursor = 0; emptyEl.hidden = false; renderFollow(); poll() }
  function startReplay(seekMs) {
    fetch(V.base + '/history?tab=' + encodeURIComponent(st.tab)).then(function (r) { return r.json() }).then(function (d) {
      var evs = d.events || []
      var snaps = evs.filter(function (e) { return e.type !== 5 })
      if (snaps.length < 2) { $('#view-hint').textContent = V.t.replayAfter; return }
      setMode('replay')
      renderFollow()
      if (pollAbort) pollAbort.abort()
      st.t0 = snaps[0].timestamp
      var total = snaps[snaps.length - 1].timestamp - st.t0
      var p = newPlayer(evs, false)
      p.setConfig({ skipInactive: true })
      emptyEl.hidden = true
      var scrub = $('#scrub')
      scrub.max = String(Math.max(1, total))
      scrub.value = '0'
      var ticks = ''
      evs.forEach(function (e) {
        if (e.type === 5 && e.data && e.data.tag === 'ta:action') {
          var pos = total ? Math.min(100, Math.max(0, (e.timestamp - st.t0) / total * 100)) : 0
          ticks += '<i data-ok="' + e.data.payload.ok + '" style="left:' + pos + '%"></i>'
        }
      })
      $('#ticks').innerHTML = ticks
      var start = Math.max(0, Math.min(total, seekMs == null ? 0 : seekMs - st.t0))
      p.play(start)
      $('#play').innerHTML = pauseIcon
      var tick = function () {
        if (st.mode !== 'replay' || !st.player) return
        var now = st.player.getCurrentTime()
        scrub.value = String(now)
        $('#time').textContent = fmtClock(now) + ' / ' + fmtClock(total)
        st.raf = requestAnimationFrame(tick)
      }
      tick()
    }).catch(function () { $('#view-hint').textContent = V.t.replayFailed })
  }

  var playIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg>'
  var pauseIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>'
  $('#play').innerHTML = playIcon

  $('#mode').addEventListener('click', function () { if (st.mode === 'replay') stopReplay(); else startReplay(0) })
  $('#golive').addEventListener('click', stopReplay)
  $('#play').addEventListener('click', function () {
    if (!st.player) return
    var s = st.player.service && st.player.service.state
    var playing = s && s.matches && s.matches('playing')
    if (playing) { st.player.pause(); this.innerHTML = playIcon } else { st.player.play(Number($('#scrub').value)); this.innerHTML = pauseIcon }
  })
  $('#scrub').addEventListener('input', function () {
    if (!st.player) return
    var s = st.player.service && st.player.service.state
    var playing = s && s.matches && s.matches('playing')
    if (playing) st.player.play(Number(this.value)); else st.player.pause(Number(this.value))
  })
  Array.prototype.forEach.call(document.querySelectorAll('.speed'), function (b) {
    b.addEventListener('click', function () {
      st.speed = Number(b.getAttribute('data-s'))
      Array.prototype.forEach.call(document.querySelectorAll('.speed'), function (o) { o.setAttribute('aria-pressed', o === b) })
      if (st.player) st.player.setConfig({ speed: st.speed })
    })
  })
  $('#tabs').addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('.tab') : null
    if (!t) return
    st.tab = t.getAttribute('data-id'); st.cursor = 0
    st.follow = st.tab === st.active
    renderTabs()
    if (st.mode === 'replay') stopReplay(); else { destroyPlayer(); emptyEl.hidden = false; poll() }
  })
  $('#follow').addEventListener('click', function () {
    if (!st.active) return
    st.follow = true; st.tab = st.active; st.cursor = 0
    renderTabs()
    if (st.mode === 'replay') stopReplay(); else { destroyPlayer(); emptyEl.hidden = false; poll() }
  })
  $('#zoom-out').addEventListener('click', function () { st.zoom = Math.max(1, st.zoom / 1.5); fit() })
  $('#zoom-in').addEventListener('click', function () { st.zoom = Math.min(6, st.zoom * 1.5); fit() })
  $('#zoom-fit').addEventListener('click', function () { st.zoom = 1; fit(); stageWrap.scrollTo(0, 0) })
  $('#list').addEventListener('click', function (e) {
    var r = e.target.closest ? e.target.closest('.row') : null
    if (!r) return
    var seq = Number(r.getAttribute('data-seq'))
    var a = st.actions.filter(function (x) { return x.seq === seq })[0]
    if (!a) return
    if (st.mode === 'replay' && st.player) { var off = Math.max(0, a.time - st.t0 - 700); st.player.play(off); $('#play').innerHTML = pauseIcon }
    else startReplay(a.time - 700)
  })

  setMode('live')
  fit()
  refreshStatus()
  poll()
  setInterval(refreshStatus, 1000)
})()
`

/**
 * Render the viewer page.
 * @param config - routes and theme.
 * @returns the full HTML document.
 */
export function viewerPage(config: ViewerConfig): string {
  const t = VIEWER_STRINGS[config.lang ?? 'en']
  const e = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const soundLabels = config.lang === 'es'
    ? { on: 'Silenciar audio del navegador', off: 'Activar audio del navegador' }
    : { on: 'Mute browser audio', off: 'Unmute browser audio' }
  const cfg = JSON.stringify({ ...config, t: { ...t, soundOn: soundLabels.on, soundOff: soundLabels.off } }).replace(/</g, '\\u003c')
  return `<!doctype html>
<html lang="${config.lang ?? 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agent browser</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="${config.assets}/${config.playerStyle}">
<style>${CSS}</style></head>
<body data-mode="live"><div class="app">
  <div class="top">
    <span class="badge" id="badge" data-state="live"><i></i><span id="badge-text">${e(t.live)}</span></span>
    <div class="tabs" id="tabs" role="tablist"></div>
    <button class="mode" id="mode" type="button">${e(t.replay)}</button>
  </div>
  <div class="bar" id="bar" data-busy="false">
    <div class="nav-group">
      <button class="nav-btn" id="nav-back" type="button" title="${e(t.back)}" aria-label="${e(t.back)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>
      <button class="nav-btn" id="nav-fwd" type="button" title="${e(t.forward)}" aria-label="${e(t.forward)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg></button>
      <button class="nav-btn" id="nav-reload" type="button" title="${e(t.reload)}" aria-label="${e(t.reload)}"><svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg></button>
      <button class="nav-btn" id="nav-sound" type="button" aria-pressed="false" title="${e(soundLabels.on)}" aria-label="${e(soundLabels.on)}"><svg class="ico-sound-on" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg><svg class="ico-sound-off" style="display:none" width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg></button>
    </div>
    <div class="url-pill">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>
      <div class="url" id="url">about:blank</div><i class="spin"></i>
    </div>
    <span class="sep" aria-hidden="true"></span>
    <button class="nav-btn" id="copy-url" type="button" title="${e(t.copyUrl)}" aria-label="${e(t.copyUrl)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg></button>
    <button class="nav-btn" id="open-ext" type="button" title="${e(t.openExternal)}" aria-label="${e(t.openExternal)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/></svg></button>
    <button class="nav-btn" id="activity-btn" type="button" aria-pressed="false" title="${e(t.activityToggle)}" aria-label="${e(t.activityToggle)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h10M4 18h13"/></svg></button>
    <button class="nav-btn" id="pick-btn" type="button" aria-pressed="false" title="${e(t.pickElement)}" aria-label="${e(t.pickElement)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/><path d="M13 13l6 6"/></svg></button>
  </div>
  <div class="stagehost">
    <div class="stagewrap" id="stagewrap">
      <div class="canvas" id="canvas"><div class="stage" id="stage"></div><div class="pick-box" id="pick-box"></div><div class="touch" id="touch" tabindex="0" aria-label="${e(t.takenTitle)}"></div></div>
      <div class="empty" id="empty"><div class="orbit"><i></i><i></i><i></i><b></b></div><p>${e(t.empty)}</p></div>
    </div>
    <div class="pill" id="pill" data-run="false" data-ok="" hidden><span class="dot"></span><span class="txt" id="pill-txt">${e(t.waiting)}</span><span class="ms" id="pill-ms"></span><span id="pill-ico"></span></div>
    <div class="toast" id="toast" role="status" data-show="false"></div>
  </div>
  <div class="pick-popover" id="pick-popover" data-open="false">
    <div class="pick-head"><span class="pick-tag" id="pick-tag"></span></div>
    <textarea class="pick-input" id="pick-input" placeholder="${e(t.commentPlaceholder)}"></textarea>
    <div class="pick-actions">
      <button class="pick-cancel" id="pick-cancel" type="button">${e(t.cancel)}</button>
      <button class="pick-send" id="pick-send" type="button" disabled>${e(t.sendComment)}</button>
    </div>
  </div>
  <div class="banner" id="banner" role="status"><span>${e(t.takenTitle)}</span><button id="release" type="button">${e(t.giveBack)}</button></div>
  <div class="toolbar"><span class="hint" id="view-hint">${e(t.following)}</span><button class="follow" id="follow" type="button" hidden>${e(t.followAgent)}</button><div class="zoom" aria-label="Page zoom"><button id="zoom-out" type="button" aria-label="Zoom out">−</button><span class="value" id="zoom-value">100%</span><button id="zoom-in" type="button" aria-label="Zoom in">+</button><button id="zoom-fit" type="button" aria-label="Fit page">Fit</button></div></div>
  <div class="ctl">
    <button class="btn" id="play" type="button" aria-label="Play or pause"></button>
    <div class="scrub"><div class="ticks" id="ticks"></div><input id="scrub" type="range" min="0" max="1" value="0" aria-label="Position"></div>
    <span class="time" id="time">0:00</span>
    <button class="speed" data-s="1" aria-pressed="true" type="button">1x</button>
    <button class="speed" data-s="2" aria-pressed="false" type="button">2x</button>
    <button class="speed" data-s="4" aria-pressed="false" type="button">4x</button>
    <button class="golive" id="golive" type="button">${e(t.live)}</button>
  </div>
  <div class="list" id="list" aria-hidden="true"><h4>${e(t.activity)}</h4><div class="none">${e(t.none)}</div></div>
</div>
<script>window.__V=${cfg}</script>
<script src="${config.assets}/${config.playerScript}"></script>
<script>${SCRIPT}</script>
</body></html>`
}
