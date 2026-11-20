# Auditoría `axe-core` (antes y después)

Ejecución mediante [axe-audit.mjs](../scripts/axe-audit.mjs) sobre la aplicación servida en puerto aislado `3190` en cuatro estados (`hero`, `settings-general`, `command-palette`, `catalog`), cuatro paletas (`light`, `dark`, `hc-light`, `hc-dark`) y dos anchos (`1440px`, `390px`), con etiquetas `wcag2a`, `wcag2aa`, `wcag21aa` y `best-practice`.

| Regla | Impacto | Nodos antes | Nodos después | Cambio aplicado |
| --- | --- | ---: | ---: | --- |
| `aria-allowed-attr` | critical | 20 | 0 | Eliminado `aria-expanded` en el `role="textbox"` del compositor inerte en `InputBar.tsx` (se conserva `aria-haspopup="menu"`). |
| `aria-required-children` | critical | 12 | 0 | Omitido `role="tree"` cuando la lista está vacía y añadido `role="group"` en cada sección de workspace en `WorkspaceBrowser.tsx`. |
| `aria-input-field-name` | serious | 8 | 0 | Añadido `aria-label={t('palette.aria')}` al `role="listbox"` de resultados en `CommandPalette.tsx`. |
| `region` | moderate | 84 | 92 | Sin cambio (contenedores de barra lateral, paleta y portal `OnboardingSurface`; +8 al incluir `settings-general` a `390px`). |
| `landmark-one-main` | moderate | 8 | 12 | Sin cambio (en la vista principal de sesión; `?catalog` ya expone `<main>` y `<h1>`; +4 al auditar `settings-general` en `390px`). |
| `page-has-heading-one` | moderate | 8 | 12 | Sin cambio (mismo origen en la aplicación principal sin sesión activa; +4 en `390px`). |

Totales en [antes.json](antes.json) (`32` corridas; `settings-general` en `390px` agotó el clic inicial antes de corregir la apertura del cajón móvil): `critical: 32`, `serious: 8`, `moderate: 100`, `minor: 0`. Totales en [despues.json](despues.json) (`32` corridas completas, `0` errores): `critical: 0`, `serious: 0`, `moderate: 116`, `minor: 0`, sin violaciones de contraste (`color-contrast`) en ninguna paleta.

## Corrección posterior (revisión del dueño, 2026-11-20)

Las cifras de arriba se midieron con un catálogo defectuoso: la sección de onboarding montaba una superficie de pantalla completa que dejaba el resto del catálogo inerte y tapado, así que el catálogo casi no se auditaba y las líneas base visuales mostraban solo ese velo. Se corrigió (la superficie se abre bajo demanda, con una prueba) y se repitió la auditoría con el catálogo visible.

Estado real tras la corrección del catálogo y antes de los arreglos siguientes: `critical: 8`, `serious: 44`, `moderate: 108`.

Arreglos aplicados: nombre accesible del botón de `DisclosureRow` (`aria-labelledby` al título), regiones con desplazamiento enfocables (`tabIndex={0}` en `TerminalBlock`, `ReadBlock` y `DiffBlock`), colores de texto de `Tag` (éxito, aviso y peligro) y de `ConnectionIndicator` con los tokens `--ta-state-*-text` que cumplen 4.5:1 sobre su tinte, y `<main>` en la columna central de `AppFrame`.

Estado final: `critical: 0`, `serious: 0`, `moderate: 48` en 32 corridas (`despues.json`). Las 48 moderadas restantes son `region` (contenedores fuera de un landmark en la barra lateral y la paleta) y `page-has-heading-one` (la aplicación no tiene un `h1`); no se tocaron. Las líneas base visuales se regeneraron con el catálogo corregido.
