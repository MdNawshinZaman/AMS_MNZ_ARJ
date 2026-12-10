# Locking lab PCs with Safe Exam Browser

This is lab setup for a real on-campus exam. It is **not needed for the defense demo**, where the in-page lock (forced full screen, tab-switch and full-screen flags, blocked copy/paste/shortcuts) is enough.

A web page cannot stop Alt+Tab or other programs by itself. Safe Exam Browser (SEB) can: it is a free, open-source kiosk browser for exams (https://safeexambrowser.org).

## What it gives you

- Opens only the AMS exam portal, full screen, with no address bar or tabs.
- Blocks switching to other programs (Alt+Tab, Windows key, Task Manager).
- Needs a quit password to close, which only the invigilator knows.
- The proctoring watcher detects SEB and skips its own full-screen check (SEB is already full screen). The tab/window check stays on.

## Setup on each lab PC (Windows)

1. Install the latest Safe Exam Browser for Windows from https://safeexambrowser.org/download_en.html.
2. Open **SEB Configuration Tool** and set:
   - **General** > Start URL: the student portal address (for example `https://ams-student-portal.vercel.app`).
   - **General** > Quit/unlock password: set one for invigilators.
   - **Browser**: allow the camera (look for the camera/microphone or WebRTC permission option in your SEB version) so the proctoring watcher can use the webcam.
   - **Network** > URL filter: enable it and allow only the portal host, the AMS backend API host, and the proctoring server host. Block everything else.
   - **Security**: keep kiosk mode on (create new desktop or disable the Windows shell).
3. Save the settings as a `.seb` file and copy it to every lab PC (or set it as the default SEB settings).
4. Test on one PC before the exam: start SEB, log in as a test applicant, allow the camera, and check that a flag reaches the controller dashboard.

## Webcam over the campus network

Browsers only allow the webcam on `https://` pages or on `localhost`. If lab PCs open the portal from a campus server, that server must use HTTPS. The online Vercel and Render setup already uses HTTPS.
