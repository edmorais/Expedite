<p align="center">
  <img src="src-tauri/icons/icon.png" alt="Expedite's icon: a stack of books leaning forward, with speed lines" width="128" height="128">
</p>

<h1 align="center">Expedite</h1>

<p align="center">A fast PDF and e-book reader for Windows.</p>

Expedite opens PDFs and e-books in tabs, shows two or three of them side by side, and reopens each one where you stopped. It is the reading companion of [Billy](https://github.com/edmorais/Billy), with the same look.

## What Expedite does

- **PDFs and e-books.** PDF, EPUB, MOBI, AZW3 (Kindle), FB2, FBZ and CBZ (comics). PDFs open with Mozilla PDF.js, the reader inside Firefox; e-books with foliate-js.
- **Fast.** A PDF shows its first page in a fraction of a second, even a very large one: Expedite reads only the parts of the file it needs.
- **Tabs.** Open as many documents as you like. Drag tabs to reorder them; middle-click a tab to close it.
- **Right-click menus.** Right-click a tab, a page, a note or a recent file for what you can do with it: copy, highlight or find the selected text, zoom, present, print, show the file in File Explorer, and more.
- **Side by side.** Split the window into two or three panes, each with its own tabs. Drag a tab to a pane's edge to make a new pane. Link the panes so they scroll together, by page or by position.
- **Where you stopped.** Every document reopens at the place you left it, at the same zoom, even after you rename or move it. Your tabs, panes, open sidebars and linked scrolling come back when you start Expedite, in a window of the same size and place. Opening a file that is already open shows its tab.
- **Recent files.** A new tab shows the documents you opened, with their covers. Pin the ones you use most.
- **Search and contents.** Find text in a PDF or a whole book. Go to any chapter from the outline or the table of contents, which follow your reading and show where you are. Drag the edge of a side panel to make it wider.
- **Presenting.** Press **Ctrl+L** to show a document full screen, one page at a time on black, with a red laser pointer. Click, or use the arrow keys or Space, to turn pages; Escape stops.
- **Printing.** Print a PDF, with its annotations, through the Windows print dialog.
- **Annotations.** In PDFs, highlight, add text and draw, in the color you choose. Select text to highlight it or comment on it from the buttons that appear by it, even across a page break, and comment on a highlight from the pop-up that appears when you select it. Save them into the file or into a copy; other PDF readers show the comments too. In books, highlight in four colors and add notes, and export them as Markdown. Expedite never changes a book file.
- **Your way.** Light, dark or follow Windows; twelve color themes and several fonts, including any font on your computer. Choose the font, size, spacing and layout of books. In dark mode, PDF pages can follow the theme's colors, and book pages can stay white or sepia.

## Installing

1. Go to the [latest release](https://github.com/edmorais/Expedite/releases/latest).
2. Download `Expedite_…_x64-setup.exe`.
3. Run it. Expedite installs for your user account only, so it doesn't need administrator rights.

Expedite isn't signed with a paid certificate, so Windows SmartScreen may warn you the first time. Choose **More info**, then **Run anyway**.

Expedite needs Windows 10 or 11, 64-bit. It uses Microsoft Edge WebView2, which is part of Windows 11 and comes with most up-to-date copies of Windows 10.

## Getting started

1. Open Expedite and choose **Open file…**, or drop a PDF or an e-book on the window.
2. Open more files as tabs. To read two side by side, press **Ctrl+\\** or drag a tab to the right edge of the window.
3. The **Expedite** menu, at the top left, has Open, Save, Settings and the rest. Press **Alt** to open it from the keyboard.

### Shortcuts

| Keys | Does |
|---|---|
| Ctrl+O | Open a file |
| Ctrl+T, Ctrl+W | New tab, close tab |
| Ctrl+Shift+T | Reopen the tab you closed |
| Ctrl+Tab, Ctrl+1…9 | Next tab, go to a tab |
| Ctrl+\\ | Split the pane |
| Ctrl+Alt+1, 2, 3 | Go to a pane |
| Ctrl+F | Find |
| Ctrl+S, Ctrl+Shift+S | Save a PDF's annotations, save a copy |
| Ctrl+P | Print a PDF |
| Ctrl+L | Present full screen (Escape to stop) |
| Ctrl+=, Ctrl+-, Ctrl+0 | Zoom in, zoom out, reset |
| Ctrl+, | Settings |

## Opening files from File Explorer

The installer adds Expedite to the **Open with** menu for PDF and EPUB files. In **Settings → File types**, you can add MOBI, AZW3, FB2, FBZ and CBZ, or remove any of them.

Expedite never makes itself the default app for a file type. To open a type with Expedite when you double-click it, choose **Make Expedite the default…** in **Settings → File types**, or pick Expedite when Windows asks.

## Updates

Expedite checks for a new version once a day and asks before installing it. You can turn this off, or check by hand, in **Settings → Updates**.

## Where Expedite keeps its data

| What | Where |
|---|---|
| Recent files, positions, book notes, open tabs, settings | `%APPDATA%\Expedite` |
| Covers for the start page | `%LOCALAPPDATA%\Expedite` |

PDF annotations go into the PDF itself when you save them. Uninstalling Expedite leaves these folders, so your history and notes are still there if you install it again. Delete them by hand to remove everything.

## Help and feedback

Report problems or ideas on the [Issues page](https://github.com/edmorais/Expedite/issues).

## For developers

See [DEVELOPERS.md](DEVELOPERS.md) for how to build Expedite, and [docs/PLAN.md](docs/PLAN.md) for its design.

## License

Expedite is free software under the [MIT License](LICENSE). It includes third-party software, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
