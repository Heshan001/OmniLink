# OmniLink

Open-source, local-network companion for Windows, iOS 26 and Android. This is an early development build. There is no cloud service, analytics endpoint, account or subscription. Windows runs the host and serves the same UI to the two phone clients.

## Run on Windows

1. Extract the entire portable Windows ZIP. Start OmniLink.exe on a trusted private network. The portable build includes Node and the .NET Framework helper. Windows 10/11 x64, .NET Framework 4.8 and Microsoft Edge are recommended. The test build is unsigned.
2. Choose **Pair device**. On the same Wi-Fi, scan the QR with the phone camera and open it in the installed companion app. Alternatively paste the link into the app. The link expires in two minutes.
3. Check that both screens show the same six digits. Only allow your own devices. A paired phone can control the mouse, send shortcuts, open links, minimize windows, lock the PC and exchange files.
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
- Use your phone camera's QR reader or paste the link. The QR includes the private address and certificate fingerprint. Compare pairing codes and never open a link from a PC you do not trust. The host supplies the UI code to both apps, so the PC must itself be trusted.

## Feature coverage in this build

| Feature | Included behavior |
|---|---|
| RemoteX | Relative touchpad, clicks, media, volume, presentation shortcuts and a selection of keyboard shortcuts. No shutdown, reboot or unrestricted keyboard input. |
| QuickSend | Send files using the Windows host. Phone-to-phone traffic also passes through Windows. |
| Device Dashboard | Connected devices, Windows CPU, RAM, disk and approximate network throughput. Battery when reported. |
| One Tap Lock | Confirm by default or enable one-tap lock in Settings. |
| Continue on PC | Open HTTP and HTTPS links. Documents use Transfers. |
| Multi-Send | Choose multiple recipients in Send files. |
| Smart Automation | One-time timers and active-app triggers while the host runs. No background phone triggers. Missed timers expire. |
| Workspace Memory | Save visible PC windows and restore existing windows by process and handle or ordinal. It does not relaunch closed applications. |
| Dynamic Control Panel | Customizable shortcut profiles for common browsers, PowerPoint, Word and a general fallback. Windows integrity levels can prevent remote input. |
| Vault | Client-side AES-256-GCM with PBKDF2-SHA256, 600,000 rounds, per-file salt and random IV. Contents are encrypted, file names and transfer metadata remain visible. Keep the passphrase safe, there is no reset. |
| Privacy Panic Button | Minimize normal windows after confirmation. This does not mute notifications or hide protected windows. |
| Universal Drop | Drop onto the Windows dashboard, pick recipients and send. Pending downloads stay in the host library. |

## Data and limitations

The Windows host keeps a library in %LOCALAPPDATA%\OmniLink. Choose a file and remove it from the host to delete the shared copy. Previously downloaded files are unaffected. Regular file contents are stored unencrypted. The vault encrypts on the sending device before upload. Files up to 128 MiB and vault files up to 32 MiB are supported. Keep the app open for transfer. Verify downloads before removing originals. A queued item is associated with the paired session, so re-send it to a new pairing if necessary.

These are development builds for trusted devices. The app has not been security audited. Automated tests exercise the network API, not a physical phone. Validate pairing, transfers, native controls and operating-system prompts on real devices before public distribution.

## License

MIT for the original project. See LICENSE and NOTICE for the bundled components.
