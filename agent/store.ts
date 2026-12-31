// Tickets and people in one DynamoDB table. The first part of every key is the group.
//   Tickets of the owner: open, done, typed, photo, arrived. Of anyone else the same, with their chat ID in front: 123#open.
//   Everyone who has asked to use the bot: people. What the bot remembers about them and the owner: settings.
//   How the last checks of the watcher went: watcher.
// Open and finished tickets live under two keys, so finding the open ones stays cheap however many finished
// tickets there are, and always sees the newest changes.
// DynamoDB deletes a row by itself after its expiresAt, but may take a few days for it.
import { ConditionalCheckFailedException, TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand, type DynamoDBDocumentClient,
} from "@aws-sdk/lib-dynamodb";
import type { PhotoItem } from "../lib/photos.ts";
import { keepUntil, regionCode, ticketId } from "../lib/tickets.ts";
import { isOpen, type Row, type SavedLot, type Status, type Store } from "./bot.ts";
import type { FailedChecks } from "./notices.ts";
import type { People, Person } from "./people.ts";

const ONE_DAY = 86400;
const MAX_IN_TRANSACTION = 100; // a limit of DynamoDB
const PEOPLE = "people";
const SETTINGS = "settings";
const statusGroup = (status: Status) => (isOpen(status) ? "open" : "done");
const tomorrow = () => Math.floor(Date.now() / 1000) + ONE_DAY;
const timestamp = () => new Date().toISOString();
const fieldsOf = ({ status, ticket, result }: SavedLot) => ({
  status, region: regionCode(ticket), ...ticket, result, changedAt: timestamp(), expiresAt: keepUntil(ticket) / 1000,
});

/** The row as it was read. Tickets saved before quantities existed have none and count as one. */
const unchanged = ({ quantity }: Row) => ({
  ConditionExpression: "attribute_exists(id) AND (#quantity = :read OR (attribute_not_exists(#quantity) AND :read = :one))",
  ExpressionAttributeNames: { "#quantity": "quantity" },
  ExpressionAttributeValues: { ":read": quantity, ":one": 1 },
});

/** The result of a write, or null if its condition did not hold. */
async function ifConditionHolds<T>(write: Promise<T>): Promise<T | null> {
  try {
    return await write;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return null;
    throw error;
  }
}

type Item = Record<string, any>;

async function itemsIn(group: string, table: string, db: DynamoDBDocumentClient): Promise<Item[]> {
  const items: Item[] = [];
  let start: Item | undefined;
  do {
    const page = await db.send(
      new QueryCommand({
        TableName: table,
        KeyConditionExpression: "#g = :group",
        ExpressionAttributeNames: { "#g": "group" },
        ExpressionAttributeValues: { ":group": group },
        ConsistentRead: true,
        ExclusiveStartKey: start,
      }),
    );
    items.push(...(page.Items ?? []));
    start = page.LastEvaluatedKey;
  } while (start);
  return items;
}

/**
 * The tickets of one person. guest is the chat ID Telegram gives with each message, never something a person
 * typed, so nobody can name another person's tickets. The owner's have no ID in front: they were there first.
 */
export function dynamoStore(table: string, db: DynamoDBDocumentClient, guest?: string): Store {
  const own = (group: string) => (guest ? `${guest}#${group}` : group);
  const groupOf = (status: Status) => own(statusGroup(status));
  const deletion = (row: Row) => ({ TableName: table, Key: { group: groupOf(row.status), id: row.id }, ...unchanged(row) });

  /** Creates the saved ticket or adds to its quantity. */
  function addition(lot: SavedLot) {
    const fields = Object.entries(fieldsOf(lot));
    // A typed ticket stays "waiting" when a photo adds to it: typed tickets are kept even if they lose.
    const value = (name: string) => (name === "status" && lot.status === "waiting-photo" ? "if_not_exists(#status, :status)" : `:${name}`);
    return {
      Update: {
        TableName: table,
        Key: { group: groupOf(lot.status), id: ticketId(lot.ticket) },
        UpdateExpression: `SET ${fields.map(([name]) => `#${name} = ${value(name)}`).join(", ")} ADD #quantity :quantity`,
        ExpressionAttributeNames: { ...Object.fromEntries(fields.map(([name]) => [`#${name}`, name])), "#quantity": "quantity" },
        ExpressionAttributeValues: { ...Object.fromEntries(fields.map(([name, v]) => [`:${name}`, v])), ":quantity": lot.quantity },
      },
    };
  }

  return {
    async open() {
      return (await itemsIn(own("open"), table, db)).map((i) => ({
        id: i.id, status: i.status, result: i.result, quantity: i.quantity ?? 1,
        ticket: { game: i.game, province: i.province, numbers: i.numbers, code: i.code, drawDate: i.drawDate },
      }));
    },
    async finished(ticket) {
      const found = await db.send(new GetCommand({ TableName: table, Key: { group: own("done"), id: ticketId(ticket) }, ConsistentRead: true }));
      return found.Item?.quantity ?? 0;
    },
    async hold(rows) {
      const items = rows.map((row) => ({ group: groupOf(row.status), id: row.id, quantity: row.quantity, ...fieldsOf(row) }));
      // Several photos can fill more than one transaction. A retry replaces the same rows, so it never counts one twice.
      for (let i = 0; i < items.length; i += MAX_IN_TRANSACTION) {
        const puts = items.slice(i, i + MAX_IN_TRANSACTION).map((Item) => ({ Put: { TableName: table, Item } }));
        await db.send(new TransactWriteCommand({ TransactItems: puts }));
      }
    },
    async addTyped(messageId, lots) {
      const once = { TableName: table, Item: { group: own("typed"), id: messageId, expiresAt: tomorrow() }, ConditionExpression: "attribute_not_exists(id)" };
      try {
        await db.send(new TransactWriteCommand({ TransactItems: [{ Put: once }, ...lots.map(addition)] }));
      } catch (error) {
        const addedBefore = error instanceof TransactionCanceledException && error.CancellationReasons?.[0]?.Code === "ConditionalCheckFailed";
        if (!addedBefore) throw error;
      }
    },
    async move(rows, status, result) {
      const quantity = rows.reduce((sum, row) => sum + row.quantity, 0);
      const target = addition({ ticket: rows[0].ticket, quantity, status, result });
      await db.send(new TransactWriteCommand({ TransactItems: [...rows.map((row) => ({ Delete: deletion(row) })), target] }));
    },
    async remove(row) {
      await db.send(new DeleteCommand(deletion(row)));
    },
    async notePhoto({ id, fileId }) {
      const Item = { group: own("arrived"), id, fileId, expiresAt: tomorrow() };
      await ifConditionHolds(db.send(new PutCommand({ TableName: table, Item, ConditionExpression: "attribute_not_exists(id)" })));
    },
    async arrivedPhotos() {
      return (await itemsIn(own("arrived"), table, db)).map(({ id, fileId, answeredWith }) => ({ id, fileId, answeredWith }));
    },
    async answerTogether(photos, answeredWith) {
      const items = photos.map(({ id, fileId }) => ({ group: own("arrived"), id, fileId, answeredWith, expiresAt: tomorrow() }));
      await Promise.all(items.map((Item) => db.send(new PutCommand({ TableName: table, Item }))));
    },
    async photoRead(id) {
      const found = await db.send(new GetCommand({ TableName: table, Key: { group: own("photo"), id } }));
      return (found.Item?.items as PhotoItem[] | undefined) ?? null;
    },
    async keepPhotoRead(id, items) {
      await db.send(new PutCommand({ TableName: table, Item: { group: own("photo"), id, items, expiresAt: tomorrow() } }));
    },
    async countPhoto(id, { day, limit }) {
      // A set of message IDs instead of a number: the same message can come twice, but is in the set only once.
      const counted = await ifConditionHolds(
        db.send(
          new UpdateCommand({
            TableName: table,
            Key: { group: own("photo-days"), id: day },
            UpdateExpression: "ADD #photos :photo SET #expiresAt = :tomorrow",
            ConditionExpression: "attribute_not_exists(#photos) OR size(#photos) < :limit OR contains(#photos, :id)",
            ExpressionAttributeNames: { "#photos": "photos", "#expiresAt": "expiresAt" },
            ExpressionAttributeValues: { ":photo": new Set([id]), ":id": id, ":limit": limit, ":tomorrow": tomorrow() },
          }),
        ),
      );
      return counted !== null;
    },
  };
}

export function dynamoPeople(table: string, db: DynamoDBDocumentClient): People {
  const personIn = ({ id, name, access }: Item): Person => ({ chat: id, name, access });

  return {
    async find(chat) {
      const found = await db.send(new GetCommand({ TableName: table, Key: { group: PEOPLE, id: chat }, ConsistentRead: true }));
      return found.Item ? personIn(found.Item) : null;
    },
    async list() {
      return (await itemsIn(PEOPLE, table, db)).map(personIn);
    },
    async add({ chat, name, access }) {
      const Item = { group: PEOPLE, id: chat, name, access, changedAt: timestamp() };
      await ifConditionHolds(db.send(new PutCommand({ TableName: table, Item, ConditionExpression: "attribute_not_exists(id)" })));
    },
    async decide(chat, access) {
      const changed = await ifConditionHolds(
        db.send(
          new UpdateCommand({
            TableName: table,
            Key: { group: PEOPLE, id: chat },
            UpdateExpression: "SET #access = :access, #changedAt = :now",
            ConditionExpression: "attribute_exists(id)",
            ExpressionAttributeNames: { "#access": "access", "#changedAt": "changedAt" },
            ExpressionAttributeValues: { ":access": access, ":now": timestamp() },
            ReturnValues: "ALL_NEW",
          }),
        ),
      );
      return changed?.Attributes ? personIn(changed.Attributes) : null;
    },
    async settings(chat) {
      const found = await db.send(new GetCommand({ TableName: table, Key: { group: SETTINGS, id: chat }, ConsistentRead: true }));
      const { group, id, changedAt, ...settings } = found.Item ?? {};
      return settings;
    },
    async saveSettings(chat, changes) {
      const fields = Object.entries({ ...changes, changedAt: timestamp() });
      await db.send(
        new UpdateCommand({
          TableName: table,
          Key: { group: SETTINGS, id: chat },
          UpdateExpression: `SET ${fields.map(([name]) => `#${name} = :${name}`).join(", ")}`,
          ExpressionAttributeNames: Object.fromEntries(fields.map(([name]) => [`#${name}`, name])),
          ExpressionAttributeValues: Object.fromEntries(fields.map(([name, value]) => [`:${name}`, value])),
        }),
      );
    },
  };
}

export function dynamoFailedChecks(table: string, db: DynamoDBDocumentClient): FailedChecks {
  const Key = { group: "watcher", id: "failed-checks" };
  return {
    async read() {
      const found = await db.send(new GetCommand({ TableName: table, Key, ConsistentRead: true }));
      return found.Item?.count ?? 0;
    },
    async save(count) {
      await db.send(new PutCommand({ TableName: table, Item: { ...Key, count, changedAt: timestamp() } }));
    },
  };
}
