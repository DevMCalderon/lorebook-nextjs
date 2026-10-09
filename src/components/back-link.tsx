import Link from "next/link";
import { ArrowBigLeftDash } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  href?: string;
  label?: string;
};

export function BackLink({ href = "/", label = "" }: Props) {
  return (
    <Button
      variant="ghost"
      size="icon"
      nativeButton={false}
      title="Go back"
      aria-label="go back"
      className="text-sm md:text-base"
      render={
        <Link href={href}>
          <ArrowBigLeftDash className="size-6" />
          {label}
        </Link>
      }
    ></Button>
  );
}
