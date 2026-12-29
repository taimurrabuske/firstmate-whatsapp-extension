# Firstmate WhatsApp extension

A standalone, private extension for talking to Firstmate while away through WhatsApp, using either **Message yourself** or one explicitly selected second number.
It adds no messaging API fees, paid gateway, or model calls.
It uses the free unofficial [Baileys linked-device client](https://baileys.wiki/).
The computer running Firstmate must stay online; existing agent and connectivity costs still apply.

Firstmate's repository stays unchanged.
The extension uses its installed inbox, AFK validator, status classifier, and wake library.
It does not copy Firstmate source or change its permissions, AFK schema, or supervisor ownership.
Telegram fallback is implemented but optional and inactive until explicitly paired. WhatsApp needs no Telegram account or bot token.

## Install and pair

Requires Node 20 or newer, Bash, jq, and an installed Firstmate home.
From this repository:

```bash
npm run setup
export FM_HOME=/absolute/path/to/firstmate-home
# Only needed if Firstmate's scripts live somewhere other than FM_HOME:
export FM_CODE_ROOT="$FM_HOME"
./bin/fm-whatsapp.sh pair
```

On your phone, open **WhatsApp → Settings → Linked devices → Link a device** and scan the QR.
For a local image, use `pair --qr-file /absolute/private/path/pair.qr.svg`.
The image is removed after pairing or a clean stop.
Keep QR images private; do not upload them to a sharing site.

Start the bridge and leave it running:

```bash
./bin/fm-whatsapp.sh run
```

To keep it running across logins and reboots, let this checkout write its systemd user unit, then enable it:

```bash
./bin/fm-whatsapp.sh install --systemd
systemctl --user daemon-reload && systemctl --user enable --now firstmate-whatsapp.service
```

The unit comes from `systemd/firstmate-whatsapp.service.in`; edit the template here, never the installed copy, and rerun `install --systemd` after moving this checkout.
A reboot cannot jam the bridge: a run lock left by an exited process, or recorded before the current boot, is reclaimed at the next start, while a live bridge still refuses a second instance.

To use a second number, stop the bridge and run `./bin/fm-whatsapp.sh recipient +COUNTRYNUMBER` before starting it again.
Only that number's incoming private messages will be accepted; messages from other contacts and outbound echoes are ignored.
Use `recipient self` to restore Message yourself.
Recipient changes require empty inbound and outbound queues so pending messages cannot silently move to another person.
The phone number is stored only in private local state.
After startup, `./bin/fm-whatsapp.sh ping` sends a connection-test greeting to the selected chat.

In another terminal with the same environment, enable AFK notifications:

```bash
./bin/fm-whatsapp.sh enable
./bin/fm-whatsapp.sh status
```

Use Firstmate's ordinary AFK procedure to enter away mode.
The extension requires a confirmed AFK record before sending automatic questions and ordinary proactive alerts. The explicit `notify --urgent` command is the exception.
Responses to an accepted phone request work with or without AFK mode.
Its enablement is separate from Firstmate's stored `reach_channels: none` profile, which remains unchanged.
It observes subsequent confirmed AFK sessions until disabled.
Firstmate retains hold-for-return behavior whenever a response is unavailable.

## Talk from your phone

In the configured chat (Message yourself by default, or the chat with the linked account from your second number):

- `status` reads recorded fleet status without waking Firstmate.
- `pending`, `blocked`, and `last result` show this chat's recorded remote requests, progress, and outcomes.
- `decisions` reads currently open Firstmate decisions, including outside AFK.
- `more` continues the previous long summary.
- `Please check the failing simulation` saves a request and wakes the existing supervisor.
- `help` shows the command summary.
- Reply to a delivered Firstmate question to include its persisted context with your answer.

No prefix is required: ordinary text goes directly to Firstmate as a request.
These exact summary commands and the notification preferences below are local shortcuts, ignoring case and surrounding whitespace.
The older `!fm status`, `!fm help`, and `!fm note TEXT` forms remain accepted.
You can read the same recorded summaries from the operator terminal with `./bin/fm-whatsapp.sh summary <shortcut>` (for example `summary pending` or `summary last result`), using the same environment as the bridge.

The supervisor must be running and handling its inbox to answer conversational requests.
Each note includes the path to this extension's [supervisor skill](skills/whatsapp-delegate/SKILL.md) and a reply command.
No installation into Firstmate's tracked skill directory is required.
Phone messages do not themselves end AFK mode or execute decisions.
The bridge's immediate “saved” receipt is distinct from Firstmate's eventual answer.
Each request carries a durable ID and an explicit `received`, `picked-up`, `working`, `waiting`, `completed`, or `failed` state. Recent requests and answers supply bounded context to unquoted followups on the same authenticated route. Only the controller's explicit final reply records completion. An unanswered request can re-ring its existing wake up to three times; it never creates a second request or takes controller ownership. See [request lifecycle](docs/requests.md).

Send a screenshot, a supported document, a voice note, or a short video clip from the same allowed chat. Voice transcription and video inspection run locally using ffmpeg and whisper.cpp when [configured](docs/media.md); `./bin/fm-whatsapp.sh voice-config set FFMPEG WHISPER MODEL [LANGUAGE]` validates absolute local paths (or an installed catalog model name) and writes the private configuration, with `voice-config inspect` and `voice-config remove` to read or clear it. Supported whisper.cpp models are installed only by explicit operator command: `./bin/fm-whatsapp.sh voice-model install NAME` downloads one over HTTPS into private state with pinned checksum verification, and `voice-model list` / `voice-model remove` manage installed models; nothing downloads automatically. Media is privately staged before handoff; limits are 8 MiB for images, 15 MiB for documents, 10 MiB / thirty minutes for voice, and 20 MiB / thirty minutes for video (MP4, WebM, or QuickTime; magic-byte checked). A successfully transcribed voice note is delivered as the instruction itself (the private transcript, with a bounded preview in the note), so no separate caption is needed. A video clip is handed off with its private path, duration, dimensions, audio-track presence, up to three representative keyframe stills the controller reads with its own image tools, and a local audio transcript when the clip has speech; the note states plainly that keyframes are stills and motion is not analyzed, and unavailable or failed inspection/transcription is reported explicitly without blocking the request. Captions and media metadata are never executed as commands; failed transcription is reported as an explicit non-command result. Forwarded, view-once, and wrapped media are refused.

## Notifications

Completions, failures, and open decisions can alert during confirmed AFK sessions. Progress alerts default off. Preferences persist locally:

```text
alerts
alerts progress on
unsubscribe project PROJECT
subscribe task TASK
quiet 22:00-08:00 America/New_York
digest 15
```

Task preferences override project preferences; unspecified tasks/projects remain subscribed. Use `alerts off`, `quiet off`, or `digest 0` to disable each feature.
Any of these commands also works from the operator terminal: `./bin/fm-whatsapp.sh preferences alerts progress on`. Decisions bypass the digest timer by default, but still respect quiet hours; `alerts decisions urgent off` delays them too. Decisions always arrive separately so quoting one identifies its exact task/key. Long digests retain complete events across multiple messages. Returning from AFK expires its unsent proactive alerts. Direct request replies remain available. [Notification details](docs/notifications.md).

## Connect the controlling Firstmate

Saving an inbox note alone does not reliably wake an idle Firstmate.
Install this repository's small `whatsapp-inbox` process-event package once per home so its existing watcher surfaces saved phone requests to the active controller.
The package uses Firstmate's supported external binding interface and leaves its source repository unchanged.
The controller must remain running with its ordinary watcher healthy.

Set `FM_DELEGATE_STATE` to the same absolute per-home state directory used by the bridge, if you override it, and `FM_HOME`/`FM_CODE_ROOT` as above.
From this extension's checkout, after pairing:

```bash
./bin/fm-whatsapp.sh install --dry-run   # show what would change
./bin/fm-whatsapp.sh install
```

`install` stages the adapter package outside every checkout, under `${XDG_DATA_HOME:-~/.local/share}/firstmate-whatsapp/inbox-adapter-<version>-<content digest>/`, writes the source configuration once to `$FM_DELEGATE_STATE/inbox-adapter.json`, and compares Firstmate's binding with what this checkout ships.
It never binds or registers anything itself: the active Firstmate owner loads its `process-event-sources` skill and runs the exact commands `install` prints.
For a first installation those are `fm-extension.sh bind`, `fm-procevent.sh register-extension`, and `fm-procevent.sh reconcile`.
For an upgrade they retire the old registration and binding first, in the order Firstmate's retirement contract requires, with the registered binding digest filled in; the registration token stays in Firstmate's record and is never printed.
An existing source configuration is never rewritten, because a live registration references it; `install` reports a difference instead.
`doctor` reports when Firstmate binds an older adapter, or when the installed systemd unit differs from the template.

Confirm the source is reported `live`; a registration alone does not prove a runner is listening.
Preserve the exact token-bound retirement command printed during registration if the source must later be removed.
Do not run the polling entrypoint or `fm-procevent.sh start` in a conversational turn.
Package upgrades require owner-matched source and binding retirement after handling existing captured results; replacing the staged files does not alter an installed binding.

Events reference the existing pending inbox notes and the external reply skill, without copying phone text into the wake.
Only Firstmate decides how to handle the requests and acknowledges its notes and captured results.
The adapter retains the exact result across retries before capture, then checks durable capture before advancing its cursor; empty polls rescan under the same request identity.
Handled inbox notes are skipped even if their transport receipt still says `saved`.
The cursor is derivable state: a changed configuration binding or corrupt cursor bytes reset to a fresh cursor and rescan every still-saved note, while an unknown cursor schema or invalid cursor contents fail closed for operator inspection.
Changing `poll_ms` alone does not reset the cursor, and handled-note suppression entries are pruned so the seen set stays bounded.
The source polls for at most 30 seconds per invocation and stays registered between requests.
It reads local task metadata and requires no network or credential access; it never changes AFK mode.
This closes the missing wake path, but does not promise exactly-once actions or delivery if local durable state is lost.

## Reply from Firstmate

The supervisor uses the exact message key and environment in the received envelope, with its answer on stdin:

```bash
printf '%s\n' 'The simulation finished; the result meets the stated target.' |
  ./bin/fm-whatsapp.sh reply "$MESSAGE_KEY"
```

`reply` requires a published authenticated request on the current account, recipient, and Firstmate configuration.
It refuses unknown message keys, uncertain handoffs, and route changes.
Identical responses to the same request are deduplicated. For acknowledgement and progress, use `progress MESSAGE_KEY picked-up|working|waiting|failed` with detail on stdin. Use `reply` for the successful final result. Use `reply-file MESSAGE_KEY /absolute/report.pdf` to attach a requested plot or image (PNG/JPEG/WebP), PDF, CSV, or JSON file, followed by the final text reply. Never attach `.txt` or `.md` reports: deliver text and markdown reports as `reply` text converted to WhatsApp's supported subset (bold `*x*`, italics `_x_`, strikethrough `~x~`, backtick code, `-` bullets, numbered lists, `>` blockquotes; headers rewritten as bold lines, links flattened to `text (url)`, images/tables/horizontal rules rewritten or dropped), splitting long reports into ordered reply parts (1/N, 2/N, …) within the 3500-character reply cap; see the [delegate skill](skills/whatsapp-delegate/SKILL.md).
Plain `notify` queues proactive messages only while the delegate is enabled and Firstmate is in a confirmed AFK session. For an urgent alert such as a failed nightly check, use:

```bash
printf '%s\n' 'Nightly validation failed.' | ./bin/fm-whatsapp.sh notify --urgent
```

The delegate must still be enabled. The alert is bound to the configured private chat and any paired Telegram fallback; the command takes no recipient argument. Urgent alerts do not require an AFK session or follow notification preferences. They do not grant approval or authority, and queueing does not confirm delivery.
A result longer than one transport message is split deterministically into ordered, size-bounded parts on whole-character (never surrogate-pair or CRLF) boundaries; each part keeps a stable identity, so retries never duplicate, skip, or reorder a piece, and identical replays still deduplicate.

Ordinary help/status/receipt replies work while the bridge is running, including outside AFK.
Automatic notices cover current decisions and new completion/failure/progress records for tasks that still have local metadata. The first observation of an AFK session suppresses historical outcomes. Fleet status and remote request lifecycle are separate views.

## Optional Telegram fallback

WhatsApp remains the primary transport. Telegram makes no network requests until configured. If needed, create a bot through Telegram's official @BotFather, store its token in an absolute, owner-only mode-600 local file, and obtain your exact numeric Telegram user ID through a trusted local account/session. Stop the bridge, finish queued work, and run:

```bash
./bin/fm-whatsapp.sh telegram-config /absolute/private/bot-token TELEGRAM_USER_ID
./bin/fm-whatsapp.sh run
```

Start a private conversation with your bot from that user. Only that exact user/private chat is accepted; groups and other users are ignored, and forwarded messages from that user are refused with a one-line explanation. The token never belongs in chat, command arguments, Git, or logs. Telegram accepts text requests and the same summaries/preferences, and can return text or requested report files. A requested PNG, JPEG or WebP image sent with `reply-file MESSAGE_KEY /absolute/plot.png` for a Telegram request arrives in the paired private chat as an inline photo, with the caption from stdin; PDF, CSV and JSON files arrive as documents (see [Outbound images on Telegram](docs/media.md#outbound-images-on-telegram)). It also accepts the same inbound media as WhatsApp from that person: voice notes and audio (transcribed locally through the same offline whisper.cpp configuration), photos, supported documents (PDF, plain text, CSV, JSON, JPEG/PNG/WebP files), HTML mockups sent as a `.html`/`.htm` document (Telegram only; see [media](docs/media.md)), and video clips and round video notes (MP4, WebM, QuickTime; 20 MiB / thirty minutes), with the same size limits, magic-byte checks, private storage and retention; a caption is passed along as context. Files are fetched only from `api.telegram.org` through the Bot API's `getFile`, and the token-bearing download URL is never stored or logged. Animations/GIFs, stickers, contacts, locations, forwards, unsupported formats and oversized media from that person are not accepted; the bot replies once saying why, and an attachment that cannot be downloaded or staged is reported back with its failure stage (see [media](docs/media.md)).

After a two-minute WhatsApp outage, newly queued responses with an explicitly bound Telegram fallback may be delivered there. Older unbound messages are held on their original route. Pairing or token changes cannot redirect old replies to a new recipient. Telegram continues running when WhatsApp requires re-pairing, provided the bridge already has an authenticated WhatsApp identity.
Outbound delivery on both transports follows enqueue order (durable sequence, never filesystem hash order), so multi-part results and digest pages arrive in order across restarts and retries.
That keep-alive decision reads only the durable local Telegram configuration, so a transiently unreadable token file cannot stop a configured fallback; failed deliveries are reported and retried instead. Ordinary proactive fallback alerts retain all AFK and preference gates. When WhatsApp is down, `notify --urgent` is eligible for the paired Telegram fallback on the next delivery pass without waiting two minutes. An unavailable report attachment backs off and retries like a failed send instead of stalling the fallback tick. Telegram's server receipt does not prove human readership; a crash after a send but before its local receipt can duplicate a message. No paid messaging feature is used. Telegram is **not activated** by installing the addon.

## Private state and lifecycle

Bridge credentials, queues, receipts, and settings live outside Firstmate under the per-home directory `${XDG_STATE_HOME:-~/.local/state}/firstmate-whatsapp/<home-hash>/whatsapp/`, where `<home-hash>` derives from the canonical `FM_HOME`.
Set `FM_DELEGATE_STATE` to an absolute directory to select another private location.
`FM_STATE_OVERRIDE`, when used, selects Firstmate's state only.
The extension binds its state to one Firstmate home to prevent accidental reuse.
Directories are mode 700 and state files mode 600.
Never commit or share these files.

`disable` stops automatic AFK notification eligibility and prevents urgent alerts from being queued or delivered while disabled; stop `run` with Ctrl-C to stop all bridge traffic.
Stopping preserves the linked session; unlink it from the phone to revoke it.
The runtime can be supervised by an existing process manager using the same explicit environment.
Do not launch a second copy against the same state directory.
After an unclean shutdown or a reboot, `run` reclaims a `run.lock` whose recorded process has exited or was started before the current boot; a lock with no readable owner still needs manual inspection.
A WhatsApp connection attempt that neither opens nor closes within one minute (for example, when the server answers the WebSocket handshake with an HTTP error) is retired and retried with the usual backoff, logging `WhatsApp connection attempt stalled; reconnecting`, so the bridge does not stay in `reconnect pending` forever.

`./bin/fm-whatsapp.sh doctor` is a read-only diagnostic for operators and process managers.
It classifies bridge health and recovery posture without connecting: connected versus disconnected transports, live versus stale single-instance lock ownership (including lock age and a lock recorded for another Firstmate home or private state directory, which usually means the service manager exports a mismatched `FM_HOME` or `FM_DELEGATE_STATE`), queued, pending, and uncertain request counts, handoff receipts left uncertain or mid-publication by an interrupted bridge, inbox wake adapter configuration and controller watcher beacon liveness, and fresh connected health that no live lock owns.
Each finding names the exact safe next action, such as aligning the service-manager environment or comparing a handoff receipt with Firstmate's pending and handled inbox.
Diagnostics never remove a lock (only `run` reclaims a stale one), retry an uncertain handoff, restart a service, or mutate queues, and they never print credentials, phone numbers, or message bodies; recovery stays manual and bounded by inspection.

Inbound messages are accepted only from the selected private chat.
Other contacts, groups, forwarded content, history, and unsupported media are ignored. Text is handed to the controller as a request, never evaluated as shell code by the bridge.
Accepted requests are journaled before handing off to Firstmate.
The adapter recovers already-published inbox notes instead of blindly submitting duplicates.
If the inbox helper was interrupted and publication cannot be proved, the request stays pending for operator inspection.
Its private `whatsapp/handoffs/` receipt preserves the exact envelope and publication phase.
Check both Firstmate's pending and handled inbox and ensure the old helper has exited before attempting recovery; do not delete the receipt and blindly retry a potentially delivered instruction.
Notifications wait for a matching server acknowledgement; this does not prove that a person read them.
Outbound delivery is journaled: a durable receipt is written before the queued entry is removed, so a restart after a crash between those steps recovers without a second send.
Sends the server accepted but whose local receipt was lost can still duplicate on retry: delivery is at-least-once, never exactly-once.
Delivery receipts are retained for 24 hours like inbound receipts; within that window duplicate suppression and quoted-reply context are provable, and unsent queued messages never expire on their own except proactive alerts whose session ended or whose decision is no longer open.
See [the outbound delivery journal](docs/delivery.md).
Offline queues retry, and questions from ended AFK sessions or resolved decisions expire.

### Damaged records are quarantined, never silently dropped

Every record is written atomically (temporary file plus rename), so a record that later fails to parse, exceeds its size bound, is a symlink, or carries an incompatible future schema is treated as damage, not as empty state.
Readers move such records byte-preserved into `whatsapp/quarantine/<bucket>/` with a `.meta.json` sidecar (origin, time, reason) and continue with the healthy siblings, so one poisoned record can never wedge the whole queue while nothing is destroyed.
Open requests, uncertain handoffs, pending replies, and undelivered queue entries always survive; if one of them is quarantined, restore it by hand after inspection.
`doctor` reports the quarantine contents and flags an unusually large quarantine as a problem.
I/O errors (for example permissions) still fail closed instead of quarantining.

### Bounded retention deletes only proven terminal artifacts

The bridge's periodic sweep (`bin/fm-whatsapp/retention.mjs`) applies one explicit 30-day horizon:
handled handoff receipts of terminal requests, terminal request records without unresolved handoffs, and attachment content nothing unresolved references are removed.
Delivered send receipts expire separately through `Store.pruneSent` on their documented 24-hour boundary, which also keeps the receipt count cap honest.
Open requests, `uncertain` handoffs, pending replies, undelivered queue entries, and quarantined records are never deleted by the sweep.
Stale `.tmp` litter from interrupted atomic writes (older than an hour) is swept from queue buckets, never from `auth/`.
Configuration and credential files (`identity.json`, `recipient.json`, `home.json`, `telegram.json`, notification preferences) stay fail-closed when damaged: the bridge refuses to guess and doctor points at the file.

## Validation

This repository uses local validation only; GitHub Actions is disabled and no CI workflow is installed.

```bash
npm run check
npm test
FM_TEST_CODE_ROOT=/absolute/path/to/unchanged/firstmate npm test
FM_TEST_CODE_ROOT=/absolute/path/to/unchanged/firstmate node --test test/*.test.mjs
```

Transport tests use fake sockets and temporary homes.
Integration tests use an installed Firstmate with temporary operational state and do not touch the real supervisor.
Live pairing and a real phone round trip remain separate acceptance checks.
WhatsApp can disconnect unofficial clients; the optional paired Telegram fallback stays in this independent repository.
