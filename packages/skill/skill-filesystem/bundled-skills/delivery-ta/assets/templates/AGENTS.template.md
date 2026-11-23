# AGENTS.md

<!-- Instrucciones para agentes de IA y personas nuevas. Corto, concreto y verificable.
     Guarda en la raíz; añade otros AGENTS.md en subcarpetas con reglas propias. -->

Una frase: qué es este proyecto y qué hace.

## Comandos

```sh
pnpm install            # instalar (Node >=24, pnpm >=10)
pnpm run dev            # desarrollo con recarga
pnpm run test           # tests; un solo archivo: pnpm run test -- ruta/al/archivo.test.ts
pnpm run lint           # lint y formato (comprobación)
pnpm run typecheck      # tipos
pnpm run build          # compilación de producción
pnpm run check          # lint + tipos + tests: lo que ejecuta la CI
```

## Estructura

```
src/       código de la aplicación
tests/     pruebas
docs/      decisiones (docs/adr) y guías
scripts/   automatización del repositorio
```

## Convenciones

- TypeScript estricto; sin `any` sin justificar.
- Nombres: …; errores: …; pruebas junto a …
- Commits: Conventional Commits (`feat:`, `fix:`…). Un tema por PR.
- Los cambios de comportamiento actualizan la documentación en el mismo PR.

## No tocar

- `dist/`, `lib/` y archivos generados: se regeneran con `pnpm run build`.
- Migraciones ya aplicadas (`db/migrations/`): se crean nuevas, no se editan.

## Trampas conocidas

- Requiere Node >=24; con versiones anteriores `pnpm run dev` falla en silencio.
- Variables de entorno: ver `.env.example`; la app no arranca sin `DATABASE_URL`.
- El puerto 3000 debe estar libre.

## Seguridad

- Secretos solo en `.env` (ignorado por git) o en el gestor del entorno. Nunca en el repositorio, logs ni capturas.
- No envíes datos del proyecto a servicios externos sin permiso.
