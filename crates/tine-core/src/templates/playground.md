icon:: 🧰
type:: reference
tags:: demo, playground

- This page is a **sandbox**: every section below is a working example, and every cell, card and task is an ordinary bullet you can edit in place. Nothing here needs Tine-only storage — the same file opens unchanged in Logseq, with the `tine.*` properties sitting there harmlessly.
- Use **Copy the guide into your graph** on any Guide page to get the whole set as editable pages, or select the examples below and copy just the ones you want into a page of your own.
- Each section ends with a **Try this** — the smallest edit that shows what the feature does. For one live example of every *rendering* feature, see [[Feature showcase]]; this page is the interactive half.
- # 1 — Tables with typed columns
- `tine.fields::` types each column, so a cell becomes a control instead of a line of text: type in it, pick a date, tick a checkbox, or choose from a list.
- ## Typed columns
  tine.view:: table
  tine.fields:: item=text;qty=number;due=date;got=checkbox;size=enum:S,M,L;tags=list
  tine.formula.left_to_buy:: if(got, 0, qty)
	- Apples
	  qty:: 6
	  due:: 2026-07-10
	  got:: false
	  size:: M
	  tags:: fruit, fresh
	- Coffee beans
	  qty:: 1
	  due:: 2026-07-12
	  got:: true
	  size:: L
	  tags:: pantry
- **Try this:** tick `got` on the first row and watch `left_to_buy` fall to 0. Then set `qty` to 12 and `size` to `S`, and reopen the file: what you typed lives on the bullets, not in a cache.
- # 2 — References into a vocabulary
- A **vocabulary** is a page whose nested bullets each carry an `id::`. A `ref` column stores that id and Tine shows the bullet's own path, so renaming or re-parenting a node updates every cell that points at it — you never maintain ids by hand.
- These two bullets *are* this page's vocabulary. Flatten or nest them and the paths below follow:
	- 🧺 Fruit
	  id:: 1a2b3c4d-0001-4000-8000-000000000001
		- 🍎 Orchard apples
		  id:: 1a2b3c4d-0001-4000-8000-000000000002
	- 🥬 Vegetables
	  id:: 1a2b3c4d-0001-4000-8000-000000000003
- ## Shopping list, with a reference column
  tine.view:: table
  tine.fields:: item=text;category=ref;qty=number
  tine.vocabulary:: Feature playground
	- Apples
	  category:: ((1a2b3c4d-0001-4000-8000-000000000002))
	  qty:: 6
	- Carrots
	  category:: ((1a2b3c4d-0001-4000-8000-000000000003))
	  qty:: 3
	- Whatever this was
	  category:: ((1a2b3c4d-dead-4000-8000-000000000000))
	  qty:: 1
- **Try this:** click a `category` cell to open the picker and search by any word in the path — including a parent's. Then rename `🍎 Orchard apples` and watch the first cell follow.
- The third row points at an id that is **not** in this vocabulary, on purpose: Tine shows a ⚠ rather than pretending the node still exists, and that cell's picker offers to fix every row sharing the same missing reference in one action.
- # 3 — Formula columns
- A formula is a read-only column Tine computes on the spot; the result is never written onto your bullets.
- ## Depreciation and growth
  tine.view:: table
  tine.fields:: asset=text;cost=number;salvage=number;life=number;years=number;growth=number
  tine.formula.per_year:: round(sln(cost, salvage, life), 2)
  tine.formula.written_down:: round(formula.per_year * years, 2)
  tine.formula.book_value:: round(cost - formula.written_down, 2)
  tine.formula.compounded:: round(cost * pow(1 + growth/100, years), 2)
	- Laptop
	  cost:: 2400
	  salvage:: 300
	  life:: 4
	  years:: 2
	  growth:: 5
	- Camera
	  cost:: 1800
	  salvage:: 200
	  life:: 3
	  years:: 1
	  growth:: 4
- **Try this:** change `life` to 2 and watch `per_year`, `written_down` and `book_value` recompute together. Then set `life` to 0: the affected cells show ⚠ with the reason on hover, because a formula that cannot be computed is a value Tine shows you — never a number it invents, and never anything written to disk.
- ## A fallback for empty fields
  tine.view:: table
  tine.fields:: item=text;note=text
  tine.formula.label:: coalesce(note, item)
	- Printer paper
	  note:: A4, 80 gsm
	- Stapler
- **Try this:** clear the first row's `note`, and `label` falls back to the item name instead of going blank.
- # 4 — Boards
- A board is your bullets grouped into columns; the cards are still ordinary blocks, and dragging one writes the change onto its bullet.
- ## By state
  tine.view:: board
  tine.group-by:: state
	- TODO Sketch the onboarding tour #playground
	- DOING Write the reference page #playground
	- DONE Ship the playground #playground
- **Try this:** drag a card into another column and reopen the file — the bullet changed, not a hidden copy. Right-click a card and use **Group by →** another axis to regroup the very same blocks.
- # 5 — Queries over this page
- The tasks above carry a `#playground` tag, so a query lists them wherever they sit:
- {{query (and (task TODO DOING) #playground)}}
  tine.view:: table
  tine.sort:: priority desc
- The same matches, as a board:
- {{query (and (task TODO DOING DONE) #playground)}}
  tine.view:: board
  tine.group-by:: state
- **Try this:** add `TODO [#A] Try the playground queries #playground` anywhere on this page and both views pick it up. Click a query's pencil to edit its conditions and watch the results change while the source blocks stay put.
- Queries over links are just as live — this bullet mentions [[Feature playground]], so the query below lists it:
- {{query [[Feature playground]]}}
- **Try this:** remove the page link from the bullet above and its own result disappears. (Other pages that link here still show: a query answers for the whole graph, not for the page it sits on.)
- # Where to go next
- [[Features/Sheets]] — grids, tables, boards, aggregates, and column resizing, each with its own example.
- [[Features/Formulas]] — the visual builder, the value picker, and the `</> raw` box, plus the number and money helpers used above.
- [[Features/Queries]] — the query sheet, condition groups, display choices, and result actions.
- [[Feature showcase]] — one live example of every rendering feature Tine supports, including the ones deliberately left rough.
- [[Features/Tips & shortcuts]] — the keyboard map, including the slash commands that create these views.
