---
name: web-to-desktop-ta
description: "Convierte una aplicación web en una aplicación de escritorio para Windows con instalador, usando Tauri o Electron. Úsala cuando el usuario pida una app de escritorio, un .exe o un instalador a partir de una web o de un proyecto web existente."
---

# web-to-desktop-ta — de web a aplicación de Windows

El resultado es un instalador que el usuario puede ejecutar, no solo un proyecto que arranca en modo desarrollo. Empieza por Windows; otros sistemas solo si los piden.

## 1. Antes de tocar nada

1. Confirma que el usuario quiere una app de escritorio. No la propongas como sustituto de la web.
2. Lee `package.json` y la configuración de build. Averigua: cómo se compila, en qué carpeta queda la salida estática, el puerto de desarrollo y si hay un servidor propio (rutas de API, base de datos, renderizado en servidor).
3. Ejecuta el build web y comprueba que termina bien. Si ya falla, arréglalo o avisa antes de empaquetar.
4. Comprueba las herramientas disponibles: `node --version` y, para Tauri, `cargo --version`.

## 2. Elegir la base

| Situación | Elección | Por qué |
|---|---|---|
| Web estática o SPA, y hay Rust | **Tauri** | Usa el WebView2 de Windows, así que el instalador no incluye un navegador |
| Hay un servidor en Node que debe correr en el equipo | **Electron** | Ya trae Node; no hay que empaquetar el servidor como un binario aparte |
| Web estática y no hay Rust | **Electron**, o pregunta si quiere instalar Rust | Instalar Rust y las herramientas de compilación de Microsoft es un paso grande que decide el usuario |
| El servidor es remoto y la app solo lo consume | Tauri o Electron con la interfaz compilada dentro | No empaquetes secretos del servidor en la app |

Di en una frase cuál eliges y por qué antes de instalar dependencias.

## 3. Tauri

1. Añade `@tauri-apps/cli` como dependencia de desarrollo y ejecuta `tauri init`.
2. En `src-tauri/tauri.conf.json` ajusta `identifier` (estilo `com.empresa.app`) y la sección `build`: `beforeDevCommand`, `beforeBuildCommand`, `devUrl` y `frontendDist` (la carpeta de salida estática, relativa a `src-tauri`).
3. Concede en las capacidades solo los permisos que la app use.
4. Compila con `tauri build`. El instalador NSIS queda bajo `src-tauri/target/release/bundle/nsis/`.
5. Si hay un proceso aparte, decláralo como `bundle.externalBin` (sidecar). Un servidor Node necesita antes convertirse en un binario autónomo.

## 4. Electron

1. Añade `electron` y `electron-builder` como dependencias de desarrollo.
2. Crea el proceso principal con `contextIsolation: true`, `sandbox: true` y `nodeIntegration: false`. Carga la interfaz compilada; no cargues contenido remoto con acceso a Node.
3. Bloquea la navegación fuera de la app (`will-navigate`) y las ventanas nuevas (`setWindowOpenHandler` devolviendo `{ action: 'deny' }`). Abre enlaces externos con `shell.openExternal` solo tras validar la URL.
4. Si hay servidor local, arráncalo desde el proceso principal en `127.0.0.1` y un puerto libre, y ciérralo al salir.
5. En `package.json` añade `main` y la clave `build` con `appId`, `productName` y `win.target: nsis`. Compila con `electron-builder --win nsis`.

## 5. Lo que suele romperse

- Rutas absolutas en el HTML compilado (`/assets/...`) que no cargan desde la app; ajusta la base del empaquetador.
- Enrutado del lado del cliente que da 404 al recargar.
- Datos que se escriben junto al ejecutable: usa la carpeta de datos de la aplicación.
- Variables de entorno de desarrollo que no existen en la app instalada.
- Iconos sin configurar.

## 6. Verificar y entregar

1. Comprueba que el instalador existe y di su ruta y tamaño.
2. Arranca la app empaquetada (no el modo desarrollo) y revisa que carga y que la función principal responde.
3. Entrega el instalador como archivo final.
4. Avisa de que sin firma de código Windows mostrará una advertencia de SmartScreen al instalarlo. Firmar requiere un certificado que aporta el usuario.

No publiques ni subas el instalador a ningún sitio sin que lo pida.
