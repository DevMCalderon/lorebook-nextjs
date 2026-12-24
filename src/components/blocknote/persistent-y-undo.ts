// Sustituye la extensión yUndo de BlockNote por una variante que conserva el
// UndoManager de Yjs cuando React desmonta y vuelve a montar el editor
// (Strict Mode y cambios de `editable`). Sin esto, el undo colaborativo deja
// de registrar cambios tras el primer remontaje.
import { createExtension } from "@blocknote/core";
import { redoCommand, undoCommand, yUndoPlugin } from "y-prosemirror";

type PluginViewSpec = {
  destroy?: () => void;
};

type UndoPluginSpec = {
  view?: (view: unknown) => PluginViewSpec | undefined;
};

function createPersistentYUndoPlugin() {
  const plugin = yUndoPlugin();
  const spec = plugin.spec as unknown as UndoPluginSpec;
  const originalView = spec.view;

  if (!originalView) return plugin;

  let destroyTimer: ReturnType<typeof setTimeout> | null = null;

  spec.view = (view) => {
    if (destroyTimer !== null) {
      clearTimeout(destroyTimer);
      destroyTimer = null;
    }

    const pluginView = originalView(view) ?? {};

    return {
      ...pluginView,
      destroy: () => {
        if (destroyTimer !== null) clearTimeout(destroyTimer);
        // Strict Mode desmonta y remonta en el mismo tick. Retrasamos la
        // destrucción para que el remontaje pueda reutilizar el UndoManager.
        destroyTimer = setTimeout(() => {
          destroyTimer = null;
          pluginView.destroy?.();
        }, 0);
      },
    };
  };

  return plugin;
}

export const PersistentYUndoExtension = createExtension(() => ({
  key: "yUndo",
  prosemirrorPlugins: [createPersistentYUndoPlugin()],
  dependsOn: ["yCursor", "ySync"],
  undoCommand,
  redoCommand,
}));
