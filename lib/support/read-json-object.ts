import { NextResponse } from "next/server";

type Read =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; response: NextResponse };

/**
 * Reads a request body that must be a JSON object. Malformed JSON and a JSON
 * value that is not an object (null, a string, a number, an array) both answer
 * 400 `{ error }` instead of throwing into a bare 500.
 */
export async function readJsonObject(req: Request): Promise<Read> {
  let parsed: unknown;
  try {
    parsed = await req.json();
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON" }, { status: 400 }),
    };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Body must be a JSON object" },
        { status: 400 }
      ),
    };
  }
  return { ok: true, value: parsed as Record<string, unknown> };
}
