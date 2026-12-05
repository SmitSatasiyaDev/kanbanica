import { createHash } from "node:crypto";
import { clientIpHeaderName } from "@/lib/client-ip/header";
import { parseGithubEvent, payloadRepo } from "@/lib/git/github-events";
import { verifyGithubSignature } from "@/lib/git/github-signature";
import { isGithubWebhooksEnabled } from "@/lib/integration-settings";
import { consumeRateLimits, peekRateLimit } from "@/lib/rate-limit-db";
import {
  claimDelivery,
  loadBindingForWebhook,
  releaseDelivery,
  touchBindingDelivery,
} from "@/lib/services/git-binding-service";
import { applyGithubEvent } from "@/lib/services/git-effects-service";

// The GitHub webhook receiver. It is a public endpoint: no session, so the
// request proves itself with an HMAC of its raw body under the binding's own
// secret. The order of the checks is the Ruling 9 table, with three changes the
// preflight made binding:
//  - PF-23: the binding is loaded before the body is read, so a flood of ids
//    that do not exist never makes the server buffer 2 MiB each.
//  - PF-07: the per-IP bucket counts only FAILED requests. It is read at the
//    top and charged in the failure branches, so a flood cannot lock GitHub's own
//    deliveries out, and a delivery that verifies never spends it. The read
//    comes before the binding-id shape check, so a spent bucket costs a bad id
//    no limiter write either.
//  - PF-42: the log line carries `-` for any value that was not validated, and
//    an error is logged by its name only.
//
// Nothing in the answer reveals task data or counts: a repository admin who
// holds the secret is not necessarily a member of the workspace.

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const IP_FAILURE_LIMIT = 1200;
const BINDING_LIMIT = 600;
const WINDOW_MS = 60_000;

const ID_PATTERN = /^[0-9a-f-]{36}$/u;
const EVENT_PATTERN = /^[a-z_]{1,50}$/u;
const DELIVERY_PATTERN = /^[0-9A-Za-z-]{1,100}$/u;

type Json = Record<string, unknown>;

// Reads the body as raw bytes, counting as it goes. Null when it passes the cap.
async function readBody(request: Request): Promise<Uint8Array | null> {
  if (!request.body) {
    return new Uint8Array(0);
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function handleGithubWebhook(
  request: Request,
  repoLinkId: string
): Promise<Response> {
  const started = Date.now();
  // Values for the log line. Each stays "-" until it has passed its check.
  const seen = { binding: "-", delivery: "-", event: "-" };

  const respond = (status: number, body: Json, headers?: HeadersInit) => {
    console.log(
      `[github] binding=${seen.binding} delivery=${seen.delivery} event=${seen.event} result=${status} ms=${Date.now() - started}`
    );
    return Response.json(body, { status, headers });
  };

  // One failed request, charged to the sender's IP. Absent IP header (next dev,
  // tests, no server.mjs): nothing to charge. A limiter that is down never blocks.
  const ip = request.headers.get(clientIpHeaderName());
  const ipKey = ip ? `github-webhook:ip:${ip.slice(0, 100)}` : null;
  const fail = async (status: number, body: Json) => {
    if (ipKey) {
      try {
        await consumeRateLimits([
          { key: ipKey, limit: IP_FAILURE_LIMIT, windowMs: WINDOW_MS },
        ]);
      } catch {
        // Fails open.
      }
    }
    return respond(status, body);
  };

  try {
    // 1. Platform switch.
    if (!(await isGithubWebhooksEnabled())) {
      return respond(404, { error: "Not found" });
    }

    // 2. The IP's failure bucket, read and not charged. Fails open. It runs
    // before the id check, so an IP whose bucket is spent costs the limiter no
    // further write for a bad id.
    if (ipKey) {
      try {
        const bucket = await peekRateLimit(ipKey, IP_FAILURE_LIMIT, WINDOW_MS);
        if (!bucket.ok) {
          return respond(
            429,
            { error: "Too many requests" },
            {
              "Retry-After": String(bucket.retryAfter),
            }
          );
        }
      } catch {
        // Fails open.
      }
    }

    // 3. A binding id has one shape.
    if (!ID_PATTERN.test(repoLinkId)) {
      return fail(404, { error: "Not found" });
    }
    seen.binding = repoLinkId;

    // 4. A declared length over the cap is refused before anything is read. The
    // body itself is counted while it is read, below.
    const declared = Number(request.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return fail(413, { error: "Request too large" });
    }

    // 5. Content type.
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("application/json")) {
      return fail(415, { error: "Use content type application/json" });
    }

    // 6 and 7. The binding, before the body (PF-23).
    const binding = await loadBindingForWebhook(repoLinkId);
    if (binding === null) {
      return fail(404, { error: "Not found" });
    }
    if (binding === "unreadable") {
      console.error(`[github] secret unreadable binding=${repoLinkId}`);
      return respond(503, { error: "Service unavailable" });
    }

    // 4 (continued). The raw bytes, counted.
    let raw: Uint8Array | null;
    try {
      raw = await readBody(request);
    } catch {
      return fail(400, { error: "Invalid delivery" });
    }
    if (raw === null) {
      return fail(413, { error: "Request too large" });
    }

    // 8. The signature, over the raw bytes as received.
    if (
      !verifyGithubSignature(
        raw,
        request.headers.get("x-hub-signature-256"),
        binding.secrets
      )
    ) {
      return fail(401, { error: "Invalid signature" });
    }

    // 9. The binding's own budget. Only requests that verified count, so a
    // forger cannot spend a real binding's budget. Fails closed.
    try {
      const [decision] = await consumeRateLimits([
        {
          key: `github-webhook:binding:${binding.id}`,
          limit: BINDING_LIMIT,
          windowMs: WINDOW_MS,
        },
      ]);
      if (!decision.ok) {
        return respond(
          429,
          { error: "Too many requests" },
          {
            "Retry-After": String(decision.retryAfter),
          }
        );
      }
    } catch {
      return respond(503, { error: "Service unavailable" });
    }

    // 10. The two headers are not signed, so they are checked here and logged
    // only once they pass.
    const eventName = request.headers.get("x-github-event") ?? "";
    const deliveryId = request.headers.get("x-github-delivery") ?? "";
    if (!(EVENT_PATTERN.test(eventName) && DELIVERY_PATTERN.test(deliveryId))) {
      return respond(400, { error: "Invalid delivery" });
    }
    seen.event = eventName;
    seen.delivery = deliveryId;

    // 11. JSON.
    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return respond(400, { error: "Invalid JSON" });
    }

    // 12. The payload must be for this binding's repository.
    if (payloadRepo(payload) !== binding.repoFullName) {
      return respond(422, { error: "Repository does not match this webhook" });
    }

    // 13. What the event is.
    const event = parseGithubEvent(eventName, payload, new Date());
    if (event.kind === "ping") {
      await touchBindingDelivery(binding.id, new Date());
      return respond(200, { ok: true });
    }
    if (event.kind === "ignored") {
      return respond(202, { ok: true, ignored: event.reason });
    }

    // 14. The delivery claim: the delivery id, or the same body under any id.
    // `claimedAt` is the lease; the release below must present the same value.
    const claimedAt = new Date();
    const bodySha256 = createHash("sha256").update(raw).digest("hex");
    if (!(await claimDelivery(binding.id, deliveryId, bodySha256, claimedAt))) {
      return respond(200, { ok: true, duplicate: true });
    }

    // 15. Apply, then finish the claim. A failure gives the claim back so a
    // redelivery runs; every effect is idempotent.
    try {
      await applyGithubEvent(binding, event, deliveryId);
      await touchBindingDelivery(binding.id, new Date(), deliveryId);
    } catch (error) {
      console.error(
        `[github] apply failed binding=${binding.id} error=${error instanceof Error ? error.name : "unknown"}`
      );
      try {
        await releaseDelivery(binding.id, deliveryId, claimedAt);
      } catch {
        // The lease expires on its own and the next delivery takes it over.
      }
      return respond(500, { error: "Internal error" });
    }

    // 16.
    return respond(200, { ok: true });
  } catch (error) {
    console.error(
      `[github] failed binding=${seen.binding} error=${error instanceof Error ? error.name : "unknown"}`
    );
    return respond(500, { error: "Internal error" });
  }
}
