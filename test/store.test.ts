// The same rules for both places tickets can be stored. The DynamoDB part needs a local DynamoDB:
//   docker run --rm -p 8000:8000 amazon/dynamodb-local
//   DYNAMODB_ENDPOINT=http://localhost:8000 node --test test/store.test.ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import type { Row, SavedLot, Store } from "../agent/bot.ts";
import { fileStore } from "../agent/file-store.ts";
import { dynamoStore } from "../agent/store.ts";
import type { Ticket } from "../lib/tickets.ts";

const ticket = (numbers: string): Ticket => ({ game: "south", province: "bentre", numbers, code: "", drawDate: "2026-12-29" });
const lot = (numbers: string, quantity: number, status: Row["status"] = "waiting"): SavedLot => ({ ticket: ticket(numbers), quantity, status, result: "" });
const held = (id: string, numbers: string, quantity: number): Row => ({ id, ...lot(numbers, quantity, "confirm") });
const summary = async (store: Store) => (await store.open()).map((r) => `${r.ticket.numbers} ${r.status} ×${r.quantity}`).sort();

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

const stores: Record<string, () => Promise<Store>> = {
  "File store": async () => fileStore(join(folder, `${++made}.json`)),
  ...(client ? { DynamoDB: async () => dynamoStore(await dynamoTable(client), DynamoDBDocumentClient.from(client)) } : {}),
};

for (const [name, create] of Object.entries(stores)) {
  test(`${name}: a typed message is added once, another message adds to it`, async () => {
    const store = await create();
    await store.addTyped("1", [lot("111111", 2), lot("222222", 1, "won")]);
    await store.addTyped("1", [lot("111111", 2), lot("222222", 1, "won")]);
    assert.deepEqual(await summary(store), ["111111 waiting ×2"]);
    await store.addTyped("2", [lot("111111", 3), lot("222222", 1, "won")]);
    assert.deepEqual(await summary(store), ["111111 waiting ×5"]);
    assert.equal(await store.finished(ticket("222222")), 2);
    assert.equal(await store.finished(ticket("111111")), 0);
  });

  test(`${name}: held rows move into one saved ticket, only once`, async () => {
    const store = await create();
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
    const store = await create();
    await store.addTyped("1", [lot("111111", 1)]);
    await store.hold([held("2-0", "111111", 1), held("2-1", "222222", 1)]);
    for (const row of (await store.open()).filter((r) => r.status === "confirm")) await store.move([row], "waiting-photo", "");
    await store.addTyped("3", [lot("222222", 1)]);
    assert.deepEqual(await summary(store), ["111111 waiting ×2", "222222 waiting ×2"]);
  });

  test(`${name}: a row that changed since it was read is neither moved nor removed`, async () => {
    const store = await create();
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
    const store = await create();
    await store.addTyped("1", Array.from({ length: 50 }, (_, i) => lot(String(100000 + i), 1)));
    assert.equal((await store.open()).length, 50);
    await store.keepPhotoRead("p", [{ game: "north" }]);
    assert.deepEqual([await store.photoRead("p"), await store.photoRead("other")], [[{ game: "north" }], null]);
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
