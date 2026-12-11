# Spec 002 — Mobile Nativo con Capacitor

## Contexto

Worklyst es un gestor de proyectos y tareas con IA. El frontend (TanStack Start + React 19 + Tailwind v4) ya tiene componentes mobile-first (`BottomNav`, `FiltersDrawer`, FAB en grupos), pero actualmente corre solo como web. Este spec define cómo envolver la app en **Capacitor** para generar APK/IPA reales, con plugins nativos esenciales y un layout adaptado a cada vista para que la experiencia en móvil se sienta nativa.

**Restricciones de la constitution que moldean el diseño:**
- Stack fijo: TanStack Start + React 19 + Tailwind v4 + TypeScript + pnpm.
- Lógica fuera de la UI: todo el código de Capacitor vive en `src/lib/native/` y se consume vía hooks.
- No tocar backend: el frontend solo consume contratos existentes. Push notifications requieren endpoints del backend (los implementa el compañero).
- Alias `#/*` obligatorio en todos los imports internos.

---

## Historias de usuario

### HU-01: Setup de Capacitor y primer build nativo

Como desarrollador quiero instalar Capacitor y configurar el proyecto para que el build actual de TanStack Start corra como app nativa en Android/iOS, de modo que `npx cap run android` abra la app en un emulador.

**Criterios:**
- ✔ `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/ios` instalados como dependencias de `@worklyst/frontend`
- ✔ `capacitor.config.ts` creado con `appId: "com.worklyst.app"`, `appName: "Worklyst"`, `webDir` apuntando al output de TanStack Start
- ✔ Los 8 plugins esenciales instalados: `app`, `status-bar`, `splash-screen`, `keyboard`, `push-notifications`, `local-notifications`, `preferences`, `device`
- ✔ Scripts en `package.json`: `cap:sync`, `cap:android`, `cap:ios`, `cap:build`
- ✔ `npx cap sync` se ejecuta sin errores tras `pnpm build`
- ✔ La carpeta `android/` y `ios/` están gitignored (el equipo decide si versionarlas)

---

### HU-02: Capa de abstracción nativa (`src/lib/native/`)

Como desarrollador quiero que todo acceso a APIs de Capacitor pase por wrappers centralizados en `src/lib/native/`, de modo que la lógica de UI nunca importe directamente de `@capacitor/*` y en web (dev) todo funcione con fallbacks graceful.

**Criterios:**
- ✔ Existe `src/lib/native/platform.ts` con funciones `isNative()`, `isAndroid()`, `isIOS()`, `isWeb()` que funcionan sin Capacitor (retornan false en web)
- ✔ Existe `src/lib/native/splash.ts` con `hideSplash()` que llama a `SplashScreen.hide()` en nativo y hace noop en web
- ✔ Existe `src/lib/native/status-bar.ts` con `configureStatusBar()` que setea color y estilo en nativo, noop en web
- ✔ Existe `src/lib/native/keyboard.ts` con `onKeyboardShow(cb)`, `onKeyboardHide(cb)` que usan `Keyboard.addListener` en nativo y fallback con `visualViewport` en web
- ✔ Existe `src/lib/native/preferences.ts` con `getPreference(key)`, `setPreference(key, value)`, `removePreference(key)` que usan `Preferences` en nativo y `localStorage` en web
- ✔ Existe `src/lib/native/device.ts` con `getDeviceInfo()` que retorna `{ id, platform, model }` desde el plugin en nativo y datos del browser en web
- ✔ Existe `src/lib/native/push.ts` con `requestPushPermission()`, `getPushToken()`, `onPushNotification(cb)` que usan `PushNotifications` en nativo y noop en web
- ✔ Todos los wrappers importan desde `@capacitor/*` dinámicamente o protegen con `isNative()` para que no rompan en web
- ✔ Ningún componente de `src/components/` ni ruta de `src/routes/` importa directamente de `@capacitor/*`

---

### HU-03: Boot nativo (splash, status bar, safe areas)

Como usuario quiero que al abrir la app en móvil se muestre una splash nativa con la identidad de Worklyst, el status bar tenga el color de marca, y el layout respete notch y home indicator, de modo que la primera impresión sea nativa.

**Criterios:**
- ✔ Splash screen nativa visible en cold start; se oculta programáticamente tras `restoreSession()` + primer render en `__root.tsx`
- ✔ `SplashScreen.launchAutoHide: false` en `capacitor.config.ts` para control manual
- ✔ Status bar con `backgroundColor` acorde a `Worklyst/Fondo (#F9FAFB)` en Android, `style: "LIGHT"` sobre fondo claro
- ✔ El `<body>` y contenedores principales usan `safe-area-inset-top` y `safe-area-inset-bottom` (CSS env) para respetar notch/home indicator
- ✔ `BottomNav` incluye padding-bottom del safe-area para que no quede tapada por el home indicator
- ✔ `Header` no queda oculto bajo el status bar
- ✔ El viewport meta incluye `viewport-fit=cover` para que los safe-area-inset funcionen

---

### HU-04: Keyboard handling

Como usuario quiero que al enfocar un input o la SearchBar en móvil, el layout se ajuste para que el campo sea visible y los botones de acción sigan accesibles, de modo que pueda escribir formularios sin que el teclado tape el contenido.

**Criterios:**
- ✔ Hook `useKeyboardVisible()` que retorna `{ visible: boolean, height: number }` reactivo
- ✔ Al mostrar el teclado en vistas con `SearchBar`, el header y el contenido se desplazan correctamente (no quedan ocultos)
- ✔ En modales de formulario (`ProjectFormModal`, `GroupFormModal`, `TaskFormModal`), el botón de submit permanece visible sobre el teclado
- ✔ `Keyboard.resize: "body"` y `resizeOnFullScreen: true` configurados en `capacitor.config.ts`
- ✔ En web/desktop el hook retorna `{ visible: false, height: 0 }` y no afecta el layout

---

### HU-05: Preferences nativas

Como usuario quiero que mis preferencias de vista (grid/lista, tab activa) persistan de forma nativa en el dispositivo, de modo que sobrevivan al caché del navegador y se comporten como settings de una app nativa.

**Criterios:**
- ✔ `usePersistedTab` migrado para usar `src/lib/native/preferences.ts` como backend de almacenamiento
- ✔ Las claves de preferencia se definen como constantes centralizadas (no strings mágicos)
- ✔ En web, las preferencias se siguen guardando en `localStorage` (fallback transparente)
- ✔ Los valores persisten tras cerrar y reabrir la app en móvil
- ✔ No se pierde la preferencia del usuario al migrar (lectura de `localStorage` existente como fallback)

---

### HU-06: Layout mobile — Header y BottomNav

Como usuario móvil quiero un Header compacto con búsqueda colapsable y una BottomNav que respete el safe-area, de modo que la navegación principal sea cómoda con una mano.

**Criterios:**
- ✔ En `<md`, el Header muestra el logo + icono de notificación (con badge) + avatar, sin breadcrumbs (ya están en el contexto del BottomNav)
- ✔ En `<md`, el botón de notificación abre un panel/overlay con las notificaciones
- ✔ `BottomNav` oculta el label del item activo en pantallas muy pequeñas (< 360px) y solo muestra el icono
- ✔ `BottomNav` tiene `padding-bottom: env(safe-area-inset-bottom)` para el home indicator
- ✔ El item activo en BottomNav usa `primary-600` como color y un indicador de pill compartido (animación `layoutId`)
- ✔ En `≥md` la BottomNav no se renderiza (solo sidebar)

---

### HU-07: Layout mobile — Vista de Proyectos

Como usuario móvil quiero ver mis proyectos en una lista de cards a una columna con búsqueda colapsable y filtros accesibles, de modo que pueda navegar y filtrar proyectos cómodamente en pantalla pequeña.

**Criterios:**
- ✔ En `<md`, el `SearchBar` del header se colapsa a un icono que al tocarlo expande a full-width con animación
- ✔ En `<md`, los pills de filtro ("Todos", "Activos", "Completados") se muestran en scroll horizontal con `overflow-x: auto` y sin scrollbar visible
- ✔ En `<md`, el toggle "Cuadrícula/Lista" no aparece; la vista por defecto es cards en 1 columna
- ✔ En `<md`, existe un FAB (botón flotante) para "Nuevo proyecto" en la esquina inferior derecha, por encima del BottomNav
- ✔ En `<md`, existe un botón/icono de "Filtros" que abre el `FiltersDrawer` adaptado como bottom sheet
- ✔ Las `ProjectCard` se apilan en 1 columna con spacing adecuado (`gap-3`)
- ✔ En `≥md` el layout actual no cambia (search + pill + toggle + grid/lista)

---

### HU-08: Layout mobile — Vista de Grupos

Como usuario móvil quiero ver mis grupos en cards a una columna con búsqueda y el FAB de crear grupo, de modo que la experiencia sea consistente con la vista de proyectos.

**Criterios:**
- ✔ En `<md`, el `SearchBar` se colapsa a icono igual que en Proyectos
- ✔ El FAB de "Nuevo grupo" ya existe; verificar que respeta el safe-area y no queda tapado por el BottomNav
- ✔ `GroupCard` se apila en 1 columna con `gap-3` en `<md`
- ✔ En `<md`, el grid pasa de `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3` a solo 1 columna fija (sin breakpoint intermedio que corte mal)
- ✔ En `≥md` el layout actual no cambia

---

### HU-09: Layout mobile — Vista de Tareas (Kanban y Lista)

Como usuario móvil quiero poder ver el tablero Kanban y la lista de tareas de un proyecto de forma cómoda, de modo que pueda mover tareas entre columnas sin gestos complicados.

> **⚠️ Decisiones pendientes de diseño:** El desarrollador definirá el layout específico del Kanban en móvil (no snap-x). Opciones a evaluar: scroll horizontal libre, selector de columna como dropdown arriba, o pestañas swipeables. Se decide al iniciar esta HU.

**Criterios:**
- ✔ En `<md`, la vista "Lista" muestra las tareas agrupadas por columna con un sticky header por columna
- ✔ En `<md`, las `TaskCard` muestran información esencial: título, asignado (avatar), y fecha límite
- ✔ En `<md`, existe un mecanismo para mover tareas entre columnas (swipe, menú contextual, o selector) — decisión pendiente de diseño
- ✔ En `<md`, el botón "Nueva Tarea" es un FAB o botón sticky en la parte inferior
- ✔ En `<md`, el toggle "Tablero/Lista" se muestra como tabs de segmento (no tabs de línea)
- ✔ En `≥md` el Kanban grid de 4 columnas no cambia
- ✔ `ProjectDescription` usa `line-clamp-2` en móvil con toggle "Ver más"

---

### HU-10: Registro de dispositivo y push notifications

Como usuario quiero que mi dispositivo se registre para recibir notificaciones push, de modo que pueda ser notificado cuando el agente IA termine un análisis o una tarea me sea asignada.

> **⚠️ Dependencia externa:** Esta HU requiere que el compañero implemente los endpoints backend (`POST /api/devices`, `DELETE /api/devices/:id`) y el servicio de FCM. El frontend solo necesita estar listo para registrar tokens y recibir pushes. Si el backend no está listo, esta HU queda bloqueada.

**Criterios:**
- ✔ Al iniciar sesión, se solicita permiso de notificaciones push al usuario (solo la primera vez)
- ✔ El push token del dispositivo se envía al backend: `POST /api/devices { token, platform, deviceId }`
- ✔ Al cerrar sesión, el dispositivo se desregistra: `DELETE /api/devices/:deviceId`
- ✔ Al recibir un push en foreground, se muestra una notificación local con el título y body del payload
- ✔ Al tocar un push, la app navega a la ruta indicada en `data.route` del payload
- ✔ El hook `useDeepLink()` parsea el payload y ejecuta la navegación correcta
- ✔ En web, `requestPushPermission()` usa la API nativa del browser (`Notification.requestPermission`) como fallback

---

### HU-11: Notificaciones locales (recordatorios de tareas)

Como usuario quiero recibir notificaciones locales cuando una tarea asignada se acerca a su fecha límite, de modo que no se me pasen deadlines.

**Criterios:**
- ✔ Hook `useTaskReminders()` que programa notificaciones locales para tareas con deadline
- ✔ La notificación se programa cuando se crea o edita una tarea con fecha límite
- ✔ La notificación se cancela cuando la tarea se completa o elimina
- ✔ El texto de la notificación es en español: `"La tarea '{titulo}' vence mañana"` o similar
- ✔ Las notificaciones se re-programan al reabrir la app (revisar tareas pendientes del usuario)
- ✔ En web, `LocalNotifications` hace fallback a `Notification` API del browser o noop si no hay permiso

---

## Decisiones técnicas clave

### Plugins de Capacitor

**Instalados en este spec (8):**
| Plugin | Propósito |
|--------|-----------|
| `@capacitor/app` | Ciclo de vida, back button Android, app state |
| `@capacitor/status-bar` | Color del status bar |
| `@capacitor/splash-screen` | Splash nativa en cold start |
| `@capacitor/keyboard` | Layout con teclado |
| `@capacitor/push-notifications` | FCM / APNs |
| `@capacitor/local-notifications` | Recordatorios de tareas |
| `@capacitor/preferences` | KV storage nativo |
| `@capacitor/device` | Device ID para registro push |

### Arquitectura de la capa nativa

```
src/lib/native/
├── platform.ts        ← isNative(), isAndroid(), isIOS(), isWeb()
├── splash.ts          ← hideSplash()
├── status-bar.ts      ← configureStatusBar()
├── keyboard.ts        ← onKeyboardShow/Hide(), useKeyboardVisible()
├── preferences.ts     ← get/set/removePreference()
├── device.ts          ← getDeviceInfo()
├── push.ts            ← requestPermission, getPushToken, onPushNotification
└── index.ts           ← barrel export
```

**Principio:** Todo el código de UI importa desde `src/lib/native/`, nunca de `@capacitor/*`. Los wrappers detectan si están en nativo y hacen fallback graceful en web.

### Estructura del layout mobile

| Breakpoint | Componente |
|-----------|-----------|
| `<md` | BottomNav + Header compacto + safe areas + FABs |
| `≥md` | Sidebar + Header completo (breadcrumbs, búsqueda inline) |

### Kanban en móvil

**Descartado:** `scroll-snap` / snap-x (el desarrollador lo probó y no convence).

**Opciones a decidir al iniciar HU-09:**
1. Scroll horizontal libre con scroll nativo (sin snap)
2. Selector de columna como dropdown arriba (la columna se renderiza en vertical)
3. Tabs swipeables (deslizar para cambiar de columna, como apps nativas)
4. Vista de lista como default en móvil (Kanban solo en desktop)

### Push notifications — dependencia del compañero

El compañero implementa el backend de push:
- `POST /api/devices` — registrar token
- `DELETE /api/devices/:id` — cleanup al logout
- Servicio FCM/APNs para enviar pushes
- El agente IA notifica al usuario tras análisis (hook en el servicio del agente)

Si el compañero no lo implementa, las HUs 10 y 11 quedan como infraestructura lista en frontend pero sin efecto hasta que el backend exista.

### Fuera de scope

- ❌ `@capacitor/haptics` — futuro, se agrega cuando se necesite feedback táctil
- ❌ `@capacitor/network` / modo offline con cola de mutaciones — futuro
- ❌ `@capacitor/share`, `@capacitor/camera`, `@capacitor/filesystem`, `@capacitor/toast` — futuro
- ❌ `scroll-snap` para Kanban en móvil — descartado
- ❌ Implementación backend de push (la hace el compañero)
- ❌ Firma de APK / provisioning profiles iOS — proceso de deployment, no spec de código
- ❌ Firebase config (google-services.json, GoogleService-Info.plist) — requiere cuenta Firebase del equipo
- ❌ Dark mode — no existe en Worklyst actualmente, futuro

---

## Registro (al cerrar el módulo)

- Commits: ...
- ACs: todas las HUs marcadas ✔ con fecha
- Notas de cierre: ...
