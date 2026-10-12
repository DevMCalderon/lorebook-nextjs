import { EntityEditor } from "@/components/entity-editor";
import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";

export const metadata: Metadata = {
  title: "New entity",
};

export default function NewEntityPage() {
  return (
    <>
      <Navbar />
      <EntityEditor />
    </>
  );
}
