// Running without AWS: the ticket file, the evening clock and the message loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Row, Services } from "../agent/bot.ts";
import { fileStore } from "../agent/file-store.ts";
import { checkFree, eveningDue, localBot } from "../agent/local.ts";

function place(t: { after(fn: () => void): void }): string {
  const folder = mkdtempSync(join(tmpdir(), "lottery-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return join(folder, "data", "tickets.json");
}
const row = (id: string, status: Row["status"] = "waiting"): Row => ({
  id, status, quantity: 1, result: "", ticket: { game: "south", province: "bentre", numbers: "776550", code: "", drawDate: "2026-12-29" },
});

test("File store: files from before quantities still work", async (t) => {
  const path = place(t);
  mkdirSync(dirname(path));
  const { quantity: _none, ...old } = row("5-0");
  writeFileSync(path, JSON.stringify({ rows: { "5-0": old }, photos: {} }));
  const store = fileStore(path);
  const [read] = await store.open();
  assert.equal(read.quantity, 1);
  await store.move([read], "won", "prize");
  assert.equal(await store.finished(read.ticket), 1);
});

test("File store: a damaged file is an error and is left alone", async (t) => {
  const path = place(t);
  await fileStore(path).hold([row("a")]);
  writeFileSync(path, '{"rows":');
  await assert.rejects(fileStore(path).open());
  await assert.rejects(fileStore(path).hold([row("b")]));
  assert.equal(readFileSync(path, "utf8"), '{"rows":');
});

test("Evening clock: each check once, and a missed one is made up for", () => {
  const due = (utc: string, done?: string) => eveningDue(new Date(utc), done);
  assert.deepEqual(due("2026-12-24T12:00:00Z", "2026-12-23 21:30"), { slot: "2026-12-24 19:00", last: false });
  assert.equal(due("2026-12-24T12:59:00Z", "2026-12-24 19:00"), null);
  assert.deepEqual(due("2026-12-24T14:30:00Z", "2026-12-24 20:00"), { slot: "2026-12-24 21:30", last: true });
  // The computer was off all evening and starts at 08:00 the next day.
  assert.deepEqual(due("2026-12-25T01:00:00Z", "2026-12-23 21:30"), { slot: "2026-12-24 21:30", last: false });
  assert.equal(due("2026-12-25T01:00:00Z", "2026-12-24 21:30"), null);
});

test("A bot that is connected elsewhere is never taken away", async () => {
  const bot = (url: string) => ({ call: async () => ({ url }) as never });
  await assert.rejects(checkFree(bot("https://live.example/telegram")), /already connected to live\.example/);
  await checkFree(bot(""));
});

function loop(t: Parameters<typeof place>[0], updates: object[], ownerChatId = "7") {
  const store = fileStore(place(t));
  const sent: string[] = [];
  const asked: { offset?: number }[] = [];
  const pauses: number[] = [];
  const services: Services = {
    store, readPhoto: async () => { throw new Error("Gemini busy"); }, download: async () => "",
    send: async (text) => void sent.push(text), now: () => new Date("2026-12-24T03:00:00Z"),
  };
  const bot = { call: async (_: string, body: object) => (asked.push(body), updates.splice(0) as never) };
  return { store, sent, asked, pauses, round: localBot({ bot, ownerChatId, store, services, pause: async (ms) => pauses.push(ms) }) };
}

test("Messages: the owner's ticket is saved, a stranger's is ignored, and Telegram is told they are done", async (t) => {
  const text = "Bến Tre 776550 29/12";
  const l = loop(t, [{ update_id: 4, message: { text, chat: { id: 8 } } }, { update_id: 5, message: { text, chat: { id: 7 } } }]);
  await l.round();
  await l.round();
  assert.deepEqual((await l.store.open()).map((r) => r.ticket.numbers), ["776550"]);
  assert.equal(l.sent.length, 1);
  assert.deepEqual(l.asked.map((a) => a.offset), [undefined, 6]);
});

test("Messages: a failure is tried three times, then the owner is told", async (t) => {
  const l = loop(t, [{ update_id: 1, message: { photo: [{ file_id: "x" }], chat: { id: 7 } } }]);
  await l.round();
  assert.deepEqual(l.pauses, [60_000, 60_000]);
  assert.match(l.sent.at(-1)!, /could not finish/);
});

test("Messages: without an owner nothing is answered or saved", async (t) => {
  const l = loop(t, [{ update_id: 1, message: { text: "Bến Tre 776550 29/12", chat: { id: 7 } } }], "");
  await l.round();
  assert.deepEqual([l.sent, await l.store.open()], [[], []]);
});
