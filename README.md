# Greyhour

A Chrome extension that blocks distracting websites while you study.

## Features

- **Timer sessions** (25 / 45 / 60 min) that block your list until they run out
- **Pomodoro cycles**: focus, short break, repeat, with a long break after the last round. Sites are unblocked during breaks and blocked again when the next round starts
- **Schedules**: turn blocking on automatically for chosen days and hours (overnight windows like 22:00 to 06:00 work too)
- **Badge countdown** on the toolbar icon showing the minutes left
- **Block this site** button that adds the site you're on in one click
- **Blocklist presets**: Social media, Video & streaming, Games, News, plus your own sites
- **Keyboard shortcut** (default `Alt+Shift+F`) to start or stop a session; change it at `chrome://extensions/shortcuts`
- **Greyscale mode**: turn web pages grey (never, only during focus sessions, or always) so the internet is less rewarding to scroll while you study; see "Greyscale" below
- **Friction when you quit early**: Stop makes you wait (30 seconds by default) or type a sentence first, and while a session runs you can't just un-check your way out of it (see "Stopping early" below)
- **Stats**: blocked attempts today, over 7 days and all time, with a 7-day chart
- **Anonymous block counter** for the developer (optional, off until you set it up, and users can switch it off): one number, never sites (see "Anonymous counter" below)
- The blocked page counts down and sends you back to the site on its own when blocking ends
- **Homework**: add assignments, read your Google Classroom To-do page, or connect a school calendar (Canvas, Schoology), see what's due, and get a focus session suggested, announced or started automatically when something is due soon (see below)

## Install

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and choose this folder
4. Pin the extension from the puzzle-piece menu

After editing any file, click the reload arrow on the extension's card.

## How it works

| File | Job |
|---|---|
| `shared.js` | All the logic: schedule, Pomodoro phases, blocklist matching, overall state, and the rules for stopping early. No browser APIs, so it is easy to test |
| `content.js` | Runs on every page; sends blocked sites to `blocked.html`, turns pages grey when greyscale is on, and re-checks when settings or time boundaries change |
| `background.js` | Badge countdown, keyboard shortcut (including its stop friction), block counting, the optional anonymous counter upload |
| `config.js` | One setting: `COUNTER_URL`, where the anonymous counter is sent (empty = nothing is ever sent) |
| `popup.*` | The toolbar popup |
| `blocked.*` | The page shown instead of a blocked site (also shows what's due next) |
| `ics.js` | Reads a calendar (.ics) file into assignments |
| `hwcore.js` | Homework logic: merging, "due soon", and the suggest / notify / auto-start decisions. No browser APIs, so it is easy to test |
| `hwbg.js` | Background part of homework: feed downloads every 30 minutes, notifications, auto-start |
| `classroom-parse.js` | Makes sense of Classroom's To-do page text: due dates written in words ("Due tomorrow", "Nov 6, 11:59 PM"), finding rows, merging lists. No browser APIs, so it is easy to test |
| `classroom.js` | Runs only on classroom.google.com, and only after you connect: reads the To-do page and hands the list to the extension |
| `classroom-bg.js` | Background part of Classroom: stores what the page reported, opens the To-do page for "Connect" / "Update now" |
| `homework.*` | The Homework page (add assignments, reminder settings); `homework-feeds.js` and `homework-classroom.js` are its calendar and Google Classroom boxes |
| `popup-hw.js` | The homework card in the popup |

Blocking is on when **any** of these is true: a timer is running, a Pomodoro focus round is running, the schedule is in its window (and you haven't skipped that session), or "Always on" is checked.

Settings and stats are stored in `chrome.storage.local`, so they stay on your computer.

## Greyscale

Open **Greyscale** in the popup and choose:

- **Never** (default)
- **During focus sessions**: pages go grey when blocking starts (timer, Pomodoro focus round, schedule or Always on) and colour comes back during Pomodoro breaks and when the session ends
- **Always**

It changes right away on tabs that are already open, no reload needed. How it works: `content.js` adds one style rule, `html { filter: grayscale(1) }`, so images and video are grey too.

What it can't do: Chrome doesn't let extensions change the browser's own tabs, toolbar and menus, so only the web page itself goes grey. Chrome's built-in pages (the New Tab page, `chrome://` pages) and the Chrome Web Store are off limits to extensions and stay in colour. Greyscale doesn't count as "unblocking", so it is never locked by the stop-early friction.

## Stopping early (friction)

People rarely quit a focus session because they decided to; they quit because quitting was one click away. So ending a session early takes a moment. Pick how under **Stopping early** in the popup:

- **Make me wait first** (default): press Stop and a card says "Take a breath. You can stop in 30s." When the wait is over, **Stop now** unlocks for two minutes. **Keep focusing** cancels. The wait is 5 to 300 seconds.
- **Make me type a sentence**: type a sentence (a different one each time; pasting is turned off) and then Stop now unlocks.
- **Let me stop instantly**: no friction, like before.

What it covers:

- The **Stop** button, switching **Always on** off, and the **keyboard shortcut**. The first shortcut press asks and tries to open the popup; a second press after the wait stops the session (in type mode only the popup can confirm). Meanwhile the toolbar badge shows `wait`, `OK?` or `type`.
- A session that runs on your **schedule**: the button becomes "Skip this scheduled session", which skips only that day's window.
- While a session is running you can't remove blocked sites, un-check a preset, switch off or cut short a schedule that is running right now, or change these friction settings. (Adding sites is fine.) Otherwise "un-check Social media" would be a one-click way round it. You also can't start a new timer on top of a running one, since a shorter timer would end it early. Stop the session first, which asks you to wait.

What it leaves alone:

- Stopping within the first minute of starting a session is instant, in case you clicked by mistake.
- Sessions that simply run out, and anything you do when no session is running.

**It is a speed bump, not a lock.** Anyone can switch the extension off at `chrome://extensions`, use another browser or pick up their phone. The aim is a pause at the moment of temptation, not a prison.

The popup keeps a count on your computer ("You asked to stop 7 times: 4 kept going, 3 stopped"). If you want an experiment for a write-up: spend a week with friction off and a week with it on, and compare how often you asked to stop, how often you gave in, and the blocked-attempts chart.

## Homework

Open it from the popup ("Open homework page").

- **Add assignments** by hand: name, class and due date/time.
- **Connect Google Classroom.** Press **Connect Google Classroom** on the Homework page. Greyhour opens your Classroom *To-do* page in a tab, reads the assignment names, classes and due dates from it, closes the tab again and adds them to your list. Classroom gives students no calendar link or feed, and its official API needs a Google Cloud project plus your school's approval, so this works from what the page shows:
  - It runs only on classroom.google.com and only after you connect. It reads names, classes and due dates, keeps them in `chrome.storage.local`, and sends them nowhere. **Disconnect** removes everything it saved.
  - It updates when you open the To-do page yourself, or when you press **Update now** (that opens the page in a background tab for a few seconds). It cannot refresh by itself while you're not using Classroom.
  - Assignments without a due date are skipped. Work you turn in drops off the list the next time the To-do page is read; if something you turned in still shows, tick it off.
  - If you use more than one Google account, Connect opens the default one. Open your school's To-do page yourself once and Greyhour remembers which account number to use.
  - **Honest limits:** it understands Classroom in English only, and it was written and tested against imitations of the To-do page, not real student accounts. It can misread a row, or stop working when Google changes the page. When it finds assignments but can't read their dates it says so and keeps your list unchanged; **Copy debug info** puts what it saw (a few rows, plus the text of the list, so including assignment and class names) on your clipboard so you can send it to the developer.
- **Connect a school calendar** by pasting its iCal link: Canvas (Calendar > Calendar Feed) or Schoology (Calendar > Export); the menu names vary by school. Any `.ics` or `webcal://` link works. Feeds refresh every 30 minutes. (Google Classroom's class calendars belong to the teacher, so students normally don't get a link for them. Use the Classroom box instead.)
- **Suggest, notify or auto-start.** When something is due within 24 hours (adjustable), the popup offers to start a focus session. You can also turn on a desktop notification, or let Greyhour start a session by itself when something is due within a few hours. Auto-start is off by default. It only starts when nothing else is running, at most once every 2 hours, and never twice for the same assignment within 4 hours. If you are already in a session when an assignment comes due, it counts as handled and won't start another when you stop.

Permissions: Chrome asks for access to your calendar's website only when you connect it, and for notifications only if you turn them on. Calendar links are secret, so they are stored only in `chrome.storage.local` on your computer and are never sent anywhere except to the calendar's own server. The Classroom reader is a script declared for `https://classroom.google.com/*` in `manifest.json`; it does nothing until you press Connect. (If you publish this extension, the Chrome Web Store will want that host access explained in its privacy section.)

Limits: repeating events in calendar feeds are skipped (usually class meetings, not assignments). Classroom is read from the page, not through Google's API, so it is only as reliable as Classroom's page layout.

## Anonymous counter

Chrome's dashboard tells you how many people installed the extension, but not how many distractions it blocked. If you want that total, Greyhour can send you one anonymous number now and then.

**What is sent:** one message about once an hour (and a minute after Chrome starts), only if something was blocked, containing a single number: `{"count":12}`. It is sent with no cookies, no referrer and no ID. It never contains sites, page addresses, names, homework or Classroom information.

**Where it goes:** to the address in `config.js`. It ships empty, so nothing is sent and the popup shows nothing about it. To turn it on, set up the free Google Apps Script in `../counter-server/` (the steps are in `SETUP.md`, about five minutes). It adds the numbers up per day in a Google Sheet that you own and emails you a summary each morning. Your email address is never written in the extension.

**What users see and control:**

- The first time they open the popup they see a short notice ("One anonymous number...") with **Okay** and **Turn off**. Nothing is sent before they have seen it.
- Under **Privacy** in the popup there is a switch, an explanation, and the exact message that is waiting to be sent. Switching it off also deletes the waiting count.

**How it is built to be safe:** the waiting count only goes down when the server answers `{"ok":true}` (an error page or a Google sign-in page doesn't count), so a failed upload is simply tried again later. The server refuses anything that is not exactly `{"count": whole number from 1 to 1000}`.

**Honest limits:** the address is visible to anyone who reads the extension, so someone could send made-up numbers; treat the total as an estimate. The extension's permission list includes `https://script.google.com/*` and `https://script.googleusercontent.com/*` so it can reach an Apps Script (the install warning doesn't change, because the extension already runs on all websites). If you use another server instead, add its origin to `host_permissions` in `manifest.json`.

**If you publish this extension:** `PRIVACY.md` is a privacy policy that matches what the code does. Host it somewhere with a public address (for example GitHub Pages), put that address in the Chrome Web Store listing, and describe the counter in the store's privacy section.
