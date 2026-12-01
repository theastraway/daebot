---
name: xact-price-list
description: Atlas Adjustments staff - the current Xactimate price lists (NYWP8X, NYMN8X, CTST8X, NJNE8X) in Olympus - search a line item, read a whole list or category, download the CSV, check freshness.
group: xact-price-list
triggers: \b(?:xactimate|xact|price ?list|pricelist|unit price|line item price|NYWP8X|NYMN8X|CTST8X|NJNE8X|master list)\b
tools: bash
needs: bash
priority: 40
source: daebot (own text for Atlas Adjustments; Olympus olympus-backend PR #798, #817, #824)
license: Proprietary (Atlas Adjustments)
---
# Xactimate price lists (Olympus)

Olympus holds the current Xactimate price list for each Atlas region. It is refreshed on the 1st of every month (MIND task "Master List Sync <Month YYYY>"). Always answer prices from here, never from memory or a guess.

Regions: NYWP8X (Westchester / White Plains), NYMN8X (Manhattan), CTST8X (Stamford CT), NJNE8X (Newark NJ, used for all NJ). Each list is about 15,475 items. Prices are Xactimate "replace" unit prices.

## Auth
Base URL https://api.olympusapp.live. Send header X-MIND-Key with the signed-in account's own MIND key. On the desktop app read it inside the command, never print it:
```
K=$(python -c "import json,os;p=os.path.expanduser('~/.daebot/accounts.json');d=json.load(open(p));a=[x for x in d['accounts'] if x['id']==d['active']] or d['accounts'];print(a[0]['key'])")
```
If ~/.daebot/mind-key exists (the Atlas fleet PC), that key works too. A 401 means the account is not on the Atlas staff list: say so, do not retry with other keys.

## Calls (all GET, add -H "X-MIND-Key: $K")
- Freshness: /olympus/xact/price-lists. Shows each region's list name (e.g. NYMN8X_DEC26), item count, age_days, stale. If any_stale is true, say the prices may be out of date.
- Search: /olympus/xact/price-lists/search?q=drywall%201/2&region=NYMN8X&limit=50. Matches description or code (e.g. DRY1/2).
- Categories: /olympus/xact/price-lists/{region}/categories. Category codes with item counts.
- Whole list or one category, paged: /olympus/xact/price-lists/{region}/items?category=DRY&offset=0&limit=2000. Keep calling with next_offset until it is null.
- Whole list as one file: /olympus/xact/price-lists/{region}/export.csv. Columns: code, category, selector, description, unit, unit_price, replace, remove, price_list. Save it with curl -o.

Example:
```
curl -s -H "X-MIND-Key: $K" "https://api.olympusapp.live/olympus/xact/price-lists/search?q=baseboard&region=CTST8X&limit=20"
```

## How to answer
- Give the code, description, unit, unit price, region and list name (for example "DRY 1/2 - 1/2\" drywall - hung, taped, ready for texture, SF, $5.36, NYMN8X_DEC26").
- If the user's region is unclear, use the loss address: NYC is NYMN8X, Westchester / upstate NY is NYWP8X, CT is CTST8X, NJ is NJNE8X. If you still don't know, give the price for each region.
- Never change or upload a list. Uploads are done only by the monthly sync on the Atlas Xactimate PC.

## Also available
Claude Code and Athena have the same data through the Olympus MCP tools olympus_xact_price_lists, olympus_xact_price_search, olympus_xact_price_list_items and olympus_xact_price_list_categories.
