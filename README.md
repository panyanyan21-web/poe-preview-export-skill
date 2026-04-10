# Poe Preview Export Skill

Export a `poe.com/preview/...` link into:

- one long image
- split images for each chart/card
- or both

It is designed for Codex custom skill installation, so after installation you can use it directly in the Codex chat window.

## Features

- Accepts a Poe preview link
- Supports `long`, `split`, or `both`
- Lets the user specify an output file or folder
- Defaults to `~/Desktop/poe-preview-exports/`
- Rebuilds the preview locally to avoid blank screenshots caused by Poe/Cloudflare checks

## Install

### Option 1: Install from GitHub in Codex

After you publish this repository to GitHub, install it in Codex with:

```text
$skill-installer install https://github.com/<your-account>/poe-preview-export-skill
```

Then restart Codex so the new skill is discovered.

### Option 2: Manual local install

Copy this repository into:

```text
~/.codex/skills/poe-preview-export
```

Then restart Codex.

## Use In Codex Chat

Examples:

```text
$poe-preview-export https://poe.com/preview/abc123 生成长图
```

```text
$poe-preview-export https://poe.com/preview/abc123 只要分割图，保存到 /Users/me/Desktop/my-poe-images/
```

```text
$poe-preview-export https://poe.com/preview/abc123 长图和分图都生成，输出到 /Users/me/Desktop/result.png
```

If the path is omitted, files are saved to:

```text
~/Desktop/poe-preview-exports/
```

## CLI Usage

The skill runs this script internally:

```bash
node ~/.codex/skills/poe-preview-export/scripts/export-poe-preview.mjs "<poe-preview-url>" --mode both
```

Optional output path:

```bash
node ~/.codex/skills/poe-preview-export/scripts/export-poe-preview.mjs "<poe-preview-url>" --mode split --output "~/Desktop/poe-preview-exports"
```

## Output Rules

- `--mode long`: generate only the combined long image
- `--mode split`: generate only per-chart split images
- `--mode both`: generate both the long image and the split images
- If `--output` is a folder, files are created inside that folder
- If `--output` is a `.png` file path:
  - the long image uses that filename
  - split images use the same filename stem with `_part01`, `_part02`, etc.

## Requirements

- macOS
- Google Chrome installed at:

```text
/Applications/Google Chrome.app/Contents/MacOS/Google Chrome
```

- Node.js 18+

## Repository Layout

```text
poe-preview-export-skill/
├── SKILL.md
├── README.md
├── LICENSE.txt
├── agents/
│   └── openai.yaml
└── scripts/
    └── export-poe-preview.mjs
```
