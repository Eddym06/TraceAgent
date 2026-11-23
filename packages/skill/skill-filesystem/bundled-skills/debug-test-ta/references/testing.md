# Estrategia y herramientas de pruebas

> **Skill:** [`../SKILL.md`](../SKILL.md) · Qué probar, a qué nivel y con qué. Usa el framework que el proyecto ya tiene; las recomendaciones valen para proyectos nuevos o sin pruebas (versiones de finales de 2026: confirma con el gestor).

---

## 1. Qué probar (por riesgo)

1. **Lógica de negocio y cálculos** (precios, permisos, estados, validaciones): unitarias con casos y bordes.
2. **Fronteras:** entrada HTTP, parseo de archivos, variables de entorno, JSON externo: casos válidos, inválidos, vacíos, enormes, con caracteres raros.
3. **Integraciones entre módulos** y con la base de datos real (en contenedor o en memoria equivalente).
4. **Flujos críticos de usuario** (registro, compra, pago, restablecer contraseña): pocas pruebas e2e estables.
5. **Regresiones:** cada bug corregido deja un test.
6. **Contratos** de API con consumidores externos (OpenAPI, Pact).
7. **Accesibilidad y regresión visual** en componentes clave (con moderación).
8. **No probar:** código de terceros, getters triviales, configuración declarativa sin lógica, detalles de implementación.

## 2. Forma de la suite

- Base ancha de pruebas **rápidas** (unidad + integración ligera), un tramo medio de integración con dependencias reales, y **pocas** e2e para los caminos críticos.
- Prefiere **integración con dependencias reales** sobre mocks cuando son baratas (SQLite/Postgres en contenedor, servidor HTTP en memoria): detectan más defectos reales.
- Tiempo objetivo: suite de commit < 1-2 min; suite completa en CI < 10-15 min (paraleliza o parte con *sharding*).

## 3. Diseño de un buen test

- **Estructura AAA:** preparar (*Arrange*), actuar (*Act*), comprobar (*Assert*).
- **Un comportamiento por test**, con nombre en lenguaje de dominio: `rechaza_el_pedido_si_no_hay_stock`, `"devuelve 401 sin token"`.
- **Datos explícitos y mínimos**, con constructores/fábricas (`buildUser({ role: 'admin' })`) que dejen ver lo relevante.
- Comprueba **resultados observables** (valor devuelto, estado persistido, evento emitido, respuesta HTTP), no llamadas internas.
- **Falla con un mensaje claro.** Si el mensaje no basta para localizar el problema, mejora la aserción.
- Independientes: ningún test depende del orden ni del estado de otro; limpia o aísla datos (transacción con *rollback*, base por test, IDs únicos).
- Sin lógica condicional en el test (bucles `if`); si hay muchas variantes, usa tests parametrizados (`test.each`, `pytest.mark.parametrize`).

## 4. Controlar lo no determinista

| Fuente | Cómo controlarla |
|---|---|
| Tiempo | Reloj falso (`vi.useFakeTimers`, `jest.useFakeTimers`, `freezegun`/`time-machine`, `clock` de Playwright); fecha inyectada como parámetro |
| Aleatoriedad / IDs | Semilla fija o generador inyectable |
| Red | Servidor falso local, **MSW 2** (interceptor a nivel de red), `respx`/`responses` (Python), grabaciones (VCR) solo para APIs estables |
| Sistema de archivos | Directorio temporal por test (`tmp_path`, `os.tmpdir()`), `memfs` |
| Concurrencia | Esperar condiciones (`waitFor`, `expect.poll`), no `sleep`; señales o barreras explícitas |
| Entorno | Variables restauradas en `afterEach`; configuración inyectada |
| Orden / paralelismo | Pruebas independientes; puertos efímeros (puerto 0) y bases por *worker* |

## 5. Herramientas por ecosistema

### TypeScript / JavaScript
- **Vitest** (4.x): runner por defecto para proyectos Vite y TypeScript; cobertura `@vitest/coverage-v8`; **modo navegador** estable (proveedores como `@vitest/browser-playwright`) para componentes que necesitan DOM real, con regresión visual integrada. `node:test` si no quieres dependencias. Jest si el proyecto ya lo usa.
- **Testing Library** (`@testing-library/react`, `/vue`, `/svelte`): consulta por rol y texto accesible (`getByRole`), no por clases; `userEvent` para interacción.
- **Playwright**: e2e y capturas; localizadores por rol (`getByRole`, `getByLabel`), *auto-waiting*, trazas (`trace: 'on-first-retry'`), `expect(page).toHaveScreenshot()`, proyectos por navegador, `storageState` para autenticación; `@axe-core/playwright` para accesibilidad.
- **MSW 2** para simular APIs en pruebas y desarrollo; **Supertest** o `fetch` contra la app en memoria para APIs.
- **fast-check** para pruebas de propiedades; **Stryker** para mutación.

### Python
- **pytest** + fixtures + `parametrize`; `pytest-asyncio` o `anyio`; `httpx.AsyncClient` (FastAPI/Starlette) y `TestClient`; `pytest-cov`; `hypothesis` (propiedades); `testcontainers`; `respx`/`responses`; `time-machine`.
- Mutación: `mutmut` o `cosmic-ray`.

### Go y Rust
- Go: paquete `testing`, tablas de casos, `go test -race -cover`, `testify`/`go-cmp`, `httptest`, `testcontainers-go`; *fuzzing* nativo (`go test -fuzz`).
- Rust: `cargo test`, `proptest`/`quickcheck`, `insta` (instantáneas), `criterion` (benchmarks), `cargo nextest` (más rápido).

### Otros
- Java/Kotlin: JUnit 5 + AssertJ + Testcontainers; .NET: xUnit + FluentAssertions; Ruby: RSpec/Minitest; PHP: Pest/PHPUnit.

## 6. Plantillas

**Vitest (unidad + parametrizada)**
```ts
import { describe, expect, it } from 'vitest'
import { calcularTotal } from './pedido'

describe('calcularTotal', () => {
  it('aplica el descuento solo a pedidos de más de 100', () => {
    expect(calcularTotal({ subtotal: 150, descuento: 0.1 })).toBe(135)
    expect(calcularTotal({ subtotal: 80, descuento: 0.1 })).toBe(80)
  })

  it.each([
    [{ subtotal: -1 }, 'subtotal negativo'],
    [{ subtotal: Number.NaN }, 'subtotal inválido'],
  ])('rechaza %o (%s)', (entrada) => {
    expect(() => calcularTotal(entrada as never)).toThrow()
  })
})
```

**Playwright (flujo crítico, selectores accesibles)**
```ts
import { expect, test } from '@playwright/test'

test('un usuario puede iniciar sesión y ver su panel', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Correo electrónico').fill('demo@ejemplo.com')
  await page.getByLabel('Contraseña').fill(process.env.E2E_PASSWORD!)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByRole('heading', { name: 'Resumen' })).toBeVisible()
})
```

**pytest (parametrizada + API en memoria)**
```python
import pytest
from httpx import ASGITransport, AsyncClient
from app.main import app

@pytest.mark.parametrize("payload,status", [({"email": "a@b.co"}, 201), ({"email": "no-es-correo"}, 422)])
async def test_crear_usuario(payload, status):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        r = await client.post("/usuarios", json=payload)
    assert r.status_code == status
```

**Prueba de regresión de un bug**
```ts
// Bug #231: el total se calculaba con el IVA aplicado dos veces cuando había cupón.
it('no aplica el IVA dos veces con cupón (regresión #231)', () => {
  expect(total({ base: 100, iva: 0.21, cupon: 10 })).toBeCloseTo(108.9)
})
```

## 7. Pruebas con base de datos

- Usa **la misma base** que en producción (Postgres en contenedor con **Testcontainers**) para lo que dependa de su comportamiento (restricciones, JSON, índices, transacciones).
- Aislamiento: transacción con *rollback* por test, o esquema/base por *worker*.
- **Prueba las migraciones:** aplica desde cero y desde la versión anterior con datos; comprueba que la aplicación arranca.
- Fixtures realistas y mínimos; evita volcados enormes compartidos.

## 8. Mocks, dobles y límites

- Mock solo **fronteras** (HTTP externo, correo, pagos, reloj); si necesitas mockear mucho de tu propio código, el diseño tiene demasiado acoplamiento.
- Prefiere **dobles ligeros** (servidor falso, implementación en memoria) a *mocks* con verificación de llamadas.
- Verifica llamadas (`toHaveBeenCalledWith`) solo cuando la llamada **es** el comportamiento (enviar un correo, publicar un evento).

## 9. Instantáneas (snapshots)

- Útiles para salidas **pequeñas y estables** (mensajes de error, estructuras serializadas cortas); mejor **en línea** (`toMatchInlineSnapshot`) para que la revisión las vea.
- Evita instantáneas enormes de DOM o de respuestas completas: nadie las revisa y se aceptan a ciegas.
- Revisa cada cambio de instantánea como cambio de comportamiento.

## 10. Regresión visual y accesibilidad

- Capturas con **Playwright** o el modo visual de Vitest en componentes y páginas clave; mismos navegador, fuente y viewport en CI (contenedor fijo); desactiva animaciones y oculta datos variables.
- Umbral de diferencia pequeño; guarda las referencias en el repositorio y revisa los cambios en el PR.
- **Accesibilidad automática:** axe-core en las pruebas e2e y de componentes; detecta ~30-40 % de los problemas, no sustituye la revisión manual con teclado y lector de pantalla.

## 11. Contratos y APIs

- Define la API con **OpenAPI**; valida respuestas y solicitudes contra el esquema en pruebas (`schemathesis` genera casos desde OpenAPI).
- **Pact** o pruebas de contrato dirigidas por el consumidor cuando varios equipos dependen de la misma API.
- Prueba códigos de error, paginación, autorización (cada endpoint con y sin permiso), límites de tamaño y formato de errores.

## 12. Propiedades, *fuzzing* y mutación

- **Pruebas de propiedades** (`fast-check`, `hypothesis`, `proptest`) para parsers, serializadores, ordenaciones, cálculos con invariantes ("decodificar(codificar(x)) = x").
- **Fuzzing** de parsers y entradas externas (`go test -fuzz`, `atheris`, `jazzer.js`, `cargo-fuzz`).
- **Mutación** (Stryker, mutmut) para comprobar que las pruebas detectan cambios reales en lógica crítica; úsala de forma selectiva, no sobre todo el código.

## 13. Cobertura

- La cobertura es una **señal** para encontrar código sin probar, no una meta. Un umbral razonable en CI (por ejemplo 70-80 % en líneas nuevas) evita retrocesos; 100 % obligatorio suele fomentar pruebas inútiles.
- Mira la cobertura de **ramas** y de las rutas de error.
- Excluye código generado y configuración, y justifica cada exclusión.

## 14. Pruebas flaky (intermitentes)

1. **Reproduce** en bucle (`--repeat-each=50`, `pytest -p no:randomly --count`, `for i in {1..50}`), con paralelismo y CPU limitada como en CI.
2. Causas habituales: esperas fijas (`sleep`), orden o datos compartidos, tiempo real, puertos fijos, animaciones, red real, carreras entre la aplicación y el test, recursos limitados.
3. Arregla la causa (esperar la condición, aislar datos, controlar el reloj); **no** "reintentar hasta que pase". Los reintentos en CI solo para e2e, con trazas, y reportando qué pruebas reintentaron.
4. Si no puedes arreglarlo ya: **cuarentena** explícita con ticket y fecha (no `skip` silencioso).

## 15. Pruebas de funciones de IA (LLM, agentes)

- Separa lo determinista (parseo, herramientas, validación de salidas) de lo generativo.
- Para lo generativo, usa **conjuntos de evaluación** (casos de oro) con criterios medibles (corrección, formato, seguridad), ejecuta varias veces y compara tasas, no una respuesta única.
- Fija la **versión del modelo** y registra entradas y salidas; usa respuestas grabadas para pruebas rápidas y un conjunto menor de pruebas reales programadas.
- Prueba **comportamiento adversarial**: inyección de instrucciones, salidas mal formadas, herramientas que fallan, límites de tokens.

## 16. Código heredado sin pruebas

1. Escribe **pruebas de caracterización** que fijen el comportamiento actual (aunque sea feo).
2. Encuentra *costuras* (puntos donde sustituir dependencias) para aislar sin reescribir.
3. Refactoriza en pasos pequeños con las pruebas en verde.
4. Cada bug nuevo añade una prueba.

## 17. CI

- Ejecuta lint, tipos y pruebas en cada PR; las e2e en paralelo o por *sharding*.
- Guarda artefactos de fallo (trazas de Playwright, capturas, informes de cobertura).
- Caché de dependencias y de navegadores; versiones fijadas.
- Falla rápido: orden por coste y por probabilidad de fallo.
- Informe de pruebas lentas y de pruebas flaky para vigilarlas.
