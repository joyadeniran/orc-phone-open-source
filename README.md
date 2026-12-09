# Orc Phone | Standalone open-source implementation

**Run a GitHub engineering action with a phone call.** This MIT-licensed implementation reproduces the central Crost hackathon workflow independently of Crost's commercial platform. It contains the actual signed Twilio ingress, keypad pairing, ConversationRelay WebSocket, conversational Gemini integration, repository-scoped GitHub API, action-specific confirmation and status evidence. It does not depend on crosthq.com, Supabase, a Crost session or private source.

The original Crost product and its deployed Render gateway are separate components. This repository does not relicense Crost. The standalone edition intentionally omits the full business operating system, multi-tenant workspace storage, arbitrary code edits, Daytona feature orchestration and mission execution. It supports listing a single approved repository and its branches, creating an orc/ branch from main, and opening a draft PR for an existing changed orc/ branch. No merges. No arbitrary shell or model-driven tool execution.

## Architecture

```mermaid
flowchart TD
 A[Telephone] --> B[Twilio Programmable Voice and Gather]
 B --> C[Signed webhook and single-use pairing]
 C --> D[ConversationRelay WebSocket]
 D --> E[Orc agent]
 E --> F[Gemini speech-only conversation]
 E --> G[Exact scoped GitHub proposal]
 G --> H[Four-digit keypad confirmation]
 H --> I[GitHub REST API]
 I --> J[Verified result]
 J --> D
 K[Authenticated demo page] --> C
```

## Run locally

Prerequisites: Node.js 22+, npm, a Twilio account with ConversationRelay enabled, an inbound voice number, an HTTPS host that supports WebSockets, a fine-grained GitHub token restricted to **one disposable repository**, and optionally a Gemini API key for open conversation.

1. Clone this repository and run `npm install`, then `npm test` and `npm run check`.
2. Copy `.env.example` to `.env` and fill in your own values. Generate a random demo access token with `openssl rand -hex 32`. Never commit credentials. Use a GitHub fine-grained token with Contents read/write, Pull requests read/write, Metadata read, and access only to your disposable repository (for example a fork of https://github.com/joyadeniran/orc-judge-lab). Do not give it access to personal or production repositories.
3. Configure PUBLIC_BASE_URL with your exact public HTTPS origin, without a path. Start with `node --env-file=.env src/server.js` or deploy the Node service to a TLS-enabled host with WebSocket support. One instance only. `GET /health` checks process availability, not provider authentication.
4. In Twilio Console, configure your **dedicated test phone number**'s inbound voice webhook as POST https://YOUR-HOST/voice. Enable ConversationRelay in the account. Twilio signs both the form webhooks and WebSocket upgrade. Use a valid voice and ensure your Twilio account supports the configured TTS provider.
5. Open the hosted homepage. Enter your separate DEMO_ADMIN_TOKEN and generate a 16-digit code. Dial your configured number and enter the digits within 3 minutes. The code is consumed once. Do not speak it.
6. Ask "What repositories can you access?" then "Create a branch called judge demo 1234". Listen to the exact action and type the spoken four-digit code. Verify the new orc/judge-demo-1234 branch in GitHub. Use a unique name each time. Ask "Are you done?" or use the demo page's Action status button. For a draft PR, first make a real change on a demo branch using your own GitHub account, then ask "Open a draft pull request from orc/BRANCH". The agent never merges.

## Security and scope

- Single demo workspace and one active call per process. Codes are keyed digests and expire in three minutes. Eight wrong pairing attempts invalidate a code. Relay nonces are single-use and expire in 45 seconds; sessions are call-SID-bound, fifteen minutes, twenty turns. New pairing revokes old access.
- Four-digit action codes expire in five minutes, with three attempts. The exact proposal is consumed before the GitHub write; branch references are never force-updated. Base/head commits are rechecked, and the agent only announces success after validating the provider response. Check GitHub before retrying any uncertain result. Interruption suppresses stale speech; it does not cancel an external request already underway.
- Each call is written to the host log as one line per event (caller words, Orc replies, interruptions, pairing result) so it can be reviewed afterwards. Runs of four or more digits are masked, so pairing and confirmation codes are never logged.
- The Gemini model never receives tokens or approval codes and cannot invoke tools. Tool requests use constrained deterministic command grammar. No persistence or general Crost account access. State and evidence are in memory, reset on process restart, and active session status is cleared at disconnect. The GitHub branch/PR is durable evidence. This is a small judge demo, not a production-grade multi-tenant phone service.
- Keep the demo token private and distribute only to authorized judges. A dedicated deployment and dedicated Twilio number are recommended; do not redirect a production number without verifying the new service. Calls and provider requests can incur normal provider charges. Use provider-side usage limits. Keep the service running until judging ends.

## Tests

`npm test` uses synthetic fixtures and mocked GitHub/Gemini responses. It tests signed ingress, pairing and nonce replay, expiration, action approval, wrong-code limits, and verified branch creation. These tests do not represent a real call. For submission, record and verify a live telephone call with the actual deployed standalone edition, and supply the judge access instructions privately.

## Licensing

MIT. The implementation is newly authored for the standalone demo. The signed webhook and relay pattern follows the original MIT-licensed Wrong Number gateway (https://github.com/joyadeniran/wrong-number-voice-ai); see NOTICE. The existing Crost application is not covered by this licence.
