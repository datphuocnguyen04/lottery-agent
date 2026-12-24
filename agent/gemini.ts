// Reads ticket photos with Google's Gemini. Request format: https://ai.google.dev/api/interactions-api
import { PHOTO_INSTRUCTIONS, type PhotoItem } from "../lib/photos.ts";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";

const SCHEMA = {
  type: "object",
  properties: {
    tickets: {
      type: "array",
      items: {
        type: "object",
        properties: {
          game: { type: "string", enum: ["north", "province", "mega", "power", "other"] },
          province: { type: "string" },
          numbers: { type: "string" },
          code: { type: "string" },
          draw_date: { type: "string" },
        },
        required: ["game", "province", "numbers", "code", "draw_date"],
      },
    },
  },
  required: ["tickets"],
};

type Answer = { status?: string; steps?: { type?: string; content?: { type?: string; text?: string }[] }[] };

export async function readPhotoWithGemini(
  photo: { data: Buffer; type: string },
  { apiKey, model, request = fetch, pause = (ms: number) => new Promise((r) => setTimeout(r, ms)) }: {
    apiKey: string; model: string; request?: typeof fetch; pause?: (ms: number) => Promise<unknown>;
  },
): Promise<PhotoItem[]> {
  const body = JSON.stringify({
    model,
    store: false, // don't keep the photo for later retrieval
    input: [
      { type: "text", text: PHOTO_INSTRUCTIONS },
      { type: "image", data: photo.data.toString("base64"), mime_type: photo.type, resolution: "high" },
    ],
    response_format: { type: "text", mime_type: "application/json", schema: SCHEMA },
    generation_config: { thinking_level: "low", max_output_tokens: 16000 },
  });

  for (let attempt = 1; ; attempt++) {
    const response = await request(ENDPOINT, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(45_000),
    });
    if (response.ok) return ticketsIn((await response.json()) as Answer);
    const reason = (await response.text()).slice(0, 300);
    const busy = response.status === 429 || response.status >= 500;
    if (!busy || attempt === 2) throw new Error(`Gemini: ${response.status} ${reason}`);
    await pause(3000);
  }
}

/** A cut-off answer is an error: some tickets would be missing without anyone knowing. */
function ticketsIn(answer: Answer): PhotoItem[] {
  if (answer.status !== "completed") throw new Error(`Gemini: answer is ${answer.status ?? "missing"}`);
  const text = (answer.steps ?? [])
    .filter((s) => s.type === "model_output")
    .flatMap((s) => s.content ?? [])
    .map((c) => (c.type === "text" ? (c.text ?? "") : ""))
    .join("");
  const tickets = (JSON.parse(text) as { tickets?: unknown }).tickets;
  if (!Array.isArray(tickets)) throw new Error("Gemini: answer has no ticket list");
  return tickets as PhotoItem[];
}
