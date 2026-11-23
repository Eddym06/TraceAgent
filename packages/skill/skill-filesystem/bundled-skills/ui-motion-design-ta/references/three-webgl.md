# 3D, WebGL, Rive y Lottie

> **Skill:** [`../SKILL.md`](../SKILL.md) · El 3D es caro: justifícalo con una función (producto que se gira, escena que explica, identidad de marca) y dale un plan de carga, un respaldo y un presupuesto. Si una imagen, vídeo corto o animación CSS cuenta lo mismo, usa eso.

---

## 1. Elegir la herramienta

| Necesidad | Herramienta | Nota |
|---|---|---|
| Visor o escena a medida en React | `three` + `@react-three/fiber` + `@react-three/drei` | Control total; carga diferida obligatoria |
| 3D sin React o escena integrada en una página estática | `three` directo | Mismo presupuesto y reglas |
| Objeto 3D diseñado visualmente, interacción simple | Spline (`@splinetool/react-spline` o `@splinetool/viewer`) | Rápido de iterar; el runtime pesa, aplícale carga diferida y póster |
| Producto o modelo para ver y girar con mínimo código | `<model-viewer>` (Google) | Web Component, AR en móvil, buen respaldo |
| Icono, toggle o avatar interactivo con estados | Rive (`@rive-app/react-canvas`) | Máquina de estados, archivos `.riv` pequeños |
| Animación vectorial lineal exportada (check, loader, ilustración) | dotLottie (`@lottiefiles/dotlottie-react`) | `.lottie` comprimido; evita Lottie JSON enorme |
| Fondo de partículas o shader decorativo | Three.js o un shader en un `<canvas>` simple | Presupuesto pequeño, pausa fuera de pantalla |

## 2. Reglas de carga y presupuesto

1. **Nunca en el bundle inicial.** `React.lazy`/`next/dynamic(..., { ssr: false })`/`import()` bajo demanda o al entrar en el viewport.
2. **Póster o esqueleto del tamaño final** (imagen estática renderizada de la escena) mientras carga y para `prefers-reduced-motion` o fallo de WebGL.
3. **Assets:** modelos glTF/GLB comprimidos (Draco o Meshopt para geometría, KTX2/Basis para texturas), texturas ≤ 2048 px, objetivo de unos pocos MB en total. Optimiza con `gltf-transform` o `gltfpack`.
4. **DPR acotado:** `dpr={[1, 2]}`; en móviles de gama baja, 1–1.5.
5. **Pausa:** fuera de pantalla y con la pestaña oculta no se renderiza.
6. **Detección y fallo:** si falla WebGL o se pierde el contexto (`webglcontextlost`), muestra el póster y no rompas la página.
7. **Scroll:** el canvas no debe capturar la rueda si la página es desplazable; desactiva el zoom de `OrbitControls` o limita el área interactiva.

## 3. React Three Fiber: esqueleto

```tsx
// Hero3D.tsx — este archivo se importa con lazy/dynamic, nunca de forma estática
'use client';
import { Suspense } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, Float, ContactShadows, useGLTF } from '@react-three/drei';

function Model() {
  const { scene } = useGLTF('/models/product.glb'); // Draco/Meshopt comprimido
  return <primitive object={scene} />;
}

export default function Hero3D() {
  return (
    <div className="relative h-[420px] w-full" aria-label="Vista 3D del producto" role="img">
      <Canvas dpr={[1, 2]} camera={{ position: [0, 0, 4.5], fov: 40 }} frameloop="demand">
        <ambientLight intensity={0.6} />
        <directionalLight position={[4, 6, 4]} intensity={1.4} />
        <Suspense fallback={null}>
          <Float speed={1.5} rotationIntensity={0.4} floatIntensity={0.5}>
            <Model />
          </Float>
          <ContactShadows position={[0, -1.2, 0]} opacity={0.35} blur={2.4} />
          <Environment preset="city" />
        </Suspense>
      </Canvas>
    </div>
  );
}
```
Uso:
```tsx
const Hero3D = lazy(() => import('./Hero3D'));
<Suspense fallback={<img src="/models/product-poster.avif" alt="" className="h-[420px] w-full object-contain" />}>
  <Hero3D />
</Suspense>
```
- El `<Suspense>` **exterior** cubre la carga del chunk; el **interior** (dentro de `<Canvas>`) cubre los assets 3D.
- `frameloop="demand"` renderiza solo cuando algo cambia; con animación continua (`Float`, rotación automática) cambia a `"always"` y alterna a `"never"` cuando salga de pantalla con `IntersectionObserver`; o llama a `invalidate()` desde los controles.
- `useGLTF.preload('/models/product.glb')` cuando sepas que se va a necesitar.
- Con reduced-motion: sin `Float` ni rotación automática, pose estática.

## 4. Three.js directo (resumen)

- Un único `WebGLRenderer`, `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))`, `ResizeObserver` para ajustar tamaño.
- Bucle con `renderer.setAnimationLoop`, detenido (`setAnimationLoop(null)`) fuera de pantalla.
- Libera: `geometry.dispose()`, `material.dispose()`, `texture.dispose()` y `renderer.dispose()` al desmontar para evitar fugas de memoria de GPU.
- Instancia (`InstancedMesh`) cuando repitas muchos objetos; evita cientos de luces o sombras dinámicas.
- Sombras y post-procesado (bloom, SSAO) cuestan: actívalos solo si se notan, y con una opción de calidad baja en móvil.

## 5. Shaders y fondos decorativos

- Un `<canvas>` a pantalla completa con un fragment shader suele pesar menos que una escena 3D completa.
- Usa `prefers-reduced-motion` para congelar `uTime`; cuida el contraste del texto encima (superpón una capa semitransparente).
- Resolución interna reducida (renderiza a la mitad y escala) para efectos difusos.

## 6. Rive y dotLottie

- **Rive:** diseña la máquina de estados en el editor (idle, hover, pressed, success) y controla las entradas desde código (`useStateMachineInput`). Pausa fuera de pantalla; ofrece una imagen estática con reduced-motion.
- **dotLottie:** para animaciones de una vez (éxito, vacíos, onboarding). Prefiere el formato `.lottie`, tamaño ≤ ~100 KB, `autoplay` solo cuando sea visible, y `loop` únicamente si aporta.
- Ambos necesitan una descripción accesible (`aria-label`) o `aria-hidden` si son decorativos.

## 7. Accesibilidad y alternativas

- El 3D no debe ser la única vía para obtener información: añade texto, imágenes o especificaciones al lado.
- Controles alternativos por teclado para girar o cambiar de vista cuando el 3D sea interactivo (botones "girar", "siguiente vista").
- Descripción breve del contenido (`aria-label`/`aria-describedby`); si es decorativo, `aria-hidden="true"`.
- Evita parpadeos y movimientos rápidos de gran superficie.

## 8. Qué medir

- Peso total de la ruta con 3D (JS + assets) y tiempo hasta primera imagen del canvas.
- FPS en un móvil de gama media (objetivo ≥ 50), memoria de GPU estable al navegar entre vistas.
- LCP de la página sin que el 3D lo retrase.
