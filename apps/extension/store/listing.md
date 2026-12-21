# Squurl in the Chrome Web Store

## Store listing

### Name

Squurl

### Short description

Save images, links and pages to Squurl, the free design library on your Mac.

### Detailed description

Save images, links and pages from Chrome to Squurl, and keep every design reference in one place, on your Mac.

Right-click an image, a link or the page and choose Save to Squurl. Or click Squurl in the toolbar to save the page you are on, or capture what it shows. Each item arrives in Squurl’s Inbox with the page it came from.

The extension needs the Squurl app on your Mac. Get it free at squurl.com, then turn the extension on in Squurl’s Settings, under Browser.

What you save stays on your Mac. The extension talks only to the Squurl app, through Chrome’s native messaging. It makes no request of its own, sees a page only when you use it there, and has no account, no server and no analytics. Squurl itself downloads a picture you save from the picture’s own address.

Squurl is free.

### Category

Productivity, under Tools (Will picks the nearest if the dashboard names them otherwise).

### Language

English (United States)

### Homepage URL

https://squurl.com

### Support URL

None.

## Privacy practices

### Single purpose

Save images, links and pages from Chrome to the Squurl app on the same Mac.

### Permission justifications

#### activeTab

Reads the title of the tab where you just used the menu. When you click the toolbar button, it reads that tab’s address and title, for Save This Page, and takes a picture of what the tab shows only when you choose Capture Visible Page. It gives nothing for any other tab.

True because: apps/extension/src/entrypoints/background.ts.

#### contextMenus

Shows Save image to Squurl, Save link to Squurl and Save page to Squurl when you right-click a web page.

True because: `MENU` in apps/extension/src/entrypoints/background.ts.

#### nativeMessaging

Hands each save to the Squurl app on this Mac, the only thing the extension talks to.

True because: apps/extension/src/save.ts, docs/protocols/native-host.md.

#### storage

Keeps the last save for the toolbar panel in session storage, which Chrome empties when it closes.

True because: apps/extension/src/last-save.ts; apps/extension/src/build-check.ts fails the build on any other storage.

### Remote code

No, I am not using remote code.

True because: Manifest V3 and apps/extension/src/build-check.ts (no `content_security_policy`, no remote script; the bundle is the zip).

### Data usage

- [x] Website content
- [x] Web history

This data goes only to the Squurl app on the same Mac, on the person’s click, and to no server.

True because: a save carries the address, the title and (for a capture) the picture of a page the person chose: apps/extension/src/request.ts, apps/extension/src/capture.ts.

Certifications: all three.

True because: nothing is sold, transferred or used beyond saving (docs/privacy-facts.md).

### Privacy policy URL

https://squurl.com/privacy

True because: apps/site/src/privacy.html.

## Hand checks for Will, not proven by a script

1. The developer account at the Chrome Web Store Developer Dashboard, with its one-time registration fee (his alone).
2. The first upload of `squurl-0.9.0-chrome.zip` as a draft, not submitted.
3. The Item ID from the dashboard (the Package tab shows it) sent to Fable, who starts the lane that writes it into the places of the README section.
4. The Store listing fields pasted from `apps/extension/store/listing.md`.
5. The three screenshots and the small tile from `apps/extension/.output/store/`.
6. The Privacy practices fields from listing.md.
7. Before submitting, read the Data usage ticks against the dashboard’s own category names, and change them if they differ.
8. Before submitting, the site must be live, because the listing’s privacy policy address is the site’s /privacy page.
9. After the 1.0 build carries the id: upload the 1.0.0 zip and submit for review with "publish automatically" unchecked, then publish at launch (within 30 days of the review).
