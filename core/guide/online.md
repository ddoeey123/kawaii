# Online / multiplayer / shared state
- `var n = 0 cloud` is saved on Entry's server and shared by everyone who opens the work; `realtime` is pushed live to the other players running it at the same moment. Both are network calls: far slower than normal variables.
- Writing a realtime variable is asynchronous, and reading returns the synced copy but falls back to the local value when the synced one is empty or 0 (engine source): never let 0 be a meaningful remote value (store value + 1, or use a separate flag).
- Write on change (or every 0.2-0.5 s), not every tick. Give each player their own slot (a list index from a player id) so players never overwrite one another; use `user_id` / `nickname` for identity (empty offline).
- Remote objects: draw other players from synced x/y with the same easing as a local mover (a fraction per tick toward the target); never wait for a reply inside the main loop.
- The offline engine has no server: `play` shows only local behaviour. Keep a solo fallback, and fake other players with `play --set peerX=100,peerY=0` to check how their data is drawn.
- Many players = a list of slots plus ONE loop that draws them with clones (360 per object), not one object per player.
