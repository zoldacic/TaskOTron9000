# TASK-O-TRON home-screen widget (Android)

A tiny Android app (Android 12 or later) whose only job is a home-screen widget showing the **Today** list. It reads
`/api/widget/today` from the TASK-O-TRON server (see `Services/WidgetFeed.cs`):

- overdue tasks in red, today's alarm time in amber; the list scrolls when it is longer than the widget;
- **tap the circle** → ticks the task off (POST `/api/widget/tasks/{id}/done`), **tap a task** → opens it, **tap the header** → `/tasks?list=today`, **+** → `/tasks?new=1` (in the installed web app);
- below the tasks, **Show spending** opens the budget that covers today: spent of planned, a bar with a mark where you usually are by today, and where it is heading; **tap it** → opens the budget, **tap its heading** → hides it. It also hides itself when the screen goes off and after two minutes (`SpendingService`). The whole part is left out when no budget covers today or the widget is made very low;
- **↻** refreshes now; it also refreshes every 30 minutes, just after midnight and when one of today's alarms is due;
- the last good list stays on screen when the server can't be reached (e.g. Tailscale off).

Plain Java, no Gradle and no Android Studio: `build.ps1` drives `aapt2`, `javac`, `d8`, `zipalign`
and `apksigner` directly.

## Toolchain (once per machine)

Under `%LOCALAPPDATA%\Android` (or set `JAVA_HOME` / `ANDROID_HOME`):

1. A JDK 17+ unpacked as `jdk-*` (e.g. Temurin 21 zip).
2. Android command-line tools unpacked to `Sdk\cmdline-tools\latest`, then
   `sdkmanager --licenses` and `sdkmanager "platforms;android-35" "build-tools;35.0.0"`.

## Build

```powershell
.\android\widget\build.ps1 -ServerUrl https://<your-pc>.<tailnet>.ts.net   # first time; remembered
.\android\widget\build.ps1                                                  # later builds
```

The address is saved to `local.properties` (gitignored) and baked into the APK. Output:
`android/widget/build/taskotron-widget.apk`. The signing key lives in
`%USERPROFILE%\.android\taskotron-widget.jks` — keep it: an update must be signed with the same key.
Bump `versionCode` in `AndroidManifest.xml` for each new release.

## Install on the phone

Copy the APK over (e.g. `tailscale file cp android\widget\build\taskotron-widget.apk <phone>:`),
open it, allow "install unknown apps" for the app you opened it from, install. Then long-press the
home screen → Widgets → **TASK-O-TRON · Today and budget**.

## Updates

Once installed, the widget updates itself. `build.ps1` also publishes each build to `release\`
(gitignored), where the server offers it: `GET /api/widget/app` gives `{ versionCode, versionName }`
and `/api/widget/app.apk` the file (set `Widget:ReleaseDir` to serve another folder). On each
refresh the widget checks the version; when the server has a newer one it shows
"⬆ Widget 1.x is available · tap to update". Tapping downloads it and opens Android's install
screen. The first time, Android asks to let TASK-O-TRON Widget install apps. Bump `versionCode` in
`AndroidManifest.xml` for every build, or the widget won't see it as newer.
