// Tickets in DynamoDB. Open and finished tickets live under two keys, so finding the open ones stays
// cheap however many finished tickets there are, and always sees the newest changes.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import type { PhotoItem } from "../lib/photos.ts";
import type { Row, Status, Store } from "./bot.ts";

const ONE_DAY = 86400;
const groupOf = (status: Status) => (["confirm", "waiting", "waiting-photo"].includes(status) ? "open" : "done");
const itemOf = (row: Row) => ({
  group: groupOf(row.status), id: row.id, status: row.status, ...row.ticket, result: row.result, changedAt: new Date().toISOString(),
});
const stillThere = { ConditionExpression: "attribute_exists(id)" };

export function dynamoStore(table: string, db = DynamoDBDocumentClient.from(new DynamoDBClient({}))): Store {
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
            id: i.id, status: i.status, result: i.result,
            ticket: { game: i.game, province: i.province, numbers: i.numbers, code: i.code, drawDate: i.drawDate },
          });
        }
        start = page.LastEvaluatedKey;
      } while (start);
      return rows;
    },
    async add(rows) {
      await db.send(new TransactWriteCommand({ TransactItems: rows.map((row) => ({ Put: { TableName: table, Item: itemOf(row) } })) }));
    },
    async update(row, status, result) {
      const Item = itemOf({ ...row, status, result });
      if (Item.group === "open") {
        await db.send(new PutCommand({ TableName: table, Item, ...stillThere }));
        return;
      }
      await db.send(
        new TransactWriteCommand({
          TransactItems: [
            { Delete: { TableName: table, Key: { group: "open", id: row.id }, ...stillThere } },
            { Put: { TableName: table, Item } },
          ],
        }),
      );
    },
    async remove(row) {
      await db.send(new DeleteCommand({ TableName: table, Key: { group: groupOf(row.status), id: row.id } }));
    },
    async photoRead(id) {
      const found = await db.send(new GetCommand({ TableName: table, Key: { group: "photo", id } }));
      return (found.Item?.items as PhotoItem[] | undefined) ?? null;
    },
    async keepPhotoRead(id, items) {
      const expiresAt = Math.floor(Date.now() / 1000) + ONE_DAY; // DynamoDB deletes it by itself
      await db.send(new PutCommand({ TableName: table, Item: { group: "photo", id, items, expiresAt } }));
    },
  };
}
