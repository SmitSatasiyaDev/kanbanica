import { headers } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { AgentError, getAgentImage, setAgentImage } from "@/lib/agents";
import { auth } from "@/lib/auth";
import { isMcpEnabled } from "@/lib/integration-settings";
import { getWorkspaceMembership } from "@/lib/permissions";
import { rateLimit } from "@/lib/rate-limit";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import { storage } from "@/lib/storage";

// Agent avatar upload/removal. Same pipeline as the user avatar route
// (app/api/user/avatar/route.ts): Sharp resizes to 256x256 WebP before storing.
// Only workspace Owners and Admins may change an agent's avatar.

const MAX_AVATAR_SIZE = 2 * 1024 * 1024; // 2 MB raw upload limit
const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const AVATAR_DIMENSION = 256;

type RouteContext = {
  params: Promise<{ workspaceId: string; agentId: string }>;
};

type Allowed = { userId: string; workspaceId: string; agentId: string };

// Session, MCP switch, Owner/Admin role, then the agent's current image key.
// A response is returned when any of them refuses.
async function authorize(
  ctx: RouteContext
): Promise<
  { response: NextResponse } | { allowed: Allowed; image: string | null }
> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return {
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (!(await isMcpEnabled())) {
    return {
      response: NextResponse.json({ error: "Not found" }, { status: 404 }),
    };
  }
  const { workspaceId, agentId } = await ctx.params;
  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (membership?.role !== "OWNER" && membership?.role !== "ADMIN") {
    return {
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }
  try {
    const image = await getAgentImage(workspaceId, agentId);
    return {
      allowed: { userId: session.user.id, workspaceId, agentId },
      image,
    };
  } catch (error) {
    if (error instanceof AgentError && error.code === "NOT_FOUND") {
      return {
        response: NextResponse.json({ error: "Not found" }, { status: 404 }),
      };
    }
    throw error;
  }
}

async function removeStoredFile(key: string | null) {
  if (!key) {
    return;
  }
  try {
    await storage.delete(key);
  } catch {}
}

export async function POST(request: NextRequest, ctx: RouteContext) {
  const result = await authorize(ctx);
  if ("response" in result) {
    return result.response;
  }
  const { allowed, image: oldKey } = result;

  // Rate limit: 20 avatar uploads per user per minute.
  const limit = rateLimit(`agent-avatar:${allowed.userId}`, 20, 60_000);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Too many uploads. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }

  const file = formData.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No image provided" }, { status: 400 });
  }
  if (!ALLOWED_TYPES.has(file.type)) {
    return NextResponse.json(
      { error: "Only JPEG, PNG, WebP, or GIF images are allowed" },
      { status: 400 }
    );
  }
  if (file.size > MAX_AVATAR_SIZE) {
    return NextResponse.json(
      { error: "Image must be under 2 MB" },
      { status: 400 }
    );
  }

  // Process and store the new file, point the database at it, and only then
  // delete the old one, so a bad image or a failed upload leaves the current
  // avatar working.
  let processedBuffer: Buffer;
  try {
    processedBuffer = await sharp(Buffer.from(await file.arrayBuffer()))
      .resize(AVATAR_DIMENSION, AVATAR_DIMENSION, {
        fit: "cover",
        position: "centre",
      })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    return NextResponse.json(
      { error: "Could not read that image" },
      { status: 400 }
    );
  }

  const key = `avatars/agents/${allowed.agentId}/${crypto.randomUUID()}.webp`;
  await storage.upload(key, processedBuffer, { contentType: "image/webp" });
  await setAgentImage(allowed.workspaceId, allowed.agentId, key);
  await removeStoredFile(oldKey);
  await refreshWorkspace(allowed.workspaceId);

  return NextResponse.json({ image: key });
}

export async function DELETE(_request: NextRequest, ctx: RouteContext) {
  const result = await authorize(ctx);
  if ("response" in result) {
    return result.response;
  }
  const { allowed, image } = result;

  await setAgentImage(allowed.workspaceId, allowed.agentId, null);
  await removeStoredFile(image);
  await refreshWorkspace(allowed.workspaceId);

  return NextResponse.json({ image: null });
}
