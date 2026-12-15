# Web Reader for Duo (Xcode / iOS)

iOS **Safari Extension App** that embeds the Web Reader for Duo web extension. App Store name: **Web Reader for Duo**; home-screen and extension display name: **Web Reader for Duo**. Project, targets and scheme are named `WebReader`. Open this project on a Mac with Xcode 15+ and run on a physical iPhone.

**Project:** `WebReader.xcodeproj`

## Gallery

![Two tilted iPhone Duo screens compare standard Safari and edge-to-edge browsing](Docs/gallery/edge-to-edge.png)

![An article in Safari becomes a two-page eBook on iPhone Duo](Docs/gallery/webpage-to-ebook.png)

## Bundle IDs

| Target | Bundle ID |
| --- | --- |
| App | `com.ziruihao.WebReader` |
| Extension | `com.ziruihao.WebReader.Extension` |

You **must** select your Apple Developer **Team** in Signing & Capabilities for both targets before running on a device.

Minimum iOS: **27.1** (app and extension; manifest `strict_min_version` 27.1). Build with Xcode 27.1 or later.

## Run on a physical iPhone

1. On your Mac, open **`WebReader.xcodeproj`** in Xcode 15 or 16.
2. Select the **WebReader** scheme (the app, not the extension alone).
3. For **WebReader** and **WebReader Extension** targets:
   - Open **Signing & Capabilities**
   - Enable **Automatically manage signing**
   - Choose your **Team**
4. Plug in your iPhone, trust the computer if prompted, and select the device as the run destination.
5. Press **Run** (⌘R). Approve Developer Mode / trust the developer certificate on the phone if iOS asks.
6. On the iPhone: **Settings → Safari → Extensions** → enable **Web Reader for Duo** and allow it on all websites. The app's home screen walks through this, plus the Safari Feature Flags (Device Posture API, Viewport Segments API).
7. Open an article in Safari. Use the extension toolbar / page menu, or rotate to landscape to try auto-enter.

The containing app is a thin onboarding screen with the same enablement steps.

## What’s in this project

```
WebReader/
├── WebReader.xcodeproj/
├── WebReader/                 # iOS host app (SwiftUI)
├── WebReader Extension/
│   ├── SafariWebExtensionHandler.swift
│   └── Resources/                   # copied web extension (paths match manifest)
│       ├── manifest.json
│       ├── background/
│       ├── content/
│       ├── lib/
│       ├── reader/
│       ├── popup/
│       ├── settings/
│       └── icons/
├── Docs/demo/sample-article.html    # local smoke test — NOT in the extension bundle
└── README.md
```

Web resources are **copied into** `WebReader Extension/Resources/` (not referenced from the old scaffold path). The web-only scaffold remains at `../safari-reader-extension/` for browser-only demos.

## Notes

- Tip: Safari Web Extensions **cannot** hide the browser chrome/address bar; immersive reading requires user scroll-to-minimize or a standalone web app — do not fake fullscreen APIs that won’t work on iOS Safari.
- App icon asset slot is empty — add a 1024×1024 icon before App Store submission.
- Extraction uses Mozilla Readability (vendored in `lib/`, Apache-2.0) with a heuristic fallback.
- Demo HTML lives under `Docs/` so it does not ship inside the `.appex`.
- After pulling scaffold fixes: rebuild/run the **WebReader** scheme on device (⌘R); if the extension looks stale, delete the app, Run again, then re-enable under **Settings → Safari → Extensions**.
