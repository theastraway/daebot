// Built-in workflow templates: common jobs a user can start from ("use the email digest template"). Each is a complete, valid workflow
// (test/workflows/model.test.ts parses every one). None of them sends, posts, pays or deletes as shipped, except where noted, so a
// template is safe to enable as is; a user who adds a send step approves it first.
import type { WorkflowDef } from "./model.ts";

export const TEMPLATES: WorkflowDef[] = [
  {
    name: "email-triage-digest",
    description: "Every weekday at 8:00, read the unread mail in the inbox, have MIND sort what needs a reply today against what it knows, and save the digest to MIND.",
    trigger: { type: "schedule", cron: "0 8 * * 1-5", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "inbox", type: "mind_email", name: "Unread mail", params: { action: "inbox", args: { top: 25, unread_only: true } } },
      { id: "triage", type: "mind_query", name: "Triage with MIND", params: { query: "Here is my unread email. Using what you know about my people, projects and priorities, list which messages need a reply today, which can wait, and which are noise, one line each with the reason:\n\n{{inbox.text}}" } },
      { id: "save", type: "mind_remember", name: "Save digest", params: { type: "entry", title: "Email triage digest {{trigger.at}}", content: "{{triage.text}}", tags: ["email-digest"] } },
    ],
    edges: [{ from: "start", to: "inbox" }, { from: "inbox", to: "triage" }, { from: "triage", to: "save" }],
  },
  {
    name: "crm-follow-up",
    description: "Every Monday at 9:00, ask MIND which CRM contacts are due a follow-up and add a LIFE task for the week with the list.",
    trigger: { type: "schedule", cron: "0 9 * * 1", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "contacts", type: "mind_crm", name: "CRM contacts", params: { action: "list", args: { limit: 100 } } },
      { id: "due", type: "mind_query", name: "Who is due", params: { query: "From these CRM contacts and what you know of my recent conversations, who have I not followed up with in over two weeks and should? Give a short list with one suggested next step each:\n\n{{contacts.text}}" } },
      { id: "task", type: "mind_life", name: "Add LIFE task", params: { action: "create", args: { title: "CRM follow-ups for the week of {{trigger.at}}", description: "{{due.text}}", item_type: "task" } } },
    ],
    edges: [{ from: "start", to: "contacts" }, { from: "contacts", to: "due" }, { from: "due", to: "task" }],
  },
  {
    name: "weekly-report-to-mind",
    description: "Every Friday at 16:00, write a weekly report from MIND (what moved, what is stuck, next week's priorities) and save it to MIND as a document.",
    trigger: { type: "schedule", cron: "0 16 * * 5", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "life", type: "mind_life", name: "LIFE stats", params: { action: "stats", args: {} } },
      { id: "report", type: "mind_query", name: "Write the report", params: { query: "Write my weekly report for the week ending {{trigger.at}}: what moved forward, what is stuck and why, and the top priorities for next week. LIFE stats for context: {{life.text}}", mode: "mix" } },
      { id: "save", type: "mind_remember", name: "Save report", params: { type: "document", title: "Weekly report {{trigger.at}}", content: "{{report.text}}", tags: ["weekly-report"] } },
    ],
    edges: [{ from: "start", to: "life" }, { from: "life", to: "report" }, { from: "report", to: "save" }],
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
    description: "Every hour, fetch a public page or JSON endpoint and, when it contains a phrase, save a note to MIND. Edit the URL and phrase first.",
    trigger: { type: "schedule", cron: "0 * * * *", tz: "America/New_York" },
    nodes: [
      { id: "start", type: "trigger", params: {} },
      { id: "fetch", type: "http_request", name: "Fetch page", params: { url: "https://example.com/", method: "GET" } },
      { id: "match", type: "if", name: "Phrase found?", params: { left: "{{fetch.body}}", op: "contains", right: "Example Domain" } },
      { id: "note", type: "mind_remember", name: "Note it", params: { type: "entry", title: "URL watch hit {{trigger.at}}", content: "The phrase was found at https://example.com/ (HTTP {{fetch.status}}).", tags: ["url-watch"] } },
    ],
    edges: [{ from: "start", to: "fetch" }, { from: "fetch", to: "match" }, { from: "match", to: "note", when: "true" }],
  },
];

export const templateNamed = (name: string): WorkflowDef | undefined => TEMPLATES.find((t) => t.name === name);
