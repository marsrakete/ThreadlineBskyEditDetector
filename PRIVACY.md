# Privacy Policy for Threadline Social Tools

Last updated: December 3, 2026

Threadline Social Tools is a browser extension for Bluesky and compatible AT Protocol services. It identifies supported post edits, displays connection and Personal Data Server (PDS) health, and provides private account notes, relationships, and Bubbles for organizing accounts. This policy explains how the extension handles data while running on supported Bluesky, Mu, Cope, Blacksky, and Eurosky pages.

## Data the extension reads

The extension reads the following data only to provide its visible features:

- Public post links and public post records, including post text, original text when available, timestamps, handles, DIDs, and record identifiers. This is used to identify and display supported post edits.
- Public DID documents and public threadgate records for WSocial indicators. The DID document is used to identify the post author's PDS, and a threadgate record is used to show a reply restriction on an original post.
- Public follow relationships and public reply-list entries when determining whether the selected local account can reply under a WSocial threadgate. The extension only uses the selected account DID; it does not use or transmit session tokens.
- The Bluesky web application's local session record (`BSKY_STORAGE`) on the current supported page. The extension extracts the selected account's handle, DID, PDS address, and sign-in service address to show connection information.
- The PDS address from that session record, when available, to perform an optional direct health check.
- Public profile data returned by `app.bsky.actor.getProfile` to show account names, handles, and avatars in the account popup, account directory, and network diagram. DIDs are sent to the public API when these views need profile images. The API also receives account-search text when the user searches for an account to link; that text is not saved by the extension. Public avatar images are loaded from their HTTPS URLs.

The local session record can contain authentication tokens. The extension does not display, store, transmit, or use token fields. It extracts only the account, DID, PDS, and sign-in service fields listed above.

## Network requests

The extension makes HTTPS requests only for its user-facing features:

- To `public.api.bsky.app` for public AT Protocol post records, handle resolution, and public direct replies when checking whether they reference a different version of a post.
- To `public.api.bsky.app` for public follow relationships and public reply-list membership when evaluating a WSocial reply restriction.
- To `public.api.bsky.app` for public profile lookups when the user opens account details, the Account Directory, Bubbles, or the network diagram, and for account-search text when the user searches for a relationship target or a Bubble member. Avatar images are fetched by the browser from the HTTPS image URLs in those public results.
- To `plc.directory` for the public DID document of a post author when checking whether the account uses the WSocial PDS.
- To `status.bsky.app` for Bluesky's published overall service status and component status.
- To the selected PDS at the fixed public path `/xrpc/_health` after the user opens the connection panel. For PDS hosts outside the built-in host list, the browser asks the user to grant access to that specific PDS before the request is made.

PDS health checks omit cookies and authentication credentials. The extension does not send session tokens, passwords, account emails, or post text to a PDS health endpoint. As with any HTTPS request, the service receiving a request may receive technical connection data such as the user's IP address and browser request metadata.

## Storage and retention

The extension does not operate a server and does not send collected data to the developer. It does not create a user account, use analytics, use advertising, or sell or share user data.

Post and status results are kept only in the extension's memory for short-lived display and request caching. The extension does not write Bluesky session data, post data, PDS health results, or connection information to persistent extension storage. It stores Mutual animation settings and Thread Data button visibility in Chrome or Edge sync storage. Private account notes, manually entered relationships, Bubble names and membership, and the network diagram's node and Bubble positions, selected Bubbles, zoom, focus, and viewport are stored locally in the browser's extension storage and are not automatically synchronized. The user can export these records to a JSON file and import that file in another browser; importing merges accounts by DID, relationships by relationship ID, and Bubbles by Bubble ID, replacing matching records. An included network layout is restored from the import. The extension does not upload this file. Removing the extension clears locally stored notes, relationships, Bubbles, and network layout; sync settings follow the browser's sync-storage behavior. Browser-granted optional PDS access can be removed in the browser's extension settings.

## Your choices

You can edit or delete account notes, relationships, and Bubbles in their respective extension pages, export or import them as JSON, close the connection panel, deny a requested PDS permission, remove a granted optional PDS permission, disable the extension, or uninstall it at any time. The direct PDS health check is not performed when there is no saved PDS address.

## Changes to this policy

If the extension's data practices change, this policy will be updated before or with the related release.

## Contact

Questions or privacy requests can be submitted through the project's issue tracker: <https://github.com/marsrakete/ThreadlineSocialTools/issues>
