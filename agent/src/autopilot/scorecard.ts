// Weekly KPI-movement scorecard (autopilot v4): is each business actually moving, week over week?
//
// The measure step (kpi.ts) files a "KPI snapshot <Company> <YYYY-MM-DD> <HH:MM>" document in the company MIND every cycle. Once a week
// (Monday 07:00 in the company's time zone, routine "Weekly KPI scorecard") this step reads those documents and compares, KPI by KPI, the
// newest snapshot with the newest one at least 6 days older (a week of cycles): up, down or flat, with both numbers, the change and the source. When no
// snapshot is a week old yet (the measure step went live Nov 30 2026) it compares with the oldest one and says so: "first week, baseline".
// The result is filed as "KPI scorecard <Company> week of <Monday>" in the company MIND. Read-only: the only write is that document.

export interface SnapRow { label: string; value: number | null; display: string; target: string; status: string; source: string }
export interface Snap { title: string; id: string; at: string /* "YYYY-MM-DD HH:MM" local */; rows: SnapRow[] }
export type Direction = "up" | "down" | "flat" | "new" | "not read";
export interface MoveRow { label: string; was: string; now: string; wasValue: number | null; nowValue: number | null; change: string; direction: Direction; reading: "better" | "worse" | "same" | "n/a"; target: string; status: string; source: string }
export interface Scorecard { company: string; week: string; latest: Snap; base?: Snap; firstWeek: boolean; rows: MoveRow[] }

const DAY = 86_400_000;
/** A snapshot this much older than the newest one counts as "last week" (cycles drift by minutes; the cadence is 3 a day). */
export const WEEK_MIN_DAYS = 6;
/** KPIs where a smaller number is the better one. */
const LOWER_IS_BETTER = /owner decisions|decisions waiting|errors?|incidents?|cost|latency|response time/i;

/** "KPI snapshot HookAndHalf 2026-12-02 08:00" -> "2026-12-02 08:00" for that company, else undefined. */
export function snapStamp(title: string, company: string): string | undefined {
  const m = /^KPI snapshot (.+?) (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(title.trim());
  if (!m || m[1].trim().toLowerCase() !== company.trim().toLowerCase()) return undefined;
  return `${m[2]} ${m[3]}`;
}

/** The number a KPI cell carries: the first number in it ("7.9/10 over 18 graded" -> 7.9, "8 (was 6)" -> 8); none -> null. */
export function cellValue(display: string): number | null {
  const d = display.replace(/\(was [^)]*\)/gi, "");
  if (/^\s*(nothing|not read|n\/a|-)/i.test(d)) return null;
  const m = /-?\d+(?:\.\d+)?/.exec(d.replace(/,(?=\d{3}\b)/g, ""));
  return m ? Number(m[0]) : null;
}

/** The KPI table of a snapshot document. */
export function parseSnapshot(content: string): SnapRow[] {
  const out: SnapRow[] = [];
  for (const line of content.split("\n")) {
    const l = line.trim();
    if (!l.startsWith("|") || /^\|\s*-/.test(l) || /^\|\s*KPI\s*\|/i.test(l)) continue;
    const c = l.split("|").slice(1, -1).map((x) => x.trim());
    if (c.length < 5) continue;
    const display = c[1].replace(/\s*\(was [^)]*\)\s*$/i, "").trim();
    out.push({ label: c[0], value: cellValue(display), display, target: c[2], status: c[3], source: c[4] });
  }
  return out;
}

const round = (n: number): number => Math.round(n * 100) / 100;

/** One KPI, week over week. */
export function moveRow(now: SnapRow, was: SnapRow | undefined): MoveRow {
  const base = { label: now.label, now: now.display, nowValue: now.value, target: now.target, status: now.status, source: now.source };
  if (!was) return { ...base, was: "-", wasValue: null, change: "new this week", direction: "new", reading: "n/a" };
  if (now.value === null || was.value === null) return { ...base, was: was.display, wasValue: was.value, change: "-", direction: "not read", reading: "n/a" };
  const delta = round(now.value - was.value);
  const direction: Direction = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  const lower = LOWER_IS_BETTER.test(now.label);
  const reading = direction === "flat" ? "same" : (direction === "up") !== lower ? "better" : "worse";
  const pct = was.value !== 0 ? ` (${delta > 0 ? "+" : ""}${Math.round((delta / Math.abs(was.value)) * 100)}%)` : "";
  return { ...base, was: was.display, wasValue: was.value, change: `${delta > 0 ? "+" : ""}${delta}${pct}`, direction, reading };
}

/** Local "YYYY-MM-DD HH:MM" stamps as comparable minutes (the zone is the company's; both sides share it). */
const minutes = (s: string): number => Date.parse(`${s.replace(" ", "T")}:00Z`) / 60_000;

/**
 * The scorecard from the company's snapshots: newest vs the newest one at least WEEK_MIN_DAYS older; with none that old, vs the oldest
 * ("first week, baseline"). Undefined when there is no snapshot at all.
 */
export function buildScorecard(company: string, week: string, snaps: Snap[]): Scorecard | undefined {
  const s = snaps.filter((x) => x.rows.length).sort((a, b) => a.at.localeCompare(b.at));
  if (!s.length) return undefined;
  const latest = s[s.length - 1];
  const weekAgo = minutes(latest.at) - WEEK_MIN_DAYS * DAY / 60_000;
  const older = s.filter((x) => minutes(x.at) <= weekAgo);
  const firstWeek = !older.length;
  const base = firstWeek ? (s.length > 1 ? s[0] : undefined) : older[older.length - 1];
  const was = new Map((base?.rows ?? []).map((r) => [r.label.toLowerCase(), r]));
  const rows = latest.rows.map((r) => moveRow(r, base ? was.get(r.label.toLowerCase()) : undefined));
  return { company, week, latest, base, firstWeek, rows };
}

/** The Monday (YYYY-MM-DD) of the week a local date falls in. */
export function mondayOf(date: string): string {
  const t = Date.parse(`${date}T12:00:00Z`);
  const dow = (new Date(t).getUTCDay() + 6) % 7;   // Monday 0
  return new Date(t - dow * DAY).toISOString().slice(0, 10);
}

const ARROW: Record<Direction, string> = { up: "up", down: "down", flat: "flat", new: "new", "not read": "not read" };

export function scorecardTitle(company: string, week: string): string { return `KPI scorecard ${company} week of ${week}`; }

/** The weekly scorecard document. */
export function scorecardDoc(sc: Scorecard): string {
  const span = sc.base ? `${sc.base.at} (snapshot ${sc.base.id}) to ${sc.latest.at} (snapshot ${sc.latest.id})` : `${sc.latest.at} (snapshot ${sc.latest.id}) only`;
  const better = sc.rows.filter((r) => r.reading === "better").length;
  const worse = sc.rows.filter((r) => r.reading === "worse").length;
  const same = sc.rows.filter((r) => r.reading === "same").length;
  return [
    `# KPI scorecard - ${sc.company} - week of ${sc.week}`,
    sc.firstWeek
      ? `**First week, baseline.** The KPI snapshots started on ${(sc.base ?? sc.latest).at.slice(0, 10)}, so no snapshot is a full week old yet. This compares the newest snapshot with the oldest one (${span}); the first true week-over-week comparison comes next Monday.`
      : `Week over week: ${span}.`,
    `Summary: ${better} better, ${worse} worse, ${same} flat, ${sc.rows.length - better - worse - same} new or not read.`,
    "## KPI movement",
    "| KPI | Was | Now | Change | Direction | Reading | Target | Status now | Source |",
    "|---|---|---|---|---|---|---|---|---|",
    ...sc.rows.map((r) => `| ${r.label} | ${r.was.replace(/\|/g, "/")} | ${r.now.replace(/\|/g, "/")} | ${r.change} | ${ARROW[r.direction]} | ${r.reading} | ${r.target} | ${r.status} | ${r.source.replace(/\|/g, "/")} |`),
    "Reading: for owner decisions waiting, down is better; for every other KPI, up is better. Numbers are the first figure of each snapshot cell; the source column is where the measure step read it (read-only).",
    "Business numbers with no read-only source yet (signups, revenue, traffic) are not in the snapshots, so they are not here either; they stay in the owner's setup ask.",
  ].join("\n\n");
}

/** One line per company for the owner's roll-up. */
export function rollupLine(sc: Scorecard, docId?: string): string {
  const moved = sc.rows.filter((r) => r.direction === "up" || r.direction === "down").map((r) => `${r.label} ${r.direction} ${r.wasValue}→${r.nowValue} (${r.reading})`);
  return `- **${sc.company}**${sc.firstWeek ? " (first week, baseline)" : ""}: ${moved.length ? moved.join("; ") : "no KPI moved"}${docId ? ` · doc ${docId}` : ""}`;
}
