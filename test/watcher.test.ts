// How the watcher understands the agent's answer. A small web server stands in for AWS Lambda.
import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { LambdaClient } from "@aws-sdk/client-lambda";
import { askAgent } from "../agent/watcher.ts";

async function lambdaThat(t: TestContext, answer: RequestListener): Promise<LambdaClient> {
  const server = createServer(answer);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return new LambdaClient({
    endpoint: `http://127.0.0.1:${port}`, region: "local", credentials: { accessKeyId: "local", secretAccessKey: "local" }, maxAttempts: 1,
  });
}

/** AWS names the error in a header. */
const refusal = (status: number, error: string): RequestListener => (_, response) =>
  void response.writeHead(status, { "x-amzn-ErrorType": error }).end(JSON.stringify({ Message: `because of ${error}` }));

test("Watcher: an agent that answers its question works", async (t) => {
  const asked: string[] = [];
  const lambda = await lambdaThat(t, (request, response) => {
    request.on("data", (body) => asked.push(`${request.url} ${body}`));
    request.on("end", () => response.end('{"working":true}'));
  });
  assert.equal(await askAgent("the-agent", lambda), null);
  assert.deepEqual(asked, ['/2015-03-31/functions/the-agent/invocations {"heartbeat":true}']);
});

test("Watcher: an agent that crashes, is gone or never answers does not work", async (t) => {
  const crashing = await lambdaThat(t, (_, response) =>
    void response.writeHead(200, { "X-Amz-Function-Error": "Unhandled" }).end('{"errorMessage":"missing key"}'));
  assert.match((await askAgent("the-agent", crashing))!, /missing key/);
  assert.match((await askAgent("the-agent", await lambdaThat(t, refusal(404, "ResourceNotFoundException"))))!, /ResourceNotFound/);
  assert.match((await askAgent("the-agent", await lambdaThat(t, () => {}), 50))!, /abort/i);
});

test("Watcher: without permission to ask, it fails instead of calling that an outage", async (t) => {
  const lambda = await lambdaThat(t, refusal(403, "AccessDeniedException"));
  await assert.rejects(askAgent("the-agent", lambda), { name: "AccessDeniedException" });
});
