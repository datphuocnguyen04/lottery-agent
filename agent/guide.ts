// What the bot explains about itself: the welcome, the guide pages and the list behind Telegram's Menu button.
import type { Texts } from "../lib/texts/index.ts";
import type { ExampleDates } from "../lib/tickets.ts";

export type MenuEntry = { command: string; description: string };
/** Only the owner sees the command that shows who may use the bot. */
type Reader = { isOwner: boolean };

function guideFor({ guide }: Texts, { isOwner }: Reader): MenuEntry[] {
  const pages = Object.entries(guide.pages).map(([command, { title }]) => ({ command, description: title }));
  return [...pages, ...(isOwner ? [{ command: "people", description: guide.people }] : []), guide.otherLanguage];
}

const commandLine = ({ command, description }: MenuEntry) => `/${command} ${description}`;
/** Leads whoever cannot read a text to the other language. */
export const otherLanguageLine = ({ guide }: Texts) => commandLine(guide.otherLanguage);

export function welcome(texts: Texts, { isOwner, waitingTickets }: Reader & { waitingTickets: number }): string {
  const { introduction, howItWorks, learnMore, waitingTickets: count } = texts.guide;
  return [
    introduction,
    howItWorks,
    [learnMore, ...guideFor(texts, { isOwner }).map(commandLine)].join("\n"),
    waitingTickets > 0 ? count(waitingTickets) : "",
  ].filter(Boolean).join("\n\n");
}

/** The guide page for a message such as "/photo", if there is one. */
export function guidePage(message: string, { guide }: Texts, dates: ExampleDates): string | null {
  const page = Object.entries(guide.pages).find(([command]) => message === `/${command}`)?.[1];
  if (!page) return null;
  const text = typeof page.text === "string" ? page.text : page.text(dates);
  return `${page.title}\n\n${text}`;
}

export const menuFor = (texts: Texts, reader: Reader): MenuEntry[] => [
  { command: "help", description: texts.guide.help }, ...guideFor(texts, reader),
];
