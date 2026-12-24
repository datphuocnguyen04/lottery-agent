// What the bot tells everybody without being asked.
import type { Language } from "../lib/texts/index.ts";
import { NEWS } from "../lib/texts/news.ts";
import { forEverybody, type World } from "./people.ts";

/** Both languages for somebody who has not written since the bot learned them. */
const inLanguage = (texts: Record<Language, string>, language?: Language) =>
  language ? texts[language] : `${texts.vi}\n\n${texts.en}`;

/** What is new, for everybody who has not heard it. Without sound, because an upgrade can come at night. */
export async function tellNews(world: World): Promise<void> {
  await forEverybody("telling the news", world, async (chat) => {
    const { language, newsSeen } = await world.people.settings(chat);
    if (newsSeen === NEWS.id) return;
    await world.send(chat, inLanguage(NEWS, language), { silent: true });
    await world.people.saveSettings(chat, { newsSeen: NEWS.id });
  });
}
