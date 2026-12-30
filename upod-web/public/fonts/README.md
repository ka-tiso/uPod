# Fonts, served from here rather than from Google

Anton, Inter and Oswald, latin subset, copied from the files Google
Fonts serves and committed so this site never asks a third party for
them.

That is a privacy decision, not a performance one. uPod's whole pitch is
that nothing watches what you listen to; a download page that hands
every visitor's IP address and user-agent to Google on page load
contradicts it before anybody has even installed the app. Self-hosting
means a visit to this site is seen by this site and nobody else.

All three are licensed under the SIL Open Font License 1.1, which
permits redistribution:

- Anton — https://fonts.google.com/specimen/Anton
- Inter — https://fonts.google.com/specimen/Inter
- Oswald — https://fonts.google.com/specimen/Oswald

Inter and Oswald are variable files, which is why several weights point
at the same one. The @font-face rules in styles.css mirror what Google's
stylesheet declared, unicode-range included, so rendering is unchanged.

To refresh them, fetch the same css2 URL that used to be in index.html
with a modern browser user-agent, take the `latin` block's woff2 URLs,
and replace these files.
