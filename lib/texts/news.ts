// What the bot tells everybody once after an upgrade.
import type { Language } from "./index.ts";

/**
 * Replace this for every change that people notice, with a new id. After the next deploy, everybody who has not
 * seen that id is told. A change that nobody notices leaves it as it is, and nobody is told anything.
 */
export const NEWS: { id: string } & Record<Language, string> = {
  id: "2026-12-31 one answer for several photos",
  en: [
    "🆕 The bot has been upgraded:",
    "• If you send several photos at once, you now get one answer for all of them.",
  ].join("\n"),
  vi: [
    "🆕 Bot vừa được nâng cấp:",
    "• Nếu bạn gửi nhiều ảnh cùng lúc, giờ bạn chỉ nhận một câu trả lời cho tất cả.",
  ].join("\n"),
};
