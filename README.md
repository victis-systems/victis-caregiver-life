# Caregiver Life

One shared care log for the family: medicines given, appointments and notes, handed to the next person by QR code, a printed sheet or a file. Free, offline, no account, no server, no tracking.

- **Today**: the medicines in time order. Tap Given, Missed or Refused. It warns before a dose is given twice, and keeps the gap for medicines given only when needed.
- **Log**: notes (eating, sleep, pain, a fall, mood, bathroom), symptoms, mood, questions for the doctor and appointments, each with who wrote it.
- **Shift write-up**: going off shift, tap what fits (a good day, ate some, slept poorly) and fill in any blanks: eating and drinking, sleep, mood, bathroom, pain, what to watch for, what changed, what the next person should do. Doses given, missed or refused, what's due next, appointments, and the mood, symptoms and notes logged this shift are filled in from the log. The app writes it out in plain sentences from fixed templates, on the phone. It only states what was entered and logged; it never decides doses, diagnoses or suggests treatment.
- **Hand off**: show a few QR codes for the next phone to scan, print one sheet with the codes on it, or save a file. The shift write-up goes with all three, and can be copied as text. Lock it with a word if you like. When a log comes back, new entries are added and the newer change wins.
- **More**: the people you look after, their medicines, an About card (allergies, conditions, who to call), backups, text size and a light or dark look.
- **Undo copy**: "Delete everything" (and removing a person, restoring a backup, or a hand-off that deletes things) first keeps a copy on this phone only for 30 days, at most 3, never in backups or hand-offs. Bring it back or clear it under More. Inside Victis Dev, where every app shares one storage, "Delete everything" isn't shown.

It's a Victis Life app: Android first, built for F-Droid, Apache-2.0. The same `index.html` works on a computer: open it in a browser, and use Hand off, Receive with a hand-off file or pictures of the codes. See [BUILD.md](BUILD.md) to build it and [PRIVACY.md](PRIVACY.md) for privacy: nothing leaves the phone except the hand-offs you give. The internet permission is optional and is only ever used to send a bug report you write. Nothing else in the app goes online, and your data stays on your phone.

This app records what the family notes. It doesn't decide doses and it doesn't give medical advice.

Note: possible F-Droid upload.
