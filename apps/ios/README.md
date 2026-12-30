# Cueloop for iPhone and iPad

Open [Cueloop.xcodeproj](Cueloop.xcodeproj) in Xcode 26 or later, choose the Cueloop scheme and run on an iOS 17 or newer simulator. The client uses SwiftUI, URLSession, Keychain and an isolated WebKit frame for interactive HTML. It has no package dependencies.

## Connect

Start the [workspace host](../../toolkit/README.md) with a connected provider. Use the workspace address and key or paste a single-use invitation link. Keys stay in the device Keychain. Use **Sign out** in the workspace menu to remove access from the device.

- The Debug build on the simulator accepts `http://127.0.0.1:4173` for a host running on the Mac.
- On a phone, use a reachable HTTPS origin with a trusted certificate and WebSocket support for `/socket`. Configure the host public URL to match. A phone's loopback address points to the phone.
- Keep the app open while generating or editing. The host saves sent chat messages, boards and published versions. The app's preview conversation and unsent drafts last until sign-out or process exit.
- Agent access depends on the host's provider and permissions. Select **Team** to send a message without invoking the agent. Review host shell requests carefully. People with read access to an app can retrieve its run history.

## Verification

The [iOS workflow](../../.github/workflows/ios.yml) builds the toolkit, connects the Swift client to a temporary host, installs the app on a simulator, runs the UI test and archives an unsigned device build. The test host supplies controlled agent replies. The simulator ZIP runs on a compatible Mac simulator.

For local UI testing, first run `npm ci && npm run build` in `toolkit`. From this directory with a booted iPhone simulator, run the following command, replacing the device ID.

```sh
node Tests/host.mjs --simulator -scheme Cueloop -destination 'platform=iOS Simulator,id=DEVICE_ID' -parallel-testing-enabled NO test
```

## TestFlight

1. Choose your Apple Developer Program team under Signing & Capabilities and register a unique bundle ID. Replace the proposed `dev.cueloop.ios` in Cueloop.xcconfig if needed. Create the matching iOS app in App Store Connect.
2. Set a new build number for each upload. Choose Any iOS Device, then Product → Archive.
3. In Organizer, choose Distribute App → App Store Connect → Upload. After processing, complete export compliance and assign the build to an internal testing group in TestFlight. External testing may require beta review.

The simulator artifact and unsigned archive cannot be installed through TestFlight. Keep signing material out of the repository.
