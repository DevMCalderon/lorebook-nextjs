import { purgeExpiredTrash } from "@/app/trash/actions/trash-actions";
import { revalidatePath } from "next/cache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;

  // En local no hay secreto; en Vercel se configura CRON_SECRET y el cron
  // envía el header automáticamente.
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json(
      { ok: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  const purgedEntries = await purgeExpiredTrash();

  if (purgedEntries > 0) {
    revalidatePath("/trash");
  }

  return Response.json({ ok: true, purgedEntries });
}
