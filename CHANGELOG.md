# Changelog

What changed in SKUBI CLIPPING for people using the product. Newest dates are first.

Add a line here when a pull request changes something a user can see. Use **New**, **Improved**, **Fixed**, or **Under the hood**, describe the change in plain language, and link the pull request. Skip internal-only work, or fold it into one **Under the hood** line. Do not include customer names, email addresses, user IDs, or anything else private.

## 2026-11-21

- **New:** Gaming is now an editor workspace: choose camera and gameplay footage, compose a vertical clip, adjust the layout, preview the real video, and export an MP4. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))

## 2026-11-19

- **Fixed:** Live framing offers exactly five modes again: Auto 9:16, Full frame 9:16, Speaker pan, Split-screen and Original. Gaming left this list while it is rebuilt as its own module; sessions saved with Gaming now use Auto 9:16. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))
- **Improved:** Clip generation now switches to an available AI provider immediately when a provider reports that its daily quota is exhausted. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))
- **Fixed:** Admin account deletion now cancels tasks that are still pending as well as queued or processing. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))

## 2026-11-18

- **New:** Live Gaming stacks a detected facecam above gameplay in a vertical clip, shows game names supplied by the platform, and can create candidate clips around audio/visual activity peaks. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))
- **Fixed:** Live keeps its saved Gaming framing through interval capture and clip rendering, so Gaming clips remain vertical. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))
- **Improved:** Live subtitle settings now let you detect the spoken language automatically or guide transcription with a common language. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))
- **New:** Editor users can add a saved logo watermark and choose between Auto 9:16, full image, speaker pan, split screen, and original framing. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))

## 2026-11-14

- **Fixed:** Temporary failures in live-session tracking no longer trigger the Next.js error overlay; Admin shows a status and retries with increasing delays. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))

## 2026-11-13

- **Fixed:** Section maintenance now takes effect when users navigate within the app, not only after a full page reload. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))
- **Improved:** Maintenance notices now use the site's black-and-red style, section controls cover shared destinations, and Editor has a dedicated page for opening completed clips. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))
- **New:** Admins can put Create, Live, Library, Social, Analytics, Agents, API settings, Settings, Editor, or the whole website into maintenance while keeping admin access. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))
- **Fixed:** The admin dashboard stays available if maintenance settings cannot load and explains when their database migration is missing. ([#3](https://github.com/joshuaduran0417-star/skbclipping/pull/3))
- **Fixed:** Local Ollama defaults to `localhost` outside Docker while Docker deployments use the host gateway. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))

## 2026-11-12

- **Improved:** Social Accounts now explains when a platform needs server setup instead of labeling it as coming soon, and TikTok shows its app-audit requirements. Analytics compares TikTok's measured daily views week over week and suggests practical experiments when views fall. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** The profile menu and admin user cards show each user's Free, Pro, or Creator plan in red, green, or blue, including admin-assigned plans on self-hosted installs. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Admins can see live session time for signed-in users; inactive users stop counting. The user list uses a responsive card grid. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** The admin's active-session timer now keeps its original start time across page refreshes and stops counting after the user's presence expires. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** The admin user list now has responsive User, Plan, Tasks, and Actions sections. Admin plan changes use one save button, and the duplicate processing count was removed from the dashboard summary. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Clip selection now considers strong visual changes alongside transcript hooks and audio peaks. New jobs scan visual and audio signals alongside transcription and reuse the results during selection instead of waiting to scan afterward. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** Failed clip renders now remove incomplete video files so retries do not leave partial clips behind. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **New:** Users can choose a unique username, check availability, and sign in with email or @username; verification emails now use the SKBClipping name. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Users can see their video minutes in Settings and the app sidebar, including monthly usage in self-hosted mode; administrators can assign monthly or yearly Pro and Creator access, review each user's monthly usage, and manage plans from mobile. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Face-aware reframing now follows vertical movement in portrait source videos instead of keeping one static crop. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Landing-page and demo clip previews now use the creator portrait instead of the previous podcast speaker, and the walkthrough includes Live. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Light and dark themes now share a cinematic black, white, and restrained red palette, replacing the violet accents while keeping the existing layout and theme switcher. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))

## 2026-11-11

- **Fixed:** Library and sign-in now load Prisma's query engine for the server's CPU architecture, preventing database-backed pages from failing on ARM64 deployments. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** The generation screen keeps working if a cached translation catalog is missing the clip-cutting or library-saving labels. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** The generation progress bar now shows its percentage inside the bar and tracks downloading, transcription, AI analysis, clip cutting, and saving clips to the library. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Fast-mode local Whisper transcription uses a smaller decoding beam to shorten CPU processing while preserving word-level timestamps. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** The Library now shows a live percentage and progress bar on each queued or processing generation. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** The admin queue's cancel action now recognizes administrator permissions when stopping another user's active generation. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Administrators can cancel any queued or processing generation from the live queue in the admin dashboard. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **New:** Enable maintenance mode to show visitors a maintenance notice while administrators retain access to test the site. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** Failed generations show the saved processing message on their detail page instead of hiding it behind a generic error. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Admins can open a user's complete library, preview and download finished clips, and inspect any generation in read-only mode. Regular users cannot access another account's library. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Create and Live now use the same five framing modes, preview each layout, and carry the selected mode through Live clip processing. Speaker pan and split-screen explain that automatic framing is used if two speakers cannot be detected. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** The Stop button on Live sessions now has a translation in every supported language, so opening an active recording no longer triggers a missing-message error. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** Live capture now accepts streams that provide separate video and audio feeds instead of a single combined format. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** Live interval progress now follows the processing task's final state, and failed intervals show the task error with a link to retry it. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** The Live detail screen now embeds supported YouTube, Twitch, and Kick broadcasts and shows the recording timer over the player while capture is active. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Live session details show when recording began and update the elapsed recording time every second. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **New:** Live's link composer has a compact settings menu for clip length, recording cadence, subtitle template, and hook-title style; your choices apply to every recording interval. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Live recording history uses compact cards on phones, so details and actions fit without horizontal scrolling. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** Administrators can open the admin dashboard from the mobile navigation on phones and small tablets. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **New:** Signed-in users see a prominent, dismissible Live introduction with a shortcut to record public streams and discover AI-selected clips. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** The Live information icon stays at the right edge of the settings row across screen sizes, and the Live welcome modal now has a red broadcast icon and a subtle warm dark-mode gradient. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** The Live welcome modal appears again after sign-in for users who dismissed an earlier version. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** The Library can select all failed generations for permanent deletion after confirmation. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** The Live welcome modal appears once per sign-in, remains dismissed across refreshes, and reappears after the user signs out and back in. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Fixed:** Temporary failures loading fonts or generations are shown inline instead of opening the development error overlay. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Create now lets you preview and choose a hook-title style, remembers your choice, and applies it to new clips and retries. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))
- **Improved:** Create and Live settings now preview hook titles and subtitles together, updating the sample as you change styles. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))

## 2026-11-10

- **New:** Live now keeps a history of your recordings at `/live`, with each entry opening its own detail page for capture progress and clips. Public YouTube, Twitch, and Kick broadcasts are recorded in configurable intervals, and each interval uses your plan minutes. ([#1](https://github.com/joshuaduran0417-star/skbclipping/pull/1))
- **Improved:** On phones, the profile menu now gives direct access to account settings and sign out, alongside search and theme controls. ([App shell](https://github.com/FujiwaraChoki/supoclip/blob/main/frontend/src/components/app/app-shell.tsx))
- **Improved:** iPhone browsers no longer show an automatic App Store banner when someone visits the website. ([Site metadata](https://github.com/FujiwaraChoki/supoclip/blob/main/frontend/src/app/layout.tsx))
- **Improved:** The generation library now uses `/library`; old `/list` links continue to redirect to it. ([Library route](https://github.com/FujiwaraChoki/supoclip/blob/main/frontend/src/app/library/page.tsx))
- **Fixed:** Create and sign-in now open the generation screen directly, even if a browser has cached an old redirect from the homepage. ([Create screen](https://github.com/FujiwaraChoki/supoclip/blob/main/frontend/src/components/home-app.tsx))
- **New:** Manage your display name, profile photo, sign-in email, and password from Settings. Email changes require verification, and password changes sign out other sessions. ([Account settings](https://github.com/FujiwaraChoki/supoclip/blob/main/frontend/src/components/account-settings.tsx))
- **Improved:** Account & profile no longer takes up a card in Settings; it stays available from the profile menu. ([App shell](https://github.com/FujiwaraChoki/supoclip/blob/main/frontend/src/components/app/app-shell.tsx))
- **Improved:** On desktop, search stays in the sidebar and the profile, email, and theme controls sit at the bottom, matching the original layout. Open the profile avatar for account settings and sign out. ([App shell](https://github.com/FujiwaraChoki/supoclip/blob/main/frontend/src/components/app/app-shell.tsx))
- **Improved:** The clip editor lets you style hook titles with custom text and highlight colors, choose the word to emphasize, and preview clean, highlighted, boxed, or outlined looks before export. ([Editor inspector](https://github.com/FujiwaraChoki/supoclip/blob/main/frontend/src/components/editor/inspector.tsx))
- **Fixed:** If a generation is unavailable to the signed-in account, the task page explains the issue and links back to the library instead of showing a development error overlay. ([Task page](https://github.com/FujiwaraChoki/supoclip/blob/main/frontend/src/app/tasks/%5Bid%5D/page.tsx))
- **Fixed:** The MCP server starts correctly again, and backend logs recognize requests from the iPhone app. ([MCP server](https://github.com/FujiwaraChoki/supoclip/blob/main/mcp/src/supoclip_mcp/server.py))

## 2026-11-08

- **Fixed:** Uploading a video from the iPhone app no longer fails when sending the file takes longer than five minutes. ([#348](https://github.com/FujiwaraChoki/supoclip/pull/348))

## 2026-11-07

- **Fixed:** TikTok publishing is paused for now, with a short note in Social settings, while an issue with TikTok is fixed. ([#343](https://github.com/FujiwaraChoki/supoclip/pull/343))

## 2026-11-06

- **Fixed:** When YouTube audio comes through the backup download route, the video's length is read correctly, so clips from its last minutes are no longer dropped. ([#333](https://github.com/FujiwaraChoki/supoclip/pull/333))
- **Under the hood:** New features can be switched on for the web and iPhone apps separately, without an update. ([#340](https://github.com/FujiwaraChoki/supoclip/pull/340))

## 2026-11-05

- **Fixed:** The homepage shows TikTok publishing and scheduling as available alongside YouTube, with updated pricing details and FAQ answers. Instagram remains marked as coming soon. ([#339](https://github.com/FujiwaraChoki/supoclip/pull/339))
- **Improved:** Generations show a short, varied notice when a video takes longer than usual. The notice survives a page refresh, replaces the time estimate during delays, and clears when processing continues. ([#336](https://github.com/FujiwaraChoki/supoclip/pull/336))
- **Improved:** Pro includes 10 AI edits per month and Creator includes 100. The editor shows the remaining allowance and reset date, and failed requests restore the edit. ([#335](https://github.com/FujiwaraChoki/supoclip/pull/335))
- **New:** A dedicated FAQ lists every supported spoken language and regional variant, with search and answers about language detection, captions, translation limits, and video processing. It is available in all six interface languages and linked from the homepage and footer. ([#334](https://github.com/FujiwaraChoki/supoclip/pull/334))
- **Under the hood:** Preview deployments use an upload timeout within the hosting platform's supported limit. ([#334](https://github.com/FujiwaraChoki/supoclip/pull/334))
- **Fixed:** Clips stitched together after cutting pauses no longer risk a frozen picture while the audio keeps playing. ([#333](https://github.com/FujiwaraChoki/supoclip/pull/333))
- **Under the hood:** Groundwork for new ways to turn a video into clips, not yet available to everyone. ([#333](https://github.com/FujiwaraChoki/supoclip/pull/333))
- **Improved:** The create screen keeps length, captions, framing, cleanup, and B-roll in one Settings menu, so the composer stays on one line. ([#337](https://github.com/FujiwaraChoki/supoclip/pull/337))
- **Improved:** The create screen remembers your captions, framing, cleanup, B-roll, length, and other settings on your account, and Settings has a one-click reset. Topics, instructions, and part counts still start fresh for each video. ([#337](https://github.com/FujiwaraChoki/supoclip/pull/337))
- **New:** A short, skippable tour walks you through new features once, on the real page, so you can find them without reading release notes. ([#337](https://github.com/FujiwaraChoki/supoclip/pull/337))
- **Fixed:** Long Chinese, Japanese, and Korean titles stay inside the frame instead of running off both edges. ([#337](https://github.com/FujiwaraChoki/supoclip/pull/337))
- **Fixed:** Clips no longer carry chapter markers or extra data tracks from an uploaded MKV file. ([#337](https://github.com/FujiwaraChoki/supoclip/pull/337))
- **Fixed:** Failed generations no longer show file paths or technical processing errors. ([#337](https://github.com/FujiwaraChoki/supoclip/pull/337))
- **Under the hood:** Updated sign-in, video-processing, and developer tools to address published security vulnerabilities. ([#338](https://github.com/FujiwaraChoki/supoclip/pull/338))

## 2026-11-03

- **Fixed:** YouTube videos blocked in the downloader's region can retry from a supported region while keeping saved transcripts and other download options available. Generation and editing explain any remaining regional restriction and suggest uploading the file or choosing another source. ([#332](https://github.com/FujiwaraChoki/supoclip/pull/332))
- **Fixed:** Retrying a failed generation keeps completed clips and your edits, reuses finished transcription and analysis, and generates only the missing clips. Temporary YouTube download failures get a limited automatic retry before falling back. ([#329](https://github.com/FujiwaraChoki/supoclip/pull/329))
- **Improved:** The recovery action is now called “Retry generation” instead of “Resume.” ([#329](https://github.com/FujiwaraChoki/supoclip/pull/329))

## 2026-10-31

- **New:** Download all of a generation's clips at once as a ZIP from the task page. The download starts right away and streams the original files. ([#321](https://github.com/FujiwaraChoki/supoclip/pull/321))
- **Improved:** The footer, terms, and privacy policy now identify the company operating SKUBI CLIPPING. ([#314](https://github.com/FujiwaraChoki/supoclip/pull/314))
- **New:** Switch between a light and dark theme from the sidebar (or the header on mobile). The app starts light and remembers your choice; the website and sign-in pages stay light. ([#312](https://github.com/FujiwaraChoki/supoclip/pull/312))

## 2026-10-29

- **Fixed:** A large video upload finishes once the file is stored, instead of waiting on a copy that can time out. Uploading the same file again reuses it. ([#306](https://github.com/FujiwaraChoki/supoclip/pull/306))

## 2026-10-28

- **Fixed:** When a YouTube download has to fall back to HLS audio, clips stay in the video's original language instead of an automatic dub or an audio-description track. ([#303](https://github.com/FujiwaraChoki/supoclip/pull/303))

## 2026-10-25

- **Fixed:** Deleting a generation no longer restores used video minutes, and every new video has its length verified before minutes are charged. ([#261](https://github.com/FujiwaraChoki/supoclip/pull/261))
- **Fixed:** Upgrading from Pro to Creator takes effect after the upgrade payment succeeds. If that payment is still open or does not go through, you stay on the plan you already paid for. ([#260](https://github.com/FujiwaraChoki/supoclip/pull/260))
- **Fixed:** Downloading a clip in a social format no longer waits on the whole re-encode, so a long export can finish instead of timing out. ([#258](https://github.com/FujiwaraChoki/supoclip/pull/258))
- **Fixed:** Copying an API key, a creator code, or a share link still works when the browser blocks the clipboard. If it cannot copy, the text is selected and a message tells you to copy it yourself. ([#257](https://github.com/FujiwaraChoki/supoclip/pull/257))
- **Under the hood:** A brief server error no longer clears the YouTube download notice or the What's new list, and those checks are not reported as crashes. ([#257](https://github.com/FujiwaraChoki/supoclip/pull/257))

## 2026-10-24

- **Fixed:** A YouTube video whose direct audio link is blocked is retried over HLS before a paid download. ([#250](https://github.com/FujiwaraChoki/supoclip/pull/250))
- **New:** The site is available in Bahasa Indonesia. ([#243](https://github.com/FujiwaraChoki/supoclip/pull/243))
- **Fixed:** Phone videos recorded in portrait no longer fail to render. ([#241](https://github.com/FujiwaraChoki/supoclip/pull/241))
- **Fixed:** Editing a clip keeps a split-screen or stacked layout instead of flattening it back to a single frame. ([#238](https://github.com/FujiwaraChoki/supoclip/pull/238))

## 2026-10-23

- **Improved:** Uploads can be as large as 4 GB. Video above 1080p or 60 fps is scaled down automatically before clipping. ([#220](https://github.com/FujiwaraChoki/supoclip/pull/220))
- **Improved:** Automatic vertical framing keeps more of the scene around the speaker, instead of cropping in on the face alone. ([#236](https://github.com/FujiwaraChoki/supoclip/pull/236))
- **Improved:** Clip analysis on Claude Sonnet uses the model's structured output, so a long video is more likely to come back with a full set of clips. ([ddbc537](https://github.com/FujiwaraChoki/supoclip/commit/ddbc53715c15fdba25d33f6ec4dfc45943b96476))
- **Under the hood:** When you submit a video link, a sanitized copy is written to the logs, including when the job is rejected. ([#235](https://github.com/FujiwaraChoki/supoclip/pull/235))

## 2026-10-22

- **New:** Reaction videos and two people talking over each other can be stacked in the vertical frame. ([#224](https://github.com/FujiwaraChoki/supoclip/pull/224))

## 2026-10-21

- **New:** Hosted plans are billed by hours of source video. Pro is $9.99/month for 10 hours at 720p, Creator is $24.99/month for 25 hours at 1080p, and yearly billing is two months free. Pro subscribers from before this change keep 1080p. ([#216](https://github.com/FujiwaraChoki/supoclip/pull/216))
- **Improved:** Pricing cards spell out how much video a plan includes, and the price stays inside the card. ([#225](https://github.com/FujiwaraChoki/supoclip/pull/225))
- **New:** Paste a Twitch or Kick link — a VOD or a clip — and those sources show up alongside YouTube. ([#227](https://github.com/FujiwaraChoki/supoclip/pull/227), [#228](https://github.com/FujiwaraChoki/supoclip/pull/228))
- **Improved:** Calls and talking-head videos are framed more carefully for a vertical crop. ([#217](https://github.com/FujiwaraChoki/supoclip/pull/217))
- **Fixed:** A clip that rewinds to set up the hook stays within 60 seconds, and a long hook title fits on screen. ([#221](https://github.com/FujiwaraChoki/supoclip/pull/221))
- **New:** The site and app are available in English, Spanish, Portuguese, German, and Chinese. ([#211](https://github.com/FujiwaraChoki/supoclip/pull/211))
- **Under the hood:** YouTube downloads hold up better when several jobs run at once, including through a residential proxy when one is configured. ([#218](https://github.com/FujiwaraChoki/supoclip/pull/218), [#223](https://github.com/FujiwaraChoki/supoclip/pull/223))

## 2026-10-20

- **Fixed:** After you edit a clip, the caption animation and the hook title from the original render stay in place. ([#210](https://github.com/FujiwaraChoki/supoclip/pull/210))

## 2026-10-18

- **Fixed:** The editor keeps karaoke captions from the generated clip, including the font, size, and position. ([#200](https://github.com/FujiwaraChoki/supoclip/pull/200))

## 2026-10-17

- **Under the hood:** YouTube downloads go through yt-dlp or Apify. ([#198](https://github.com/FujiwaraChoki/supoclip/pull/198))

## 2026-10-16

- **New:** Connect YouTube, TikTok, or Instagram to publish a clip and see how those posts perform. ([#98](https://github.com/FujiwaraChoki/supoclip/pull/98))
- **Improved:** The library groups each generation with its original video, and an uploaded file keeps its filename. ([#197](https://github.com/FujiwaraChoki/supoclip/pull/197))
- **New:** A self-hosted install can use its own YouTube download service. ([#196](https://github.com/FujiwaraChoki/supoclip/pull/196))
- **Under the hood:** If the first YouTube download does not check out, SKUBI CLIPPING can try another one within the same limit. ([#195](https://github.com/FujiwaraChoki/supoclip/pull/195))

## 2026-10-15

- **Under the hood:** Clips and uploads are stored durably and removed when you delete them. ([#186](https://github.com/FujiwaraChoki/supoclip/pull/186))

## 2026-10-14

- **Improved:** The generation page shows while a video is still importing, then clears that note once it is ready. ([#189](https://github.com/FujiwaraChoki/supoclip/pull/189), [#190](https://github.com/FujiwaraChoki/supoclip/pull/190))

## 2026-10-13

- **New:** A public status page shows whether SKUBI CLIPPING is up. ([0aab079](https://github.com/FujiwaraChoki/supoclip/commit/0aab079))
- **Fixed:** Closing a video stops the transfer instead of leaving it running. ([#187](https://github.com/FujiwaraChoki/supoclip/pull/187))

## 2026-10-12

- **Fixed:** Caption templates use the real TikTok Sans Bold and THEBOLDFONT, and oversized caption styles are smaller. ([#185](https://github.com/FujiwaraChoki/supoclip/pull/185))

## 2026-10-11

- **New:** Clips open on a short hook, then cut to the sentence where the moment actually starts. ([#174](https://github.com/FujiwaraChoki/supoclip/pull/174))
- **Improved:** Long pauses are tightened so a clip keeps moving. ([#173](https://github.com/FujiwaraChoki/supoclip/pull/173))
- **Improved:** On a wide shot with several people, the crop follows whoever is speaking. ([#175](https://github.com/FujiwaraChoki/supoclip/pull/175))
- **Improved:** A long video is reviewed in sections, then the best moments are ranked together. ([#176](https://github.com/FujiwaraChoki/supoclip/pull/176))
- **Fixed:** Face tracking works again, so a vertical crop can stay on the person. ([#177](https://github.com/FujiwaraChoki/supoclip/pull/177))
- **Improved:** Upscaled vertical crops look sharper. ([#172](https://github.com/FujiwaraChoki/supoclip/pull/172))
- **Improved:** Each video produces at most 10 clips. ([#181](https://github.com/FujiwaraChoki/supoclip/pull/181))
- **New:** The home page and the demo play a new set of podcast clips. ([#182](https://github.com/FujiwaraChoki/supoclip/pull/182))
- **New:** Checkout accepts a creator promo code. ([#183](https://github.com/FujiwaraChoki/supoclip/pull/183))
- **New:** The app can show an announcement from the SKUBI CLIPPING team. ([#179](https://github.com/FujiwaraChoki/supoclip/pull/179))
- **Improved:** The home page includes the Product Hunt badge. ([#184](https://github.com/FujiwaraChoki/supoclip/pull/184))
- **Fixed:** If every clip fails to render, the job is marked failed instead of looking finished. A job that never starts does not use your monthly video allowance. ([#169](https://github.com/FujiwaraChoki/supoclip/pull/169), [#170](https://github.com/FujiwaraChoki/supoclip/pull/170), [#171](https://github.com/FujiwaraChoki/supoclip/pull/171))

## 2026-10-10

- **New:** The creator program is open. Apply, share your code, and your audience gets 20% off for 3 months. Approved creators get Pro. ([#165](https://github.com/FujiwaraChoki/supoclip/pull/165))
- **Improved:** Pricing explains that self-hosting is free, next to the hosted plans. ([#166](https://github.com/FujiwaraChoki/supoclip/pull/166))
- **Improved:** Affiliate is linked from the top of the site and the footer. ([#168](https://github.com/FujiwaraChoki/supoclip/pull/168))

## 2026-10-06

- **Improved:** Captions detect the spoken language, stay lined up with the audio, and use fonts that cover more languages. ([#163](https://github.com/FujiwaraChoki/supoclip/pull/163))

## 2026-10-05

- **New:** A demo page and practical guides cover clipping, self-hosting, and how SKUBI CLIPPING compares with other tools. ([#160](https://github.com/FujiwaraChoki/supoclip/pull/160))

## 2026-10-04

- **Improved:** Upgrade prompts explain what the next plan adds, and you can move from Pro to Creator without starting a new subscription. ([#159](https://github.com/FujiwaraChoki/supoclip/pull/159))

## 2026-10-03

- **New:** You can delete your account from Settings. ([#158](https://github.com/FujiwaraChoki/supoclip/pull/158))
- **New:** If you forget your password, you can reset it by email. ([#157](https://github.com/FujiwaraChoki/supoclip/pull/157))

## 2026-10-02

- **Fixed:** A transcription that stalls gives up instead of waiting forever, and the app can tell when the worker is down. ([#155](https://github.com/FujiwaraChoki/supoclip/pull/155))
- **Under the hood:** Self-hosted installs can build a CPU-only image and keep the sign-in addresses they already use. ([#153](https://github.com/FujiwaraChoki/supoclip/pull/153), [#154](https://github.com/FujiwaraChoki/supoclip/pull/154))
