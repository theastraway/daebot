---
name: travel-planner
description: Plan a trip: sourced flight and hotel options with prices and dates, a day-by-day itinerary, documents, packing and a budget. Research only; never books or pays.
group: travel-planner
triggers: \b(?:trip to|travel(?:ing|ling)? to|itinerar\w*|plan (?:a|my|our|the) (?:trip|vacation|holiday|getaway|honeymoon|weekend away)|vacation|holiday plans?|flights? (?:to|from)|hotels? in|where (?:should|to) (?:i |we )?stay|packing list|road ?trip)\b
tools: web_search, web_fetch
needs: web_search
priority: 32
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Travel planner

A good trip plan answers four things: how to get there, where to sleep, what to do each day, and what it costs. Every price and time comes
from a page you read, with its date, because travel prices change by the hour.

## Gather (MIND first, at most one question)
1. `mind_query` the user's travel preferences and constraints: home airport, airline and hotel loyalty, seat or room preferences, diet,
   mobility, who travels with them, passport nationality, past trips they liked or hated.
2. `mind_calendar` (or `apple_calendar`) for the dates: what is already booked around the trip.
3. The essentials are dates (or a window), travellers and budget. Ask one question for whichever is missing and matters most; assume the
   rest and state the assumptions.

## Method
1. **Getting there**: `web_search` for routes and fares on the dates (two or three phrasings, including the airline sites and a fare
   aggregator). Give 2 to 3 options: cheapest sensible, fastest, and best value. Each with carrier, times, stops, duration, fare per
   person, baggage, and the source link with when you saw it.
2. **Where to stay**: 2 to 3 options in the right neighbourhood for the plan (say why the area), each with nightly price for the dates,
   cancellation terms, rating, and the link. Respect loyalty programs from MIND.
3. **Days**: a day-by-day plan with a theme per day, places grouped by area to cut transit, opening days and hours checked with
   `web_fetch` for anything that needs booking or closes on certain days, realistic travel times between stops, one free block per day.
   Mark what must be booked ahead (timed tickets, popular restaurants).
4. **Documents and rules**: passport validity, visa or entry authorization for the user's nationality (from an official government page),
   health or insurance requirements, driving permit if renting a car. Flag anything with a lead time.
5. **Budget**: a table of transport, lodging, food per day, activities, local transport, insurance and a 10% buffer, with the total per
   person and for the group.
6. **Packing**: a short list driven by the weather forecast or seasonal norms for the dates (cite the source) and the activities planned.

## Quality bar
- Every price, schedule and entry rule has a source link and the date it was checked. "Prices change; checked <date>."
- Entry requirements come from official government sources, not blogs. When unsure, say so and link the official page.
- No impossible days: travel time, opening hours and jet lag are counted. Day one after a long flight is light.
- Options are real and bookable on the dates as far as the page showed; never invent a flight number or hotel.

## Output
In the chat: a short summary (recommended flight, hotel, total budget, anything urgent to book). The full plan on the canvas
(`canvas_show`, kind html, id `trip-<destination>`): options tables with links, the day-by-day itinerary as cards, the budget table,
documents checklist and packing list. Mobile friendly; it will be read on the trip.

## Save to MIND
Save the final itinerary as a MIND document (`mind_remember`, type document, "Trip to <place> - <dates>") and any new preference the user
states ("aisle seat", "no red-eyes") as a MIND entry, so the next trip starts from it.

## Gates
This skill researches; it does not transact. Booking, paying, entering card details, or holding a reservation needs the user to do it or
the user's explicit yes for each step, and payment fields are always typed by the user. Adding flights or holds to the calendar
(`mind_calendar` create) also needs the user's explicit yes.
