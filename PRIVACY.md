# Greyhour privacy policy

Last updated: 17 November 2026

**Short version:** Greyhour keeps your settings and statistics on your own computer. The only thing it can send anywhere on its own is one anonymous number, the count of pages it has blocked, and only if the developer has set that up and you haven't turned it off.

## What stays on your computer

Everything below is stored in your browser (`chrome.storage.local`) and is never sent to the developer or anyone else:

- your blocked sites and settings, your schedule, and the state of your timer or Pomodoro;
- how many pages were blocked each day (only numbers, never the pages themselves);
- homework items you add, and calendar feed addresses you add;
- if you connect Google Classroom: the assignment names, class names and due dates the extension read from your To-do page.

To decide whether a page is blocked, the extension looks at the address of the pages you open. This happens inside your browser. Addresses are not recorded and not sent anywhere.

## What it downloads

- If you add a school calendar (.ics) feed, your browser downloads it directly from the address you gave, the same as opening it yourself. It is used to list your homework.
- The Google Classroom reader works by reading the Classroom page that you open (or that the extension opens in a tab for you) while you are signed in. It does not call any Google API and nothing it reads leaves your computer.

## The anonymous counter

If the developer has set up a counter address in `config.js`, Greyhour can send the developer a count of blocked pages.

- **What is sent:** one message, about once an hour while the browser is open and only if something was blocked, containing a single number, for example `{"count":12}`.
- **What is not sent:** websites, page addresses, searches, names, email addresses, Classroom or homework information, an install ID, cookies, or anything else.
- **Where it goes:** to a Google Apps Script owned by the developer, which adds the number to that day's total in a private spreadsheet. Google, which hosts the script, receives the request the way any website does (including your IP address as part of normal internet traffic). The developer's script does not receive or store your IP address.
- **Consent:** nothing is sent until you have seen the notice in the popup. You can switch it off at any time under **Privacy** in the popup. Switching it off also deletes the count that was waiting to be sent.

If no counter address is set, Greyhour sends nothing at all.

## Other things

- Greyhour does not sell data, show ads, or use any analytics or tracking service.
- Because it collects no personal information, it collects none from children either.
- Uninstalling the extension deletes everything it stored on your computer.

Questions: use the contact link on the Greyhour page in the Chrome Web Store.
