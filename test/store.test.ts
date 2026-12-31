// The same rules for both places tickets can be stored. The DynamoDB part needs a local DynamoDB:
//   docker run --rm -p 8000:8000 amazon/dynamodb-local
//   DYNAMODB_ENDPOINT=http://localhost:8000 node --test test/store.test.ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import type { Row, SavedLot, Store } from "../agent/bot.ts";
import { filePeople, fileStore } from "../agent/file-store.ts";
import type { People, Person } from "../agent/people.ts";
import { dynamoFailedChecks, dynamoPeople, dynamoStore } from "../agent/store.ts";
import type { Ticket } from "../lib/tickets.ts";

const ticket = (numbers: string): Ticket => ({ game: "south", province: "bentre", numbers, code: "", drawDate: "2026-12-29" });
const lot = (numbers: string, quantity: number, status: Row["status"] = "waiting"): SavedLot => ({ ticket: ticket(numbers), quantity, status, result: "" });
const held = (id: string, numbers: string, quantity: number): Row => ({ id, ...lot(numbers, quantity, "confirm") });
const summary = async (store: Store) => (await store.open()).map((r) => `${r.ticket.numbers} ${r.status} ×${r.quantity}`).sort();

const NOW = Date.parse("2026-12-24T03:00:00Z");
const A_MONTH_AFTER_THE_DRAW = Date.parse("2027-01-29T00:00:00+07:00");
const folder = mkdtempSync(join(tmpdir(), "lottery-"));
after(() => rmSync(folder, { recursive: true, force: true }));
let made = 0;
const endpoint = process.env.DYNAMODB_ENDPOINT;
const client = endpoint
  ? new DynamoDBClient({ endpoint, region: "local", credentials: { accessKeyId: "local", secretAccessKey: "local" } })
  : undefined;
after(() => client?.destroy());

async function dynamoTable(db: DynamoDBClient): Promise<string> {
  const TableName = `test-${Date.now()}-${++made}`;
  const key = (AttributeName: string) => ({ AttributeName, AttributeType: "S" as const });
  await db.send(new CreateTableCommand({
    TableName, BillingMode: "PAY_PER_REQUEST", AttributeDefinitions: [key("group"), key("id")],
    KeySchema: [{ AttributeName: "group", KeyType: "HASH" }, { AttributeName: "id", KeyType: "RANGE" }],
  }));
  return TableName;
}

type Places = { ticketsOf(guest?: string): Store; people: People };
const stores: Record<string, () => Promise<Places>> = {
  "File store": async () => {
    const path = join(folder, String(++made));
    return { ticketsOf: (guest) => fileStore(`${path}-${guest}.json`, () => NOW), people: filePeople(`${path}.json`) };
  },
  ...(client
    ? {
        DynamoDB: async () => {
          const [table, db] = [await dynamoTable(client), DynamoDBDocumentClient.from(client)];
          return { ticketsOf: (guest) => dynamoStore(table, db, guest), people: dynamoPeople(table, db) };
        },
      }
    : {}),
};

for (const [name, create] of Object.entries(stores)) {
  test(`${name}: a typed message is added once, another message adds to it`, async () => {
    const store = (await create()).ticketsOf();
    await store.addTyped("1", [lot("111111", 2), lot("222222", 1, "won")]);
    await store.addTyped("1", [lot("111111", 2), lot("222222", 1, "won")]);
    assert.deepEqual(await summary(store), ["111111 waiting ×2"]);
    await store.addTyped("2", [lot("111111", 3), lot("222222", 1, "won")]);
    assert.deepEqual(await summary(store), ["111111 waiting ×5"]);
    assert.equal(await store.finished(ticket("222222")), 2);
    assert.equal(await store.finished(ticket("111111")), 0);
  });

  test(`${name}: held rows move into one saved ticket, only once`, async () => {
    const store = (await create()).ticketsOf();
    const rows = [held("1-0", "111111", 2), held("2-0", "111111", 1)];
    await store.hold(rows);
    await store.hold(rows); // the same photo message again
    await store.move(rows, "waiting-photo", "");
    assert.deepEqual(await summary(store), ["111111 waiting-photo ×3"]);
    await assert.rejects(store.move(rows, "waiting-photo", ""));
    assert.deepEqual(await summary(store), ["111111 waiting-photo ×3"]);
    await store.move(await store.open(), "won", "prize");
    assert.deepEqual([await summary(store), await store.finished(ticket("111111"))], [[], 3]);
  });

  test(`${name}: a typed ticket stays typed when a photo adds to it, and the other way round`, async () => {
    const store = (await create()).ticketsOf();
    await store.addTyped("1", [lot("111111", 1)]);
    await store.hold([held("2-0", "111111", 1), held("2-1", "222222", 1)]);
    for (const row of (await store.open()).filter((r) => r.status === "confirm")) await store.move([row], "waiting-photo", "");
    await store.addTyped("3", [lot("222222", 1)]);
    assert.deepEqual(await summary(store), ["111111 waiting ×2", "222222 waiting ×2"]);
  });

  test(`${name}: a row that changed since it was read is neither moved nor removed`, async () => {
    const store = (await create()).ticketsOf();
    await store.addTyped("1", [lot("111111", 1)]);
    const [before] = await store.open();
    await store.addTyped("2", [lot("111111", 1)]);
    await assert.rejects(store.move([before], "lost", ""));
    await assert.rejects(store.remove(before));
    assert.deepEqual(await summary(store), ["111111 waiting ×2"]);
    await store.remove((await store.open())[0]);
    assert.deepEqual(await summary(store), []);
  });

  test(`${name}: 50 different tickets fit in one message, and photo reads are kept`, async () => {
    const store = (await create()).ticketsOf();
    await store.addTyped("1", Array.from({ length: 50 }, (_, i) => lot(String(100000 + i), 1)));
    assert.equal((await store.open()).length, 50);
    await store.keepPhotoRead("p", [{ game: "north" }]);
    assert.deepEqual([await store.photoRead("p"), await store.photoRead("other")], [[{ game: "north" }], null]);
  });

  test(`${name}: photos are noted once, and marked with the answer that covers them`, async () => {
    const { ticketsOf } = await create();
    const store = ticketsOf("22");
    const [a, b, c] = ["1", "2", "3"].map((id) => ({ id, fileId: `file-${id}` }));
    for (const photo of [a, b]) await store.notePhoto(photo);
    await store.answerTogether([a, c], "1"); // c was never noted
    await store.notePhoto(a); // delivered again
    const arrived = (await store.arrivedPhotos()).map((p) => `${p.id} ${p.fileId} ${p.answeredWith ?? "-"}`).sort();
    assert.deepEqual(arrived, ["1 file-1 1", "2 file-2 -", "3 file-3 1"]);
    assert.deepEqual(await ticketsOf().arrivedPhotos(), []);
  });

  test(`${name}: more held rows than one transaction takes`, async () => {
    const store = (await create()).ticketsOf();
    const rows = Array.from({ length: 120 }, (_, i) => held(`1-${i}`, String(100000 + i), 1));
    await store.hold(rows);
    await store.hold(rows);
    assert.equal((await store.open()).length, 120);
  });

  test(`${name}: two people with the same ticket and the same message number do not touch each other's`, async () => {
    const { ticketsOf } = await create();
    const [owner, guest] = [ticketsOf(), ticketsOf("22")];
    for (const store of [owner, guest]) {
      await store.addTyped("1", [lot("111111", 1), lot("222222", 1, "won")]);
      await store.hold([held("2-0", "333333", 1)]);
    }
    await owner.keepPhotoRead("p", []);
    await owner.addTyped("3", [lot("111111", 4)]);
    for (const row of (await guest.open()).filter((r) => r.status === "confirm")) await guest.remove(row);
    assert.deepEqual(await summary(owner), ["111111 waiting ×5", "333333 confirm ×1"]);
    assert.deepEqual(await summary(guest), ["111111 waiting ×1"]);
    assert.deepEqual([await owner.finished(ticket("222222")), await guest.finished(ticket("222222"))], [1, 1]);
    assert.equal(await guest.photoRead("p"), null);
  });

  test(`${name}: photos are counted up to the limit, a repeated message once, and every day anew`, async () => {
    const store = (await create()).ticketsOf("22");
    const count = (id: string, day = "2026-12-24") => store.countPhoto(id, { day, limit: 2 });
    assert.deepEqual([await count("a"), await count("a"), await count("b"), await count("c")], [true, true, true, false]);
    assert.equal(await count("b"), true); // a retry of a photo that was counted already
    assert.equal(await count("c", "2026-12-25"), true);
  });

  test(`${name}: people are added once, and only someone who has asked can be allowed or blocked`, async () => {
    const { people } = await create();
    const lan: Person = { chat: "22", name: "Lan", access: "waiting" };
    assert.deepEqual([await people.find("22"), await people.list(), await people.decide("22", "allowed")], [null, [], null]);
    assert.deepEqual(await people.list(), []); // deciding about a stranger must not add them
    await people.add(lan);
    assert.deepEqual(await people.decide("22", "blocked"), { ...lan, access: "blocked" });
    await people.add(lan); // the first message, delivered again
    assert.deepEqual([await people.find("22"), await people.list()], [{ ...lan, access: "blocked" }, [{ ...lan, access: "blocked" }]]);
  });

  test(`${name}: each person's settings are kept, without letting anybody in`, async () => {
    const { people } = await create();
    assert.deepEqual(await people.settings("22"), {});
    await people.saveSettings("22", { language: "vi" });
    await people.saveSettings("1", { language: "en" });
    await people.saveSettings("22", {});
    assert.deepEqual([await people.settings("22"), await people.settings("1")], [{ language: "vi" }, { language: "en" }]);
    await people.saveSettings("22", { language: "en" });
    assert.deepEqual([await people.settings("22"), await people.list(), await people.find("22")], [{ language: "en" }, [], null]);
  });
}

test("DynamoDB: a ticket saved before quantities existed counts as one", { skip: !client }, async () => {
  const table = await dynamoTable(client!);
  const db = DynamoDBDocumentClient.from(client!);
  await db.send(new PutCommand({ TableName: table, Item: { group: "open", id: "254746617-0", status: "waiting-photo", ...ticket("111111"), result: "" } }));
  const store = dynamoStore(table, db);
  assert.deepEqual(await summary(store), ["111111 waiting-photo ×1"]);
  await store.move(await store.open(), "won", "prize");
  assert.deepEqual([await summary(store), await store.finished(ticket("111111"))], [[], 1]);
});

test("DynamoDB: the failed checks of the watcher are counted apart from tickets and people", { skip: !client }, async () => {
  const [table, db] = [await dynamoTable(client!), DynamoDBDocumentClient.from(client!)];
  const failedChecks = dynamoFailedChecks(table, db);
  assert.equal(await failedChecks.read(), 0);
  await failedChecks.save(2);
  assert.equal(await failedChecks.read(), 2);
  await failedChecks.save(0);
  assert.deepEqual([await failedChecks.read(), await dynamoStore(table, db).open(), await dynamoPeople(table, db).list()], [0, [], []]);
});

test("DynamoDB: every saved ticket states its region", { skip: !client }, async () => {
  const table = await dynamoTable(client!);
  const db = DynamoDBDocumentClient.from(client!);
  const store = dynamoStore(table, db);
  const north: Ticket = { game: "north", province: "", numbers: "47422", code: "", drawDate: "2026-12-29" };
  const central: Ticket = { ...ticket("222222"), game: "central", province: "danang" };
  await store.addTyped("1", [lot("111111", 1), { ...lot("", 1), ticket: central }]);
  await store.hold([{ ...held("2-0", "", 1), ticket: north }]);
  const { Items = [] } = await db.send(new ScanCommand({ TableName: table }));
  const regions = Items.filter((i) => i.numbers).map((i) => `${i.numbers} ${i.region}`).sort();
  assert.deepEqual(regions, ["111111 XSMN", "222222 XSMT", "47422 XSMB"]);
});

test("DynamoDB: the owner's tickets keep the keys they always had", { skip: !client }, async () => {
  const table = await dynamoTable(client!);
  const db = DynamoDBDocumentClient.from(client!);
  for (const guest of [undefined, "22"]) await dynamoStore(table, db, guest).addTyped("1", [lot("111111", 1), lot("222222", 1, "lost")]);
  const { Items = [] } = await db.send(new ScanCommand({ TableName: table }));
  assert.deepEqual(Items.map((i) => i.group).sort(), ["22#done", "22#open", "22#typed", "done", "open", "typed"]);
});

test("DynamoDB: every ticket row says when to delete it, one month after its draw", { skip: !client }, async () => {
  const table = await dynamoTable(client!);
  const db = DynamoDBDocumentClient.from(client!);
  const store = dynamoStore(table, db, "22");
  await store.addTyped("1", [lot("111111", 1), lot("222222", 1, "lost")]);
  await store.hold([held("2-0", "333333", 1), held("2-1", "444444", 1)]);
  await store.move((await store.open()).filter((r) => r.ticket.numbers === "444444"), "won", "prize");
  const { Items = [] } = await db.send(new ScanCommand({ TableName: table }));
  const tickets = Items.filter((i) => i.numbers);
  assert.deepEqual(tickets.map((i) => i.status).sort(), ["confirm", "lost", "waiting", "won"]);
  assert.ok(tickets.every((i) => i.expiresAt === A_MONTH_AFTER_THE_DRAW / 1000));
});

test("File store: one month after its draw a ticket is gone, from the file too", async () => {
  const path = join(folder, `${++made}.json`);
  let now = A_MONTH_AFTER_THE_DRAW - 1;
  const store = fileStore(path, () => now);
  await store.addTyped("1", [lot("111111", 1), lot("222222", 1, "won")]);
  assert.deepEqual([await summary(store), await store.finished(ticket("222222"))], [["111111 waiting ×1"], 1]);
  now = A_MONTH_AFTER_THE_DRAW;
  assert.deepEqual([await summary(store), await store.finished(ticket("222222"))], [[], 0]);
  store.setEvening("2027-01-29 19:00");
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).rows, []);
});
