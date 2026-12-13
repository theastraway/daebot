// Built-in workflow templates: common jobs a user can start from ("use the daily briefing template", or "Use this" in Workspace >
// Workflows). Each is a complete, valid workflow (test/workflows/model.test.ts parses every one) built only from the node types in
// model.ts. None of them sends, posts, pays or deletes as shipped, except social-post-draft, whose post step waits for the user's own
// approval; a test run never does an outward step (it shows what it would do).
//
// TEMPLATE_META says, for the Workspace's template cards: a plain title, what it does, which of the user's apps it needs, the few
// settings to ask for on "Use this" (applyInputs fills them in), and a sample body for a test run of a webhook template.
import type { WorkflowDef } from "./model.ts";

export const TEMPLATES: WorkflowDef[] = [
  {
    name: "daily-briefing",
    description: "Every weekday at 7:30, read today's calendar, your unread mail and the tasks you are working on, and have MIND write your morning briefing: what matters most, your schedule with prep, the replies due today. Saved to MIND.",
    trigger: { type: "schedule", cron: "30 7 * * 1-5", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "cal", type: "mind_life", name: "Today's calendar", params: { action: "calendar", args: { start_date: "{{today}}", end_date: "{{today}}" } } },
      { id: "inbox", type: "mind_email", name: "Unread mail", params: { action: "inbox", args: { top: 15, unread_only: true } } },
      { id: "tasks", type: "mind_life", name: "Tasks in progress", params: { action: "list", args: { status: "action", include_completed: false, limit: 20 } } },
      { id: "cal_l", type: "text", name: "Events", params: { template: "Calendar today:", list: "{{cal.json.events}}", item: "- {{item.start_time}} to {{item.end_time}}: {{item.title}}", empty: "No events today." } },
      { id: "mail_l", type: "text", name: "Mail", params: { template: "Unread mail:", list: "{{inbox.json.messages}}", item: "- {{item.from_name}} <{{item.from_email}}>: {{item.subject}} — {{item.preview}}", max: 15, empty: "No unread mail." } },
      { id: "task_l", type: "text", name: "Tasks", params: { template: "Tasks in progress:", list: "{{tasks.json.items}}", item: "- {{item.title}} (priority {{item.priority}})", empty: "No tasks in progress." } },
      { id: "brief", type: "mind_query", name: "Write the briefing", params: { mode: "mix", query: "My day, {{today}}.\n\n{{cal_l.text}}\n\n{{mail_l.text}}\n\n{{task_l.text}}", instructions: "Write my morning briefing for today in four short parts: 1) the three things that matter most today and why, 2) my schedule with one line of prep for each meeting, 3) the emails that need a reply today (who and what about), 4) one risk to watch. Plain sentences, no filler." } },
      { id: "save", type: "mind_remember", name: "Save to MIND", params: { type: "entry", title: "Daily briefing {{today}}", content: "{{brief.text}}", tags: ["daily-briefing"] } },
    ],
    edges: [
      { from: "start", to: "cal" }, { from: "start", to: "inbox" }, { from: "start", to: "tasks" },
      { from: "cal", to: "cal_l" }, { from: "inbox", to: "mail_l" }, { from: "tasks", to: "task_l" },
      { from: "cal_l", to: "brief" }, { from: "mail_l", to: "brief" }, { from: "task_l", to: "brief" }, { from: "brief", to: "save" },
    ],
  },
  {
    name: "meeting-prep",
    description: "Every weekday at 7:00, look at today's meetings and have MIND write a prep sheet for each one: who it is with, what you know about them, open items and talking points. Saved to MIND as a document.",
    trigger: { type: "schedule", cron: "0 7 * * 1-5", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "cal", type: "mind_life", name: "Today's meetings", params: { action: "calendar", args: { start_date: "{{today}}", end_date: "{{today}}" } } },
      { id: "cal_l", type: "text", name: "Meeting list", params: { list: "{{cal.json.events}}", item: "- {{item.start_time}} to {{item.end_time}}: {{item.title}}. {{item.description}}", empty: "No meetings today." } },
      { id: "prep", type: "mind_query", name: "Write the prep", params: { mode: "mix", query: "My meetings today, {{today}}:\n{{cal_l.text}}\n\nWho is in each meeting, what do I know about them and about the topic, and what is still open with them?", instructions: "For each real meeting (skip personal blocks such as driving, gym or focus time): a heading with the time and title, who it is with and what I know about them, open items or promises, and two or three talking points. If there are no meetings, say so in one line." } },
      { id: "save", type: "mind_remember", name: "Save prep to MIND", params: { type: "document", title: "Meeting prep {{today}}", content: "{{prep.text}}", tags: ["meeting-prep"] } },
    ],
    edges: [{ from: "start", to: "cal" }, { from: "cal", to: "cal_l" }, { from: "cal_l", to: "prep" }, { from: "prep", to: "save" }],
  },
  {
    name: "email-triage-digest",
    description: "Every weekday at 8:00, read the unread mail in your inbox and have MIND sort it against what it knows: reply today, can wait, noise. The digest is saved to MIND.",
    trigger: { type: "schedule", cron: "0 8 * * 1-5", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "inbox", type: "mind_email", name: "Unread mail", params: { action: "inbox", args: { top: 25, unread_only: true } } },
      { id: "mail_l", type: "text", name: "Mail list", params: { list: "{{inbox.json.messages}}", item: "- {{item.from_name}} <{{item.from_email}}>: {{item.subject}} — {{item.preview}}", max: 25, empty: "No unread mail." } },
      { id: "triage", type: "mind_query", name: "Triage with MIND", params: { mode: "mix", query: "My unread email:\n{{mail_l.text}}\n\nWhich of these need a reply from me today, which can wait, and which are noise?", instructions: "Three headings: Reply today, Can wait, Noise. One line per message: sender, subject, and the reason, using what you know about my people, projects and priorities." } },
      { id: "save", type: "mind_remember", name: "Save digest", params: { type: "entry", title: "Email triage {{today}}", content: "{{triage.text}}", tags: ["email-digest"] } },
    ],
    edges: [{ from: "start", to: "inbox" }, { from: "inbox", to: "mail_l" }, { from: "mail_l", to: "triage" }, { from: "triage", to: "save" }],
  },
  {
    name: "lead-follow-up",
    description: "Every weekday at 9:00, go through your CRM leads, pick the ones due a follow-up and have MIND draft a short email for each. The drafts are saved to MIND and a LIFE task reminds you to send them. Nothing is sent for you.",
    trigger: { type: "schedule", cron: "0 9 * * 1-5", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "leads", type: "mind_crm", name: "CRM leads", params: { action: "list", args: { type: "lead", page_size: 50 } } },
      { id: "lead_l", type: "text", name: "Lead list", params: { list: "{{leads.json.contacts}}", item: "- {{item.name}} ({{item.company}}, {{item.email}}): stage {{item.stage}}, follow-up date {{item.next_follow_up}}, last change {{item.updated_at}}, {{item.activity_count}} activities", max: 50, empty: "No leads in the CRM." } },
      { id: "plan", type: "mind_query", name: "Pick and draft", params: { mode: "mix", query: "Today is {{today}}. My open leads:\n{{lead_l.text}}\n\nWhich of them should I follow up with today?", instructions: "Pick at most eight leads that need a follow-up today (no touch in seven days or more, or a follow-up date today or earlier). For each: their name, one line on why now, and a ready-to-send email of three or four sentences in my voice. If none are due, say so in one line." } },
      { id: "save", type: "mind_remember", name: "Save drafts", params: { type: "entry", title: "Lead follow-ups {{today}}", content: "{{plan.text}}", tags: ["lead-follow-up"] } },
      { id: "task", type: "mind_life", name: "LIFE reminder", params: { action: "create", args: { title: "Send today's lead follow-ups ({{today}})", description: "The drafts are in MIND: \"Lead follow-ups {{today}}\".", status: "ready", priority: "high", due_date: "{{today}}" } } },
    ],
    edges: [{ from: "start", to: "leads" }, { from: "leads", to: "lead_l" }, { from: "lead_l", to: "plan" }, { from: "plan", to: "save" }, { from: "save", to: "task" }],
  },
  {
    name: "crm-follow-up",
    description: "Every Monday at 9:00, ask MIND which of your contacts you have not talked to in a while, and add one LIFE task for the week with the list and a next step for each.",
    trigger: { type: "schedule", cron: "0 9 * * 1", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "contacts", type: "mind_crm", name: "Recent contacts", params: { action: "list", args: { page_size: 60 } } },
      { id: "list", type: "text", name: "Contact list", params: { list: "{{contacts.json.contacts}}", item: "- {{item.name}} ({{item.company}}), {{item.type}}, stage {{item.stage}}, last change {{item.updated_at}}", max: 60, empty: "No contacts." } },
      { id: "due", type: "mind_query", name: "Who is due", params: { mode: "mix", query: "Week of {{today}}. My contacts:\n{{list.text}}\n\nWho have I not followed up with in over two weeks and should?", instructions: "A short list, at most ten people: name, why they are worth a follow-up now, and one suggested next step each. Keep the whole answer under 3,000 characters." } },
      { id: "task", type: "mind_life", name: "Add LIFE task", params: { action: "create", args: { title: "Follow-ups for the week of {{today}}", description: "{{due.text}}", status: "ready" } } },
    ],
    edges: [{ from: "start", to: "contacts" }, { from: "contacts", to: "list" }, { from: "list", to: "due" }, { from: "due", to: "task" }],
  },
  {
    name: "weekly-mind-digest",
    description: "Every Sunday at 17:00, have MIND write what happened in your MIND this week: new people, decisions, lessons, what got finished and the open loops for next week. Saved to MIND as a document.",
    trigger: { type: "schedule", cron: "0 17 * * 0", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "stats", type: "mind_life", name: "LIFE stats", params: { action: "stats", args: {} } },
      { id: "digest", type: "mind_query", name: "Write the digest", params: { mode: "mix", query: "What did I add to MIND, decide, learn and finish in the seven days up to {{today}}? LIFE board numbers: {{stats.text}}", instructions: "My weekly MIND digest under five headings: New people and companies, Decisions, Lessons, Finished, Open loops for next week. Bullet points with names and dates; leave out a heading with nothing real under it." } },
      { id: "save", type: "mind_remember", name: "Save digest", params: { type: "document", title: "Weekly MIND digest {{today}}", content: "{{digest.text}}", tags: ["weekly-digest"] } },
    ],
    edges: [{ from: "start", to: "stats" }, { from: "stats", to: "digest" }, { from: "digest", to: "save" }],
  },
  {
    name: "weekly-report-to-mind",
    description: "Every Friday at 16:00, have MIND write your weekly report (what moved, what is stuck, next week's priorities) and save it to MIND as a document.",
    trigger: { type: "schedule", cron: "0 16 * * 5", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "life", type: "mind_life", name: "LIFE stats", params: { action: "stats", args: {} } },
      { id: "report", type: "mind_query", name: "Write the report", params: { mode: "mix", query: "My work in the week ending {{today}}: what moved forward, what is stuck and why, and what comes next. LIFE board numbers: {{life.text}}", instructions: "A weekly report with three headings: Moved forward, Stuck (and why), Top priorities next week. Specific, with project names; no filler." } },
      { id: "save", type: "mind_remember", name: "Save report", params: { type: "document", title: "Weekly report {{today}}", content: "{{report.text}}", tags: ["weekly-report"] } },
    ],
    edges: [{ from: "start", to: "life" }, { from: "life", to: "report" }, { from: "report", to: "save" }],
  },
  {
    name: "social-post-draft",
    description: "Every Tuesday at 10:00, have MIND draft one post in your voice about what you worked on this week, save the draft to MIND, and post it to your MIND feed. The post step waits for your approval, and a test run never posts.",
    trigger: { type: "schedule", cron: "0 10 * * 2", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "draft", type: "mind_query", name: "Draft the post", params: { mode: "mix", query: "What have I worked on, shipped or learned in the past week (up to {{today}}) that people who follow me would find useful?", instructions: "Write one social post in my voice about the single most useful of those things: two to four short sentences, concrete, no hashtags, no emojis, no hype words. Reply with the post text only." } },
      { id: "save", type: "mind_remember", name: "Save the draft", params: { type: "entry", title: "Social post draft {{today}}", content: "{{draft.text}}", tags: ["social-draft"] } },
      { id: "post", type: "mind_social", name: "Post to my MIND feed", params: { action: "create_thought", args: { content: "{{draft.text}}" } } },
    ],
    edges: [{ from: "start", to: "draft" }, { from: "draft", to: "save" }, { from: "save", to: "post" }],
  },
  {
    name: "webhook-to-crm",
    description: "A webhook URL for your website form, Zapier or a script: every lead posted to it ({name, email, company, phone, message}) becomes a CRM contact, with a note in MIND. A post without an email is kept as a note only.",
    trigger: { type: "webhook" },
    nodes: [
      { id: "hook", type: "trigger", params: {} },
      { id: "has_email", type: "if", name: "Has an email?", params: { left: "{{hook.body.email}}", op: "not_empty" } },
      { id: "contact", type: "mind_crm", name: "Add CRM lead", params: { action: "create", args: { name: "{{hook.body.name}}", email: "{{hook.body.email}}", company: "{{hook.body.company}}", phone: "{{hook.body.phone}}", type: "lead", stage: "new", source: "automation", notes: "{{hook.body.message}}", tags: ["webhook"] } } },
      { id: "note", type: "mind_remember", name: "Note the lead", params: { type: "entry", title: "New lead {{hook.body.name}}", content: "A lead came in through the webhook on {{hook.at}}:\n\n{{hook.body}}", tags: ["webhook-lead"] } },
      { id: "keep", type: "mind_remember", name: "Keep the post", params: { type: "entry", title: "Webhook post without an email {{hook.at}}", content: "{{hook.body}}", tags: ["webhook"] } },
    ],
    edges: [{ from: "hook", to: "has_email" }, { from: "has_email", to: "contact", when: "true" }, { from: "contact", to: "note" }, { from: "has_email", to: "keep", when: "false" }],
  },
  {
    name: "webhook-to-mind-doc",
    description: "A webhook URL: anything posted to it (a form, Zapier, a script) is saved to MIND as a document. A body with a title field uses it as the title.",
    trigger: { type: "webhook" },
    nodes: [
      { id: "hook", type: "trigger", params: {} },
      { id: "has_title", type: "if", name: "Has a title?", params: { left: "{{hook.body.title}}", op: "not_empty" } },
      { id: "titled", type: "mind_remember", name: "Save with its title", params: { type: "document", title: "{{hook.body.title}}", content: "{{hook.body}}", tags: ["webhook"] } },
      { id: "untitled", type: "mind_remember", name: "Save as webhook", params: { type: "document", title: "Webhook {{hook.at}}", content: "{{hook.body}}", tags: ["webhook"] } },
    ],
    edges: [{ from: "hook", to: "has_title" }, { from: "has_title", to: "titled", when: "true" }, { from: "has_title", to: "untitled", when: "false" }],
  },
  {
    name: "url-watch",
    description: "Every hour, fetch a public page or JSON endpoint and, when it contains your phrase, save a note to MIND.",
    trigger: { type: "schedule", cron: "0 * * * *", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "fetch", type: "http_request", name: "Fetch page", params: { url: "https://example.com/", method: "GET" } },
      { id: "match", type: "if", name: "Phrase found?", params: { left: "{{fetch.body}}", op: "contains", right: "Example Domain" } },
      { id: "note", type: "mind_remember", name: "Note it", params: { type: "entry", title: "URL watch hit {{today}}", content: "The phrase was found at {{fetch.url}} (HTTP {{fetch.status}}).", tags: ["url-watch"] } },
    ],
    edges: [{ from: "start", to: "fetch" }, { from: "fetch", to: "match" }, { from: "match", to: "note", when: "true" }],
  },
];

/** What a template needs from the user's apps. email: a mailbox connected in MIND (Google or Microsoft 365). calendar: MIND's
 *  calendar (Google and Apple calendars connected in MIND sync into it). crm, life, mind, social: built into every MIND. web: the internet. */
export type Need = "email" | "calendar" | "crm" | "life" | "mind" | "social" | "web";
export interface TemplateInput {
  key: string;
  label: string;
  kind: "text" | "url" | "time";
  /** Where the value goes: "trigger.time" (HH:MM into the schedule) or "<node id>.<param path>". */
  target: string;
  placeholder?: string;
  help?: string;
}
export interface TemplateMeta {
  title: string;
  category: "Daily" | "Sales" | "Reports" | "Content" | "Capture" | "Monitoring";
  needs: Need[];
  /** Where the result lands, in plain words. */
  output: string;
  inputs: TemplateInput[];
  /** A test run's trigger body for a webhook template. */
  sampleInput?: Record<string, unknown>;
}

const TIME: TemplateInput = { key: "time", label: "Time of day", kind: "time", target: "trigger.time", help: "Your time zone is set on the workflow (New York unless you change it)." };
export const TEMPLATE_META: Record<string, TemplateMeta> = {
  "daily-briefing": { title: "Daily briefing", category: "Daily", needs: ["calendar", "email", "life"], output: "A MIND entry each weekday morning", inputs: [TIME] },
  "meeting-prep": { title: "Meeting prep", category: "Daily", needs: ["calendar", "crm"], output: "A MIND document each weekday", inputs: [TIME] },
  "email-triage-digest": { title: "Email triage", category: "Daily", needs: ["email"], output: "A MIND entry each weekday", inputs: [TIME] },
  "lead-follow-up": { title: "Lead follow-up", category: "Sales", needs: ["crm", "life"], output: "Drafts in MIND and a LIFE task", inputs: [TIME] },
  "crm-follow-up": { title: "Weekly follow-ups", category: "Sales", needs: ["crm", "life"], output: "A LIFE task each Monday", inputs: [] },
  "weekly-mind-digest": { title: "Weekly MIND digest", category: "Reports", needs: ["mind", "life"], output: "A MIND document each Sunday", inputs: [] },
  "weekly-report-to-mind": { title: "Weekly report", category: "Reports", needs: ["mind", "life"], output: "A MIND document each Friday", inputs: [] },
  "social-post-draft": { title: "Weekly post", category: "Content", needs: ["mind", "social"], output: "A draft in MIND, then a post on your MIND feed after you approve", inputs: [] },
  "webhook-to-crm": { title: "Website leads to CRM", category: "Capture", needs: ["crm"], output: "A CRM lead and a MIND note per post", inputs: [], sampleInput: { name: "Test lead (Daebot workflow test)", email: "test-lead@example.com", company: "Example Co", message: "Sample lead from a Daebot test run. Safe to delete." } },
  "webhook-to-mind-doc": { title: "Webhook to MIND document", category: "Capture", needs: ["mind"], output: "A MIND document per post", inputs: [], sampleInput: { title: "Daebot workflow test", text: "A sample post from a test run. Safe to delete." } },
  "url-watch": {
    title: "Watch a web page", category: "Monitoring", needs: ["web", "mind"], output: "A MIND note when the phrase shows up",
    inputs: [
      { key: "url", label: "Page to watch", kind: "url", target: "fetch.url", placeholder: "https://…" },
      { key: "phrase", label: "Phrase to look for", kind: "text", target: "match.right", placeholder: "In stock" },
    ],
  },
};

export const templateNamed = (name: string): WorkflowDef | undefined => TEMPLATES.find((t) => t.name === name);

/** A template with the user's answers filled in ("Use this"). Unknown keys are ignored; a bad value is an error in words. */
export function applyInputs(def: WorkflowDef, values: Record<string, unknown> | undefined): { ok: true; workflow: WorkflowDef } | { ok: false; error: string } {
  const wf = structuredClone(def);
  const meta = TEMPLATE_META[def.name];
  for (const inp of meta?.inputs ?? []) {
    const raw = values?.[inp.key];
    if (raw === undefined || raw === null || String(raw).trim() === "") continue;
    const v = String(raw).trim().slice(0, 2000);
    if (inp.kind === "time") {
      const m = /^(\d{1,2}):(\d{2})$/.exec(v);
      if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return { ok: false, error: `${inp.label}: use a time like 07:30` };
      if (wf.trigger.type !== "schedule" || !wf.trigger.cron) continue;
      const parts = wf.trigger.cron.split(/\s+/);
      parts[0] = String(Number(m[2])); parts[1] = String(Number(m[1]));
      wf.trigger.cron = parts.join(" ");
      continue;
    }
    if (inp.kind === "url" && !/^https:\/\/[^\s]+$/i.test(v)) return { ok: false, error: `${inp.label}: use a full https:// address` };
    const [nodeId, ...path] = inp.target.split(".");
    const node = wf.nodes.find((n) => n.id === nodeId);
    if (!node || !path.length) continue;
    let cur = node.params as Record<string, unknown>;
    for (const p of path.slice(0, -1)) { if (!cur[p] || typeof cur[p] !== "object") cur[p] = {}; cur = cur[p] as Record<string, unknown>; }
    cur[path[path.length - 1]] = v;
  }
  return { ok: true, workflow: wf };
}
