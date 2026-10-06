/** Copy owned by the PDF renderer. */
export const zh = {
  title: 'PDF',
  pageImage: 'PDF 第 {page} 页',
  loading: '正在打开 PDF…',
  rendering: '正在绘制页面…',
  failed: '无法显示 PDF：{message}',
  password: '此 PDF 需要密码，暂不支持预览。',
  workerFailed: 'PDF 渲染进程无法继续，请重试。',
  unsupported: 'PDF 预览需要完整文件内容。',
  retry: '重试',
} satisfies Record<string, string>

/** PDF translation keys shared by both dictionaries. */
export type PdfLocaleKey = keyof typeof zh

/** English PDF-renderer dictionary. */
export const en = {
  title: 'PDF',
  pageImage: 'PDF page {page}',
  loading: 'Opening PDF…',
  rendering: 'Rendering page…',
  failed: 'Cannot display PDF: {message}',
  password: 'This PDF requires a password; password-protected previews are not supported.',
  workerFailed: 'The PDF rendering process could not continue. Please retry.',
  unsupported: 'PDF preview requires the complete file contents.',
  retry: 'Retry',
} satisfies Record<PdfLocaleKey, string>

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** PDF page, loading, and failure messages. */
    sidebarPdf: PdfLocaleKey
  }
}

// Spanish dictionary; missing keys fall back to English.
export const es: Partial<Record<PdfLocaleKey, string>> = {
  'title': 'PDF',
  'pageImage': 'Página {page} del PDF',
  'loading': 'Abriendo PDF…',
  'rendering': 'Renderizando página…',
  'failed': 'No se puede mostrar el PDF: {message}',
  'password': 'Este PDF requiere contraseña; no se admiten vistas previas protegidas.',
  'workerFailed': 'El proceso de renderizado del PDF no pudo continuar. Reintenta.',
  'unsupported': 'La vista previa del PDF requiere el contenido completo del archivo.',
  'retry': 'Reintentar',
}
