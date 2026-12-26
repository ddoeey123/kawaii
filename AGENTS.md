# kawAII

This repo is the kawAII tool (an Entry / playentry.org work builder). The user may hand you its URL and ask to set it up or to make an Entry work. The user prepares nothing: you do the installing, after they approve it. Talk to the user in their language.

1. Before any install command, check what is already there: `node -v` (22 or newer; the tessvm runner needs 22.6), `git --version`, and Edge or Chrome.
2. Send ONE approval request and wait for the answer. For each missing item say what it is, why kawAII needs it, and what happens without it. Include the engine download so you do not have to ask again:
   - Node.js 22+: runs kawAII. Without it kawAII cannot be used.
   - Git: fetches kawAII and the engine. Without it kawAII cannot be used.
   - Entry engine (about 160 MB, downloaded from Entry's GitHub and npm; no Entry app needed): runs works to test them. Without it `.ent` files can be built but not tested.
   - Chrome, only if neither Chrome nor Edge is installed: the engine runs in it. Without it works cannot be tested.
   Testing and `kawaii upload` drive that browser themselves, so no browser tool of yours is needed. Say that Windows may show an administrator prompt. If the user refuses a required item, tell them kawAII cannot be used and stop; do not work around it.
3. Install what was approved with the system package manager (winget, brew, apt...); if there is none, use the official installer.
4. `npm install -g github:ddoeey123/kawaii` (the same command later updates it; then run `kawaii setup .` again in work folders). If that fails, clone the repo and use `node <clone>/bin/kawaii.js` wherever `kawaii` appears below.
5. `kawaii doctor`. If `problem` says the engine is missing, run `kawaii engine install`.
6. Pick a work folder: the one the user names, otherwise a new folder under the current one. Never inside this repo or the install folder.
7. In it run `kawaii setup .` once and show the output to the user.
8. Read `kawaii help guide` and follow it. Use `kawaii help` to find other topics.

On Windows:

- A new shell may not see a program you just installed. Until the AI app is restarted, start each command with `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`.
- If PowerShell says running scripts is disabled, use `npm.cmd` and `kawaii.cmd`. Do not change the execution policy.

Rules:

- The code is PolyForm Strict: do not modify or redistribute it. If you find a bug, tell the user to report it in Issues.
- Never remove the maker name `ddoeey123` from README.md and package.json, or the maker memo the tool puts in each object of a work.
