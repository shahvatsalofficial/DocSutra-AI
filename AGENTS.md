# DocSutra AI — Engineering Instructions

- Source repository name: `docsutra`; creator: Vatsal Shah.
- Read `docs/CLAUDE_MASTER_BUILD_PROMPT.md`, `docs/STATUS.md`, `docs/THREAT_MODEL.md` before architecture changes.
- Never execute code snippets from untrusted documentation by default.
- Always distinguish observed, inferred and not-run test evidence. Read-only auditing is the default.
- Never expose private project content to an external model without informed authorization.
- Preserve working tests. Run `npm test` after changes.
- Keep all source inside this repository. Do not silently install global plugins or dependencies.
- Use focused commits, keep the CLI usable offline and with no AI API key.


## Work tracker and review

- Track work in JIRA project `OSC` only (`https://vatsalshahofficial.atlassian.net`). Do not create, comment, or transition ClickUp tasks. Old ClickUp IDs in history stay as history. Do not paste `steering/` into JIRA.
- OpenSSF Gold needs a second unrelated contributor and two-person review. On every pull request, request review from `vatsalshah-ai` and `vatsalshah12`. Do not claim OpenSSF Gold. Requesting those two accounts does not by itself prove a second unrelated contributor.

## Terminal timeout

Every terminal command must finish within 1-2 minutes. Split longer work. Stop a hung command at 2 minutes.
