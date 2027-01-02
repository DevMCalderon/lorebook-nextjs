# Editor, autosave y colaboración

Contexto para tocar BlockNote, autoguardado, snapshots, colaboración Yjs,
presencia o navegación relacionada con el editor. Ver también
[coderabbit-learnings.md](coderabbit-learnings.md).

## Editor y autosave

- El editor se carga con `dynamic(..., { ssr: false })` porque BlockNote no es
  SSR-friendly. Mantén `EntryEditor` (`src/components/entry-editor.tsx`) como
  wrapper de import dinámico y `EntryEditorInner` como componente cliente interno.
- La edición se separa en sesión (`entry-editor/session.tsx`), marco persistente
  (`entry-editor/frame.tsx`) y controles. `EntryEditorSessionProvider` agrupa
  colaboración, editor de BlockNote, título, guardado y aviso de navegación, y
  se consume con `useEntryEditorSession`; el estado y guardado del título viven
  en `useEntryTitle` (`entry-editor/use-entry-title.ts`), con debounce,
  reconciliación remota, validación y errores. Acepta un modo opcional de
  borrador local que consulta el estado fresco y enruta cada guardado entre
  metadatos locales y servidor.
- `EntryEditorFrame` posee el campo de título, la vista de BlockNote, el modo de
  edición móvil, el doble toque, la carga inicial y los errores globales, y
  expone `isEditing` con `useEntryEditorFrame`. Los controles completos viven en
  `full-toolbar.tsx`, `full-before-canvas.tsx` y `full-overlays.tsx`, y llenan
  espacios fijos (`toolbarStart`, `toolbarEnd`, `findBar`, `beforeCanvas`,
  `overlays` y `floatingControls`). `EntryEditorInner` compone proveedor, marco y
  controles, y conserva en su composición los estados que cruzan espacios
  (explorador y buscador abiertos, atajo de búsqueda); los estados locales de
  padre, escenas y encabezados quedan en sus controles.
- Nunca envuelvas ni sustituyas el marco o el lienzo de forma condicional:
  cambiar de controles debe cambiar solo el contenido de los espacios para no
  remontar BlockNote ni perder foco, scroll o deshacer. La carga y el error
  inicial tampoco deben desmontar la vista del editor. La prueba estructural
  `entry-editor/frame.test.tsx` comprueba que cambiar espacios y alternar
  carga/error conserva el montaje, la instancia del editor y el foco del título.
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

## Borradores locales

- Los metadatos de un borrador se guardan en IndexedDB por usuario: UUID,
  padre, título, estado (`local`, `creating` o `created`) y la semilla Yjs original como
  bytes inmutables. El documento editable sigue usando la persistencia normal
  de la entry, con el UUID como identificador; no se migra su formato.
- La semilla no se actualiza cuando el usuario edita el documento. Los
  reintentos de materialización siempre envían la semilla guardada, nunca el
  estado Yjs actual.
- La materialización sigue este orden: crear la fila con el UUID y la semilla
  originales mediante `createDraftEntry`, aplicar el título local con
  `updateEntryTitle` y solo entonces marcar el borrador como `created`. Si se
  pierde una respuesta antes de `created`, el reintento recupera la fila
  existente comparando el comprobante inmutable de creación, no el documento
  editable. Si otra pestaña ya modificó el documento, la recuperación conserva
  su `ydoc`, `content`, `plainText` y versión actuales; después se aplica el
  título local según el flujo normal de materialización.
- Un borrador con estado `created` no vuelve a llamar a `createDraftEntry`: su
  documento del servidor puede haber cambiado y ya no coincidir con la semilla.
  La activación de la sesión se hace después con `activateSync` usando la
  semilla original como línea base.
- Antes de crear un borrador se materializan los padres que también sean
  borradores locales. El estado `created` se confirma con el título esperado:
  si el título local cambió durante la petición, se aplica el nuevo antes de
  marcar.
- Antes de llamar a `createDraftEntry` el borrador pasa a `creating` y guarda
  el número del intento en la lista de intentos abiertos: la fila puede existir
  aunque se pierda la respuesta. Al recibir `rowAbsent` se libera solo ese
  intento, dentro de la misma transacción, y el borrador vuelve a `local`
  únicamente si no queda ninguno abierto; un intento con respuesta perdida
  mantiene el bloqueo. Los borradores antiguos en `creating` sin lista se
  tratan como con un intento abierto. El título sigue siendo editable.
- El editor guarda el título en los metadatos locales mientras el borrador está
  en `local` o `creating`; cuando el borrador ya es `created`, usa el flujo
  normal de servidor. Si la escritura local se rechaza porque la creación ganó
  la carrera, se relee el estado y, si ya es `created`, se confirma por la vía
  del servidor sin mostrar error. Un guardado local correcto no consulta el
  servidor; si el borrador no existe, falla como error definitivo sin escribir
  en servidor.
- El descarte local solo se permite con estado `local`. Descarte y
  materialización comparten una reserva exclusiva por borrador que se registra
  antes del primer await y se mantiene durante toda la operación: el descarte
  rechaza si hay una materialización en curso, y la materialización espera al
  descarte en curso y luego decide con el almacenamiento fresco (falla con
  "Local draft not found" si el borrador ya se descartó). Primero se borran los
  metadatos —punto de confirmación— y después las bases Yjs y claves auxiliares
  del UUID; si la limpieza queda bloqueada por otra pestaña, el borrador ya no
  puede reaparecer y el fallo se informa.
- La sección crítica de la materialización —lectura del borrador, reclamo
  `creating`, creación de la fila, escritura del título y confirmación `created`—
  se excluye entre pestañas por usuario y UUID con Web Locks, porque la reserva en
  memoria solo coordina una instancia del módulo y `updateEntryTitle` es
  last-write-wins. La pestaña que llega después espera y decide con el
  almacenamiento fresco. Si el navegador no expone Web Locks (contexto no seguro)
  la materialización se rechaza antes de leer o escribir el borrador, que queda
  en `local`; el descarte sigue protegido entre pestañas por el estado `creating`
  y por el borrado condicional de los metadatos.
