// What the bot tells everybody without being asked: what is new, and when it does not work.
import { TEXTS, type Language } from "../lib/texts/index.ts";
import { NEWS } from "../lib/texts/news.ts";
import { forEverybody, type World } from "./people.ts";

type Everybody = Pick<World, "ownerChatId" | "people" | "send">;

/** In both languages for somebody who has not written since the bot learned them. */
async function tell(chat: string, text: (language: Language) => string, { people, send }: Everybody): Promise<void> {
  const { language } = await people.settings(chat);
  const languages: Language[] = language ? [language] : ["vi", "en"];
  await send(chat, languages.map(text).join("\n\n"), { silent: true }); // it can be the middle of the night
}

/** What is new, for everybody who has not heard it. */
export async function tellNews(everybody: Everybody): Promise<void> {
  const { people } = everybody;
  await forEverybody("telling the news", everybody, async (chat) => {
    if ((await people.settings(chat)).newsSeen === NEWS.id) return;
    await tell(chat, (language) => NEWS[language], everybody);
    await people.saveSettings(chat, { newsSeen: NEWS.id });
  });
}

/** A single failed check can be a hiccup that nobody notices. */
const FAILED_CHECKS_IN_AN_OUTAGE = 2;

/** How many checks have failed in a row. */
export type FailedChecks = { read(): Promise<number>; save(count: number): Promise<void> };
/** problem says what is wrong, or null if the bot works. It fails if it could not find out. */
type Watched = { problem(): Promise<string | null>; failedChecks: FailedChecks };

/** One check. Everybody is told when an outage starts and when it is over, once each. */
export async function watch({ problem, failedChecks }: Watched, everybody: Everybody): Promise<void> {
  const tellAll = (event: "started" | "over") =>
    forEverybody("telling about an outage", everybody, (chat) => tell(chat, (language) => TEXTS[language].outage[event], everybody));

  const found = await problem();
  const before = await failedChecks.read();
  if (found === null) {
    if (before >= FAILED_CHECKS_IN_AN_OUTAGE) await tellAll("over");
    if (before > 0) await failedChecks.save(0);
    return;
  }
  console.error("the bot does not work:", found);
  if (before + 1 === FAILED_CHECKS_IN_AN_OUTAGE) await tellAll("started");
  await failedChecks.save(before + 1);
}
