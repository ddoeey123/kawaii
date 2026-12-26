# RPG / story games
Thin request? Deliver: explore, talk, fight, level up, one shop, a boss, an ending.
- Content is data: lists by id for monsters (hp, attack, reward), items (price, effect) and experience per level; ONE battle routine and ONE shop routine index them, never a script per item.
- Dialogue: lines in a list, typed out one character per tick (`write(substr(line, 1, i))`), next line on a key or click.
- World: one scene per area, or one scrolling map; quest progress in flag variables.
- Saving across runs needs cloud lists indexed by player id: ask first (help online).
