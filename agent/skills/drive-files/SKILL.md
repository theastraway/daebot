---
name: drive-files
description: Find, read and summarize the user's files in Google Drive, OneDrive or Dropbox (through MIND sync or a connector): the right file, what it says, and what to do with it.
group: drive-files
triggers: \b(?:google ?drive|g ?drive|one ?drive|dropbox|shared drive|(?:in|on|from) (?:my|the|our) drive|find (?:the|my|that) (?:file|doc|document|pdf|deck|contract|folder)|where (?:is|did i (?:put|save)) (?:the|my|that|our) (?:\w+ ){0,3}?(?:file|doc|document|pdf|deck|contract|lease|policy|agreement)s?|which (?:file|folder|version)|latest version of|summari[sz]e (?:the|my|these|all the) (?:files|docs|documents|pdfs))\b
tools: mind_query, mind_folders_read, read_document
needs: mind_query
priority: 29
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Drive files

"Where is the signed lease?", "what does the latest SOW say?", "summarize everything in the Henderson folder". The job is to find the
right file fast, prove it is the right one, and read it, not to list forty search results.

## Find
1. `mind_query` with the words the user would have used in the file: client, project, document type, a phrase from it. MIND holds
   files synced from Google Drive, OneDrive and Dropbox, with folder and modified date.
2. Browse when the user names a folder: `mind_folders_read` on that folder; list its files newest first.
3. A connected Drive or Dropbox connector (its tools are named server__tool) reaches files MIND has not synced yet and the current version.
   Prefer it when the user says "latest" or the file changed today.
4. Several candidates: pick by exact name match, then newest modified, then the folder that matches the client. Show at most three with
   name, folder, modified date, and say which one you used and why.
5. Not found: say where you looked and the words you used, and offer to look under another name or to connect the drive. Never claim a
   file does not exist after one search.

## Read
- Read the whole file (`read_document` for a PDF or Office file in chat; the connector's read tool or MIND text otherwise). For long
  files, read the parts that answer the question and say which pages or sections.
- Quote short exact lines for anything the user will rely on (a date, a price, a clause), with page or section.
- Two versions of the same file: compare them and list what changed before answering from the newer one.

## Answer
- One line: which file, folder, last modified.
- Then the answer to what was asked: a summary in five bullets at most, or the specific fact with its quote.
- For "summarize the folder": one line per file (what it is, the one fact that matters), then what is missing or out of date.
- Many files or a comparison: a table on the canvas (`canvas_show`, kind html, id `drive-<folder>`).

## Doing things with files
Reading is free. Moving, renaming, deleting, sharing a link, changing who can see a file, or emailing it to anyone needs the user's
explicit yes first, every time; say exactly which file and who would get access.

## Quality bar
- Never answer from a file's name alone; open it.
- Dates from the file, not from memory. Note when a synced copy may be older than the live one.
- Personal and client documents stay private: no pasting their contents into public posts or other people's threads.

## Save to MIND
When the user will need the answer again (where the signed contract lives, the key terms), save a short `mind_remember` entry with the
file name, folder, date and the facts, so next time it is one lookup.
