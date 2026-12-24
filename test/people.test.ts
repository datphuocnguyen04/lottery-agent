// Who may use the bot: asking, allowing, blocking, and that everybody has their own tickets.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "../agent/bot.ts";
import { filePeople, fileStore } from "../agent/file-store.ts";
import { setMenu } from "../agent/guide.ts";
import { chatsToCheck, checkEvening, GUEST_PHOTOS_A_DAY, handleUpdate, type World } from "../agent/people.ts";
import { UnreachableError } from "../agent/telegram.ts";
import type { PhotoItem } from "../lib/photos.ts";

const [OWNER, LAN, MINH] = [1, 2, 3];
const TICKET = "Bến Tre 222222 29/12";
const PHOTO: Message = { photo: [{ file_id: "x" }] };
const ON_PHOTO: PhotoItem = { game: "province", province: "Bến Tre", numbers: "222222", code: "", draw_date: "29/12/2026" };

function setUp(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "lottery-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const sent: { chat: number; text: string }[] = [];
  const failing = new Map<number, Error>(); // chats that cannot be written to
  const w = { sent, failing, aiCalls: 0, now: "2026-12-23T03:00:00Z" };
  const world: World = {
    ownerChatId: String(OWNER),
    people: filePeople(join(folder, "people.json")),
    ticketsOf: (chat) => fileStore(join(folder, `${chat}.json`), () => Date.parse(w.now)),
    send: async (chat, text) => {
      const failure = failing.get(Number(chat));
      if (failure) throw failure;
      sent.push({ chat: Number(chat), text });
    },
    readPhoto: async () => (w.aiCalls++, [ON_PHOTO]),
    download: async () => "",
    now: () => new Date(w.now),
  };
  let updates = 0;
  const post = (id: number, message: Message, chat: object = {}) =>
    handleUpdate({ update_id: ++updates, message: { ...message, chat: { id, type: "private", first_name: "Lan", ...chat } } }, world);
  /** Sends a text and returns what the bot wrote because of it. */
  const say = async (id: number, text: string, chat?: object) => {
    const before = sent.length;
    await post(id, { text }, chat);
    return sent.slice(before);
  };
  const letIn = async (id: number) => {
    await say(id, "/start");
    await say(OWNER, `/allow_${id}`);
  };
  const tickets = async (id: number) =>
    (await world.ticketsOf(String(id)).open()).map((r) => `${r.ticket.numbers} ${r.status} ×${r.quantity}`);
  return { w, world, post, say, letIn, tickets };
}

test("A newcomer is welcomed and has to wait, the owner is asked once, and yes from the owner lets them in", async (t) => {
  const { say, tickets } = setUp(t);
  const [question, greeting, ...rest] = await say(LAN, "/start", { last_name: "Trần", username: "lan_t" });
  assert.equal(question.chat, OWNER);
  assert.match(question.text, /Lan Trần \(@lan_t\) wants to use your bot\.\n\nAllow: \/allow_2\nBlock: \/block_2$/);
  assert.equal(greeting.chat, LAN);
  assert.match(greeting.text, /Welcome![^]*asked its owner[^]*Google's AI reads your photos/);
  assert.deepEqual(rest, []);

  const [waiting, ...more] = await say(LAN, TICKET);
  assert.deepEqual([waiting.chat, more, await tickets(LAN)], [LAN, [], []]);
  assert.match(waiting.text, /still waiting for the owner/);

  const [toLan, toOwner] = await say(OWNER, "/allow_2");
  assert.deepEqual([toLan.chat, toOwner.chat], [LAN, OWNER]);
  assert.match(toLan.text, /let you in![^]*\/photo[^]*20 photos a day/);
  assert.doesNotMatch(toLan.text, /\/people/);
  assert.match(toOwner.text, /Lan Trần \(@lan_t\) can use the bot now/);

  await say(LAN, TICKET);
  assert.deepEqual([await tickets(LAN), await tickets(OWNER)], [["222222 waiting ×1"], []]);
});

test("Two people with the same ticket: quantities, yes and no stay with each of them", async (t) => {
  const { w, post, say, letIn, tickets } = setUp(t);
  await letIn(LAN);
  for (const id of [OWNER, LAN, LAN]) await post(id, PHOTO);
  assert.deepEqual([(await tickets(OWNER)).length, (await tickets(LAN)).length], [1, 2]);
  const [answer] = await say(LAN, "yes");
  assert.equal(answer.chat, LAN);
  assert.deepEqual([await tickets(LAN), await tickets(OWNER)], [["222222 waiting-photo ×2"], ["222222 confirm ×1"]]);
  await say(OWNER, "no");
  assert.deepEqual([await tickets(LAN), await tickets(OWNER)], [["222222 waiting-photo ×2"], []]);
  assert.ok(w.sent.every(({ chat, text }) => chat === LAN || !/×2/.test(text)));
});

test("A blocked person gets no answer and no results, and gets their tickets back when allowed again", async (t) => {
  const { w, world, post, say, letIn, tickets } = setUp(t);
  await letIn(LAN);
  await say(LAN, TICKET);
  const [toOwner, ...others] = await say(OWNER, "/block_2");
  assert.deepEqual([toOwner.chat, others], [OWNER, []]);
  assert.deepEqual([await say(LAN, "/start"), await say(LAN, TICKET)], [[], []]);
  await post(LAN, PHOTO);
  assert.equal(w.aiCalls, 0);
  assert.deepEqual(await chatsToCheck(world), ["1"]);
  const [again] = await say(OWNER, "/allow_2");
  assert.match(again.text, /waiting for a draw: 1$/m);
  assert.deepEqual([await chatsToCheck(world), await tickets(LAN)], [["1", "2"], ["222222 waiting ×1"]]);
});

test("Only the owner can let people in, block them or see who they are", async (t) => {
  const { world, say, letIn } = setUp(t);
  await letIn(LAN);
  await say(MINH, "/start", { first_name: "Minh" });
  for (const command of ["/allow_3", "/block_1", "/people"]) {
    const [answer, ...rest] = await say(LAN, command);
    assert.deepEqual([answer.chat, rest], [LAN, []]);
    assert.match(answer.text, /^👋 Welcome!/);
    assert.doesNotMatch(answer.text, /Minh/);
  }
  await say(MINH, "/allow_3");
  assert.equal((await world.people.find("3"))?.access, "waiting");
});

test("The owner sees everybody with /people, and an unknown person cannot be let in", async (t) => {
  const { world, say, letIn } = setUp(t);
  assert.match((await say(OWNER, "/people"))[0].text, /Nobody has asked yet/);
  await letIn(LAN);
  await say(MINH, "/start", { first_name: "Minh" });
  await say(4, "/start", { first_name: "Hoa" });
  await say(OWNER, "/block_4");
  const [{ text }] = await say(OWNER, "/people");
  assert.match(text, /Minh is waiting for you: \/allow_3 or \/block_3[^]*Lan can use the bot: \/block_2[^]*Hoa is blocked: \/allow_4$/);
  const answers = await say(OWNER, "/allow_999");
  assert.equal(answers.length, 1);
  assert.match(answers[0].text, /don't know this person/);
  assert.equal((await world.people.list()).length, 3);
});

test("A name cannot look like a command, a link or another line", async (t) => {
  const { say } = setUp(t);
  const [question] = await say(LAN, "hi", { first_name: "Eve\n/allow_9 https://evil.example", last_name: "\u202Eabc 👑" });
  assert.match(question.text, /^👤 Eve allow 9 https evil example abc wants to use your bot\.\n\nAllow: \/allow_2\nBlock: \/block_2$/);
  const [long] = await say(MINH, "hi", { first_name: "𝓛".repeat(100) });
  assert.match(long.text, /^👤 𝓛{40} wants/u); // cut between letters, never inside one
  const [nameless] = await say(4, "hi", { first_name: "👑" });
  assert.match(nameless.text, /^👤 Someone wants/);
});

test("If the owner could not be asked, the next try asks again", async (t) => {
  const { w, say } = setUp(t);
  w.failing.set(OWNER, new Error("Telegram busy"));
  await assert.rejects(say(LAN, "/start"));
  w.failing.clear();
  assert.deepEqual((await say(LAN, "/start")).map((s) => s.chat), [OWNER, LAN]);
});

test("Groups are ignored", async (t) => {
  const { world, say } = setUp(t);
  assert.deepEqual(await say(-100, "/start", { type: "group" }), []);
  assert.deepEqual(await world.people.list(), []);
});

test("Guests have a daily photo limit, typing still works after it, and the owner has none", async (t) => {
  const { w, post, say, letIn, tickets } = setUp(t);
  await letIn(LAN);
  for (let i = 0; i < GUEST_PHOTOS_A_DAY + 1; i++) await post(LAN, PHOTO);
  assert.equal(w.aiCalls, GUEST_PHOTOS_A_DAY);
  assert.match(w.sent.at(-1)!.text, /20 photos today, and that is the limit/);
  await say(LAN, "Bến Tre 333333 29/12");
  assert.ok((await tickets(LAN)).includes("333333 waiting ×1"));
  w.now = "2026-12-23T17:00:00Z"; // midnight in Vietnam
  await post(LAN, PHOTO);
  assert.equal(w.aiCalls, GUEST_PHOTOS_A_DAY + 1);
  for (let i = 0; i < GUEST_PHOTOS_A_DAY + 1; i++) await post(OWNER, PHOTO);
  assert.equal(w.aiCalls, 2 * (GUEST_PHOTOS_A_DAY + 1));
});

test("Start welcomes with the guide and the tickets that are waiting", async (t) => {
  const { post, say } = setUp(t);
  const [first] = await say(OWNER, "/start");
  assert.match(first.text, /^👋 Welcome![^]*\/photo [^]*\/type [^]*\/results [^]*\/people /);
  assert.doesNotMatch(first.text, /waiting for a draw: /);
  await say(OWNER, `${TICKET} x3`);
  await post(OWNER, PHOTO); // not saved before "yes", so not counted
  for (const command of ["/start", "/start invite", "/help", "/something"]) {
    assert.match((await say(OWNER, command))[0].text, /^👋 Welcome![^]*waiting for a draw: 3$/);
  }
});

test("The Menu button lists commands that Telegram accepts and the bot explains, /people only for the owner", async (t) => {
  const { say } = setUp(t);
  const calls: { method: string; body: any }[] = [];
  await setMenu({ call: async (method, body) => (calls.push({ method, body }), true as never) }, "1");
  const [everybody, owner] = calls.map((c) => c.body.commands.map((e: { command: string }) => e.command));
  assert.deepEqual([calls.map((c) => c.method), everybody], [["setMyCommands", "setMyCommands"], ["help", "photo", "type", "results"]]);
  assert.deepEqual([calls[0].body.scope, calls[1].body.scope], [undefined, { type: "chat", chat_id: "1" }]);
  assert.deepEqual(owner, [...everybody, "people"]);
  for (const { command, description } of calls[1].body.commands) {
    assert.match(command, /^[a-z0-9_]{1,32}$/);
    assert.ok(description.length > 0 && description.length <= 256);
    const [{ text }] = await say(OWNER, `/${command}`);
    assert.equal(/Welcome!/.test(text), command === "help");
  }
});

test("Someone who blocked the bot: the owner is told, and the evening keeps their tickets without an error", async (t) => {
  const { w, world, say, letIn, tickets } = setUp(t);
  await say(MINH, "/start");
  w.failing.set(MINH, new UnreachableError("bot was blocked by the user"));
  const [toOwner] = await say(OWNER, "/allow_3");
  assert.match(toOwner.text, /could not tell them/);

  await letIn(LAN);
  await say(LAN, "Bến Tre 111111 22/12"); // its result is not out yet
  w.failing.set(LAN, new UnreachableError("bot was blocked by the user"));
  await checkEvening("2", { last: true }, world);
  assert.deepEqual(await tickets(LAN), ["111111 waiting ×1"]);
  w.failing.set(LAN, new Error("Telegram busy"));
  await assert.rejects(checkEvening("2", { last: true }, world), /busy/);
});
