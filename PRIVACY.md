# Privacy

Caregiver Life keeps the care log on the phones you hand it to.

## What stays on your phone

Everything you put in the app: the people you look after, medicines and doses, notes, symptoms, mood, questions, appointments and About cards. It's kept in the app's own storage. Victis can't see it. There's no account, no server for the log, no ads, no analytics and no crash reporting. Android's own backup is turned off for this app, so the log isn't copied to a cloud account; save a backup file yourself if you want one.

"Delete everything" on the More tab deletes it all from the app, but keeps an undo copy on this phone only for 30 days, so it can be brought back from More if it was a mistake. Removing a person, restoring a backup over the log, or a hand-off that deletes things keeps one too. The undo copy never goes in a backup file or a hand-off and never holds your AI key. At most 3 are kept, each is deleted after 30 days, and "Clear the undo copy" under More deletes them right away.

## Hand-offs

A hand-off goes straight from you to the next person: QR codes on your screen, a printed sheet, or a file you send. It never passes through Victis. Without a lock word, anyone who has the codes, the sheet or the file can read the log in it. With a lock word, it's encrypted on your phone (AES-GCM, with a key made from the word) and only someone who knows the word can open it.

## The hand-off note: what can leave your phone

"Hand-off note" on the Hand off tab is optional and paid with AI blocks. It only runs when you tap Send, on a screen that shows every word that will go:

- **Sent:** the hand-off as plain text for the dates you picked (medicines and doses, notes, symptoms, mood, questions, appointment times). A random AI key goes with it so the server can count your AI blocks. The key isn't tied to your name or email.
- **Never sent:** names (the person's, the family's, the doctor's), addresses, phone numbers, ride details or the About card. Notes go as you typed them, so leave names out of notes if you don't want them sent.
- **Where:** the Victis AI server at `systems-api.victis.systems`, which passes the text to the Anthropic API to write the reply. Unless you turn on Help teach the Victis AI, the Victis server doesn't store the text and doesn't log requests. Anthropic may keep requests for up to 30 days. The server keeps only your AI key and its balance, so it can charge blocks and stop abuse.
- **What comes back:** a short note for the next person.
- **Help teach the Victis AI (off unless you turn it on):** a switch on the More tab, kept only on your phone. When it's on, each hand-off note you ask for says yes to teaching, and the care log text that was sent (with the names taken out, as above) and the note that came back are kept on the Victis server for up to a year to make the AI better. They're kept under an anonymous id (a one-way scramble of your AI key), with only the day: no name, email, phone number or time of day. The first note with it on gets 3¢ of free AI, one time only, never refilled; after that, notes use AI blocks as usual. Turn it off and everything this app taught is deleted from the server right away (if you're offline, it's deleted the next time the app is online). Removing your AI key deletes it too. With it off, nothing is kept.

You can remove your AI key from the phone and the server on the More tab.

## Report a bug

"Report a bug" on the More tab, under Help, shows exactly what will be sent before you send it. Report a bug sends your words, the app version and the Android version to the Victis bug intake (`bugs.victis.systems`), only when you tap Send. A report written with no connection waits on the phone and goes when it's back online. No name, email, care notes or anything else from the log goes with it. The intake removes email addresses, links and long numbers from the words, doesn't keep who sent it, and passes the report on to the people who fix the app.

## Permissions

- **Internet**: only for the hand-off note and Report a bug above.
- **Camera**: only while you scan another phone's hand-off codes. Nothing is recorded or kept.

## Links

The Learn links open YouTube search results, and the Dollar Donation Club link opens its website, in your phone's browser. Those sites have their own privacy rules.
