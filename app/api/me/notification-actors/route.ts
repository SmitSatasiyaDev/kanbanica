import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { notification, user } from "@/db/schema";
import { auth } from "@/lib/auth";
import { SYSTEM_ACTORS } from "@/lib/author";
import { db } from "@/lib/db";

// Distinct actors (users) who triggered a notification the current user
// received — powers the Inbox "User" filter dropdown. Scoped to notifications
// the user received, so the dropdown only lists people who can actually
// appear in the Inbox. Notifications with no actor are excluded.
//
// System actors (GitHub) have no user row, so the join above never finds them.
// Each one the viewer has a notification from is added as a fixed entry; its id
// is the notification's actor id, which the inbox filters on as it does for a
// person.
export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const people = await db
    .selectDistinct({
      id: user.id,
      name: user.name,
      image: user.image,
    })
    .from(notification)
    .innerJoin(user, eq(user.id, notification.actorId))
    .where(
      and(
        eq(notification.recipientId, session.user.id),
        isNotNull(notification.actorId)
      )
    )
    .orderBy(asc(user.name));

  const systems = await db
    .selectDistinct({ id: notification.actorId })
    .from(notification)
    .where(
      and(
        eq(notification.recipientId, session.user.id),
        inArray(notification.actorId, Object.keys(SYSTEM_ACTORS))
      )
    );

  const actors: { id: string; name: string | null; image: string | null }[] = [
    ...people,
    ...systems.flatMap((s) =>
      s.id && SYSTEM_ACTORS[s.id]
        ? [{ id: s.id, name: SYSTEM_ACTORS[s.id].name, image: null }]
        : []
    ),
  ];
  actors.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));

  return NextResponse.json({ actors });
}
