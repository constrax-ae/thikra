# Restore drill — 23 December 2026 (TAM-16)

A real backup was restored into an empty folder, the app was started on the restored copy, and it was used. Data: the QA database (36 users, 47 chats, 513 messages, 111 stored files), on a Mac, with the same commands as the live server (`scripts/backup.ts create`, then `restore <id> <folder>`).

## Result

| Check | Result |
|---|---|
| Backup created and verified (integrity, row counts, every file's bytes) | OK |
| Restored database equals the original: users, chats, messages, reminders, media rows, schema version (47) | Equal |
| Every stored file the database refers to is in the restored folder | 111 of 111 |
| App starts on the restored copy, a person signs in and sees their chats | OK |
| Photos and GIFs open from the restored copy, full size | OK (3 of 3 checked) |

## Found and fixed

The first run restored only 103 of 111 files. Backups copied only message media and sealed letters. These were left out:
- profile photos and chat wallpapers;
- album photos and statuses;
- link-preview images;
- voice notes kept only on their message.

After a real restore, every profile photo would have been missing. `server/backup.ts` now lists every place a stored file is used (`BLOB_REFS`), and a test covers profile photos and wallpapers (`server/backup.test.ts`).

**Action after the next deploy:** take a fresh live backup, so it includes the files earlier backups left out.

## How to restore (live server, Plesk)
See docs/RUNBOOKS.md: restore into a new folder (never over the old one), then point THIKRA_DB and THIKRA_BLOBS at it and restart the app.
