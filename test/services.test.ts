// The Telegram and Gemini calls, with fake answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPhotoWithGemini } from "../agent/gemini.ts";
import { splitText, telegram, UnreachableError } from "../agent/telegram.ts";

const TOKEN = "123:SECRET";
const noPause = async () => {};
type Reply = { status?: number; body: unknown } | Error;
function fake(replies: Reply[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const request = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const reply = replies.shift()!;
    if (reply instanceof Error) throw reply;
    return new Response(reply.body instanceof Uint8Array ? (reply.body as BodyInit) : JSON.stringify(reply.body), { status: reply.status ?? 200 });
  }) as unknown as typeof fetch;
  return { calls, request };
}

test("Telegram errors never contain the bot token", async () => {
  const failure = new Error(`bad address https://api.telegram.org/bot${TOKEN}/getFile`);
  const { request } = fake([failure, failure, failure]);
  await assert.rejects(telegram(TOKEN, request, noPause).openFile("x"), (e: Error) => !`${e.message}${e.stack}${e.cause}`.includes("SECRET"));
});

test("Telegram: busy is retried, a wrong request is not", async () => {
  const busy = fake([{ status: 429, body: { ok: false, parameters: { retry_after: 1 } } }, { body: { ok: true, result: {} } }]);
  await telegram(TOKEN, busy.request, noPause).send("1", "hi");
  assert.equal(busy.calls.length, 2);
  const wrong = fake([{ status: 400, body: { ok: false, description: "chat not found" } }]);
  await assert.rejects(telegram(TOKEN, wrong.request, noPause).send("1", "hi"), /chat not found/);
  assert.equal(wrong.calls.length, 1);
});

test("Telegram: a person who blocked the bot is a case of its own, and is not tried again", async () => {
  const { calls, request } = fake([{ status: 403, body: { ok: false, description: "Forbidden: bot was blocked by the user" } }]);
  await assert.rejects(telegram(TOKEN, request, noPause).send("1", "hi"), UnreachableError);
  assert.equal(calls.length, 1);
});

test("Telegram: links have no preview, and a message can come without sound", async () => {
  const { calls, request } = fake([1, 2].map(() => ({ body: { ok: true, result: {} } })));
  const bot = telegram(TOKEN, request, noPause);
  await bot.send("7", "hi");
  await bot.send("7", "hi", { silent: true });
  const bodies = calls.map(({ init }) => JSON.parse(init.body as string));
  assert.deepEqual(bodies.map((b) => [b.disable_notification, b.link_preview_options.is_disabled]), [[false, true], [true, true]]);
});

test("Telegram: deliveries fail if they go elsewhere, or if messages are waiting after a recent error", async () => {
  const url = "https://here.example/telegram";
  const now = Date.now() / 1000;
  const check = (hook: object) => telegram(TOKEN, fake([{ body: { ok: true, result: hook } }]).request, noPause).checkDelivery(url);
  await check({ url, pending_update_count: 0 });
  await check({ url, pending_update_count: 0, last_error_date: now - 60, last_error_message: "500" }); // delivered since
  await check({ url, pending_update_count: 3, last_error_date: now - 86_400, last_error_message: "500" }); // these have just come in
  await assert.rejects(check({ url: "", pending_update_count: 0 }), /somewhere else/);
  await assert.rejects(check({ url: "https://there.example/telegram" }), /somewhere else/);
  await assert.rejects(check({ url, pending_update_count: 1, last_error_date: now - 60, last_error_message: "500 Error" }), /cannot deliver messages: 500 Error/);
});

test("Telegram: a menu is for one person, for a language, or for everybody else", async () => {
  const { calls, request } = fake([1, 2, 3].map(() => ({ body: { ok: true, result: true } })));
  const bot = telegram(TOKEN, request, noPause);
  const menu = [{ command: "help", description: "Help" }];
  await bot.setMenu(menu, { chat: "7" });
  await bot.setMenu(menu, { appLanguage: "vi" });
  await bot.setMenu(menu, { appLanguage: "" });
  assert.ok(calls.every(({ url }) => url.endsWith("/setMyCommands")));
  assert.deepEqual(calls.map(({ init }) => JSON.parse(init.body as string)), [
    { commands: menu, scope: { type: "chat", chat_id: "7" } }, { commands: menu, language_code: "vi" }, { commands: menu, language_code: "" },
  ]);
});

test("Telegram: a photo is opened with its type", async () => {
  const { request } = fake([{ body: { ok: true, result: { file_path: "documents/a.PNG" } } }, { body: new Uint8Array([1, 2]) }]);
  const photo = await telegram(TOKEN, request, noPause).openFile("x");
  assert.equal(photo.type, "image/png");
  assert.equal(photo.data.length, 2);
});

test("Long messages are split at line breaks without losing a line", () => {
  const text = Array.from({ length: 300 }, (_, i) => `• ticket ${i} ${"x".repeat(30)}`).join("\n");
  const parts = splitText(text);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4000));
  assert.equal(parts.join("\n"), text);
});

const photo = { data: Buffer.from("img"), type: "image/jpeg" };
const answer = (text: string, status = "completed") => ({
  body: { status, steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text }] }] },
});
const read = (replies: Reply[]) => {
  const f = fake(replies);
  return { ...f, result: readPhotoWithGemini(photo, { apiKey: "KEY", model: "m", request: f.request, pause: noPause }) };
};

test("Gemini: tickets are read, the key is not in the address, the photo is not stored", async () => {
  const { calls, result } = read([{ status: 503, body: {} }, answer('{"tickets":[{"game":"north"}]}')]);
  assert.deepEqual(await result, [{ game: "north" }]);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[0].url, /KEY/);
  assert.equal(JSON.parse(calls[0].init.body as string).store, false);
});

test("Gemini: a cut-off, broken or refused answer is an error, never 'no tickets'", async () => {
  await assert.rejects(read([answer('{"tickets":[]}', "incomplete")]).result, /incomplete/);
  await assert.rejects(read([answer('{"tickets":[')]).result);
  await assert.rejects(read([answer("{}")]).result, /no ticket list/);
  await assert.rejects(read([{ status: 400, body: { error: "bad key" } }]).result, /400/);
});
