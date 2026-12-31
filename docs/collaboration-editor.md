# Editor, autosave y colaboración

Contexto para tocar BlockNote, autoguardado, snapshots, colaboración Yjs,
presencia o navegación relacionada con el editor. Ver también
[coderabbit-learnings.md](coderabbit-learnings.md).

## Editor y autosave

- El editor se carga con `dynamic(..., { ssr: false })` porque BlockNote no es
  SSR-friendly. Mantén `EntryEditor` (`src/components/entry-editor.tsx`) como
  wrapper de import dinámico y `EntryEditorInner` como componente cliente interno.
- El autoguardado usa debounce de 1500 ms en `useDebouncedSave`. Los callbacks
  que leen estado desde timers deben usar refs para evitar closures obsoletos.
- Antes de iniciar un guardado se espera a cualquier guardado en vuelo para
  evitar que dos escrituras lleguen en distinto orden y una vieja pise a la
  nueva.
- Al desmontar, los pendientes se entregan a la cola global (`SaveQueueProvider`);
  los fallos definitivos se reportan sin bloquear otros recursos.
- Estados de guardado: `idle`, `unsaved`, `saving`, `saved`.
- `Entry` guarda `content` (Json de BlockNote) y `plainText`, que se regenera en
  cada guardado. Los snapshots automáticos de `EntryVersion` se guardan como
  máximo cada 5 minutos; al restaurar, primero se guarda una copia del estado
  actual. Ver [database.md](database.md).

## Reglas de negocio confirmadas

- **Reset/restauración de versión** (`src/lib/collaboration/client-session.ts`):
  al restaurar una versión no copies indiscriminadamente el estado del documento
  anterior al nuevo; eso puede reintroducir cambios que la restauración descartó
  deliberadamente. Las ediciones hechas durante el reemplazo sí deben
  conservarse como pendientes.
- **IndexedDB con `y-indexeddb` 9.0.12:** `whenSynced` no rechaza cuando falla
  la apertura de IndexedDB; esperar solo esa promesa puede bloquear la
  inicialización y la sincronización posterior. La espera debe gestionar el
  fallo de apertura o tener un límite. Además, aunque se capture el rechazo de
  `_db` para activar el fallback en memoria, la cadena interna `_db.then(...)`
  de la librería puede producir un rechazo no manejado.
- **Títulos de entrada** (`src/lib/entry-title.ts`): el límite cuenta puntos de
  código Unicode, no unidades UTF-16. El editor y el esquema del servidor deben
  usar la misma medida. No impongas un `maxLength` HTML de 100 al campo porque
  bloquearía títulos válidos con caracteres astrales.
- **Creación pendiente y `GuardedLink`** (`create-entry-button.tsx` y
  `navigation-guard.tsx`): invalidar la creación solo al desmontar el control o
  cambiar la ruta no basta; puede coincidir con una navegación que espera
  `flushGuard`. La creación debe perder vigencia cuando comienza la navegación
  de `GuardedLink`, sin descartar la ficha ya creada.

## Colaboración

- La colaboración usa Yjs, `y-indexeddb`, awareness/presencia y un servicio de
  sincronización con polling y reintentos (`src/lib/collaboration/`).
- Al tocar `client-session.ts`, `sync-service.ts`, presencia, protocolo o
  hooks de colaboración, revisa condiciones de carrera, orden de actualizaciones,
  limpieza de timers/listeners/suscripciones/observadores y el fallback en
  memoria cuando IndexedDB no está disponible.
- No dejes rechazos de promesas sin manejar ni catches vacíos.
- La sesión puede abrir la persistencia local sin red y activar sync después
  desde una instantánea ya confirmada por el servidor. El primer envío debe ser
  el delta contra esa base, no una semilla completa; la base incluye vector de
  estado y borrados, no solo el vector.
- Si una sesión solo local tiene cambios en memoria y no hay persistencia
  disponible, `release()` debe rechazar de forma reintentable y conservar la
  sesión; nunca descartar cambios sin una copia durable.
