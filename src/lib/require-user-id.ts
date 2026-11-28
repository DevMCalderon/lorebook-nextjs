import { auth } from "@/auth";
import { redirect } from "next/navigation";

// La autorización real vive aquí, no en el proxy: cada Server Action y cada
// consulta debe conocer al usuario antes de tocar la base de datos.
export async function requireUserId(): Promise<string> {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    redirect("/signin");
  }

  return userId;
}
