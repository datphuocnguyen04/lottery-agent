// Tickets in DynamoDB. Open and finished tickets live under two keys, so finding the open ones stays
// cheap however many finished tickets there are, and always sees the newest changes.
import { DynamoDBClient, TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import type { PhotoItem } from "../lib/photos.ts";
import { regionCode, ticketId } from "../lib/tickets.ts";
import { isOpen, type Row, type SavedLot, type Status, type Store } from "./bot.ts";

const ONE_DAY = 86400;
const groupOf = (status: Status) => (isOpen(status) ? "open" : "done");
const tomorrow = () => Math.floor(Date.now() / 1000) + ONE_DAY; // DynamoDB then deletes the item by itself
const fieldsOf = ({ status, ticket, result }: SavedLot) => ({
  status, region: regionCode(ticket), ...ticket, result, changedAt: new Date().toISOString(),
});

/** The row as it was read. Tickets saved before quantities existed have none and count as one. */
const unchanged = ({ quantity }: Row) => ({
  ConditionExpression: "attribute_exists(id) AND (#quantity = :read OR (attribute_not_exists(#quantity) AND :read = :one))",
  ExpressionAttributeNames: { "#quantity": "quantity" },
  ExpressionAttributeValues: { ":read": quantity, ":one": 1 },
});

export function dynamoStore(table: string, db = DynamoDBDocumentClient.from(new DynamoDBClient({}))): Store {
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
      const rows: Row[] = [];
      let start: Record<string, unknown> | undefined;
      do {
        const page = await db.send(
          new QueryCommand({
            TableName: table,
            KeyConditionExpression: "#g = :open",
            ExpressionAttributeNames: { "#g": "group" },
            ExpressionAttributeValues: { ":open": "open" },
            ConsistentRead: true,
            ExclusiveStartKey: start,
          }),
        );
        for (const i of page.Items ?? []) {
          rows.push({
            id: i.id, status: i.status, result: i.result, quantity: i.quantity ?? 1,
            ticket: { game: i.game, province: i.province, numbers: i.numbers, code: i.code, drawDate: i.drawDate },
          });
        }
        start = page.LastEvaluatedKey;
      } while (start);
      return rows;
    },
    async finished(ticket) {
      const found = await db.send(new GetCommand({ TableName: table, Key: { group: "done", id: ticketId(ticket) }, ConsistentRead: true }));
      return found.Item?.quantity ?? 0;
    },
    async hold(rows) {
      const items = rows.map((row) => ({ group: groupOf(row.status), id: row.id, quantity: row.quantity, ...fieldsOf(row) }));
      await db.send(new TransactWriteCommand({ TransactItems: items.map((Item) => ({ Put: { TableName: table, Item } })) }));
    },
    async addTyped(messageId, lots) {
      const once = { TableName: table, Item: { group: "typed", id: messageId, expiresAt: tomorrow() }, ConditionExpression: "attribute_not_exists(id)" };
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
    async photoRead(id) {
      const found = await db.send(new GetCommand({ TableName: table, Key: { group: "photo", id } }));
      return (found.Item?.items as PhotoItem[] | undefined) ?? null;
    },
    async keepPhotoRead(id, items) {
      await db.send(new PutCommand({ TableName: table, Item: { group: "photo", id, items, expiresAt: tomorrow() } }));
    },
  };
}
