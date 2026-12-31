// Whole conversations with fake services and the saved result pages. Run: node --test test/*.test.ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eveningCheck, handleMessage, type Row, type Services } from "../agent/bot.ts";
import { fileStore } from "../agent/file-store.ts";
import type { PhotoItem } from "../lib/photos.ts";
import { TEXTS } from "../lib/texts/index.ts";

const page = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const sites = async (url: string) =>
  url.includes("minhngoc") && url.includes("mien-nam/22-12-2026") ? page("minhngoc-mien-nam-22-12-2026.html")
  : url.endsWith("xsmn/ngay-22-12-2026") ? page("page-xsmn-22-12-2026.html")
  : url.includes("mien-nam-xsmn.rss") ? page("mien-nam-xsmn.rss")
  : "";

const item = (numbers: string, draw_date: string): PhotoItem => ({ game: "province", province: "Bến Tre", numbers, code: "", draw_date });
const WIN = item("776550", "22/12/2026");
const LOSS = item("111111", "22/12/2026");
const FUTURE = item("222222", "29/12/2026");

const folder = mkdtempSync(join(tmpdir(), "lottery-"));
after(() => rmSync(folder, { recursive: true, force: true }));
let worlds = 0;

function world(items: PhotoItem[] = [], nowUtc = "2026-12-23T03:00:00Z") {
  const path = join(folder, `${++worlds}.json`);
  const store = fileStore(path, () => Date.parse(w.now));
  const rows = () => (existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")).rows as Row[]) : []);
  const w = {
    sent: [] as string[], log: [] as string[], aiCalls: 0, now: nowUtc, sitesUp: true, failMoves: false, failSend: false, rows, store,
    statuses: () => rows().map((r) => `${r.ticket.numbers} ${r.status}${r.quantity > 1 ? ` ×${r.quantity}` : ""}`).sort(),
  };
  const services: Services = {
    store: {
      ...store,
      move: async (from, status, result) => {
        if (w.failMoves) throw new Error("database busy");
        w.log.push("move");
        await store.move(from, status, result);
      },
      remove: async (row) => (w.log.push("remove"), store.remove(row)),
    },
    texts: TEXTS.en,
    readPhoto: async () => (w.aiCalls++, items),
    send: async (text) => {
      if (w.failSend) throw new Error("Telegram down");
      w.log.push("send");
      w.sent.push(text);
    },
    download: async (url) => (w.sitesUp ? sites(url) : ""),
    now: () => new Date(w.now),
    pauseForPhotos: async () => {},
  };
  return { w, services };
}
const photo = { photo: [{ file_id: "small" }, { file_id: "large" }] };

test("Photo with several tickets, then yes: only the win and the open ticket are kept", async () => {
  const { w, services } = world([WIN, LOSS, FUTURE]);
  await handleMessage("1", photo, services);
  assert.deepEqual(w.statuses(), ["222222 confirm", "776550 confirm"]);
  assert.match(w.sent[0], /YOU WON/);
  assert.match(w.sent[0], /111111/); // the loss is shown but not saved
  assert.match(w.sent[0], /Reply "yes"/);
  await handleMessage("2", { text: "yes" }, services);
  assert.deepEqual(w.statuses(), ["222222 waiting-photo", "776550 won"]);
});

test("No: everything from the photo is dropped", async () => {
  const { w, services } = world([WIN, FUTURE]);
  await handleMessage("1", photo, services);
  await handleMessage("2", { text: "no" }, services);
  assert.deepEqual(w.statuses(), []);
  assert.match(w.sent[1], /Dropped/);
});

test("Only losing tickets: nothing saved, nothing asked", async () => {
  const { w, services } = world([LOSS]);
  await handleMessage("1", photo, services);
  assert.deepEqual(w.statuses(), []);
  assert.doesNotMatch(w.sent[0], /Reply "yes"/);
});

test("The same photo message delivered twice is read and saved once", async () => {
  const { w, services } = world([WIN]);
  w.failSend = true;
  await assert.rejects(handleMessage("1", photo, services));
  w.failSend = false;
  await handleMessage("1", photo, services);
  assert.equal(w.aiCalls, 1);
  assert.equal(w.rows().length, 1);
});

test("Result sites down: held as open, never called lost", async () => {
  const { w, services } = world([LOSS]);
  w.sitesUp = false;
  await handleMessage("1", photo, services);
  assert.deepEqual(w.statuses(), ["111111 confirm"]);
  assert.doesNotMatch(w.sent[0], /No prize/);
});

test("Yes with a database problem: says so and keeps the ticket for another yes", async () => {
  const { w, services } = world([WIN]);
  await handleMessage("1", photo, services);
  w.failMoves = true;
  await handleMessage("2", { text: "yes" }, services);
  assert.match(w.sent[1], /reply "yes" again/);
  assert.doesNotMatch(w.sent[1], /Win saved/);
  assert.deepEqual(w.statuses(), ["776550 confirm"]);
});

test("Pictures sent as a file work, other files are refused", async () => {
  const { w, services } = world([WIN]);
  await handleMessage("1", { document: { file_id: "f", mime_type: "image/png" } }, services);
  assert.equal(w.aiCalls, 1);
  await handleMessage("2", { document: { file_id: "f", mime_type: "application/pdf" } }, services);
  assert.equal(w.aiCalls, 1);
  assert.match(w.sent[1], /only read pictures/);
});

test("More than 50 tickets: the owner is told", async () => {
  const { w, services } = world(Array.from({ length: 52 }, (_, i) => item(String(200000 + i), "29/12/2026")));
  await handleMessage("1", photo, services);
  assert.equal(w.rows().length, 50);
  assert.match(w.sent[0], /only 50 of 52/);
});

test("Typed tickets are all kept with their result; unreadable text gets help", async () => {
  const { w, services } = world();
  await handleMessage("1", { text: "Bến Tre 776550 22/12\nBến Tre 111111 22/12\nBến Tre 222222 29/12\nhello" }, services);
  assert.deepEqual(w.statuses(), ["111111 lost", "222222 waiting", "776550 won"]);
  assert.match(w.sent[0], /Not saved:\n• hello/);
  await handleMessage("2", { text: "hello" }, services);
  assert.match(w.sent[1], /one ticket per line/);
});

test("Typed tickets with commas: each one counts by itself, also for the limit of 50", async () => {
  const { w, services } = world();
  await handleMessage("1", { text: "Bến Tre 776550, 111111, 22222, 111111 22/12" }, services);
  assert.deepEqual(w.statuses(), ["111111 lost ×2", "776550 won"]);
  assert.match(w.sent[0], /Not saved:\n• 22222: a Bến Tre ticket has 6 digits/);
  const numbers = Array.from({ length: 52 }, (_, i) => String(200000 + i));
  await handleMessage("2", { text: `Bến Tre ${numbers.join(", ")} 29/12` }, services);
  assert.equal(w.rows().filter((r) => r.status === "waiting").length, 50);
  assert.match(w.sent[1], /Only the first 50 tickets were read/);
});

test("Evening: reports before deleting, deletes photo losses, keeps typed losses", async () => {
  const { w, services } = world([WIN, LOSS], "2026-12-22T03:00:00Z");
  await handleMessage("1", photo, services);
  await handleMessage("2", { text: "yes" }, services);
  await handleMessage("3", { text: "Bến Tre 333333 22/12" }, services);
  w.now = "2026-12-22T12:00:00Z"; // 19:00 in Vietnam
  w.log.length = 0;
  await eveningCheck({ last: false }, services);
  assert.deepEqual(w.statuses(), ["333333 lost", "776550 won"]);
  assert.equal(w.log[0], "send");
  assert.equal(w.sent.length, 4);
  await eveningCheck({ last: true }, services);
  assert.equal(w.sent.length, 4); // nothing left to report
});

test("Evening with late results: quiet until the last run, ticket stays open", async () => {
  const { w, services } = world([FUTURE], "2026-12-22T03:00:00Z");
  await handleMessage("1", { text: "Bến Tre 333333 22/12" }, services);
  w.now = "2026-12-22T12:30:00Z";
  w.sitesUp = false;
  await eveningCheck({ last: false }, services);
  assert.equal(w.sent.length, 1);
  await eveningCheck({ last: true }, services);
  assert.match(w.sent[1], /No result yet/);
  assert.deepEqual(w.statuses(), ["333333 waiting"]);
});

test("Evening: unanswered photo tickets are mentioned on the last run", async () => {
  const { w, services } = world([LOSS], "2026-12-22T03:00:00Z");
  await handleMessage("1", photo, services);
  w.now = "2026-12-22T14:30:00Z";
  await eveningCheck({ last: true }, services);
  assert.match(w.sent[1], /still waiting for your "yes" or "no"/);
});

test("Identical tickets in one photo become one row, and a later photo adds to it", async () => {
  const { w, services } = world([FUTURE, FUTURE]);
  await handleMessage("1", photo, services);
  assert.deepEqual(w.statuses(), ["222222 confirm ×2"]);
  assert.match(w.sent[0], /222222, 29\/12\/2026 \(×2\)/);
  await handleMessage("2", { text: "yes" }, services);
  await handleMessage("3", photo, services);
  assert.match(w.sent[2], /×2 more, ×4 in total/);
  await handleMessage("4", { text: "yes" }, services);
  assert.deepEqual(w.statuses(), ["222222 waiting-photo ×4"]);
});

test("A second photo by mistake: no drops it and keeps the saved quantity", async () => {
  const { w, services } = world([FUTURE]);
  await handleMessage("1", photo, services);
  await handleMessage("2", { text: "yes" }, services);
  await handleMessage("3", photo, services);
  await handleMessage("4", { text: "no" }, services);
  assert.deepEqual(w.statuses(), ["222222 waiting-photo"]);
});

test("Two photos of one ticket before a single yes are added up", async () => {
  const { w, services } = world([FUTURE]);
  await handleMessage("1", photo, services);
  await handleMessage("2", photo, services);
  assert.match(w.sent[1], /\(×2\)/);
  await handleMessage("3", { text: "yes" }, services);
  assert.deepEqual(w.statuses(), ["222222 waiting-photo ×2"]);
});

test("Typed tickets are added up, but a message delivered twice counts once", async () => {
  const { w, services } = world();
  const message = { text: "Bến Tre 222222 29/12 x2\nBến Tre 222222 29/12" };
  w.failSend = true;
  await assert.rejects(handleMessage("1", message, services));
  w.failSend = false;
  await handleMessage("1", message, services);
  assert.deepEqual(w.statuses(), ["222222 waiting ×3"]);
  assert.doesNotMatch(w.sent[0], /had these before/);
  await handleMessage("2", { text: "Bến Tre 222222 29/12" }, services);
  assert.match(w.sent[1], /had these before[^\n]*\n• Bến Tre 222222, 29\/12\/2026 \(×4\)/);
});

test("Evening: the quantity stays with the win, and a ticket that was also typed is kept when it loses", async () => {
  const { w, services } = world([WIN, WIN, LOSS], "2026-12-22T03:00:00Z");
  await handleMessage("1", { text: "Bến Tre 111111 22/12" }, services);
  await handleMessage("2", photo, services);
  await handleMessage("3", { text: "yes" }, services);
  assert.deepEqual(w.statuses(), ["111111 waiting ×2", "776550 waiting-photo ×2"]);
  w.now = "2026-12-22T12:30:00Z";
  await eveningCheck({ last: false }, services);
  assert.deepEqual(w.statuses(), ["111111 lost ×2", "776550 won ×2"]);
  assert.match(w.sent.at(-1)!, /Total for 2 tickets: 4,000,000,000 VND/);
});

const AFTER_LATE_RESULTS = "2026-12-22T12:25:00Z"; // 19:25 in Vietnam
const TYPED_LOSS = { text: "Bến Tre 111111 22/12" };
const TYPED_WIN = { text: "Bến Tre 776550 22/12" };

/** Whatever was sent before still waits, because the 19:00 check found no results. */
async function resultsComeLate({ w, services }: ReturnType<typeof world>) {
  w.now = AFTER_LATE_RESULTS;
  w.sitesUp = false;
  await eveningCheck({ last: false }, services);
  w.sitesUp = true;
  w.log.length = 0;
}
async function assertEveningIsQuiet({ w, services }: ReturnType<typeof world>) {
  const before = w.sent.length;
  await eveningCheck({ last: true }, services);
  assert.equal(w.sent.length, before);
}

test("Typed again while waiting: one result for both, sent before the first one is closed", async () => {
  const both = world([], "2026-12-22T03:00:00Z");
  const { w, services } = both;
  await handleMessage("1", TYPED_LOSS, services);
  await resultsComeLate(both);
  await handleMessage("2", TYPED_LOSS, services);
  assert.match(w.sent[1], /No prize:\n• Bến Tre 111111, 22\/12\/2026 \(×2\)/);
  assert.deepEqual(w.log, ["send", "move"]);
  assert.deepEqual(w.statuses(), ["111111 lost ×2"]);
  await assertEveningIsQuiet(both);
});

test("Typed again, but the first one cannot be closed: the evening check repeats the win", async () => {
  const both = world([], "2026-12-22T03:00:00Z");
  const { w, services } = both;
  await handleMessage("1", TYPED_WIN, services);
  await resultsComeLate(both);
  w.failMoves = true;
  await handleMessage("2", TYPED_WIN, services);
  assert.match(w.sent[1], /YOU WON on 2 tickets/);
  assert.deepEqual(w.statuses(), ["776550 waiting", "776550 won"]);
  w.failMoves = false;
  await eveningCheck({ last: true }, services);
  assert.match(w.sent[2], /YOU WON/);
  assert.deepEqual(w.statuses(), ["776550 won ×2"]);
});

test("A retry that finds the result only the second time does not count its own ticket twice", async () => {
  const { w, services } = world([], AFTER_LATE_RESULTS);
  w.sitesUp = false;
  w.failSend = true;
  await assert.rejects(handleMessage("1", TYPED_LOSS, services));
  w.sitesUp = true;
  w.failSend = false;
  await handleMessage("1", TYPED_LOSS, services);
  assert.match(w.sent[0], /111111, 22\/12\/2026$/m);
  assert.doesNotMatch(w.sent[0], /×|had these before/);
  assert.deepEqual(w.statuses(), ["111111 lost"]);
});

test("A photo of tickets that were waiting: one result for both, and only the photo's win needs a yes", async () => {
  const both = world([WIN, LOSS], "2026-12-22T03:00:00Z");
  const { w, services } = both;
  await handleMessage("1", { text: `${TYPED_WIN.text}\n${TYPED_LOSS.text}` }, services);
  await resultsComeLate(both);
  await handleMessage("2", photo, services);
  assert.match(w.sent[1], /YOU WON on 2 tickets/);
  assert.match(w.sent[1], /111111, 22\/12\/2026 \(×2\)/);
  assert.match(w.sent[1], /×1 more, ×2 in total/);
  assert.equal(w.log[0], "send");
  assert.deepEqual(w.statuses(), ["111111 lost", "776550 confirm", "776550 won"]);
  await handleMessage("3", { text: "yes" }, services);
  assert.deepEqual(w.statuses(), ["111111 lost", "776550 won ×2"]);
  await assertEveningIsQuiet(both);
});

test("A photo with only a waiting ticket that lost: the waiting photo ticket is deleted too", async () => {
  const both = world([LOSS], "2026-12-22T03:00:00Z");
  const { w, services } = both;
  await handleMessage("1", photo, services);
  await handleMessage("2", { text: "yes" }, services);
  await resultsComeLate(both);
  await handleMessage("3", photo, services);
  assert.match(w.sent[2], /\(×2\)/);
  assert.deepEqual(w.statuses(), []);
  await assertEveningIsQuiet(both);
});

test("Yes after the draw settles the same tickets that were waiting", async () => {
  const both = world([WIN, LOSS], "2026-12-22T03:00:00Z");
  const { w, services } = both;
  await handleMessage("1", { text: `${TYPED_WIN.text}\n${TYPED_LOSS.text}` }, services);
  await handleMessage("2", photo, services);
  await resultsComeLate(both);
  await handleMessage("3", { text: "yes" }, services);
  assert.match(w.sent[2], /YOU WON on 2 tickets/);
  assert.match(w.sent[2], /111111, 22\/12\/2026 \(×2\)/);
  assert.deepEqual(w.statuses(), ["111111 lost", "776550 won ×2"]);
  await assertEveningIsQuiet(both);
});

test("Yes finds a win but the answer cannot be sent: the retry still tells it", async () => {
  const both = world([WIN], "2026-12-22T03:00:00Z");
  const { w, services } = both;
  await handleMessage("1", photo, services);
  w.now = AFTER_LATE_RESULTS;
  w.failSend = true;
  await assert.rejects(handleMessage("2", { text: "yes" }, services));
  assert.deepEqual(w.statuses(), ["776550 confirm"]);
  w.failSend = false;
  w.log.length = 0;
  await handleMessage("2", { text: "yes" }, services);
  assert.match(w.sent[1], /YOU WON/);
  assert.match(w.sent[2], /Win saved/);
  assert.deepEqual(w.log, ["send", "move", "send"]);
  assert.deepEqual(w.statuses(), ["776550 won"]);
});

test("Yes to a ticket that has lost meanwhile: one message, nothing kept", async () => {
  const { w, services } = world([LOSS], "2026-12-22T03:00:00Z");
  await handleMessage("1", photo, services);
  w.now = AFTER_LATE_RESULTS;
  await handleMessage("2", { text: "yes" }, services);
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1], /No prize/);
  assert.deepEqual(w.statuses(), []);
});

test("A photo ticket typed again after it lost: both copies are kept, as the total says", async () => {
  const both = world([LOSS], "2026-12-22T03:00:00Z");
  const { w, services } = both;
  await handleMessage("1", photo, services);
  await handleMessage("2", { text: "yes" }, services);
  await resultsComeLate(both);
  await handleMessage("3", TYPED_LOSS, services);
  assert.match(w.sent[2], /In total you now have:\n• Bến Tre 111111, 22\/12\/2026 \(×2\)/);
  assert.deepEqual(w.statuses(), ["111111 lost ×2"]);
});

/** Photos sent together: all are noted before the first one is answered. Each name stands for a file and its tickets. */
async function album(contents: Record<string, PhotoItem[] | Error>, nowUtc?: string) {
  const { w, services } = world([], nowUtc);
  const read: string[] = [];
  services.readPhoto = async (fileId) => {
    read.push(fileId);
    const content = contents[fileId];
    if (content instanceof Error) throw content;
    return content;
  };
  const files = Object.keys(contents);
  const note = (i: number) => services.store.notePhoto({ id: String(i + 1), fileId: files[i] });
  const answer = (i: number, isLastTry = false) =>
    handleMessage(String(i + 1), { photo: [{ file_id: files[i] }] }, { ...services, isLastTry });
  return { w, services, read, note, answer };
}

test("Several photos sent together get one answer, and one yes saves them all", async () => {
  const { w, services, read, note, answer } = await album({ a: [WIN], b: [LOSS, FUTURE], c: [FUTURE] });
  for (const i of [0, 1, 2]) await note(i);
  for (const i of [0, 1, 2]) await answer(i);
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /YOU WON[^]*776550[^]*111111[^]*222222, 29\/12\/2026 \(×2\)[^]*Reply "yes"/);
  assert.deepEqual(read, ["a", "b", "c"]);
  await handleMessage("4", { text: "yes" }, services);
  assert.deepEqual(w.statuses(), ["222222 waiting-photo ×2", "776550 won"]);
});

test("Photos that arrive while the bot waits are taken along, a later one gets its own answer", async () => {
  const { w, services, note, answer } = await album({ a: [WIN], b: [FUTURE], c: [LOSS], late: [LOSS] });
  await note(0);
  let next = 1;
  services.pauseForPhotos = async () => { if (next < 3) await note(next++); };
  await answer(0);
  await note(3);
  for (const i of [1, 2, 3]) await answer(i);
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[0], /776550[^]*111111[^]*222222/);
  assert.match(w.sent[1], /111111/);
});

test("Photos sent together, tried again: read once, held once, and none is left out", async () => {
  const { w, read, note, answer } = await album({ a: [FUTURE], b: [FUTURE] });
  for (const i of [0, 1]) await note(i);
  w.failSend = true;
  await assert.rejects(answer(0));
  w.failSend = false;
  for (const i of [0, 1]) await answer(i);
  assert.deepEqual([w.sent.length, read, w.statuses()], [1, ["a", "b"], ["222222 confirm ×2"]]);
});

test("One photo that cannot be read is tried again, and in the end the others are answered without it", async () => {
  const { w, read, note, answer } = await album({ a: [WIN], b: new Error("Gemini: answer is incomplete"), c: [] });
  for (const i of [0, 1, 2]) await note(i);
  await assert.rejects(answer(0), /incomplete/);
  assert.deepEqual(w.sent, []);
  await answer(0, true);
  for (const i of [1, 2]) await answer(i);
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /776550[^]*Photo 2:\n• I could not read this photo[^\n]*\nPhoto 3:\n• I found no ticket/);
  assert.deepEqual(read, ["a", "b", "c", "b"]);
});

test("No photo can be read: that is a failure on the last try too", async () => {
  const { note, answer } = await album({ a: new Error("Gemini busy"), b: new Error("Gemini busy") });
  for (const i of [0, 1]) await note(i);
  await assert.rejects(answer(0, true), /busy/);
});

test("More photos than fit into one answer: the rest gets the next one", async () => {
  const names = Array.from({ length: 22 }, (_, i) => `p${i}`);
  const { w, read, note, answer } = await album(Object.fromEntries(names.map((name) => [name, [LOSS]])));
  for (const i of names.keys()) await note(i);
  for (const i of names.keys()) await answer(i);
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[0], /×20/);
  assert.match(w.sent[1], /×2\)/);
  assert.deepEqual(read, names);
});

test("The daily limit is reached in the middle of several photos: the others are answered", async () => {
  const { w, services, read, note, answer } = await album({ a: [WIN], b: [LOSS] });
  services.photosPerDay = 1;
  for (const i of [0, 1]) await note(i);
  await answer(0);
  assert.equal(read.length, 1);
  assert.match(w.sent[0], /776550[^]*Photo 2:\n• Not read, because 1 photos a day/);
});

test("Photos that never finish reading: a clean failure first, then the others are answered in time", async () => {
  const names = ["hangs", ...Array.from({ length: 7 }, (_, i) => `p${i}`)];
  const { w, services, note, answer } = await album(Object.fromEntries(names.map((name) => [name, [WIN]])));
  const { readPhoto } = services;
  services.readPhoto = (fileId) => (fileId === "hangs" ? new Promise(() => {}) : readPhoto(fileId));
  services.readingTimeMs = 300;
  for (const i of names.keys()) await note(i);
  await assert.rejects(answer(0), /no time left/);
  assert.deepEqual(w.sent, []);
  await answer(0, true);
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /YOU WON on 7 tickets[^]*Photo 1:\n• I could not read this photo/);
});

test("Somebody who keeps sending photos does not wait for ever, and every photo is answered", async () => {
  const names = Array.from({ length: 9 }, (_, i) => `p${i}`);
  const { w, services, read, note, answer } = await album(Object.fromEntries(names.map((name) => [name, [LOSS]])));
  await note(0);
  let next = 1;
  services.pauseForPhotos = async () => { if (next < names.length) await note(next++); };
  await answer(0);
  assert.equal(w.sent.length, 1);
  while (next < names.length) await note(next++);
  for (const i of names.keys()) if (i > 0) await answer(i);
  assert.equal(w.sent.length, 2);
  assert.deepEqual(read, names);
});
