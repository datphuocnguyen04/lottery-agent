// The queue: only Telegram can put something in, and everybody has their own line.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filePeople, fileStore } from "../agent/file-store.ts";
import type { World } from "../agent/people.ts";
import { handleQueued, queueEvening } from "../agent/queue.ts";

const SECRET = "s3cret";
const NOW = new Date("2026-12-24T14:30:00Z");
const update = (id: number, text = "Bến Tre 222222 29/12") => ({ update_id: 10, message: { text, chat: { id, type: "private" } } });

function setUp(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "lottery-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const sent: string[] = [];
  const queued: { line: string; body: string }[] = [];
  const world: World = {
    ownerChatId: "1",
    people: filePeople(join(folder, "people.json")),
    ticketsOf: (chat) => fileStore(join(folder, `${chat}.json`), () => NOW.getTime()),
    send: async (chat, text) => void sent.push(`${chat}: ${text}`),
    setMenu: async () => {},
    readPhoto: async () => { throw new Error("Gemini busy"); },
    download: async () => "",
    now: () => NOW,
    pauseForPhotos: async () => {},
  };
  const queue = { secret: SECRET, add: async (line: string, body: string) => queued.push({ line, body }) };
  const receive = (MessageGroupId: string, body: string, attempt = 1) =>
    handleQueued({ body, attributes: { MessageGroupId, ApproximateReceiveCount: String(attempt) } }, queue, world);
  return { world, queue, queued, sent, receive };
}

test("Telegram's message goes to its person's own line, is answered there, and is never queued again", async (t) => {
  const { world, queued, sent, receive } = setUp(t);
  const fromTelegram = JSON.stringify(update(1));
  await receive(SECRET, fromTelegram);
  assert.deepEqual([queued.map((q) => q.line), sent], [[`${SECRET}.1`], []]);
  // The queue drops a second message with the same body for five minutes, even in another line.
  assert.notEqual(queued[0].body, fromTelegram);
  await receive(queued[0].line, queued[0].body);
  assert.deepEqual([queued.length, sent.length, (await world.ticketsOf("1").open()).length], [1, 1, 1]);
});

test("Nobody without the secret gets anything into a line or out of the bot", async (t) => {
  const { world, queued, sent, receive } = setUp(t);
  const task = JSON.stringify({ chat: "1", update: update(1) });
  for (const line of ["", "1", ".1", "wrong", "wrong.1", `${SECRET}x.1`, `x.${SECRET}`, SECRET.toUpperCase()]) await receive(line, task);
  assert.deepEqual([queued, sent, await world.ticketsOf("1").open()], [[], [], []]);
});

test("Evening: everybody who may use the bot gets a task of their own", async (t) => {
  const { world, queue, queued, sent, receive } = setUp(t);
  for (const [chat, access] of [["2", "allowed"], ["3", "waiting"], ["4", "blocked"]] as const) await world.people.add({ chat, name: "x", access });
  const yesterday = { game: "south", province: "bentre", numbers: "222222", code: "", drawDate: "2026-12-23" } as const;
  for (const chat of ["1", "2", "3", "4"]) await world.ticketsOf(chat).addTyped("a", [{ ticket: yesterday, quantity: 1, status: "waiting", result: "" }]);
  await queueEvening({ last: true }, queue, world);
  assert.deepEqual(queued.map((q) => q.line), [`${SECRET}.1`, `${SECRET}.2`]);
  assert.equal(new Set(queued.map((q) => q.body)).size, 2);
  await receive(queued[1].line, queued[1].body);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^2: [^]*No result yet/);
});

test("A message that fails is tried again, and its own sender is told, not the owner", async (t) => {
  const { world, sent, receive } = setUp(t);
  await world.people.add({ chat: "2", name: "x", access: "allowed" });
  const photo = JSON.stringify({ chat: "2", update: { update_id: 1, message: { photo: [{ file_id: "x" }], chat: { id: 2, type: "private" } } } });
  for (const attempt of [1, 2, 3]) await assert.rejects(receive(`${SECRET}.2`, photo, attempt), /Gemini busy/);
  assert.equal(sent.length, 2);
  assert.match(sent[0], /^2: ⏳/);
  assert.match(sent[1], /^2: ⚠️ I could not finish/);
});

test("Photos sent together are noted before they wait in line, and answered once", async (t) => {
  const { world, queued, sent, receive } = setUp(t);
  world.readPhoto = async () => [];
  for (const update_id of [1, 2, 3]) {
    await receive(SECRET, JSON.stringify({ update_id, message: { photo: [{ file_id: `f${update_id}` }], chat: { id: 1, type: "private" } } }));
  }
  for (const { line, body } of [...queued]) await receive(line, body);
  assert.deepEqual([queued.length, sent.length], [3, 1]);
  assert.match(sent[0], /Photo 3:/);
});
