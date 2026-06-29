# Meeting Ops

Turn messy meeting transcripts into structured action items and follow-up drafts — without doing it by hand.

Built for the GAPPY AI Hackathon using the [Lemma SDK](https://lemma.work).

## What it does

Paste in a meeting transcript, and the system:

1. Pulls out every action item (who owns it, when it's due, how urgent it is)
2. Saves everything to a database so nothing gets lost
3. Writes a ready-to-send Slack message summarizing the tasks
4. Also generates an email version if you need that instead

The React frontend lets you submit meetings, browse past ones, filter by owner or priority, click through status (open → in progress → done), and copy the draft with one click.

## Project structure

```
meeting-ops/
├── pod.json                  # pod metadata
├── agents/
│   ├── parser/               # extracts action items from transcript
│   └── drafter/              # writes the Slack follow-up message
├── functions/
│   ├── create_meeting/       # saves meeting record to DB
│   ├── store_items/          # saves extracted action items
│   └── store_followup/       # saves the follow-up draft
├── tables/
│   ├── meetings/
│   ├── action_items/
│   └── follow_ups/
├── workflows/
│   └── process-meeting/      # orchestrates the whole pipeline
└── meeting-ops-app/          # React frontend (Vite + Lemma SDK)
```

## How the pipeline works

```
Form intake → Save meeting → Extract action items → Store items → Draft follow-up → Save draft
```

Each step is either an AI agent (for reasoning) or a function (for DB writes). The frontend polls the workflow in real time and shows progress as it runs.

## Running locally

```bash
# Import the pod into your Lemma workspace
lemma pods import . --dry-run   # validate first
lemma pods import .             # then deploy

# Frontend
cd meeting-ops-app
npm install
npm run dev
```

The app needs a `.env.local` with your Lemma workspace URL and app ID. Copy `.env.example` to get started.

## Tech stack

- **Lemma SDK** — agents, workflows, tables, and the React hooks
- **React + TypeScript** — frontend, built with Vite
- **lucide-react** — icons
- **@tanstack/react-query** — data fetching

## Demo

Live at: [meeting-ops-app.apps.lemma.work](https://meeting-ops-app.apps.lemma.work)
