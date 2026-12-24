#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
stage="$(mktemp -d)"
app="$stage/Payload/OmniLink.app"
mkdir -p "$app" dist
out="$PWD/dist/OmniLink-unsigned.ipa"
cp ios/Info.plist "$app/"
bash ios/dashboard.sh "$app"
plutil -lint "$app/Info.plist"
xcrun --sdk iphoneos swiftc -swift-version 5 -parse-as-library -O -target arm64-apple-ios26.0 -sdk "$(xcrun --sdk iphoneos --show-sdk-path)" ios/OmniLink.swift ios/Transfer.swift ios/PhonePipe.swift ios/FileBatch.swift ios/PhoneHome.swift ios/ReceivedMedia.swift ios/Import.swift ios/PickedDocuments.swift ios/MobileUpdate.swift ios/Recipients.swift ios/RecipientRows.swift ios/Nearby.swift -o "$app/OmniLink"
xcrun swift ios/Icon.swift "$app"
(cd "$stage" && /usr/bin/zip -q -r "$out" Payload)
unzip -t "$out"
