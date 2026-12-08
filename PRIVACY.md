# Privacy

Caregiver Life keeps the care log on the phones you hand it to.

## What stays on your phone

Everything you put in the app: the people you look after, medicines and doses, notes, symptoms, mood, questions, appointments, shift write-ups and About cards. It's kept in the app's own storage. Victis can't see it. There's no account, no server for the log, no ads, no analytics and no crash reporting. Android's own backup is turned off for this app, so the log isn't copied to a cloud account; save a backup file yourself if you want one.

"Delete everything" on the More tab deletes it all from the app, but keeps an undo copy on this phone only for 30 days, so it can be brought back from More if it was a mistake. Removing a person, restoring a backup over the log, or a hand-off that deletes things keeps one too. The undo copy never goes in a backup file or a hand-off. At most 3 are kept, each is deleted after 30 days, and "Clear the undo copy" under More deletes them right away.

Delete protection: an optional PIN before anything is deleted, and Recently deleted keeps what you delete for 30 days, on this phone only. Both are under More. The PIN is kept only as a scrambled check value (PBKDF2), never as the PIN itself, and after 5 wrong tries in a row there's a short wait before the next try. If you forget it, "Forgot the PIN?" turns it off by itself after 24 hours. Recently deleted never goes in a backup file or a hand-off, everything in it is deleted after 30 days, and "Empty now" deletes it right away.

## Hand-offs

A hand-off goes straight from you to the next person: QR codes on your screen, a printed sheet, or a file you send. It carries the shift write-ups too. It never passes through Victis. Without a lock word, anyone who has the codes, the sheet or the file can read the log in it. With a lock word, it's encrypted on your phone (AES-GCM, with a key made from the word) and only someone who knows the word can open it.

## Nothing else goes online

The internet permission is optional and is only ever used to send a bug report you write. Nothing else in the app goes online, and your data stays on your phone. The care log, hand-offs and shift write-ups never go online. The shift write-up is written on your phone from the blanks you fill in and what's in the log, by fixed templates: no AI and no server. It only states what was entered and logged, and never decides doses or gives medical advice.

Older versions had an optional AI hand-off note. It's gone. When this version opens, it deletes the AI key, balance and old AI notes from the phone.

## Report a bug

"Report a bug" on the More tab, under Help, shows exactly what will be sent before you send it. Report a bug sends your words, the app version and the Android version to the Victis bug intake (`bugs.victis.systems`), only when you tap Send. A report written with no connection waits on the phone and goes when it's back online. No name, email, care notes or anything else from the log goes with it. The intake removes email addresses, links and long numbers from the words, doesn't keep who sent it, and passes the report on to the people who fix the app.

## Permissions

- **Internet**: optional, and only for Report a bug above.
- **Camera**: only while you scan another phone's hand-off codes. Nothing is recorded or kept.

## Links

The Learn links open YouTube search results, and the Dollar Donation Club link opens its website, in your phone's browser. Those sites have their own privacy rules.

## Contact

Questions about this policy? Email victis.systems@gmail.com.
