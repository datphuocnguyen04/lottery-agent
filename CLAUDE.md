# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

A private Telegram bot for Vietnamese lottery tickets. The owner sends a photo or types tickets; the bot reads them, checks the prizes and stores the ones worth keeping. It runs on AWS (`ap-southeast-2`), with Gemini reading the photos.

## Commands

```
npm test                                                       # all tests
node --test test/bot.test.ts                                   # one file
node --test --test-name-pattern="Dates are read" test/photos.test.ts   # one test
DYNAMODB_ENDPOINT=http://localhost:8000 node --test test/store.test.ts  # storage tests on amazon/dynamodb-local too
npm run check                                                  # type check
npm run build                                                  # bundle to dist/index.mjs
npm run local                                                  # run without AWS, with settings from .env
docker build --target check .                                  # type check and tests, as CI runs them
```

Node runs the TypeScript directly, without compiling. So imports need the `.ts` ending, and only syntax that can be erased is allowed (no enums, no parameter properties).

## Architecture

```
Telegram → API Gateway → SQS FIFO → Lambda (agent/handler.ts) → Telegram, Gemini, result sites, DynamoDB
EventBridge Scheduler (19:00, 20:00, 21:30 Vietnam time) ─────↗
```

- `lib/`: reading tickets, parsing results, deciding prizes, and `lookup`, which gets its download function passed in. No direct network access.
- `agent/bot.ts`: every conversation. It has no network or clock either; everything comes in through the `Services` type, which is what `test/bot.test.ts` fakes.
- `agent/handler.ts`: the only place that connects `bot.ts` to the real services.
- `agent/local.ts`: the same bot without AWS, for other people to run. It asks Telegram for messages, keeps tickets in a file (`agent/file-store.ts`) and has its own evening clock. It must refuse a bot that already has a webhook, or it would take the live bot away from AWS.
- `infra/template.yaml`: all AWS resources except the code bucket, the deploy role and the three SSM keys.

### Rules that span several files

- **"Pending" is never "lost".** `download` returns `""` on any failure, and `lookup` turns missing, unfinished or conflicting results into `pending`, which is checked again later. A Gemini answer that is cut off is an error, not "no tickets".
- **Results come from two websites** (Minh Ngọc, and xskt.com.vn as page and feed). `mergeDraws` drops draws where they disagree and marks those only one site has. The parsers match each table on its own date, because page titles and feed dates are sometimes wrong.
- **Photo tickets and typed tickets are stored differently.** Photo tickets are held as `confirm` until the owner says "yes", then become `won` or `waiting-photo`, and are deleted if they don't win. Typed tickets are all kept, with their result.
- **What Gemini returns goes through `parseTicketLine`,** so photos pass the same checks as typed text. Unlike typed tickets, a photo without a readable date is refused, not assumed to be today.
- **Send before deleting.** Results are sent to the owner before losing tickets are removed, so a failure can repeat a message but never hide a result.
- **A ticket is saved once, with a quantity** (`ticketId` in `lib/tickets.ts`). Later messages add to it, so every store change must be all-or-nothing and count once: held photo rows are deleted in the same transaction that adds their quantity, and typed messages leave a marker for a day. Rows without a quantity, from before 24/12/2026, count as one.
- **Messages can arrive twice.** Held rows and markers are named after Telegram's `update_id`, and what Gemini read is kept for a day, so a retry saves nothing twice and doesn't pay for the photo again.
- **The place decides the region,** not a typed "XSMT" (`findPlace` in `lib/tickets.ts`). The `region` column in DynamoDB is only for people to read; the code uses `game`.
- **Evening times stand in three places:** `RESULTS_OUT_AT`, `EVENING_TIMES` in `agent/local.ts`, and the schedules in the template.
- **Open and finished tickets have different DynamoDB keys** (`group` = `open` or `done`), so a status change can mean moving the row (`agent/store.ts`).
- **The queue's `MessageGroupId` is Telegram's secret header.** API Gateway copies it there and the handler compares it. Don't change it to a fixed value: that check is what proves a message came from Telegram.
- **The bot token is part of every Telegram address,** so `agent/telegram.ts` never lets an address or a raw fetch error out.
- `MAX_TRIES` in `agent/bot.ts` must equal `maxReceiveCount` in the template, and the queue's `VisibilityTimeout` should stay at least 6 times the Lambda timeout.

## Deploying

Pushing to `main` deploys to the live bot (`.github/workflows/ci-cd.yml`): checks in Docker, build, then an update of the `lottery-agent` stack.

- The repository and its Actions logs are public. Keep the AWS account number, bucket name, chat ID and webhook address out of files and log output.
- CloudFormation works through the role `lottery-agent-deploy`, which mostly covers names starting with `lottery-agent-`. A new resource type may need more permissions there. Neither that role, the code bucket nor GitHub's sign-in role is in the template.
- Code files are named after their content, so a push that doesn't change the bundle or the template deploys nothing.

Invoke the Lambda function directly to test it without messaging the owner:

- `{"setup":"status"}`: is the bot connected here, and do the result sites answer?
- `{"setup":"read","fileId":"..."}`: what Gemini reads in a photo already sent to the bot.
- `{"setup":"connect"}`: points the Telegram bot at this stack. A bot has only one receiver, so this takes it away from any other one.

## Diagrams

The README shows the PNGs in `docs/`. The `.drawio` files are the source; after changing one, export its PNG and SVG again.
