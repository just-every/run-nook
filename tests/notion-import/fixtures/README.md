# Notion import fixture

`notion-export.zip` is a synthetic Notion Markdown & CSV export fixture. It uses
ID-suffixed names, a root page that links to a nested page, a text attachment
linked from the nested page, and an `index.html` navigation file. The Handoffs
database uses four columns, including an assignee as plain text, a name with a
comma and doubled quotation marks, and a multiline cell. The nested page
includes a checked task to exercise historical import without creating work.
