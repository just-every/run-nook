# Preview shared files

Choose **Preview** beside a PDF, Word (.docx), Excel (.xlsx) or PowerPoint (.pptx) attachment in chat or Files. The preview shows embedded text in page, document, worksheet or slide order. Excel previews include sheet names and cached cell values, with empty columns preserved between cells. Links and formulas stay inert. External resources are never fetched. Scanned PDFs without text and legacy .doc, .xls and .ppt files are available for download.

Files also previews text, code, CSV and ZIP attachments. Text and CSV appear as inert text, including any markup or spreadsheet formula. A ZIP lists entry names and sizes. All previews require current access to the conversation.

Text previews show at most 64 KiB with a visible truncated marker. Document previews accept files up to 8 MiB. PDF extraction also limits processing to 100 pages and 1,048,576 extracted characters. Office packages can contain up to 512 entries, 4 MiB expanded per entry and 16 MiB in total, with a 200:1 expansion ratio. ZIP listings accept up to 200 entries in a 32 MiB archive, with a 16 MiB expanded limit per entry, 64 MiB in total and a 200:1 expansion ratio. Malformed or oversized ZIPs are refused.

The composer accepts native files under the owner’s file policy. Larger files and additional file types use ordered, resumable 8 MiB chunks in private R2, with a 1 GiB installation ceiling and a 25 MiB default owner limit. Preview limits are separate from upload admission. Downloads retain the original file.

New chat uploads show their scan status in the composer, chat and Files.
During scanning, after a failed scan, or in quarantine, neither preview nor
download is available. A clean scan means the installation's ClamAV scanner
detected no known signature. Existing files and imported history retain
their original access. Remaining media previews, a near-1 GiB
scale run and live R2 transport proof remain open.

## Owner file policy

Open **You → Settings → File policy** to choose a maximum file size or block extensions. The installation ceiling is 1 GiB; the default remains 25 MiB. Matching ignores case, includes compound extensions such as `tar.gz` and checks normalized filenames. Every refusal names its rule. A stale settings page must reload before saving.

The policy applies before new native, clip, imported-file and scheduled-copy bytes reach private storage. Owners cannot change it while a reserved upload or byte writer is outstanding; finish or reconcile that work first. Existing files stay available, and backups carry the policy with the existing files. Readable exports include the non-secret policy.

While either restriction is set, all new history-import capture uploads are refused before staging their embedded bytes. Admitting only permitted embedded files needs a verified metadata-first import door and is not implemented. No files are silently dropped from an import. With the default policy, imported files still cross the same per-file admission before private storage.

The owner runs the scanner for the installation. See the
[attachment scanning setup](../OPERATIONS.md#attachment-scanning).

## Resume an interrupted upload

Retry the unconfirmed upload with the same file. After a reload, reselect that file and choose **Retry upload**. Nook checks its name, size, MIME type and SHA-256 against the saved intent, then continues after the durable chunk receipts. Completion verifies the whole private object before it can be bound to one message. Changing the declared identity or an acknowledged chunk is refused.

Abandoned multipart reservations expire after 24 hours. The installation arms their cleanup independently of live hints; an expired resume also retires recorded parts. The old upload intent stays refused after cleanup and restart. Choose **Discard upload**, then select the file again to start a new upload. A workspace archive refuses an incomplete multipart upload by name; finish that upload or wait for its expiry cleanup before exporting. Completed files restore with their verified bytes and without multipart state. Erasure retains abort custody until cleanup; completed uploads use the existing private file and deletion doors. An uncertain R2 operation can require paused operator reconciliation. Live-provider failure and near-limit scale proof remain pending.
