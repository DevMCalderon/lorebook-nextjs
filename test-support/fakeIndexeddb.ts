// IndexedDB en memoria suficiente para probar los accesos usados por la app.
type StoreDefinition = {
  keyPath: string | string[];
  records: Map<unknown, unknown>;
};

type DatabaseDefinition = {
  stores: Map<string, StoreDefinition>;
};

type RequestHandler = ((event: { target: FakeRequest }) => void) | null;

class FakeRequest {
  result: unknown = undefined;
  error: Error | null = null;
  onsuccess: RequestHandler = null;
  onerror: RequestHandler = null;
  onupgradeneeded: RequestHandler = null;
  onblocked: RequestHandler = null;
}

function toKey(record: unknown, keyPath: string | string[]): unknown {
  if (Array.isArray(keyPath)) {
    return JSON.stringify(keyPath.map((part) => (record as Record<string, unknown>)[part]));
  }
  return (record as Record<string, unknown>)[keyPath];
}

function createTransaction(definition: DatabaseDefinition, storeName: string) {
  const store = definition.stores.get(storeName);
  if (!store) throw new Error("Object store not found");

  let pending = 0;
  let version = 0;
  let completionQueued = false;
  const tx = {
    oncomplete: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onabort: null as (() => void) | null,
    error: null as Error | null,
    objectStore(name: string) {
      if (name !== storeName) throw new Error("Object store not found");
      return {
        get(key: unknown) {
          return enqueue(() => store.records.get(key));
        },
        getAll() {
          return enqueue(() => Array.from(store.records.values()));
        },
        put(record: unknown) {
          return enqueue(() => {
            const key = toKey(record, store.keyPath);
            store.records.set(key, record);
            return key;
          });
        },
        add(record: unknown) {
          return enqueue(() => {
            const key = toKey(record, store.keyPath);
            if (store.records.has(key)) throw new Error("Constraint error");
            store.records.set(key, record);
            return key;
          });
        },
        delete(key: unknown) {
          return enqueue(() => {
            store.records.delete(key);
            return undefined;
          });
        },
      };
    },
  };

  function enqueue(operation: () => unknown) {
    const request = new FakeRequest();
    pending += 1;
    version += 1;
    queueMicrotask(() => {
      try {
        request.result = operation();
        request.onsuccess?.({ target: request });
      } catch (error) {
        request.error = error instanceof Error ? error : new Error("Request failed");
        request.onerror?.({ target: request });
        tx.error = request.error;
        tx.onerror?.();
      } finally {
        pending -= 1;
        scheduleCompletion();
      }
    });
    return request;
  }

  function scheduleCompletion() {
    if (pending !== 0 || completionQueued) return;
    completionQueued = true;
    const queuedVersion = version;
    queueMicrotask(() => {
      if (pending !== 0 || version !== queuedVersion) {
        completionQueued = false;
        return;
      }
      tx.oncomplete?.();
    });
  }

  return tx;
}

export function createFakeIndexedDb() {
  const databases = new Map<string, DatabaseDefinition>();

  function open(name: string): FakeRequest {
    const request = new FakeRequest();
    queueMicrotask(() => {
      let definition = databases.get(name);
      const isNew = !definition;
      if (!definition) {
        definition = { stores: new Map() };
        databases.set(name, definition);
      }
      const current = definition;
      const db = {
        name,
        onversionchange: null as (() => void) | null,
        objectStoreNames: {
          contains(storeName: string) {
            return current.stores.has(storeName);
          },
        },
        createObjectStore(
          storeName: string,
          options: { keyPath: string | string[] },
        ) {
          if (current.stores.has(storeName)) {
            throw new Error("Object store already exists");
          }
          const store: StoreDefinition = {
            keyPath: options.keyPath,
            records: new Map(),
          };
          current.stores.set(storeName, store);
          return store;
        },
        transaction(storeName: string) {
          return createTransaction(current, storeName);
        },
        close() {},
      };
      request.result = db;
      if (isNew) request.onupgradeneeded?.({ target: request });
      request.onsuccess?.({ target: request });
    });
    return request;
  }

  function deleteDatabase(name: string): FakeRequest {
    const request = new FakeRequest();
    queueMicrotask(() => {
      databases.delete(name);
      request.onsuccess?.({ target: request });
    });
    return request;
  }

  function databases_() {
    return Array.from(databases.keys()).map((name) => ({ name }));
  }

  return {
    indexedDB: {
      open,
      deleteDatabase,
      databases: databases_,
    },
    hasDatabase(name: string) {
      return databases.has(name);
    },
  };
}
