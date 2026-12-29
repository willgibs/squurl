# Squurl in the Chrome Web Store

## Store listing

### Name

Squurl

### Short description

Save images, videos, links and pages to Squurl, the free design library on your Mac.

### Detailed description

Save images, videos, links and pages from Chrome to Squurl, and keep every design reference in one place, on your Mac.

Right-click an image, a video, a link or the page and choose Save to Squurl. (A video that only streams has no file to save, and the panel says so.) Or click Squurl in the toolbar to save the page you are on, or capture what it shows, or all of it from top to bottom as one picture. A page you save can come with a picture of what its tab shows; a switch in the panel turns that off.

Choose Pictures lays out the page’s pictures and videos, largest first. Press the ones you want, or save them all. Each item arrives in Squurl with the page it came from.

After a save, the panel says where it went. Choose another collection there, or write a line on why you kept it.

The extension needs the Squurl app on your Mac. Get it free at squurl.com, then turn the extension on in Squurl’s Settings, under Browser.

What you save stays on your Mac. The extension talks only to the Squurl app, through Chrome’s native messaging. It sees a page only when you use it there, and runs nothing in a page except when you press Capture Whole Page, which scrolls that page to its end and back, or Choose Pictures, which looks for the page’s pictures, or save a picture, a video or the page, which reads who the page says made it. To show you those, Chrome loads them once more from where the page has them, without cookies. It makes no other request, and has no account, no server and no analytics. Squurl itself downloads a picture or a video you save from its own address.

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

Save images, videos, links and pages from Chrome to the Squurl app on the same Mac.

### Permission justifications

#### activeTab

Reads the title of the tab where you just used the menu, and the address and title of the tab in front when you click the toolbar button, for Save This Page and Choose Pictures. A page saved from the menu with a picture has its address read as well, so that no other page is in the picture. It takes a picture of what the tab shows only when you choose Capture Visible Page, one after another down the page when you choose Capture Whole Page, or when you save that page, from the panel or the menu, with “Add a picture of what the tab shows” turned on, as it is at first. It gives nothing for any other tab.

True because: apps/extension/src/entrypoints/background.ts, apps/extension/src/page-picture.ts, apps/extension/src/whole-page.ts.

#### contextMenus

Shows Save Image to Squurl, Save Video to Squurl, Save Link to Squurl and Save Page to Squurl when you right-click a web page.

True because: `MENU` in apps/extension/src/entrypoints/background.ts.

#### nativeMessaging

Hands each save to the Squurl app on this Mac, the only thing the extension talks to.

True because: apps/extension/src/save.ts, docs/protocols/native-host.md.

#### storage

Keeps the last save for the toolbar panel in session storage, which Chrome empties when it closes. One thing stays after Chrome closes: whether a saved page comes with a picture, on or off. Nothing else is kept, and nothing is synced.

True because: apps/extension/src/last-save.ts, apps/extension/src/kept.ts; apps/extension/src/build-check.ts fails the build on any other key, any other kind of value and any other store that a file of the build names.

#### scripting

Optional: the extension is installed without it. It asks for it when you press Capture Whole Page or Choose Pictures, or save a picture, a video or the page, and gives it back when that page is done, stopped or failed. While it has it, it runs functions of its own in that tab, one for each of these. For Capture Whole Page the function measures the page, scrolls it to its end and back, and hides what sticks to the window, so that it is not in the picture again and again; it reads no text, no field and no address, and returns only numbers. For Choose Pictures the function finds the page’s pictures and videos and returns their addresses, sizes and descriptions; it scrolls the page only when you press Scroll for More, and reads no other text and no field. For a save, and for the pictures of Choose Pictures, the function reads who the page says made them, in what the page states for search engines and in the names it marks as makers. It runs nothing in any other tab and nothing at any other time.

True because: apps/extension/src/scripting.ts, apps/extension/src/in-page.ts, apps/extension/src/in-page-pictures.ts, apps/extension/src/in-page-makers.ts; apps/extension/src/build-check.ts fails the build on any other optional permission and on any other call that reaches a page.

### Remote code

No, I am not using remote code.

True because: Manifest V3 and apps/extension/src/build-check.ts (no `content_security_policy`, no remote script; the bundle is the zip).

### Data usage

- [x] Website content
- [x] Web history

This data goes only to the Squurl app on the same Mac, on the person’s click, and to no server.

True because: a save carries the address, the title and (for a capture, or a page saved with its picture) what the tab showed, or the whole page, of a page the person chose, or the addresses of the pictures they chose on it, and who the page says made it: apps/extension/src/request.ts, apps/extension/src/maker.ts, apps/extension/src/capture.ts, apps/extension/src/page-picture.ts, apps/extension/src/whole-page.ts.

Certifications: all three.

True because: nothing is sold, transferred or used beyond saving (docs/privacy-facts.md).

### Privacy policy URL

https://squurl.com/privacy

True because: apps/site/src/privacy.html.

## By hand, before the listing goes live

1. The developer account at the Chrome Web Store Developer Dashboard, with its one-time registration fee.
2. The first upload of `squurl-0.9.0-chrome.zip` as a draft, not submitted.
3. The Item ID from the dashboard (the Package tab shows it) written into the places apps/extension/README.md lists under “When the store has given the id”.
4. The Store listing fields pasted from `apps/extension/store/listing.md`.
5. The four screenshots and the small tile from `apps/extension/.output/store/`.
6. The Privacy practices fields from listing.md.
7. Before submitting, read the Data usage ticks against the dashboard’s own category names, and change them if they differ.
8. Try one packed update by hand: an installed version without the optional `scripting` line, updated to one with it, shows no question and stays on. Only an unpacked copy has been tried.
9. Before submitting, the site must be live, because the listing’s privacy policy address is the site’s /privacy page.
10. After the 1.0 build carries the id: upload the 1.0.0 zip and submit for review with "publish automatically" unchecked, then publish at launch (within 30 days of the review).
