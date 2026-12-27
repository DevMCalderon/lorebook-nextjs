"use client";

import dynamic from "next/dynamic";
import type { SceneEditorProps } from "./scene-editor-inner";

// BlockNote usa `window`, así que el editor solo puede renderizarse en el
// cliente. Mismo patrón que EntryEditor.
const SceneEditorInner = dynamic(
  () =>
    import("./scene-editor-inner").then((mod) => mod.SceneEditorInner),
  { ssr: false },
);

export function SceneEditor(props: SceneEditorProps) {
  return <SceneEditorInner key={props.sceneId} {...props} />;
}
