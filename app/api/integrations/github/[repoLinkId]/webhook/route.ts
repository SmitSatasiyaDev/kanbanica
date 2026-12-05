import { handleGithubWebhook } from "@/lib/git/webhook-handler";

// Public: GitHub calls this with no session. The request proves itself with an
// HMAC of its body under the binding's secret, checked in handleGithubWebhook.
// This route is the one named exception to "API routes check session first".
export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ repoLinkId: string }> }
) {
  return handleGithubWebhook(request, (await params).repoLinkId);
}

export function GET() {
  return Response.json(
    { error: "Method not allowed" },
    { status: 405, headers: { Allow: "POST" } }
  );
}
