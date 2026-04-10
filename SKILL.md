---
name: poe-preview-export
description: Export a Poe preview link into a long image, split images, or both. Use when the user provides a `poe.com/preview/...` link and wants the result saved to a specific path or to the default Desktop folder.
---

# Poe Preview Export

Use this skill when the user wants a Poe preview exported as image files.

Run:

`node ~/.codex/skills/poe-preview-export/scripts/export-poe-preview.mjs "<poe-preview-url>" --mode <long|split|both> [--output "<path>"]`

## Workflow

1. Find the first `https://poe.com/preview/...` URL in the user's message.
2. Infer the export mode from the request:
   - `长图`, `完整长图`, `long image` -> `--mode long`
   - `分割图`, `拆成多张`, `split images` -> `--mode split`
   - `都生成`, `长图和分图都要`, `both` -> `--mode both`
3. If the user specifies an output location, pass it with `--output`.
4. If the user gives only a folder, save into that folder.
5. If the user omits the output location, save into `~/Desktop/poe-preview-exports/`.
6. Run the script once unless the user explicitly requests multiple links.
7. Reply with the generated file path or paths.

## Natural Language Handling

- Treat requests like “把这个 Poe 链接导出成长图到桌面”, “输出分割图到 `/tmp/foo`”, or “长图和分图都保存到 Downloads/poe” as direct execution requests.
- Do not ask for confirmation unless the path is ambiguous or the user asks for a destructive overwrite.
- If the user does not clearly state the mode, default to `both`.

## Notes

- The script expects a public Poe preview link matching `https://poe.com/preview/...`.
- The script depends on local Google Chrome at `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.
- The script rebuilds the embedded preview locally before screenshotting, which avoids Poe's anti-automation blank-page problem for supported preview pages.
