# Holdfast

A website that rewrites stiff or robotic text into natural prose, while names, figures, citations and document formatting stay exactly as they were. This is phase 1: editor, rewriting engine, format preservation, file import and export. Accounts, billing and the admin dashboard are not built yet; see `docs/CHECKLIST.md`.

## Run it on your computer

You need Node.js 22.18 or newer.

The download includes a ready-made build, so the quickest start is:

```
node dist/server.js       # opens on http://127.0.0.1:3000
```

To change the code and rebuild:

```
npm install
cp .env.example .env      # then add a key, see below
npm run dev               # opens on http://127.0.0.1:3000
```

Without an API key the site runs, but only with the built-in clean-up: fixed corrections such as "in order to" to "to". Natural rewriting needs one of these in `.env`:

| Provider | Set | Notes |
| --- | --- | --- |
| Anthropic Claude | `ANTHROPIC_API_KEY` | Model defaults to `claude-sonnet-5-6` |
| OpenAI | `OPENAI_API_KEY`, `OPENAI_MODEL` | `OPENAI_BASE_URL` also accepts compatible services |
| Google Gemini | `GEMINI_API_KEY`, `GEMINI_MODEL` | |
| Ollama (local) | `OLLAMA_MODEL` | Private, no per-request fee; quality depends on the model |

Set up several and visitors can choose. For one-click PDF downloads, set `CHROME_PATH` to Chrome or Chromium.

**Costs.** Outside providers charge you, the site owner, per token. A rewrite uses very roughly 3.5 tokens per word plus instructions, more when a paragraph has to be retried. Fill in the price settings to show estimates. Set `DAILY_WORDS_PER_VISITOR` before opening the site to the public: without accounts, that and the per-minute limit are your only guard against someone running up your bill. Set a spending cap with the provider too.

## Put it online

```
docker build -t holdfast .
docker run -d --env-file .env -e HOST=0.0.0.0 -p 127.0.0.1:3000:3000 --memory 1g holdfast
```

Put a reverse proxy with HTTPS in front (Caddy: `your.domain { reverse_proxy 127.0.0.1:3000 }`), set `TRUST_PROXY=1`, and allow request bodies of 30 MB and response times of 5 minutes. Without Docker: `npm run build`, copy `dist/` and `.env` to the server, run `NODE_ENV=production node dist/server.js` under systemd as an ordinary user. Before launch, add your name and contact details to `src/client/privacy.html`.

Limits are held in memory, so they reset on restart and are per process. Run one instance until phase 2 moves them to a database.

## How it keeps formatting safe

1. The document becomes a tree of blocks, each with an id. Formatting is stored in the tree.
2. Facts are found and replaced by numbered locks; formatted stretches by numbered tags.
3. The model sees only text, locks and tags, and must return JSON with the same ids.
4. Every returned paragraph is checked: each lock and tag present exactly once, no new figures, links or quotations, sensible length, one paragraph.
5. A paragraph that fails is retried with the reason. If it still fails, the original is kept and listed for the user.
6. Locks are filled from the **original**, never from the model's reply.
7. Word files are edited in place. Only changed paragraphs are replaced; every other byte of the document's XML stays. The finished file is re-opened and compared before it is handed over.

## Folders

```
src/core      document model, fact locking, tagging, validation, diff, prompts, clean-up
src/formats   Word, PDF, RTF, HTML, Markdown and text readers and writers
src/server    API, limits, security headers, PDF printing
src/server/providers   one adapter per AI provider
src/client    React interface
tests         unit, format, API and browser tests, with sample files
docs          security, testing report, checklist, limitations, licences
```

## API

| Route | Body | Returns |
| --- | --- | --- |
| `GET /api/config` | | providers and limits, never keys |
| `POST /api/rewrite` | up to 40 blocks, settings, task, context | per block: `rewritten`, `unchanged` or `kept` with a reason |
| `POST /api/summarize` | texts, settings | summary points |
| `POST /api/pdf` | document tree, title | PDF |
| `GET /healthz` | | `{"ok":true}` |

To add a provider, add one entry in `src/server/providers/index.ts`.

## Tests

`npm test` runs the engine, format and API tests. `npm run test:browser` drives the built site in Chrome (set `CHROME_PATH`).
