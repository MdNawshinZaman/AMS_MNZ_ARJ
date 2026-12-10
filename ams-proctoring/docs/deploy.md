# Putting the proctoring module online

The AMS student portal runs on Vercel and the AMS backend on Render. The proctoring server goes on Render too, as its own service. Render gives it HTTPS, which the browser needs before it allows the webcam.

Nothing here changes the live AMS until step 4.

## 1. Push this folder to GitHub

1. On GitHub, create a new **empty** repository named `ams-proctoring`. Do not add a README or license, since the folder already has them.
2. In PowerShell:

   ```powershell
   cd E:\AMS_Final\ams-proctoring
   git remote add origin https://github.com/<owner>/ams-proctoring.git
   git push -u origin feat/proctoring
   git push origin main
   ```

   Then merge `feat/proctoring` into `main` on GitHub (or push `feat/proctoring` as `main`).

## 2. Create the Render service

1. **Check the region first.** Open the existing AMS Postgres in Render and note its region (for example Singapore or Oregon). The proctoring service must be in the same region, or the internal database address will not work. If it is not Oregon (Render's default), edit `render.yaml` and add a line `region: singapore` (or the matching region) under `plan: free`, commit, and push before the next step.
2. In Render: **New** > **Blueprint** > pick the `ams-proctoring` repository > **Apply**.
3. Render asks for the two secret values:
   - `DATABASE_URL`: open the existing AMS Postgres in Render > **Connections** > copy the **Internal Database URL**. The proctoring tables go in their own schema (`proctoring`), so no AMS table is touched.
   - `PROCTOR_CONTROLLER_PASSWORD`: choose a strong password for the exam controller login. Keep it out of chats and Git.
4. Wait for the deploy to finish (first build takes a few minutes). The service URL looks like `https://ams-proctoring-xxxx.onrender.com`.
5. Check it:
   - `https://<service>/controller/` shows the login page. Log in as **controller** with the password from step 3.
   - `https://<service>/demo/` runs the watcher on a demo exam (allow the camera).

## 3. Keep it awake for the defense

Free Render services sleep after about 15 minutes without traffic, and the first request then takes up to a minute. Open `https://<service>/controller/` a minute before you present and keep that tab open.

## 4. Switch it on in the student portal

1. The portal change is on branch `feat/proctoring` in `ams-student-portal` (2 files). Someone with access to `Re1354/ams-student-portal` pushes and merges it.
2. In Vercel, open the `ams-student-portal` project > **Settings** > **Environment Variables** > add
   `NEXT_PUBLIC_PROCTORING_URL` = `https://<service>` (no trailing slash), for Production.
3. **Redeploy** the portal. The variable is read at build time, so a redeploy is required.

To switch proctoring off again, delete the variable and redeploy. The portal then behaves exactly as before.

## Laptop fallback (no internet needed)

1. Start AMS with `E:\AMS_Final\start-ams.bat`.
2. Start the proctoring server with `E:\AMS_Final\ams-proctoring\start-proctoring.bat`.
3. In `ams-student-portal\.env.local` add `NEXT_PUBLIC_PROCTORING_URL=http://localhost:8100`, then restart the portal.
4. Create the controller account once:

   ```powershell
   cd E:\AMS_Final\ams-proctoring\server
   $env:PROCTOR_CONTROLLER_PASSWORD = Read-Host "Controller password"
   .\venv\Scripts\python.exe manage.py create_controller controller
   ```

Browsers allow the webcam on `localhost` without HTTPS, so this works offline on one laptop.
