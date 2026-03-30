
export function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj));
}

export function sanitizeTeacherId(id: string): string {
  return String(id || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9\-_.]/g, "");
}

export function uid(prefix: string = "id"): string {
  return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now().toString(16)}`;
}

export function formatISODate(d: Date | string): string {
  const dt = new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function dayNameFromISO(iso: string): string {
  const dt = new Date(`${iso}T00:00:00`);
  return dt.toLocaleDateString(undefined, { weekday: "long" });
}

export function weekdayIndexFromISO(iso: string): number {
  const dt = new Date(`${iso}T00:00:00`);
  return dt.getDay(); // 0=Sun..6=Sat
}

export function nowLocalTimeHHMM(): string {
  const dt = new Date();
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function diffDaysISO(aISO: string, bISO: string): number {
  const a = new Date(`${aISO}T00:00:00`).getTime();
  const b = new Date(`${bISO}T00:00:00`).getTime();
  return Math.floor((b - a) / (24 * 60 * 60 * 1000));
}

export function vibrate(ms: number = 60): void {
  try { if (navigator.vibrate) navigator.vibrate(ms); } catch {}
}

export async function sha256(text: string): Promise<string> {
  const enc = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function clampInt(n: any, min: number, max: number): number {
  const v = parseInt(n, 10);
  if (isNaN(v)) return min;
  return Math.min(max, Math.max(min, v));
}
