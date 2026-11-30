**Beta.** A test build of the next version of Magpie, the local-first screenshot and annotation app for **Windows 11** and **Ubuntu 26.04 (GNOME, Wayland)**. No cloud, no telemetry. For everyday use, stay on [1.0.0](https://github.com/CheckSomeBytes/magpie/releases/tag/v1.0.0).

## Download

| System | File |
|---|---|
| Windows 11 | `Magpie-Setup-1.1.0-beta.1.exe` (installs for your user, no admin) |
| Ubuntu 26.04 | the `.deb` (recommended) |
| Other Linux | the `.AppImage` |

- **It installs over 1.0.0.** Your library and settings are kept. Capture presets become pipelines.
- **Windows:** the installer isn't code-signed yet, so SmartScreen will warn. Click **More info → Run anyway**.
- **Ubuntu:** install with `sudo apt install ./<file>.deb`, then log out and back in once. The `.deb` installs the desktop entry that GNOME needs before it allows global hotkeys and silent screenshots. The AppImage runs, but hotkeys won't work until a matching desktop entry is installed.
- Checksums are in `SHA256SUMS.txt`.

## New in this beta

- **One main window.** The editor and library share a window (Ctrl+1 switches to the Library), the tray opens a command list, and Settings is its own window.
- **Faster capture.** The capture overlay is kept loaded in the background, so it appears much sooner after you press the hotkey.
- **Pipelines.** A pipeline is a named capture: region, window or full screen, an optional delay and tags, then what happens next. It can resize the image, add a border, save a PNG or JPEG to a folder with a file name pattern, copy the image or its path, and open the editor. Set them up in Settings → Capture → Pipelines, and pick one in the capture overlay under "Then" (or press P).
- **Repeat.** Ctrl+Alt+R runs the last pipeline again. A pipeline can be set to take the same region again without asking.
- **Hotkeys.** Every hotkey can be changed in Settings → Hotkeys. Choosing a key that another Magpie action uses moves it to the new action.

## Hotkeys

| Key | Action |
|---|---|
| PrintScreen | Region |
| Shift+PrintScreen | Window |
| Ctrl+PrintScreen | Full screen |
| Ctrl+Shift+PrintScreen | Scrolling capture |
| Ctrl+Alt+PrintScreen | Start/stop video recording |
| Ctrl+Alt+R | Repeat last capture |

On Ubuntu, GNOME asks you to confirm them the first time.

## Please check

This build was tested with automated tests and a simulated capture source, not on physical machines. These are the things most worth trying:

- Does the overlay appear quickly when you press a capture hotkey, including on a second monitor?
- Does a pipeline save where you told it to, and does Repeat do the same thing again?
- After changing a hotkey in Settings, does the new key work?
