import Link from "next/link";
import { ArrowBigLeftDash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = {
  href?: string;
  label?: string;
  className?: string;
};

export function BackLink({ href = "/", label = "", className }: Props) {
  return (
    <Button
      variant="ghost"
      size="icon"
      nativeButton={false}
      title="Back"
      aria-label="Back"
      className={cn("text-sm md:text-base", className)}
      render={
        <Link href={href}>
          <ArrowBigLeftDash className="size-6" />
          {label}
        </Link>
      }
    ></Button>
  );
}
