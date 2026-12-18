import { cache } from "react";
import { auth } from "@/auth";
import { redirect } from "next/navigation";

// auth() vuelve a resolver la sesión en cada llamada; cache() la comparte
// entre todo lo que se ejecuta dentro de una misma petición.
const getSession = cache(async () => auth());

// La autorización real vive aquí, no en el proxy: cada Server Action y cada
// consulta debe conocer al usuario antes de tocar la base de datos.
export async function requireUserId(): Promise<string> {
  const session = await getSession();
  const userId = session?.user?.id;

  if (!userId) {
    redirect("/signin");
  }

  return userId;
}
