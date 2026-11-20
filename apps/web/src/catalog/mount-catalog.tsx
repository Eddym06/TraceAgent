import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../../../../packages/client/ui-theme/src/styles/base.css'
import '../../../../packages/client/ui-theme/src/styles/design-platform.css'
import '../../../../packages/client/ui-theme/src/styles/traceagent-tokens.css'
import '../../../../packages/client/ui-theme/src/styles/scrollbar.css'
import '../../../../packages/client/ui-theme/src/styles/shiki.css'
import '../../../../packages/client/ui-theme/src/styles/traceagent-brand.css'
import { CatalogPage } from './CatalogPage.tsx'

/**
 * Mount the lazy `?catalog` primitive showcase without booting the Cordis
 * runtime or touching persistent theme settings.
 * @param container - DOM mount element (`#root`).
 */
export function mountCatalog(container: HTMLElement): void {
  createRoot(container).render(
    <StrictMode>
      <CatalogPage />
    </StrictMode>,
  )
}
