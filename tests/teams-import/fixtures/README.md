# Northwind Instrument Works

This synthetic fixture uses Microsoft Graph v1.0 collection and entity response JSON. The Nook envelope supplies the request URL per response and the fictional tenant ID. The directory, membership and chat message objects follow Microsoft's public Graph resource shapes. All people and mailboxes are invented.

There are three teams, 125 distinct directory users plus one repeated row, seven channels and three distinct chats listed across multiple employees. The fixture includes paginated directory, team roster, chat inventory and channel messages. It exercises an archived team, private and shared channels, a disabled account, missing mail, a guest, a restricted group-chat history start, a meeting chat, an orphan reply, a targeted message, Unicode, a long message, two distinct IDs at the same timestamp, a deleted body, a repeated message, a SharePoint-style attachment reference and a relative link. The synthetic export contains neither credentials nor attachment bytes.

[Teams Export APIs](https://learn.microsoft.com/en-us/microsoftteams/export-teams-content) · [Channel Export API response](https://learn.microsoft.com/en-us/graph/api/channel-getallmessages?view=graph-rest-1.0) · [Chat message shape](https://learn.microsoft.com/en-us/graph/api/resources/chatmessage?view=graph-rest-1.0)
