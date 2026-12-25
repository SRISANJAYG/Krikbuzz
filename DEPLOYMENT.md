# Deployment and reviewer availability

Deployment is the final phase. The user selected `https://github.com/SRISANJAYG/Krikbuzz`. The release needs a public HTTPS URL, WebSocket upgrades, one always-running application process, persistent PostgreSQL, and server-side provider secrets. A static-only deployment cannot run this simulator and WebSocket server.

## Prepared Render option

`render.yaml` describes one Docker web service and a private PostgreSQL 17 database in the same region. It uses paid compute plan IDs, disables automatic deploys, generates a signing secret, prompts for the Groq key, runs migrations before deploy, and health-checks `/api/health`. It does not create anything until the owner connects the repository and approves creation in Render. Review the current price shown in the dashboard before proceeding. No paid resources have been provisioned by the assistant.

The plan IDs and fields were checked against [Render's Blueprint reference](https://render.com/docs/blueprint-spec). Actual provider-side validation/deployment remains pending. Render supports [public WebSockets](https://render.com/docs/websocket). Its [free-instance limits](https://render.com/docs/free) include idle spin-down and thirty-day database expiry, so those free services do not establish the required availability through 31 January 2027 when created in late December.

1. Confirm the GitHub repository is public and created after 21 December 2026, 00:00 IST. Push the final reviewed code and ensure the default branch is `main`.
2. In the owner's Render account, create a Blueprint from that repository and review the web/database plans. The account, billing and creation approval belong to the owner.
3. Enter the replacement `GROQ_API_KEY` as a secret in the dashboard. Never commit `.env`. The generated JWT secret and database connection stay in server environment variables.
4. Confirm both resources use the same region. The database is private; the app uses the internal connection string. Do not expose the local Compose database's sample credentials publicly.
5. Review `TRUST_PROXY_HOPS=1` against the actual platform/proxy chain. Change it if another proxy is added. Keep one app instance with `REDIS_URL` empty; enable the verified Redis profile before scaling to multiple instances.
6. Deploy the selected final commit. Confirm the pre-deploy migration succeeds, the health check passes, and logs show one simulator/worker owner. The Docker image's normal command is `npm start`.
7. Record the public HTTPS URL in README and SUBMISSION.md, run the checks below, and push the updated verification evidence. With auto-deploy disabled, a documentation-only commit will not unexpectedly restart the demo.

The configuration is an option, not evidence of a live deployment. The host can be changed if the owner already has a suitable account. Any alternative must support the same long-running Node process, durable database, TLS and WebSockets.

## Public verification before submission

- Open the submitted URL in a fresh incognito window without a hosting login. Verify that scores change and the simulator keeps ticking at least once every three seconds.
- Check `GET /api/health` returns exactly `{"status":"ok"}` and `/api/matches` includes `demo`. Verify WebSocket connections use `wss://` and ordered replay after `since`.
- Run the Chrome walkthrough from the local checkout against the public URL. In PowerShell: `$env:TEST_URL='https://your-real-hostname'` then `npm.cmd run test:browser`. Clear that task-specific environment variable afterward. This creates a test fan, submits a prediction and calls Ask; use the review/demo deployment.
- Test signup/login, a fan's 403 from the admin-only simulate route, prediction lock/settlement, both browsers' leaderboard, and disconnect/reconnect convergence.
- Post respectful chat and confirm it appears in a second browser. Verify abusive content returns 422 and is absent from stored/live chat. A provider outage must return 503 rather than publishing unmoderated content. Check the real provider dashboard/logs without disclosing its key.
- Verify all three recap highlights persist. Ask for score, run rate, top scorer and recent deliveries; compare with stored facts. Verify unsupported questions are refused.
- Run `npm.cmd run test:ws -- --clients 50 --url https://your-real-hostname --output reports/ws-hosted.json`. Public targets use uncached `/api/time` samples to bound clock offset and include a 25ms drift allowance. The report's live values are conservative upper bounds, not precise one-way delay estimates. Clock disagreement makes the run inconclusive. Its default local monotonic mode is only valid on the server's host. Do not present local timings as remote results.
- Restart the hosted service once and confirm retained accounts, balls, scores, picks, chat and recaps. Recheck public access after restart.

## Availability through 31 January 2027

Keep the web service, database, provider account and any needed billing active through the entire required date. Disable sleep/expiry policies, retain database backups, and verify that the app does not depend on this laptop, a development tunnel or an interactive login. Use host health monitoring and review provider quota/hosting alerts. Future uptime cannot be certified by a single smoke test.

Background AI requests have budgets and factual fallbacks. Chat requires available moderation, so ensure interactive provider quota remains available to reviewers. Do not use fake traffic to evade provider service limits. Revoke the older Groq key exposed in the project conversation in the provider console.

## Submission gates

Confirm both final links from an incognito window, public GitHub visibility/creation time, no secret-history findings, required docs, current deployment evidence, and the three-line description. The owner must personally review the AI usage disclosure and truthfully confirm the form's authorship/understanding declaration. Links lock after submission according to the supplied form. Public deployment and form submission remain pending until these gates pass.
