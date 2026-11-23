# Nombre del proyecto

Una frase: qué hace y para quién.

## Requisitos

- Node `>=24` (ver `.nvmrc`) y pnpm `>=10` — o Python `>=3.12` y uv
- Docker (solo si usas la base de datos local con Compose)

## Empezar

```bash
git clone <url> && cd <proyecto>
cp .env.example .env        # rellena los valores
pnpm install                # o: uv sync
pnpm run dev                # http://localhost:3000
```

## Comandos

| Comando | Qué hace |
|---|---|
| `pnpm run dev` | Servidor de desarrollo con recarga |
| `pnpm run test` | Tests |
| `pnpm run lint` | Lint y comprobación de formato |
| `pnpm run typecheck` | Comprobación de tipos |
| `pnpm run build` | Compilación de producción |
| `pnpm run check` | Lint + tipos + tests (lo mismo que la CI) |

## Variables de entorno

Descritas en `.env.example`. Se validan al arrancar; si falta una, el error dice cuál.

## Estructura

```
src/        código de la aplicación
tests/      pruebas
docs/       decisiones (docs/adr) y guías
scripts/    automatización del repositorio
```

## Despliegue

Pasos o enlace al documento de despliegue (`docs/deploy.md`).

## Decisiones técnicas

Resumen de las decisiones clave y enlace a los ADR.

## Contribuir

Ramas cortas, un tema por PR, `pnpm run check` en verde antes de abrirlo.

## Licencia

<tipo de licencia> — o "pendiente de definir".
