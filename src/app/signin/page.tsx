import type { Metadata } from "next";
import { BookOpenText } from "lucide-react";
import { signInWithGoogle } from "@/app/signin/actions";
import Container from "@/components/container";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Sign in",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  const { callbackUrl } = await searchParams;

  return (
    <Container className="max-w-md!">
      <div className="mt-20 flex flex-col items-center gap-6 text-center">
        <BookOpenText className="size-12" />
        <div className="space-y-2">
          <h1 className="text-2xl font-bold">Sign in to Lorebook</h1>
          <p className="text-muted-foreground">
            Your entries and scenes are private to your account.
          </p>
        </div>

        <form action={signInWithGoogle}>
          <input
            type="hidden"
            name="callbackUrl"
            value={callbackUrl ?? "/"}
          />
          <Button type="submit">Continue with Google</Button>
        </form>
      </div>
    </Container>
  );
}
