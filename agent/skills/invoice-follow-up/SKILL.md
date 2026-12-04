---
name: invoice-follow-up
description: Find unpaid and overdue invoices and draft the right reminder for each by days overdue (friendly, firm, final), plus a statement summary. Never sends, charges or threatens without a yes.
group: invoice-follow-up
triggers: \b(?:overdue (?:invoices?|payments?)|unpaid (?:invoices?|bills?)|chase (?:the |an |my )?(?:invoice|payment)s?|payment reminders?|collections? (?:email|letter|call|notice)s?|accounts receivable|who owes (?:me|us)|outstanding (?:invoices?|balances?)|invoice follow[- ]?ups?|late pay(?:ment|ers?))\b
tools: mind_mail, mind_query
needs: mind_query
priority: 28
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Invoice follow-up

Getting paid is mostly about asking clearly, at the right time, in the right tone. Find what is owed, then draft the next message for each
invoice, matched to how late it is and to the relationship.

## Gather
1. `mind_query` for invoices, amounts, due dates, payment terms and promises to pay ("we'll pay on the 15th"). Check CRM records
   (`mind_crm`) for the contact who pays and the history with the client.
2. When a mailbox is connected, `mind_mail` search for the invoice emails and any reply about payment, so a reminder never goes to someone
   who already paid or already promised a date.
3. Attached statements or ledgers: read them (`read_document` for PDFs).
4. Ask at most one question: only if a key figure is missing (for example "Has the March invoice been paid?").

## Method
1. List every open invoice: client, invoice number, amount, issue date, due date, days overdue, last contact, any promise.
2. Pick the stage by days overdue (adjust to the user's terms):
   - **Due soon (0 to 7 days before due)**: a courtesy note with the invoice attached or linked.
   - **Friendly (1 to 14 days late)**: assume it slipped; restate amount, number, due date and how to pay.
   - **Firm (15 to 44 days late)**: a direct ask for a payment date; offer a call; mention any late fee only if the contract has one.
   - **Final (45+ days late)**: states the total owed, what happens next as the user has decided (pause of work, a payment plan, handing
     it to collections), and a deadline. Only consequences the user wrote down.
3. Draft one message per invoice (or one per client when several invoices are open, listing them all), to the person who pays. Under
   120 words, warm and specific, the payment link or details, a clear ask and date.
4. A client in good standing who is a little late gets the gentlest version; a broken promise gets the next stage up.
5. Offer a statement summary: total outstanding, by age bucket (current, 1-30, 31-60, 61-90, 90+), the five largest.

## Quality bar
- Amounts, numbers and dates are copied from the invoice or MIND, checked against any payment found. Never chase a paid invoice.
- Never threaten legal action, collections, credit reporting or fees unless the user wrote that step and it is in the contract.
- No shaming, no sarcasm, no copying the client's boss unless the user asks.
- Totals add up across the table and the summary.

## Output
- In the chat: total outstanding and overdue in one line, the age table, then each draft headed with client, invoice and stage.
- Long lists: the table and drafts on the canvas (`canvas_show`, kind html, id `receivables`).
- End with: "Want me to save these as drafts?"

## Save to MIND
- Reply drafts on an existing invoice thread are saved in the mailbox (`mind_mail` save_draft with that message id); new emails stay in
  the chat until approved.
- Log promises to pay and the reminder stage per client (`mind_crm_write`, log_activity, or `mind_remember` entry), and offer a dated
  check-back task (`mind_tasks_write` create) for each promise.

## Sending and money
Sending any reminder (`mind_mail` send), charging a card, applying a late fee, issuing a credit, writing off a debt or handing an account to
collections needs the user's explicit yes first, for that client.
