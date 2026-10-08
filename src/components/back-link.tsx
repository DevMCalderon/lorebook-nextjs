import Link from "next/link";
import { ArrowLeft } from "lucide-react";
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
      title="Go back"
      aria-label="go back"
      nativeButton={false}
      className="text-sm md:text-base"
      render={
        <Link href={href}>
          <ArrowLeft className="size-4" />
          {label}
        </Link>
      }
    ></Button>
  );
}
