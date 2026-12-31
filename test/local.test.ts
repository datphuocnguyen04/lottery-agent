// Running without AWS: the ticket file, the evening clock and the message loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Row } from "../agent/bot.ts";
import { filePeople, fileStore } from "../agent/file-store.ts";
import { checkFree, eveningDue, localBot } from "../agent/local.ts";
import { PHOTO_PAUSE_MS } from "../agent/photos.ts";

function place(t: { after(fn: () => void): void }): string {
  const folder = mkdtempSync(join(tmpdir(), "lottery-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return join(folder, "data", "tickets.json");
}
const NOW = new Date("2026-12-24T03:00:00Z");
const openStore = (path: string) => fileStore(path, () => NOW.getTime());
const row = (id: string, status: Row["status"] = "waiting"): Row => ({
  id, status, quantity: 1, result: "", ticket: { game: "south", province: "bentre", numbers: "776550", code: "", drawDate: "2026-12-29" },
});

test("File store: files from before quantities still work", async (t) => {
  const path = place(t);
  mkdirSync(dirname(path));
  const { quantity: _none, ...old } = row("5-0");
  writeFileSync(path, JSON.stringify({ rows: { "5-0": old }, photos: {} }));
  const store = openStore(path);
  const [read] = await store.open();
  assert.equal(read.quantity, 1);
  await store.move([read], "won", "prize");
  assert.equal(await store.finished(read.ticket), 1);
});

test("File store: a damaged file is an error and is left alone", async (t) => {
  const path = place(t);
  await openStore(path).hold([row("a")]);
  writeFileSync(path, '{"rows":');
  await assert.rejects(openStore(path).open());
  await assert.rejects(openStore(path).hold([row("b")]));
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

function loop(t: Parameters<typeof place>[0], updates: { update_id: number }[], ownerChatId = "7") {
  const path = place(t);
  const ticketsOf = (chat: string) => openStore(`${path}-${chat}`);
  const sent: string[] = [];
  const asked: { offset?: number }[] = [];
  const pauses: number[] = [];
  const world = {
    ownerChatId, ticketsOf, people: filePeople(path),
    readPhoto: async () => { throw new Error("Gemini busy"); }, download: async () => "",
    send: async (chat: string, text: string) => void sent.push(`${chat}: ${text}`), setMenu: async () => {}, now: () => NOW,
    pauseForPhotos: async () => {},
  };
  // Like Telegram, gives every message until the next offset says that it is done.
  const bot = {
    call: async (_: string, body: { offset?: number }) => (asked.push(body), updates.filter((u) => u.update_id >= (body.offset ?? 0)) as never),
  };
  return { world, store: ticketsOf(ownerChatId), sent, asked, pauses, round: localBot({ bot, world, pause: async (ms) => pauses.push(ms) }) };
}

const from = (id: number, content: object) => ({ update_id: id, message: { ...content, chat: { id, type: "private", first_name: "Lan" } } });

test("Messages: the owner's ticket is saved, a stranger has to wait, and Telegram is told they are done", async (t) => {
  const text = "Bến Tre 776550 29/12";
  const l = loop(t, [{ ...from(8, { text }), update_id: 4 }, { ...from(7, { text }), update_id: 5 }]);
  await l.round();
  await l.round();
  assert.deepEqual((await l.store.open()).map((r) => r.ticket.numbers), ["776550"]);
  assert.deepEqual(await l.world.ticketsOf("8").open(), []);
  assert.deepEqual(l.sent.map((s) => s.slice(0, 2)), ["7:", "8:", "7:"]); // the owner is asked, the stranger waits, the ticket is saved
  assert.deepEqual(l.asked.map((a) => a.offset), [undefined, 6]);
});

test("Messages: a failure is tried three times, then the owner is told", async (t) => {
  const l = loop(t, [from(7, { photo: [{ file_id: "x" }] })]);
  await l.round();
  assert.deepEqual(l.pauses, [PHOTO_PAUSE_MS, 60_000, 60_000]);
  assert.match(l.sent.at(-1)!, /could not finish/);
});

test("Messages: without an owner nothing is answered or saved", async (t) => {
  const l = loop(t, [from(7, { text: "Bến Tre 776550 29/12" })], "");
  await l.round();
  assert.deepEqual([l.sent, await l.store.open()], [[], []]);
});

test("Evening: trouble with one person's tickets is tried again without repeating the others'", async (t) => {
  const l = loop(t, []);
  await l.world.people.add({ chat: "8", name: "Lan", access: "allowed" });
  const old: Row = { ...row("a", "confirm"), ticket: { ...row("a").ticket, drawDate: "2026-12-23" } };
  await l.world.ticketsOf("7").hold([old]);
  await l.world.ticketsOf("8").hold([old]);
  // At 21:30 both have an unanswered photo ticket, and the first message to 8 fails.
  let clock = "2026-12-24T14:30:00Z";
  l.world.now = () => new Date(clock);
  const send = l.world.send;
  l.world.send = async () => { l.world.send = send; throw new Error("Telegram busy"); };
  l.world.ticketsOf("7").setEvening("2026-12-24 21:30");
  await l.round();
  assert.deepEqual(l.sent, []);
  clock = "2026-12-24T14:31:00Z";
  await l.round();
  await l.round();
  assert.equal(l.sent.length, 1);
  assert.match(l.sent[0], /^8: .*still waiting for your "yes" or "no"/);
});

test("Messages: several photos get one answer, even if Telegram gives the first one alone", async (t) => {
  const updates = [{ ...from(7, { photo: [{ file_id: "a" }] }), update_id: 1 }];
  const l = loop(t, updates);
  l.world.readPhoto = async () => [] as never;
  const push = l.pauses.push.bind(l.pauses);
  l.pauses.push = (ms) => {
    if (updates.length === 1) updates.push({ ...from(7, { photo: [{ file_id: "b" }] }), update_id: 2 });
    return push(ms);
  };
  await l.round();
  await l.round();
  assert.equal(l.sent.length, 1);
  assert.match(l.sent[0], /Photo 2:/);
});
