# OmniLink

[Website and downloads](https://omnilink-beryl.vercel.app/#downloads) · [Feature guide](https://omnilink-beryl.vercel.app/docs/)

Open-source, local-network companion for Windows, iOS 26 and Android. This is an early development build. There is no cloud service, analytics endpoint, account or subscription. Mobile 0.7.8 opens directly on Overview with tabs for Transfers, Devices, Remote and Settings. Pairing a Windows host is optional and adds the PC dashboard.

## Save received media

In Settings, turn on **Save to Photos** on iPhone and allow additions to Photos. New supported photos and videos received via nearby, QR or paired QuickSend are copied to Photos after the original is saved in Files → On My iPhone → OmniLink. Keep enough space for both. A failed import leaves the original in Files. For older files, use Share in Files and choose Save Image or Save Video.

On Android, **Save to Gallery** directs new nearby and QR photos to Pictures → OmniLink and videos to Movies → OmniLink. Other files keep their Downloads destination. Manual PC downloads keep the destination you choose. Some gallery apps also show the Downloads folder. Both options start off and apply to future transfers only.

## Downloads and setup

Windows users can download [Setup for Windows x64](https://github.com/Heshan001/OmniLink/releases/download/v0.7.8/OmniLink-Setup-x64.exe) or the portable ZIP. Setup installs for the current user, adds a Start menu shortcut and offers a desktop shortcut. Quit existing hosts before running the installer. The installer is unsigned.

Mobile downloads are the [Android 0.7.8 APK](https://github.com/Heshan001/OmniLink/releases/download/v0.7.8/OmniLink-Android-0.7.8.apk) and [iOS 0.7.8 unsigned IPA](https://github.com/Heshan001/OmniLink/releases/download/v0.7.8/OmniLink-iOS-0.7.8-unsigned.ipa). The IPA requires a valid signing identity and provisioning profile.

The static website and product guide live in `site/`. Serve that directory as the web root without a build command. The website links to versioned GitHub release assets. When replacing downloads, check the file names, sizes, requirements and displayed SHA-256 values.

To build the setup wizard on Windows, install NSIS 3 with Modern UI 2, then run `./windows/setup.ps1 -WindowsZip ./dist/OmniLink-Windows-x64.zip -OutputDirectory ./dist/setup` with makensis.exe on PATH. Use only the ZIP produced from your trusted checkout.

## Nearby file sharing

Keep both apps open on the same trusted private IPv4 LAN. Each installation displays a generated name. Select Send files on Overview, choose one or more files and destinations, and accept each incoming file on the receiving device. Mobile apps send the files in order to each recipient, with separate progress for each device. A declined file does not cancel later files. Windows also supports dropping files into the open send dialog. The receiver sees the sender, filename and size before transfer. By default, Accept saves directly to Downloads → OmniLink on Windows and Android or Files → On My iPhone → OmniLink on iPhone. On Windows, Open folder is available from the transfer record. Existing files are preserved. Declined and expired requests do not save a file. Paired QuickSend uploads also require acceptance on Windows. For phone QR compatibility use Phone QR on the sender and Receive → Scan phone QR on the receiver.

Open Overview on each device and use Refresh if someone is missing. Discovery uses local DNS-SD (_omnilink._tcp.local, UDP 5353) plus direct announcements and replies on UDP 43783. Windows and Android also announce via subnet broadcast. A Windows PC can introduce active clients on the same subnet by sharing their local IP addresses. If the phone only finds one PC, it can also ask that PC for active Windows endpoints over the existing encrypted transfer connection. Hints contain only local addresses, ports and temporary key fingerprints. The phone checks each PC directly before displaying its name. The directory fallback requires 0.7.3 or later. From 0.7.4 a Windows PC that sees an iPhone can also initiate a short-lived connection back to its advertised listener. The iPhone checks the PC identity and can use that connection for one user-selected send. The PC must approve the file as usual. Keep the apps open. iOS Files imports a temporary copy and needs free space for the selection. The iPhone send sheet keeps the recipients shown before opening the picker and shows a reconnecting status if one disappears. Tapping a device on Overview preselects it. Multi-send waits for all selected devices to be available. No saved pairings are advertised. File streams use a separate TCP listener with an ephemeral port and no PC control commands. The receiver key is checked against the advertisement. Advertisements and names are unauthenticated. Only use networks you trust, verify names with recipients, and decline unexpected requests. Allow local network access and private-network firewall access. Guest isolation or multicast filtering can block discovery. Nearby transfers need foreground apps and start over after interruption. Paired PC controls, the PC library and Desk Link remain separate.

## Mobile updates

The apps check on launch and offer a newer version if one is available. Mobile checks use the public website. You can also open Settings → Check for updates. Android verifies the downloaded APK and its signing certificate, then opens the Android installer for confirmation. The older debug builds need a fresh installation. Back up important data first. On iPhone, download the verified unsigned IPA and share it to your signing tool, then sign and install it using your valid profile. This release cannot retrofit an updater into an older installation.

After updating Windows, a phone receives only its own record and the connected PC in the paired device list. Use nearby sharing to send to multiple devices. To send directly between phones, return to mobile Overview. In the direct or paired file picker, select Files or Photo Library on iOS, Files or Gallery on Android.

## Windows updates

For the first install or to upgrade from 0.5.1 or earlier, quit the tray host. Run Setup or extract the full Windows ZIP into a new writable folder. Open **OmniLink.exe**. Keep using this same launcher after future updates. This applies to Windows x64 only.

1. Select **Settings → Check for updates** on each Windows PC. This is a manual request to GitHub. No GitHub account or token is needed.
2. Review the version, release notes and download size. Finish transfers and disconnect Desk Link, then choose **Download and restart**. Phones will disconnect while the host restarts. Windows may request network access for the new program path.
3. Confirm the version in the new window. The local library and pairing records stay under `%LOCALAPPDATA%\OmniLink`. A changed network address may require pairing again.

The updater trusts the public **Heshan001/OmniLink** GitHub Releases feed over HTTPS. It checks the reported SHA-256 digest, package version and archive paths. This is not an independent publisher signature. A new copy is staged under `.omnilink` next to the launcher. The launcher switches only when the candidate host reports ready. It keeps previous copies on disk. The original launcher stays in place, so changes to that bootstrap program itself require a fresh ZIP. Launching from source or OmniLink.cmd does not enable the updater.

Maintainers should publish a stable GitHub release tagged `vX.Y.Z` matching package.json with the exact `OmniLink-Windows-x64.zip` asset from a tested Windows build. GitHub Actions artifacts, drafts and prereleases do not trigger updates. Check the published asset digest before announcing a release.

## Remote keyboard

Update Windows and reconnect your phone. Choose **Remote → Keyboard** and switch between **OmniLink** and **Phone keyboard**. Focus a text field on the PC, then tap the phone input to type with the system keyboard. The selection is remembered in the current web view. Input goes to the active PC window as the phone commits each character or composition. Use **Type or paste** to review a line before sending it. Some apps reject simulated input.

## Desk Link for Windows

Use 0.7.8 on both PCs on a trusted private network. Update 0.6.0 from Settings. For older versions quit the previous tray host and extract the entire new ZIP. Direct transfers between phones are available from mobile 0.4 onwards. No phone is required. Desk Link shares input between independent desktops.

1. On the receiving PC, open **Desk Link → Second PC → Allow connection**. The invitation lasts two minutes.
2. On the PC with your keyboard and mouse, select **Desk Link → Main PC**. Choose where the second PC sits and choose the keyboard shortcut. If just one waiting PC is found, its address fills in automatically. Check it against the other screen or enter the address manually. Press **Connect**.
3. Compare the six digits on the two actual screens. Only approve matching codes on computers you trust. Each connection requires fresh approval on both sides. This is a separate TLS session on the existing port 43781. The code is derived from the session's TLS exporter. This gives the main PC control of the receiving desktop.
4. Rest the pointer briefly on the selected outside edge without holding a button. Move back across the shared edge to return. Switch the keyboard independently with **Ctrl + Alt + K** by default. Disable **Keyboard follows the mouse** for shortcut-only keyboard switching. Disconnect to change placement or shortcut.
5. Check the visible Desk Link bar before typing. The main PC routes keyboard messages only when the control window has focus. If Windows prevents automatic activation, press the switch shortcut. Losing keyboard focus returns control locally. **Ctrl + Alt + F11** on either PC ends sharing. Closing the dashboard alone leaves the tray host running.

### Network changes

OmniLink rechecks the Windows private IPv4 address every two seconds, including after starting offline. The listener and dashboard follow a new address without a restart. The old QR code and pending approvals expire. Use **Pair device** again for phones if needed. A change interrupts live transfers and control sessions. Reconnect Desk Link and compare the codes again. Interrupted QuickSend transfers of 1 GB or more can resume by selecting the same file and recipients.

During the two-minute **Allow connection** window the second PC advertises availability using local multicast on UDP 43782. The announcement contains no device name or pairing token. The main PC only uses the sender address as a suggestion. Some routers block multicast. Manual entry still works when the two PCs can reach each other on TCP 43781.

### Hide the control bar

Click **−** on the bar or select **Desk Link → Hide bar** on each PC. Sharing stays active. Use **Show bar** in Desk Link or click the Desk Link notification area icon to restore it. **Ctrl + Alt + H** toggles the bar when the shortcut is available. Each connection starts with both bars visible. The dashboard and tray tooltip show where input goes. Drop files on the desktop while the bar is hidden. **×** or **Ctrl + Alt + F11** ends the connection.

### Copy between desktops

Choose sharing options on **both** PCs before pressing **Codes match**. Only options enabled on both sides work. Reconnect to change them.

- **Copy dropped files to Desktop** is checked by default. Drag one or more regular files from Explorer across the blue edge. Keep holding the left button and steer the green preview. At **Release to Desktop**, release the button to save on the other Desktop even if a window covers it. Press Esc before release to cancel an Explorer drag. You can also drop onto the source Desk Link bar. The files appear in the receiving Windows Desktop folder. Windows chooses the icon positions. A regular drop keeps the originals and adds numbered suffixes on name conflicts. Folders and virtual attachments are unsupported.
- To move regular local files, hold **Shift** when dropping. After the other PC reports saving the whole batch, verify the copies and confirm on the source PC to send the originals to the Recycle Bin. Choose No to keep them. If the drive cannot recycle, cancel any Windows warning about permanent deletion. Changed files, network shares and reparse points are excluded from move requests. For a drag from the second PC, direct keyboard input there first.
- The transfer runs over the approved Desk Link session, checks available space and verifies each file before publishing it. Keep both hosts connected until **Saved**. Interrupted files need a fresh drag. Previously completed files remain. A redirected Desktop may sync to a cloud provider through your Windows settings.
- **Share newly copied text** starts off. If enabled, copy plain text (up to 1 MiB of UTF-8) with **Ctrl + C**, then use **Ctrl + V** on the other PC. This replaces clipboard contents in both directions. Existing text is not sent when connecting. Avoid copying passwords or codes during sharing. Disconnecting stops sync but leaves the last copy on the clipboard.

The pointer maps across the rectangular bounds of each Windows desktop. Irregular multi-monitor layouts, protected windows, UAC, OS-reserved shortcuts, remote sessions and games using exclusive input may behave differently. Use a standard unlocked desktop. When the link ends the receiver attempts to release pressed keys and buttons. The helper has a watchdog for lost communication. No saved access or automatic reconnect.

## Mobile dashboard

The native apps bundle the dashboard in mobile/ with the same artwork and icons as Windows. Android packages these files with Gradle and iOS uses ios/dashboard.sh. The dashboard works offline. Tap **Pair PC** to enter the Windows session. The separate dashboard bridge only handles local preferences, device information and native entry points. Direct transfer history stores up to 20 records locally. Clear or disable it in Settings.

## Phone QR compatibility

Choose Phone QR as a fallback for a private phone transfer. When sharing multiple files, choose QR per file and scan each new code separately. Keep the code private and scan within two minutes. By default, Android saves to Downloads → OmniLink and iPhone saves to Files → On My iPhone → OmniLink.

Run **bash tests/phones.sh** on macOS with Java 17, Xcode and a private network interface to check the two native stream implementations in both directions. The phone startup workflow takes a successful mobile build run ID.

For the initial install, use the website. Future releases can be checked manually from Settings.

## QuickSend Turbo

For Turbo, update the Windows host and phone. Use Send files from the paired phone dashboard. From 1,000,000,000 bytes per file, QuickSend uses 16 MiB blocks, samples batches with 1, 2 and up to 4 workers and backs off when more workers stop helping. A faster connection is not guaranteed. The dial shows measured MB/s and an estimated remaining time. Smaller transfers use one worker and 4 MiB blocks. The PC checks available space before starting each file. Phone clients check the selected destination when storage information is available.

- **Resume** an interrupted upload by selecting the same unmodified file and same recipients on the same installation. If necessary, scan the new PC code and approve pairing again. The device identity is stored per PC address. Forgetting the device, reinstalling or changing addresses can break this association. Verified blocks are read locally again and skipped. PC upload checkpoints survive host restarts and expire after seven days of inactivity while the host runs. Under Transfers, discard unwanted partial uploads to reclaim space.
- **Android** uses a data sync foreground service. Allow notifications to see transfer progress. Use a local, seekable file. Choose the destination before downloading. A stopped transfer may leave an incomplete document. Choose Save again and Resume if the document provider granted persistent access. Only resume into an untouched partial document. The app writes directly to that document. If the source cannot be read this way, use compatibility mode for sending.
- **iOS 26** requests continued background processing for QuickSend and reports progress to the system Live Activity on supported devices. Keep the original bundle identifier when signing. Keep the app open when background processing is unavailable. Downloads appear in Files → On My iPhone → OmniLink after verification. Select Save again to resume a partial Turbo download. Use files available locally.
- Keep the PC awake and connected. Android and iOS can interrupt background work. Force-quitting stops transfers. After a failed connection, select the file again to resume. Compatibility mode, Windows browser uploads and encrypted Vault transfers require the UI to stay running. Vault uses its own foreground transfer protocol without Turbo or recovery.
- The local integration suite includes a 1 GB round trip, interruption, host restart, re-pair, altered input rejection and verification of the final bytes. Allow space for this test before running it. Measure speed and verify notifications, Live Activities, storage permissions and background behavior with your own phones.

## Run on Windows

1. Extract the entire portable Windows ZIP. Start OmniLink.exe on a trusted private network. The portable build includes Node and the .NET Framework helper. Windows 10/11 x64, .NET Framework 4.8 and Microsoft Edge are recommended. The test build is unsigned.
2. Choose **Pair device**. On the same Wi-Fi, open OmniLink on your phone and choose **Pair PC → Scan QR code**. Allow camera access. Alternatively paste the link into the app. The link expires in two minutes.
3. Check that both screens show the same six digits. Only allow your own devices. A paired phone can control the mouse, type in the focused window, send shortcuts, open links, manage regular windows, trim memory, lock the PC and exchange files.
4. Use **Settings** to unpair a phone. The Windows tray icon reopens the window. Choose **Stop sharing and quit** to shut down the host. Closing the dashboard alone leaves the tray running.

On Windows the host uses loopback port 43780 and TCP 43781 on the first private IPv4 interface. A VPN or several adapters may cause it to pick the wrong address. Pairing needs local network access and a Wi-Fi network that allows communication between clients. Keep these ports off the public internet. The host does not change firewall settings. The test release uses a fresh TLS fingerprint at each startup. Re-pair after a restart or if the mobile app process is terminated. Remove old pairings in Settings.

## Run from source

- Install Node.js 22.12+ or 24. No npm install is needed.
- Run `node --test test.mjs` for integration tests.
- Run `node server.mjs` and visit http://127.0.0.1:43780 for the local-only UI preview. Pair device → Open test phone simulates another endpoint in a separate tab. This mode disables real desktop actions and uses temporary storage. Do not run a preview and the real host on the same port.
- For real Windows integration, run `./windows/build.ps1` in PowerShell on Windows with the .NET Framework 4.8 compiler. Then run `node server.mjs --host` or use OmniLink.cmd. Stop with Ctrl+C.
- To package the source and the Windows launcher with Node, run `./windows/package.ps1 -OutputDirectory ./dist` from a clean checkout. The Node distribution must include its LICENSE file next to node.exe. Use a clean source tree without credentials or local build files.

## Mobile builds

- iOS needs macOS with the iOS 26 SDK and Xcode 26 or newer. Run `bash ios/build.sh`. The output in dist is an unsigned test IPA. Installation requires valid signing and provisioning for the individual device. The SwiftUI pairing page and navigation bar use Liquid Glass. Shared tool screens run in WKWebView.
- Android needs JDK 17, Android SDK 35, Gradle 8.9 and a current Android System WebView. Run `gradle -p android :app:assembleDebug`. The test APK appears under android/app/build/outputs/apk/debug. Debug keys are for testing only. Updates require a consistent signing key. The Android app uses the same responsive interface inside WebView and a native pairing screen.
- The optional manually triggered build workflow in .github/workflows/build.yml creates test artifacts. It does not publish releases or send anything to an app store. Check tool availability and billing before using hosted runners. Do not commit signing secrets.
- Use the built-in QR scanner or paste the link. The QR includes the private address and certificate fingerprint. Compare pairing codes and never open a link from a PC you do not trust. The host supplies the UI code to both apps, so the PC must itself be trusted.

## Feature coverage in this build

| Feature | Included behavior |
|---|---|
| RemoteX | Relative touchpad, clicks, media, volume, presentation shortcuts and a selection of keyboard shortcuts. Select Keyboard for a touch keyboard with key previews, haptics, arrows, shift and symbols. Tap Shift twice for caps lock. Select Type or paste for Sinhala or other Unicode text. Focus a text field on the PC first. |
| QuickSend | Send a file directly between phones or use the Windows dashboard for PC transfers and Multi-Send. |
| Device Dashboard | CPU, RAM and disk gauges. Task manager lists eligible windows and their owner processes, with minimize, restore and confirmed close requests. RAM values can repeat across windows of a single process. Free up RAM trims minimized app working sets. Memory can refill as you use them. |
| One Tap Lock | Confirm by default or enable one-tap lock in Settings. |
| Continue on PC | Open HTTP and HTTPS links in the Windows default browser. On Android use Share → OmniLink in YouTube or a browser. Alternatively enable the floating shortcut from Open link, grant display-over-apps permission, copy a link and tap the bubble. Drag it to move, hold to hide. Clipboard access occurs on tap with the app in focus. Confirm before opening. Shared YouTube timestamps are preserved or you can enter one. Playback depends on the browser. iOS uses manual paste. |
| Multi-Send | Choose multiple recipients in Send files. |
| Smart Automation | One-time timers and active-app triggers while the host runs. No background phone triggers. Missed timers expire. |
| Workspace Memory | Save visible PC windows and restore existing windows by process and handle or ordinal. It does not relaunch closed applications. |
| Dynamic Control Panel | Customizable shortcut profiles for common browsers, PowerPoint, Word and a general fallback. Windows integrity levels can prevent remote input. |
| Vault | Client-side AES-256-GCM with PBKDF2-SHA256, 600,000 rounds, per-file salt and unique block IVs. Legacy files remain readable. Contents are encrypted, file names and transfer metadata remain visible. Keep the passphrase safe, there is no reset. |
| Privacy Panic Button | Minimize normal windows after confirmation. This does not mute notifications or hide protected windows. |
| Universal Drop | Drop onto the Windows dashboard, pick recipients and send. Each recipient chooses whether to accept. |

## Data and limitations

The Windows host keeps a library in %LOCALAPPDATA%\OmniLink. Choose a file and remove it from the host to delete the shared copy. Previously downloaded files are unaffected. Regular file contents are stored unencrypted. The vault encrypts on the sending device before upload. QuickSend and Vault send files in chunks without an app-imposed file size cap. Available space, file system limits and network reliability still apply. Allow room for a temporary phone copy when exporting Vault content. Edge supports streaming saves, while older browsers without a save picker may buffer a download. Verify downloads before removing originals. A queued item is associated with the paired session, so re-send it to a new pairing if necessary.

These are development builds for trusted devices. The app has not been security audited. Automated tests exercise the network API, not a physical phone. Validate pairing, transfers, native controls and operating-system prompts on real devices before public distribution.

## Coordinated releases

Keep package.json, the iOS short version and Android versionName equal. Increment both mobile build numbers. Test pairing with multiple phones and the picker, then build the Windows ZIP and Setup, unsigned IPA and release APK. Use tools/sign-android.ps1 with the existing private signing directory outside the repository. Never initialize a replacement key for an update.

Run `node tools/sync-release.mjs <artifact-directory>` with the four finished artifacts. Review the site guide and release notes, commit and push. Attach only the four distribution files to the matching stable vX.Y.Z release and mark it latest for Windows. Deploy site/ to the existing Hobby project after checking the release digests. Verify the live phone feed, each website download and the Windows update check. Keep signing material and local test data out of the distribution.

## License

MIT for the original project. See LICENSE and NOTICE for the bundled components.
