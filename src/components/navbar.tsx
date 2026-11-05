import Link from "next/link";
import { BookOpenText } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";

export function Navbar() {
  return (
    <nav className="sticky top-0 z-30 flex flex-col w-full items-center self-center px-2 py-1 text-foreground shadow-lg backdrop-blur gap-1 bg-background/70 overflow-scroll lg:overflow-hidden transition-[padding] duration-200">
      <div className="mx-auto flex h-10 w-[95%] md:w-11/12 max-w-6xl items-center justify-between">
        <Link
          href="/"
          className="flex items-center gap-2 text-lg font-bold"
          aria-label="Go to homepage"
          title="Go to homepage"
        >
          <BookOpenText className="size-8" />
          Lorebook
        </Link>
        <ThemeToggle />
      </div>
    </nav>
  );
}
