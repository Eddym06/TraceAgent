# Verificación y reporte

> **Skill:** [`../SKILL.md`](../SKILL.md) · Procedimiento para dar una tarea de interfaz por terminada. Nada de esto se da por hecho: lo que no ejecutaste se reporta como no verificado.

---

## 1. Verificación estática (siempre)

1. Typecheck, lint y build del proyecto con sus propios scripts. Cero errores nuevos.
2. Revisa el diff de estilos: sin `transition: all`, sin hex ni px sueltos si hay tokens, sin `!important` nuevo, sin variables CSS inexistentes (`var(--x)` que nadie define).
3. Revisa el marcado: botones y enlaces correctos, etiquetas en campos, `aria-label` en botones de solo icono, `alt` en imágenes.
4. Si añadiste dependencias: licencia, peso aproximado, y que estén en `dependencies` o `devDependencies` según corresponda.

## 2. Verificación en navegador (cuando haya uno disponible)

Usa la herramienta de navegador o Playwright que tengas. Levanta el servidor de desarrollo del proyecto con su script, abre la vista afectada y recorre:

| Eje | Qué comprobar |
|---|---|
| **Viewports** | 375, 768 y 1280 px (y 1920 px si es layout de escritorio). Sin scroll horizontal, sin texto cortado, objetivos táctiles usables |
| **Tema** | Claro y oscuro (o el único que tenga el proyecto). Contraste y bordes legibles |
| **Estados** | Reposo, `hover`, `:active`, `:focus-visible`, `disabled`, vacío, cargando, error, contenido largo, contenido mínimo |
| **Teclado** | Tab recorre en orden visual; el foco es visible; Escape cierra overlays y devuelve el foco; atajos documentados funcionan |
| **Movimiento** | Con `prefers-reduced-motion: reduce` emulado: sin movimiento no esencial; las animaciones se pueden interrumpir con clics rápidos |
| **Consola y red** | Sin errores ni advertencias nuevas, sin peticiones fallidas, sin avisos de hidratación |
| **Texto largo / i18n** | Cadenas 40 % más largas y RTL si el proyecto lo soporta |

Para accesibilidad automática usa axe-core (`@axe-core/playwright`, la extensión o el panel del navegador) y trata los hallazgos de nivel serio o crítico como errores. Para rendimiento, Lighthouse o el panel de rendimiento sobre la compilación de producción cuando el cambio afecte a LCP, CLS o INP.

Haz captura de las vistas clave y compárala con tu intención: si algo se ve genérico, desalineado o apretado, corrígelo antes de entregar.

## 3. Si no hay navegador

Dilo. Haz la verificación estática, calcula los contrastes de los pares de color nuevos, razona los estados en el código y deja explícito en el reporte "no verificado visualmente".

## 4. Errores de la propia verificación

- No des por buena una captura de la ruta equivocada o de datos de ejemplo vacíos.
- Un servidor de desarrollo con hot reload puede mostrar un estado intermedio: recarga antes de concluir.
- No dejes procesos de servidor en marcha, capturas ni archivos temporales dentro del proyecto.

## 5. Reporte final

```
Hecho: <qué cambió, archivos principales>
Verificado: <comandos y navegador, viewports, temas, teclado>
No verificado: <lo que faltó y por qué>
Dependencias: <añadidas o ninguna>
Sugerencias: <con propose_next_actions disponible, omite esta línea y ofrécelas en la tarjeta; sin la herramienta, hasta 5 como qué · por qué · S/M/L>
```

Sé concreto y breve: el usuario quiere saber qué se hizo, qué puede confiar y qué decidir.
