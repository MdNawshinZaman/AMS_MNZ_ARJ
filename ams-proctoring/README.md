# AMS Proctoring

Webcam proctoring for the AMS admission exam, built as a separate module so the running AMS is not changed unless it is switched on.

- **Watcher** (`watcher/`): one script loaded by the exam page. In the browser it uses the webcam with MediaPipe face and object models to check where the examinee is looking, how many people are in view, and whether a phone, book, or laptop is visible. It also watches for leaving the exam tab or full screen. Each violation gives a flag and a warning. Video never leaves the PC; only one photo is uploaded at the moment of a flag.
- **Server** (`server/`): Django + DRF. Stores sessions and flags, marks an examinee as reported after more than 3 flags, and serves the exam controller dashboard with a detailed report per examinee.
- **AMS change**: a small hook in `ams-student-portal` (`components/use-proctoring.ts`), active only when `NEXT_PUBLIC_PROCTORING_URL` is set.

## Rules

| Flag | When |
|---|---|
| Looked away | No face, head turned sideways (more than 10 degrees), eyes turned sideways (eye score above 0.8), or head up (more than 20 degrees) for 1 second. Looking straight down at paper is allowed, even when the bowed head hides the face. Looking down at an angle (head turned or eyes sideways) counts as looking away. Eye tracking is unreliable with glasses. |
| More than one person | Two or more faces for 2 seconds |
| Other device (laptop) / book | Detected for 2 seconds (book: stricter score). Phone detection is switched off for now (`PHONE_CHECK_ENABLED` in `watcher/src/config.ts`). |
| Left the exam window | Tab switch or window lost focus (together with leaving full screen it counts once) |
| Left full screen | Exited full screen (not checked under Safe Exam Browser) |
| Camera off | Camera stopped or covered for 2 seconds |
| Left the exam page | Logged out before submitting |

One long violation counts once, and the same rule cannot flag again within 10 seconds. Thresholds are in `watcher/src/config.ts`.

## Run locally

```powershell
cd E:\AMS_Final\ams-proctoring
.\start-proctoring.bat
```

Then open http://localhost:8100/demo/ (demo exam) and http://localhost:8100/controller/ (dashboard). Create the controller login once, see `docs/deploy.md`.

## Tests

```powershell
cd E:\AMS_Final\ams-proctoring\server
.\venv\Scripts\python.exe manage.py test proctoring
```

```powershell
cd E:\AMS_Final\ams-proctoring\watcher
npm test
```

Rebuild the watcher after changing `watcher/src`: `npm run build` (writes `server/proctoring/static/proctoring/watcher.js`, and, when `ams-student-portal` sits next to this folder, copies the watcher, wasm and models to `ams-student-portal/public/proctoring/`).

The watcher (`window.AMSProctor`) has these calls:

- `preview({ apiBase, assetBase, studentId })`: after login, on every page. Camera preview at the bottom right and a "Return to full screen" lock. No session, no flags.
- `start({ apiBase, assetBase, studentId, examId, username, fullName, consentAt })`: the exam page (session and flags as before). `apiBase` is the proctoring API, e.g. `https://api.example.com/api/proctoring`; `assetBase` holds `mediapipe/`, e.g. `/proctoring`. The older `serverUrl` option still works for this standalone server.
- `stop({ end, reason })`: leaves the exam; back to preview mode when `preview` was used.
- `shutdown()`: logout. Camera off, lock off, support unlocks forgotten.
- `unlocked()`: `{ fullscreen, camera }` set by support staff with the Support unlock code (lasts until logout).

## More

- `docs/deploy.md`: putting it online (Render + Vercel) and the laptop fallback.
- `docs/seb-setup.md`: locking lab PCs with Safe Exam Browser.

Design and plan: `E:\AMS_Final\docs\superpowers\specs\2026-11-25-proctoring-design.md` and `E:\AMS_Final\docs\superpowers\plans\2026-11-25-proctoring.md`.

MediaPipe (`@mediapipe/tasks-vision`) and its models are by Google, Apache License 2.0.
