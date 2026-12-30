import { t } from "./i18n";
import { BRANCH_TIMEZONE_IDS, CUSTOM_TIMEZONE_OPTION } from "./timezone";

/** 时区下拉的展示名。IANA id 本身不翻译。 */
export function timezoneOptionLabel(id: string): string {
  switch (id) {
    case "Asia/Shanghai":
      return t("中国北京时间");
    case "Asia/Hong_Kong":
      return t("中国 · 香港");
    case "Asia/Taipei":
      return t("中国 · 台北");
    case "Asia/Tokyo":
      return t("日本 · 东京");
    case "Asia/Seoul":
      return t("韩国 · 首尔");
    case "Asia/Singapore":
      return t("新加坡");
    case "Asia/Bangkok":
      return t("泰国 · 曼谷");
    case "Asia/Ho_Chi_Minh":
      return t("越南 · 胡志明市");
    case "Asia/Jakarta":
      return t("印尼 · 雅加达");
    case "Asia/Kuala_Lumpur":
      return t("马来西亚 · 吉隆坡");
    case "Asia/Manila":
      return t("菲律宾 · 马尼拉");
    case "Asia/Kolkata":
      return t("印度 · 加尔各答");
    case "Asia/Dubai":
      return t("阿联酋 · 迪拜");
    case "Europe/London":
      return t("英国 · 伦敦");
    case "Europe/Paris":
      return t("法国 · 巴黎");
    case "Europe/Berlin":
      return t("德国 · 柏林");
    case "Europe/Rome":
      return t("意大利 · 罗马");
    case "Europe/Madrid":
      return t("西班牙 · 马德里");
    case "Europe/Moscow":
      return t("俄罗斯 · 莫斯科");
    case "America/New_York":
      return t("美国 · 纽约");
    case "America/Chicago":
      return t("美国 · 芝加哥");
    case "America/Denver":
      return t("美国 · 丹佛");
    case "America/Los_Angeles":
      return t("美国 · 洛杉矶");
    case "America/Toronto":
      return t("加拿大 · 多伦多");
    case "America/Vancouver":
      return t("加拿大 · 温哥华");
    case "America/Mexico_City":
      return t("墨西哥 · 墨西哥城");
    case "America/Sao_Paulo":
      return t("巴西 · 圣保罗");
    case "Australia/Sydney":
      return t("澳大利亚 · 悉尼");
    case "Australia/Melbourne":
      return t("澳大利亚 · 墨尔本");
    case "Pacific/Auckland":
      return t("新西兰 · 奥克兰");
    case "Africa/Johannesburg":
      return t("南非 · 约翰内斯堡");
    case "Africa/Cairo":
      return t("埃及 · 开罗");
    case "Europe/Istanbul":
      return t("土耳其 · 伊斯坦布尔");
    case "UTC":
      return t("协调世界时 UTC");
    case CUSTOM_TIMEZONE_OPTION:
      return t("其他时区（IANA）");
    default:
      return id;
  }
}

export function branchTimezoneSelectOptions(): Array<{ id: string; label: string }> {
  return [
    ...BRANCH_TIMEZONE_IDS.map((id) => ({ id, label: timezoneOptionLabel(id) })),
    { id: CUSTOM_TIMEZONE_OPTION, label: timezoneOptionLabel(CUSTOM_TIMEZONE_OPTION) },
  ];
}
