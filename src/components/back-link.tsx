import Link from "next/link";
import type { MouseEventHandler } from "react";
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
        <Link href={href} onClick={onClick}>
          <X className="size-6"/>
          {label}
        </Link>
      }
    ></Button>
  );
}
