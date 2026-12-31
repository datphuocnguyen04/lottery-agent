// What the bot tells everybody once after an upgrade.
import type { Language } from "./index.ts";

/**
 * Replace this for every change that people notice, with a new id. After the next deploy, everybody who has not
 * seen that id is told. A change that nobody notices leaves it as it is, and nobody is told anything.
 */
export const NEWS: { id: string } & Record<Language, string> = {
  id: "2026-12-31 vietlott photos",
  en: [
    "🆕 The bot has been upgraded:",
    "• It now reads photos of Mega 6/45 and Power 6/55 tickets that print the year with two digits, such as 31/12/26.",
    "• If it refused your photo because of the draw date, please send it again.",
  ].join("\n"),
  vi: [
    "🆕 Bot vừa được nâng cấp:",
    "• Bot đã đọc được ảnh vé Mega 6/45 và Power 6/55 in năm bằng hai chữ số, như 31/12/26.",
    "• Nếu bot từng từ chối ảnh của bạn vì ngày xổ, hãy gửi lại ảnh đó.",
  ].join("\n"),
};
