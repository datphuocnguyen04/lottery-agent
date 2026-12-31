# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

A private Telegram bot for Vietnamese lottery tickets. People send a photo or type tickets; the bot reads them, checks the prizes and stores the ones worth keeping. The owner decides who else may use it. It runs on AWS (`ap-southeast-2`), with Gemini reading the photos.

## Commands

```
npm test                                                       # all tests
node --test test/bot.test.ts                                   # one file
node --test --test-name-pattern="Dates are read" test/photos.test.ts   # one test
DYNAMODB_ENDPOINT=http://localhost:8000 node --test test/store.test.ts  # storage tests on amazon/dynamodb-local too
npm run check                                                  # type check
npm run build                                                  # bundle both functions to dist/
npm run local                                                  # run without AWS, with settings from .env
docker build --target check .                                  # type check and tests, as CI runs them
```

Node runs the TypeScript directly, without compiling. So imports need the `.ts` ending, and only syntax that can be erased is allowed (no enums, no parameter properties).

## Architecture

```
Telegram → API Gateway → SQS FIFO ⇄ Lambda (agent/handler.ts) → Telegram, Gemini, result sites, DynamoDB
EventBridge Scheduler (19:00, 20:00, 21:30 Vietnam time) ─────↗
EventBridge Scheduler (every 10 minutes) → Lambda (agent/watcher.ts) → asks the agent, tells everybody about an outage
```

- `lib/`: reading tickets, parsing results, deciding prizes, and `lookup`, which gets its download function passed in. No direct network access.
- `lib/texts/`: everything the bot writes, in English (`en.ts`) and Vietnamese (`vi.ts`).
- `agent/bot.ts`: the conversation about tickets with one person. It has no network or clock either; everything comes in through the `Services` type, which is what `test/bot.test.ts` fakes.
- `agent/photos.ts`: collects photos that arrive together and reads them, for one answer.
- `agent/people.ts`: who may use the bot, their language, every message starting with "/", and the `Services` for each person. Everything outside comes in through its `World` type. `agent/guide.ts` puts together the welcome, the guide pages and the Menu button.
- `agent/notices.ts`: what everybody is told without asking: news and outages.
- `agent/queue.ts`: checks that a queued message came from Telegram, and gives each person their own line.
- `agent/handler.ts` and `agent/watcher.ts`: the two Lambda functions, and the only places that connect all of this to AWS. `agent/aws.ts` has what both need.
- `agent/local.ts`: the same bot without AWS, for other people to run. It asks Telegram for messages, answers them one after another, keeps tickets in one file per person (`agent/file-store.ts`) and has its own evening clock. It must refuse a bot that already has a webhook, or it would take the live bot away from AWS.
- `infra/template.yaml`: all AWS resources except the code bucket, the deploy role and the three SSM keys.

### Rules that span several files

- **"Pending" is never "lost".** `download` returns `""` on any failure, and `lookup` turns missing, unfinished or conflicting results into `pending`, which is checked again later. A Gemini answer that is cut off is an error, not "no tickets".
- **Results come from two websites** (Minh Ngọc, and xskt.com.vn as page and feed). `mergeDraws` drops draws where they disagree and marks those only one site has. The parsers match each table on its own date, because page titles and feed dates are sometimes wrong.
- **Photo tickets and typed tickets are stored differently.** Photo tickets are held as `confirm` until the person says "yes", then become `won` or `waiting-photo`, and are deleted if they don't win. Typed tickets are all kept, with their result, and so are photo copies of a ticket that is typed as well.
- **No text for people outside `lib/texts/`.** Both files must have every text: the type check finds a missing one, `test/texts.test.ts` a forgotten translation. Code that reads tickets or decides prizes knows no language. It returns a key of the texts or a `Say`, and the text is picked when it is sent.
- **Each person has their own language:** the one of their Telegram app at first, then what they choose with `/vi` or `/en`. Questions to the owner are in the owner's language. The Menu button is per person too, and is replaced before the new language is saved, so a retry repeats both.
- **A change that people notice needs a new `NEWS`** (`lib/texts/news.ts`): a new id and a text in both languages. After the deploy everybody is told once. With the old id nobody is told anything.
- **The watcher asks the agent `{"heartbeat":true}` every ten minutes.** Two failures in a row are an outage: everybody is told once, and once more when it is over. A watcher that cannot find out, such as without permission to ask, must fail and tell nobody. Keep the heartbeat cheap: no result pages, no Gemini. Asking more often would use up the 20,000 keys a month that AWS decrypts for free.
- **What Gemini returns goes through `parseTicketLine`,** so photos pass the same checks as typed text. Unlike typed tickets, a photo without a readable date is refused, not assumed to be today.
- **Send before deleting.** Results are sent to the person before losing tickets are removed, so a failure can repeat a message but never hide a result. The same goes for a ticket sent again while an earlier copy is still open: one report counts all copies, and only then are the earlier ones closed, so the evening check does not repeat it. For the same reason, "yes" sends a result it has just found before it saves anything.
- **A ticket is saved once, with a quantity** (`ticketId` in `lib/tickets.ts`). Later messages add to it, so every store change must be all-or-nothing and count once: held photo rows are deleted in the same transaction that adds their quantity, and typed messages leave a marker for a day. Only holding more than 100 photo rows takes several transactions; a retry replaces the same rows. Rows without a quantity, from before 24/12/2026, count as one.
- **Messages can arrive twice.** Held rows and markers are named after Telegram's `update_id`, and what Gemini read is kept for a day, so a retry saves nothing twice and doesn't pay for the photo again.
- **Photos that arrive together get one answer** (`agent/photos.ts`). Telegram sends an album as separate messages and never says how many. So each photo is noted (`arrived`) before it is handed to its person's line. The first one waits until no more arrive, marks them all with its own id, and answers for them; the others find that mark and stay silent. Mark before answering, and keep the mark on a retry. A photo that nobody marked must always get its own answer.
- **One unreadable photo must not hide the others.** All are tried again first; only on the last try (`isLastTry`) are the others answered without it. Reading and waiting have a time limit well below the Lambda timeout, because a run that AWS stops tells nobody anything.
- **The place decides the region,** not a typed "XSMT" (`findPlace` in `lib/tickets.ts`). The `region` column in DynamoDB is only for people to read; the code uses `game`.
- **Evening times stand in three places:** `RESULTS_OUT_AT`, `EVENING_TIMES` in `agent/local.ts`, and the schedules in the template.
- **Open and finished tickets have different DynamoDB keys** (`group` = `open` or `done`), so a status change can mean moving the row (`agent/store.ts`).
- **Saved tickets are deleted one month after their draw,** wins too (`keepUntil` in `lib/tickets.ts`). In DynamoDB that is the `expiresAt` field, so every write of a ticket must set it; AWS then needs up to a few days. The file store leaves old tickets out when it reads the file.
- **Each person has their own part of the table.** `group` starts with their chat ID (`123#open`), except for the owner, whose tickets were there first (`open`). The chat ID must always come from Telegram's message, never from text that somebody typed. The group `people` holds everybody who has asked to use the bot, and `settings` the language and the last news of each of them and of the owner, who is not in `people`. `watcher` counts the failed checks.
- **The owner is asked before a newcomer is saved.** The other way round, a failure in between would leave them waiting for an answer that nobody was asked for.
- **Guests have a daily photo limit** (`GUEST_PHOTOS_A_DAY`), because the owner pays for reading photos. A photo is counted before Gemini gets it, and by its message, so a retry counts once.
- **The queue's `MessageGroupId` is Telegram's secret header.** API Gateway copies it there and `agent/queue.ts` compares it. Don't change it to a fixed value: that check is what proves a message came from Telegram.
- **Each person has their own line in the queue,** so a message that fails holds up only its sender. Telegram's messages arrive in one group and are handed on to the group `secret.chatID`, in a new wrapper because the queue drops a second message with the same body. Messages in a person's group must never be queued again. The evening check is one queued task per person too.
- **The bot token is part of every Telegram address,** so `agent/telegram.ts` never lets an address or a raw fetch error out.
- `MAX_TRIES` in `agent/people.ts` must equal `maxReceiveCount` in the template, and the queue's `VisibilityTimeout` should stay at least 6 times the Lambda timeout.

## Branches

- One branch at a time. Start the next one from `main` only after the last one is merged.
- Related changes share one branch and one pull request. Fixes to an open pull request go on its branch.
- Merge only with the owner's OK, because `main` is the live bot. Do not delete a branch after its merge, neither on GitHub nor here.
- Keep branches simple: a short, plain name and one topic each.

## Deploying

Pushing to `main` deploys to the live bot (`.github/workflows/ci-cd.yml`): checks in Docker, build, then an update of the `lottery-agent` stack.

- The repository and its Actions logs are public. Keep the AWS account number, bucket name, chat ID and webhook address out of files and log output.
- CloudFormation works through the role `lottery-agent-deploy`, which mostly covers names starting with `lottery-agent-`. A new resource type may need more permissions there. Neither that role, the code bucket nor GitHub's sign-in role is in the template.
- Code files are named after their content, so a push that doesn't change the bundle or the template deploys nothing.

Invoke the agent's Lambda function directly to test it without messaging anybody:

- `{"setup":"status"}`: is the bot connected here, and do the result sites answer?
- `{"heartbeat":true}`: what the watcher asks. It fails if messages do not arrive here or cannot be answered.
- `{"setup":"read","fileId":"..."}`: what Gemini reads in a photo already sent to the bot.
- `{"setup":"upgraded"}`: fills Telegram's Menu buttons, tells everybody the news they have not heard, then answers like `status`. Every deploy does this.
- `{"setup":"connect"}`: points the Telegram bot at this stack and fills the Menu buttons. A bot has only one receiver, so this takes it away from any other one.

## Undoing a change

- **Code:** revert the merge in a new pull request. Its merge deploys the earlier version. Undo the newest merge first, because an older one can conflict with the merges after it.
- **Tickets:** a revert doesn't bring back rows that were changed or deleted. The table can be restored to any second of the last 35 days, but only into a new table. The owner has to start that, in the DynamoDB console or with `aws dynamodb restore-table-to-point-in-time`, because AWS refuses the sign-in of the AWS MCP tools for it. Copy the missing rows from there into the live table, which belongs to the stack, then delete the new one.

## Diagrams

The README shows the PNGs in `docs/`. The `.drawio` files are the source; after changing one, export its PNG and SVG again.
