import { signOut } from "@/auth";
import { BookOpenText, Clapperboard, LogOut, Trash2 } from "lucide-react";
import { GuardedLink } from "@/components/navigation-guard";
import { Button, buttonVariants } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

export function Navbar() {
  return (
    <nav className="sticky top-0 z-30 flex flex-col w-full items-center self-center px-2 py-1 text-foreground shadow-lg backdrop-blur gap-1 bg-background/70 overflow-scroll lg:overflow-hidden transition-[padding] duration-200">
      <div className="mx-auto flex h-10 w-[95%] md:w-11/12 max-w-6xl items-center justify-between">
        <GuardedLink
          href="/"
          className="flex items-center gap-2 text-lg font-bold"
          aria-label="Go to homepage"
          title="Go to homepage"
        >
          <BookOpenText className="size-8" />
          Lorebook
        </GuardedLink>
        <div className="flex items-center gap-1">
          <GuardedLink
            href="/scenes"
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              "text-base",
            )}
          >
            <Clapperboard className="size-4" />
            Scenes
          </GuardedLink>
          <GuardedLink
            href="/trash"
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              "text-base",
            )}
          >
            <Trash2 className="size-4" />
            Trash
          </GuardedLink>
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/signin" });
            }}
          >
            <Button
              type="submit"
              variant="ghost"
              size="sm"
              className="text-base"
            >
              <LogOut className="size-4" />
              Sign out
            </Button>
          </form>
          <ThemeToggle />
        </div>
      </div>
    </nav>
  );
}
