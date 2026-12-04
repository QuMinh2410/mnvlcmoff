# Thẻ may mắn protocol (属性打造卡 / "Bùa May Mắn")

Read out of the original client, build `7c1bebf98598`. Server module:
`server/src/gameplay/luckycard.cjs`. Data: `resolved-data/client-data/luckycard.json`.

## It is not a lucky-draw

Despite the file name, in this build `luckycard` is **not** a gacha / lucky-draw. The
`{name:"luckycard"}` store in `src/main.js` drives exactly one panel, `ShuxingDazaokaPanel`, whose
title is `属性打造卡` ("Bùa May Mắn", the attribute-forging card). Its only help string
(`ShuxingDazaokaPanel#...`) says it "nâng cấp trang bị 5 dòng thuộc tính giống nhau lên 6 dòng thuộc
tính giống nhau" — take one piece of equipment that has **five identical 附加属性 (extra-attribute
lines)** and turn them into **six**. `luckycard.json` contains **only** UI text: no draw table, no
reward list, no item ids.

## Wire protocol

| dir | id | hex | body |
|---|---|---|---|
| C → S | **1105** | `0x451` | `i32 itemId` · `i16 slot` — forge the equipment in that bag slot |
| S → C | **1106** | `0x452` | *(empty)* — tell the client to open the panel (what using a 属性打造卡 item would trigger) |
| S → C | **1107** | `0x453` | `u8 ok` · `i16 slot` — the forge result (reader `OG`) |

The client's `1107` handler shows a success notice and refreshes the open slot when `ok`. The panel
only ever sends `1105`; there is no draw, claim or odds packet, because there is no draw.

## What is implemented, and what is skipped

This server **does not model equipment 附加属性 (extra-attribute lines)** at all: the shared item
record (`gameplay/economy-wire.cjs writeRecord` and `gameplay/inventory.cjs snapshot`) always writes
empty `stars`/`opts`, so every instance has zero lines. The card's whole job is to rewrite those
lines, so there is nothing for it to act on. `luckycard.cjs` therefore:

- serves the **wire protocol faithfully** — `handle(1105)` validates the slot holds a real
  equipment (`kind 2`) and answers `1107`; `open(ws)` sends `1106`;
- implements the **real rule** (`forgeable()` = "five identical lines"), which no instance can meet
  today, so a forge answers `1107 ok=0` with a Vietnamese notice saying the local server has no
  附加属性 system. The success branch (lines → six) is kept and unit-tested so it works the moment a
  future build gives equipment extra-attribute lines.

**Skipped, and why:** the forge's actual effect (and any card-item id, which the table does not
carry) has no substrate on this server. No lucky-draw / rewards were invented — the client has no
such feature in this build. There is no admin action, since there is nothing persistent to edit.

LOCAL rules: none beyond the two constants in the module (`NEED_LINES = 5`, `TARGET_LINES = 6`),
which are the captured rule itself.
