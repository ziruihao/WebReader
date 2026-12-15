# Web Reader for Duo

A Safari extension built for iPhone Duo. Read edge to edge on the outer display, then unfold into book posture to read articles in a two-page spread.

![Edge-to-edge browsing on the iPhone Duo outer display](Docs/gallery/edge-to-edge.png)

![A Safari article shown as a two-page eBook on iPhone Duo](Docs/gallery/webpage-to-ebook.png)

## Getting started

1. Open **Settings → Apps → Safari → Extensions** and enable **Web Reader for Duo**.
2. Open an article in Safari and allow the extension to access the site when prompted.
3. To open the reader manually, choose **Web Reader for Duo → Enter / Exit reader** from Safari’s page menu.

For automatic book mode on iPhone Duo, enable **Device Posture API** and **Viewport Segments API** in Safari’s **Advanced → Feature Flags** settings.

## Build from source

Requires **Xcode 27.1 or later** and **iOS or iPadOS 27.1 or later**. Open [WebReader.xcodeproj](WebReader.xcodeproj), select the **WebReader** scheme, and choose your Apple Developer team for both the app and extension targets in **Signing & Capabilities**. Run the app on your device, then enable the extension in Safari.

A [sample article](Docs/demo/sample-article.html) is included for local testing.
