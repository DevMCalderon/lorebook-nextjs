import { EntityEditor } from "@/components/entity-editor";
import type { Metadata } from "next";
import { ThemeToggle } from "@/components/theme-toggle";

export const metadata: Metadata = {
  title: "New entity",
};

export default function NewEntityPage() {
  return (
    <>
      <div className="flex justify-end p-4">
        <ThemeToggle />
      </div>
      <EntityEditor />
    </>
  );
}
