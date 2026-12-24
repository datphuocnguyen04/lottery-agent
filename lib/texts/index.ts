// The languages of the bot. Tickets, results and prizes are handled without one: a text is picked only when it is sent.
import { en } from "./en.ts";
import { vi } from "./vi.ts";

export type Language = "vi" | "en";
export type Texts = typeof en;
/** A text in the language of whoever will read it. */
export type Say = (texts: Texts) => string;

export const TEXTS: Record<Language, Texts> = { vi, en };

/** Telegram names the language of a person's app like "vi" or "en-GB". */
export const languageOfApp = (code = ""): Language => (/^vi\b/i.test(code) ? "vi" : "en");
