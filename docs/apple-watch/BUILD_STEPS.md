# Build steps: Voice Notes on Apple Watch

The reasons, screens and data shapes are in `PLAN.html` beside this file. Status: built on 24 December 2026, all steps at once, because the owner asked for one check of the finished product. What only a real watch and iPhone can show is still open: see "Not yet verified" in the README. The steps below are the plan as it was; the code is described in the README. Step 8 changed: the owner wants nothing to sign in to for the watch, so there is no password box.

## Rules

1. Work one step at a time. Before starting a step, confirm that its dependencies and decisions are resolved.
2. If you hit anything this plan does not cover, stop and ask. Do not guess.
3. After each step, run its done-when check and its tests, then update the step's status here.
4. Steps 3 and 4 are experiments with a stop sign after each (G1, G2). Do not start step 5 until both are answered.
5. The watch's copy is deleted only by a confirmed message from the iPhone, or by the owner. No timeout, clean-up or error path may delete audio. The one exception is a stray tap, as step 5 defines it.
6. Watch audio never goes into RecordingStore's Recordings folder on the iPhone.
7. No change to supabase/setup.sql, the server worker or how the iPhone's own recorder behaves is planned. If one seems needed, stop and ask. Two pieces of its code move without changing what it does: SilenceWatch (step 2) and the join (step 7).
8. Merging to main puts the web app live. Only the owner merges.
9. Never put a password, token or key in code, logs or test output. This repository is public.
10. Read the current Apple page for each API before using it, and the Next.js guide in node_modules/next/dist/docs/ before changing web code (AGENTS.md).

## Decided values

| ID | Rule | Status |
|---|---|---|
| D1 | Build this, or use Voice Memos on the watch and import? **Build. Voice Memos costs nothing and works today, but needs several taps for every meeting. Keep it as the fallback.** | Decided: You asked for the app |
| D2 | How do recordings travel? **Through the iPhone** | Decided: iPhone always with you |
| D3 | Must they go without you opening the iPhone app? **By itself** | Decided: By itself |
| D4 | When does the watch delete its copy? **Right after the server confirms** | Decided: Right away |
| D5 | How does the iPhone app sign in for background uploads? **Nothing to type. The page, where you are signed in already, fetches a one-time code from this app's server and hands it to the iPhone app, which turns it into a sign-in of its own.** | Decided: No sign-in for the watch |
| D6 | Does Sign Out in the web app also disconnect the watch? **Yes. It is what Sign Out does to every device today, and it is the safer meaning.** | Assumed (default) |
| D7 | What about meetings longer than about 1 hour 55 minutes? **Two conversations. One file can be at most 50 MB on Supabase Free, the app already splits at 40 MB, and lower quality might hurt speaker labels.** | Built as recommended |
| D8 | Stop by itself when it goes quiet? **After 10 minutes, with a tap on the wrist at 9** | Decided: 10 minutes |
| D9 | Which Apple account? **Free, as you chose. Revisit if a meeting is ever stuck because the 7 days ran out.** | Decided: Free |
| D10 | A quick-start button on the watch face? **Yes. One press opens the app, which starts recording: the watch lets only an app in front open the microphone. It is one more target (`ios/WatchFace`) and App ID.** | Decided: You asked for it |
| D11 | How is an hour of audio sent from watch to iPhone? **Chunks. A developer reported a 35 MB transfer sitting at 0% for over 32 minutes in the background.** | Assumed (default) |
| D12 | How does the iPhone upload a file of up to 40 MB? **One background request. Supabase advises the resumable method above 6 MB, but it needs the app awake for every 6 MB piece, which iPhone does not promise. The cost: a dropped upload starts over.** | Assumed (default) |
| D13 | Do waiting watch recordings show in Notes? **Only in Settings for now, plus on the watch itself** | Assumed (default) |

An Open decision blocks the step it names. An Assumed default may be built, and changes if the owner says so.

## What someone must provide

| ID | What | Who | Needed for step |
|---|---|---|---|
| H1 | A Mac with an Xcode that can run apps on watchOS 26.6. Xcode 26.x needs macOS Sequoia 15.6 or later. Xcode 27 needs macOS Tahoe 26.6 or later. | You | 2 |
| H2 | Developer Mode on the watch, and the watch paired with the iPhone you build to | You | 2 |
| H3 | An hour of test talking, and later three real meetings where everyone knows they are recorded | You | 1, 3, 11 |
| H4 | (Not needed any more) Your Voice Notes password | You | 8 |
| H7 | Approval to merge the web parts of steps 8 and 10, since the iPhone app always shows the live site | You | 8, 10 |
| H5 | The iPhone workflow running on GitHub's Mac | GitHub | 2, 5 to 10 |
| H6 | In Supabase, Authentication > Sessions: Single session per user is off, and no time limit is set | You | 8 |

## Prove it

### [ ] Step 1. Send one hour-long recording through the app you already have (S)

**Goal:** Find out whether the existing web app handles a real meeting before building anything that feeds it.

**Touches:** No code. Your iPhone and the live web app.

**Depends on:** Nothing

**Do:**

- Record 60 minutes or more of a real or played-back conversation with the existing iPhone app, or import a file of that length from Notes > the import arrow.
- Watch it reach a finished transcript and summary.

**Done when:** The conversation opens with a transcript running to the last minute, speaker labels and a summary. If it shows Failed, stop: that is fixed first, as its own piece of work.

**Tests:**

- None added. This closes an item README.md lists as not verified: recordings longer than 10 minutes.

### [ ] Step 2. An empty Voice Notes app on your watch (M)

**Goal:** Get a watch app that does nothing yet installed from your Mac with the free Apple account.

**Touches:** ios/VoiceNotes.xcodeproj/project.pbxproj (new targets: Watch, LogicTests); ios/Watch/ (new); ios/WatchShared/ (new); ios/Watch-Info.plist (new); .github/workflows/ios.yml

**Depends on:** H1 Mac and Xcode; H2 Developer Mode on the watch

**Do:**

- Add target Watch: SwiftUI app, bundle ID com.dannyboyy02-ux.voicenotes.watch, SDKROOT watchos, WATCHOS_DEPLOYMENT_TARGET 26.0, TARGETED_DEVICE_FAMILY 4, WKApplication true, WKCompanionAppBundleIdentifier com.dannyboyy02-ux.voicenotes, NSMicrophoneUsageDescription, an app icon. Embed it in the VoiceNotes target (Embed Watch Content).
- Add target LogicTests: a unit-test bundle for iPhone simulators, added to the VoiceNotes scheme. It will test the code in ios/WatchShared.
- LogicTests has no host app. Hosting it in the iPhone app would start that app in CI with its SELFTEST flag, which records by itself and writes to the log selftest.sh checks. So all logic worth testing (store, chunk plan, inbox state, join, token refresh, upload decisions) lives in ios/WatchShared behind small protocols. ios/Watch and ios/VoiceNotes hold only thin wrappers around Apple's calls.
- Move SilenceWatch.swift from ios/VoiceNotes to ios/WatchShared. Give it the sound threshold and the clock as parameters whose defaults keep today's behavior. Give that folder to the VoiceNotes, Watch and LogicTests targets. Do not use ios/Shared: it uses ActivityKit, which a watch app cannot build.
- In ios.yml, replace -sdk with -destination (the phone build needs generic/platform=iOS added). Check that the xcode-27 machine has the watchOS platform. The present -sdk iphonesimulator and -sdk iphoneos flags appear to force the iPhone SDK onto every target, which would break the watch target. Confirm in the first CI run.
- The project stores no signing team. In Xcode, the owner chooses their Personal Team for VoiceNotes, Band and Watch.
- Before changing anything, record how the iPhone workflow does on unchanged main, so an old failure is not mistaken for a new one.

**Done when:** The Voice Notes icon is on your watch, opens, and shows Ready. The iPhone app still opens and records as before.

**Tests:**

- CI builds iPhone and watch apps, for simulator and for devices (unsigned).
- LogicTests runs one SilenceWatch test to prove the target works.

### [ ] Step 3. Test: does the watch record for an hour with your wrist down? (M)

**Goal:** Prove or kill the riskiest assumption, which Apple's documentation does not settle.

**Touches:** ios/Watch/Spike/ (test code, deleted in step 5)

**Depends on:** Step 2

**Do:**

- Declare UIBackgroundModes: audio on the watch target. Start AVAudioRecorder in the foreground: AAC, mono, 44.1 kHz, 48 kbit/s, .aac file. These are the iPhone app's settings.
- Every 10 seconds append to a log on the watch: time, file size on disk, recorded time, sound level, battery, app state. Show the log's summary on screen.
- Run A: 60 minutes, wrist down, screen asleep, normal talking in the room. Run B: 5 minutes with an incoming call, then with Siri. Run C: 5 minutes with the wrist under a table and under a sleeve. Run D: the haptic tap while recording.
- Try the audio session categories record and playAndRecord if the first one is cut off.

**Done when:** You see a summary after Run A saying recorded time is within 5 seconds of 60 minutes, and the battery used. You play the file and hear the last minute. Gate G1 below is then answered.

**Tests:**

- Device only. Results are written into this file under Findings.

**Gate G1.** The recording runs 60 minutes with the wrist down, and uses no more than about 25% of the battery. Pass: continue. Fail: try a workout session to keep the app awake, which has side effects in Fitness. If that is not acceptable, stop and use Voice Memos on the watch with the web app's existing Import.

### [ ] Step 4. Test: does an hour of audio reach the iPhone by itself? (M)

**Goal:** Prove that the iPhone app is woken, receives a large recording and can upload it, while it is closed and locked.

**Touches:** ios/Watch/Spike/; ios/VoiceNotes/Spike/ (test code, deleted in step 9); ios/VoiceNotes/App.swift

**Depends on:** Step 3 passed (G1)

**Do:**

- Send a 22 MB file in 1 MB chunks with WCSession.transferFile. Log the time each chunk is queued, sent and received.
- Activate WCSession in application(_:didFinishLaunchingWithOptions:), so it is ready when iPhone starts the app out of sight.
- Move each received file before the delegate method returns. Apple deletes it afterwards.
- Run A: iPhone locked, app not open but not swiped away. Run B: iPhone restarted and unlocked once, app never opened. Run C: app swiped away. Run D: iPhone out of range for an hour, then back.
- Repeat Run A with one 22 MB file instead of chunks, and with chunks queued while still recording.
- In Run A, the last chunk must also start a real background upload of a 22 MB dummy file. For the address: while the app is open, have the page ask Supabase, under the owner's sign-in, for a signed upload link to {userId}/watch-test.bin (valid for 2 hours). Lock the iPhone and start the run within that time. No row is added, so nothing is transcribed. Delete the file afterwards.
- The iPhone app has no screens of its own, only the web page. Add one temporary native screen that lists what was received and uploaded, opened by pressing the page with three fingers.

**Done when:** The temporary screen on the iPhone shows every chunk received in Run A and Run D, and the dummy upload finished in Run A, all at times when the iPhone was locked. Gate G2 below is then answered.

**Tests:**

- Device only: Apple says transferFile does not work in the simulator.

**Gate G2.** All chunks reach a locked iPhone whose app was not opened, within about 30 minutes of being near it, and the 22 MB dummy upload finishes without the app being opened. Pass: continue. Slow: send chunks while recording (step 7 says how). The app is not woken, or the upload does not finish: recordings wait until you open it, so decide whether that is good enough before steps 8 and 9 are built.

## Build it

### [ ] Step 5. The watch recorder (L)

**Goal:** Record, pause, resume and stop on the watch without ever losing what was already said.

**Touches:** ios/Watch/WatchRecorder.swift; ios/WatchShared/WatchStore.swift; ios/WatchShared/WatchRecording.swift; ios/LogicTests/

**Depends on:** G1; G2

**Do:**

- One folder per recording: recording.json, plus 0.aac, 1.aac and so on. Each pause or interruption closes a piece and each resume starts the next, as VoiceRecorder.swift does on the iPhone.
- A start needs microphone permission, and at least 100 MB free. Otherwise say why it did not start.
- An interruption (call, Siri) closes the piece, taps the wrist and shows Paused. Resuming needs a tap: watchOS appears to refuse to restart a recording out of sight.
- If the app is opened and finds a recording that was running, close it as interrupted and send it. If it was paused, offer Resume and Stop.
- Quiet for 9 minutes: tap the wrist and show Keep Recording. Quiet for 10: stop and send. The threshold comes from Run C in step 3, not from the iPhone's value.
- A stray tap is dropped only when the owner taps Stop in a live session and all its files together are under 12 KB, about 2 seconds. Never during recovery: after a crash the saved length can be 0 although an hour of sound is on disk. A recovered recording is always kept and sent, and the iPhone measures its length from the file.
- Delete ios/Watch/Spike.

**Done when:** On the watch: start, lower your wrist, pause, resume, stop. Force the app closed halfway through another recording, reopen it, and that recording is still there up to that moment.

**Tests:**

- LogicTests: state changes, stray taps, silence rules with a fixed clock, and recovery: saved length 0 with a 20 MB piece is kept.

### [ ] Step 6. The watch screens (M)

**Goal:** Build the screens in the mockups, readable at a glance.

**Touches:** ios/Watch/WatchApp.swift; ios/Watch/RecordScreen.swift; ios/Watch/WaitingScreen.swift

**Depends on:** Step 5

**Do:**

- Match the Mockups section of PLAN.html: Ready, Recording, Paused, Going quiet, Waiting, Needs attention, No microphone.
- Colors from src/app/globals.css: red #e2685c only for recording, ochre #e5b24c only as decoration.
- Stop asks nothing. It ends at once, because a mistaken stop loses no audio.
- Deleting a recording that has not been sent asks first.

**Done when:** You can start and stop with one tap each. Every state in the mockups can be reached and matches.

**Tests:**

- CI takes a picture of each screen from sample data in a watch simulator, if the runner has one. If not, SwiftUI views are built only, and you check them on the watch.

### [ ] Step 7. Hand over to the iPhone (L)

**Goal:** Move finished recordings to the iPhone in chunks and prove that every byte arrived.

**Touches:** ios/WatchShared/WatchMessage.swift; ios/WatchShared/ChunkPlan.swift; ios/Watch/PhoneLink.swift; ios/VoiceNotes/WatchLink.swift; ios/WatchShared/WatchInbox.swift; ios/WatchShared/AudioJoin.swift; ios/VoiceNotes/RecordingStore.swift; ios/VoiceNotes/App.swift

**Depends on:** Step 5; D7 (long meetings)

**Do:**

- Watch: copy each 1 MB stretch into its own file and queue it. Each transfer has its own uniquely named copy, deleted when that transfer finishes. A transfer that ends in an error is queued again. The recording itself stays.
- Watch: after the last chunk, queue the finished message, which lists each piece's size and SHA-256 fingerprint.
- Watch: keep the audio session active after Stop until every chunk and the finished message are queued, or watchOS may suspend the app halfway. Save what has been queued, and carry on at every launch, including background ones.
- If G2 said to send while recording: queue each full 1 MB stretch of the open piece as it is written. Nothing else changes, because the finished message still decides what is complete.
- Which call carries what: transferFile for chunks. transferUserInfo, which queues every message, for finished, waiting, confirmed, working and resend. updateApplicationContext, which keeps only the newest, for needsSignIn. The watch handles and completes its WatchConnectivity background task.
- iPhone: keep watch audio in its own folder, Application Support/WatchInbox. Never in RecordingStore's Recordings folder: VoiceRecorder.wake() closes unfinished recordings there and the web page collects finished ones, so a watch recording would be sent twice.
- iPhone: write each chunk at its own offset. The same chunk twice changes nothing. Messages can arrive in any order.
- iPhone: when all pieces match their fingerprints, join them into m4a. Take the joining code out of RecordingStore.close into a function both use. The iPhone recorder keeps today's behavior. For watch recordings it must fail if any piece cannot be read (today it silently leaves the piece out), and the joined AAC must be exactly as long as its pieces together. On failure keep everything and show it in Settings.
- If making the m4a fails, use the AAC itself, split between frames below 40 MB, with extension .aac and type audio/aac.
- The watch sends waiting when it has no transfers left. Only then does the iPhone ask for stretches that are missing or damaged. Asking earlier would request chunks that are still on their way. The watch ignores a request for a stretch it is already sending.
- iPhone: drop any chunk for an id on the confirmed list, and answer confirmed again.
- Implement sessionDidBecomeInactive and sessionDidDeactivate (activate again), which Apple requires on iPhone.
- Part 1 uses the recording id. Later parts use an id worked out from the recording id and the part number, never a random one, so that a repeat can never become a second conversation. Save the parts before anything is uploaded.

**Done when:** Record 5 minutes on the watch with the iPhone locked. The temporary iPhone screen from step 4 shows it complete, with the right length, and plays it. Then let one recording stop by itself after 10 quiet minutes with your wrist down: it arrives too, without opening the watch app. The watch still has its copies.

**Tests:**

- LogicTests: chunk plan, any order, duplicates, missing and damaged chunks, restart in the middle, join of three pieces, an unreadable piece fails, late chunk after confirmation.
- The existing lock-screen self-test still passes: iPhone recording is unchanged.

### [ ] Step 8. Sign the iPhone app in once (M)

**Goal:** Give the iPhone app its own sign-in, so that it can upload while its web page is asleep.

**Touches:** ios/WatchShared/Account.swift; ios/VoiceNotes/Keychain.swift; ios/VoiceNotes/RecorderBridge.swift; src/lib/recorder/native.ts; src/app/(app)/settings/page.tsx; src/components/AppShell.tsx; e2e/

**Depends on:** Step 2; D5 (sign-in)

**Do:**

- Settings gets an Apple Watch section, shown only when the app says it supports it. Older installed iPhone apps answer Not available: hide the section then.
- Bridge calls, added to RecorderBridge: watchStatus answers {connected, email, needsSignIn, waiting: [{id, startedAt, state, problem}]}. watchConnect {email} opens the box and answers with the new status. watchForget answers true when the token is gone. watchRetry starts the work again and answers with the status.
- Connect opens a native password box with the email filled in. The app signs in to Supabase directly, checks the account with POST /api/sync, and keeps the refresh token in the Keychain (after first unlock, this device only). The password is never stored and never passes through the web page.
- The app reads the Supabase address and public key from GET /api/config, and keeps them for when it is offline.
- One actor does all token refreshes, one at a time. Supabase refresh tokens work once.
- Change signOut() at src/components/AppShell.tsx:128 to { scope: 'local' }. Today it ends every session of the account, so one refused check would silently cut the watch off.
- The two Sign Out buttons (AppShell.tsx:203, settings/page.tsx:153) keep ending every session, and wait for watchForget to answer before they sign out and reload.

**Done when:** After the owner has approved and merged the web part and the app has been run from Xcode again (the app always shows the live site): in Settings, Apple Watch shows Connected after you type your password once. A wrong password says so. After Sign Out it shows Not connected.

**Tests:**

- e2e: the section shows, hides on an old app, connects, fails, and signs out.
- e2e: a 401 from /api/sync signs out this page only.
- LogicTests: two refreshes at the same moment send one request.

### [ ] Step 9. Upload in the background, confirm, then clear the watch (L)

**Goal:** Get each recording to the web without opening the app, and delete the watch's copy only after the server has it.

**Touches:** ios/WatchShared/UploadPlan.swift; ios/VoiceNotes/WatchUploader.swift; ios/WatchShared/WatchInbox.swift; ios/VoiceNotes/App.swift; ios/Watch/PhoneLink.swift

**Depends on:** Step 7; Step 8

**Do:**

- Treat each part by its own id. First ask the server whether that part's row exists. If it does, skip its upload, so audio already being transcribed is never overwritten. One part's row says nothing about the others.
- Before starting an upload, look through the background session's running tasks and skip a part that already has one (the task description holds the part id). An upload outlives the app, so a relaunch would otherwise start a second one.
- Upload each part from its file with a background URLSession: POST {supabaseUrl}/storage/v1/object/audio/{userId}/{partId}.{extension}, headers authorization, apikey, x-upsert true, and the part's real content-type: .m4a with audio/mp4, or .aac with audio/aac.
- Only after that part's upload answered 200, insert its row with the same columns as src/lib/recorder/upload.ts and Prefer: resolution=ignore-duplicates, then read it back. Leave status out. For later parts, part is 2, 3 and so on, and started_at is the start plus the length of the parts before, as src/lib/recorder/native.ts does.
- One order, always: every part's row read back, write the id to the confirmed list, tell the watch, delete the iPhone's copy, POST /api/kick and ignore a failure (the scheduler picks it up). At launch, a recording that is on the confirmed list but still here is told again and removed.
- On a 400, 401 or 403, look at the token's own expiry time. Developers report that Supabase Storage answers an expired token with 400. Expired: refresh and queue again. Not expired: keep everything and show the reason. If the refresh itself is refused: keep everything and show Sign in again.
- Wrap joining, refreshing, inserting and reading back in beginBackgroundTask, as VoiceRecorder.finish does.
- Delete ios/VoiceNotes/Spike.
- Handle application(_:handleEventsForBackgroundURLSession:completionHandler:), and carry on with unfinished work at every launch and every time the app comes to the front.

**Done when:** With the iPhone locked in your pocket, record 5 minutes on the watch. Without touching the iPhone, the conversation appears in the web app on your computer. The watch then shows nothing waiting.

**Tests:**

- LogicTests against a fake server: happy path, row exists, expired sign-in answered with 401 and with 400, refused refresh, upload already running, no connection, second part fails. In every failing case the test asserts that the watch was NOT told to delete.

### [ ] Step 10. Catch what falls through (M)

**Goal:** Make sure that a recording can be late but never stuck in silence or lost.

**Touches:** ios/Watch/PhoneLink.swift; ios/VoiceNotes/WatchLink.swift; ios/WatchShared/WatchInbox.swift; src/app/(app)/settings/page.tsx

**Depends on:** Step 9

**Do:**

- Each time the watch app opens, and after each recording, it sends the ids of finished recordings it still holds. The iPhone answers for each one: confirmed, still working, or send these stretches again.
- The iPhone keeps the ids it has confirmed for 90 days, so a lost message can be answered again. For an id it does not know, it never confirms from one row: it asks the watch to send everything again, and skips each part whose own row exists. With no connection or sign-in it answers working, never confirmed.
- The iPhone tells the watch when it needs a sign-in. The watch shows it.
- The Apple Watch section in Settings shows what is waiting and why, with Try Again.
- Waiting, or paused, for more than 24 hours: the watch says so on its first screen.

**Done when:** After the web part is merged and live: turn the iPhone off, record, turn it on and unlock it: the recording arrives. Turn on Airplane Mode on the iPhone: Settings says 1 waiting, and it goes after you turn it off.

**Tests:**

- LogicTests: lost confirmation, unknown id, watch app reinstalled, iPhone app reinstalled.
- e2e: the waiting row and Try Again.

## Finish it

### [ ] Step 11. Real meetings, then the paperwork (M)

**Goal:** Prove the whole thing on your own devices and leave it so that someone else could look after it.

**Touches:** README.md; src/app/(app)/about/page.tsx; docs/apple-watch/

**Depends on:** Steps 1 to 10

**Do:**

- Run the acceptance list in the Testing section of PLAN.html, with three real meetings of an hour or more.
- README: how the watch app works, how to install it, and what is not verified. About: one short part on the watch.
- Set a repeating calendar reminder every 6 days: run the app from Xcode again, over the top. Never delete the app first, because that deletes recordings still waiting.

**Done when:** Three meetings recorded on the watch are in the web app with complete transcripts, the watch is empty, and you never had to open the iPhone app.

**Tests:**

- The full existing set: lint, typecheck, unit, Playwright, iPhone workflow.

## Findings

Write what steps 1, 3 and 4 measured here, with the date.
