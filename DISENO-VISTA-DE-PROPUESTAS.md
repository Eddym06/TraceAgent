# Diseño: vista de propuestas ("ver antes de elegir")

Estado: V1 construida (2026-12-23); de V2 a V5, sin construir. Fecha del diseño: 2026-12-22. Cómo quedó V1: [change-proposals](packages/session/change-proposals/README.md) y su [vista](packages/client/ui-change-proposal/README.md).

## Trabajo del usuario

Cuando el agente propone un cambio visual, quiero verlo en mi app antes de aceptarlo, para elegir sin tener que imaginarlo.

**Éxito:** la persona elige en menos de 1 minuto desde que ve las opciones, y lo aplicado es idéntico a lo que vio.

**Fuera de la primera versión:** varias variantes a la vez, apps nativas, edición directa de estilos arrastrando, PCB y 3D.

## Piezas que existen y lo que les falta

| Pieza | Sirve para | Límite comprobado en su documentación o código |
|---|---|---|
| `workspace-branch-view` | copia aislada del proyecto | no copia `node_modules` ni `.git`; sí copia `.env` salvo que se excluya |
| Navegador del agente (`tool-browser`) | abrir `localhost`, capturar, medir, consola | se ve como espejo `rrweb`; no se ha comprobado si la persona puede señalar elementos en él |
| "Fusionar rama" | llevar lo elegido al proyecto | no se ha comprobado con un cambio nacido en una vista |
| `show_widget` | boceto en el chat | sin red ni archivos: no es la app real |

## Flujo

```
Pedido → ¿es visual y hay app que arrancar?
  no → boceto en el chat o diff
  sí → copiar proyecto → enlazar dependencias → aplicar cambio en la copia
     → arrancar en puerto libre (∥ la versión actual) → capturar y comprobar
     → ⏸ comparar → (Aplicar | Pedir ajuste | Descartar) → cerrar servidores y borrar la copia
```

## Estados de una propuesta

```
preparando → construyendo → lista → aplicando → aplicada
     ↘            ↘           ↘         ↘
      fallida      fallida     descartada  conflicto
                               caducada (el proyecto cambió)
```

Invariantes: el proyecto no se modifica antes de "Aplicar"; lo aplicado es el diff que se mostró; ningún servidor de vista previa sobrevive a su propuesta; toda transición queda en el registro de sesión.

## Fallos

| Fallo | Qué ve la persona | Recuperación |
|---|---|---|
| La app no arranca | qué comando falló y sus últimas líneas | ver el diff, o dejar que el agente lo arregle |
| Dependencias | "La copia necesita instalar dependencias" con aviso de tiempo | enlazar `node_modules`; instalar aparte si el cambio toca dependencias |
| `.env` con servicios reales | "Esta vista usa tus datos reales" antes de arrancar | por defecto no copiar `.env`; permitirlo con un clic informado |
| Puerto ocupado o fijo en la config | se usa otro puerto | si está fijo, decirlo y ofrecer diff |
| El proyecto cambió mientras decidías | "Esta propuesta es de una versión anterior" | rehacer sobre la actual; nunca aplicar encima a ciegas |
| Sin clave o sin saldo a mitad | qué quedó hecho | la copia se conserva y se reanuda |
| PC dormido (móvil) | "Tu equipo no responde" | la propuesta se conserva en disco |

## Lo que vive la persona

| # | Momento | Respuesta de la app | Si falla |
|---|---|---|---|
| P1 | Pide un cambio visual | "Puedo enseñártelo antes. Gasta tokens de tu clave." con **Ver propuesta** y **Hacerlo directamente** | sigue como hoy |
| P2 | Espera | etapas: copiando, aplicando, arrancando, capturando; puede irse | etapa que falló y salida |
| P3 | Lista | se abre la vista con **Antes / Después**, mismo tamaño, ruta y desplazamiento | capturas fijas |
| P4 | Compara | alternar con una tecla; vistas de móvil y escritorio | — |
| P5 | Ajusta | escribe "el botón más grande"; más adelante, señalando el elemento | la versión anterior sigue disponible |
| P6 | Aplica | botón bloqueado al pulsar, confirmación y **Deshacer** | conflicto explicado, proyecto intacto |
| P7 | Desde el móvil | capturas antes/después y Aplicar; la app en vivo queda para después | se pueden ver cuando el PC vuelva |

**Jerarquía de la vista:** la app ocupa casi todo; arriba, el selector Antes/Después; abajo, una frase con lo que cambió y el botón Aplicar como única acción principal; Descartar es secundario; el diff queda plegado.

**Movimiento:** fundido de 150 ms entre Antes y Después sin mover nada más, para que el ojo capte la diferencia; sin animación con "reducir movimiento".

**Accesibilidad:** selector operable con teclado, cambio anunciado, y la frase de cambios como alternativa a lo visual.

## Entregas

| Paso | Contenido | Tamaño | Aceptación |
|---|---|---|---|
| V1 | capturas Antes/Después y Aplicar | M | el proyecto no cambia hasta Aplicar |
| V2 | app en vivo dentro del panel | L | las dos versiones corren a la vez y se cierran solas |
| V3 | señalar un elemento y comentar | M | el agente recibe qué elemento es |
| V4 | dos variantes (A y B) | M | descartar una no afecta a la otra |
| V5 | vista en vivo desde el móvil a través del túnel | L | solo accesible para dispositivos emparejados |

## Riesgos probados antes de V1

1. Que dos copias de un proyecto real arranquen a la vez en Windows con `node_modules` enlazado sin escribirse una sobre otra.
2. Que "Fusionar rama" aplique exactamente el diff mostrado.

Resultados:

1. **Sí, con enlaces a cada archivo.** Enlazar la carpeta `node_modules` entera falla en Vite y en Next.js. Una carpeta real cuyos archivos son enlaces duros funciona. Vite se comprueba en cada PR, en Linux y en Windows; Next.js 16 se probó a mano en Linux. Next.js también escribe en su carpeta al arrancar, así que la versión actual corre en otra copia.
2. **No siempre.** "Fusionar rama" mezcla con lo que cambió después y puede dejar un texto que nadie vio. V1 no la usa: escribe el texto mostrado, y solo si cada archivo sigue como en la comparación.

Si la app insiste en un puerto fijo, las versiones se capturan una tras otra.
