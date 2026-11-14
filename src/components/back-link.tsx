import type { MouseEventHandler } from "react";
import { GuardedLink } from "@/components/navigation-guard";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { X } from "lucide-react";

type Props = {
  href?: string;
  label?: string;
  className?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
};

export function BackLink({
  href = "/",
  label = "",
  className,
  onClick,
}: Props) {
  return (
    <Button
      variant="ghost"
      size="icon"
      nativeButton={false}
      title="Back"
      aria-label="Back"
      className={cn("text-sm md:text-base", className)}
      render={
        <GuardedLink href={href} onClick={onClick}>
          <X className="size-6" />
          {label}
        </GuardedLink>
      }
    ></Button>
  );
}
