"use server";

import { signIn } from "@/auth";
import { getSafeRedirectPath } from "@/lib/safe-redirect";

export async function signInWithGoogle(formData: FormData) {
  const redirectTo = getSafeRedirectPath(formData.get("callbackUrl"));

  await signIn("google", { redirectTo });
}
