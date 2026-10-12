import Link from "next/link";
import { BookOpenText } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";

export function Navbar() {
  return (
    <nav className="w-full border-b border-border bg-background">
      <div className="mx-auto flex h-14 w-[95%] md:w-11/12 max-w-6xl items-center justify-between">
        <Link
          href="/"
          className="flex items-center gap-2 text-lg font-bold"
          aria-label="Go to home"
        >
          <BookOpenText className="size-6" />
          Lorebook
        </Link>
        <ThemeToggle />
      </div>
    </nav>
  );
}
