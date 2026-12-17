export interface TimezoneOption {
  value: string;
  label: string;
  short: string;
}

/**
 * Full TradingView-parity world timezone list ordered west-to-east by UTC offset.
 */
export const TRADINGVIEW_TIMEZONES: ReadonlyArray<TimezoneOption> = [
  { value: "UTC", label: "UTC", short: "UTC" },
  { value: "local", label: "Exchange / Local", short: "Local" },
  { value: "Pacific/Honolulu", label: "(UTC-10) Honolulu", short: "UTC-10" },
  { value: "America/Anchorage", label: "(UTC-9) Anchorage", short: "UTC-9" },
  { value: "America/Los_Angeles", label: "(UTC-8) Los Angeles", short: "UTC-8" },
  { value: "America/Vancouver", label: "(UTC-8) Vancouver", short: "UTC-8" },
  { value: "America/Denver", label: "(UTC-7) Denver", short: "UTC-7" },
  { value: "America/Phoenix", label: "(UTC-7) Phoenix", short: "UTC-7" },
  { value: "America/Chicago", label: "(UTC-6) Chicago", short: "UTC-6" },
  { value: "America/Mexico_City", label: "(UTC-6) Mexico City", short: "UTC-6" },
  { value: "America/New_York", label: "(UTC-5) New York", short: "UTC-5" },
  { value: "America/Toronto", label: "(UTC-5) Toronto", short: "UTC-5" },
  { value: "America/Bogota", label: "(UTC-5) Bogota", short: "UTC-5" },
  { value: "America/Lima", label: "(UTC-5) Lima", short: "UTC-5" },
  { value: "America/Halifax", label: "(UTC-4) Halifax", short: "UTC-4" },
  { value: "America/Sao_Paulo", label: "(UTC-3) Sao Paulo", short: "UTC-3" },
  { value: "America/Argentina/Buenos_Aires", label: "(UTC-3) Buenos Aires", short: "UTC-3" },
  { value: "Europe/London", label: "(UTC+0) London", short: "UTC+0" },
  { value: "Europe/Dublin", label: "(UTC+0) Dublin", short: "UTC+0" },
  { value: "Europe/Lisbon", label: "(UTC+0) Lisbon", short: "UTC+0" },
  { value: "Europe/Berlin", label: "(UTC+1) Berlin / Frankfurt", short: "UTC+1" },
  { value: "Europe/Paris", label: "(UTC+1) Paris", short: "UTC+1" },
  { value: "Europe/Zurich", label: "(UTC+1) Zurich", short: "UTC+1" },
  { value: "Europe/Madrid", label: "(UTC+1) Madrid", short: "UTC+1" },
  { value: "Europe/Rome", label: "(UTC+1) Rome", short: "UTC+1" },
  { value: "Africa/Johannesburg", label: "(UTC+2) Johannesburg", short: "UTC+2" },
  { value: "Europe/Athens", label: "(UTC+2) Athens", short: "UTC+2" },
  { value: "Europe/Istanbul", label: "(UTC+3) Istanbul", short: "UTC+3" },
  { value: "Asia/Riyadh", label: "(UTC+3) Riyadh", short: "UTC+3" },
  { value: "Asia/Dubai", label: "(UTC+4) Dubai", short: "UTC+4" },
  { value: "Asia/Karachi", label: "(UTC+5) Karachi", short: "UTC+5" },
  { value: "Asia/Kolkata", label: "(UTC+5:30) Kolkata", short: "UTC+5:30" },
  { value: "Asia/Yangon", label: "(UTC+6:30) Yangon", short: "UTC+6:30" },
  { value: "Asia/Bangkok", label: "(UTC+7) Bangkok", short: "UTC+7" },
  { value: "Asia/Jakarta", label: "(UTC+7) Jakarta", short: "UTC+7" },
  { value: "Asia/Ho_Chi_Minh", label: "(UTC+7) Ho Chi Minh", short: "UTC+7" },
  { value: "Asia/Singapore", label: "(UTC+8) Singapore", short: "UTC+8" },
  { value: "Asia/Hong_Kong", label: "(UTC+8) Hong Kong", short: "UTC+8" },
  { value: "Asia/Shanghai", label: "(UTC+8) Shanghai", short: "UTC+8" },
  { value: "Asia/Taipei", label: "(UTC+8) Taipei", short: "UTC+8" },
  { value: "Asia/Tokyo", label: "(UTC+9) Tokyo", short: "UTC+9" },
  { value: "Asia/Seoul", label: "(UTC+9) Seoul", short: "UTC+9" },
  { value: "Australia/Sydney", label: "(UTC+10) Sydney", short: "UTC+10" },
  { value: "Pacific/Auckland", label: "(UTC+13) Auckland", short: "UTC+13" },
];

export function getTimezoneShortLabel(tz: string): string {
  const found = TRADINGVIEW_TIMEZONES.find((z) => z.value === tz);
  return found ? found.short : tz || "Local";
}
