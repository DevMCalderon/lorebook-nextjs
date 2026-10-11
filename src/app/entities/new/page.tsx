import { EntityEditor } from "@/components/entity-editor";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "New entity",
};

export default function NewEntityPage() {
  return <EntityEditor />;
}
