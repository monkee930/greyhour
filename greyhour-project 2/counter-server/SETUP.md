# Setting up the anonymous counter

Greyhour can send the developer one anonymous number now and then: how many pages it blocked (for example `{"count":12}`). This folder is the other half: a tiny Google Apps Script that receives those numbers, adds them up per day in a Google Sheet, and emails you a summary each morning. It is free and needs no server. It lives in **your** Google account, so the numbers are yours.

Until you finish these steps and fill in `config.js`, Greyhour sends nothing at all and the Privacy panel stays hidden.

This folder is not part of the extension. Don't put it inside the `greyhour` folder or in a Chrome Web Store upload.

## Steps (about 5 minutes)

**1. Make the sheet.** Go to <https://sheets.new>. Name it "Greyhour counter".

**2. Add the script.** In the sheet, click **Extensions > Apps Script**. Delete the sample code, open `Code.gs` from this folder, copy everything and paste it in. Click the save icon.

**3. Run `setup` once.** In the toolbar, pick `setup` in the function dropdown and click **Run**. Google asks for permission:
- Click **Review permissions** and choose your account.
- You will see "Google hasn't verified this app". That is normal for your own scripts. Click **Advanced**, then **Go to ... (unsafe)**, then **Allow**.
- The log at the bottom should say "Done." (It prepares the "Daily" sheet and sets up the morning email.)

**4. Deploy it as a web app.** Click **Deploy > New deployment**. Click the gear next to "Select type" and choose **Web app**. Set:
- Execute as: **Me**
- Who has access: **Anyone**

Click **Deploy** and copy the **Web app URL** (it ends in `/exec`).

**5. Give the extension the URL.** Open `greyhour/config.js` in a text editor and paste the URL between the quotes after `COUNTER_URL:`. Save. Then go to `chrome://extensions` and press the reload arrow on Greyhour.

## Check that it works

1. Paste the web app URL into a browser tab. You should see `{"ok":true,"service":"focus-mode-counter"}`.
2. Open the Greyhour popup. You will see a note about the anonymous number: press **Okay**. Nothing is ever sent before that.
3. Start a 25 minute timer, then open one of your blocked sites once, so there is something to send. (A block only counts while a timer, Pomodoro, schedule or "Always on" is running.)
4. Go to `chrome://extensions`, find Greyhour and click the blue **service worker** link. In the console that opens, type `flush()` and press Enter.
5. Refresh your sheet. The "Daily" tab should show today's date with a count of 1 (the total is in cell F1).

After that it runs by itself: about once an hour while Chrome is open, and a minute after Chrome starts.

## Good to know

- **The morning email** goes to the Google account that owns the script, and only on days when something was blocked the day before. To send it somewhere else, put an address in `NOTIFY_EMAIL` at the top of `Code.gs`. That address stays in your private script; never put it in the extension, because everyone who installs the extension can read its files.
- **Changing the script later:** click **Deploy > Manage deployments**, the pencil icon, choose **New version** and Deploy. The URL stays the same. (A *new* deployment makes a new URL, and then `config.js` needs the new one.)
- **Turning it off:** empty the quotes in `config.js` (`COUNTER_URL: ""`), or archive the deployment under **Manage deployments**.
- **Treat the total as an estimate.** The URL is inside the extension, so anyone who looks can find it and send made-up numbers. The script refuses anything that isn't a whole number from 1 to 1000, and the Daily sheet would show a suspicious spike, but it can't tell real users from fake ones. If that ever matters, a server that rate-limits per sender (for example a Cloudflare Worker) is the next step; the message format stays the same, so only `COUNTER_URL` changes.
- **What the script can see:** only the number. Apps Script doesn't tell a script who sent a request, and the extension sends no cookies, no referrer and no ID. Google, which hosts the script, receives the request the way any website would, so the privacy policy (`focus-mode/PRIVACY.md`) says so.
- **Limits:** a free Google account can handle many thousands of messages a day, but if the extension grows to that size, move to a server built for it. Each person's browser sends at most one message an hour.
