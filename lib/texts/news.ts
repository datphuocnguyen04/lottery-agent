// What the bot tells everybody once after an upgrade.
import type { Language } from "./index.ts";

/**
 * Replace this for every change that people notice, with a new id. After the next deploy, everybody who has not
 * seen that id is told. A change that nobody notices leaves it as it is, and nobody is told anything.
 */
export const NEWS: { id: string } & Record<Language, string> = {
  id: "2026-12-25 languages",
  en: [
    "🆕 The bot has been upgraded:",
    "• It speaks Vietnamese and English. Tap /vi or /en to change the language.",
    "• Every result comes with links, so you can check your tickets again yourself.",
    "• If the bot stops working, it tells you, and also when it works again.",
  ].join("\n"),
  vi: [
    "🆕 Bot vừa được nâng cấp:",
    "• Bot nói tiếng Việt và tiếng Anh. Bấm /vi hoặc /en để đổi ngôn ngữ.",
    "• Kết quả nào cũng kèm đường dẫn để bạn tự dò lại vé.",
    "• Nếu bot gặp sự cố, bạn sẽ được báo, và cả khi bot hoạt động trở lại.",
  ].join("\n"),
};
