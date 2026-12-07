# Caregiver Life

One shared care log for the family: medicines given, appointments and notes, handed to the next person by QR code, a printed sheet or a file. Free, offline, no account, no server, no tracking.

- **Today**: the medicines in time order. Tap Given, Missed or Refused. It warns before a dose is given twice, and keeps the gap for medicines given only when needed.
- **Log**: notes (eating, sleep, pain, a fall, mood, bathroom), symptoms, mood, questions for the doctor and appointments, each with who wrote it.
- **Hand off**: show a few QR codes for the next phone to scan, print one sheet with the codes on it, or save a file. Lock it with a word if you like. When a log comes back, new entries are added and the newer change wins.
- **More**: the people you look after, their medicines, an About card (allergies, conditions, who to call), backups, text size and a light or dark look.
- **Undo copy**: "Delete everything" (and removing a person, restoring a backup, or a hand-off that deletes things) first keeps a copy on this phone only for 30 days, at most 3, never in backups or hand-offs and never with the AI key. Bring it back or clear it under More. Inside Victis Dev, where every app shares one storage, "Delete everything" isn't shown.
- **Optional AI hand-off note**: a short note for the next person about the week, paid with AI blocks. It shows every word before it goes, and never sends names. Blocks only, unless the person turns on **Help teach the Victis AI** (More tab, off by default): then the text sent and the note are kept on the Victis server for up to a year under an anonymous id, and the first note gets a one-time 3¢ free start. Turning it off deletes them.

It's a Victis Life app: Android first, built for F-Droid, Apache-2.0. The same `index.html` works on a computer: open it in a browser, and use Hand off, Receive with a hand-off file or pictures of the codes. See [BUILD.md](BUILD.md) to build it and [PRIVACY.md](PRIVACY.md) for what leaves the phone (only the AI note, only when you tap Send).

This app records what the family notes. It doesn't decide doses and it doesn't give medical advice.

Note: possible F-Droid upload.
