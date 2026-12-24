// Where AWS starts the watcher, every ten minutes. It is a function of its own, because an agent that does not
// start cannot tell anybody about it.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { env, readKeys } from "./aws.ts";
import { watch } from "./notices.ts";
import { dynamoFailedChecks, dynamoPeople } from "./store.ts";
import { telegram } from "./telegram.ts";

const LONGEST_WAIT = 60_000;
const lambda = new LambdaClient({});
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

/** What is wrong with the agent, or null if it works. */
export async function askAgent(agent: string, client: LambdaClient, longestWait = LONGEST_WAIT): Promise<string | null> {
  const question = new InvokeCommand({ FunctionName: agent, Payload: JSON.stringify({ heartbeat: true }) });
  try {
    const { FunctionError, Payload } = await client.send(question, { abortSignal: AbortSignal.timeout(longestWait) });
    return FunctionError ? (Payload?.transformToString() ?? FunctionError) : null;
  } catch (error) {
    // Then the watcher lacks a permission, and that is no reason to alarm everybody.
    if ((error as Error).name === "AccessDeniedException") throw error;
    return (error as Error).message;
  }
}

export async function handler(): Promise<void> {
  const table = env("TABLE_NAME");
  const agent = env("AGENT_NAME");
  await watch({ problem: () => askAgent(agent, lambda), failedChecks: dynamoFailedChecks(table, db) }, {
    ownerChatId: env("OWNER_CHAT_ID"),
    people: dynamoPeople(table, db),
    async send(chat, text, options) {
      // Read only when there is something to say: AWS decrypts a key 20,000 times a month for free.
      const { "telegram-bot-token": token } = await readKeys("telegram-bot-token");
      await telegram(token).send(chat, text, options);
    },
  });
}
