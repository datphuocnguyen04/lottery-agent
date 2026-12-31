# Lottery Agent

[![CI/CD](https://github.com/datphuocnguyen04/lottery-agent/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/datphuocnguyen04/lottery-agent/actions/workflows/ci-cd.yml)

A private Telegram bot for Vietnamese lottery tickets. Send it a photo of one or more tickets and it reads them, checks the prizes and keeps the winners.

- **Photos:** Google Gemini reads every ticket in the picture. Finished draws are checked at once. Photos sent together get one answer.
- **Typed tickets:** one per line, such as `Bến Tre 776550 22/12` or `Mega 8 13 16 33 36 43 20/12`. Or several in one line with commas: `Bến Tre 776550, 776551 22/12`.
- **Quantities:** identical tickets are saved once, with a quantity. In a photo they are counted; when typing, add `x2`. Sending more later adds to the total.
- **Links:** every result names the pages to check it again: Minh Ngọc and xskt.com.vn for the traditional lottery, Minh Ngọc and Vietlott for Mega and Power.
- **Evening check:** tickets waiting for a draw are checked at 19:00, 20:00 and 21:30, Vietnam time.
- **Clean-up:** saved tickets are deleted one month after their draw, wins too. On AWS, backups keep them for up to 35 days longer.
- **Regions:** the place on the ticket decides whether it is XSMN, XSMT or XSMB, and the region is saved with it. `XSMB 47422 22/12` works without a place, because the North has one draw a day.
- **Games:** traditional lottery (North, Central, South), Mega 6/45 and Power 6/55.
- **Other people:** you decide who else may use your bot. Everybody has their own tickets and results.
- **Guide:** Start shows a welcome, and Telegram's Menu button explains photos, typing and results.
- **Languages:** Vietnamese and English. The bot starts in the language of your Telegram app, and `/vi` or `/en` changes it. Everybody has their own.
- **News:** after an upgrade, the bot tells everybody once what is new.
- **Outages:** on AWS, a second small function checks every ten minutes whether the bot works. After two failed checks in a row it tells everybody, and again when the bot is back.

Results come from unofficial websites, and AI can misread a digit. So every result comes with links to check it again: do that before you throw a ticket away.

## Architecture

![AWS architecture](docs/aws-architecture-diagram.png)

[SVG](docs/aws-architecture-diagram.svg) · [editable draw.io file](docs/aws-architecture-diagram.drawio)

1. Telegram sends each message to API Gateway, which puts it in a queue and answers at once.
2. The Lambda function takes each person's messages one at a time, opens the photo and asks Gemini to read it.
3. It compares the tickets with two results websites and replies.
4. After you answer "yes" (or "có"), wins and tickets waiting for a draw are saved in DynamoDB.
5. Every ten minutes a second function, the watcher, asks the first one whether it works. A bot that does not start could not tell anybody itself.

## Let other people use your bot

1. Send them the link to your bot: `https://t.me/` followed by its username.
2. They press Start. The bot tells them that it has asked you.
3. You get a message with their name. Tap `/allow_…` or `/block_…` in it, and the bot tells them if you let them in.

`/people` shows everybody who has asked, and lets you change your mind.

- Nobody sees anybody else's tickets in the bot. But they are all stored in your database, or on your computer, so you could look at them there.
- Their photos are read with your Gemini key. So each of them can send 20 photos a day. Typed tickets have no limit, and you have no limit at all.
- Someone you block gets no more answers or results. Their saved tickets stay, in case you allow them again.

## Run your own bot on your computer

No AWS needed. You need [Docker](https://docs.docker.com/get-started/get-docker/) or Node.js 24.

1. In Telegram, send `/newbot` to @BotFather and copy the bot token.
2. Get a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).
3. Download the project:
   ```
   git clone https://github.com/datphuocnguyen04/lottery-agent.git
   cd lottery-agent
   ```
4. Copy `.env.example` to `.env`, then put the token and the key in it. Keep `.env` private.
5. Start the bot with `docker compose up --build`, or `npm run local` without Docker.
6. Press Start in the chat with your bot. The window shows your chat ID. Put it in `.env` as `OWNER_CHAT_ID`, stop the bot with Ctrl+C and start it again.

The bot works only while it is running. If the computer was off in the evening, tickets are checked the next time it starts. Tickets are kept in the Docker volume `tickets`, or in the folder `data` without Docker, with one file for each person; `docker compose down -v` deletes that volume.

Photos you send go to Google to be read. See Google's terms for how the free and paid Gemini plans use them.

## Develop

Needs Node.js 24.

```
npm ci
npm test          # tests, with fake Telegram, Gemini and database
npm run check     # type check
npm run build     # bundle both functions to dist/
```

Or with only Docker:

```
docker build --target check .                      # type check and tests
docker build --target bundle --output dist .       # bundle both functions
docker build -t lottery-agent .                    # the agent as AWS Lambda runs it
```

## CI/CD

![CI/CD](docs/ci-cd-diagram.png)

[SVG](docs/ci-cd-diagram.svg) · [editable draw.io file](docs/ci-cd-diagram.drawio)

Every push and pull request is tested. A push to `main` that passes is deployed to AWS, and the live bot is checked afterwards. GitHub signs in to AWS with a short-lived token, so no AWS key is stored.

The workflow needs three repository secrets:

| Secret | Value |
|---|---|
| `AWS_DEPLOY_ROLE` | ARN of the role GitHub signs in to |
| `AWS_STACK_ROLE` | ARN of the role CloudFormation uses |
| `CODE_BUCKET` | S3 bucket for the built code |

## First setup in AWS

Only needed to run the bot all day without your own computer.

1. Store three `SecureString` entries in Parameter Store: `/lottery-agent/telegram-bot-token`, `/lottery-agent/gemini-api-key` and `/lottery-agent/webhook-secret` (a long random text of letters and digits).
2. Create the code bucket and the two roles.
3. Create the `lottery-agent` stack from [`infra/template.yaml`](infra/template.yaml). `OwnerChatId` is your own Telegram chat ID.
4. Press Start in the chat with your bot, then invoke the agent's function with `{"setup":"connect"}`. This connects the bot and fills its Menu button.

## License

[MIT](LICENSE)
