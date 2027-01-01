# CodeRabbit Learnings — Lorebook

Reglas de negocio y decisiones técnicas confirmadas durante revisiones de PR
en `DevMCalderon/lorebook-nextjs`. Este documento da contexto a CodeRabbit,
agentes y revisores para evitar falsos positivos.

## `src/components/`

### `create-entry-button.tsx` y `navigation-guard.tsx`

- **Creación pendiente frente a la navegación de `GuardedLink`** (PR #12):
  una creación pendiente puede coincidir con una navegación de `GuardedLink`
  que espera `flushGuard`. Invalidar la creación solo al desmontar el control
  o cambiar la ruta no basta: ambas operaciones pueden reanudarse antes de que
  cambie la ruta. La creación debe perder vigencia cuando comienza la navegación
  de `GuardedLink`, sin descartar la ficha ya creada.

## `src/lib/`

### `entry-title.ts`

- **Límite de títulos en puntos de código Unicode** (PR #10):
  el límite de los títulos de entrada cuenta puntos de código Unicode, no
  unidades UTF-16. El editor y el esquema del servidor deben usar la misma
  medida. No se debe imponer un `maxLength` HTML de 100 al campo, porque
  bloquearía títulos válidos con caracteres astrales.

## `src/lib/collaboration/`

### Borradores locales

- **Semilla inmutable y orden de materialización**: la semilla Yjs original se
  guarda aparte del documento editable y nunca se deriva del estado actual. Se
  crea la fila, se aplica el título y solo entonces se marca `created`; un
  reintento con la respuesta perdida recupera la fila idempotente. Una vez
  `created`, no se vuelve a llamar a `createDraftEntry` porque el documento del
  servidor pudo cambiar.
- **Intento de creación durable** (PR #23): un estado local no demuestra que
  no haya fila en el servidor si la respuesta pudo perderse. Se registra
  `creating` antes de la llamada y solo una confirmación explícita del servidor
  (`rowAbsent`) permite volver a descartar. Esa vuelta a `local` exige que no
  quede ningún intento abierto, comprobado y escrito en la misma transacción:
  otra pestaña pudo reclamar el borrador y crear la fila durante la espera, o
  el último intento pudo liberarse mientras un intento anterior seguía activo.
- **Comprobante de creación independiente del documento** (PR #23): comparar
  el `ydoc` actual para confirmar un reintento de creación falla en cuanto otra
  pestaña edita la entrada, porque el documento es mutable y el borrador queda
  en `creating` sin salida. El servidor debe guardar un comprobante inmutable
  de propietario, UUID, padre y semilla original, y usar ese comprobante para
  recuperar la fila sin reemplazar el documento ya editado.
- **Reserva exclusiva entre descarte y materialización** (PR #23):
  comprobar una condición antes de un await no impide que la otra operación
  empiece durante la espera (p. ej. la apertura de IndexedDB). Descarte y
  materialización deben registrar una reserva exclusiva por borrador de forma
  síncrona antes del primer await y mantenerla hasta terminar; repetir la
  comprobación antes de borrar deja otra ventana. La materialización que
  encuentra un descarte en curso espera su término y decide después con el
  almacenamiento fresco, nunca se solapa con él.
- **Exclusión entre pestañas de la materialización** (PR #23): un Map declarado
  en el módulo no coordina otras pestañas y comprobar el título después de
  escribirlo tampoco evita la sobrescritura. Otra pestaña puede confirmar
  `created` mientras la primera tiene su escritura de título en vuelo; al ser
  `updateEntryTitle` last-write-wins, la escritura vieja queda al final y el
  confirmador ya no la repara porque el estado `created` es definitivo. La
  exclusión debe vivir en un almacenamiento compartido del navegador —Web Locks
  por usuario y UUID— y cubrir lectura, creación, título y confirmación. Si el
  navegador no expone Web Locks no se debe seguir sin exclusión: la
  materialización se rechaza antes de tocar el borrador. El descarte no necesita
  esa exclusión: ya lo frena el estado `creating` durable.

### `client-session.ts`

- **Reset y restauración de versión** (PR #10):
  cuando un reset restaura una versión, no se debe copiar indiscriminadamente
  el estado del documento anterior al nuevo: eso puede reintroducir cambios que
  la restauración descartó deliberadamente. Las ediciones realizadas durante el
  reemplazo sí deben conservarse como pendientes.
- **`whenSynced` e IndexedDB** (PR #10):
  con `y-indexeddb` 9.0.12, `whenSynced` no rechaza cuando falla la apertura de
  IndexedDB. Esperar solo esa promesa puede bloquear la inicialización y la
  sincronización posterior; la espera debe gestionar también el fallo de
  apertura o tener un límite.
- **Rechazo no manejado en `_db`** (PR #10):
  incluso si se captura el rechazo de `_db` para activar el fallback en memoria,
  la cadena interna `_db.then(...)` de la biblioteca puede producir un rechazo
  no manejado.