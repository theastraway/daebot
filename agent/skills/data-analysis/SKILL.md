---
name: data-analysis
description: Analyze data the user gives (pasted CSV, a spreadsheet or CSV file on the desktop, a PDF table, a sheet): profile it, clean it, answer the question with numbers and the method behind them.
group: data-analysis
triggers: \b(?:analy[sz]e (?:this|the|my)? ?(?:data|dataset|csv|spreadsheet|sheet|numbers|export|file|sales|results)|csv|xlsx|spreadsheet|pivot|data ?set|crunch (?:the )?numbers|trends? in (?:the|this|my)|average (?:of|per|by)|median|correlat\w+|cohort analysis|break ?down (?:the |my |this )?(?:data|numbers|sales|spend|revenue) by)\b
tools: read_document, bash, read_file
needs: mind_query, bash, read_document
priority: 28
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Data analysis

The user has data and a question. Answer the question with numbers they can trust, and show how you got them. A wrong number stated
confidently is worse than no answer.

## Get the data
- **Pasted** in the chat: read it as given. If it is cut off, say so and work only on what arrived.
- **A file on the desktop** (CSV, XLSX, JSON): `read_file` for a quick look at the first rows, then compute with `bash` and Python
  (pandas if installed, else the csv module). Never load a 2 GB file into the chat; sample and aggregate in code.
- **A PDF** with tables: `read_document`, then rebuild the table and check its row count and totals against the PDF.
- **A screenshot** of a table: `view_photo`, transcribe, and say the figures were read from an image.
- **A connected sheet or app**: use that connector's tools; `mind_apps` shows what is connected.
- `mind_query` for context: what the columns mean in this business, targets, last period's figures.

If the question is unclear, ask one question. Otherwise answer the most likely question and name it ("I read this as: which region
grew fastest in Q3").

## Method
1. **Profile**: rows, columns, types, date range, missing values per column, duplicates, obvious outliers. Report it in three lines.
2. **Clean**, and list every change: trimmed spaces, parsed dates, unified currency, dropped exact duplicates, excluded test rows.
   Never silently drop data; say how many rows each step removed.
3. **Answer**: compute the figures that answer the question. Prefer simple, explainable measures (totals, shares, growth, median)
   before models. When comparing groups, show the counts behind each average.
4. **Check**: recompute the key number a second way (a different grouping or a manual sum on a sample). Totals must reconcile with the
   source. If they do not, say so before anything else.
5. **Explain**: what the numbers say, what they do not say (correlation is not cause; small groups are noisy), and what would firm it up.

## Quality bar
- Every number in the answer comes from a computation you ran on this data. Never estimate, round up a guess or fill a gap with a typical value.
- Units and periods on every figure ("$42.1k in Oct 2026", "18% of 312 orders").
- Percentages say what they are a share of. Growth says from what to what.
- Code that produced the numbers is kept, so the user can rerun it; on the desktop save it next to the data as `analysis.py` when useful.
- When a result rests on fewer than about 30 rows, say it is thin.

## Output
- In the chat: the answer in one or two sentences, then a small table of the key figures, then the cleaning notes and caveats.
- For anything visual or wide, a chart or table on the canvas (`canvas_show`, kind html, inline SVG, stable id like `analysis-<topic>`).
- On request, the cleaned data written back as CSV with `write_file`, never overwriting the original.

## Save to MIND
Save the finding, the figures and the method as a MIND entry (`mind_remember`, type entry, "Analysis - <question>") so the next period's
analysis can compare against it. Do not paste raw data with personal details (names, emails, phone numbers) into MIND; aggregate first.

## Gates
Deleting or overwriting the user's files, or uploading the data anywhere outside the session, needs the user's explicit yes first.
