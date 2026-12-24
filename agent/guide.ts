// What the bot explains about itself: the welcome, the guide pages and the list behind Telegram's Menu button.
import { RESULTS_OUT_AT } from "../lib/lookup.ts";
import { HELP } from "../lib/tickets.ts";
import type { Telegram } from "./telegram.ts";

type MenuEntry = { command: string; description: string };

export const INTRODUCTION = "👋 Welcome! I check Vietnamese lottery tickets: XSMN, XSMT, XSMB, Mega 6/45 and Power 6/55.";

const HOW_IT_WORKS = [
  "1. Send me a photo of your tickets, or type them.",
  "2. If the draw is over, you hear at once whether you won.",
  `3. If not, I check every evening from ${RESULTS_OUT_AT} and write to you.`,
].join("\n");

const PAGES: Record<string, { title: string; text: string }> = {
  photo: {
    title: "📷 Check tickets with a photo",
    text: [
      "1. Lay the tickets flat, in good light. One photo can show several tickets.",
      "2. Send me the photo. I answer with what I read and what has won.",
      '3. Compare every digit with your tickets. Then reply "yes" to save them, or "no" to drop them.',
      "",
      "I keep only wins and tickets that are still waiting for a draw.",
    ].join("\n"),
  },
  type: { title: "⌨️ Check tickets by typing them", text: HELP },
  results: {
    title: "🕖 When you get results",
    text: [
      "• The draw is over: at once.",
      `• The draw is still to come: I check every evening from ${RESULTS_OUT_AT} and write to you when there is a result.`,
      '• "No result yet" does not mean you lost. I keep checking.',
      "• One month after its draw, a saved ticket is deleted, wins too.",
      "",
      "Results come from unofficial websites, and I can misread a digit. Check a ticket yourself before you throw it away.",
    ].join("\n"),
  },
};

export const GUIDE: MenuEntry[] = Object.entries(PAGES).map(([command, { title }]) => ({ command, description: title }));
export const OWNER_GUIDE: MenuEntry[] = [...GUIDE, { command: "people", description: "👥 Who may use this bot" }];

export function welcome(guide: MenuEntry[], waitingTickets: number): string {
  return [
    INTRODUCTION,
    HOW_IT_WORKS,
    ["Tap to learn more, here or behind the Menu button:", ...guide.map((g) => `/${g.command} ${g.description}`)].join("\n"),
    waitingTickets > 0 ? `🎫 Your tickets waiting for a draw: ${waitingTickets}` : "",
  ].filter(Boolean).join("\n\n");
}

/** The guide page for a message such as "/photo", if there is one. */
export function guidePage(message: string): string | null {
  const page = Object.entries(PAGES).find(([command]) => message === `/${command}`)?.[1];
  return page ? `${page.title}\n\n${page.text}` : null;
}

/** Telegram keeps the menu until it is replaced. The owner's own list goes before the one for everybody. */
export async function setMenu(bot: Pick<Telegram, "call">, ownerChatId: string): Promise<void> {
  const menu = (guide: MenuEntry[]) => [{ command: "help", description: "👋 How to use this bot" }, ...guide];
  await bot.call("setMyCommands", { commands: menu(GUIDE) });
  await bot.call("setMyCommands", { commands: menu(OWNER_GUIDE), scope: { type: "chat", chat_id: ownerChatId } });
}
